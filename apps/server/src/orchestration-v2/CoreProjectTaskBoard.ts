import {
  isIndependentProjectTaskId,
  coreTaskCardId,
  isOrchestrationV2WorkActive,
  RunId,
  type CoreProjectTask,
  type CoreFileReview,
  type CoreTaskBoard,
  type CoreTaskBoardInput,
  type CoreTaskMember,
  type CoreTaskDiscussion,
  type CoreTaskSourceRequest,
  type OrchestrationV2RunStatus,
  type ProjectCoordinator,
  type ThreadId,
} from "@t3tools/contracts";
import { projectReportId, projectReviewStageKey } from "@t3tools/shared/coreProjectMemory";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { VerifiedFileRevisions } from "./CoreReviewFiles.ts";
import { discussionMilestones } from "./CoreDiscussionDigest.ts";
import { readTaskActivity } from "./CoreTaskActivity.ts";
import { activeWorkflowCards } from "./CoreWorkflowsStore.ts";

type BossRunRow = {
  id: string;
  rootThreadId: ThreadId;
  ordinal: number;
  title: string | null;
  actor: string | null;
  inputAt: string | null;
  requestedAt: string;
  receipt: number;
  routedTaskIdsJson: string | null;
  answeredChildThread: ThreadId | null;
  answeredAssignmentId: string | null;
  status: OrchestrationV2RunStatus;
  at: string;
  continuation: string | null;
  yielded: number;
};

type RootSubagentRow = CoreTaskMember & {
  discussionSource: string | null;
  stageTitle: string | null;
  reportRevision: string | null;
  rootThreadId: ThreadId;
  runId: string | null;
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
  rawChildThreadId: ThreadId | null;
  displacedChild: number;
  childTitle: string | null;
  projectTaskThreadId: ThreadId | null;
  lineageTaskThreadId: ThreadId | null;
  projectTaskTitle: string | null;
  quotedAssignmentId: string | null;
  directDiscussion: number;
  question: string;
  coreTaskRole: string | null;
  model: string | null;
};

type WorkerSubagentRow = CoreTaskMember & {
  discussionSource: string | null;
  directDiscussion: number;
  question: string;
  childTitle: string | null;
  stageTitle: string | null;
  reportRevision: string | null;
  managerThreadId: ThreadId;
  runId: string | null;
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
  model: string | null;
};

type ManagerRunRow = {
  managerThreadId: ThreadId;
  status: OrchestrationV2RunStatus;
  at: string;
  yielded: number;
};

type TaskGroup = {
  id: string;
  rootThreadId: ThreadId;
  includeLocalProgress: boolean;
  requiresReview: boolean;
  reviewStages: Map<string, RootSubagentRow>;
  discussions: Map<string, CoreTaskDiscussion>;
  latestDiscussion?: CoreTaskDiscussion;
  latestDelivery?: CoreProjectTask["latestDelivery"];
  currentStage?: string;
  isThreeTier: boolean;
  revision: string;
  number: number | null;
  createdAt: string;
  creationOrder: number;
  title: string;
  hasExplicitTitle?: boolean;
  updatedAt: string;
  running: boolean;
  summaryAfter: string;
  missingOutcomeTime: boolean;
  lastRun: OrchestrationV2RunStatus | null;
  managerThreadId: ThreadId | null;
  manager: CoreTaskMember | null;
  managerCompletedAt: string | null;
  managerLastRunStatus: OrchestrationV2RunStatus | null;
  managerLastRunAt: string | null;
  workers: Map<string, CoreTaskMember>;
  members: Map<string, CoreTaskMember>;
  allRootSubagents: CoreTaskMember[];
  allWorkerSubagents: CoreTaskMember[];
  bossRunIds: Set<string>;
  unsuccessfulWakes: string[];
  sourceRequest: CoreTaskSourceRequest | null;
};

