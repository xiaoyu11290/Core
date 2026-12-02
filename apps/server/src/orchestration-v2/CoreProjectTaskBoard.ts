import {
  isOrchestrationV2WorkActive,
  type CoreProjectTask,
  type CoreTaskBoard,
  type CoreTaskBoardInput,
  type CoreTaskMember,
  type OrchestrationV2RunStatus,
  type ProjectCoordinator,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { readTaskActivity } from "./CoreTaskActivity.ts";

type Task = {
  id: string;
  revision: string;
  number: number | null;
  title: string;
  updatedAt: string;
  running: boolean;
  summaryAfter: string;
  missingOutcomeTime: boolean;
  lastRun: OrchestrationV2RunStatus | null;
  members: Map<string, CoreTaskMember>;
};
const activeRuns = new Set<OrchestrationV2RunStatus>([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);
const closedPageSize = 20;
const encodeRunIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

function taskState(
  task: Task,
  members: ReadonlyArray<CoreTaskMember>,
  override: NonNullable<ProjectCoordinator["taskDispositions"]>[string] | undefined,
  now: number,
) {
  const executing =
    task.running || members.some((member) => isOrchestrationV2WorkActive(member.status));
  let state: CoreProjectTask["state"];
  if (typeof override === "object" && override.snoozedUntil > now) state = "snoozed";
  else if (executing) state = "active";
  else if (override === "closed") state = "closed";
  else if (task.lastRun === "failed" || members.some((member) => member.status === "failed"))
    state = "attention";
  else if (override === "open" || typeof override === "object") state = "open";
  else if (
    task.lastRun === "interrupted" ||
    task.lastRun === "cancelled" ||
    members.some((member) => member.status === "interrupted" || member.status === "cancelled")
  )
    state = "stopped";
  else state = "completed";
  return { state, executing };
}

export const readProjectTaskBoard = Effect.fn("CoreProjects.readTaskBoard")(function* (
  input: CoreTaskBoardInput,
  config: ProjectCoordinator,
) {
  const sql = yield* SqlClient.SqlClient;
  const root = input.rootThreadId;
  // The chat snapshot drops old turns. Read only labels and status from the durable projections.
  const [runs, members] = yield* Effect.all([
    sql<{
      id: string;
      title: string | null;
      actor: string | null;
      inputAt: string | null;
      receipt: number;
      status: OrchestrationV2RunStatus;
      at: string;
      continuation: string | null;
      notification: string | null;
      yielded: number;
    }>`SELECT r.run_id AS id, r.status, COALESCE(r.completed_at,r.requested_at) AS at,
      m.created_at AS inputAt, json_type(m.payload_json,'$.delegatedCompletion')='object' AS receipt,
      substr(json_extract(m.payload_json,'$.text'),1,150) AS title,
      CASE WHEN m.role='user' THEN COALESCE(json_extract(m.payload_json,'$.createdBy'),'user') END AS actor,
      COALESCE(json_type(m.payload_json,'$.notification'),json_type(m.payload_json,'$.idleCompaction')) AS notification,
      COALESCE(json_extract(m.payload_json,'$.delegatedCompletion.parentRunId'),
               json_extract(r.payload_json,'$.restartContinuationOfRunId'),
               json_extract(r.payload_json,'$.manualContinuationOfRunId'),
               json_extract(r.payload_json,'$.usageLimitContinuationOfRunId'),
               (SELECT cited.run_id FROM json_each(m.payload_json,'$.context.records') ref
                JOIN orchestration_v2_projection_messages cited ON cited.message_id=json_extract(ref.value,'$.citation.messageId')
                WHERE json_extract(ref.value,'$.kind')='response' AND cited.thread_id=r.thread_id
                  AND cited.role='assistant' AND json_extract(ref.value,'$.citation.threadId')=r.thread_id LIMIT 1),
               (SELECT MIN(s.run_id) FROM orchestration_v2_projection_subagents s
                WHERE json_extract(m.payload_json,'$.createdBy')='agent' AND s.thread_id=r.thread_id
                  AND s.child_thread_id=json_extract(m.payload_json,'$.senderThreadId')
                  AND m.created_at>=s.started_at AND (s.completed_at IS NULL OR m.created_at<=s.completed_at)
                HAVING COUNT(*)=1)) AS continuation,
      json_extract(r.payload_json,'$.delegationYieldAttemptId') IS NOT NULL AS yielded
      FROM orchestration_v2_projection_runs r
      LEFT JOIN orchestration_v2_projection_messages m ON m.thread_id=r.thread_id AND m.message_id = COALESCE((
        SELECT first.message_id FROM orchestration_v2_projection_messages first
        WHERE first.thread_id=r.thread_id AND first.run_id=r.run_id AND first.role='user'
        ORDER BY first.created_at,first.rowid LIMIT 1
      ),json_extract(r.payload_json,'$.userMessageId'))
      WHERE r.thread_id=${root} ORDER BY r.ordinal`,
    sql<CoreTaskMember & { runId: string | null; updatedAt: string; completedAt: string | null }>`
      SELECT s.subagent_id AS id, s.run_id AS runId, s.updated_at AS updatedAt, s.completed_at AS completedAt, s.status,
        COALESCE(NULLIF(json_extract(s.payload_json,'$.title'),''), json_extract(s.payload_json,'$.remoteChild.title'),
                 child.title, substr(json_extract(s.payload_json,'$.prompt'),1,100), '') AS title,
        COALESCE(json_extract(s.payload_json,'$.driver'),s.provider) AS driver,
        COALESCE(json_extract(s.payload_json,'$.providerInstanceId'),s.provider) AS instanceId,
        CASE WHEN child.deleted_at IS NULL THEN COALESCE(s.child_thread_id,json_extract(s.payload_json,'$.remoteChild.threadId')) END AS threadId,
        json_extract(s.payload_json,'$.remoteChild.environmentId') AS environmentId,
        substr(COALESCE(NULLIF(json_extract(s.payload_json,'$.result'),''),json_extract(s.payload_json,'$.progress'),''),1,240) AS detail
      FROM orchestration_v2_projection_subagents s
      LEFT JOIN orchestration_v2_projection_threads child ON child.thread_id=s.child_thread_id
      WHERE s.thread_id=${root} ORDER BY s.started_at,s.rowid`,
  ]);
  const groups = new Map<string, Task>();
  const runGroups = new Map<string, Task>();
  const rolledBack = new Set<string>();
  const assignedRuns = new Set(members.map((member) => member.runId));
  const selectedMembers: CoreTaskMember[] = [];
  let nextNumber = 1;
  for (const run of runs) {
    let group = run.continuation ? runGroups.get(run.continuation) : undefined;
    if (!group) {
      if (run.notification || (run.actor !== "user" && !assignedRuns.has(run.id))) continue;
      group = {
        id: run.id,
        revision: run.id,
        number: nextNumber++,
        title:
          run.actor === "user"
            ? ((run.title ?? "")
                .split("\n")
                .find((s) => s.trim())
                ?.trim() ?? "")
            : "",
        updatedAt: run.at,
        members: new Map(),
        running: false,
        summaryAfter: "",
        missingOutcomeTime: false,
        lastRun: null,
      };
    }
    runGroups.set(run.id, group);
    if (run.status === "rolled_back") {
      rolledBack.add(run.id);
      continue;
    }
    groups.set(group.id, group);
    if (run.actor === "user") group.revision = run.id;
    if ((run.actor === "user" || run.receipt) && run.inputAt && run.inputAt > group.summaryAfter)
      group.summaryAfter = run.inputAt;
    group.running ||= activeRuns.has(run.status);
    group.lastRun = run.yielded && run.status === "interrupted" ? "completed" : run.status;
    if (run.at > group.updatedAt) group.updatedAt = run.at;
  }
  for (const { runId, updatedAt, completedAt, ...member } of members) {
    if (runId && rolledBack.has(runId)) continue;
    let group = runId ? runGroups.get(runId) : undefined;
    if (!group) {
      if (runId) continue;
      group = {
        id: member.id,
        revision: member.id,
        number: null,
        title: member.title,
        updatedAt,
        members: new Map(),
        running: false,
        summaryAfter: "",
        missingOutcomeTime: false,
        lastRun: null,
      };
      groups.set(group.id, group);
    }
    if (group.id === input.activityTaskId) selectedMembers.push(member);
    if (completedAt && completedAt > group.summaryAfter) group.summaryAfter = completedAt;
    if (!isOrchestrationV2WorkActive(member.status) && !completedAt)
      group.missingOutcomeTime = true;
    const key = member.threadId ? `${member.environmentId ?? ""}\0${member.threadId}` : member.id;
    const previous = group.members.get(key);
    if (
      !previous ||
      !isOrchestrationV2WorkActive(previous.status) ||
      isOrchestrationV2WorkActive(member.status)
    )
      group.members.set(key, member);
    if (!group.title) group.title = member.title;
    if (updatedAt > group.updatedAt) group.updatedAt = updatedAt;
  }
  const now = yield* Clock.currentTimeMillis;
  const open: CoreProjectTask[] = [],
    closed: CoreProjectTask[] = [];
  let nextWakeAt: number | null = null;
  const counts: Record<string, number> = {};
  for (const group of groups.values()) {
    const override = config.taskDispositions?.[group.revision];
    const members = [...group.members.values()];
    const { state, executing } = taskState(group, members, override, now);
    counts[state] = (counts[state] ?? 0) + 1;
    if (state === "snoozed" && typeof override === "object")
      nextWakeAt = Math.min(nextWakeAt ?? Infinity, override.snoozedUntil);
    const bucket =
      state === "completed" || state === "closed" || state === "stopped" ? closed : open;
    bucket.push({
      id: group.id,
      revision: group.revision,
      reply: null,
      number: group.number,
      title: group.title,
      updatedAt: group.updatedAt,
      members,
      state,
      executing,
    });
  }
  const byRecent = (a: CoreProjectTask, b: CoreProjectTask) =>
    b.updatedAt.localeCompare(a.updatedAt) ||
    (b.number ?? 0) - (a.number ?? 0) ||
    a.id.localeCompare(b.id);
  const page = closed.sort(byRecent).slice(input.closedOffset, input.closedOffset + closedPageSize);
  const visible = new Set([...open, ...page].map((t) => t.id));
  const selected = input.activityTaskId ? groups.get(input.activityTaskId) : undefined;
  if (selected) visible.add(selected.id);
  const runIds = [...runGroups].flatMap(([runId, group]) =>
    visible.has(group.id) && !rolledBack.has(runId) ? [runId] : [],
  );
  const replies = new Map<string, NonNullable<CoreProjectTask["reply"]>>();
  if (runIds.length) {
    const rows = yield* sql<
      NonNullable<CoreProjectTask["reply"]> & { runId: string; beganAt: string; runStatus: string }
    >`
      SELECT i.run_id AS runId, i.turn_item_id AS itemId, json_extract(i.payload_json,'$.messageId') AS messageId,
             COALESCE(json_extract(i.payload_json,'$.startedAt'),i.updated_at) AS beganAt, r.status AS runStatus,
             substr(json_extract(i.payload_json,'$.text'),1,320) AS text
      FROM json_each(${encodeRunIds(runIds)}) wanted
      CROSS JOIN orchestration_v2_projection_turn_items i ON i.turn_item_id = (
        SELECT candidate.turn_item_id FROM orchestration_v2_projection_turn_items candidate
        WHERE candidate.thread_id=${root} AND candidate.run_id=wanted.value AND candidate.type='assistant_message'
          AND candidate.status='completed' AND COALESCE(json_extract(candidate.payload_json,'$.phase'),'final_answer')='final_answer'
          AND length(trim(json_extract(candidate.payload_json,'$.text')))>0
        ORDER BY candidate.ordinal DESC LIMIT 1)
      JOIN orchestration_v2_projection_runs r ON r.run_id=i.run_id
      ORDER BY r.ordinal,i.ordinal`;
    for (const { runId, beganAt, runStatus, ...reply } of rows) {
      const group = runGroups.get(runId)!;
      replies.set(group.id, {
        ...reply,
        isSummary:
          runStatus === "completed" &&
          !group.running &&
          !group.missingOutcomeTime &&
          beganAt >= group.summaryAfter &&
          ![...group.members.values()].some((member) => isOrchestrationV2WorkActive(member.status)),
      });
    }
  }
  const selectedReply = selected && replies.get(selected.id);
  const activity = selected
    ? yield* readTaskActivity({
        projectId: input.projectId,
        root,
        taskId: selected.id,
        title: selected.title,
        number: selected.number,
        runIds: runIds.filter((id) => runGroups.get(id) === selected),
        members: selectedMembers,
        summaryId: selectedReply?.isSummary ? selectedReply.itemId : null,
        offset: input.activityOffset ?? 0,
      })
    : null;
  const withReply = (task: CoreProjectTask) => ({ ...task, reply: replies.get(task.id) ?? null });
  return {
    open: open.sort(byRecent).map(withReply),
    closed: page.map(withReply),
    closedTotal: closed.length,
    nextWakeAt,
    counts,
    ...(input.activityTaskId ? { activity } : {}),
  } satisfies CoreTaskBoard;
});
