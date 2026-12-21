import * as Schema from "effect/Schema";
import { CoreWorkflowRunSummary } from "./coreWorkflows.ts";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  NodeId,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "./baseSchemas.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import { OrchestrationV2Subagent } from "./orchestrationV2.ts";
import { ModelSelection } from "./modelSelection.ts";

import type {
  OrchestrationV2AppThread,
  OrchestrationV2AppThreadLineage,
} from "./orchestrationV2.ts";

export const CoreWorkerProfile = Schema.Struct({
  cardCount: NonNegativeInt,
  lastCard: Schema.optional(Schema.String),
  lastStage: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  artifacts: Schema.Array(Schema.String),
  activeCard: Schema.optional(Schema.String),
  usage: Schema.NullOr(
    Schema.Struct({
      usedTokens: NonNegativeInt,
      maxTokens: Schema.NullOr(NonNegativeInt),
      updatedAt: Schema.String,
    }),
  ),
});
export type CoreWorkerProfile = typeof CoreWorkerProfile.Type;

/** Relative to the checkout where the project thread performs its work. */
export const CORE_PROJECT_ARTIFACTS_DIRECTORY = "artifacts";

export function coreProjectMainThreadId(projectId: ProjectId): ThreadId {
  return ThreadId.make(`core-main:${projectId}`);
}

const projectTaskPrefix = "project-task:v2:";

export function newProjectTaskId(commandId: CommandId) {
  return ThreadId.make(projectTaskPrefix + commandId);
}

export function isIndependentProjectTaskId(id: string | null) {
  return id?.startsWith(projectTaskPrefix) === true;
}

const taskCardPrefix = "task:";

export function coreTaskCardId(taskKey: string) {
  return taskCardPrefix + taskKey;
}

export function coreTaskKeyFromCard(card: string) {
  return card.startsWith(taskCardPrefix) && card.length > taskCardPrefix.length
    ? ThreadId.make(card.slice(taskCardPrefix.length))
    : undefined;
}

export interface CoreConversationRef {
  readonly id: ThreadId;
  readonly historyOrigin?: OrchestrationV2AppThread["historyOrigin"];
  readonly lineage: OrchestrationV2AppThreadLineage;
  readonly delegatedFrom?:
    | Pick<NonNullable<OrchestrationV2AppThread["delegatedFrom"]>, "threadId">
    | null
    | undefined;
  readonly deletedAt?: string | OrchestrationV2AppThread["deletedAt"] | undefined;
  readonly archivedAt?: string | OrchestrationV2AppThread["archivedAt"] | undefined;
}

/** Older project workers can predate the explicit role in their lineage. */
export function isCoreExecutionChild(
  lineage: OrchestrationV2AppThreadLineage,
  projectRootId?: ThreadId | null,
) {
  return (
    lineage.relationshipToParent === "subagent" &&
    !lineage.sideChat &&
    (lineage.coreTaskRole === "worker" ||
      lineage.coreTaskRole === "manager" ||
      (projectRootId != null && lineage.parentThreadId === projectRootId))
  );
}

export function usesCoreChildMode(
  lineage: OrchestrationV2AppThreadLineage,
  projectRootId?: ThreadId | null,
) {
  return (
    isCoreExecutionChild(lineage, projectRootId) ||
    (lineage.relationshipToParent === "fork" &&
      projectRootId != null &&
      (lineage.parentThreadId === projectRootId || lineage.rootThreadId === projectRootId))
  );
}

export const isCoreProjectModeCommand = (text: string) =>
  /^\/(?:plan|goal)(?:\s|$)/iu.test(text.trimStart());

