import { ThreadId } from "@t3tools/contracts";
import { projectDeliveryRevision } from "@t3tools/shared/coreProjectMemory";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE orchestration_v2_projection_subagents ADD COLUMN report_revision TEXT`;
  let cursor = 0;
  while (true) {
    const rows = yield* sql<{ row: number; id: string; source: string; text: string }>`
      SELECT rowid AS row, subagent_id AS id, child_thread_id AS source, json_extract(payload_json,'$.result') AS text
      FROM orchestration_v2_projection_subagents WHERE rowid > ${cursor} AND origin='app_owned'
        AND status='completed' AND child_thread_id IS NOT NULL AND json_valid(payload_json)
        AND json_type(payload_json,'$.result')='text'
      ORDER BY rowid LIMIT 16`;
    if (!rows.length) break;
    for (const row of rows) {
      yield* sql`UPDATE orchestration_v2_projection_subagents
        SET report_revision=${projectDeliveryRevision(row.id, ThreadId.make(row.source), row.text)}
        WHERE rowid=${row.row}`;
    }
    cursor = rows[rows.length - 1]!.row;
  }
});