const activeRuns = new Set<OrchestrationV2RunStatus>([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);
const closedPageSize = 20;
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeStringArray = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

function firstLine(text: string | null | undefined): string {
  return (
    (text ?? "")
      .split("\n")
      .find((s) => s.trim())
      ?.trim() ?? ""
  );
}

function normalizedRunStatus(
  status: OrchestrationV2RunStatus,
  yielded: number,
): OrchestrationV2RunStatus {
  return yielded && status === "interrupted" ? "completed" : status;
}

function memberDedupKey(member: Pick<CoreTaskMember, "id" | "threadId" | "environmentId">): string {
  return member.threadId ? `${member.environmentId ?? ""}\0${member.threadId}` : member.id;
}

function upsertMember(map: Map<string, CoreTaskMember>, member: CoreTaskMember) {
  const key = memberDedupKey(member);
  const previous = map.get(key);
  if (
    !previous ||
    !isOrchestrationV2WorkActive(previous.status) ||
    isOrchestrationV2WorkActive(member.status)
  ) {
    map.set(key, member);
  }
}

function taskState(
  task: TaskGroup,
  override: NonNullable<ProjectCoordinator["taskDispositions"]>[string] | undefined,
  now: number,
  verdicts: ReadonlyMap<string, "accepted" | "needs_work">,
) {
  const workers = [...task.workers.values()];
  const discussing = [...task.discussions.values()].some((item) =>
    isOrchestrationV2WorkActive(item.status),
  );
  const members = task.requiresReview
    ? [...task.reviewStages.values()]
    : [...task.members.values()];
  const executing =
    discussing ||
    (task.isThreeTier
      ? task.running ||
        (task.manager !== null && isOrchestrationV2WorkActive(task.manager.status)) ||
        workers.some((worker) => isOrchestrationV2WorkActive(worker.status))
      : task.running || workers.some((member) => isOrchestrationV2WorkActive(member.status)));

  const managerFollowUp =
    task.managerCompletedAt === null ||
    (task.managerLastRunAt !== null && task.managerLastRunAt > task.managerCompletedAt)
      ? task.managerLastRunStatus
      : null;

  let state: CoreProjectTask["state"];
  if (typeof override === "object" && override.snoozedUntil > now) state = "snoozed";
  else if (executing) state = "active";
  else if (override === "closed") state = "closed";
  else if (
    task.isThreeTier
      ? task.manager?.status === "failed" ||
        task.lastRun === "failed" ||
        managerFollowUp === "failed" ||
        (task.manager?.status !== "completed" &&
          workers.some((worker) => worker.status === "failed"))
      : task.lastRun === "failed" || members.some((member) => member.status === "failed")
  )
    state = "attention";
  else if ((override === "open" || typeof override === "object") && !task.requiresReview)
    state = "open";
  else if (
    task.isThreeTier
      ? task.manager?.status === "interrupted" ||
        task.manager?.status === "cancelled" ||
        managerFollowUp === "interrupted" ||
        managerFollowUp === "cancelled" ||
        task.lastRun === "interrupted" ||
        task.lastRun === "cancelled"
      : task.lastRun === "interrupted" ||
        task.lastRun === "cancelled" ||
        members.some((member) => member.status === "interrupted" || member.status === "cancelled")
  )
    state = "stopped";
  else if (task.requiresReview && members.length) {
    const reviewStatus = members.some((member) => verdicts.get(member.id) === "needs_work")
      ? "needs_work"
      : members.every((member) => verdicts.get(member.id) === "accepted")
        ? "accepted"
        : "pending";
    state =
      reviewStatus === "accepted"
        ? "completed"
        : reviewStatus === "needs_work"
          ? "attention"
          : "open";
    return { state, executing, reviewStatus } as const;
  } else state = "completed";
  return { state, executing };
}

export const goalDeliveriesAccepted = Effect.fn("CoreProjects.goalDeliveriesAccepted")(function* (
  threadId: ThreadId,
  objective: string,
  reviews: ProjectCoordinator["reportReviews"],
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    id: string;
    owner: string;
    stage: string | null;
    card: string;
    revision: string | null;
    status: CoreTaskMember["status"];
    inGoal: number;
  }>`
    SELECT s.subagent_id AS id, COALESCE(s.child_thread_id, s.subagent_id) AS owner,
      COALESCE(json_extract(s.payload_json,'$.projectTaskThreadId'),s.child_thread_id,s.subagent_id) AS card,
      json_extract(s.payload_json,'$.stageTitle') AS stage, s.report_revision AS revision, s.status,
      json_extract(r.payload_json,'$.projectGoalAtStart')=${objective} AS inGoal
    FROM orchestration_v2_projection_subagents s
    LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id=s.thread_id AND r.run_id=s.run_id
    WHERE s.thread_id=${threadId} AND s.origin='app_owned' AND COALESCE(r.status,'')!='rolled_back'
      AND (COALESCE(json_extract(s.payload_json,'$.createdBy'),'')!='user' OR
        (json_type(s.payload_json,'$.followupToAssignmentId') IS NOT 'text' AND json_type(s.payload_json,'$.quote') IS NOT 'object'))
    ORDER BY s.started_at,s.rowid`;
  const verified = yield* VerifiedFileRevisions;
  const cards = new Set(rows.filter((row) => row.inGoal).map((row) => row.card));
  const stages = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (!cards.has(row.card)) continue;
    if (isOrchestrationV2WorkActive(row.status)) return false;
    stages.set(projectReviewStageKey(row.owner, row.stage, row.card), row);
  }
  return (
    stages.size > 0 &&
    [...stages.values()].every((row) => {
      const review = reviews?.[projectReportId(row.id)];
      return (
        row.status === "completed" &&
        review?.outcome === "accepted" &&
        review.revision === row.revision &&
        (!review.fileRevision || verified.get(projectReportId(row.id)) === review.fileRevision)
      );
    })
  );
});

