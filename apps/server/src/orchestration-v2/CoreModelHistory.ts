import {
  type CoreModelHistory,
  type ProjectCoordinator,
  type ProjectId,
  type ProviderInstanceId,
  type ThreadId,
} from "@t3tools/contracts";
import { projectReportId } from "@t3tools/shared/coreProjectMemory";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const readCoreModelHistory = Effect.fn("CoreModelHistory.read")(function* (
  projectId: ProjectId,
  rootThreadId: ThreadId,
  config?: ProjectCoordinator,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    id: string;
    instanceId: ProviderInstanceId;
    model: string | null;
    started: string | null;
    finished: string | null;
    status: "completed" | "failed";
    revision: string | null;
    choice: string | null;
  }>`
    SELECT o.choice, s.subagent_id AS id, s.report_revision AS revision, s.started_at AS started,s.completed_at AS finished,s.status,
      COALESCE(json_extract(s.payload_json,'$.providerInstanceId'),json_extract(s.payload_json,'$.modelSelection.instanceId'),s.provider) AS instanceId,
      COALESCE(NULLIF(json_extract(s.payload_json,'$.executedModel'),''),json_extract(s.payload_json,'$.modelSelection.model'),json_extract(s.payload_json,'$.model')) AS model
    FROM orchestration_v2_projection_subagents s
    JOIN orchestration_v2_projection_threads root ON root.thread_id=s.thread_id AND root.project_id=${projectId} AND root.deleted_at IS NULL
    JOIN orchestration_v2_projection_threads child ON child.thread_id=s.child_thread_id AND child.project_id=${projectId} AND child.deleted_at IS NULL
    LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id=s.thread_id AND r.run_id=s.run_id
    LEFT JOIN core_model_outcomes o ON o.assignment_id=s.subagent_id AND o.project_id=${projectId}
      AND o.root_thread_id=s.thread_id AND o.revision=COALESCE(s.report_revision,s.updated_at)
    WHERE s.thread_id=${rootThreadId} AND s.origin='app_owned' AND s.status IN ('completed','failed')
      AND r.status IS NOT 'rolled_back'
      AND NOT (json_extract(s.payload_json,'$.createdBy') IS 'user' AND
        (json_type(s.payload_json,'$.followupToAssignmentId') IS 'text' OR json_type(s.payload_json,'$.quote') IS 'object'))
    ORDER BY s.started_at DESC, s.subagent_id DESC LIMIT 300`;
  const groups = Map.groupBy(rows, (row) => JSON.stringify([row.instanceId, row.model]));
  const history: CoreModelHistory[] = [];
  for (const group of groups.values()) {
    const { instanceId, model } = group[0]!;
    if (!model || !instanceId) continue;
    const durations: number[] = [];
    let completedCount = 0,
      acceptedCount = 0,
      returnedCount = 0;
    for (const row of group) {
      if (row.status !== "completed") continue;
      completedCount++;
      if (row.started && row.finished) {
        const elapsed = Date.parse(row.finished) - Date.parse(row.started);
        if (Number.isFinite(elapsed) && elapsed > 0) durations.push(elapsed);
      }
      const review = config?.reportReviews?.[projectReportId(row.id)];
      if (review && review.revision === row.revision) {
        if (review.outcome === "accepted") acceptedCount++;
        else returnedCount++;
      }
    }
    durations.sort((a, b) => a - b);
    const middle = Math.floor(durations.length / 2);
    const medianDurationMs = durations.length
      ? Math.round((durations[middle]! + durations[Math.floor((durations.length - 1) / 2)]!) / 2)
      : null;
    const adoptedCount = group.filter((r) => r.choice === "adopted").length;
    const rejectedCount = group.filter((r) => r.choice === "rejected").length;
    history.push({
      ...(adoptedCount + rejectedCount ? { adoptedCount, rejectedCount } : {}),
      instanceId,
      model,
      completedCount,
      acceptedCount,
      returnedCount,
      failedCount: group.length - completedCount,
      sampleCount: durations.length,
      medianDurationMs,
    });
  }
  return history;
});
