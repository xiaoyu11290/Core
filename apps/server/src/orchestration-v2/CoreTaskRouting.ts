import { MessageId, ThreadId, type OrchestrationV2Subagent, type RunId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export interface CoreTaskOwner {
  readonly threadId: ThreadId;
  readonly title: string;
}

export interface CoreTaskRouting {
  readonly revision: MessageId;
  readonly steering: boolean;
  readonly owners: ReadonlyArray<CoreTaskOwner>;
}

// User messages and child ownership are projections of durable events. In particular a completion
// wake can sit between two user requests; it must not make us lose the preceding assignment.
export const readCoreTaskRouting = Effect.fn("CoreTaskRouting.read")(function* (
  threadId: ThreadId,
  runId: RunId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    readonly steering: number;
    readonly revision: string;
    readonly child_thread_id: string | null;
    readonly title: string | null;
  }>`
    WITH current_request AS (
      SELECT r.ordinal, json_extract(r.payload_json, '$.userMessageId') AS initial_message_id
      FROM orchestration_v2_projection_runs r
      WHERE r.thread_id = ${threadId} AND r.run_id = ${runId}
    ), direct_inputs AS (
      SELECT m.message_id, m.created_at, m.rowid AS ordinal
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id = ${threadId} AND m.run_id = ${runId} AND m.role = 'user'
        AND json_extract(m.payload_json, '$.createdBy') = 'user'
        AND json_type(m.payload_json, '$.notification') IS NULL
        AND json_type(m.payload_json, '$.delegatedCompletion') IS NULL
    ), latest_input AS (
      SELECT COALESCE(
        (SELECT message_id FROM direct_inputs ORDER BY created_at DESC, ordinal DESC LIMIT 1),
        (SELECT initial_message_id FROM current_request)
      ) AS message_id
    ), previous_user_request AS (
      SELECT r.run_id
      FROM orchestration_v2_projection_runs r
      JOIN orchestration_v2_projection_messages m
        ON m.message_id = json_extract(r.payload_json, '$.userMessageId')
      WHERE r.thread_id = ${threadId} AND r.ordinal < (SELECT ordinal FROM current_request)
        AND m.role = 'user'
        AND json_extract(m.payload_json, '$.createdBy') = 'user'
        AND json_type(m.payload_json, '$.notification') IS NULL
        AND json_type(m.payload_json, '$.delegatedCompletion') IS NULL
      ORDER BY r.ordinal DESC
      LIMIT 1
    ), owners AS (
      SELECT child.thread_id, child.title,
        MAX(CASE WHEN task.run_id = ${runId} THEN 1 ELSE 0 END) AS current_owner,
        MAX(task.updated_at) AS updated_at
      FROM orchestration_v2_projection_subagents task
      JOIN orchestration_v2_projection_threads child ON child.thread_id = task.child_thread_id
      JOIN orchestration_v2_projection_threads parent ON parent.thread_id = task.thread_id
      WHERE task.thread_id = ${threadId} AND task.origin = 'app_owned'
        AND task.status != 'cancelled' AND child.project_id = parent.project_id
        AND child.archived_at IS NULL AND child.deleted_at IS NULL
        AND json_extract(child.payload_json, '$.lineage.relationshipToParent') = 'subagent'
        AND json_extract(child.payload_json, '$.lineage.parentThreadId') = ${threadId}
        AND (
          task.run_id = ${runId}
          OR (
            task.run_id = (SELECT run_id FROM previous_user_request)
            AND EXISTS (SELECT 1 FROM direct_inputs)
          )
        )
      GROUP BY child.thread_id, child.title
    )
    SELECT (SELECT COUNT(*) FROM direct_inputs) > 1 AS steering,
      latest_input.message_id AS revision, owners.thread_id AS child_thread_id, owners.title
    FROM current_request CROSS JOIN latest_input
    LEFT JOIN owners ON (owners.current_owner = 1 OR NOT EXISTS (
      SELECT 1 FROM owners WHERE current_owner = 1
    ))
    ORDER BY owners.updated_at DESC, owners.thread_id
  `;
  const current = rows[0];
  if (!current) return null;
  return {
    revision: MessageId.make(current.revision),
    steering: current.steering === 1,
    owners: rows.flatMap((row) =>
      row.child_thread_id && row.title
        ? [{ threadId: ThreadId.make(row.child_thread_id), title: row.title }]
        : [],
    ),
  } satisfies CoreTaskRouting;
});

function describeOwners(owners: ReadonlyArray<CoreTaskOwner>): string {
  return owners
    .slice(0, 5)
    .map(({ title, threadId }) => `${title.replace(/\s+/g, " ").slice(0, 100)} (${threadId})`)
    .join("、");
}

export function coreTaskRoutingBrief(context: CoreTaskRouting | null): string {
  if (!context?.owners.length) return "";
  const owners = describeOwners(context.owners);
  return context.steering
    ? `这是用户对当前工作的引导。把更新交回 ${owners}，用 t3_thread_send 保留原上下文。`
    : `本轮或上轮的负责人：${owners}。同一交付物续办时使用 t3_thread_send；确有独立产物时用 independentWork 说明新产物和分工理由。`;
}

export function newCoreTaskIssue(
  context: CoreTaskRouting | null,
  options: { readonly independent: boolean; readonly revision?: MessageId },
): string | undefined {
  if (options.revision !== undefined && options.revision !== context?.revision)
    return "派单等待期间收到更新的要求。请依据最新消息重新分派。";
  if (!context?.owners.length) return;
  if (context.steering)
    return `这是当前工作的引导更新。请把新要求用 t3_thread_send 发给对应负责人：${describeOwners(context.owners)}。需要另起一项工作时，请让用户从主会话发送新任务。`;
  if (!options.independent)
    return `本轮或上一条用户请求已有分工：${describeOwners(context.owners)}。同一交付物用 t3_thread_send 续办。确有独立交付或复核时，在 delegate_task 的 independentWork 中说明新产物和原因。`;
}

export function coreTaskSendIssue(context: CoreTaskRouting | null, target: ThreadId) {
  if (
    !context?.steering ||
    context.owners.length === 0 ||
    context.owners.some(({ threadId }) => threadId === target)
  )
    return;
  return `当前引导的负责人是 ${describeOwners(context.owners)}。请将新增要求发给对应负责人。`;
}

export function latestCoreTaskForOwner(
  tasks: ReadonlyArray<OrchestrationV2Subagent>,
  owner: ThreadId,
): OrchestrationV2Subagent | undefined {
  const assignedAt = (task: OrchestrationV2Subagent) =>
    (task.startedAt ?? task.updatedAt).epochMilliseconds;
  return tasks
    .filter(
      (task) =>
        task.origin === "app_owned" && task.childThreadId === owner && task.status !== "cancelled",
    )
    .toSorted(
      (left, right) =>
        assignedAt(right) - assignedAt(left) ||
        right.updatedAt.epochMilliseconds - left.updatedAt.epochMilliseconds,
    )[0];
}
