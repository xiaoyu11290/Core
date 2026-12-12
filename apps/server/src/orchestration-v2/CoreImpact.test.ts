import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CoreImpactView, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerConfig } from "../config.ts";
import { layerMemory } from "../persistence/Sqlite.ts";
import { layerTest } from "../serverSettings.ts";
import { makeCoreImpact } from "./CoreImpact.ts";

const validView = Schema.is(CoreImpactView);
const projectId = ProjectId.make("project:impact");
const rootThreadId = ThreadId.make("main");
const scope = { projectId, rootThreadId };
it.effect(
  "tracks file, interaction and explicit dependencies through cycles and invalidates stale checks",
  () =>
    Effect.gen(function* () {
      const api = yield* makeCoreImpact;
      const sql = yield* SqlClient.SqlClient;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const start = "2026-01-05T01:00:00.000Z";
      yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
    VALUES(${projectId},'Lab',${root},'[]',${start},${start})`;
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
    VALUES(${rootThreadId},${projectId},'Experiment','codex','auto','default',${start},${start},'{}')`;
      const write = (name: string, data: string) => fs.writeFileString(path.join(root, name), data);
      yield* fs.makeDirectory(path.join(root, "figures"));
      yield* write("results.csv", "n,12");
      yield* write("figures/plot.json", '{"data":"../results.csv"}');
      yield* write("report.md", "[原图](figures/plot.json)");
      yield* write("abstract.txt", "Results");
      yield* write("ProjectDrag.ts", "export const onDragStart = true;");
      yield* write("ProjectDrag.test.ts", 'import "./ProjectDrag.js"');
      yield* write("List.tsx", "<button onDrop={handler}/>");
      yield* write(".env", "KEY=example");
      yield* write("private.key", "secret");
      yield* fs.symlink(path.join(root, ".env"), path.join(root, "alias.txt"));
      const nested = path.join(root, "separate");
      yield* fs.makeDirectory(nested);
      yield* write("separate/data.csv", "private");
      yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
        VALUES('peer','Peer',${nested},'[]',${start},${start})`;
      const first = yield* api.impactQuery(scope);
      assert.notInclude(first.paths, "separate/data.csv");
      assert.isTrue(validView(first));
      assert.isFalse(
        first.paths.some(
          (file) => file.includes("private") || file === ".env" || file === "alias.txt",
        ),
      );
      assert.lengthOf(first.sources, 0);
      yield* api.impactAction({ ...scope, kind: "baseline", fingerprint: first.fingerprint });
      for (const [source, target] of [
        ["report.md", "abstract.txt"],
        ["abstract.txt", "figures/plot.json"],
      ] as const) {
        yield* api.impactAction({ ...scope, kind: "link", source, target });
      }
      yield* write("results.csv", "n,35");
      const after = yield* api.impactQuery(scope);
      assert.deepEqual(after.sources, [{ path: "results.csv", state: "changed" }]);
      assert.lengthOf(after.results, 3);
      const indirect = after.results.find((item) => item.path === "abstract.txt")!;
      assert.deepEqual(
        indirect.chain.map((e) => e.source),
        ["results.csv", "figures/plot.json", "report.md"],
      );
      const check = {
        ...scope,
        kind: "verify" as const,
        target: indirect.path,
        fingerprint: indirect.fingerprint,
        note: "Compared recomputed values",
      };
      yield* api.impactAction(check);
      assert.equal(
        (yield* api.impactQuery(scope)).results.find((item) => item.path === indirect.path)?.review
          ?.note,
        check.note,
      );
      yield* write("results.csv", "n,36");
      assert.isTrue(yield* Effect.isFailure(api.impactAction(check)));
      assert.isTrue(
        yield* Effect.isFailure(
          api.impactAction({ ...scope, kind: "baseline", fingerprint: first.fingerprint }),
        ),
      );
      assert.isNull(
        (yield* api.impactQuery(scope)).results.find((item) => item.path === indirect.path)?.review,
      );
      yield* fs.remove(path.join(root, "results.csv"));
      assert.equal((yield* api.impactQuery(scope)).sources[0]?.state, "missing");
      const drag = yield* api.impactQuery({ ...scope, path: "ProjectDrag.ts" });
      assert.sameMembers(
        drag.results.map((item) => item.path),
        ["ProjectDrag.test.ts", "List.tsx"],
      );
      yield* api.impactAction({
        ...scope,
        kind: "unlink",
        source: "report.md",
        target: "abstract.txt",
      });
      assert.isFalse(
        (yield* api.impactQuery(scope)).results.some((item) => item.path === indirect.path),
      );
      for (const source of ["../outside", "alias.txt", ".env", "private.key"]) {
        assert.isTrue(
          yield* Effect.isFailure(
            api.impactAction({ ...scope, kind: "link", source, target: "abstract.txt" }),
          ),
        );
      }
      assert.isTrue(
        yield* Effect.isFailure(
          api.impactQuery({ ...scope, rootThreadId: ThreadId.make("other") }),
        ),
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerMemory,
          ServerConfig.layerTest("/tmp", { prefix: "core-impact" }),
          layerTest({ projectCoordinators: { [projectId]: { enabled: true, rootThreadId } } }),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    ),
);