export const readProjectTaskBoard = Effect.fn("CoreProjects.readTaskBoard")(function* (
  input: CoreTaskBoardInput,
  config: ProjectCoordinator,
  checks: ReadonlyMap<string, { fileRevision: string; fileReview: CoreFileReview }>,
  summaryOnly = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const historicalRoots = yield* sql<{ id: ThreadId }>`
    SELECT t.thread_id AS id FROM orchestration_v2_projection_threads t
    WHERE t.project_id=${input.projectId} AND t.deleted_at IS NULL
      AND json_extract(t.payload_json,'$.lineage.parentThreadId') IS NULL
      AND json_extract(t.payload_json,'$.lineage.relationshipToParent') IS NULL
      AND COALESCE(json_extract(t.payload_json,'$.lineage.sideChat'),0)!=1
      AND json_extract(t.payload_json,'$.delegatedFrom') IS NULL
      AND json_extract(t.payload_json,'$.forkedFrom') IS NULL
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents parent
        WHERE parent.child_thread_id=t.thread_id)
      AND EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.thread_id=t.thread_id AND s.origin='app_owned')`;
  const roots = encodeIds([...new Set([input.rootThreadId, ...historicalRoots.map((r) => r.id)])]);
  const activeAssignmentRun = sql`(SELECT r.run_id FROM orchestration_v2_projection_runs r
    WHERE r.thread_id=s.child_thread_id AND r.status IN ('preparing','starting','running','waiting')
      AND (json_extract(r.payload_json,'$.delegatedTaskId')=s.subagent_id OR
        (r.ordinal=1 AND json_extract(r.payload_json,'$.delegatedTaskId') IS NULL
          AND json_extract(child.payload_json,'$.forkedFrom.nodeId')=s.subagent_id))
    ORDER BY r.ordinal DESC LIMIT 1)`;
  // The chat snapshot drops old turns. Read only labels and status from the durable projections.
  const [runs, rootSubagents] = yield* Effect.all([
    sql<BossRunRow>`SELECT r.run_id AS id, r.thread_id AS rootThreadId, r.ordinal AS ordinal, r.status,
      r.requested_at AS requestedAt, COALESCE(r.completed_at,r.requested_at) AS at,
      m.created_at AS inputAt, json_type(m.payload_json,'$.delegatedCompletion')='object' AS receipt,
      COALESCE(json_extract(m.payload_json,'$.delegatedCompletion.taskIds'),
        json_extract(m.payload_json,'$.notification.source.taskIds')) AS routedTaskIdsJson,
      json_extract(answered.payload_json,'$.delegatedQuestion.threadId') AS answeredChildThread,
      COALESCE(json_extract(sourceRun.payload_json,'$.delegatedTaskId'),
        CASE WHEN sourceRun.ordinal=1 THEN json_extract(sourceChild.payload_json,'$.forkedFrom.nodeId') END) AS answeredAssignmentId,
      substr(json_extract(m.payload_json,'$.text'),1,150) AS title,
      CASE WHEN m.role='user' THEN COALESCE(json_extract(m.payload_json,'$.createdBy'),'user') END AS actor,
      COALESCE(json_extract(m.payload_json,'$.delegatedCompletion.parentRunId'),
               json_extract(r.payload_json,'$.restartContinuationOfRunId'),
               json_extract(r.payload_json,'$.manualContinuationOfRunId'),
               json_extract(r.payload_json,'$.usageLimitContinuationOfRunId'),
               CASE WHEN question.run_id!=r.run_id THEN question.run_id END,
               (SELECT cited.run_id FROM json_each(m.payload_json,'$.context.records') ref
                JOIN orchestration_v2_projection_messages cited ON cited.message_id=json_extract(ref.value,'$.citation.messageId')
                WHERE json_extract(ref.value,'$.kind')='response' AND cited.thread_id=r.thread_id
                  AND cited.role='assistant' AND json_extract(ref.value,'$.citation.threadId')=r.thread_id LIMIT 1),
               (SELECT MIN(s.run_id) FROM orchestration_v2_projection_subagents s
                WHERE s.origin='app_owned' AND json_extract(m.payload_json,'$.createdBy')='agent' AND s.thread_id=r.thread_id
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
      LEFT JOIN orchestration_v2_projection_runtime_requests answered ON m.message_id GLOB 'async-answer:*'
        AND answered.runtime_request_id=substr(m.message_id,14) AND answered.thread_id=r.thread_id
      LEFT JOIN orchestration_v2_projection_nodes question ON question.node_id=answered.node_id AND question.thread_id=r.thread_id
      LEFT JOIN orchestration_v2_projection_runtime_requests source
        ON source.runtime_request_id=json_extract(answered.payload_json,'$.delegatedQuestion.requestId')
        AND source.thread_id=json_extract(answered.payload_json,'$.delegatedQuestion.threadId')
      LEFT JOIN orchestration_v2_projection_threads sourceChild ON sourceChild.thread_id=source.thread_id AND sourceChild.project_id=${input.projectId}
      LEFT JOIN orchestration_v2_projection_nodes sourceNode ON sourceNode.node_id=source.node_id AND sourceNode.thread_id=source.thread_id
      LEFT JOIN orchestration_v2_projection_runs sourceRun ON sourceRun.thread_id=source.thread_id
        AND sourceRun.run_id=COALESCE(sourceNode.run_id,
          (SELECT i.run_id FROM orchestration_v2_projection_turn_items i WHERE source.node_id IS NOT NULL AND i.node_id=source.node_id
           AND i.thread_id=source.thread_id AND i.type='user_input_request' AND json_extract(i.payload_json,'$.requestId')=source.runtime_request_id LIMIT 1))
      WHERE r.thread_id IN (SELECT value FROM json_each(${roots})) ORDER BY r.requested_at,r.ordinal`,
    sql<RootSubagentRow>`
      SELECT s.subagent_id AS id, s.thread_id AS rootThreadId, s.run_id AS runId, s.started_at AS startedAt,
        s.updated_at AS updatedAt, s.completed_at AS completedAt, s.status,
        CASE WHEN displaced.thread_id IS NULL THEN ${activeAssignmentRun} END AS activeRunId,
        CASE WHEN displaced.thread_id IS NULL THEN s.child_thread_id END AS rawChildThreadId,
        displaced.thread_id IS NOT NULL AS displacedChild, child.title AS childTitle,
        json_extract(child.payload_json,'$.lineage.coreTaskRole') AS coreTaskRole,
        json_extract(s.payload_json,'$.stageTitle') AS stageTitle, s.report_revision AS reportRevision,
        json_extract(s.payload_json,'$.projectTaskThreadId') AS projectTaskThreadId,
        json_extract(child.payload_json,'$.lineage.projectTaskThreadId') AS lineageTaskThreadId,
        json_extract(s.payload_json,'$.projectTaskTitle') AS projectTaskTitle,
        json_extract(s.payload_json,'$.quote.delegatedTaskId') AS quotedAssignmentId,
        CASE WHEN json_extract(s.payload_json,'$.createdBy')='user' THEN substr(json_extract(s.payload_json,'$.prompt'),1,360) ELSE '' END AS question,
        COALESCE(json_extract(s.payload_json,'$.quote.delegatedTaskId'),json_extract(s.payload_json,'$.followupToAssignmentId')) AS discussionSource,
        (json_extract(s.payload_json,'$.createdBy') IS 'user' AND
         (json_type(s.payload_json,'$.followupToAssignmentId') IS 'text' OR json_type(s.payload_json,'$.quote') IS 'object')) AS directDiscussion,
        COALESCE(NULLIF(json_extract(s.payload_json,'$.title'),''), json_extract(s.payload_json,'$.remoteChild.title'),
                 child.title, substr(json_extract(s.payload_json,'$.prompt'),1,100), '') AS title,
        COALESCE(json_extract(s.payload_json,'$.driver'),s.provider) AS driver,
        COALESCE(json_extract(s.payload_json,'$.providerInstanceId'),json_extract(s.payload_json,'$.modelSelection.instanceId'),s.provider) AS instanceId,
        COALESCE(json_extract(s.payload_json,'$.executedModel'),
                 json_extract(s.payload_json,'$.modelSelection.model'),
                 json_extract(s.payload_json,'$.model')) AS model,
        CASE WHEN displaced.thread_id IS NULL AND child.deleted_at IS NULL THEN COALESCE(s.child_thread_id,json_extract(s.payload_json,'$.remoteChild.threadId')) END AS threadId,
        json_extract(s.payload_json,'$.remoteChild.environmentId') AS environmentId,
        substr(COALESCE(NULLIF(json_extract(s.payload_json,'$.result'),''),json_extract(s.payload_json,'$.progress'),''),1,240) AS detail
      FROM orchestration_v2_projection_subagents s
      LEFT JOIN orchestration_v2_projection_threads child ON child.thread_id=s.child_thread_id AND child.project_id=${input.projectId}
      LEFT JOIN orchestration_v2_projection_threads displaced ON displaced.thread_id=s.child_thread_id AND displaced.project_id!=${input.projectId}
      WHERE s.origin='app_owned' AND s.thread_id IN (SELECT value FROM json_each(${roots}))
      ORDER BY s.started_at,s.rowid`,
  ]);

  const rolledBack = new Set<string>();
  const runById = new Map<string, BossRunRow>();
  const continuationsByParent = new Map<string, string[]>();
  const answerRunsByChild = new Map<ThreadId, BossRunRow[]>();
  const routedRunsBySubagentId = new Map<string, string[]>();

  for (const run of runs) {
    runById.set(run.id, run);
    if (run.status === "rolled_back") {
      rolledBack.add(run.id);
      continue;
    }
    if (run.continuation) {
      const list = continuationsByParent.get(run.continuation);
      if (list) list.push(run.id);
      else continuationsByParent.set(run.continuation, [run.id]);
    }
    if (run.answeredChildThread) {
      const answerRuns = answerRunsByChild.get(run.answeredChildThread);
      if (answerRuns) answerRuns.push(run);
      else answerRunsByChild.set(run.answeredChildThread, [run]);
    }
    if (run.routedTaskIdsJson) {
      const parsed = decodeStringArray(run.routedTaskIdsJson);
      if (parsed._tag === "Some") {
        for (const taskId of parsed.value) {
          const list = routedRunsBySubagentId.get(taskId);
          if (list) list.push(run.id);
          else routedRunsBySubagentId.set(taskId, [run.id]);
        }
      }
    }
  }

  const originRunOf = (runId: string): BossRunRow | undefined => {
    const visited = new Set<string>();
    let current = runById.get(runId);
    while (current?.continuation && !visited.has(current.id)) {
      visited.add(current.id);
      const parent = runById.get(current.continuation);
      if (!parent || parent.rootThreadId !== current.rootThreadId) break;
      current = parent;
    }
    return current;
  };

  const scopedSubagents: RootSubagentRow[] = [];
  const liveAssignments = rootSubagents.filter((row) => !row.runId || !rolledBack.has(row.runId));
  const assignmentById = new Map<string, RootSubagentRow>(
    liveAssignments.map((row) => [row.id, row]),
  );
  for (const row of liveAssignments) {
    const visited = new Set([row.id]);
    let source = row;
    while (!source.projectTaskThreadId && source.quotedAssignmentId) {
      const anchor = assignmentById.get(source.quotedAssignmentId);
      if (
        !anchor ||
        visited.has(anchor.id) ||
        anchor.rootThreadId !== row.rootThreadId ||
        !row.rawChildThreadId ||
        anchor.rawChildThreadId !== row.rawChildThreadId
      )
        break;
      source = anchor;
      visited.add(anchor.id);
    }
    const taskKey = source.projectTaskThreadId ?? source.lineageTaskThreadId;
    const subagent = taskKey ? { ...row, projectTaskThreadId: taskKey } : row;
    if (
      subagent.projectTaskThreadId ||
      subagent.coreTaskRole === "manager" ||
      subagent.coreTaskRole === "worker"
    )
      scopedSubagents.push(subagent);
  }

  const taskIdOf = (row: RootSubagentRow) =>
    row.coreTaskRole === "manager"
      ? `manager:${row.rawChildThreadId ?? row.id}`
      : coreTaskCardId(row.projectTaskThreadId ?? row.rawChildThreadId ?? row.id);
  const dispatchTargetsByRun = new Map<string, Set<string>>();
  for (const row of scopedSubagents) {
    if (!row.runId) continue;
    const targets = dispatchTargetsByRun.get(row.runId) ?? new Set<string>();
    targets.add(taskIdOf(row));
    dispatchTargetsByRun.set(row.runId, targets);
  }
  const collectRunWithContinuations = (startRunId: string, out: Set<string>, taskId: string) => {
    const queue = [startRunId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (out.has(current) || rolledBack.has(current)) continue;
      out.add(current);
      const next = continuationsByParent.get(current);
      if (next) {
        for (const childId of next) {
          const child = runById.get(childId);
          // Follow non-receipt continuations (restart/manual/usageLimit) of this specific wake/dispatch run.
          if (
            !child ||
            child.rootThreadId !== runById.get(current)?.rootThreadId ||
            child.routedTaskIdsJson ||
            child.answeredChildThread
          )
            continue;
          const targets = dispatchTargetsByRun.get(childId);
          if (targets ? targets.has(taskId) : (dispatchTargetsByRun.get(current)?.size ?? 0) <= 1) {
            queue.push(childId);
          }
        }
      }
    }
  };

  const collectWakeRuns = (assignmentId: string, group: TaskGroup, out: Set<string>) => {
    for (const wake of routedRunsBySubagentId.get(assignmentId) ?? []) {
      if (runById.get(wake)?.rootThreadId === group.rootThreadId)
        collectRunWithContinuations(wake, out, group.id);
    }
  };

  const managerSubagents = scopedSubagents.filter((s) => s.coreTaskRole === "manager");
  const managerAssignmentIds = encodeIds(managerSubagents.map((s) => s.id));
  const managerThreadIds = [
    ...new Set(managerSubagents.flatMap((s) => (s.rawChildThreadId ? [s.rawChildThreadId] : []))),
  ];

  const [workerSubagents, managerRuns] =
    managerThreadIds.length > 0
      ? yield* Effect.all([
          sql<WorkerSubagentRow>`
            SELECT s.subagent_id AS id, s.thread_id AS managerThreadId, s.run_id AS runId,
              s.started_at AS startedAt, s.updated_at AS updatedAt, s.completed_at AS completedAt, s.status,
              ${activeAssignmentRun} AS activeRunId,
              child.title AS childTitle, s.report_revision AS reportRevision,
              json_extract(s.payload_json,'$.stageTitle') AS stageTitle,
              COALESCE(json_extract(s.payload_json,'$.quote.delegatedTaskId'),json_extract(s.payload_json,'$.followupToAssignmentId')) AS discussionSource,
        (json_extract(s.payload_json,'$.createdBy') IS 'user' AND
               (json_type(s.payload_json,'$.followupToAssignmentId') IS 'text' OR json_type(s.payload_json,'$.quote') IS 'object')) AS directDiscussion,
              CASE WHEN json_extract(s.payload_json,'$.createdBy')='user' THEN substr(json_extract(s.payload_json,'$.prompt'),1,360) ELSE '' END AS question,
              COALESCE(NULLIF(json_extract(s.payload_json,'$.title'),''), json_extract(s.payload_json,'$.remoteChild.title'),
                       child.title, substr(json_extract(s.payload_json,'$.prompt'),1,100), '') AS title,
              COALESCE(json_extract(s.payload_json,'$.driver'),s.provider) AS driver,
              COALESCE(json_extract(s.payload_json,'$.providerInstanceId'),json_extract(s.payload_json,'$.modelSelection.instanceId'),s.provider) AS instanceId,
              COALESCE(json_extract(s.payload_json,'$.executedModel'),
                       json_extract(s.payload_json,'$.modelSelection.model'),
                       json_extract(s.payload_json,'$.model')) AS model,
              CASE WHEN child.deleted_at IS NULL THEN COALESCE(s.child_thread_id,json_extract(s.payload_json,'$.remoteChild.threadId')) END AS threadId,
              json_extract(s.payload_json,'$.remoteChild.environmentId') AS environmentId,
              substr(COALESCE(NULLIF(json_extract(s.payload_json,'$.result'),''),json_extract(s.payload_json,'$.progress'),''),1,240) AS detail
            FROM json_each(${encodeIds(managerThreadIds)}) wanted
            JOIN orchestration_v2_projection_subagents s ON s.thread_id=wanted.value
            LEFT JOIN orchestration_v2_projection_runs mr ON mr.thread_id=s.thread_id AND mr.run_id=s.run_id
            LEFT JOIN orchestration_v2_projection_threads child ON child.thread_id=s.child_thread_id
            WHERE s.origin='app_owned' AND (child.thread_id IS NULL OR child.project_id=${input.projectId}) AND (mr.status IS NULL OR mr.status!='rolled_back')
              AND (json_extract(mr.payload_json,'$.delegatedTaskId') IS NULL OR
                json_extract(mr.payload_json,'$.delegatedTaskId') IN (SELECT value FROM json_each(${managerAssignmentIds})))
            ORDER BY s.started_at,s.rowid`,
          sql<ManagerRunRow>`
            SELECT r.thread_id AS managerThreadId, r.status, COALESCE(r.completed_at,r.requested_at) AS at,
              json_extract(r.payload_json,'$.delegationYieldAttemptId') IS NOT NULL AS yielded
            FROM json_each(${encodeIds(managerThreadIds)}) wanted
            JOIN orchestration_v2_projection_runs r ON r.thread_id=wanted.value
            WHERE r.status!='rolled_back'
              AND (json_extract(r.payload_json,'$.delegatedTaskId') IS NULL OR
                json_extract(r.payload_json,'$.delegatedTaskId') IN (SELECT value FROM json_each(${managerAssignmentIds})))
            ORDER BY r.ordinal`,
        ])
      : [[], []];

  const workersByManager = new Map<ThreadId, WorkerSubagentRow[]>();
  for (const worker of workerSubagents) {
    const list = workersByManager.get(worker.managerThreadId);
    if (list) list.push(worker);
    else workersByManager.set(worker.managerThreadId, [worker]);
  }
  const runsByManager = new Map<ThreadId, ManagerRunRow[]>();
  for (const run of managerRuns) {
    const list = runsByManager.get(run.managerThreadId);
    if (list) list.push(run);
    else runsByManager.set(run.managerThreadId, [run]);
  }

  const groups = new Map<string, TaskGroup>();
  const soleTaskByChild = new Map<ThreadId, string | null>();
  let creationCounter = 0;
  const discussionSources = new Map<string, { source: string | null; stage: string | null }>();
  const trackDiscussion = (group: TaskGroup, row: RootSubagentRow | WorkerSubagentRow) => {
    if (!input.includeDiscussions || !row.threadId) return;
    const at = row.completedAt ?? row.updatedAt;
    const entryId = projectReportId(row.id);
    const revision =
      row.status === "completed" &&
      row.detail.trim() &&
      row.detail.trim() !== quietChildReceipt &&
      "rootThreadId" in row &&
      row.rootThreadId === input.rootThreadId &&
      row.projectTaskThreadId
        ? row.reportRevision
        : null;
    const submitted = revision && config.taskSubmissions?.[entryId] === revision;
    const discussion: CoreTaskDiscussion = {
      memberId: row.id,
      threadId: row.threadId,
      environmentId: row.environmentId,
      title: row.childTitle || row.title,
      at,
      startedAt: row.startedAt,
      status: row.status,
      question: assistantCitationsToPlainText(
        replaceComposerContextReferences(row.question ?? "", (ref) => ref.label),
      ).slice(0, 240),
      reply: row.detail.trim() === quietChildReceipt ? "" : row.detail,
      entryId,
      revision,
      ...(submitted ? { review: "pending" as const } : {}),
    };
    if (input.activityTaskId === group.id)
      discussionSources.set(row.id, { source: row.discussionSource, stage: row.stageTitle });
    group.discussions.set(row.id, discussion);
    if (!group.latestDiscussion || group.latestDiscussion.at <= at)
      group.latestDiscussion = discussion;
    if (at > group.updatedAt) group.updatedAt = at;
    if (submitted && "rootThreadId" in row) {
      group.requiresReview = true;
      group.reviewStages.set(
        "submission/" + projectReviewStageKey(memberDedupKey(row), row.stageTitle),
        row,
      );
    }
  };

  // Each direct worker keeps its task identity across later sends. Older managers own a separate task namespace.
  for (const row of scopedSubagents) {
    const isManager = row.coreTaskRole === "manager";
    const taskId = taskIdOf(row);
    if (row.rawChildThreadId) {
      const previous = soleTaskByChild.get(row.rawChildThreadId);
      soleTaskByChild.set(
        row.rawChildThreadId,
        previous === undefined || previous === taskId ? taskId : null,
      );
    }
    const member: CoreTaskMember = {
      id: row.id,
      title: row.title,
      driver: row.driver,
      instanceId: row.instanceId,
      threadId: row.threadId,
      environmentId: row.environmentId,
      status: row.status,
      activeRunId: row.activeRunId ?? null,
      detail: row.detail,
      model: row.model,
      role: isManager ? "manager" : "worker",
    };

    let group = groups.get(taskId);
    if (!group) {
      const originRun = row.runId ? originRunOf(row.runId) : undefined;
      const sourceRequest: CoreTaskSourceRequest | null = originRun
        ? {
            runId: RunId.make(originRun.id),
            title: firstLine(originRun.title),
            requestedAt: originRun.requestedAt,
          }
        : null;
      group = {
        id: taskId,
        rootThreadId: row.rootThreadId,
        includeLocalProgress: isManager,
        reviewStages: new Map(),
        discussions: new Map(),
        requiresReview: !isManager && isIndependentProjectTaskId(row.projectTaskThreadId),
        isThreeTier: isManager,
        revision: row.id,
        number: null,
        createdAt: row.startedAt,
        creationOrder: creationCounter++,
        title:
          row.projectTaskTitle?.trim() ||
          row.title.trim() ||
          sourceRequest?.title ||
          row.childTitle?.trim() ||
          "",
        hasExplicitTitle: Boolean(row.projectTaskTitle?.trim()),
        updatedAt: row.updatedAt,
        running: false,
        summaryAfter: "",
        missingOutcomeTime: false,
        lastRun: null,
        managerThreadId: isManager ? row.rawChildThreadId : null,
        manager: isManager ? member : null,
        managerCompletedAt: isManager ? row.completedAt : null,
        managerLastRunStatus: null,
        managerLastRunAt: null,
        workers: new Map(),
        members: new Map(),
        allRootSubagents: [],
        allWorkerSubagents: [],
        bossRunIds: new Set(),
        unsuccessfulWakes: [],
        sourceRequest,
      };
      groups.set(taskId, group);
    }

    group.allRootSubagents.push(member);
    if (row.directDiscussion) {
      trackDiscussion(group, row);
      continue;
    }
    if (row.stageTitle?.trim() || row.title.trim())
      group.currentStage = row.stageTitle?.trim() || row.title.trim().slice(0, 120);
    if (
      row.status === "completed" &&
      row.completedAt &&
      row.detail.trim() &&
      row.detail.trim() !== quietChildReceipt &&
      !row.displacedChild &&
      (!group.latestDelivery || group.latestDelivery.at <= row.completedAt)
    ) {
      group.latestDelivery = {
        memberId: row.id,
        at: row.completedAt,
        text: row.detail,
        stage: row.stageTitle || row.title,
      };
    }
    group.revision = row.id;
    if (group.requiresReview)
      group.reviewStages.set(projectReviewStageKey(memberDedupKey(member), row.stageTitle), row);
    if (!isManager) {
      upsertMember(group.workers, member);
      upsertMember(group.members, member);
    } else if (
      !group.manager ||
      !isOrchestrationV2WorkActive(group.manager.status) ||
      isOrchestrationV2WorkActive(member.status)
    ) {
      group.manager = member;
      group.managerCompletedAt = row.completedAt;
    }
    if (!group.hasExplicitTitle && row.projectTaskTitle?.trim()) {
      group.title = row.projectTaskTitle.trim();
      group.hasExplicitTitle = true;
    }
    if (row.updatedAt > group.updatedAt) group.updatedAt = row.updatedAt;
    if (row.completedAt && row.completedAt > group.summaryAfter)
      group.summaryAfter = row.completedAt;
    if (!isOrchestrationV2WorkActive(row.status) && !row.completedAt)
      group.missingOutcomeTime = true;

    if (row.runId) {
      const dispatchRun = runById.get(row.runId);
      const originRun = originRunOf(row.runId);
      if (originRun?.rootThreadId === row.rootThreadId && !rolledBack.has(originRun.id)) {
        if (originRun.id !== row.runId) group.bossRunIds.add(originRun.id);
      }
      if (dispatchRun?.rootThreadId === row.rootThreadId && !rolledBack.has(dispatchRun.id)) {
        collectRunWithContinuations(dispatchRun.id, group.bossRunIds, group.id);
        if (
          dispatchRun.actor === "user" &&
          dispatchRun.inputAt &&
          dispatchRun.inputAt > group.summaryAfter
        ) {
          group.summaryAfter = dispatchRun.inputAt;
        }
      }
    }
  }

  // Enrich 3-tier tasks with Layer 3 Workers, Manager runs, and Boss wake run states.
  for (const group of groups.values()) {
    if (group.manager) upsertMember(group.members, group.manager);

    for (const member of group.members.values()) {
      if (!member.threadId) continue;
      for (const answerRun of answerRunsByChild.get(member.threadId) ?? []) {
        if (answerRun.rootThreadId !== group.rootThreadId) continue;
        const ownsAnswer = answerRun.answeredAssignmentId
          ? group.allRootSubagents.some(
              (assignment) => assignment.id === answerRun.answeredAssignmentId,
            )
          : soleTaskByChild.get(member.threadId) === group.id;
        if (ownsAnswer) collectRunWithContinuations(answerRun.id, group.bossRunIds, group.id);
      }
    }

    if (group.managerThreadId) {
      for (const workerRow of workersByManager.get(group.managerThreadId) ?? []) {
        const worker: CoreTaskMember = {
          id: workerRow.id,
          title: workerRow.title,
          driver: workerRow.driver,
          instanceId: workerRow.instanceId,
          threadId: workerRow.threadId,
          environmentId: workerRow.environmentId,
          status: workerRow.status,
          activeRunId: workerRow.activeRunId ?? null,
          detail: workerRow.detail,
          model: workerRow.model,
          role: "worker",
        };
        group.allWorkerSubagents.push(worker);
        if (input.includeDiscussions && workerRow.directDiscussion) {
          trackDiscussion(group, workerRow);
          continue;
        }
        upsertMember(group.workers, worker);
        upsertMember(group.members, worker);
        if (workerRow.updatedAt > group.updatedAt) group.updatedAt = workerRow.updatedAt;
      }
      for (const mRun of runsByManager.get(group.managerThreadId) ?? []) {
        if (activeRuns.has(mRun.status)) group.running = true;
        group.managerLastRunStatus = normalizedRunStatus(mRun.status, mRun.yielded);
        group.managerLastRunAt = mRun.at;
        if (mRun.at > group.updatedAt) group.updatedAt = mRun.at;
        if (mRun.at > group.summaryAfter) group.summaryAfter = mRun.at;
      }
    }

    const wakeRunIds = new Set<string>();
    for (const rootSub of group.allRootSubagents) {
      if (assignmentById.get(rootSub.id)?.directDiscussion) continue;
      collectWakeRuns(rootSub.id, group, wakeRunIds);
    }
    const orderedWakeRuns = [...wakeRunIds]
      .map((id) => runById.get(id))
      .filter((r): r is BossRunRow => r !== undefined)
      .sort((a, b) => a.ordinal - b.ordinal);
    const dispatchId = assignmentById.get(group.revision)?.runId;
    const dispatchOrdinal = dispatchId ? (runById.get(dispatchId)?.ordinal ?? 0) : 0;
    for (const wakeRun of orderedWakeRuns) {
      if (activeRuns.has(wakeRun.status)) group.running = true;
      group.bossRunIds.add(wakeRun.id);
      const status = normalizedRunStatus(wakeRun.status, wakeRun.yielded);
      if (status === "failed" || status === "cancelled" || status === "interrupted")
        group.unsuccessfulWakes.push(wakeRun.id);
      // Keep older receipts in the journal, but a new dispatch supersedes their outcome.
      if (wakeRun.ordinal >= dispatchOrdinal) group.lastRun = status;
      if (wakeRun.inputAt && wakeRun.inputAt > group.summaryAfter)
        group.summaryAfter = wakeRun.inputAt;
      if (wakeRun.at > group.updatedAt) group.updatedAt = wakeRun.at;
    }
  }

  // Assign sequential task numbers chronologically across all numbered tasks.
  const chronological = [...groups.values()].sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) ||
      a.creationOrder - b.creationOrder ||
      a.id.localeCompare(b.id),
  );
  let nextNumber = 1;
  for (const group of chronological) {
    group.number = nextNumber++;
  }

  const now = yield* Clock.currentTimeMillis;
  const open: CoreProjectTask[] = [];
  const closed: CoreProjectTask[] = [];
  let nextWakeAt: number | null = null;
  const counts: Record<string, number> = {};

  const filesByTask = new Map<string, CoreFileReview>();
  const verdicts = new Map<string, "accepted" | "needs_work">();
  if (config.reportReviews) {
    for (const group of groups.values()) {
      for (const stage of group.reviewStages.values()) {
        if (stage.status !== "completed" || !stage.reportRevision) continue;
        const entryId = projectReportId(stage.id);
        const review = config.reportReviews[entryId];
        if (review?.revision !== stage.reportRevision) continue;
        if (review.fileRevision && review.outcome === "accepted") {
          const result = checks.get(entryId);
          if (!result || result.fileRevision !== review.fileRevision) continue;
          const previous = filesByTask.get(group.id);
          filesByTask.set(group.id, {
            checked: (previous?.checked ?? 0) + result.fileReview.checked,
            changes: [...(previous?.changes ?? []), ...result.fileReview.changes],
          });
          if (result.fileReview.changes.length) continue;
        }
        verdicts.set(stage.id, review.outcome);
      }
    }
  }
  const states = new Map<string, ReturnType<typeof taskState>>();
  for (const group of groups.values()) {
    const override = config.taskDispositions?.[group.revision];
    const outcome = taskState(group, override, now, verdicts);
    const status =
      input.includeDiscussions && outcome.state === "completed"
        ? { ...outcome, state: "open" as const }
        : outcome;
    let pendingSubmission: CoreTaskDiscussion | undefined;
    const stages = new Set([...group.reviewStages.values()].map((stage) => stage.id));
    for (const [id, discussion] of group.discussions) {
      if (!discussion.review) continue;
      const history = config.reportReviews?.[discussion.entryId];
      const current = stages.has(discussion.memberId);
      const oldVerdict = history?.revision === discussion.revision ? history?.outcome : undefined;
      const reviewed = {
        ...discussion,
        review: current
          ? (verdicts.get(id) ?? ("pending" as const))
          : (oldVerdict ?? ("superseded" as const)),
      };
      group.discussions.set(id, reviewed);
      if (group.latestDiscussion?.memberId === id) group.latestDiscussion = reviewed;
      if (reviewed.review === "pending") pendingSubmission = reviewed;
      if (
        reviewed.review === "accepted" &&
        (!group.latestDelivery || group.latestDelivery.at <= discussion.at)
      ) {
        group.latestDelivery = {
          memberId: discussion.memberId,
          at: discussion.at,
          text: discussion.reply,
          stage: discussion.title,
        };
      }
    }
    const { state, executing } = status;
    states.set(group.id, status);
    if (!executing && override === "deleted") continue;
    counts[state] = (counts[state] ?? 0) + 1;
    if (state === "snoozed" && typeof override === "object")
      nextWakeAt = Math.min(nextWakeAt ?? Infinity, override.snoozedUntil);
    const bucket =
      state === "completed" || state === "closed" || state === "stopped" ? closed : open;
    const workers = [...group.workers.values()];
    const members = [...group.members.values()];
    const fileReview = filesByTask.get(group.id);
    bucket.push({
      ...(fileReview ? { fileReview } : {}),
      ...(input.includeDiscussions
        ? {
            discussionCount: group.discussions.size,
            ...(group.currentStage ? { currentStage: group.currentStage } : {}),
            ...(group.latestDiscussion ? { latestDiscussion: group.latestDiscussion } : {}),
            ...(group.latestDelivery ? { latestDelivery: group.latestDelivery } : {}),
            ...(pendingSubmission ? { pendingSubmission } : {}),
          }
        : {}),
      id: group.id,
      rootThreadId: group.rootThreadId,
      revision: group.revision,
      reply: null,
      number: group.number,
      title: group.title,
      updatedAt: group.updatedAt,
      members,
      manager: group.manager,
      workers,
      sourceRequest: group.sourceRequest,
      ...status,
    });
  }

  if (summaryOnly) {
    const summary: Omit<CoreTaskBoard, "activity"> & { activity: null } = {
      open,
      closed: [],
      closedTotal: closed.length,
      nextWakeAt,
      counts,
      activity: null,
    };
    return summary;
  }
  const byRecent = (a: CoreProjectTask, b: CoreProjectTask) =>
    b.updatedAt.localeCompare(a.updatedAt) ||
    (b.number ?? 0) - (a.number ?? 0) ||
    a.id.localeCompare(b.id);
  const page = closed.sort(byRecent).slice(input.closedOffset, input.closedOffset + closedPageSize);
  const visible = new Set([...open, ...page].map((t) => t.id));
  const offPageTask =
    input.activityTaskId && !visible.has(input.activityTaskId)
      ? closed.find((task) => task.id === input.activityTaskId)
      : undefined;
  const selected =
    input.activityTaskId && (offPageTask || visible.has(input.activityTaskId))
      ? groups.get(input.activityTaskId)
      : undefined;
  if (selected) visible.add(selected.id);

  // Only the initiating request is attributable to every manager dispatched in one Boss turn.
  // Free-form messages in that turn carry no per-manager routing information.
  const seenRuns = new Set<string>();
  const sharedBossRuns = new Set<string>();
  for (const group of groups.values()) {
    for (const runId of group.bossRunIds) {
      if (seenRuns.has(runId)) sharedBossRuns.add(runId);
      else seenRuns.add(runId);
    }
  }

  const visibleRunIds = new Set<string>();
  for (const groupId of visible) {
    const group = groups.get(groupId);
    if (!group) continue;
    for (const runId of group.bossRunIds) {
      if (!rolledBack.has(runId)) visibleRunIds.add(runId);
    }
  }

  const replyByRunId = new Map<
    string,
    NonNullable<CoreProjectTask["reply"]> & {
      beganAt: string;
      runStatus: string;
      ordinal: number;
    }
  >();
  if (visibleRunIds.size > 0) {
    const rows = yield* sql<
      NonNullable<CoreProjectTask["reply"]> & {
        runId: string;
        beganAt: string;
        runStatus: string;
        ordinal: number;
      }
    >`
      SELECT i.run_id AS runId, i.turn_item_id AS itemId, json_extract(i.payload_json,'$.messageId') AS messageId,
             COALESCE(json_extract(i.payload_json,'$.startedAt'),i.updated_at) AS beganAt, r.status AS runStatus,
             r.ordinal AS ordinal,
             substr(json_extract(i.payload_json,'$.text'),1,320) AS text
      FROM json_each(${encodeIds([...visibleRunIds])}) wanted
      CROSS JOIN orchestration_v2_projection_turn_items i ON i.turn_item_id = (
        SELECT candidate.turn_item_id FROM orchestration_v2_projection_turn_items candidate
        WHERE candidate.thread_id IN (SELECT value FROM json_each(${roots})) AND candidate.run_id=wanted.value AND candidate.type='assistant_message'
          AND candidate.status='completed' AND COALESCE(json_extract(candidate.payload_json,'$.phase'),'final_answer')='final_answer'
          AND length(trim(json_extract(candidate.payload_json,'$.text')))>0
          AND trim(json_extract(candidate.payload_json,'$.text'))!=${quietChildReceipt}
        ORDER BY candidate.ordinal DESC LIMIT 1)
      JOIN orchestration_v2_projection_runs r ON r.run_id=i.run_id
      ORDER BY r.ordinal,i.ordinal`;
    for (const { runId, ...reply } of rows) {
      replyByRunId.set(runId, reply);
    }
  }

  const replies = new Map<string, NonNullable<CoreProjectTask["reply"]>>();
  for (const groupId of visible) {
    const group = groups.get(groupId);
    if (!group) continue;
    const candidates = [...group.bossRunIds]
      .filter(
        (runId) => !sharedBossRuns.has(runId) || (group.isThreeTier && runById.get(runId)?.receipt),
      )
      .map((runId) => replyByRunId.get(runId))
      .filter((r): r is NonNullable<typeof r> => r !== undefined)
      .sort((a, b) => a.ordinal - b.ordinal);
    const latest = candidates.at(-1);
    if (!latest) continue;
    const status = states.get(group.id);
    if (!status) continue;
    const { state, executing } = status;
    const isSummary =
      latest.runStatus === "completed" &&
      !executing &&
      (!group.requiresReview || status.reviewStatus === "accepted") &&
      state !== "active" &&
      !group.missingOutcomeTime &&
      latest.beganAt >= group.summaryAfter;
    replies.set(group.id, {
      messageId: latest.messageId,
      itemId: latest.itemId,
      text: latest.text,
      isSummary,
    });
  }

  // A parent still owns its assignment after the child moves to another project.
  // Keep the card, but don't expand its child history, labels, quoted text, or links.
  const displacedAssignments = new Set(
    rootSubagents.filter((row) => row.displacedChild).map((row) => row.id),
  );
  const selectedReply = selected && replies.get(selected.id);
  const activity = selected
    ? yield* readTaskActivity({
        projectId: input.projectId,
        root: selected.rootThreadId,
        taskId: selected.id,
        title: selected.title,
        number: selected.number,
        isThreeTier: selected.isThreeTier,
        includeLocalProgress: selected.includeLocalProgress,
        managerThreadId: selected.managerThreadId,
        manager: selected.manager,
        workers: [...selected.workers.values()],
        runIds: [...selected.bossRunIds].filter((id) => !rolledBack.has(id)),
        unsuccessfulWakes: selected.unsuccessfulWakes,
        sharedUsageRuns: [...selected.bossRunIds].filter((id) => sharedBossRuns.has(id)),
        resolveSourceTask: (id) => {
          const source = assignmentById.get(id);
          if (!source || source.displacedChild || source.rootThreadId !== selected.rootThreadId)
            return;
          const group = groups.get(taskIdOf(source));
          if (
            !group ||
            group.id === selected.id ||
            !group.allRootSubagents.some((member) => member.id === id) ||
            config.taskDispositions?.[group.revision] === "deleted"
          )
            return;
          return { id: group.id, number: group.number, title: group.title };
        },
        sharedDispatchRuns: [...selected.bossRunIds].filter(
          (id) => sharedBossRuns.has(id) && (!selected.isThreeTier || !runById.get(id)?.receipt),
        ),
        members: selected.allRootSubagents.filter((member) => !displacedAssignments.has(member.id)),
        workerSubagents: selected.allWorkerSubagents,
        summaryId: selectedReply?.isSummary ? selectedReply.itemId : null,
        offset: input.activityOffset ?? 0,
        progressOnly: input.includeDiscussions || (input.activityProgressOnly ?? false),
        discussions: input.includeDiscussions
          ? discussionMilestones(selected.discussions, discussionSources)
          : undefined,
      })
    : null;

  const workflows = !input.activityTaskId ? yield* activeWorkflowCards(input) : [];
  const withReply = (task: CoreProjectTask) => ({ ...task, reply: replies.get(task.id) ?? null });
  return {
    ...(workflows.length ? { workflows } : {}),
    ...(offPageTask ? { activityTask: withReply(offPageTask) } : {}),
    open: open.sort(byRecent).map(withReply),
    closed: page.map(withReply),
    closedTotal: closed.length,
    nextWakeAt,
    counts,
    ...(input.activityTaskId ? { activity } : {}),
  } satisfies CoreTaskBoard;
});