/** Task roles are assigned by the server when it creates a delegated conversation. */
export function coreTaskRole(
  rootId: ThreadId | null | undefined,
  thread: CoreConversationRef,
): "manager" | "worker" | undefined {
  const lineage = thread.lineage;
  if (
    !rootId ||
    thread.id === rootId ||
    lineage.rootThreadId !== rootId ||
    lineage.relationshipToParent !== "subagent" ||
    lineage.parentThreadId === null ||
    lineage.sideChat ||
    thread.delegatedFrom != null
  )
    return;
  if (lineage.parentThreadId === rootId && lineage.coreTaskRole === "manager") return "manager";
  if (lineage.coreTaskRole === "worker") return "worker";
}

export function isOwnedExecutionThread(
  manager: Pick<OrchestrationV2AppThread, "id" | "lineage" | "projectId">,
  target: CoreConversationRef & Pick<OrchestrationV2AppThread, "projectId">,
): boolean {
  return (
    manager.projectId === target.projectId &&
    target.lineage.parentThreadId === manager.id &&
    coreTaskRole(manager.lineage.rootThreadId, target) === "worker"
  );
}

/** The caller resolves the project binding from the thread's own environment and project. */
export function isProjectWorker(
  rootId: ThreadId | null | undefined,
  thread: CoreConversationRef,
): boolean {
  if (!rootId || thread.id === rootId || thread.lineage.sideChat || thread.delegatedFrom != null)
    return false;
  return (
    (thread.lineage.relationshipToParent === "subagent" &&
      thread.lineage.parentThreadId === rootId) ||
    (thread.historyOrigin === "v1_import" && thread.lineage.parentThreadId == null)
  );
}

export function isProjectTaskBranch(
  rootId: ThreadId | null | undefined,
  lineage: OrchestrationV2AppThreadLineage,
  parent: { id: ThreadId; lineage: OrchestrationV2AppThreadLineage } | null | undefined,
): boolean {
  return (
    !!rootId &&
    !lineage.sideChat &&
    lineage.relationshipToParent === "fork" &&
    lineage.rootThreadId === rootId &&
    parent?.id === lineage.parentThreadId &&
    parent?.lineage.relationshipToParent === "subagent" &&
    parent.lineage.parentThreadId === rootId
  );
}

