import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import { layerMemory } from "../persistence/Sqlite.ts";
import * as CoreReviewFiles from "./CoreReviewFiles.ts";

it.effect(
  "confines every verified path to a regular project file and fails closed on partial evidence",
  () =>
    Effect.gen(function* () {
      const files = yield* CoreReviewFiles.CoreReviewFiles;
      const sql = yield* SqlClient.SqlClient;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const temp = yield* fs.makeTempDirectoryScoped();
      const folder = path.join(temp, "project");
      const root = ThreadId.make("main");
      const source = ThreadId.make("owner");
      const project = ProjectId.make("alpha");
      const t = "2026-10-01T00:00:00.000Z";
      yield* fs.makeDirectory(folder);
      yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
   VALUES(${project},'test',${folder},'[]',${t},${t})`;
      for (const thread of [root, source])
        yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES(${thread},${project},'chat','codex','full-access','default',${t},${t},'{}')`;
      const file = (name: string) => path.join(folder, name);
      const outside = path.join(temp, "other.csv");
      yield* fs.writeFileString(outside, "outside");
      yield* fs.writeFileString(file("deck.pptx"), "base");
      yield* fs.writeFileString(file(".env.local"), "outside");
      yield* fs.link(outside, file("link.csv"));
      yield* fs.symlink(outside, file("alias.csv"));
      yield* fs.symlink(temp, file("escape"));
      yield* fs.writeFileString(file("huge.csv"), "");
      yield* fs.truncate(file("huge.csv"), 129 * 1024 * 1024);
      const id = "r/example";
      const report = (text: string) => ({ id, source, text });
      for (const unsafe of [
        "../other.csv",
        "%2e%2e/other.csv",
        outside,
        "alias.csv",
        "link.csv",
        "escape/other.csv",
        ".env.local",
        "huge.csv",
        "missing.csv",
      ]) {
        const entry = report(`[Deck](deck.pptx) [Data](${unsafe})`);
        const result = yield* files.inspect(project, root, entry);
        assert.lengthOf(result.issues, 1);
        assert.isTrue(
          yield* Effect.isFailure(
            files.inspect(project, root, entry, {
              revision: result.currentRevision,
              outcome: "accepted",
            }),
          ),
        );
        yield* files.inspect(project, root, entry, {
          revision: result.currentRevision,
          outcome: "needs_work",
        });
      }
      const many = report(
        Array.from({ length: 25 }, (_, i) => `[test](${"./".repeat(i)}deck.pptx)`).join(" "),
      );
      const version = yield* files.inspect(project, root, many);
      assert.isTrue(
        yield* Effect.isFailure(
          files.inspect(project, root, many, {
            revision: version.currentRevision,
            outcome: "accepted",
          }),
        ),
      );
      assert.isEmpty(yield* sql`SELECT 1 FROM core_review_files`);
      const entry = report(
        "交付 [Deck](deck.pptx) [副本](./deck.pptx) [参考](missing.csv) [来源](https://example.test/chart.pdf) [行号](code.ts:5) `python demo.py`",
      );
      const initial = yield* files.inspect(project, root, entry);
      assert.isEmpty(initial.issues);
      const receipt = yield* files.inspect(project, root, entry, {
        revision: initial.currentRevision,
        outcome: "accepted",
      });
      const reviews = {
        [id]: {
          revision: receipt.revision,
          fileRevision: receipt.fileRevision,
          outcome: "accepted" as const,
          note: "OK",
        },
      };
      const check = () =>
        files.check(project, root, reviews).pipe(Effect.map((m) => m.get(id)?.fileReview));
      yield* fs.writeFileString(file("deck.pptx"), "base");
      assert.deepEqual(yield* check(), { checked: 1, changes: [] });
      yield* fs.remove(file("deck.pptx"));
      yield* fs.symlink(outside, file("deck.pptx"));
      assert.deepEqual((yield* check())?.changes, [{ path: "deck.pptx", state: "unavailable" }]);
      yield* sql`UPDATE orchestration_v2_projection_threads SET project_id='other' WHERE thread_id=${source}`;
      assert.equal((yield* check())?.checked, 0);
    }).pipe(
      Effect.provide(
        CoreReviewFiles.layer.pipe(
          Layer.provideMerge(layerMemory),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
);
