import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE core_task_progress (
    id INTEGER PRIMARY KEY, subagent_id TEXT NOT NULL REFERENCES orchestration_v2_projection_subagents(subagent_id) ON DELETE CASCADE,
    at TEXT NOT NULL, detail TEXT NOT NULL)`;
  yield* sql`CREATE INDEX core_task_progress_member_time ON core_task_progress(subagent_id, at)`;
  const activeProgress = sql.literal(`NEW.status IN ('pending','running','waiting')
    AND length(trim(json_extract(NEW.payload_json,'$.progress')))>0`);
  const append = sql.literal(`INSERT INTO core_task_progress(subagent_id,at,detail)
    SELECT NEW.subagent_id, NEW.updated_at, trim(json_extract(NEW.payload_json,'$.progress'))
    WHERE NOT EXISTS (SELECT 1 FROM core_task_progress WHERE subagent_id=NEW.subagent_id AND at=NEW.updated_at
      AND detail=trim(json_extract(NEW.payload_json,'$.progress')));`);
  yield* sql`CREATE TRIGGER core_task_progress_insert AFTER INSERT ON orchestration_v2_projection_subagents
    WHEN ${activeProgress} BEGIN ${append} END`;
  yield* sql`CREATE TRIGGER core_task_progress_update AFTER UPDATE OF payload_json ON orchestration_v2_projection_subagents
    WHEN ${activeProgress} AND trim(json_extract(OLD.payload_json,'$.progress')) IS NOT trim(json_extract(NEW.payload_json,'$.progress'))
    BEGIN ${append} END`;
  yield* sql`INSERT INTO core_task_progress(subagent_id,at,detail)
    SELECT subagent_id,updated_at,trim(json_extract(payload_json,'$.progress')) FROM orchestration_v2_projection_subagents
    WHERE status IN ('pending','running','waiting') AND length(trim(json_extract(payload_json,'$.progress')))>0`;
});
