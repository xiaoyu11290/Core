import * as NodeModule from "node:module";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { harnessLaunchArgs, harnessProbeArgs } from "./deepSeekCoordinator.ts";

const overlay = Schema.Array(
  Schema.Struct({
    insert: Schema.optional(
      Schema.Array(
        Schema.Struct({
          name: Schema.String,
          config: Schema.Struct({ allowed: Schema.Array(Schema.String) }),
        }),
      ),
    ),
  }),
);
const decodeOverlay = Schema.decodeEffect(Schema.fromJsonString(overlay));

const args = ["--profile", "acp"] as const;

it.effect(
  "limits the native tool executor to the coordinating role while workers keep their tools",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      assert.deepEqual(yield* harnessLaunchArgs(fs, {}, args), args);
      const temporary = yield* Effect.gen(function* () {
        const probing = yield* harnessProbeArgs(fs, args);
        const overlayPath = probing[probing.indexOf("--patch") + 1]!;
        const [entry] = JSON.parse(yield* fs.readFileString(overlayPath));
        assert.equal(entry.id, "session-persistence-jsonl");
        yield* fs.makeDirectory(entry.config.root);
        yield* fs.writeFileString(entry.config.root + "/blank.jsonl", "probe");
        return entry.config.root as string;
      }).pipe(Effect.scoped);
      assert.isFalse(yield* fs.exists(temporary));
      const route = JSON.stringify(["local", "Vision 35B"]);
      const launch = yield* harnessLaunchArgs(fs, {}, [...args, "--", "keep"], route);
      assert.deepEqual(launch.slice(-2), ["--", "keep"]);
      assert.include(launch, "--patch");
      const patch = JSON.parse(yield* fs.readFileString(launch[launch.indexOf("--patch") + 1]!));
      assert.deepEqual(patch, [{ id: "acp", config: { provider: "local", model: "Vision 35B" } }]);
      assert.deepEqual(yield* harnessLaunchArgs(fs, {}, args, "not-a-tuple"), args);
      assert.deepEqual(yield* harnessLaunchArgs(fs, { coreTaskRole: "worker" }, args), args);
      for (const policy of [{ coreProjectMain: true }, { coreTaskRole: "manager" }] as const) {
        const launch = yield* harnessLaunchArgs(fs, policy, args, route);
        const flag = launch.indexOf("--patch");
        assert.isAtLeast(flag, 0);
        const contents = yield* fs.readFileString(launch[flag + 1]!);
        assert.deepInclude(JSON.parse(contents), {
          id: "acp",
          config: { provider: "local", model: "Vision 35B" },
        });
        const patch = yield* decodeOverlay(contents);
        const plugin = patch.flatMap((row) => row.insert ?? [])[0]!;
        let guard!: (exec: { name: string }) => string | undefined;
        let created!: (event: {
          agent: { ctx: { tools: { restrict: (filter: { allow: string[] }) => void } } };
        }) => void;
        NodeModule.createRequire(import.meta.url)(plugin.name).apply(
          {
            tools: {
              guard: (handler: typeof guard) => {
                guard = handler;
              },
            },
            on: (event: string, handler: typeof created) => {
              if (event === "agent/created") created = handler;
            },
          },
          plugin.config,
        );
        let masked: unknown;
        created({
          agent: {
            ctx: {
              tools: {
                restrict: (filter) => {
                  masked = filter;
                },
              },
            },
          },
        });
        assert.deepEqual(masked, { allow: [] });
        for (const name of [
          "web_search",
          "bash",
          "write_file",
          "spawn_agent",
          "mcp__other__delegate_task",
          "mcp__t3-code__exec",
          "mcp__t3-code__html_preview",
        ]) {
          assert.isString(guard({ name }), name);
        }
        assert.isUndefined(guard({ name: "mcp__t3-code__delegate_task" }));
        assert.isUndefined(guard({ name: "mcp__t3-code__t3_thread_send" }));
        for (const tool of ["t3_plugin_search", "t3_plugin_tools", "t3_plugin_call"]) {
          assert.isUndefined(guard({ name: "mcp__t3-code__" + tool }));
        }
        assert.equal(
          guard({ name: "mcp__t3-code__t3_project_review" }) === undefined,
          "coreProjectMain" in policy,
        );
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);
