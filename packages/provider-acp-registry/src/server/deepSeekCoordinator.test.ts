import * as NodeModule from "node:module";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { harnessLaunchArgs } from "./deepSeekCoordinator.ts";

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
      assert.deepEqual(yield* harnessLaunchArgs(fs, { coreTaskRole: "worker" }, args), args);
      for (const policy of [{ coreProjectMain: true }, { coreTaskRole: "manager" }] as const) {
        const launch = yield* harnessLaunchArgs(fs, policy, args);
        const flag = launch.indexOf("--patch");
        assert.isAtLeast(flag, 0);
        const patch = yield* decodeOverlay(yield* fs.readFileString(launch[flag + 1]!));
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
        assert.equal(
          guard({ name: "mcp__t3-code__t3_project_review" }) === undefined,
          "coreProjectMain" in policy,
        );
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);
