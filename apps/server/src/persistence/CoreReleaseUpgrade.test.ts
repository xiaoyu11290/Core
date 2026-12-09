import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, ServerSettings } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationManifest, runMigrations } from "./Migrations.ts";
import * as Sqlite from "./Sqlite.ts";

// Migrations through 099 match shipped 0.3.9; 100 matches public main, and 101
// matches the complete local desktop. Pinned source schemas exercise all supported
// upgrade paths against an on-disk synthetic profile, including cold recovery.
const sourceHeads = [99, 100, 101] as const;
const project = ProjectId.make("launch-check-project");
const parent = "launch-check-thread";
const child = "launch-check-other";
const task = "fixture-copy-review";
const decodeSettings = Schema.decodeUnknownEffect(Schema.fromJsonString(ServerSettings));

const head = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    id: number;
  }>`SELECT MAX(migration_id) AS id FROM effect_sql_migrations`;
  return row?.id;
});

const records = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    project: yield* sql`SELECT project_id, title, default_model_selection_json, auto_pull
      FROM projection_projects WHERE project_id=${project}`,
    threads:
      yield* sql`SELECT thread_id, project_id, title, json_extract(payload_json,'$.lineage') AS lineage,
        json_extract(payload_json,'$.lineage.parentThreadId') AS parent_id
      FROM orchestration_v2_projection_threads WHERE project_id=${project} ORDER BY thread_id`,
    chat: yield* sql`SELECT message_id, thread_id, role, json_extract(payload_json,'$.text') AS text
      FROM orchestration_v2_projection_messages WHERE thread_id IN (${parent},${child}) ORDER BY message_id`,
    tasks: yield* sql`SELECT subagent_id, thread_id, child_thread_id, status, payload_json
      FROM orchestration_v2_projection_subagents WHERE thread_id=${parent} ORDER BY subagent_id`,
  };
});

for (const sourceHead of sourceHeads)
  it.effect(
    `preserves the schema-${sourceHead} project, child task, provider usage and preferences after upgrade and cold-copy recovery`,
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const temp = yield* fs.makeTempDirectoryScoped({ prefix: "core-release-upgrade-" });
        const source = path.join(temp, "previous", "userdata");
        const candidate = path.join(temp, "candidate");
        const backup = path.join(temp, "cold-backup");
        const recovery = path.join(temp, "recovered");
        const database = (dir: string) => path.join(dir, "statev2.sqlite");
        const settings = (dir: string) => path.join(dir, "settings.json");
        yield* fs.makeDirectory(source, { recursive: true });
        yield* fs.copyFile(
          path.join(
            import.meta.dirname,
            "../../../../scripts/fixtures/desktop-launch/statev2.sqlite",
          ),
          database(source),
        );
        yield* fs.writeFileString(
          settings(source),
          JSON.stringify({
            responseStreamingMode: "turn",
            projectSettingsOverrides: { [project]: { defaultAutoPull: true } },
          }),
        );

        const expected = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* runMigrations({ toMigrationInclusive: sourceHead });
          assert.equal(yield* head, sourceHead);
          yield* sql`UPDATE projection_projects SET auto_pull=1 WHERE project_id=${project}`;
          yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=
        json_set(payload_json,'$.lineage.parentThreadId',${parent},'$.lineage.rootThreadId',${parent},
          '$.lineage.relationshipToParent','subagent') WHERE thread_id=${child}`;
          yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES (${task},${parent},'fixture-node','codex',${child},'app_owned','running',
          '2026-10-27T10:02:00Z','2026-10-27T10:02:00Z',
          ${JSON.stringify({ projectTaskThreadId: child, title: "Review fixture", progress: "Draft saved" })})`;
          if (sourceHead >= 100) {
            yield* sql`UPDATE orchestration_v2_projection_subagents
            SET updated_at='2026-10-27T10:03:00Z',payload_json=json_set(payload_json,'$.progress','Second revision')
            WHERE subagent_id=${task}`;
          }
          yield* sql`INSERT INTO orchestration_v2_projection_provider_turns
          (provider_turn_id,thread_id,provider_thread_id,node_id,ordinal,status,payload_json)
          VALUES ('fixture-usage-turn',${child},'fixture-provider','fixture-node',10,'completed',
            '{"tokenUsage":{"usedTokens":234,"updatedAt":"2026-10-27T10:03:00Z"}}')`;
          return yield* records;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: database(source) })));

        assert.lengthOf(expected.project, 1);
        assert.equal(expected.project[0]?.auto_pull, 1);
        assert.lengthOf(expected.threads, 2);
        assert.equal(expected.threads.find((row) => row.thread_id === child)?.parent_id, parent);
        assert.lengthOf(expected.chat, 3);
        assert.deepEqual(expected.chat.map((row) => row.thread_id).sort(), [child, parent, parent]);
        assert.lengthOf(expected.tasks, 1);
        assert.equal(expected.tasks[0]?.child_thread_id, child);
        assert.equal(expected.tasks[0]?.status, "running");

        // The source connection has closed. Copy the whole disposable userdata directory,
        // as a user would do with Core stopped; don't copy a live WAL database file.
        yield* fs.copy(source, backup);
        yield* fs.copy(source, candidate);
        const verify = (dir: string) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            assert.equal(yield* head, migrationManifest.at(-1)?.[0]);
            assert.deepStrictEqual(yield* records, expected);
            assert.deepEqual(
              yield* sql`SELECT detail FROM core_task_progress WHERE subagent_id=${task} ORDER BY id`,
              sourceHead === 99
                ? [{ detail: "Draft saved" }]
                : [{ detail: "Draft saved" }, { detail: "Second revision" }],
            );
            assert.deepEqual(
              yield* sql`SELECT json_extract(payload_json,'$.tokenUsage.usedTokens') AS tokens,
                   shell_usage_date = julianday('2026-10-27T10:03:00Z') AS date_ok
               FROM orchestration_v2_projection_provider_turns WHERE provider_turn_id='fixture-usage-turn'`,
              [{ tokens: 234, date_ok: 1 }],
            );
            assert.deepStrictEqual(yield* sql`PRAGMA integrity_check`, [{ integrity_check: "ok" }]);
            const saved = yield* decodeSettings(yield* fs.readFileString(settings(dir)));
            assert.equal(saved.responseStreamingMode, "turn");
            assert.equal(saved.projectSettingsOverrides[project]?.defaultAutoPull, true);
          }).pipe(Effect.provide(Sqlite.layerFromPath(database(dir))));

        yield* verify(candidate);
        yield* verify(candidate); // close and reopen the migrated DB; no replay or duplicates
        // Model an unusable candidate profile *after* a clean shutdown. The recovery
        // uses the untouched pre-upgrade backup, never a downgrade of the damaged DB.
        yield* fs.writeFileString(database(candidate), "invalid fixture, not a database");
        const failure = yield* Effect.flip(verify(candidate));
        assert.include(String(failure), "damaged or is not a SQLite database");
        assert.equal(
          yield* head.pipe(Effect.provide(NodeSqliteClient.layer({ filename: database(backup) }))),
          sourceHead,
        );
        yield* fs.copy(backup, recovery);
        yield* verify(recovery);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