export const CoreOpenProject = Schema.Struct({
  projectId: ProjectId,
  fallback: Schema.optionalKey(ModelSelection),
});
export const CoreModelHistory = Schema.Struct({
  adoptedCount: Schema.optionalKey(NonNegativeInt),
  rejectedCount: Schema.optionalKey(NonNegativeInt),
  instanceId: ProviderInstanceId,
  model: Schema.String,
  completedCount: NonNegativeInt,
  failedCount: NonNegativeInt,
  returnedCount: NonNegativeInt,
  acceptedCount: NonNegativeInt,
  sampleCount: NonNegativeInt,
  medianDurationMs: Schema.NullOr(NonNegativeInt),
});
export type CoreModelHistory = typeof CoreModelHistory.Type;
export const CoreProposal = Schema.Struct({
  history: Schema.optionalKey(Schema.Array(CoreModelHistory)),
  batchId: Schema.optionalKey(CommandId),
  brief: Schema.optionalKey(Schema.String),
  id: CommandId,
  threadId: ThreadId,
  title: Schema.String,
  recommendation: ModelSelection,
  choices: Schema.Array(ModelSelection),
  deadline: Schema.NullOr(Schema.Number),
  dispatcherRole: Schema.optionalKey(Schema.Literals(["boss", "manager"])),
  dispatcherThreadId: Schema.optionalKey(ThreadId),
  dispatcherTitle: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type CoreProposal = typeof CoreProposal.Type;
export const CoreDecision = Schema.Struct({
  batch: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ id: CommandId, selection: Schema.optionalKey(ModelSelection) }),
    ).check(Schema.isMaxLength(6)),
  ),
  id: CommandId,
  threadId: ThreadId,
  action: Schema.Literals(["shown", "accept", "choose", "cancel"]),
  selection: Schema.optionalKey(ModelSelection),
});
export type CoreDecision = typeof CoreDecision.Type;
export const CORE_TASK_ACTIVITY_PAGE_SIZE = 24;
export const CoreTaskTimelineNode = Schema.Struct({
  nodeId: Schema.String,
  title: Schema.String,
  previewText: Schema.String,
  createdAt: Schema.String,
  cardId: Schema.NullOr(Schema.String),
  anchorMessageId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reusedWindow: Schema.optionalKey(NonNegativeInt),
  quotePreview: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sourceOffset: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  sourceRevision: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  sourceTitle: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sourceNumber: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  parentNodeId: Schema.NullOr(Schema.String),
  sourceCardId: Schema.NullOr(Schema.String),
  sourceNodeId: Schema.NullOr(Schema.String),
  assignmentId: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(Schema.String),
  runId: Schema.NullOr(Schema.String),
  messageId: Schema.NullOr(Schema.String),
  turnId: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  revisionNum: NonNegativeInt,
  seq: NonNegativeInt,
  toolCount: NonNegativeInt,
  kind: Schema.Literals([
    "user_request",
    "boss_decision",
    "dispatch",
    "child_interim",
    "question_gate",
    "child_followup_comment",
    "child_delivery",
    "boss_delivery",
    "task_lifecycle",
  ]),
  syncState: Schema.Literals(["synced", "pending_claim", "pending_sync_to_boss", "local_only"]),
});
export type CoreTaskTimelineNode = typeof CoreTaskTimelineNode.Type;
export const CoreTaskNodeDetailInput = Schema.Struct({
  includeToolTrace: Schema.optionalKey(Schema.Boolean),
  projectId: ProjectId,
  rootThreadId: ThreadId,
  nodeId: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(Schema.String),
  messageId: Schema.optionalKey(Schema.String),
  runId: Schema.optionalKey(Schema.String),
  assignmentId: Schema.optionalKey(Schema.String),
});
export type CoreTaskNodeDetailInput = typeof CoreTaskNodeDetailInput.Type;
export const CoreTaskNodeDetail = Schema.Struct({
  bodyTruncated: Schema.optionalKey(Schema.Boolean),
  subtype: Schema.optionalKey(Schema.String),
  node: CoreTaskTimelineNode,
  body: Schema.String,
  toolTrace: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      type: Schema.String,
      status: Schema.String,
      detail: Schema.String,
    }),
  ),
});
export type CoreTaskNodeDetail = typeof CoreTaskNodeDetail.Type;
export const CoreTaskManageInput = Schema.Struct({
  projectId: ProjectId,
  rootThreadId: ThreadId,
  action: Schema.Literals([
    "claim_node",
    "ignore_claim",
    "split_to_new_task",
    "move_node_to_task",
    "merge_tasks",
    "sync_child_to_boss",
    "reopen_task",
    "complete_task",
    "set_child_default_card",
  ]),
  nodeId: Schema.optionalKey(Schema.String),
  cardId: Schema.optionalKey(Schema.String),
  targetCardId: Schema.optionalKey(Schema.String),
  childThreadId: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
});
export type CoreTaskManageInput = typeof CoreTaskManageInput.Type;
export const CoreTaskChange = Schema.Struct({
  cardId: Schema.NullOr(Schema.String),
  rootThreadId: ThreadId,
});
export type CoreTaskChange = typeof CoreTaskChange.Type;
export const CoreProjectTaskAction = Schema.Struct({
  registerTodo: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Only for create/split. Requires an exact user-authored line 待办：<excerpt> or /todo <excerpt>. Never infer this from ordinary prose.",
    }),
  ),
  offset: Schema.optionalKey(NonNegativeInt),
  action: Schema.Literals([
    "create",
    "continue",
    "split",
    "merge",
    "reopen",
    "complete",
    "lookup_archive",
  ]),
  cardId: Schema.optionalKey(Schema.String),
  targetCardId: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  goalSummary: Schema.optionalKey(Schema.String),
  excerpt: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  query: Schema.optionalKey(Schema.String),
});
export type CoreProjectTaskAction = typeof CoreProjectTaskAction.Type;
const TimelineMember = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  status: OrchestrationV2Subagent.fields.status,
  activeRunId: Schema.NullOr(RunId),
});
export const CoreTaskIndexEntry = Schema.Struct({
  dispositionKey: Schema.optionalKey(Schema.String),
  projectTaskThreadId: Schema.optionalKey(ThreadId),
  members: Schema.optionalKey(Schema.Array(TimelineMember)),
  pendingCount: Schema.optionalKey(NonNegativeInt),
  latestPreview: Schema.optionalKey(Schema.String),
  cardId: Schema.String,
  title: Schema.String,
  status: Schema.String,
  revisionNum: NonNegativeInt,
  number: NonNegativeInt,
  summary: Schema.String,
  updatedAt: Schema.String,
});
export type CoreTaskIndexEntry = typeof CoreTaskIndexEntry.Type;
export const CoreTaskBoardInput = Schema.Struct({
  projectId: ProjectId,
  rootThreadId: ThreadId,
  timeline: Schema.optionalKey(Schema.Boolean),
  taskOffset: Schema.optionalKey(NonNegativeInt),
  pendingOffset: Schema.optionalKey(NonNegativeInt),
  revisionNum: Schema.optionalKey(NonNegativeInt),
  attributionOnly: Schema.optionalKey(Schema.Boolean),
  revisionOffset: Schema.optionalKey(NonNegativeInt),
  childThreadId: Schema.optionalKey(ThreadId),
  closedOffset: NonNegativeInt,
  activityTaskId: Schema.optionalKey(Schema.String),
  activityOffset: Schema.optionalKey(NonNegativeInt),
  activityProgressOnly: Schema.optionalKey(Schema.Boolean),
  includeDiscussions: Schema.optionalKey(Schema.Boolean),
});
export type CoreTaskBoardInput = typeof CoreTaskBoardInput.Type;
export const CoreTaskActorRole = Schema.Literals([
  "user",
  "boss",
  "manager",
  "worker",
  "agent",
  "unknown",
]);
export type CoreTaskActorRole = typeof CoreTaskActorRole.Type;
const CoreTaskMember = Schema.Struct({
  id: NodeId,
  title: Schema.String,
  driver: ProviderDriverKind,
  instanceId: ProviderInstanceId,
  threadId: Schema.NullOr(ThreadId),
  environmentId: Schema.NullOr(EnvironmentId),
  status: OrchestrationV2Subagent.fields.status,
  activeRunId: Schema.optionalKey(Schema.NullOr(RunId)),
  detail: Schema.String,
  model: Schema.optionalKey(Schema.NullOr(Schema.String)),
  role: Schema.optionalKey(Schema.Literals(["manager", "worker"])),
});
export type CoreTaskMember = typeof CoreTaskMember.Type;
const CoreTaskActivityMember = Schema.Struct({
  ...CoreTaskMember.fields,
  threadTitle: Schema.optionalKey(Schema.String),
  startedAt: Schema.optionalKey(Schema.String),
  completedAt: Schema.optionalKey(Schema.String),
  estimate: Schema.optionalKey(
    Schema.Struct({ medianDurationMs: NonNegativeInt, sampleCount: NonNegativeInt }),
  ),
  afterTaskId: Schema.optionalKey(NodeId),
  sourceTask: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      number: Schema.NullOr(NonNegativeInt),
      title: Schema.String,
    }),
  ),
  waitingFor: Schema.optionalKey(Schema.Literals(["approval", "answer", "workers"])),
  stageAssignmentId: Schema.optionalKey(NodeId),
  stageTitle: Schema.optionalKey(Schema.String),
  model: Schema.NullOr(Schema.String),
});
const CoreTaskDiscussion = Schema.Struct({
  digest: Schema.optionalKey(
    Schema.Struct({
      rounds: NonNegativeInt,
      topic: Schema.String,
      constraint: Schema.String,
      outcome: Schema.String,
    }),
  ),
  memberId: NodeId,
  threadId: ThreadId,
  environmentId: Schema.NullOr(EnvironmentId),
  title: Schema.String,
  startedAt: Schema.String,
  at: Schema.String,
  question: Schema.String,
  reply: Schema.String,
  status: OrchestrationV2Subagent.fields.status,
  entryId: Schema.String,
  revision: Schema.NullOr(Schema.String),
  review: Schema.optionalKey(Schema.Literals(["pending", "accepted", "needs_work", "superseded"])),
});
export type CoreTaskDiscussion = typeof CoreTaskDiscussion.Type;
const CoreTaskActivityEntry = Schema.Struct({
  discussion: Schema.optionalKey(CoreTaskDiscussion),
  id: Schema.String,
  at: Schema.NullOr(Schema.String),
  kind: Schema.Literals([
    "request",
    "dispatch",
    "workerUpdate",
    "delivery",
    "failed",
    "interrupted",
    "cancelled",
    "received",
    "managerUpdate",
    "summary",
    "question",
    "answer",
  ]),
  actorRole: Schema.optionalKey(CoreTaskActorRole),
  recipientRole: Schema.optionalKey(CoreTaskActorRole),
  userFacing: Schema.optionalKey(Schema.Boolean),
  actorMemberId: Schema.optionalKey(NodeId),
  recipientMemberId: Schema.optionalKey(NodeId),
  sourceThreadId: Schema.optionalKey(ThreadId),
  sourceId: Schema.optionalKey(Schema.String),
  receivedAt: Schema.optionalKey(Schema.String),
  memberId: Schema.NullOr(NodeId),
  parentMemberId: Schema.optionalKey(Schema.NullOr(NodeId)),
  text: Schema.String,
});
export type CoreTaskActivityEntry = typeof CoreTaskActivityEntry.Type;
const CoreTaskUsage = Schema.Struct({
  role: Schema.Literals(["boss", "manager", "worker", "native"]),
  memberId: Schema.NullOr(NodeId),
  model: Schema.NullOr(Schema.String),
  shared: Schema.Boolean,
  inputTokens: Schema.NullOr(NonNegativeInt),
  outputTokens: Schema.NullOr(NonNegativeInt),
  turns: NonNegativeInt,
  incomplete: NonNegativeInt,
});
const CoreTaskActivity = Schema.Struct({
  nodes: Schema.optionalKey(Schema.Array(CoreTaskTimelineNode)),
  usage: Schema.optionalKey(Schema.Array(CoreTaskUsage)),
  evidence: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        memberId: NodeId,
        commands: NonNegativeInt,
        searches: NonNegativeInt,
        files: Schema.Array(Schema.String),
      }),
    ),
  ),
  taskId: Schema.String,
  rootThreadId: Schema.optionalKey(ThreadId),
  title: Schema.String,
  number: Schema.NullOr(NonNegativeInt),
  manager: Schema.optionalKey(Schema.NullOr(CoreTaskActivityMember)),
  workers: Schema.optionalKey(Schema.Array(CoreTaskActivityMember)),
  members: Schema.Array(CoreTaskActivityMember),
  comments: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        memberId: NodeId,
        quotedMemberId: NodeId,
        snippet: Schema.String,
        text: Schema.String,
        result: Schema.NullOr(Schema.String),
        notified: Schema.Boolean,
        at: Schema.NullOr(Schema.String),
        status: OrchestrationV2Subagent.fields.status,
      }),
    ),
  ),
  dispatches: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        memberId: NodeId,
        sources: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              memberId: NodeId,
              files: Schema.Array(Schema.String),
            }),
          ),
        ),
        at: Schema.NullOr(Schema.String),
        text: Schema.String,
      }),
    ),
  ),
  destinations: Schema.optionalKey(
    Schema.Struct({
      delivery: Schema.NullOr(NonNegativeInt),
      discussion: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
      failed: Schema.NullOr(NonNegativeInt),
      stopped: Schema.NullOr(NonNegativeInt),
    }),
  ),
  entries: Schema.Array(CoreTaskActivityEntry),
  total: NonNegativeInt,
});
export type CoreTaskActivity = typeof CoreTaskActivity.Type;
const CoreTaskSourceRequest = Schema.Struct({
  runId: RunId,
  title: Schema.String,
  requestedAt: Schema.String,
});
export type CoreTaskSourceRequest = typeof CoreTaskSourceRequest.Type;
const CoreFileReview = Schema.Struct({
  checked: NonNegativeInt,
  changes: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      state: Schema.Literals(["changed", "missing", "unavailable"]),
    }),
  ),
});
export type CoreFileReview = typeof CoreFileReview.Type;
const CoreProjectTask = Schema.Struct({
  latestDiscussion: Schema.optionalKey(CoreTaskDiscussion),
  latestDelivery: Schema.optionalKey(
    Schema.Struct({
      memberId: NodeId,
      at: Schema.String,
      text: Schema.String,
      stage: Schema.String,
    }),
  ),
  currentStage: Schema.optionalKey(Schema.String),
  discussionCount: Schema.optionalKey(NonNegativeInt),
  pendingSubmission: Schema.optionalKey(CoreTaskDiscussion),
  fileReview: Schema.optionalKey(CoreFileReview),
  id: Schema.String,
  rootThreadId: Schema.optionalKey(ThreadId),
  revision: Schema.String,
  reply: Schema.NullOr(
    Schema.Struct({
      messageId: MessageId,
      itemId: TurnItemId,
      text: Schema.String,
      isSummary: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  number: Schema.NullOr(NonNegativeInt),
  title: Schema.String,
  updatedAt: Schema.String,
  state: Schema.Literals([
    "active",
    "attention",
    "open",
    "snoozed",
    "completed",
    "stopped",
    "closed",
  ]),
  reviewStatus: Schema.optionalKey(Schema.Literals(["pending", "needs_work", "accepted"])),
  executing: Schema.Boolean,
  members: Schema.Array(CoreTaskMember),
  manager: Schema.optionalKey(Schema.NullOr(CoreTaskMember)),
  workers: Schema.optionalKey(Schema.Array(CoreTaskMember)),
  sourceRequest: Schema.optionalKey(Schema.NullOr(CoreTaskSourceRequest)),
});
export type CoreProjectTask = typeof CoreProjectTask.Type;
export const CoreTaskBoard = Schema.Struct({
  selectedCard: Schema.optionalKey(CoreTaskIndexEntry),
  childCards: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ cardId: Schema.String, number: NonNegativeInt, title: Schema.String }),
    ),
  ),
  taskTotal: Schema.optionalKey(NonNegativeInt),
  nodeTotal: Schema.optionalKey(NonNegativeInt),
  tasks: Schema.optionalKey(Schema.Array(CoreTaskIndexEntry)),
  nodes: Schema.optionalKey(Schema.Array(CoreTaskTimelineNode)),
  pendingClaims: Schema.optionalKey(Schema.Array(CoreTaskTimelineNode)),
  pendingClaimCount: Schema.optionalKey(NonNegativeInt),
  childDefaultCard: Schema.optionalKey(Schema.NullOr(Schema.String)),
  revisions: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        revisionNum: NonNegativeInt,
        completedAt: Schema.String,
        summary: Schema.String,
      }),
    ),
  ),
  workflows: Schema.optionalKey(Schema.Array(CoreWorkflowRunSummary)),
  activityTask: Schema.optionalKey(CoreProjectTask),
  open: Schema.Array(CoreProjectTask),
  closed: Schema.Array(CoreProjectTask),
  closedTotal: NonNegativeInt,
  nextWakeAt: Schema.NullOr(Schema.Number),
  counts: Schema.optionalKey(Schema.Record(Schema.String, NonNegativeInt)),
  activity: Schema.optionalKey(Schema.NullOr(CoreTaskActivity)),
});
export type CoreTaskBoard = typeof CoreTaskBoard.Type;
export const CoreMemoryFilter = Schema.Literals([
  "all",
  "reports",
  "pending",
  "needs_work",
  "accepted",
  "decision",
]);
export type CoreMemoryFilter = typeof CoreMemoryFilter.Type;
export const CoreMemorySearch = Schema.Struct({
  projectId: ProjectId,
  rootThreadId: ThreadId,
  query: Schema.String.check(Schema.isMaxLength(500)),
  filter: CoreMemoryFilter,
  decisionFilter: Schema.optionalKey(Schema.Literals(["attention", "paused"])),
  offset: NonNegativeInt,
});
export type CoreMemorySearch = typeof CoreMemorySearch.Type;
export const CoreMemoryLookup = Schema.Struct({
  projectId: ProjectId,
  rootThreadId: ThreadId,
  id: Schema.String,
  source: ThreadId,
});
export type CoreMemoryLookup = typeof CoreMemoryLookup.Type;
const CoreDecisionSummary = Schema.Struct({
  state: Schema.Literals(["active", "conflict", "expired", "paused"]),
  reviewDue: Schema.optionalKey(Schema.Boolean),
  expiresAt: Schema.optionalKey(NonNegativeInt),
  reviewedAt: Schema.optionalKey(NonNegativeInt),
});
const CoreDecisionDetail = Schema.Struct({
  ...CoreDecisionSummary.fields,
  conflictRevision: Schema.optionalKey(Schema.String),
  conflicts: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        text: Schema.String,
        date: Schema.String,
      }),
    ),
  ),
});
export const CoreMemorySummary = Schema.Struct({
  fileReview: Schema.optionalKey(CoreFileReview),
  decision: Schema.optionalKey(CoreDecisionSummary),
  id: Schema.String,
  source: ThreadId,
  title: Schema.String,
  date: Schema.String,
  status: Schema.Literals(["pending", "needs_work", "accepted", "decision"]),
});
export const CoreMemoryPage = Schema.Struct({
  nextDecisionCheck: Schema.optionalKey(NonNegativeInt),
  decisionCounts: Schema.optionalKey(
    Schema.Struct({ attention: NonNegativeInt, paused: NonNegativeInt, all: NonNegativeInt }),
  ),
  entries: Schema.Array(CoreMemorySummary),
  offset: NonNegativeInt,
  total: NonNegativeInt,
  nextOffset: Schema.NullOr(NonNegativeInt),
});
export const CoreMemoryBody = Schema.Struct({
  fileReview: Schema.optionalKey(CoreFileReview),
  decision: Schema.optionalKey(CoreDecisionDetail),
  sourceMessageId: Schema.optionalKey(MessageId),
  sourceKind: Schema.optionalKey(Schema.Literals(["manual", "quote", "missing"])),
  text: Schema.String,
  files: Schema.Array(Schema.String),
  reviewNote: Schema.optionalKey(Schema.String),
  decisionKey: Schema.optionalKey(Schema.String),
  sourceAvailable: Schema.Boolean,
  worktreePath: Schema.NullOr(Schema.String),
});
export type CoreMemorySummary = typeof CoreMemorySummary.Type;
export type CoreMemoryPage = typeof CoreMemoryPage.Type;
export type CoreMemoryBody = typeof CoreMemoryBody.Type;
export class CoreProjectError extends Schema.TaggedError<CoreProjectError>()("CoreProjectError", {
  message: Schema.String,
  reason: Schema.optionalKey(Schema.Literal("project-not-found")),
}) {}
