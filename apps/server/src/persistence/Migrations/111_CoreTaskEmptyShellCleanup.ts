import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Never put an unconfirmed draft in the card index, search, anchors or sequence.
  yield* sql`CREATE TABLE IF NOT EXISTS core_task_drafts (
    card_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, root_thread_id TEXT NOT NULL,
    run_id TEXT NOT NULL REFERENCES orchestration_v2_projection_runs(run_id) ON DELETE CASCADE,
    message_id TEXT NOT NULL, title TEXT NOT NULL, goal TEXT NOT NULL, excerpt TEXT NOT NULL, created_at TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS core_task_drafts_run ON core_task_drafts(run_id)`;
  // A committed assignment can precede its first board read. Keep its excerpt until projection.
  yield* sql`CREATE TRIGGER IF NOT EXISTS core_task_expire_drafts AFTER UPDATE OF status ON orchestration_v2_projection_runs
    WHEN NEW.status NOT IN ('preparing','starting','running','waiting')
    BEGIN
      DELETE FROM core_task_drafts WHERE run_id=NEW.run_id AND (
        NEW.status='rolled_back' OR NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_subagents s
          WHERE s.thread_id=NEW.thread_id AND s.run_id=NEW.run_id AND s.origin='app_owned'
            AND coalesce(json_extract(s.payload_json,'$.createdBy'),'agent')!='user'
            AND 'task:'||json_extract(s.payload_json,'$.projectTaskThreadId')=core_task_drafts.card_id
        )
      );
    END`;

  // Only an actual downstream dispatch can supersede a shell. Protect assignments still waiting for projection.
  const shells = yield* sql<{ id: string; revision: number; at: string }>`
    WITH downstream AS (
      SELECT DISTINCT n.source_card_id AS id, dest.root_thread_id, dest.project_id
      FROM core_task_timeline_nodes n JOIN core_project_tasks dest ON dest.card_id=n.card_id
      WHERE n.kind='dispatch' AND n.assignment_id IS NOT NULL AND n.source_card_id!=n.card_id
        AND n.root_thread_id=dest.root_thread_id AND dest.status!='deleted' AND n.node_id NOT GLOB 'merged/*'
    ), assigned AS MATERIALIZED (
      SELECT s.thread_id,'task:'||coalesce(json_extract(s.payload_json,'$.projectTaskThreadId'),
        json_extract(c.payload_json,'$.lineage.projectTaskThreadId'),s.child_thread_id,s.subagent_id) AS card
      FROM orchestration_v2_projection_subagents s
      LEFT JOIN orchestration_v2_projection_threads c ON c.thread_id=s.child_thread_id
      WHERE s.origin='app_owned' AND s.thread_id IN (SELECT root_thread_id FROM downstream)
    )
    UPDATE core_project_tasks AS t SET status='closed',completion_mode='manual_closed',
      closed_at=coalesce(closed_at,updated_at)
    FROM downstream d
    WHERE t.card_id=d.id AND t.project_id=d.project_id AND t.root_thread_id=d.root_thread_id
      AND t.status IN ('open','in_progress','completed') AND coalesce(t.archive_summary,'')=''
      AND NOT EXISTS(SELECT 1 FROM core_task_thread_bindings b WHERE b.card_id=t.card_id)
      AND NOT EXISTS(SELECT 1 FROM assigned a WHERE a.thread_id=t.root_thread_id AND a.card=t.card_id)
      AND NOT EXISTS(SELECT 1 FROM core_task_timeline_nodes n WHERE n.card_id=t.card_id
        AND (n.kind NOT IN ('user_request','task_lifecycle') OR n.assignment_id IS NOT NULL OR n.tool_count>0))
    RETURNING card_id AS id,current_revision AS revision,closed_at AS at`;
  for (const shell of shells) {
    if (shell.revision > 1)
      yield* sql`INSERT INTO core_task_revisions(card_id,revision_num,summary,completed_at)
        VALUES(${shell.id},${shell.revision},'空修订已归档，执行由下游任务承接。',${shell.at})
        ON CONFLICT DO NOTHING`;
  }
});
