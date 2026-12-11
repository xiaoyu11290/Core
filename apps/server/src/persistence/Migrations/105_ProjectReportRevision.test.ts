import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import { projectReportId, reportRevision } from "@t3tools/shared/coreProjectMemory";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";

it.effect("backfills old completed deliveries across batches without changing their text", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 104 });
    const text = "原始交付".repeat(2048);
    const payload = JSON.stringify({ result: text });
    for (let i = 0; i < 19; i++) {
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
      (subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
      VALUES (${"r" + i},'root','node','codex','worker','app_owned',${i === 18 ? "running" : "completed"},'t','t',${payload})`;
    }
    yield* runMigrations({ toMigrationInclusive: 105 });
    const rows = yield* sql<{
      id: string;
      revision: string | null;
      body: string;
    }>`SELECT subagent_id AS id,report_revision AS revision,payload_json AS body FROM orchestration_v2_projection_subagents ORDER BY rowid`;
    assert.lengthOf(rows, 19);
    for (const row of rows) {
      assert.equal(row.body, payload);
      assert.equal(
        row.revision,
        row.id === "r18"
          ? null
          : reportRevision({ id: projectReportId(row.id), source: ThreadId.make("worker"), text }),
      );
    }
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
