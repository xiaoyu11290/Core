import type { CoreTaskActivity, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

type Usage = NonNullable<CoreTaskActivity["usage"]>[number];

export const readTaskUsage = Effect.fn("CoreProjects.readTaskUsage")(function* (
  relatedRuns: Statement.Fragment,
  sharedRuns: string,
  card: string | null,
  projectId: ProjectId,
) {
  const sql = yield* SqlClient.SqlClient;
  // A reused worker may have an explicit card but no identifiable stage. Bill that run only to the card.
  // tokenUsage describes the context window. Only turnTokenUsage contains per-turn counters.
  const rows = yield* sql<Omit<Usage, "shared"> & { shared: number }>`
    ${relatedRuns},
    attributed AS (
      SELECT thread_id,run_id,actor_role,member FROM related
      UNION
      SELECT r.thread_id, r.run_id, 'worker', NULL
      FROM (SELECT DISTINCT child_thread_id FROM root_work) w
      CROSS JOIN orchestration_v2_projection_threads t ON t.thread_id=w.child_thread_id AND t.project_id=${projectId} AND t.deleted_at IS NULL
      CROSS JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id
      WHERE ${card} IS NOT NULL AND r.status!='rolled_back'
        AND json_extract(r.payload_json,'$.projectTaskThreadId')=${card}
        AND json_extract(r.payload_json,'$.delegatedTaskId') IS NULL
        AND NOT EXISTS (SELECT 1 FROM related x WHERE x.run_id=r.run_id)
    ), measured AS (
      SELECT x.member AS memberId, CASE WHEN pt.provider_thread_id!=a.provider_thread_id THEN 'native' ELSE x.actor_role END AS role,
        x.run_id IN (SELECT value FROM json_each(${sharedRuns})) AS shared,
        COALESCE(json_extract(pt.payload_json,'$.model'),
          CASE WHEN json_array_length(pt.payload_json,'$.turnTokenUsage.models')=1
            THEN json_extract(pt.payload_json,'$.turnTokenUsage.models[0]') END,
          CASE WHEN pt.provider_thread_id=a.provider_thread_id THEN json_extract(r.payload_json,'$.modelSelection.model') END) AS model,
        json_extract(pt.payload_json,'$.turnTokenUsage.usageStatus') AS status,
        json_extract(pt.payload_json,'$.turnTokenUsage.inputTokens') AS inputs,
        json_extract(pt.payload_json,'$.turnTokenUsage.outputTokens') AS outputs
      FROM attributed x
      CROSS JOIN orchestration_v2_projection_runs r ON r.run_id=x.run_id AND r.thread_id=x.thread_id
      CROSS JOIN orchestration_v2_projection_run_attempts a ON a.run_id=x.run_id AND a.thread_id=x.thread_id
      CROSS JOIN orchestration_v2_projection_provider_turns pt ON pt.run_attempt_id=a.attempt_id AND pt.thread_id=a.thread_id
      WHERE r.status!='rolled_back' AND json_extract(pt.payload_json,'$.turnTokenUsage.localCommand') IS NOT 1
    )
    SELECT role, memberId, shared, model, SUM(inputs) AS inputTokens, SUM(outputs) AS outputTokens, COUNT(*) AS turns,
      SUM(status IS NOT 'complete' OR inputs IS NULL OR outputs IS NULL) AS incomplete
    FROM measured GROUP BY role,memberId,shared,model ORDER BY shared,role,model,memberId`;
  return rows.map((row) => ({ ...row, shared: !!row.shared }));
});
