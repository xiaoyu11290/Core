import { providerConstraints } from "@t3tools/shared/coreWorkerNotes";
import {
  projectWorkerCatalog,
  projectWorkerModels,
} from "../orchestration-v2/projectWorkerCatalog.ts";
import { coreTaskSendIssue, latestCoreTaskForOwner } from "../orchestration-v2/CoreTaskRouting.ts";
import { coreRoutingQuota } from "@t3tools/shared/coreRoutingQuota";
import {
  coreGuidanceMatches,
  coreGuidancePhrases,
  coreRoutingText,
  coreModelAssignment,
  coreModelVisible,
  coreReasoningDescriptor,
  coreWorkerReasoning,
} from "@t3tools/shared/coreModelGuidance";
import {
  isProjectReport,
  isDirectProjectDiscussion,
  projectMemoryEntries,
  projectReportId,
  readProjectMemory,
  reportedFiles,
  reportRevision,
  type ProjectMemoryQuery,
} from "@t3tools/shared/coreProjectMemory";
import { CoreProjects } from "../orchestration-v2/CoreProjects.ts";
import { reviewFilePaths, VerifiedFileRevisions } from "../orchestration-v2/CoreReviewFiles.ts";
import {
  projectDispatchTarget,
  resolveProjectCardReference,
} from "../orchestration-v2/projectCoordinator.ts";
import {
  CommandId,
  type RunId,
  type ProjectChildState,
  coreTaskRole,
  isIndependentProjectTaskId,
  isOwnedExecutionThread,
  isProjectWorker,
  isProjectTaskBranch,
  MessageId,
  type ModelSelection,
  NodeId,
  CORE_MANAGER_HANDOFF_NEXT,
  ORCHESTRATOR_MCP_RUNNING_TASK_NEXT,
  TurnItemId,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  type OrchestrationV2TurnItem,
  OrchestratorMcpFailure,
  type OrchestratorMcpCapabilitiesInput,
  type OrchestratorMcpCapabilitiesResult,
  type OrchestratorMcpModelOption,
  type OrchestratorMcpCreateThreadsInput,
  type OrchestratorMcpCreateThreadsResult,
  type OrchestratorMcpCreatedThread,
  type OrchestratorMcpDelegateTaskInput,
  type OrchestratorMcpDelegateTaskResult,
  type OrchestratorMcpDeleteScheduledTaskInput,
  type OrchestratorMcpRequestSecretInput,
  type OrchestratorMcpRequestSecretResult,
  type OrchestratorMcpDeleteScheduledTaskResult,
  type OrchestratorMcpListScheduledTasksResult,
  type OrchestratorMcpScheduledTask,
  type OrchestratorMcpScheduleTaskInput,
  type OrchestratorMcpScheduleTaskResult,
  type OrchestratorMcpTarget,
  type OrchestratorMcpTaskCancelInput,
  type OrchestratorMcpTaskCancelResult,
  type OrchestratorMcpUpdateScheduledTaskInput,
  type OrchestratorMcpListScheduledTasksInput,
  type ProjectId,
  type OrchestratorMcpThreadDetail,
  type OrchestratorMcpThreadInterruptInput,
  type OrchestratorMcpThreadInterruptResult,
  type OrchestratorMcpThreadListInput,
  type OrchestratorMcpThreadListItem,
  type OrchestratorMcpThreadListResult,
  type OrchestratorMcpThreadReadInput,
  type OrchestratorMcpThreadReadResult,
  type OrchestratorMcpThreadRun,
  type OrchestratorMcpThreadSendInput,
  type OrchestratorMcpThreadSendResult,
  type OrchestratorMcpThreadTimelineItem,
  type OrchestratorMcpThreadWaitInput,
  type OrchestratorMcpThreadWaitResult,
  type ProviderInteractionMode,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  ProviderRequestKind,
  type RuntimeMode,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  scheduledTaskThreadMode,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings as Settings,
  ThreadId,
  isOrchestrationV2WorkActive,
  latestProviderTurnForAttempt,
  projectExcludedModels,
  resolveProjectProviderInstanceEnabled,
  SECRET_REQUEST_UNSAVED_NOTE,
  newProjectTaskId,
} from "@t3tools/contracts";
import { getProviderOptionCurrentValue, withLegacyUltracodeEffort } from "@t3tools/shared/model";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { runRanAfter } from "@t3tools/shared/orchestrationV2ThreadError";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import { threadPullRequestUpdatedAtMs } from "@t3tools/shared/threadPullRequests";
import {
  normalizeThreadPullRequestKey,
  visibleThreadPullRequests,
} from "../sourceControl/threadPullRequests.ts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import {
  subagentResultForRun,
  delegatedTaskProgress,
} from "@t3tools/provider-core/server/subagentProjection";
import {
  DispatchModeLimit,
  type DispatchModeRefusal,
} from "../orchestration-v2/DispatchModeLimit.ts";
import type {
  ProjectionRecordField,
  ProjectionRecordFilter,
} from "../orchestration-v2/ProjectionStore.ts";
import {
  delegatedTaskAwaitsWork,
  delegatedTaskResultRun,
  delegatedTaskRuns,
  runOutcome,
} from "../orchestration-v2/RestartBackgroundNote.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { placeholderThreadTitle } from "../orchestration-v2/placeholderThreadTitle.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { isSnoozed } from "../orchestration-v2/ThreadSettlementService.ts";
import { userFacingDispatchErrorMessage } from "../orchestration-v2/UserFacingErrors.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  clientModeCeiling,
  type McpInvocationScope,
  type McpThreadInvocationScope,
  requireThreadScope,
  threadLinkFor,
} from "./McpInvocationContext.ts";
import * as Metrics from "../observability/Metrics.ts";
import {
  interactionModeRank,
  resolveInteractionMode,
  resolveRuntimeMode,
  runtimeModeRank,
  taskPrompt,
} from "./delegatedTaskModes.ts";
import {
  contractDispatchIssue,
  delegationWorktreePolicy,
  parallelArtifactConflictIndexes,
  parallelArtifactConflicts,
  selectDelegationTarget,
  unsafeArtifactPaths,
} from "./delegationProtocol.ts";
import { assertTargetWithinLimits, isLiveCallerShell, threadNotFound } from "./threadAccess.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";

// Return recoverable handles before common MCP client timeouts expire.
const DEFAULT_WAIT_TIMEOUT_MS = 30_000;
const MAX_WAIT_TIMEOUT_MS = 45_000;
const DEFAULT_SECRET_REQUEST_TIMEOUT_MS = 10 * 60 * 1_000;
const MAX_SECRET_REQUEST_TIMEOUT_MS = 60 * 60 * 1_000;
const TASK_WAKE_EVENTS = [
  { thread: "parent", eventType: "subagent.updated" },
  { thread: "child", eventType: "run.updated" },
  { thread: "child", eventType: "subagent.updated" },
  { thread: "child", eventType: "provider-thread.updated" },
  { thread: "child", eventType: "runtime-request.updated" },
] as const;
const SECRET_REQUEST_POLL_INTERVAL_MS = 500;
const DEFAULT_THREAD_LIST_LIMIT = 10;
const DEFAULT_THREAD_READ_LIMIT = 10;
const DEFAULT_THREAD_RUN_LIMIT = 10;
const DEFAULT_THREAD_ITEM_MAX_CHARS = 500;
const THREAD_PULL_REQUEST_PREVIEW_LIMIT = 5;
// Claude Code saves MCP results over ~25k tokens to a file instead of showing them. Bytes, not
// chars: CJK text runs near one token per char, which a char budget lets through at 30k tokens.
const THREAD_READ_RESULT_MAX_BYTES = 30_000;

interface ResolvedTarget {
  readonly modelSelection: ModelSelection;
  readonly supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined;
}

type TerminalTaskStatus = Extract<
  OrchestratorMcpDelegateTaskResult["status"],
  "completed" | "failed" | "cancelled" | "interrupted"
>;

import { coreTaskKeyFromCard, coreTaskCardId } from "@t3tools/contracts";
import type { CoreProjectTaskAction, CoreTaskIndexEntry } from "@t3tools/contracts";
const dispatchTaskKey = (id: ThreadId | undefined) =>
  id ? (coreTaskKeyFromCard(id) ?? id) : undefined;

export interface OrchestratorMcpServiceShape {
  readonly projectTask: (
    scope: McpInvocationScope,
    input: CoreProjectTaskAction,
  ) => Effect.Effect<readonly CoreTaskIndexEntry[], OrchestratorMcpFailure>;
  readonly rememberProjectDecision: (
    scope: McpInvocationScope,
    input: { quote: string },
  ) => Effect.Effect<{ recorded: boolean }, OrchestratorMcpFailure>;
  readonly setProjectChildState: (
    scope: McpInvocationScope,
    input: { threadId: ThreadId; state: ProjectChildState; objective?: string | undefined },
  ) => Effect.Effect<{ state: ProjectChildState }, OrchestratorMcpFailure>;
  readonly reviewProjectReport: (
    scope: McpInvocationScope,
    input: {
      entryId: string;
      revision: string;
      outcome: "accepted" | "needs_work";
      note: string;
      completeGoal?: boolean | undefined;
    },
  ) => Effect.Effect<{ recorded: boolean }, OrchestratorMcpFailure>;
  readonly projectMemory: (
    scope: McpInvocationScope,
    input: ProjectMemoryQuery,
  ) => Effect.Effect<{ text: string; nextOffset: number | null }, OrchestratorMcpFailure>;
  readonly capabilities: (
    scope: McpInvocationScope,
    input?: OrchestratorMcpCapabilitiesInput,
  ) => Effect.Effect<OrchestratorMcpCapabilitiesResult, OrchestratorMcpFailure>;
  readonly delegateTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpDelegateTaskInput,
  ) => Effect.Effect<OrchestratorMcpDelegateTaskResult, OrchestratorMcpFailure>;
  readonly taskStatus: (
    scope: McpInvocationScope,
    taskId: NodeId,
  ) => Effect.Effect<OrchestratorMcpDelegateTaskResult, OrchestratorMcpFailure>;
  readonly cancelTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpTaskCancelInput,
  ) => Effect.Effect<OrchestratorMcpTaskCancelResult, OrchestratorMcpFailure>;
  readonly createThreads: (
    scope: McpInvocationScope,
    input: OrchestratorMcpCreateThreadsInput,
  ) => Effect.Effect<OrchestratorMcpCreateThreadsResult, OrchestratorMcpFailure>;
  readonly scheduleTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpScheduleTaskInput,
  ) => Effect.Effect<OrchestratorMcpScheduleTaskResult, OrchestratorMcpFailure>;
  readonly listScheduledTasks: (
    scope: McpInvocationScope,
    input: OrchestratorMcpListScheduledTasksInput,
  ) => Effect.Effect<OrchestratorMcpListScheduledTasksResult, OrchestratorMcpFailure>;
  readonly updateScheduledTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpUpdateScheduledTaskInput,
  ) => Effect.Effect<OrchestratorMcpScheduleTaskResult, OrchestratorMcpFailure>;
  readonly deleteScheduledTask: (
    scope: McpInvocationScope,
    input: OrchestratorMcpDeleteScheduledTaskInput,
  ) => Effect.Effect<OrchestratorMcpDeleteScheduledTaskResult, OrchestratorMcpFailure>;
  /** Only status reaches the agent, never this value. */
  readonly requestSecret: (
    scope: McpInvocationScope,
    input: OrchestratorMcpRequestSecretInput,
  ) => Effect.Effect<OrchestratorMcpRequestSecretResult, OrchestratorMcpFailure>;
  readonly listThreads: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadListInput,
  ) => Effect.Effect<OrchestratorMcpThreadListResult, OrchestratorMcpFailure>;
  readonly readThread: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadReadInput,
  ) => Effect.Effect<OrchestratorMcpThreadReadResult, OrchestratorMcpFailure>;
  readonly sendToThread: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadSendInput,
  ) => Effect.Effect<OrchestratorMcpThreadSendResult, OrchestratorMcpFailure>;
  readonly waitForThread: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadWaitInput,
  ) => Effect.Effect<OrchestratorMcpThreadWaitResult, OrchestratorMcpFailure>;
  readonly interruptThread: (
    scope: McpInvocationScope,
    input: OrchestratorMcpThreadInterruptInput,
  ) => Effect.Effect<OrchestratorMcpThreadInterruptResult, OrchestratorMcpFailure>;
}

export class OrchestratorMcpService extends Context.Service<
  OrchestratorMcpService,
  OrchestratorMcpServiceShape
>()("t3/mcp/OrchestratorMcpService") {}

const isThreadManagementError = Schema.is(ThreadManagementService.ThreadManagementError);

function failure(code: OrchestratorMcpFailure["code"], message: string): OrchestratorMcpFailure {
  return new OrchestratorMcpFailure({ code, message });
}

function threadManagementFailure(error: unknown): OrchestratorMcpFailure {
  if (!isThreadManagementError(error)) return failure("orchestration_error", errorMessage(error));
  switch (error._tag) {
    case "ThreadManagementThreadNotFoundError":
      return failure("thread_not_found", error.message);
    case "ThreadManagementRunNotFoundError":
      return failure("run_not_found", error.message);
    case "ThreadManagementThreadArchivedError":
    case "ThreadManagementWorktreeRestoreError":
      return failure("thread_not_sendable", error.message);
    case "ThreadManagementNoSteerableRunError":
      return failure(
        "thread_not_sendable",
        `${error.message} Send with mode: "auto" or "queue" to start a new turn there.`,
      );
    case "ThreadManagementThreadNotInterruptibleError":
      return failure("thread_not_interruptible", error.message);
    case "ThreadManagementProjectionLoadError":
    case "ThreadManagementProjectThreadsListError":
    case "ThreadManagementDurableRunProjectionError":
      return failure("orchestration_error", error.message);
    case "ThreadManagementProviderInstanceDisabledError":
      return failure("invalid_request", error.message);
  }
}

// Without a reason, a Stop reads as the user's (see RunExecutionService.USER_STOP_REASON).
function agentStopReason(reason: string | undefined): string {
  return reason === undefined ? "Stopped by an agent" : `Stopped by an agent: ${reason}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function scheduledTaskSummary(task: ScheduledTask, mayRun: boolean): OrchestratorMcpScheduledTask {
  return {
    scheduledTaskId: task.id,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    projectId: task.projectId,
    boundThreadId: task.threadId,
    freshSession: scheduledTaskThreadMode(task) === "fresh_session",
    schedule: task.schedule,
    nextRunAt: task.nextRunAt,
    lastRunStatus: task.lastRunStatus,
    ...(task.webhook?.url == null || !mayRun || task.blockedByPolicy !== undefined
      ? {}
      : { webhookUrl: task.webhook.url }),
    ...(task.webhook === undefined
      ? {}
      : { webhookSignature: task.webhook.hasSecret ? "set" : "none" }),
    ...(task.blockedByPolicy === undefined ? {} : { blockedByPolicy: task.blockedByPolicy }),
  };
}

/**
 * Large catalogs (OpenCode, Cursor, Pi) can list hundreds of models, so agents
 * get a short list by default and search for the rest. These providers have
 * small official catalogs, so all their current models are listed.
 */
const FULL_CATALOG_DRIVERS: ReadonlySet<string> = new Set(["codex", "claudeAgent", "muse", "grok"]);
const LISTED_MODEL_LIMIT = 8;
const projectModelChoice =
  "没有唯一匹配的可用模型。用 orchestrator_capabilities 查询后，在 target 指定 providerInstanceId 和 model。";

/**
 * Lists visible models, keeping pinned models and limiting large catalogs by default.
 * Whole provider words select the provider; partial words filter models when any match.
 */
function listCapabilityModels(input: {
  readonly provider: ServerProvider;
  readonly preferences:
    | { readonly hiddenModels: ReadonlyArray<string>; readonly modelOrder: ReadonlyArray<string> }
    | undefined;
  readonly savedNote: (slug: string) => string | null | undefined;
  readonly isPinned: (model: ServerProviderModel) => boolean;
  readonly compact: boolean;
  readonly searchTerms: ReadonlyArray<string>;
  readonly excluded: readonly string[];
}) {
  const rank = new Map(input.preferences?.modelOrder.map((slug, index) => [slug, index]));
  const visible = input.provider.models
    .filter(
      (model) =>
        !input.excluded.includes(model.slug) &&
        coreModelVisible(model, input.preferences?.hiddenModels),
    )
    .toSorted((a, b) => (rank.get(a.slug) ?? rank.size) - (rank.get(b.slug) ?? rank.size));
  const { instanceId, driver, displayName } = input.provider;
  const providerText = `${instanceId} ${driver} ${displayName ?? ""}`.toLowerCase();
  // Whole ids like "codex-work" and their parts both name the provider.
  const providerWords = new Set([
    ...providerText.split(/\s+/),
    ...providerText.split(/[^\p{L}\p{N}]+/u),
  ]);
  const matchesTerm = (model: ServerProviderModel, term: string) =>
    `${model.slug} ${model.name} ${model.subProvider ?? ""}`.toLowerCase().includes(term) ||
    coreGuidanceMatches(input.savedNote(model.slug) ?? "", term);
  // Part of a provider word ("agent" in "claudeAgent") names the provider unless a model matches it.
  const modelTerms = input.searchTerms.filter(
    (term) =>
      !providerWords.has(term) &&
      (!providerText.includes(term) || visible.some((model) => matchesTerm(model, term))),
  );
  if (modelTerms.length > 0) {
    const phrases =
      input.compact && modelTerms.length > 1 ? coreGuidancePhrases(modelTerms) : modelTerms;
    const byId: ServerProviderModel[] = [];
    const byNote: ServerProviderModel[] = [];
    const other: ServerProviderModel[] = [];
    for (const model of visible) {
      let matched = modelTerms;
      if (!modelTerms.every((term) => matchesTerm(model, term))) {
        if (
          phrases.length === modelTerms.length ||
          !phrases.every((term) => matchesTerm(model, term))
        )
          continue;
        matched = phrases;
      }
      const note = input.savedNote(model.slug);
      if (modelTerms.includes(model.slug.toLowerCase())) byId.push(model);
      else if (note && matched.some((term) => coreGuidanceMatches(note, term))) byNote.push(model);
      else other.push(model);
    }
    const matches = [...byId, ...byNote, ...other];
    const listed = matches.slice(0, LISTED_MODEL_LIMIT);
    return { listed, omitted: matches.length - listed.length };
  }
  if (input.compact) {
    const picked = new Set(visible.filter(input.isPinned).slice(0, LISTED_MODEL_LIMIT));
    for (const model of visible) {
      if (picked.size === LISTED_MODEL_LIMIT) break;
      if (!model.isLegacy) picked.add(model);
    }
    const listed = visible.filter((model) => picked.has(model));
    return { listed, omitted: visible.length - listed.length };
  }
  const current = visible.filter((model) => !model.isLegacy);
  const shown = new Set(
    FULL_CATALOG_DRIVERS.has(input.provider.driver)
      ? current
      : current.slice(0, LISTED_MODEL_LIMIT),
  );
  const listed = visible.filter(
    (model) => model.isCustom || input.isPinned(model) || shown.has(model),
  );
  return { listed, omitted: visible.length - listed.length };
}

/** Names advertised slugs to retry with: same last `/` segment first, else a short list. */
function advertisedModelsHint(models: ReadonlyArray<ServerProviderModel>, requested: string) {
  const lastSegment = (slug: string) => slug.slice(slug.lastIndexOf("/") + 1).toLowerCase();
  const wanted = lastSegment(requested);
  const close = models.filter((model) => lastSegment(model.slug) === wanted);
  if (close.length > 0) {
    return `Did you mean ${close
      .slice(0, LISTED_MODEL_LIMIT)
      .map((model) => model.slug)
      .join(", ")}?`;
  }
  const listed = models
    .toSorted((a, b) => Number(a.isLegacy ?? false) - Number(b.isLegacy ?? false))
    .slice(0, LISTED_MODEL_LIMIT);
  const omitted = models.length - listed.length;
  return `Advertised models: ${listed.map((model) => model.slug).join(", ")}${
    omitted > 0 ? ` and ${omitted} more; orchestrator_capabilities with search finds them` : ""
  }.`;
}

function projectWorkerReasoning(
  settings: Settings,
  projectId: ProjectId,
  instanceId: ServerProvider["instanceId"],
  model: ServerProviderModel,
  requested?: ModelSelection["options"],
) {
  const preferences = [
    settings.projectCoordinators[projectId]?.modelReasoning?.[instanceId]?.[model.slug],
    settings.coreModelReasoning?.[instanceId]?.[model.slug],
  ];
  const effortId = coreReasoningDescriptor(model)?.id;
  const requestedEffort = requested?.find((option) => option.id === effortId)?.value;
  return coreWorkerReasoning(
    model,
    ...preferences,
    typeof requestedEffort === "string" ? requestedEffort : undefined,
  );
}

/** Option ids and allowed values are all a delegating agent needs; labels are UI copy. */
function capabilityModelOption(descriptor: ProviderOptionDescriptor): OrchestratorMcpModelOption {
  const defaultValue = getProviderOptionCurrentValue(descriptor);
  return {
    id: descriptor.id,
    values:
      descriptor.type === "boolean" ? [false, true] : descriptor.options.map((choice) => choice.id),
    ...(defaultValue === undefined ? {} : { default: defaultValue }),
  };
}

const advertisedModel = (provider: ServerProvider, model: string) =>
  provider.models.find((candidate) => candidate.slug === model) ??
  provider.models.find((candidate) =>
    candidate.aliases?.some((alias) => alias.toLowerCase() === model.toLowerCase()),
  );

const withV = (version: string) => (version.startsWith("v") ? version : `v${version}`);

/** A provider that lists no models accepts any slug. */
export const requireAdvertisedModel = (provider: ServerProvider, model: string) => {
  if (provider.models.length === 0 || advertisedModel(provider, model) !== undefined) {
    return Effect.void;
  }
  const updateRequired = provider.updateRequiredModels?.find(
    (candidate) => candidate.slug === model,
  );
  const detectedVersion = provider.installedVersion ?? provider.version;
  return Effect.fail(
    failure(
      "model_unavailable",
      updateRequired === undefined
        ? `Model ${model} is not advertised by provider ${provider.instanceId}. ${advertisedModelsHint(provider.models, model)}`
        : `Model ${model} needs provider ${provider.instanceId} at ${withV(updateRequired.minVersion)} or newer, but the detected CLI is ${detectedVersion === null ? "an unknown version" : withV(detectedVersion)}. Ask the user to update it or point the provider's binary path at a newer install.`,
    ),
  );
};

/** t3_thread_launch keeps a selection as given, so it can hold options its model does not have. */
function knownOptions(
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (options === undefined || descriptors === undefined) return options;
  return options.filter((option) => descriptors.some((descriptor) => descriptor.id === option.id));
}

/** Skip checks without descriptors; reject duplicate IDs because consumers disagree on precedence. */
function invalidOptionSelections(
  selections: ReadonlyArray<ProviderOptionSelection>,
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined,
): ReadonlyArray<string> {
  const problems: Array<string> = [];
  const seen = new Set<string>();
  for (const selection of selections) {
    if (seen.has(selection.id)) {
      problems.push(`Option ${selection.id} was specified more than once.`);
      continue;
    }
    seen.add(selection.id);
    if (descriptors === undefined) continue;
    const descriptor = descriptors.find((candidate) => candidate.id === selection.id);
    if (descriptor === undefined) {
      const known = descriptors.map((candidate) => candidate.id).join(", ");
      problems.push(`Unknown option ${selection.id}; supported options: ${known || "none"}.`);
      continue;
    }
    if (descriptor.type === "boolean" && typeof selection.value !== "boolean") {
      problems.push(`Option ${selection.id} expects a boolean value.`);
      continue;
    }
    if (
      descriptor.type === "select" &&
      !descriptor.options.some((choice) => choice.id === selection.value)
    ) {
      const choices = descriptor.options.map((choice) => choice.id).join(", ");
      problems.push(`Option ${selection.id} must be one of: ${choices}.`);
    }
  }
  return problems;
}

function taskStatusForRun(
  run: Pick<OrchestrationV2Run, "status" | "restartCancelledBackgroundWork"> | undefined,
): OrchestratorMcpDelegateTaskResult["status"] {
  switch (run === undefined ? undefined : runOutcome(run)) {
    case "queued":
      return "queued";
    case "starting":
      return "starting";
    case "waiting":
      return "waiting";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
    case "rolled_back":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    case "preparing":
    case "running":
    case undefined:
      return "running";
  }
}

function delegatedTaskRun(
  childProjection: Pick<OrchestrationV2ThreadProjection, "runs" | "contextTransfers">,
  task: OrchestrationV2Subagent,
): OrchestrationV2Run | undefined {
  const taskRun = childProjection.runs.find((run) => run.delegatedTaskId === task.id);
  if (taskRun !== undefined) return taskRun;
  const spawnTransfer = childProjection.contextTransfers.find(
    (transfer) =>
      transfer.type === "subagent_spawn" &&
      transfer.sourceThreadId === task.threadId &&
      transfer.targetThreadId === task.childThreadId,
  );
  if (spawnTransfer === undefined) {
    return childProjection.runs[0];
  }
  return spawnTransfer.targetRunId === null
    ? undefined
    : childProjection.runs.find((run) => run.id === spawnTransfer.targetRunId);
}

function hasPendingChildRuns(
  childProjection: Pick<OrchestrationV2ThreadProjection, "runs">,
  delegatedRun: OrchestrationV2Run | undefined,
): boolean {
  return childProjection.runs.some(
    (run) =>
      !ThreadManagementService.isTerminalRunStatus(run.status) &&
      !(run.status === "queued" && run.queueHeld === true) &&
      (delegatedRun === undefined || run.ordinal > delegatedRun.ordinal),
  );
}

function isTerminalTaskStatus(
  status: OrchestratorMcpDelegateTaskResult["status"],
): status is TerminalTaskStatus {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted"
  );
}

function endsTaskWait(result: OrchestratorMcpDelegateTaskResult): boolean {
  return (
    result.hasPendingQuestion ||
    result.pendingApproval !== null ||
    isTerminalTaskStatus(result.status)
  );
}

const isApprovalRequestKind = Schema.is(ProviderRequestKind);

function pendingTaskApproval(
  child: Pick<OrchestrationV2ThreadProjection, "runs" | "nodes" | "runtimeRequests">,
  taskId: NodeId,
  originalRun: OrchestrationV2Run | undefined,
) {
  const taskRunIds = new Set(
    child.runs
      .filter(
        (run) =>
          !ThreadManagementService.isTerminalRunStatus(run.status) &&
          (run.delegatedTaskId === taskId ||
            // Legacy tasks own only their original run, not later turns in the child thread.
            (run.delegatedTaskId === undefined && run.id === originalRun?.id)),
      )
      .map((run) => run.id),
  );
  let approval: OrchestratorMcpDelegateTaskResult["pendingApproval"] = null;
  let oldestCreatedAt = Infinity;
  for (const request of child.runtimeRequests) {
    if (
      request.status !== "pending" ||
      request.responseCapability.type !== "live" ||
      !isApprovalRequestKind(request.kind)
    ) {
      continue;
    }
    const runId = child.nodes.find((node) => node.id === request.nodeId)?.runId;
    if (runId === undefined || runId === null || !taskRunIds.has(runId)) continue;
    const createdAt = DateTime.toEpochMillis(request.createdAt);
    if (createdAt < oldestCreatedAt) {
      oldestCreatedAt = createdAt;
      approval = { requestId: request.id, kind: request.kind, runId };
    }
  }
  return approval;
}

/** Every task `directAppOwnedChildTasks` can return, so callers load only those. */
function directChildTaskIds(
  target: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
  returnedRunIds: ReadonlySet<RunId | null>,
): ReadonlyArray<NodeId> {
  const ids = new Set<NodeId>();
  if (target.thread.forkedFrom?.type === "node") ids.add(target.thread.forkedFrom.nodeId);
  for (const run of target.runs) {
    if (returnedRunIds.has(run.id) && run.delegatedTaskId !== undefined) {
      ids.add(run.delegatedTaskId);
    }
  }
  return [...ids];
}

function directAppOwnedChildTasks(
  parent: Pick<OrchestrationV2ThreadProjection, "thread" | "subagents">,
  target: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
  returnedRunIds: ReadonlySet<RunId | null>,
): ReadonlyArray<OrchestrationV2Subagent> {
  if (
    target.thread.lineage.parentThreadId !== parent.thread.id ||
    target.thread.lineage.relationshipToParent !== "subagent"
  ) {
    return [];
  }
  const original = parent.subagents.find(
    (task) =>
      task.origin === "app_owned" &&
      task.threadId === parent.thread.id &&
      task.id ===
        (target.thread.forkedFrom?.type === "node" ? target.thread.forkedFrom.nodeId : undefined) &&
      task.childThreadId === target.thread.id,
  );
  const legacyOriginal =
    original && !isIndependentProjectTaskId(original.projectTaskThreadId ?? null);
  const taskIds = new Set(
    target.runs
      .filter((run) => returnedRunIds.has(run.id))
      .map(
        (run) =>
          run.delegatedTaskId ?? (legacyOriginal || run.ordinal === 1 ? original?.id : undefined),
      ),
  );
  return parent.subagents.filter(
    (task) =>
      taskIds.has(task.id) &&
      task.origin === "app_owned" &&
      task.childThreadId === target.thread.id,
  );
}

// The child's transfers include the results it sent, so the parent's transfers are never read.
function taskResultTransfer(
  parentThreadId: ThreadId,
  child: Pick<OrchestrationV2ThreadProjection, "runs" | "contextTransfers">,
  task: OrchestrationV2Subagent,
) {
  const originalRun = delegatedTaskRun(child, task);
  const resultRunIds = new Set(
    child.runs
      .filter(
        (run) =>
          run.delegatedTaskId === task.id ||
          (originalRun?.delegatedTaskId === undefined && run.delegatedTaskId === undefined),
      )
      .map((run) => run.id),
  );
  if (originalRun !== undefined) resultRunIds.add(originalRun.id);
  return child.contextTransfers.find(
    (transfer) =>
      transfer.type === "subagent_result" &&
      transfer.sourceThreadId === task.childThreadId &&
      transfer.targetThreadId === parentThreadId &&
      ((transfer.sourcePoint.runId !== undefined && resultRunIds.has(transfer.sourcePoint.runId)) ||
        (transfer.sourcePoint.runId === undefined && originalRun?.delegatedTaskId === undefined)),
  );
}

function pageIncludesTerminalTaskResult(input: {
  readonly parentThreadId: ThreadId;
  readonly items: ReadonlyArray<OrchestratorMcpThreadTimelineItem>;
  readonly task: OrchestrationV2Subagent;
  readonly target: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "contextTransfers" | "messages" | "turnItems" | "providerTurns"
  >;
}): boolean {
  const transfer = taskResultTransfer(input.parentThreadId, input.target, input.task);
  if (transfer === undefined) return false;
  const run =
    transfer.sourcePoint.runId === undefined
      ? delegatedTaskRun(input.target, input.task)
      : input.target.runs.find((run) => run.id === transfer.sourcePoint.runId);
  if (run === undefined || !isTerminalTaskStatus(taskStatusForRun(run))) return false;

  const result = subagentResultForRun(input.target, run);
  if (result.messageId === null && result.turnItemId === null) return false;

  return input.items.some((item) => {
    if (item.sourceThreadId !== input.target.thread.id) return false;
    const matchesResult =
      (result.turnItemId !== null && item.itemId === result.turnItemId) ||
      (result.messageId !== null &&
        item.type === "assistant_message" &&
        item.messageId === result.messageId);
    return matchesResult && item.text !== null && !item.textTruncated;
  });
}

function latestTerminalResultRun(
  projection: Pick<OrchestrationV2ThreadProjection, "messages" | "runs">,
  delegatedRun: OrchestrationV2Run | undefined,
  awaitingContinuationRun: OrchestrationV2Run | undefined,
): OrchestrationV2Run | undefined {
  const monitorRunIds = new Set(
    projection.messages
      .filter((message) => message.notification?.source.kind === "monitor")
      .map((message) => message.runId),
  );
  // A restart-cut run, and each cut run before it in the chain, has no outcome while a
  // continuation is pending, live, or ran to a result.
  const runsById = new Map(projection.runs.map((run) => [run.id, run]));
  const supersededRunIds = new Set<RunId>();
  const supersede = (runId: RunId | undefined) => {
    let id = runId;
    while (id !== undefined && !supersededRunIds.has(id)) {
      supersededRunIds.add(id);
      id = runsById.get(id)?.restartContinuationOfRunId;
    }
  };
  supersede(awaitingContinuationRun?.id);
  for (const run of projection.runs) {
    if (
      !ThreadManagementService.isTerminalRunStatus(run.status) ||
      (run.status !== "rolled_back" && run.startedAt !== null)
    )
      supersede(run.restartContinuationOfRunId);
  }
  return projection.runs
    .filter(
      (run) =>
        ThreadManagementService.isTerminalRunStatus(run.status) &&
        !monitorRunIds.has(run.id) &&
        !supersededRunIds.has(run.id) &&
        run.status !== "rolled_back" &&
        (run.id === delegatedRun?.id || run.startedAt !== null),
    )
    .reduce<OrchestrationV2Run | undefined>(
      (latest, run) => (latest === undefined || runRanAfter(run, latest) ? run : latest),
      undefined,
    );
}

function canExposeTaskRunResult(run: OrchestrationV2Run | undefined): run is OrchestrationV2Run {
  return (
    run !== undefined && run.status !== "rolled_back" && isTerminalTaskStatus(taskStatusForRun(run))
  );
}

function stablePart(value: string): string {
  return encodeURIComponent(value);
}

function stableCommandId(input: {
  readonly scope: McpInvocationScope;
  readonly requestKey: string;
  readonly operation: string;
  readonly index?: number;
}): CommandId {
  return CommandId.make(
    [
      "command",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.operation),
      stablePart(input.requestKey),
      ...(input.index === undefined ? [] : [String(input.index)]),
    ].join(":"),
  );
}

function stableThreadId(input: {
  readonly scope: McpInvocationScope;
  readonly requestKey: string;
  readonly index: number;
}): ThreadId {
  return ThreadId.make(
    [
      "thread",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.requestKey),
      String(input.index),
    ].join(":"),
  );
}

function stableMessageId(input: {
  readonly scope: McpInvocationScope;
  readonly requestKey: string;
  readonly index: number;
}): MessageId {
  return MessageId.make(
    [
      "message",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.requestKey),
      String(input.index),
    ].join(":"),
  );
}

function stableOperationMessageId(input: {
  readonly scope: McpInvocationScope;
  readonly requestKey: string;
  readonly operation: string;
}): MessageId {
  return MessageId.make(
    [
      "message",
      "mcp",
      stablePart(input.scope.requestNamespace),
      stablePart(input.operation),
      stablePart(input.requestKey),
    ].join(":"),
  );
}

function threadTitle(input: {
  readonly parentTitle: string;
  readonly prompt: string | undefined;
  readonly title: string | undefined;
  readonly index: number;
}): string {
  const detail = input.title?.trim() || input.prompt?.trim();
  if (!detail) return placeholderThreadTitle(input.parentTitle, input.index);
  if (detail.length <= 80) return detail;
  let end = 77;
  const previous = detail.charCodeAt(end - 1);
  const next = detail.charCodeAt(end);
  if (previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
    end -= 1;
  }
  return `${detail.slice(0, end)}...`;
}

function threadSettlement(
  thread: Pick<OrchestrationV2ThreadShell, "settledOverride" | "settledAt">,
): Pick<OrchestratorMcpThreadListItem, "settled" | "settledAt"> {
  const settled = thread.settledOverride === "settled";
  return {
    settled,
    settledAt: settled && thread.settledAt !== null ? DateTime.formatIso(thread.settledAt) : null,
  };
}

function threadSnooze(
  thread: Parameters<typeof isSnoozed>[0],
  nowMs: number,
): Pick<OrchestratorMcpThreadListItem, "snoozed" | "snoozedUntil"> {
  const snoozed = isSnoozed(thread, nowMs);
  return {
    snoozed,
    snoozedUntil:
      snoozed && thread.snoozedUntil != null ? DateTime.formatIso(thread.snoozedUntil) : null,
  };
}

// Provider-internal links (parentTaskId, providerInstanceId) stay out of agent results.
function threadBackgroundWork(
  thread: Pick<OrchestrationV2ThreadShell, "blockedOnThreadWait" | "pendingBackgroundTasks">,
): Required<Pick<OrchestratorMcpThreadListItem, "blockedOnThreadWait" | "pendingBackgroundTasks">> {
  return {
    blockedOnThreadWait: thread.blockedOnThreadWait === true,
    pendingBackgroundTasks: (thread.pendingBackgroundTasks ?? []).map((task) => ({
      taskId: task.taskId,
      kind: task.kind,
      ...(task.description === undefined ? {} : { description: task.description }),
      ...(task.awaited === undefined ? {} : { awaited: task.awaited }),
      ...(task.kind === "subagent" && task.childThreadId !== undefined
        ? { childThreadId: task.childThreadId }
        : {}),
    })),
  };
}

function threadPullRequests(
  links: OrchestrationV2ThreadShell["pullRequests"],
  includeLinks = true,
): Pick<
  OrchestratorMcpThreadListItem,
  "pullRequests" | "pullRequestCount" | "openPullRequestCount"
> {
  const visible = visibleThreadPullRequests(links ?? []);
  if (!includeLinks) return { pullRequestCount: visible.length };
  const open = visible.filter(
    (link) => link.snapshot?.state !== "merged" && link.snapshot?.state !== "closed",
  );
  return {
    pullRequests: open
      .toSorted(
        (left, right) =>
          Number(right.watch !== undefined) - Number(left.watch !== undefined) ||
          threadPullRequestUpdatedAtMs(right) - threadPullRequestUpdatedAtMs(left),
      )
      .slice(0, THREAD_PULL_REQUEST_PREVIEW_LIMIT)
      .map((link) => ({
        host: normalizeThreadPullRequestKey(link).host,
        repository: link.repository,
        number: link.number,
        url: link.url,
        source: link.source,
        state: link.snapshot?.state ?? null,
        watching: link.watch !== undefined,
        watchStartedAt: link.watch?.startedAt ?? null,
      })),
    pullRequestCount: visible.length,
    openPullRequestCount: open.length,
  };
}

// Awaited background work keeps a thread live after its turn ends, as auto-settle and the sidebar treat it.
function threadStatus(
  activeStatus: OrchestratorMcpThreadListItem["status"] | null | undefined,
  settledStatus: OrchestratorMcpThreadListItem["status"],
  pendingBackgroundTasks: OrchestrationV2ThreadShell["pendingBackgroundTasks"],
) {
  if (activeStatus != null) return activeStatus;
  if (settledStatus === "failed") return settledStatus;
  return backgroundWorkHoldsCompletion(pendingBackgroundTasks ?? []) ? "waiting" : settledStatus;
}

function listedThreadStatus(shell: OrchestrationV2ThreadShell) {
  return threadStatus(shell.activityRunStatus, shell.status, shell.pendingBackgroundTasks);
}

function listItemFromShell(
  scope: McpInvocationScope,
  shell: OrchestrationV2ThreadShell,
  nowMs: number,
): OrchestratorMcpThreadListItem {
  return {
    threadId: shell.id,
    projectId: shell.projectId,
    title: shell.title,
    link: threadLinkFor(scope, shell.id, shell.title),
    createdBy: shell.createdBy,
    creationSource: shell.creationSource,
    status: listedThreadStatus(shell),
    latestRunId: shell.latestRunId,
    providerInstanceId: shell.modelSelection.instanceId,
    model: shell.modelSelection.model,
    runtimeMode: shell.runtimeMode,
    interactionMode: shell.interactionMode,
    linkedPullRequest: shell.linkedPullRequest ?? null,
    ...threadPullRequests(shell.pullRequests),
    ...threadSettlement(shell),
    ...threadSnooze(shell, nowMs),
    pinned: shell.pinnedAt != null,
    ...threadBackgroundWork(shell),
    parentThreadId: shell.lineage.parentThreadId,
    relationshipToParent: shell.lineage.relationshipToParent,
    ...(shell.delegatedFrom == null ? {} : { delegatedFrom: shell.delegatedFrom }),
    itemCount: shell.visibleItemCount,
    createdAt: DateTime.formatIso(shell.createdAt),
    updatedAt: DateTime.formatIso(shell.updatedAt),
  };
}

function threadDetail(
  scope: McpInvocationScope,
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "runtimeRequests">,
  itemCount: number,
  shell: OrchestrationV2ThreadShell,
  nowMs: number,
  firstPage: boolean,
): OrchestratorMcpThreadDetail {
  const latest = ThreadManagementService.latestRun(projection);
  const active = ThreadManagementService.latestActiveRun(projection);
  return {
    threadId: projection.thread.id,
    projectId: projection.thread.projectId,
    title: projection.thread.title,
    link: threadLinkFor(scope, projection.thread.id, projection.thread.title),
    createdBy: projection.thread.createdBy,
    creationSource: projection.thread.creationSource,
    status: threadStatus(active?.status, latest?.status ?? "idle", shell.pendingBackgroundTasks),
    latestRunId: latest?.id ?? null,
    activeRunId: active?.id ?? null,
    providerInstanceId: projection.thread.modelSelection.instanceId,
    model: projection.thread.modelSelection.model,
    runtimeMode: projection.thread.runtimeMode,
    interactionMode: projection.thread.interactionMode,
    linkedPullRequest: projection.thread.linkedPullRequest ?? null,
    ...threadPullRequests(projection.thread.pullRequests, firstPage),
    titleRegeneration:
      projection.thread.titleRegeneration === undefined ||
      projection.thread.titleRegeneration === null
        ? null
        : {
            requestId: projection.thread.titleRegeneration.requestId,
            startedAt: DateTime.formatIso(projection.thread.titleRegeneration.startedAt),
          },
    lastTitleRegeneration:
      projection.thread.lastTitleRegeneration == null
        ? null
        : {
            ...projection.thread.lastTitleRegeneration,
            completedAt: DateTime.formatIso(projection.thread.lastTitleRegeneration.completedAt),
          },
    branch: projection.thread.branch,
    worktreePath: projection.thread.worktreePath,
    parentThreadId: projection.thread.lineage.parentThreadId,
    relationshipToParent: projection.thread.lineage.relationshipToParent,
    ...(projection.thread.delegatedFrom == null
      ? {}
      : { delegatedFrom: projection.thread.delegatedFrom }),
    runCount: projection.runs.length,
    itemCount,
    pendingRequestCount: projection.runtimeRequests.filter(
      (request) => request.status === "pending",
    ).length,
    archived: projection.thread.archivedAt !== null,
    ...threadSettlement(projection.thread),
    ...threadSnooze(shell, nowMs),
    pinned: shell.pinnedAt != null,
    ...threadBackgroundWork(shell),
    createdAt: DateTime.formatIso(projection.thread.createdAt),
    updatedAt: DateTime.formatIso(projection.thread.updatedAt),
  };
}

function runExecutedModel(
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns">,
  run: Pick<OrchestrationV2Run, "activeAttemptId"> | undefined,
): string | null {
  return run === undefined
    ? null
    : (latestProviderTurnForAttempt(projection.providerTurns, run.activeAttemptId)?.model ?? null);
}

function threadRun(
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns">,
  run: OrchestrationV2Run,
): OrchestratorMcpThreadRun {
  return {
    runId: run.id,
    ordinal: run.ordinal,
    status: run.status,
    providerInstanceId: run.modelSelection.instanceId,
    model: run.modelSelection.model,
    executedModel: runExecutedModel(projection, run),
    requestedAt: DateTime.formatIso(run.requestedAt),
    startedAt: run.startedAt === null ? null : DateTime.formatIso(run.startedAt),
    completedAt: run.completedAt === null ? null : DateTime.formatIso(run.completedAt),
  };
}

function jsonText(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function turnItemText(item: OrchestrationV2TurnItem): string | null {
  switch (item.type) {
    case "notification":
      return [item.summary, item.detail].filter((part) => part !== undefined).join("\n");
    case "user_message":
    case "assistant_message":
    case "reasoning":
      return item.text;
    case "proposed_plan":
      return item.markdown;
    case "todo_list":
      return [item.explanation, ...item.steps.map((step) => `[${step.status}] ${step.text}`)]
        .filter((line): line is string => line !== undefined)
        .join("\n");
    case "user_input_request":
      return jsonText(item.questions);
    case "file_change":
      return [
        item.fileName,
        item.additions === undefined && item.deletions === undefined
          ? undefined
          : `+${item.additions ?? 0} -${item.deletions ?? 0}`,
        item.diffStr ?? item.newStr,
      ]
        .filter((line): line is string => line !== undefined)
        .join("\n");
    case "command_execution":
      return [`$ ${item.input}`, item.output]
        .filter((line): line is string => line !== undefined)
        .join("\n");
    case "file_search":
      return jsonText({ pattern: item.pattern, results: item.results });
    case "web_search":
      return jsonText({ patterns: item.patterns, results: item.results });
    case "approval_request":
      return [item.prompt ?? item.requestKind, item.reason]
        .filter((line): line is string => line !== undefined)
        .join("\n");
    case "checkpoint":
      return jsonText(item.files);
    case "run_interrupt_request":
    case "run_interrupt_result":
    case "system_notice":
      return item.message;
    case "error":
      return item.failure.message;
    case "compaction":
      return item.summary ?? null;
    case "handoff":
      return item.summary ?? `${item.strategy} handoff to ${item.toProviderInstanceId}`;
    case "fork":
      return `Forked to thread ${item.targetThreadId}.`;
    case "thread_created":
      return `Created thread ${item.targetThreadId} with ${item.targetProviderInstanceId} (${item.targetModel}).`;
    case "secret_request":
      return `Asked the user for ${item.label}: ${item.secretStatus}.`;
    case "link_request":
      return item.linkStatus === "linked"
        ? `Linked ${item.linkedLabel ?? item.url ?? "an environment"} (${item.linkedAccess}).`
        : `Asked the user to link ${item.url ?? "an environment"}: ${item.linkStatus}.`;
    case "subagent":
      return item.result ?? item.progress ?? item.prompt;
    case "dynamic_tool":
      return jsonText({ toolName: item.toolName, input: item.input, output: item.output });
  }
}

/** A cut inside a surrogate pair would leave half an emoji on each page. */
function textPageEnd(text: string | null, offset: number, maxChars: number): number {
  const end = offset + maxChars;
  if (text === null || end >= text.length) return end;
  const last = text.charCodeAt(end - 1);
  if (last < 0xd800 || last > 0xdbff) return end;
  return end - 1 > offset ? end - 1 : end + 1;
}

function timelineItem(input: {
  readonly row: OrchestrationV2ThreadProjection["visibleTurnItems"][number];
  readonly maxChars: number;
  readonly textOffset?: number;
  readonly messagesByThreadId: ReadonlyMap<ThreadId, OrchestrationV2ThreadProjection["messages"]>;
}): OrchestratorMcpThreadTimelineItem {
  const text = turnItemText(input.row.item);
  const offset = input.textOffset ?? 0;
  const end = textPageEnd(text, offset, input.maxChars);
  const textTruncated = text !== null && text.length > end;
  const messageId =
    input.row.item.type === "user_message" || input.row.item.type === "assistant_message"
      ? input.row.item.messageId
      : null;
  const message =
    messageId === null
      ? undefined
      : input.messagesByThreadId
          .get(input.row.sourceThreadId)
          ?.find((candidate) => candidate.id === messageId);
  return {
    position: input.row.position,
    visibility: input.row.visibility,
    sourceThreadId: input.row.sourceThreadId,
    itemId: input.row.sourceItemId,
    ...(input.row.item.type === "subagent" ? { subagentId: input.row.item.subagentId } : {}),
    runId: input.row.item.runId,
    messageId,
    createdBy: message?.createdBy ?? null,
    creationSource: message?.creationSource ?? null,
    ...(message?.senderThreadId === undefined ? {} : { senderThreadId: message.senderThreadId }),
    type: input.row.item.type,
    status: input.row.item.status,
    title: input.row.item.title,
    text: text === null ? null : text.slice(offset, end),
    textTruncated,
    nextTextOffset: textTruncated ? end : null,
    updatedAt: DateTime.formatIso(input.row.item.updatedAt),
  };
}

const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");

/** The longest prefix length in [low, high] that `fits`, or `low - 1`. */
function longestFitting(low: number, high: number, fits: (length: number) => boolean): number {
  let best = low - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (fits(mid)) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/** The item with its text cut, and an oversized title too, until its JSON fits `maxBytes`. */
function timelineItemWithin(
  input: Parameters<typeof timelineItem>[0],
  maxBytes: number,
): OrchestratorMcpThreadTimelineItem {
  const longestText = (title: string | null) => {
    const withText = (maxChars: number) => ({ ...timelineItem({ ...input, maxChars }), title });
    const chars = longestFitting(2, input.maxChars - 1, (n) => jsonBytes(withText(n)) <= maxBytes);
    return withText(Math.max(chars, 1));
  };
  const item = longestText(input.row.item.title);
  const title = item.title;
  if (title === null || jsonBytes(item) <= maxBytes) return item;
  // Half the budget for the title keeps `textOffset` pages of the text useful.
  const cutTitle = (chars: number) =>
    title.slice(0, chars === 0 ? 0 : textPageEnd(title, 0, chars));
  const titleChars = longestFitting(
    1,
    title.length - 1,
    (n) => jsonBytes({ ...item, title: cutTitle(n) }) <= maxBytes / 2,
  );
  return longestText(cutTitle(Math.max(titleChars, 0)));
}

/**
 * The items, read from the end the caller pages toward, whose result fits
 * THREAD_READ_RESULT_MAX_BYTES; `start` is the first kept index. Never empty for a non-empty page.
 */
function timelineItemsWithinBudget(
  envelope: Omit<OrchestratorMcpThreadReadResult, "items">,
  inputs: ReadonlyArray<Parameters<typeof timelineItem>[0]>,
  newestFirst: boolean,
): { readonly items: Array<OrchestratorMcpThreadTimelineItem>; readonly start: number } {
  // An oversized envelope (say, a huge thread title) must not starve items to one char per read.
  const budget = Math.max(
    THREAD_READ_RESULT_MAX_BYTES - jsonBytes({ ...envelope, items: [] }),
    THREAD_READ_RESULT_MAX_BYTES / 2,
  );
  const items: Array<OrchestratorMcpThreadTimelineItem> = [];
  let bytes = 0;
  for (const input of newestFirst ? inputs.toReversed() : inputs) {
    const item = timelineItem(input);
    bytes += jsonBytes(item) + (items.length === 0 ? 0 : 1);
    if (bytes <= budget) {
      items.push(item);
      continue;
    }
    if (items.length === 0) items.push(timelineItemWithin(input, budget));
    break;
  }
  return newestFirst
    ? { items: items.toReversed(), start: inputs.length - items.length }
    : { items, start: 0 };
}

const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const providerAdapters = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const projects = yield* ProjectService.ProjectService;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const gitDriver = yield* GitVcsDriver.GitVcsDriver;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const remoteDelegation = yield* RemoteDelegation.RemoteDelegation;

  const requireProject = (projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      Effect.mapError((error) =>
        failure("orchestration_error", `Unable to read project ${projectId}: ${error.message}`),
      ),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(failure("invalid_request", `Project ${projectId} was not found.`)),
          onSome: Effect.succeed,
        }),
      ),
    );

  const projectDefaultModelSelection = Effect.fn(
    "OrchestratorMcpService.projectDefaultModelSelection",
  )(function* (project: Effect.Success<ReturnType<typeof requireProject>>) {
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(() => failure("orchestration_error", "Unable to read server settings.")),
    );
    const selection = resolveProjectSettings(settings, project.id, project).settings
      .defaultModelSelection;
    if (selection === null)
      return yield* failure(
        "invalid_request",
        `Project ${project.id} has no default model, so this caller cannot pick one for it.`,
      );
    return selection;
  });
  const secretRequests = yield* SecretRequests.SecretRequests;

  const requireCapability = (scope: McpInvocationScope) =>
    scope.capabilities.has("orchestration")
      ? Effect.void
      : Effect.fail(
          failure(
            "capability_denied",
            "This MCP credential does not grant orchestration capabilities.",
          ),
        );

  const loadThreadRecords = <K extends ProjectionRecordField>(
    threadId: ThreadId,
    fields: ReadonlyArray<K>,
    filter?: ProjectionRecordFilter,
  ) =>
    threadManagement
      .getThreadRecords(threadId, fields, filter)
      .pipe(
        Effect.mapError((error) =>
          failure(
            "orchestration_error",
            `Unable to read thread ${threadId}: ${errorMessage(error)}`,
          ),
        ),
      );

  // Runs on every MCP call, and long threads hold thousands of records; callers need only active runs.
  const loadCallerRecords = <K extends "runs">(threadId: ThreadId, fields: ReadonlyArray<K>) =>
    loadThreadRecords(threadId, fields, {
      runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
    });

  // A dispatcher thread holds thousands of tasks, each with its full prompt; read only the ones named.
  const loadTasks = (threadId: ThreadId, taskIds: ReadonlyArray<NodeId>) =>
    threadManagement.getThreadRecords(threadId, ["subagents"], { subagentIds: taskIds }).pipe(
      Effect.map(({ subagents }) => subagents),
      Effect.mapError((error) =>
        failure("orchestration_error", `Unable to read thread ${threadId}: ${errorMessage(error)}`),
      ),
    );

  const loadCaller = Effect.fn("OrchestratorMcpService.loadCaller")(function* <K extends "runs">(
    scope: McpInvocationScope,
    fields: ReadonlyArray<K>,
  ) {
    yield* requireCapability(scope);
    if (scope.thread === undefined) {
      return {
        parent: undefined,
        limits: clientModeCeiling(scope.client),
      } as const;
    }
    const parent = yield* loadCallerRecords(scope.thread.threadId, fields);
    return {
      parent,
      limits: {
        runtimeMode: parent.thread.runtimeMode,
        interactionMode: parent.thread.interactionMode,
      },
    } as const;
  });

  const loadThreadCaller = Effect.fn("OrchestratorMcpService.loadThreadCaller")(function* (
    scope: McpInvocationScope,
    operation: string,
  ) {
    yield* requireCapability(scope);
    const threadScope = yield* requireThreadScope(scope, operation);
    const parent = yield* loadCallerRecords(threadScope.thread.threadId, ["runs"]);
    return { scope: threadScope, parent } as const;
  });

  const resolveProjectTarget = (
    parent: Pick<OrchestrationV2ThreadProjection, "thread"> | undefined,
    projectId: ProjectId | undefined,
    missingMessage = "Pass projectId: this MCP client is not running inside a T3 thread.",
  ) =>
    projectId !== undefined
      ? Effect.succeed(projectId)
      : parent !== undefined
        ? Effect.succeed(parent.thread.projectId)
        : Effect.fail(failure("target_required", missingMessage));

  const loadTargetThread = Effect.fn("OrchestratorMcpService.loadTargetThread")(function* (
    scope: McpInvocationScope,
    threadId: ThreadId,
  ) {
    const shell = yield* threadManagement
      .getThreadShell(threadId)
      .pipe(Effect.mapError(threadManagementFailure));
    if (shell === null || shell.deletedAt !== null) {
      return yield* threadNotFound(
        threadManagement,
        scope,
        threadId,
        `Thread ${threadId} was not found.`,
      );
    }
    // Keeps legacy import and project validation; callers read only the thread row.
    return yield* threadManagement
      .getProjectThreadRecords({ projectId: shell.projectId, threadId }, [])
      .pipe(Effect.mapError(threadManagementFailure));
  });

  const loadScopedThread = Effect.fn("OrchestratorMcpService.loadScopedThread")(function* <
    K extends "runs",
  >(scope: McpInvocationScope, threadId: ThreadId, callerFields: ReadonlyArray<K>) {
    const caller = yield* loadCaller(scope, callerFields);
    // Only the thread row: the caller's own record holds just its active runs.
    const target: Pick<OrchestrationV2ThreadProjection, "thread"> =
      caller.parent !== undefined && threadId === caller.parent.thread.id
        ? caller.parent
        : yield* loadTargetThread(scope, threadId);
    if (
      scope.coreProjectMain &&
      (!caller.parent ||
        target.thread.projectId !== caller.parent.thread.projectId ||
        !isProjectWorker(caller.parent.thread.id, target.thread))
    ) {
      return yield* failure("capability_denied", "项目负责人只能调度当前项目的子对话。");
    }
    if (
      (scope.coreTaskRole === "manager" &&
        (!caller.parent || !isOwnedExecutionThread(caller.parent.thread, target.thread))) ||
      (scope.coreTaskRole === "worker" && target.thread.id !== caller.parent?.thread.id)
    ) {
      return yield* failure("capability_denied", "任务经理只可调度自己的执行智能体。");
    }
    if (
      (scope.coreProjectMain || scope.coreTaskRole === "manager") &&
      target.thread.archivedAt !== null
    ) {
      return yield* failure(
        "capability_denied",
        "该子对话已归档。请先查找其他能够接手这项交付的子对话。",
      );
    }
    return {
      ...caller,
      limits: scope.coreProjectMain
        ? { ...caller.limits, interactionMode: "default" as const }
        : caller.limits,
      target,
    } as const;
  });

  /** Cross-thread writes require a live caller run; stale session credentials cannot authorize them. */
  const assertLiveCallerForOtherThread = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs"> | undefined,
    target: Pick<OrchestrationV2ThreadProjection, "thread">,
  ) =>
    parent === undefined || target.thread.id === parent.thread.id
      ? Effect.void
      : assertLiveCaller(scope, parent);

  const assertLiveCallerForOtherProject = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs"> | undefined,
    projectId: ProjectId,
  ) =>
    parent === undefined || projectId === parent.thread.projectId
      ? Effect.void
      : assertLiveCaller(scope, parent);

  const assertLiveCaller = (
    scope: McpInvocationScope,
    parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
  ) => {
    const notActive = failure(
      "parent_not_active",
      "The calling provider no longer owns an active thread run.",
    );
    const activeRun = ThreadManagementService.latestActiveRun(parent);
    if (parent.thread.archivedAt === null && activeRun === undefined) {
      // Decide from this one fresh snapshot: a run may have started since `parent` was read.
      return threadManagement.getThreadShell(parent.thread.id).pipe(
        Effect.mapError(threadManagementFailure),
        Effect.flatMap((shell) =>
          isLiveCallerShell(shell, scope.thread?.providerInstanceId)
            ? Effect.void
            : Effect.fail(notActive),
        ),
      );
    }
    return parent.thread.archivedAt !== null ||
      activeRun === undefined ||
      activeRun.providerInstanceId !== scope.thread?.providerInstanceId
      ? Effect.fail(notActive)
      : Effect.void;
  };

  const loadReadableThread = Effect.fn("OrchestratorMcpService.loadReadableThread")(function* (
    scope: McpInvocationScope,
    threadId: ThreadId,
  ) {
    const { parent } = yield* loadCaller(scope, []);
    const shell = yield* threadManagement
      .getThreadShell(threadId)
      .pipe(Effect.mapError(threadManagementFailure));
    if (shell === null || shell.deletedAt !== null) {
      return yield* threadNotFound(
        threadManagement,
        scope,
        threadId,
        `Thread ${threadId} is no longer available.`,
      );
    }
    const input = { projectId: shell.projectId, threadId };
    // Transfers are needed only to acknowledge a caller's child-task result.
    const records =
      parent === undefined
        ? threadManagement
            .getProjectThreadRecords(input, ["runs", "providerTurns", "runtimeRequests"])
            .pipe(Effect.map((target) => ({ ...target, contextTransfers: [] })))
        : threadManagement.getProjectThreadRecords(input, [
            "runs",
            "providerTurns",
            "runtimeRequests",
            "contextTransfers",
          ]);
    const target = yield* records.pipe(Effect.mapError(threadManagementFailure));
    if (
      scope.coreTaskRole === "manager" &&
      (!parent ||
        (target.thread.id !== parent.thread.id &&
          !isOwnedExecutionThread(parent.thread, target.thread)))
    )
      return yield* failure("capability_denied", "任务经理只可查看自己和直属执行智能体的对话。");
    return { parent, target, shell } as const;
  });

  const loadProviders = providerRegistry.getProviders;

  const loadOrchestrationCapableInstanceIds = () =>
    providerAdapters.list().pipe(Effect.map((instanceIds) => new Set(instanceIds)));

  /** Background agents miss foreground-only health probes; re-probe once before refusing. */
  const assertTargetEnabledForProject = (
    parent: Pick<OrchestrationV2ThreadProjection, "thread">,
    commandId: CommandId,
    target: ResolvedTarget,
  ) =>
    threadManagement
      .assertProviderInstanceEnabled({
        projectId: parent.thread.projectId,
        commandId,
        instanceId: target.modelSelection.instanceId,
        model: target.modelSelection.model,
      })
      .pipe(Effect.mapError(threadManagementFailure));

  const resolveTargetRechecking = (input: Parameters<typeof resolveTarget>[0]) => {
    const instanceId =
      input.target?.providerInstanceId ??
      (input.target?.driverKind === undefined
        ? input.parent.thread.modelSelection.instanceId
        : undefined);
    const resolved = resolveTarget(input);
    if (instanceId === undefined) return resolved;
    return resolved.pipe(
      Effect.catchIf(
        (error) => error.code === "provider_unavailable" || error.code === "model_unavailable",
        () =>
          providerRegistry
            .refreshInstance(instanceId)
            .pipe(Effect.flatMap((providers) => resolveTarget({ ...input, providers }))),
      ),
    );
  };

  const resolveTarget = Effect.fn("OrchestratorMcpService.resolveTarget")(function* (input: {
    readonly parent: Pick<OrchestrationV2ThreadProjection, "thread">;
    readonly target: OrchestratorMcpTarget | undefined;
    readonly providers: ReadonlyArray<ServerProvider>;
    /** Receipt replays bypass current settings because they start no work. Dispatch must reuse the checked command ID. */
    readonly skipProjectEnablementFilter?: boolean;
    readonly projectWorkerSettings?: Settings;
  }): Effect.fn.Return<ResolvedTarget, OrchestratorMcpFailure> {
    const requestedInstanceId = input.target?.providerInstanceId;
    const requestedDriver = input.target?.driverKind;
    const orchestrationCapableInstanceIds = yield* loadOrchestrationCapableInstanceIds();
    const inheritedSelection = input.parent.thread.modelSelection;
    const requestedModel = input.target?.model;
    const settings = input.projectWorkerSettings;
    const projectId = input.parent.thread.projectId;
    const selectionFor = (provider: ServerProvider) => {
      const { instanceId } = provider;
      const eligible = settings
        ? projectWorkerModels(settings, projectId, provider)
        : provider.models;
      const candidateProvider = settings ? { ...provider, models: eligible } : provider;
      const inherit =
        instanceId === inheritedSelection.instanceId &&
        (!settings ||
          !provider.models.length ||
          advertisedModel(candidateProvider, inheritedSelection.model));
      const model = requestedModel ?? (inherit ? inheritedSelection.model : eligible[0]?.slug);
      const advertised = model === undefined ? undefined : advertisedModel(provider, model);
      const allowed =
        !settings ||
        (resolveProjectProviderInstanceEnabled(settings, projectId, instanceId) &&
          (advertised
            ? eligible.includes(advertised)
            : model !== undefined &&
              !projectExcludedModels(settings, projectId, instanceId).includes(model) &&
              !settings.providerModelPreferences?.[instanceId]?.hiddenModels.includes(model)));
      return { model, eligible, candidateProvider, advertised, allowed };
    };
    let instanceId = requestedInstanceId;

    if (instanceId === undefined && requestedDriver !== undefined) {
      const candidates = input.providers.filter(
        (provider) =>
          provider.driver === requestedDriver &&
          orchestrationCapableInstanceIds.has(provider.instanceId),
      );
      if (candidates.length === 0) {
        return yield* failure(
          "provider_unavailable",
          `No V2 provider adapter is registered for driver ${requestedDriver}.`,
        );
      }
      const healthyCandidates = candidates.filter(
        (candidate) => providerConstraints(candidate, true).length === 0,
      );
      const inheritedCandidate = healthyCandidates.find(
        (candidate) => candidate.instanceId === input.parent.thread.modelSelection.instanceId,
      );
      const orderedCandidates = [
        ...(inheritedCandidate === undefined ? [] : [inheritedCandidate]),
        ...healthyCandidates.filter((candidate) => candidate !== inheritedCandidate),
      ];
      for (const candidate of orderedCandidates) {
        const enabledForProject =
          input.skipProjectEnablementFilter === true ||
          (yield* threadManagement.isProviderInstanceEnabledForProject({
            projectId: input.parent.thread.projectId,
            instanceId: candidate.instanceId,
          }));
        if (!enabledForProject) continue;
        // Keep the first enabled instance for its specific error if no peer can run the model.
        instanceId ??= candidate.instanceId;
        if (settings) {
          const selection = selectionFor(candidate);
          if (
            !selection.allowed ||
            selection.model === undefined ||
            (candidate.models.length && !selection.advertised)
          )
            continue;
        }
        instanceId = candidate.instanceId;
        break;
      }
      if (instanceId === undefined) {
        return yield* failure(
          "provider_unavailable",
          healthyCandidates.length === 0
            ? `No available V2 provider instance for driver ${requestedDriver}.`
            : `No instance of driver ${requestedDriver} is enabled for this project.`,
        );
      }
    }
    instanceId ??= input.parent.thread.modelSelection.instanceId;

    const provider = input.providers.find((candidate) => candidate.instanceId === instanceId);
    if (provider === undefined) {
      return yield* failure(
        "provider_unavailable",
        `Provider instance ${instanceId} is not registered.`,
      );
    }
    if (requestedDriver !== undefined && provider.driver !== requestedDriver) {
      return yield* failure(
        "invalid_request",
        `Provider instance ${instanceId} uses driver ${provider.driver}, not ${requestedDriver}.`,
      );
    }
    const constraints = providerConstraints(
      provider,
      orchestrationCapableInstanceIds.has(provider.instanceId),
    );
    if (constraints.length > 0) {
      return yield* failure(
        "provider_unavailable",
        `Provider ${instanceId} cannot run a child task: ${constraints.join(" ")}`,
      );
    }

    const { model, eligible, candidateProvider, advertised, allowed } = selectionFor(provider);
    if (model === undefined) {
      return yield* failure(
        "model_unavailable",
        `Provider ${instanceId} has no model available for inheritance.`,
      );
    }
    if (!allowed) {
      return yield* failure("model_unavailable", "此项目未启用该模型，请从当前可用模型中选择。");
    }
    if (requestedModel !== undefined) {
      if (settings && provider.models.length && !eligible.length)
        return yield* failure("model_unavailable", "该接入在此项目中没有可用模型。");
      yield* requireAdvertisedModel(candidateProvider, requestedModel);
    }
    const descriptors = advertised?.capabilities?.optionDescriptors;
    const requestedOptions = withLegacyUltracodeEffort(descriptors, input.target?.options);
    if (requestedOptions !== undefined) {
      const invalid = invalidOptionSelections(requestedOptions, descriptors);
      if (invalid.length > 0) {
        return yield* failure(
          "invalid_request",
          `Model ${model} on provider ${instanceId} rejected options: ${invalid.join(" ")}`,
        );
      }
    }

    const inheritsOptions =
      instanceId === inheritedSelection.instanceId &&
      (advertised?.slug ?? model) ===
        (advertisedModel(provider, inheritedSelection.model)?.slug ?? inheritedSelection.model);
    let options = inheritsOptions
      ? knownOptions(
          withLegacyUltracodeEffort(descriptors, inheritedSelection.options),
          descriptors,
        )
      : undefined;
    const workerEffort =
      input.projectWorkerSettings && advertised
        ? projectWorkerReasoning(
            input.projectWorkerSettings,
            input.parent.thread.projectId,
            instanceId,
            advertised,
            requestedOptions,
          )
        : undefined;
    if (requestedOptions !== undefined || workerEffort) {
      const selections = new Map(
        (requestedOptions?.length === 0 ? [] : (options ?? [])).map((selection) => [
          selection.id,
          selection,
        ]),
      );
      for (const selection of requestedOptions ?? []) {
        selections.set(selection.id, selection);
      }
      if (workerEffort) selections.set(workerEffort.id, workerEffort);
      options = [...selections.values()];
    }
    return {
      modelSelection: {
        instanceId,
        model: settings && advertised ? advertised.slug : model,
        ...(options === undefined ? {} : { options }),
      },
      supportedRuntimeModes: provider.supportedRuntimeModes,
    };
  });

  const requestKey = (clientRequestId: string | undefined): Effect.Effect<string> =>
    clientRequestId === undefined ? random.uuidV4() : Effect.succeed(clientRequestId);

  const readTask = Effect.fn("OrchestratorMcpService.readTask")(function* (
    scope: McpThreadInvocationScope,
    taskId: NodeId,
    waitTimedOut = false,
    acknowledgeTerminal = false,
    acknowledgementOperation = "task-status-acknowledge",
  ): Effect.fn.Return<OrchestratorMcpDelegateTaskResult, OrchestratorMcpFailure> {
    yield* requireCapability(scope);
    const task = (yield* loadTasks(scope.thread.threadId, [taskId])).find(
      (candidate) =>
        candidate.id === taskId &&
        candidate.origin === "app_owned" &&
        candidate.threadId === scope.thread.threadId,
    );
    if (task === undefined || (task.childThreadId === null && task.remoteChild === undefined)) {
      return yield* failure(
        "task_not_found",
        `Delegated task ${taskId} does not belong to thread ${scope.thread.threadId}.`,
      );
    }
    if (task.childThreadId === null) {
      return yield* readRemoteTask(scope, task, waitTimedOut, acknowledgeTerminal);
    }
    const childControls = yield* threadManagement
      .getThreadRecords(
        task.childThreadId,
        [
          "runs",
          "messages",
          "contextTransfers",
          "subagents",
          "providerThreads",
          "providerTurns",
          "runtimeRequests",
          "nodes",
        ],
        // Progress reads only active or undelivered tasks under the child.
        { messageRoles: ["user"], omitSettledLeafNodes: true, omitSettledSubagents: true },
      )
      .pipe(Effect.mapError(threadManagementFailure));
    const childRun = delegatedTaskRun(childControls, task);
    const progress = delegatedTaskProgress(childControls);
    const followupRuns =
      childRun?.delegatedTaskId === task.id ? delegatedTaskRuns(childControls, task.id) : undefined;
    const taskResultRun =
      followupRuns === undefined ? progress.resultRun : delegatedTaskResultRun(followupRuns);
    const taskWorkState =
      followupRuns === undefined
        ? progress.state
        : !isTerminalTaskStatus(taskStatusForRun(taskResultRun))
          ? "working"
          : delegatedTaskAwaitsWork(followupRuns, childControls)
            ? "waiting_for_children"
            : "result_available";
    const heldForRestart =
      task.result === null &&
      taskWorkState === "result_available" &&
      (yield* threadManagement
        .delegatedTaskResultPending(task.childThreadId, childRun?.delegatedTaskId)
        .pipe(Effect.mapError(threadManagementFailure)));
    const scopedRuns = isIndependentProjectTaskId(task.projectTaskThreadId ?? null)
      ? followupRuns
      : undefined;
    const taskHistory = scopedRuns
      ? { messages: childControls.messages, runs: scopedRuns }
      : childControls;
    const terminalRun = latestTerminalResultRun(
      taskHistory,
      childRun,
      heldForRestart ? taskResultRun : undefined,
    );
    const resultRunIds = [
      ...new Set(
        [taskResultRun?.id, terminalRun?.id].filter((id): id is RunId => id !== undefined),
      ),
    ];
    const resultRecords = yield* threadManagement
      .getThreadRecords(task.childThreadId, ["messages", "turnItems"], {
        messageRoles: ["assistant"],
        messageRunIds: resultRunIds,
        turnItemRunIds: resultRunIds,
        turnItemTypes: ["assistant_message", "error", "system_notice"],
      })
      .pipe(Effect.mapError(threadManagementFailure));
    const childProjection = {
      ...childControls,
      messages: [...childControls.messages, ...resultRecords.messages],
      turnItems: resultRecords.turnItems,
    };
    const workState =
      task.result !== null ? "result_available" : heldForRestart ? "working" : taskWorkState;
    const runStatus = taskStatusForRun(taskResultRun ?? childRun);
    const status =
      task.result !== null
        ? taskStatusForRun(
            task.status === "completed" ||
              task.status === "failed" ||
              task.status === "cancelled" ||
              task.status === "interrupted"
              ? { status: task.status }
              : childRun,
          )
        : workState === "result_available"
          ? // A cancelled task's finished turn settles it as interrupted.
            task.cancelledRunId !== undefined && runStatus === "completed"
            ? "interrupted"
            : runStatus
          : runStatus === "queued" || runStatus === "starting"
            ? runStatus
            : "running";
    const derivedResult =
      task.result !== null
        ? task.result
        : taskResultRun !== undefined && isTerminalTaskStatus(status)
          ? subagentResultForRun(childProjection, taskResultRun).text
          : null;
    const resultTransfers = childControls.contextTransfers.filter(
      (transfer) =>
        transfer.type === "subagent_result" &&
        transfer.sourceThreadId === task.childThreadId &&
        transfer.targetThreadId === scope.thread.threadId,
    );
    const resultTransferForRun = (run: OrchestrationV2Run | undefined) =>
      !canExposeTaskRunResult(run)
        ? null
        : (resultTransfers.find((transfer) => transfer.sourcePoint.runId === run.id) ??
          (run.id === childRun?.id
            ? resultTransfers.find((transfer) => transfer.sourcePoint.runId === undefined)
            : undefined) ??
          null);
    const resultTransfer = taskResultTransfer(scope.thread.threadId, childProjection, task) ?? null;
    const terminalStatus = terminalRun === undefined ? null : taskStatusForRun(terminalRun);
    const latestTerminalSummary = canExposeTaskRunResult(terminalRun)
      ? terminalRun.id === childRun?.id
        ? derivedResult
        : subagentResultForRun(childProjection, terminalRun).text
      : null;
    const resultContextTransferId = resultTransfer?.id ?? null;
    const latestTerminalResultContextTransferId = resultTransferForRun(terminalRun)?.id ?? null;
    const executionRun =
      task.result === null
        ? (taskResultRun ?? childRun)
        : (childControls.runs.find((run) => run.id === resultTransfer?.sourcePoint.runId) ??
          childRun);
    const modelSelection = executionRun?.modelSelection ??
      childControls.thread.modelSelection ?? {
        instanceId: task.providerInstanceId,
        model: task.model,
      };
    const result = {
      taskId: task.id,
      childThreadId: task.childThreadId,
      ...(task.projectTaskThreadId ? { projectTaskThreadId: task.projectTaskThreadId } : {}),
      ...(task.projectTaskTitle ? { projectTaskTitle: task.projectTaskTitle } : {}),
      link: formatThreadLink(
        { environmentId: scope.environmentId, threadId: task.childThreadId },
        childControls.thread.title,
      ),
      childRunId: childRun?.id ?? null,
      childNodeId: task.id,
      status,
      workState,
      hasPendingChildRuns: hasPendingChildRuns(taskHistory, childRun),
      providerInstanceId: modelSelection.instanceId,
      model: modelSelection.model,
      executedModel: runExecutedModel(childControls, executionRun),
      options: modelSelection.options ?? [],
      summary: derivedResult,
      resultContextTransferId,
      latestTerminalRunId: terminalRun?.id ?? null,
      latestTerminalStatus:
        terminalStatus !== null && isTerminalTaskStatus(terminalStatus) ? terminalStatus : null,
      latestTerminalSummary: latestTerminalSummary === derivedResult ? null : latestTerminalSummary,
      latestTerminalResultContextTransferId:
        latestTerminalResultContextTransferId === resultContextTransferId
          ? null
          : latestTerminalResultContextTransferId,
      hasPendingQuestion:
        !isTerminalTaskStatus(status) &&
        childControls.runtimeRequests.some((request) => {
          if (
            request.kind !== "user_input" ||
            request.status !== "pending" ||
            request.responseCapability.type !== "live"
          )
            return false;
          if (scopedRuns === undefined) return true;
          const runId = childControls.nodes.find((node) => node.id === request.nodeId)?.runId;
          return scopedRuns.some((run) => run.id === runId);
        }),
      pendingApproval:
        isTerminalTaskStatus(status) || task.completionDelivery?.state === "disposed"
          ? null
          : pendingTaskApproval(childControls, task.id, childRun),
      waitTimedOut,
    } satisfies OrchestratorMcpDelegateTaskResult;
    const response: OrchestratorMcpDelegateTaskResult =
      endsTaskWait(result) || task.completionDelivery?.state === "disposed"
        ? result
        : { ...result, next: ORCHESTRATOR_MCP_RUNNING_TASK_NEXT };
    if (
      acknowledgeTerminal &&
      isTerminalTaskStatus(status) &&
      task.completionDelivery?.state !== "acknowledged" &&
      task.completionDelivery?.state !== "disposed"
    ) {
      const parentProjection = yield* loadCallerRecords(scope.thread.threadId, ["runs"]);
      const observingRun = ThreadManagementService.latestActiveRun({
        runs: parentProjection.runs.filter(
          (run) => run.providerInstanceId === scope.thread.providerInstanceId,
        ),
      });
      const acknowledgementRequestKey = yield* requestKey(undefined);
      yield* threadManagement
        .dispatch({
          type: "delegated_task.completion-delivery.acknowledge",
          commandId: stableCommandId({
            scope,
            requestKey: acknowledgementRequestKey,
            operation: acknowledgementOperation,
          }),
          parentThreadId: scope.thread.threadId,
          taskId,
          observedByRunId: observingRun?.id ?? null,
        })
        .pipe(
          Effect.mapError((error) =>
            failure(
              "orchestration_error",
              `Unable to acknowledge delegated task ${taskId}: ${errorMessage(error)}`,
            ),
          ),
        );
    }
    return response;
  });

  /**
   * Blocks for `mode=wait`. A wait that ends without a terminal result, including an
   * interrupted tools/call, upgrades the wake so a later result still reaches the parent.
   */
  const awaitTask = Effect.fn("OrchestratorMcpService.awaitTask")(function* (
    scope: McpThreadInvocationScope,
    taskId: NodeId,
    wakePolicyRequestKey: string,
    requestedTimeoutMs: number | undefined,
  ): Effect.fn.Return<OrchestratorMcpDelegateTaskResult, OrchestratorMcpFailure> {
    const timeoutMs = Math.min(
      MAX_WAIT_TIMEOUT_MS,
      Math.max(1, requestedTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS),
    );
    const upgradeWake = threadManagement
      .dispatch({
        type: "delegated_task.wake-policy",
        commandId: stableCommandId({
          scope,
          requestKey: wakePolicyRequestKey,
          operation: "delegate-task-wake-policy",
        }),
        parentThreadId: scope.thread.threadId,
        taskId,
        completionWake: "always",
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("orchestrator-mcp.delegate-task.wake-policy-failed", {
            taskId,
            outcome:
              error._tag === "OrchestratorCommandPreviouslyRejectedError"
                ? "previously_rejected"
                : "dispatch_failed",
            error,
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestrator-mcp.delegate-task.wake-policy-failed", {
            taskId,
            outcome: "defect",
            cause,
          }),
        ),
      );
    const delivered = (waited: Option.Option<OrchestratorMcpDelegateTaskResult>) =>
      Option.isSome(waited) && isTerminalTaskStatus(waited.value.status);
    // The finalizer runs uninterruptibly, so a cancel right after the wait returns still upgrades.
    const waited = yield* waitForTask(scope, taskId, timeoutMs).pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit) && delivered(exit.value) ? Effect.void : upgradeWake,
      ),
    );
    if (Option.isSome(waited) && delivered(waited)) return waited.value;
    return yield* readTask(scope, taskId, Option.isNone(waited), true);
  });

  /**
   * A task that runs in a linked environment, answered from its row here:
   * the follower records its result once its thread there ends.
   */
  const readRemoteTask = Effect.fn("OrchestratorMcpService.readRemoteTask")(function* (
    scope: McpThreadInvocationScope,
    task: OrchestrationV2Subagent,
    waitTimedOut: boolean,
    acknowledgeTerminal: boolean,
  ): Effect.fn.Return<OrchestratorMcpDelegateTaskResult, OrchestratorMcpFailure> {
    const status: OrchestratorMcpDelegateTaskResult["status"] =
      task.result === null
        ? (yield* remoteDelegation.runStatus(scope, task)) === "starting"
          ? "starting"
          : "running"
        : task.status === "completed" ||
            task.status === "failed" ||
            task.status === "cancelled" ||
            task.status === "interrupted"
          ? task.status
          : "completed";
    const terminal = isTerminalTaskStatus(status);
    if (
      acknowledgeTerminal &&
      terminal &&
      task.completionDelivery?.state !== "acknowledged" &&
      task.completionDelivery?.state !== "disposed"
    ) {
      const parentProjection = yield* loadCallerRecords(scope.thread.threadId, ["runs"]);
      const observingRun = ThreadManagementService.latestActiveRun({
        runs: parentProjection.runs.filter(
          (run) => run.providerInstanceId === scope.thread.providerInstanceId,
        ),
      });
      yield* threadManagement
        .dispatch({
          type: "delegated_task.completion-delivery.acknowledge",
          commandId: stableCommandId({
            scope,
            requestKey: yield* requestKey(undefined),
            operation: "task-status-acknowledge",
          }),
          parentThreadId: scope.thread.threadId,
          taskId: task.id,
          observedByRunId: observingRun?.id ?? null,
        })
        .pipe(
          Effect.mapError((error) =>
            failure(
              "orchestration_error",
              `Unable to acknowledge delegated task ${task.id}: ${errorMessage(error)}`,
            ),
          ),
        );
    }
    return {
      taskId: task.id,
      childThreadId: null,
      ...(task.remoteChild === undefined
        ? {}
        : {
            remoteChild: task.remoteChild,
            link: formatThreadLink(task.remoteChild, task.remoteChild.title),
          }),
      childRunId: null,
      childNodeId: task.id,
      status,
      workState: terminal ? "result_available" : "working",
      hasPendingChildRuns: false,
      providerInstanceId: task.providerInstanceId,
      model: task.model,
      executedModel: task.executedModel ?? null,
      summary: task.result,
      resultContextTransferId: null,
      latestTerminalRunId: null,
      latestTerminalStatus: terminal
        ? (status as OrchestratorMcpDelegateTaskResult["latestTerminalStatus"])
        : null,
      latestTerminalSummary: terminal ? task.result : null,
      latestTerminalResultContextTransferId: null,
      // Its questions and approvals are answered in the environment it runs in.
      hasPendingQuestion: false,
      pendingApproval: null,
      waitTimedOut,
    } satisfies OrchestratorMcpDelegateTaskResult;
  });

  // Keep the model inside its tool call while the committed handoff stops the owning provider turn.
  // The bounded acknowledgement also lets adapters that cannot interrupt end naturally.
  const waitForManagerYield = (parent: { projectId: ProjectId; id: ThreadId }, runId: RunId) =>
    threadManagement
      .waitForThread({
        projectId: parent.projectId,
        threadId: parent.id,
        runId,
        timeoutMs: 3000,
      })
      .pipe(Effect.ignoreCause);

  const waitForTask = Effect.fn("OrchestratorMcpService.waitForTask")(
    function* (scope: McpThreadInvocationScope, taskId: NodeId, _timeoutMs: number) {
      const streamError = (error: unknown) =>
        failure(
          "orchestration_error",
          `Unable to watch delegated task ${taskId}: ${errorMessage(error)}`,
        );
      // One global cursor before both reads captures later events from either thread.
      const afterSequence = yield* threadManagement
        .getThreadEventSequence(scope.thread.threadId)
        .pipe(Effect.mapError(streamError));
      const initial = yield* readTask(scope, taskId, false, true);
      if (endsTaskWait(initial)) {
        return Option.some(initial);
      }
      // One stream per event type, so transcript events never fill a buffer.
      // A remote task has no child here; its completion lands on the parent.
      const childThreadId = initial.childThreadId;
      const wakeEvents =
        childThreadId === null
          ? TASK_WAKE_EVENTS.filter(({ thread }) => thread === "parent")
          : TASK_WAKE_EVENTS;
      return yield* Stream.mergeAll(
        wakeEvents.map(({ thread, eventType }) =>
          threadManagement
            .streamStoredEventsFrom({
              threadId:
                thread === "parent" || childThreadId === null
                  ? scope.thread.threadId
                  : childThreadId,
              afterSequence,
              eventType,
            })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  thread === "child" ||
                  event.type !== "subagent.updated" ||
                  event.payload.id === taskId,
              ),
            ),
        ),
        { concurrency: "unbounded" },
      ).pipe(
        Stream.mapError(streamError),
        Stream.mapEffect(() => readTask(scope, taskId, false, true)),
        Stream.filter(endsTaskWait),
        Stream.runHead,
      );
    },
    (effect, _scope, _taskId, timeoutMs) =>
      effect.pipe(Effect.timeoutOption(Duration.millis(timeoutMs)), Effect.map(Option.flatten)),
  );

  const refExists = (cwd: string, revision: string) =>
    gitDriver.resolveCommit({ cwd, revision }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

  const resolveScheduledTaskBaseRef = Effect.fn(
    "OrchestratorMcpService.resolveScheduledTaskBaseRef",
  )(function* (cwd: string) {
    const remoteName = yield* gitDriver
      .resolvePrimaryRemoteName(cwd)
      .pipe(Effect.orElseSucceed(() => null));
    const conventional = ["main", "master"];
    if (remoteName !== null) {
      const remoteDefault = yield* gitDriver
        .resolveDefaultBranchName(cwd, remoteName)
        .pipe(Effect.orElseSucceed(() => null));
      // Fetch does not update a recorded HEAD, so it can outlive the branch it names.
      for (const branch of remoteDefault === null
        ? conventional
        : [remoteDefault, ...conventional]) {
        // Launch resolves a bare name through a local branch's upstream, or else assumes `origin`.
        if (yield* refExists(cwd, `refs/remotes/${remoteName}/${branch}`)) {
          return `${remoteName}/${branch}`;
        }
      }
    }
    // Local-only repositories, or a remote with neither a usable HEAD nor a conventional branch.
    for (const branch of conventional) {
      if (yield* refExists(cwd, `refs/heads/${branch}`)) return branch;
    }
    return "main";
  });

  const scheduledTaskWorkspaceStrategy = Effect.fn(
    "OrchestratorMcpService.scheduledTaskWorkspaceStrategy",
  )(function* (boundToThread: boolean, projectId: ProjectId) {
    if (boundToThread) return { type: "root" as const };
    const { workspaceRoot } = yield* requireProject(projectId);
    return {
      type: "worktree" as const,
      baseRef: yield* resolveScheduledTaskBaseRef(workspaceRoot),
      startFromOrigin: true,
    };
  });

  const scheduledTaskRunModes = Effect.fn("OrchestratorMcpService.scheduledTaskRunModes")(
    function* (task: ScheduledTask) {
      const modes = [{ runtimeMode: task.runtimeMode, interactionMode: task.interactionMode }];
      if (task.threadId === null) return modes;
      const bound = yield* threadManagement
        .getThreadShell(task.threadId)
        .pipe(Effect.mapError(threadManagementFailure));
      return bound === null || bound.deletedAt !== null ? modes : [...modes, bound];
    },
  );

  const withinLimits = (
    limits: {
      readonly runtimeMode: RuntimeMode;
      readonly interactionMode: ProviderInteractionMode;
    },
    modes: { readonly runtimeMode: RuntimeMode; readonly interactionMode: ProviderInteractionMode },
  ) =>
    runtimeModeRank(modes.runtimeMode) <= runtimeModeRank(limits.runtimeMode) &&
    interactionModeRank(modes.interactionMode) <= interactionModeRank(limits.interactionMode);

  /**
   * Creation returns a webhook URL only to callers allowed to start its runs: never a read-only
   * client, and a thread caller only with a live turn at modes covering every mode the task runs at.
   */
  const summarizeScheduledTask = Effect.fn("OrchestratorMcpService.summarizeScheduledTask")(
    function* (
      scope: McpInvocationScope,
      caller: {
        readonly parent: Pick<OrchestrationV2ThreadProjection, "thread" | "runs"> | undefined;
        readonly limits: {
          readonly runtimeMode: RuntimeMode;
          readonly interactionMode: ProviderInteractionMode;
        };
      },
      task: ScheduledTask,
    ) {
      const live =
        caller.parent === undefined
          ? scope.client?.access !== "read-only"
          : Exit.isSuccess(yield* Effect.exit(assertLiveCaller(scope, caller.parent)));
      const modes = yield* scheduledTaskRunModes(task).pipe(Effect.option);
      return scheduledTaskSummary(
        task,
        live &&
          Option.isSome(modes) &&
          modes.value.every((mode) => withinLimits(caller.limits, mode)),
      );
    },
  );

  /**
   * A scheduled task the caller may change: one whose runs execute at modes no
   * broader than the caller's own, so editing its prompt cannot run work above
   * the caller's limits.
   */
  const loadScheduledTask = Effect.fn("OrchestratorMcpService.loadScheduledTask")(function* (
    scheduledTaskId: ScheduledTask["id"],
    limits: {
      readonly runtimeMode: RuntimeMode;
      readonly interactionMode: ProviderInteractionMode;
    },
  ): Effect.fn.Return<ScheduledTask, OrchestratorMcpFailure> {
    const { tasks } = yield* scheduledTasks
      .list()
      .pipe(
        Effect.mapError((error) =>
          failure("orchestration_error", `Could not load scheduled task: ${error.message}`),
        ),
      );
    const task = tasks.find((candidate) => candidate.id === scheduledTaskId);
    if (task === undefined) {
      return yield* failure("task_not_found", `Scheduled task ${scheduledTaskId} was not found.`);
    }
    for (const modes of yield* scheduledTaskRunModes(task)) {
      yield* resolveRuntimeMode(limits.runtimeMode, modes.runtimeMode);
      yield* resolveInteractionMode(limits.interactionMode, modes.interactionMode);
    }
    return task;
  });

  return OrchestratorMcpService.of({
    scheduleTask: Effect.fn("OrchestratorMcpService.scheduleTask")(function* (scope, input) {
      const { parent, limits } = yield* loadCaller(scope, ["runs"]);
      const projectId = yield* resolveProjectTarget(parent, input.projectId);
      yield* assertLiveCallerForOtherProject(scope, parent, projectId);
      const project = yield* requireProject(projectId);
      const bindToCurrentThread =
        input.bindToCurrentThread ??
        (parent !== undefined && parent.thread.projectId === projectId);
      if (bindToCurrentThread && (parent === undefined || parent.thread.projectId !== projectId)) {
        return yield* failure(
          "invalid_request",
          parent === undefined
            ? "bindToCurrentThread needs an agent running inside a T3 thread."
            : "bindToCurrentThread binds to this thread, which belongs to a different project.",
        );
      }
      const modelSelection =
        parent?.thread.modelSelection ?? (yield* projectDefaultModelSelection(project));
      // Never end on a lone high surrogate, which renders as a broken character.
      const derivedTitle = (input.prompt.split("\n")[0]?.trim() ?? "")
        .slice(0, 80)
        .replace(/[\uD800-\uDBFF]$/, "");
      const title = input.title ?? (derivedTitle.length > 0 ? derivedTitle : "Scheduled task");
      const upsertInput: ScheduledTaskUpsertInput = {
        title,
        prompt: input.prompt,
        enabled: input.enabled ?? true,
        schedule: input.schedule,
        projectId,
        threadId: bindToCurrentThread && parent !== undefined ? parent.thread.id : null,
        threadMode: input.freshSession
          ? "fresh_session"
          : bindToCurrentThread
            ? "continue"
            : "new_thread",
        workspaceStrategy: yield* scheduledTaskWorkspaceStrategy(bindToCurrentThread, projectId),
        modelSelection,
        runtimeMode: limits.runtimeMode,
        interactionMode: limits.interactionMode,
        createdBy: "agent",
        creationSource: "mcp",
        // Scope the idempotency key by provider session so two callers
        // reusing the same clientRequestId cannot collide on one task row.
        ...(input.clientRequestId === undefined
          ? {}
          : {
              commandId: stableCommandId({
                scope,
                requestKey: input.clientRequestId,
                operation: "schedule-task",
              }),
            }),
      };
      const { task } = yield* scheduledTasks
        .upsert(upsertInput)
        .pipe(
          Effect.mapError((error) =>
            failure("orchestration_error", `Could not schedule task: ${error.message}`),
          ),
        );
      return yield* summarizeScheduledTask(scope, { parent, limits }, task);
    }),
    listScheduledTasks: Effect.fn("OrchestratorMcpService.listScheduledTasks")(
      function* (scope, input) {
        const { parent } = yield* loadCaller(scope, []);
        const projectId = input.projectId ?? parent?.thread.projectId;
        const { tasks } = yield* scheduledTasks
          .list()
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Could not list scheduled tasks: ${error.message}`),
            ),
          );
        return {
          tasks: tasks
            .filter(
              (task) =>
                (projectId === undefined || task.projectId === projectId) &&
                (input.scheduledTaskId === undefined || task.id === input.scheduledTaskId),
            )
            .map((task) => scheduledTaskSummary(task, false)),
        };
      },
    ),
    updateScheduledTask: Effect.fn("OrchestratorMcpService.updateScheduledTask")(
      function* (scope, input) {
        const { parent, limits } = yield* loadCaller(scope, ["runs"]);
        const existing = yield* loadScheduledTask(input.scheduledTaskId, limits);
        yield* assertLiveCallerForOtherProject(scope, parent, existing.projectId);
        if (
          input.bindToCurrentThread === true &&
          (parent === undefined || parent.thread.projectId !== existing.projectId)
        ) {
          return yield* failure(
            "invalid_request",
            parent === undefined
              ? "bindToCurrentThread needs an agent running inside a T3 thread."
              : "bindToCurrentThread binds to this thread, which belongs to a different project.",
          );
        }
        // A save keeps a bound thread unless the task goes back to new threads, so this pair
        // would leave runs in the old thread.
        if (
          input.bindToCurrentThread === false &&
          input.freshSession === true &&
          existing.threadId !== null
        ) {
          return yield* failure(
            "invalid_request",
            "To move this task to a new thread with fresh sessions, first unbind it with bindToCurrentThread: false, then set freshSession: true in a second call.",
          );
        }
        const threadId =
          input.bindToCurrentThread === undefined
            ? existing.threadId
            : input.bindToCurrentThread && parent !== undefined
              ? parent.thread.id
              : null;
        // Reset the workspace only when the binding flips, so unbinding cannot leave runs in the shared checkout.
        const workspaceStrategy =
          (threadId === null) === (existing.threadId === null)
            ? existing.workspaceStrategy
            : yield* scheduledTaskWorkspaceStrategy(threadId !== null, existing.projectId);
        const upsertInput: ScheduledTaskUpsertInput = {
          id: existing.id,
          title: input.title ?? existing.title,
          prompt: input.prompt ?? existing.prompt,
          enabled: input.enabled ?? existing.enabled,
          schedule: input.schedule ?? existing.schedule,
          projectId: existing.projectId,
          threadId,
          threadMode:
            input.freshSession === undefined && input.bindToCurrentThread === undefined
              ? scheduledTaskThreadMode(existing)
              : (input.freshSession ??
                  (input.bindToCurrentThread !== false &&
                    scheduledTaskThreadMode(existing) === "fresh_session"))
                ? "fresh_session"
                : threadId === null &&
                    (input.bindToCurrentThread === false ||
                      scheduledTaskThreadMode(existing) === "new_thread")
                  ? "new_thread"
                  : "continue",
          workspaceStrategy,
          modelSelection: existing.modelSelection,
          runtimeMode: existing.runtimeMode,
          interactionMode: existing.interactionMode,
          createdBy: existing.createdBy,
          creationSource: existing.creationSource,
        };
        const { task } = yield* scheduledTasks
          .upsert(upsertInput)
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Could not update scheduled task: ${error.message}`),
            ),
          );
        return scheduledTaskSummary(task, false);
      },
    ),
    deleteScheduledTask: Effect.fn("OrchestratorMcpService.deleteScheduledTask")(
      function* (scope, input) {
        const { parent, limits } = yield* loadCaller(scope, ["runs"]);
        const existing = yield* loadScheduledTask(input.scheduledTaskId, limits);
        yield* assertLiveCallerForOtherProject(scope, parent, existing.projectId);
        yield* scheduledTasks
          .delete({ id: existing.id })
          .pipe(
            Effect.mapError((error) =>
              failure("orchestration_error", `Could not delete scheduled task: ${error.message}`),
            ),
          );
        return { scheduledTaskId: existing.id, deleted: true };
      },
    ),
    requestSecret: Effect.fn("OrchestratorMcpService.requestSecret")(function* (scope, input) {
      const { scope: threadScope, parent } = yield* loadThreadCaller(scope, "request_secret");
      const threadId = threadScope.thread.threadId;
      const run = ThreadManagementService.latestActiveRun(parent);
      if (
        run === undefined ||
        run.rootNodeId === null ||
        run.providerInstanceId !== threadScope.thread.providerInstanceId
      ) {
        return yield* failure(
          "parent_not_active",
          "Asking for a secret requires an active run owned by this MCP provider session.",
        );
      }
      // A secret the user already pasted needs no card: it goes straight to a file.
      if (input.value !== undefined) {
        if (input.delivery === "secretRef") {
          return yield* failure(
            "invalid_request",
            'A pasted `value` is saved as a file. Leave out `delivery: "secretRef"`.',
          );
        }
        const file = yield* secretRequests
          .savePasted({
            threadId,
            requestNamespace: scope.requestNamespace,
            requestKey: yield* requestKey(input.clientRequestId),
            value: input.value,
          })
          .pipe(Effect.mapError((error) => failure("orchestration_error", error.message)));
        yield* Effect.annotateCurrentSpan({ "secret_request.status": "saved_pasted" });
        yield* Metrics.increment(Metrics.secretRequestsTotal, { status: "saved_pasted" });
        return { status: "saved" as const, file };
      }
      const runId = run.id;
      const nodeId = run.rootNodeId;
      const key = yield* requestKey(input.clientRequestId);
      const turnItemId = TurnItemId.make(
        `turn-item:secret-request:${stablePart(threadId)}:${stablePart(key)}`,
      );
      const record = (secretStatus: "pending" | "cancelled") =>
        threadManagement
          .dispatch({
            type: "secret_request.record",
            commandId: stableCommandId({
              scope,
              requestKey: key,
              operation: `secret-${secretStatus}`,
            }),
            threadId: threadId,
            runId,
            nodeId,
            turnItemId,
            label: input.label,
            reason: input.reason,
            ...(input.url === undefined ? {} : { url: input.url }),
            ...(input.placeholder === undefined ? {} : { placeholder: input.placeholder }),
            ...(input.delivery === "file" ? { delivery: "file" as const } : {}),
            secretStatus,
          })
          .pipe(
            Effect.mapError((error) =>
              failure(
                "orchestration_error",
                `Could not record the secret request: ${errorMessage(error)}`,
              ),
            ),
          );
      yield* record("pending");
      // Only this call can hand the agent its ref, so the card must not
      // outlive it: a timeout, a failed wait or an aborted call closes it as
      // cancelled.
      const closeCard = record("cancelled").pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not close a secret request card", { error: error.message }),
        ),
      );

      const answered = yield* Effect.gen(function* () {
        while (true) {
          const projection = yield* threadManagement
            .getThreadRecords(threadId, ["runs", "turnItems"], {
              turnItemTypes: ["secret_request"],
              messageRoles: [],
            })
            .pipe(
              Effect.mapError((error) =>
                failure(
                  "orchestration_error",
                  `Unable to read the secret request: ${errorMessage(error)}`,
                ),
              ),
            );
          const item = projection.turnItems.find((candidate) => candidate.id === turnItemId);
          if (item?.type === "secret_request" && item.secretStatus !== "pending") {
            return item.secretStatus;
          }
          const current = projection.runs.find((candidate) => candidate.id === runId);
          if (
            current === undefined ||
            ThreadManagementService.isTerminalRunStatus(current.status)
          ) {
            yield* record("cancelled");
            return "cancelled" as const;
          }
          yield* Effect.sleep(Duration.millis(SECRET_REQUEST_POLL_INTERVAL_MS));
        }
      }).pipe(
        Effect.timeoutOption(
          Duration.millis(
            Math.min(
              input.timeoutMs ?? DEFAULT_SECRET_REQUEST_TIMEOUT_MS,
              MAX_SECRET_REQUEST_TIMEOUT_MS,
            ),
          ),
        ),
        Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : closeCard)),
      );
      if (Option.isNone(answered)) yield* closeCard;
      const status = Option.isSome(answered)
        ? answered.value
        : yield* threadManagement
            .getThreadRecords(threadId, ["turnItems"], {
              turnItemTypes: ["secret_request"],
              messageRoles: [],
            })
            .pipe(
              Effect.map((records) => {
                const item = records.turnItems.find((candidate) => candidate.id === turnItemId);
                return item?.type === "secret_request" &&
                  (item.secretStatus === "saved" || item.secretStatus === "declined")
                  ? item.secretStatus
                  : ("timed_out" as const);
              }),
              Effect.orElseSucceed(() => "timed_out" as const),
            );
      yield* Effect.annotateCurrentSpan({ "secret_request.status": status });
      yield* Metrics.increment(Metrics.secretRequestsTotal, { status });
      if (status !== "saved") return { status, note: SECRET_REQUEST_UNSAVED_NOTE[status] };
      if (input.delivery === "file") {
        const file = yield* secretRequests
          .saveToFile({ threadId, turnItemId })
          .pipe(Effect.mapError((error) => failure("orchestration_error", error.message)));
        return { status, file };
      }
      const secretRef = yield* secretRequests.savedRef({ threadId: threadId, turnItemId });
      if (Option.isNone(secretRef)) {
        return yield* failure(
          "orchestration_error",
          "The user saved the secret, but it could not be read. Ask again with a new clientRequestId.",
        );
      }
      return { status, secretRef: secretRef.value };
    }),

    projectTask: Effect.fn("OrchestratorMcpService.projectTask")(function* (scope, input) {
      yield* requireCapability(scope);
      if (!scope.coreProjectMain) return yield* failure("capability_denied", "需要项目主会话。");
      const caller = yield* requireThreadScope(scope, "t3_project_task");
      const parent = yield* loadThreadRecords(caller.thread.threadId, ["runs"], {
        runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
      });
      yield* assertLiveCaller(scope, parent);
      const run = ThreadManagementService.latestActiveRun(parent);
      if (!run) return yield* failure("parent_not_active", "当前回合已结束。");
      const gate = yield* Effect.serviceOption(CoreProjects);
      if (Option.isNone(gate)) return yield* failure("orchestration_error", "任务服务尚未就绪。");
      return yield* gate.value
        .projectTask(
          { projectId: parent.thread.projectId, rootThreadId: parent.thread.id },
          input,
          run.id,
          run.userMessageId ?? "",
        )
        .pipe(Effect.mapError((e) => failure("invalid_request", e.message)));
    }),
    rememberProjectDecision: Effect.fn("OrchestratorMcpService.rememberProjectDecision")(
      function* (scope, input) {
        yield* requireCapability(scope);
        const caller = yield* requireThreadScope(scope, "t3_project_remember");
        const { thread } = yield* loadThreadRecords(caller.thread.threadId, []);
        const gate = yield* Effect.serviceOption(CoreProjects);
        if (Option.isNone(gate)) return yield* failure("orchestration_error", "项目记忆尚未就绪。");
        yield* gate.value
          .remember(thread.projectId, thread.id, input.quote)
          .pipe(Effect.mapError((e) => failure("invalid_request", e.message)));
        return { recorded: true };
      },
    ),
    setProjectChildState: Effect.fn("OrchestratorMcpService.setProjectChildState")(
      function* (scope, input) {
        yield* requireCapability(scope);
        if (!scope.coreProjectMain)
          return yield* failure("capability_denied", "仅项目主会话可管理子对话。");
        const { parent, limits, target } = yield* loadScopedThread(scope, input.threadId, ["runs"]);
        yield* assertLiveCallerForOtherThread(scope, parent, target);
        yield* assertTargetWithinLimits(limits, target.thread);
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.mapError(() => failure("orchestration_error", "无法读取项目设置。")),
        );
        const config = settings.projectCoordinators[target.thread.projectId];
        if (
          !parent ||
          !config?.enabled ||
          config.rootThreadId !== parent.thread.id ||
          target.thread.id === parent.thread.id
        )
          return yield* failure("capability_denied", "该子对话不属于当前负责人。");
        // Old clients may still send Plan/Goal transitions. Never reinterpret
        // an unknown child operation as "resting" or alter stored goal data.
        if (input.state !== "sleeping" && input.state !== "resting")
          return yield* failure(
            "invalid_request",
            "Plan 和 Goal 只能在项目主对话中设置；子对话继续按现有任务执行。",
          );
        const shell = yield* threadManagement
          .getShellSnapshot({ location: "active", threadIds: [input.threadId] })
          .pipe(Effect.mapError(threadManagementFailure));
        const child = shell.threads[0];
        if (
          !child ||
          child.pendingRuntimeRequest ||
          child.pendingGuestMessageCount ||
          child.pendingBackgroundTasks?.length ||
          ["running", "waiting", "queued", "preparing", "starting"].includes(
            child.activityRunStatus ?? "",
          )
        )
          return yield* failure("invalid_request", "子对话仍在执行或等待处理。");
        const commandId = stableCommandId({
          scope,
          requestKey: yield* requestKey(undefined),
          operation: "project-child-state",
        });
        yield* threadManagement
          .dispatch({
            threadId: input.threadId,
            ...(input.state === "sleeping"
              ? {
                  type: "thread.settle" as const,
                  ...(child.latestRunId ? { expectedLatestRunId: child.latestRunId } : {}),
                }
              : { type: "thread.unsettle" as const, reason: "user" as const }),
            commandId,
          })
          .pipe(Effect.mapError(threadManagementFailure));
        return { state: input.state };
      },
    ),
    reviewProjectReport: Effect.fn("OrchestratorMcpService.reviewProjectReport")(
      function* (scope, input) {
        yield* requireCapability(scope);
        const caller = yield* requireThreadScope(scope, "t3_project_review");
        const records = yield* loadThreadRecords(caller.thread.threadId, ["subagents", "runs"], {
          runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
        });
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.mapError(() => failure("orchestration_error", "无法读取项目设置。")),
        );
        const projectId = records.thread.projectId;
        const config = settings.projectCoordinators[projectId];
        if (!config?.enabled || config.rootThreadId !== caller.thread.threadId)
          return yield* failure("capability_denied", "只有本项目的主会话能够验收成果。");
        const assignment = records.subagents.find(
          (task) => projectReportId(task.id) === input.entryId,
        );
        if (
          !assignment ||
          !isProjectReport(assignment, config.rootThreadId, config.taskSubmissions)
        )
          return yield* failure("invalid_request", "成果已更新或不属于本项目。请重新读取该条目。");
        const latest = latestCoreTaskForOwner(
          records.subagents.filter((task) =>
            assignment.projectTaskThreadId
              ? task.projectTaskThreadId === assignment.projectTaskThreadId &&
                (!isIndependentProjectTaskId(assignment.projectTaskThreadId) ||
                  task.stageTitle === assignment.stageTitle)
              : task.id === assignment.id ||
                task.quote?.delegatedTaskId === assignment.id ||
                (!task.projectTaskThreadId &&
                  assignment.runId !== null &&
                  task.runId === assignment.runId),
          ),
          assignment.childThreadId,
        );
        if (
          latest &&
          latest.id !== assignment.id &&
          (!isDirectProjectDiscussion(assignment) ||
            (latest.startedAt ?? latest.updatedAt).epochMilliseconds >
              (assignment.startedAt ?? assignment.updatedAt).epochMilliseconds)
        )
          return yield* failure(
            "invalid_request",
            "该负责人在此任务中有更新的派单。请按最新要求验收。",
          );
        const core = yield* Effect.serviceOption(CoreProjects);
        const entry = {
          id: input.entryId,
          source: assignment.childThreadId,
          text: assignment.result,
        };
        const revision = reportRevision(entry);
        let fileRevision: string | null = null;
        if (reviewFilePaths(entry.text).length) {
          if (Option.isNone(core))
            return yield* failure("orchestration_error", "文件验收服务暂不可用。");
          const verified = yield* core.value
            .inspectReviewFiles(projectId, records.thread.id, entry, input)
            .pipe(Effect.mapError((e) => failure("invalid_request", e.message)));
          fileRevision = verified.fileRevision;
        } else if (revision !== input.revision)
          return yield* failure("invalid_request", "成果已更新或不属于本项目。请重新读取该条目。");
        const updated = yield* serverSettings
          .updateSettings({
            projectCoordinators: {
              [projectId]: {
                reportReviews: {
                  [input.entryId]: {
                    revision,
                    fileRevision,
                    outcome: input.outcome,
                    note: input.note,
                  },
                },
              },
            },
          })
          .pipe(Effect.mapError(() => failure("orchestration_error", "无法保存验收结论。")));
        const activeGoal = records.thread.managedGoal;
        if (
          input.completeGoal &&
          (input.outcome !== "accepted" ||
            activeGoal?.status !== "active" ||
            ThreadManagementService.latestActiveRun(records)?.projectGoalAtStart !==
              activeGoal.objective)
        )
          return yield* failure("invalid_request", "验收已记录。目标已更新或仍有未完成的分工。");
        if (activeGoal?.status === "active") {
          const verified = new Map<string, string>();
          if (input.completeGoal && Option.isSome(core)) {
            const checks = yield* core.value
              .verifyReviewFiles(
                projectId,
                records.thread.id,
                updated.projectCoordinators[projectId]?.reportReviews,
              )
              .pipe(Effect.mapError((e) => failure("orchestration_error", e.message)));
            for (const [id, check] of checks)
              if (!check.fileReview.changes.length) verified.set(id, check.fileRevision);
          }
          yield* threadManagement
            .dispatch({
              type: "thread.metadata.update",
              threadId: records.thread.id,
              commandId: stableCommandId({
                scope,
                requestKey: yield* requestKey(undefined),
                operation: "review-project-goal",
              }),
              expectedManagedGoal: activeGoal.objective,
              managedGoal: {
                ...activeGoal,
                lastCheck: input.note,
                status: input.completeGoal ? "complete" : "active",
              },
            })
            .pipe(
              Effect.provideService(VerifiedFileRevisions, verified),
              Effect.mapError((error) => {
                const message = userFacingDispatchErrorMessage(error);
                return message
                  ? failure("orchestration_error", message)
                  : threadManagementFailure(error);
              }),
            );
        }
        return { recorded: true };
      },
    ),

    projectMemory: Effect.fn("OrchestratorMcpService.projectMemory")(function* (scope, input) {
      yield* requireCapability(scope);
      const caller = yield* requireThreadScope(scope, "t3_project_memory");
      const { thread } = yield* loadThreadRecords(caller.thread.threadId, []);
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(() => failure("orchestration_error", "Unable to read project settings.")),
      );
      const config = settings.projectCoordinators[thread.projectId];
      const root = config?.enabled && config.rootThreadId;
      const denied = failure(
        "capability_denied",
        "Project memory requires a conversation managed by this project.",
      );
      if (!root) return yield* denied;
      const lineage = thread.lineage;
      if (
        thread.id !== root &&
        !isProjectWorker(root, thread) &&
        coreTaskRole(root, thread) !== "worker"
      ) {
        if (
          lineage.relationshipToParent !== "fork" ||
          lineage.rootThreadId !== root ||
          !lineage.parentThreadId
        )
          return yield* denied;
        const { thread: parent } = yield* loadThreadRecords(lineage.parentThreadId, []);
        if (parent.projectId !== thread.projectId || !isProjectTaskBranch(root, lineage, parent))
          return yield* denied;
      }
      const records = yield* loadThreadRecords(root, ["subagents"]);
      if (records.thread.projectId !== thread.projectId) return yield* denied;
      const entries = projectMemoryEntries(config, records.subagents);
      const core = yield* Effect.serviceOption(CoreProjects);
      if (Option.isSome(core))
        yield* core.value
          .checkReviewMemory(thread.projectId, root, entries, input.entryId)
          .pipe(Effect.mapError((e) => failure("orchestration_error", e.message)));
      const page = readProjectMemory(entries, input);
      if (!page)
        return yield* failure(
          "invalid_request",
          "Entry not found in this project. Search its current index.",
        );
      return page;
    }),

    capabilities: Effect.fn("OrchestratorMcpService.capabilities")(function* (scope, input = {}) {
      const { parent, limits } = yield* loadCaller(scope, []);
      const providers = yield* loadProviders;
      const orchestrationCapableInstanceIds = yield* loadOrchestrationCapableInstanceIds();
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(() => failure("orchestration_error", "Unable to read server settings.")),
      );
      const coordinatesTasks = scope.coreProjectMain || scope.coreTaskRole === "manager";
      const available =
        parent && coordinatesTasks
          ? projectWorkerCatalog(
              settings,
              parent.thread.projectId,
              providers,
              orchestrationCapableInstanceIds,
            )
          : providers;
      const core = yield* Effect.serviceOption(CoreProjects);
      const history =
        parent && coordinatesTasks && Option.isSome(core)
          ? yield* core.value
              .modelHistory(parent.thread.projectId)
              .pipe(Effect.orElseSucceed(() => []))
          : [];
      const selection = parent?.thread.modelSelection;
      const inherited =
        !coordinatesTasks ||
        available.some(
          (p) =>
            p.instanceId === selection?.instanceId &&
            p.models.some((m) => m.slug === selection.model),
        )
          ? selection
          : undefined;
      const now = yield* Clock.currentTimeMillis;
      const query = input.search ?? "";
      const searchTerms = (coordinatesTasks ? coreRoutingText(query) : query)
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      return {
        parentThreadId: parent?.thread.id ?? null,
        inheritedProviderInstanceId: inherited?.instanceId ?? null,
        inheritedModel: inherited?.model ?? null,
        inheritedOptions:
          knownOptions(
            inherited?.options,
            providers
              .find((provider) => provider.instanceId === inherited?.instanceId)
              ?.models.find((model) => model.slug === inherited?.model)?.capabilities
              ?.optionDescriptors,
          ) ?? [],
        runtimeMode: limits.runtimeMode,
        interactionMode: limits.interactionMode,
        providers: available.map((provider) => {
          // Snapshots list instances any project enables; delegate_task checks the caller's project.
          const enabledForCaller =
            parent === undefined ||
            resolveProjectProviderInstanceEnabled(
              settings,
              parent.thread.projectId,
              provider.instanceId,
            );
          const constraints = providerConstraints(
            enabledForCaller ? provider : { ...provider, enabled: false },
            orchestrationCapableInstanceIds.has(provider.instanceId),
          );
          const projectNotes =
            parent &&
            settings.projectCoordinators[parent.thread.projectId]?.modelUsageNotes?.[
              provider.instanceId
            ];
          const environmentNotes = settings.coreModelUsageNotes?.[provider.instanceId];
          const savedNote = (slug: string) =>
            parent && coordinatesTasks
              ? projectNotes?.[slug]?.trim() || environmentNotes?.[slug]?.trim()
              : undefined;
          const { listed, omitted } = listCapabilityModels({
            savedNote,
            provider,
            preferences: settings.providerModelPreferences?.[provider.instanceId],
            excluded: projectExcludedModels(
              settings,
              parent?.thread.projectId ?? null,
              provider.instanceId,
            ),
            searchTerms,
            compact: coordinatesTasks === true,
            isPinned: (model) =>
              Boolean(savedNote(model.slug)?.trim()) ||
              (inherited?.instanceId === provider.instanceId && inherited.model === model.slug) ||
              (settings.favorites ?? []).some(
                (favorite) =>
                  favorite.provider === provider.instanceId && favorite.model === model.slug,
              ),
          });
          return {
            providerInstanceId: provider.instanceId,
            driverKind: provider.driver,
            displayName: provider.displayName ?? null,
            models: listed.map((model) => {
              const options = model.capabilities?.optionDescriptors ?? [];
              const recommendedReasoning =
                parent && coordinatesTasks
                  ? projectWorkerReasoning(
                      settings,
                      parent.thread.projectId,
                      provider.instanceId,
                      model,
                    )
                  : undefined;
              const quota = coordinatesTasks
                ? coreRoutingQuota(provider, model.slug, now)
                : undefined;
              const assignmentFit = coordinatesTasks ? coreModelAssignment(model.slug) : undefined;
              const note = savedNote(model.slug);
              const h = history.find(
                (row) => row.model === model.slug && row.instanceId === provider.instanceId,
              );
              return {
                ...(h
                  ? {
                      projectHistory: {
                        ...(h.adoptedCount !== undefined
                          ? { adopted: h.adoptedCount, rejected: h.rejectedCount }
                          : {}),
                        completed: h.completedCount,
                        failed: h.failedCount,
                        accepted: h.acceptedCount,
                        returned: h.returnedCount,
                        ...(h.sampleCount >= 3 && h.medianDurationMs !== null
                          ? { medianSeconds: Math.round(h.medianDurationMs / 1000) }
                          : {}),
                      },
                    }
                  : {}),
                id: model.slug,
                ...(assignmentFit ? { assignmentFit } : {}),
                ...(quota ? { quota } : {}),
                ...(recommendedReasoning ? { recommendedReasoning } : {}),
                ...(note ? { usageNote: note } : {}),
                ...(model.name.toLowerCase() === model.slug.toLowerCase()
                  ? {}
                  : { label: model.name }),
                ...(options.length === 0 ? {} : { options: options.map(capabilityModelOption) }),
              };
            }),
            ...(omitted === 0 ? {} : { omittedModels: omitted }),
            ...(provider.supportedRuntimeModes === undefined ||
            provider.supportedRuntimeModes.length === 0
              ? {}
              : { runtimeModes: [...provider.supportedRuntimeModes] }),
            canRunChildTask: constraints.length === 0,
            canRunCrossProviderChildTask: constraints.length === 0,
            constraints: [...constraints],
          };
        }),
        features: {
          appOwnedSubagents: true,
          asyncPolling: true,
          cancellation: true,
          batchThreadCreation: true,
          threadManagement: true,
          incrementalThreadRead: true,
          scheduledTasks: true,
          maxBatchThreads: 20,
        },
      };
    }),
    delegateTask: Effect.fn("OrchestratorMcpService.delegateTask")(function* (callerScope, input) {
      if (callerScope.coreTaskRole === "worker")
        return yield* failure("capability_denied", "新增分工由上级会话安排。");
      const contractIssue = [
        input.contract,
        ...(input.parallel?.map((item) => item.contract) ?? []),
      ]
        .map(contractDispatchIssue)
        .find((issue): issue is string => issue !== undefined);
      if (contractIssue !== undefined) return yield* failure("invalid_request", contractIssue);
      const unsafeContractArtifacts = unsafeArtifactPaths([
        input.contract,
        ...(input.parallel?.map((item) => item.contract) ?? []),
      ]);
      if (unsafeContractArtifacts.length > 0)
        return yield* failure(
          "invalid_request",
          `产物路径必须位于共享工作区内：${unsafeContractArtifacts.join("、")}。`,
        );
      if (
        input.parallel?.length &&
        (input.mode === "wait" ||
          input.afterTaskId ||
          input.isolation === "worktree" ||
          input.target?.environmentId !== undefined)
      )
        return yield* failure("invalid_request", "并行分工仅支持本项目共享工作区的独立异步任务。");
      if (input.projectTaskThreadId && input.newProjectTaskTitle)
        return yield* failure("invalid_request", "请选择已有任务或创建新任务。");
      const environmentId =
        input.target === undefined
          ? undefined
          : PeerForwarding.remoteTarget(callerScope, input.target.environmentId);
      if (input.target !== undefined && environmentId !== undefined) {
        if (input.projectTaskThreadId || input.newProjectTaskTitle)
          return yield* failure("invalid_request", "指定任务归属需要使用本项目工作区。");
        if (input.afterTaskId || input.sourceCardId || input.sourceNodeId)
          return yield* failure("invalid_request", "阶段交接仅支持本项目共享工作区。");
        yield* requireCapability(callerScope);
        const scope = yield* requireThreadScope(callerScope, "delegate_task");
        const localSettings = yield* serverSettings.getSettings.pipe(
          Effect.mapError(() => failure("orchestration_error", "无法读取项目设置。")),
        );
        if (
          scope.coreTaskRole === "manager" ||
          Object.values(localSettings.projectCoordinators).some(
            (c) => c.enabled && c.rootThreadId === scope.thread.threadId,
          )
        )
          return yield* failure(
            "invalid_request",
            "Core 项目的子对话使用当前共享工作区。请在本项目选择模型。",
          );
        // The task's child runs as an ordinary thread there; this thread keeps the task.
        const { taskId } = yield* remoteDelegation.delegate(scope, {
          ...input,
          target: { ...input.target, environmentId },
        });
        return yield* input.mode === "wait"
          ? awaitTask(scope, taskId, taskId, input.timeoutMs)
          : readTask(scope, taskId, false, true);
      }
      const { scope, parent } = yield* loadThreadCaller(callerScope, "delegate_task");
      if (
        input.target?.projectId !== undefined &&
        input.target.projectId !== parent.thread.projectId
      ) {
        return yield* failure(
          "invalid_request",
          "A local task runs in this thread's project. Omit target.projectId, or pass target.environmentId to run it in that environment's project.",
        );
      }
      const parentRun = parent.runs
        .filter(ThreadManagementService.isActiveRun)
        .toSorted((left, right) => right.ordinal - left.ordinal)[0];
      if (
        parentRun === undefined ||
        parentRun.rootNodeId === null ||
        parentRun.providerInstanceId !== scope.thread.providerInstanceId
      ) {
        return yield* failure(
          "parent_not_active",
          "Delegated tasks require an active run owned by this MCP provider session.",
        );
      }
      const providers = yield* loadProviders;
      const key = yield* requestKey(input.clientRequestId);
      const commandId = stableCommandId({
        scope,
        requestKey: key,
        operation: "delegate-task",
      });
      const isRetryOfAcceptedDelegation = yield* threadManagement.hasReceipt(commandId);
      const coordinatorSettings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(() => failure("orchestration_error", "无法读取项目协作设置。")),
      );
      const coordinator = coordinatorSettings.projectCoordinators?.[parent.thread.projectId];
      const isProjectManager =
        coordinator?.enabled === true && coordinator.rootThreadId === parent.thread.id;
      if (input.parallel?.length && !isProjectManager)
        return yield* failure("invalid_request", "只有项目主对话可一次提交整组分工。");
      if (input.newProjectTaskTitle && !isProjectManager)
        return yield* failure("invalid_request", "只有项目主对话可以为项目任务命名。");
      const isTaskManager =
        coreTaskRole(coordinator?.enabled ? coordinator.rootThreadId : undefined, parent.thread) ===
        "manager";
      const coordinatesTasks = isProjectManager || isTaskManager;
      if (
        isProjectManager &&
        !isRetryOfAcceptedDelegation &&
        parent.thread.managedGoal?.status === "paused"
      )
        return yield* failure("invalid_request", "当前项目目标已暂停，请等待用户恢复或更换目标。");
      if (
        isProjectManager &&
        !isRetryOfAcceptedDelegation &&
        parentRun.projectGoalAtStart &&
        (parentRun.projectGoalAtStart !== parent.thread.managedGoal?.objective ||
          parent.thread.managedGoal.status !== "active")
      )
        return yield* failure("invalid_request", "本轮目标已更换或清除，等待新一轮的项目安排。");
      const projectTaskThreadId = dispatchTaskKey(input.projectTaskThreadId);
      const sourceCardId =
        input.sourceCardId && isIndependentProjectTaskId(input.sourceCardId)
          ? coreTaskCardId(input.sourceCardId)
          : input.sourceCardId;
      let handoff = "";
      if (sourceCardId || input.sourceNodeId) {
        if (!scope.coreProjectMain || input.isolation === "worktree")
          return yield* failure("capability_denied", "知识接力需要同一项目主会话和共享工作区。");
        const core = yield* Effect.serviceOption(CoreProjects);
        if (Option.isNone(core)) return yield* failure("orchestration_error", "任务服务暂不可用。");
        const source = yield* core.value
          .timelineReference(
            { projectId: parent.thread.projectId, rootThreadId: parent.thread.id },
            sourceCardId,
            input.sourceNodeId,
            !input.newProjectTaskTitle &&
              parentRun.userMessageId &&
              (!projectTaskThreadId || sourceCardId === coreTaskCardId(projectTaskThreadId))
              ? { runId: parentRun.id, messageId: parentRun.userMessageId }
              : undefined,
          )
          .pipe(Effect.mapError((e) => failure("invalid_request", e.message)));
        if (!source) return yield* failure("invalid_request", "找不到来源任务或交付节点。");
        handoff = "来源 " + source.title + " (" + source.cardId + ")\n" + source.summary;
      }
      if (input.afterTaskId && !isRetryOfAcceptedDelegation) {
        if (!coordinatesTasks || input.isolation === "worktree")
          return yield* failure("invalid_request", "阶段交接仅限协调会话和共享工作区。");
        const previous = (yield* loadTasks(parent.thread.id, [input.afterTaskId])).find(
          (t) => t.id === input.afterTaskId,
        );
        if (
          !previous ||
          previous.threadId !== parent.thread.id ||
          previous.remoteChild ||
          !previous.childThreadId ||
          previous.origin !== "app_owned" ||
          previous.status !== "completed" ||
          !previous.result?.trim()
        )
          return yield* failure(
            "invalid_request",
            "前一阶段尚未完成，或任务不属于当前项目主会话。",
          );
        const child = yield* loadThreadRecords(previous.childThreadId, []);
        const workspaceRoot =
          child.thread.worktreePath === parent.thread.worktreePath
            ? null
            : (yield* requireProject(parent.thread.projectId)).workspaceRoot;
        if (
          child.thread.projectId !== parent.thread.projectId ||
          (child.thread.worktreePath ?? workspaceRoot) !==
            (parent.thread.worktreePath ?? workspaceRoot)
        )
          return yield* failure("invalid_request", "前一阶段使用了不同的项目或工作区。");
        const files = reportedFiles(previous.result)
          .filter((path) => path.length <= 360)
          .slice(0, 4);
        handoff = ["上阶段回报（仅供核验）", previous.result.trim().slice(0, 600), ...files].join(
          "\n",
        );
      }
      const visibleProviders =
        coordinatesTasks && !isRetryOfAcceptedDelegation
          ? projectWorkerCatalog(
              coordinatorSettings,
              parent.thread.projectId,
              providers,
              yield* loadOrchestrationCapableInstanceIds(),
            )
          : providers;
      const chooseByTask =
        !isRetryOfAcceptedDelegation &&
        isProjectManager &&
        (coordinator.workerPolicy ?? coordinatorSettings.coreDefaultWorkerPolicy) === "mixed";
      const routingHistory = chooseByTask
        ? yield* Effect.serviceOption(CoreProjects).pipe(
            Effect.flatMap((core) =>
              Option.isSome(core)
                ? core.value
                    .modelHistory(parent.thread.projectId)
                    .pipe(Effect.orElseSucceed(() => []))
                : Effect.succeed([]),
            ),
          )
        : [];
      const modelNotes = Object.fromEntries(
        Object.entries(coordinator?.modelUsageNotes ?? {}).flatMap(([instanceId, models]) =>
          Object.entries(models ?? {}).flatMap(([model, note]) =>
            note ? [[`${instanceId}:${model}`, note] as const] : [],
          ),
        ),
      );
      const selection = chooseByTask
        ? selectDelegationTarget(input.target, visibleProviders, {
            task: input.task,
            notes: modelNotes,
            history: routingHistory,
            ...(input.role === undefined ? {} : { role: input.role }),
          })
        : input.target;
      if (chooseByTask && !selection) return yield* failure("invalid_request", projectModelChoice);
      const target = yield* resolveTargetRechecking({
        parent,
        target: selection,
        providers,
        skipProjectEnablementFilter: isRetryOfAcceptedDelegation,
        ...(coordinatesTasks && !isRetryOfAcceptedDelegation
          ? { projectWorkerSettings: coordinatorSettings }
          : {}),
      });
      const runtimeMode = yield* resolveRuntimeMode(
        parent.thread.runtimeMode,
        input.runtimeMode,
        target,
      );
      const interactionMode = coordinatesTasks
        ? "default"
        : yield* resolveInteractionMode(parent.thread.interactionMode, input.interactionMode);
      const parallelConflictIndexes =
        input.parallel?.length && isProjectManager
          ? parallelArtifactConflictIndexes([
              input.contract,
              ...input.parallel.map((item) => item.contract),
            ])
          : [];
      const computedCurrentWorktreePolicy = delegationWorktreePolicy({
        task: input.task,
        role: input.role,
        explicitIsolation: input.isolation,
        artifactConflict: parallelConflictIndexes.includes(0),
      });
      const currentWorktreePolicy =
        computedCurrentWorktreePolicy === "none"
          ? "none"
          : input.contract?.worktreePolicy === "isolated" ||
              computedCurrentWorktreePolicy === "isolated"
            ? "isolated"
            : "shared";
      if (currentWorktreePolicy === "none" && input.isolation === "worktree")
        return yield* failure(
          "invalid_request",
          "research 和 review 任务使用共享工作区，无需创建 worktree。",
        );
      let workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined;
      const prepareWorktreeStrategy = Effect.fn("prepareWorktreeStrategy")(function* () {
        const project = yield* requireProject(parent.thread.projectId);
        const base = yield* gitDriver
          .resolveCommit({
            cwd: parent.thread.worktreePath ?? project.workspaceRoot,
            revision: "HEAD",
          })
          .pipe(
            Effect.mapError(() =>
              failure("invalid_request", "Unable to resolve the parent checkout commit."),
            ),
          );
        // Launch preparation creates the worktree from the project root, so a
        // parent checkout in another repository (such as a Git folder inside
        // Scratch) would hand it a commit it cannot find.
        if (parent.thread.worktreePath !== null) {
          yield* gitDriver
            .resolveCommit({ cwd: project.workspaceRoot, revision: base.commitSha })
            .pipe(
              Effect.mapError(() =>
                failure(
                  "invalid_request",
                  `Isolation "worktree" creates the child checkout in project "${project.title}" (${project.workspaceRoot}), which does not contain the parent checkout's commit. Use isolation "shared" to work in the parent's checkout.`,
                ),
              ),
            );
        }
        return { type: "worktree", baseRef: base.commitSha, startFromOrigin: false } as const;
      });
      if (
        !isRetryOfAcceptedDelegation &&
        currentWorktreePolicy === "isolated" &&
        (input.isolation === "worktree" ||
          input.contract?.worktreePolicy === "isolated" ||
          parallelConflictIndexes.includes(0))
      )
        workspaceStrategy = yield* prepareWorktreeStrategy();
      // ThreadManagementService.dispatch is the chokepoint for this command
      // type's own enablement check, using the same command id and its
      // receipt-replay exemption, so no separate assert runs here.
      const compatible = visibleProviders.filter(
        (p) => !p.supportedRuntimeModes?.length || p.supportedRuntimeModes.includes(runtimeMode),
      );
      const continueDispatch = coordinatesTasks && input.continueDispatch === true;
      const dispatch = {
        type: "delegated_task.request",
        createdBy: "agent",
        creationSource: "mcp",
        commandId,
        parentThreadId: scope.thread.threadId,
        parentRunId: parentRun.id,
        parentNodeId: parentRun.rootNodeId,
        ...(projectTaskThreadId ? { projectTaskThreadId } : {}),
        ...(sourceCardId ? { sourceCardId } : {}),
        ...(input.sourceNodeId ? { sourceNodeId: input.sourceNodeId } : {}),
        ...(input.afterTaskId ? { afterTaskId: input.afterTaskId } : {}),
        ...(input.contract ? { contract: input.contract } : {}),
        ...(input.newProjectTaskTitle ? { projectTaskTitle: input.newProjectTaskTitle } : {}),
        ...(isProjectManager && input.stageTitle ? { stageTitle: input.stageTitle } : {}),
        ...(continueDispatch ? { continueDispatch: true } : {}),
        ...(isProjectManager
          ? {
              expectedProjectGoal:
                parent.thread.managedGoal?.status === "active"
                  ? parent.thread.managedGoal.objective
                  : null,
            }
          : {}),
        task: [taskPrompt(input), handoff].filter(Boolean).join("\n\n"),
        ...(input.title === undefined ? {} : { title: input.title }),
        modelSelection: target.modelSelection,
        runtimeMode,
        interactionMode,
        ...(workspaceStrategy === undefined ? {} : { workspaceStrategy }),
        // Blocking waits deliver through the tool until awaitTask gives up and upgrades the wake.
        completionWake: input.mode === "wait" && !coordinatesTasks ? "settled_only" : "always",
      } as const;
      const routeMetadata = (
        contract: OrchestratorMcpDelegateTaskInput["contract"],
        policy: "none" | "shared" | "isolated",
        role: OrchestratorMcpDelegateTaskInput["role"] | undefined = input.role,
        artifactConflict = false,
      ) => {
        if (!contract) return {} as const;
        const freeze = contract.freeze;
        const proposalApproval = contract.proposalApproval ?? contract.proposal;
        const contractFrozen =
          contract.contractFrozen ??
          freeze?.frozen ??
          (freeze?.status === "frozen" ? true : undefined);
        const worktreeReason =
          policy === "isolated"
            ? artifactConflict
              ? ("conflicting_code_changes" as const)
              : ("explicit_request" as const)
            : policy === "none"
              ? role === "research"
                ? ("research" as const)
                : ("review" as const)
              : ("shared_context" as const);
        return {
          ...(contract.contractVersion === undefined
            ? { contractVersion: freeze?.version ?? contract.version }
            : { contractVersion: contract.contractVersion }),
          ...(contractFrozen === undefined ? {} : { contractFrozen }),
          ...(freeze === undefined ? {} : { freeze }),
          ...(contract.responsibility === undefined
            ? {}
            : { responsibility: contract.responsibility }),
          worktreePolicy: policy,
          worktreeReason,
          ...(proposalApproval === undefined ? {} : { proposalApproval }),
          ...(contract.integrationReadiness === undefined
            ? contract.integration === undefined
              ? {}
              : { integrationReadiness: contract.integration }
            : { integrationReadiness: contract.integrationReadiness }),
          ...(contract.reviewGate === undefined ? {} : { reviewGate: contract.reviewGate }),
        } as const;
      };
      const routing = isProjectManager
        ? {
            independent: !!(
              input.newProjectTaskTitle ||
              input.independentWork ||
              input.afterTaskId
            ),
            ...(input.independentWork?.reason === "separate_deliverable"
              ? { specialistHandoff: true as const }
              : {}),
            ...routeMetadata(
              input.contract,
              currentWorktreePolicy,
              input.role,
              parallelConflictIndexes.includes(0),
            ),
          }
        : undefined;
      if (input.parallel?.length && isProjectManager) {
        const gate = yield* Effect.serviceOption(CoreProjects);
        if (Option.isNone(gate))
          return yield* failure("orchestration_error", "Core 派单服务尚未就绪。");
        const artifactConflicts = parallelArtifactConflicts([
          input.contract,
          ...input.parallel.map((item) => item.contract),
        ]);
        if (artifactConflicts.length > 0) {
          const assignments = [input, ...input.parallel];
          const conflictingReadOnly = parallelConflictIndexes.some((assignmentIndex) => {
            const assignment = assignments[assignmentIndex];
            return (
              assignment !== undefined &&
              delegationWorktreePolicy({
                task: assignment.task,
                role: assignment.role,
                artifactConflict: true,
              }) === "none"
            );
          });
          if (conflictingReadOnly)
            return yield* failure(
              "invalid_request",
              `研究和 review 任务不能隔离，请为冲突产物指定不同路径：${artifactConflicts.join("、")}。`,
            );
        }
        const partnerKey =
          projectTaskThreadId ?? (sourceCardId ? undefined : newProjectTaskId(commandId));
        const titles = new Set([input.title?.trim().toLowerCase()]);
        const partners = yield* Effect.forEach(input.parallel, (item, index) =>
          Effect.gen(function* () {
            const title = item.title.trim().toLowerCase();
            if (titles.has(title))
              return yield* failure("invalid_request", "同组分工请使用不同的标题。");
            titles.add(title);
            if (
              item.target.environmentId !== undefined ||
              (item.target.projectId && item.target.projectId !== parent.thread.projectId)
            )
              return yield* failure("invalid_request", "并行分工仅限本项目。");
            const partnerTarget = chooseByTask
              ? projectDispatchTarget(item.target, compatible)
              : item.target;
            if (!partnerTarget) return yield* failure("invalid_request", projectModelChoice);
            const partner = yield* resolveTargetRechecking({
              parent,
              target: partnerTarget,
              providers,
              skipProjectEnablementFilter: isRetryOfAcceptedDelegation,
              ...(!isRetryOfAcceptedDelegation
                ? { projectWorkerSettings: coordinatorSettings }
                : {}),
            });
            yield* resolveRuntimeMode(parent.thread.runtimeMode, runtimeMode, partner);
            const computedPartnerWorktreePolicy = delegationWorktreePolicy({
              task: item.task,
              role: item.role,
              artifactConflict: parallelConflictIndexes.includes(index + 1),
            });
            const partnerWorktreePolicy =
              computedPartnerWorktreePolicy === "none"
                ? "none"
                : item.contract?.worktreePolicy === "isolated" ||
                    computedPartnerWorktreePolicy === "isolated"
                  ? "isolated"
                  : "shared";
            const partnerWorkspaceStrategy =
              !isRetryOfAcceptedDelegation && partnerWorktreePolicy === "isolated"
                ? yield* prepareWorktreeStrategy()
                : undefined;
            const {
              projectTaskTitle: _cardTitle,
              stageTitle: _stage,
              continueDispatch: _more,
              contract: _contract,
              ...rest
            } = dispatch;
            return {
              cmd: {
                ...rest,
                commandId: stableCommandId({
                  scope,
                  operation: "delegate-task",
                  requestKey: key,
                  index: index + 1,
                }),
                ...(partnerKey ? { projectTaskThreadId: partnerKey } : {}),
                ...(item.stageTitle ? { stageTitle: item.stageTitle } : {}),
                ...(item.contract ? { contract: item.contract } : {}),
                title: item.title,
                task: taskPrompt(item),
                modelSelection: partner.modelSelection,
                ...(partnerWorkspaceStrategy === undefined
                  ? {}
                  : { workspaceStrategy: partnerWorkspaceStrategy }),
                ...(continueDispatch || index + 1 < (input.parallel?.length ?? 0)
                  ? { continueDispatch: true as const }
                  : {}),
              },
              routing: {
                independent: true,
                ...(item.independentWork.reason === "separate_deliverable"
                  ? { specialistHandoff: true as const }
                  : {}),
                ...routeMetadata(
                  item.contract,
                  partnerWorktreePolicy,
                  item.role,
                  parallelConflictIndexes.includes(index + 1),
                ),
              },
            };
          }),
        );
        const batch = yield* gate.value
          .requestBatch(
            parent.thread.projectId,
            [
              {
                cmd: { ...dispatch, continueDispatch: true },
                routing,
              },
              ...partners,
            ],
            compatible,
          )
          .pipe(Effect.mapError((e) => failure("invalid_request", e.message)));
        const parallel = yield* Effect.forEach(batch.parallel, (result, i) =>
          Effect.gen(function* () {
            const title = partners[i]!.cmd.title;
            if (result._tag === "Failure")
              return {
                title,
                error: result.failure.message,
                taskId: null,
                childThreadId: null,
                model: null,
              };
            const worker = yield* readTask(scope, result.success, false, false);
            return {
              title,
              taskId: worker.taskId,
              childThreadId: worker.childThreadId,
              model: worker.model,
            };
          }),
        );
        const failed = parallel.some((p) => p.taskId === null);
        if (!continueDispatch && !failed && !isRetryOfAcceptedDelegation)
          yield* waitForManagerYield(parent.thread, parentRun.id);
        return {
          ...(yield* readTask(scope, batch.taskId, false, false)),
          parallel,
          next: failed
            ? "仅重试 parallel 中没有 taskId 的分工，保留已开始的工作。"
            : continueDispatch
              ? ORCHESTRATOR_MCP_RUNNING_TASK_NEXT
              : CORE_MANAGER_HANDOFF_NEXT,
        };
      }
      if (!isRetryOfAcceptedDelegation && coordinatesTasks) {
        const gate = yield* Effect.serviceOption(CoreProjects);
        if (Option.isNone(gate))
          return yield* failure("orchestration_error", "Core 派单服务尚未就绪。");
        const taskId = yield* gate.value
          .request(parent.thread.projectId, dispatch, compatible, routing)
          .pipe(Effect.mapError((e) => failure("invalid_request", e.message)));
        // Returning a terminal result as observed here would swallow the wake if the child finished during handoff.
        if (!continueDispatch) yield* waitForManagerYield(parent.thread, parentRun.id);
        return {
          ...(yield* readTask(scope, taskId, false, false)),
          next: continueDispatch ? ORCHESTRATOR_MCP_RUNNING_TASK_NEXT : CORE_MANAGER_HANDOFF_NEXT,
        };
      }
      const result = yield* threadManagement
        .dispatch(dispatch)
        .pipe(
          Effect.mapError((error) =>
            error._tag === "ThreadManagementProviderInstanceDisabledError"
              ? threadManagementFailure(error)
              : failure(
                  "orchestration_error",
                  `Unable to create delegated task: ${userFacingDispatchErrorMessage(error) ?? errorMessage(error)}`,
                ),
          ),
        );
      const taskEvent = result.storedEvents.find(
        (stored) =>
          stored.event.type === "subagent.updated" && stored.event.payload.origin === "app_owned",
      );
      if (taskEvent?.event.type !== "subagent.updated") {
        return yield* failure(
          "orchestration_error",
          "Delegated task command did not produce a task projection.",
        );
      }
      const taskId = taskEvent.event.payload.id;
      const childThreadId = taskEvent.event.payload.childThreadId;
      const childRunEvent = result.storedEvents.find(
        (stored) => stored.event.type === "run.created" && stored.event.threadId === childThreadId,
      );
      if (
        childThreadId !== null &&
        childRunEvent?.event.type === "run.created" &&
        childRunEvent.event.payload.workspacePreparation !== undefined
      ) {
        yield* threadLaunch.prepareRun({
          commandId,
          threadId: childThreadId,
          runId: childRunEvent.event.payload.id,
        });
      }

      return yield* input.mode === "wait"
        ? awaitTask(scope, taskId, key, input.timeoutMs)
        : readTask(scope, taskId, false, true);
    }),
    taskStatus: Effect.fn("OrchestratorMcpService.taskStatus")(function* (callerScope, taskId) {
      const scope = yield* requireThreadScope(callerScope, "task_status");
      return yield* readTask(scope, taskId, false, true);
    }),
    cancelTask: Effect.fn("OrchestratorMcpService.cancelTask")(function* (callerScope, input) {
      const scope = yield* requireThreadScope(callerScope, "task_cancel");
      const current = yield* readTask(scope, input.taskId);
      const childThreadId = current.childThreadId;
      if (childThreadId === null) {
        // The task runs in a linked environment: its thread there is stopped through the link.
        const subagents = yield* loadTasks(scope.thread.threadId, [input.taskId]);
        const remoteTask = subagents.find(
          (task) =>
            task.id === input.taskId &&
            task.origin === "app_owned" &&
            task.remoteChild !== undefined,
        );
        if (remoteTask === undefined) {
          return yield* failure(
            "task_not_found",
            `Delegated task ${input.taskId} does not belong to thread ${scope.thread.threadId}.`,
          );
        }
        return yield* remoteDelegation.cancel(scope, remoteTask, input);
      }
      const key = yield* requestKey(input.clientRequestId);
      const parentProjection = yield* loadThreadRecords(scope.thread.threadId, []);
      // Cancelling stops the child and every task under it, each a write to a
      // thread its user may have raised above the parent's modes since it was
      // delegated. All of them are checked before anything is stopped.
      const assertStoppable = Effect.fn("OrchestratorMcpService.assertStoppable")(function* (
        threadId: ThreadId,
      ): Effect.fn.Return<void, OrchestratorMcpFailure> {
        const shell = yield* threadManagement
          .getThreadShell(threadId)
          .pipe(Effect.mapError(threadManagementFailure));
        if (shell !== null && shell.deletedAt === null) {
          yield* resolveRuntimeMode(parentProjection.thread.runtimeMode, shell.runtimeMode);
          yield* resolveInteractionMode(
            scope.coreProjectMain &&
              shell.projectId === parentProjection.thread.projectId &&
              isProjectWorker(parentProjection.thread.id, shell)
              ? "default"
              : parentProjection.thread.interactionMode,
            shell.interactionMode,
          );
        }
        const childThreadIds = yield* threadManagement
          .listAppOwnedChildThreadIds(threadId)
          .pipe(Effect.mapError(threadManagementFailure));
        for (const childThreadId of childThreadIds) {
          yield* assertStoppable(childThreadId);
        }
      });
      yield* assertStoppable(childThreadId);
      const parentTask = (yield* loadTasks(scope.thread.threadId, [input.taskId])).find(
        (task) => task.id === input.taskId && task.origin === "app_owned",
      );
      const disposeCompletionDelivery =
        parentTask?.completionDelivery?.state === "disposed"
          ? Effect.void
          : threadManagement
              .dispatch({
                type: "delegated_task.completion-delivery.dispose",
                commandId: stableCommandId({
                  scope,
                  requestKey: key,
                  operation: "cancel-task-completion-delivery",
                }),
                parentThreadId: scope.thread.threadId,
                taskId: input.taskId,
              })
              .pipe(
                Effect.asVoid,
                Effect.mapError((error) =>
                  failure(
                    "orchestration_error",
                    `Unable to dispose delegated task ${input.taskId} completion delivery: ${userFacingDispatchErrorMessage(error) ?? errorMessage(error)}`,
                  ),
                ),
              );
      const stopChild = Effect.gen(function* () {
        const commandId = stableCommandId({ scope, requestKey: key, operation: "cancel-task" });
        const reason = agentStopReason(input.reason);
        const command = {
          type: "thread.stop" as const,
          commandId,
          threadId: childThreadId,
          stopDelegatedTasks: false,
          reason,
        };
        yield* threadManagement
          .cancelDelegatedTask({
            parentThreadId: scope.thread.threadId,
            taskId: input.taskId,
            command,
            stopDescendants: (remoteDispatch) =>
              threadManagement.stopDelegatedTasks({
                threadId: childThreadId,
                commandId,
                reason,
                remoteDispatch,
              }),
          })
          .pipe(
            Effect.mapError((error) =>
              failure(
                "task_not_cancellable",
                `Unable to stop delegated task ${input.taskId}: ${userFacingDispatchErrorMessage(error) ?? errorMessage(error)}`,
              ),
            ),
          );
        const stopped = yield* threadManagement
          .getThreadRecords(childThreadId, ["runs"])
          .pipe(Effect.mapError(threadManagementFailure));
        for (const run of stopped.runs) {
          if (
            run.status !== "queued" ||
            (run.delegatedTaskId !== input.taskId && run.id !== current.childRunId)
          )
            continue;
          // Stop preserves the queue for Resume. Cancelling a task must also
          // remove that task's queued turn, including a previously held one.
          yield* threadManagement
            .dispatch({
              type: "queued-run.cancel",
              commandId: stableCommandId({
                scope,
                requestKey: key,
                operation: `cancel-task-queued-run:${run.id}`,
              }),
              threadId: childThreadId,
              runId: run.id,
            })
            .pipe(Effect.mapError(threadManagementFailure));
        }
      });
      // Checked above; a user raising one of these threads meanwhile is
      // caught again under that thread's lock, which leaves it running.
      const refused = yield* Ref.make<DispatchModeRefusal | undefined>(undefined);
      const stopWithinLimit = stopChild.pipe(
        Effect.provideService(DispatchModeLimit, {
          runtimeMode: parentProjection.thread.runtimeMode,
          interactionMode: parentProjection.thread.interactionMode,
          refused,
        }),
        Effect.catch((error) =>
          Effect.flatMap(Ref.get(refused), (refusal) =>
            Effect.fail(
              refusal === undefined
                ? error
                : failure(
                    refusal.mode === "runtime"
                      ? "runtime_mode_escalation_denied"
                      : "interaction_mode_escalation_denied",
                    `Thread ${refusal.threadId} now runs in ${refusal.runtimeMode}/${refusal.interactionMode} mode, above this thread's; its user changed it while the task was being cancelled.`,
                  ),
            ),
          ),
        ),
      );
      // A follow-up that lost its child run stays running on the parent, while its
      // status here comes from the child's last run. Stop on the parent cancels that task.
      const cancelOrphan = Effect.gen(function* () {
        if (parentTask?.runId == null || !isOrchestrationV2WorkActive(parentTask.status))
          return false;
        yield* threadManagement.dispatch({
          type: "subagent.stop",
          commandId: stableCommandId({
            scope,
            requestKey: key,
            operation: "cancel-task-orphan",
          }),
          threadId: scope.thread.threadId,
          runId: parentTask.runId,
          subagentId: parentTask.id,
        });
        const { subagents } = yield* threadManagement.getThreadRecords(
          scope.thread.threadId,
          ["subagents"],
          { subagentIds: [input.taskId] },
        );
        return subagents.some((task) => task.id === input.taskId && task.status === "cancelled");
      }).pipe(Effect.mapError(threadManagementFailure));
      if (isTerminalTaskStatus(current.status)) {
        // The child can still run work for another turn, so it is stopped either way.
        yield* stopWithinLimit;
        const cancelled = yield* cancelOrphan;
        yield* disposeCompletionDelivery;
        return {
          taskId: input.taskId,
          status: cancelled ? "cancelled" : current.status,
        } satisfies OrchestratorMcpTaskCancelResult;
      }
      const child = yield* loadThreadRecords(childThreadId, ["runs"]);
      if (
        current.workState !== "waiting_for_children" &&
        ThreadManagementService.latestActiveRun(child) === undefined &&
        !child.runs.some(
          (run) =>
            run.status === "queued" &&
            (run.delegatedTaskId === input.taskId || run.id === current.childRunId),
        )
      ) {
        if (yield* cancelOrphan) return { taskId: input.taskId, status: "cancelled" };
        return yield* failure(
          "task_not_cancellable",
          `Delegated task ${input.taskId} has no interruptible child run.`,
        );
      }
      yield* stopWithinLimit;
      yield* disposeCompletionDelivery.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestrator-mcp.cancel-task.delivery-dispose-failed", {
            taskId: input.taskId,
            cause,
          }),
        ),
      );
      return {
        taskId: input.taskId,
        status: "cancel_requested",
      };
    }),
    createThreads: Effect.fn("OrchestratorMcpService.createThreads")(
      function* (callerScope, input) {
        const { scope, parent } = yield* loadThreadCaller(callerScope, "create_threads");
        const parentRun = ThreadManagementService.latestActiveRun(parent);
        if (
          parentRun === undefined ||
          parentRun.rootNodeId === null ||
          parentRun.providerInstanceId !== scope.thread.providerInstanceId
        ) {
          return yield* failure(
            "parent_not_active",
            "Thread creation requires an active run owned by this MCP provider session.",
          );
        }
        const parentNodeId = parentRun.rootNodeId;
        const providers = yield* loadProviders;
        const key = yield* requestKey(input.clientRequestId);
        const created = yield* Effect.forEach(
          input.threads,
          (request, index) =>
            Effect.gen(function* () {
              const commandId = stableCommandId({
                scope,
                requestKey: key,
                operation: "create-thread",
                index,
              });
              const threadId = stableThreadId({
                scope,
                requestKey: key,
                index,
              });
              const isRetryOfAcceptedCreation = yield* threadManagement.hasReceipt(commandId);
              const committedThread = isRetryOfAcceptedCreation
                ? yield* threadManagement
                    .getThreadShell(threadId)
                    .pipe(Effect.mapError(threadManagementFailure))
                : null;
              const target = yield* resolveTargetRechecking({
                parent,
                target:
                  committedThread === null
                    ? request.target
                    : {
                        ...request.target,
                        providerInstanceId: committedThread.modelSelection.instanceId,
                      },
                providers,
                skipProjectEnablementFilter: isRetryOfAcceptedCreation,
              });
              const runtimeMode = yield* resolveRuntimeMode(
                parent.thread.runtimeMode,
                request.runtimeMode,
                target,
              );
              const interactionMode = yield* resolveInteractionMode(
                parent.thread.interactionMode,
                request.interactionMode,
              );
              yield* assertTargetEnabledForProject(parent, commandId, target);
              const title = threadTitle({
                parentTitle: parent.thread.title,
                prompt: request.prompt,
                title: request.title,
                index,
              });
              const initialMessage =
                request.prompt === undefined
                  ? undefined
                  : {
                      senderThreadId: scope.thread.threadId,
                      messageId: stableMessageId({
                        scope,
                        requestKey: key,
                        index,
                      }),
                      text: request.prompt,
                      attachments: [],
                    };
              const created = yield* threadManagement
                .dispatch({
                  type: "thread.create",
                  createdBy: "agent",
                  creationSource: "mcp",
                  commandId,
                  threadId,
                  projectId: parent.thread.projectId,
                  title,
                  modelSelection: target.modelSelection,
                  runtimeMode,
                  interactionMode,
                  branch: parent.thread.branch,
                  worktreePath: parent.thread.worktreePath,
                  ...(parent.thread.linkOrigin === undefined
                    ? {}
                    : { linkOrigin: parent.thread.linkOrigin }),
                  ...(initialMessage === undefined ? {} : { initialMessage }),
                })
                .pipe(
                  Effect.mapError((error) =>
                    failure(
                      "orchestration_error",
                      `Unable to create thread ${index + 1}: ${userFacingDispatchErrorMessage(error) ?? errorMessage(error)}`,
                    ),
                  ),
                );
              // A receipt can appear after target resolution; use the committed thread's selection.
              const resolvedModelSelection = (yield* threadManagement
                .getThreadRecords(threadId, [])
                .pipe(Effect.mapError(threadManagementFailure))).thread.modelSelection;
              // A replayed creation that carried no prompt has no run yet.
              if (
                initialMessage !== undefined &&
                !created.storedEvents.some(({ event }) => event.type === "run.created")
              ) {
                yield* threadManagement
                  .dispatch({
                    ...initialMessage,
                    type: "message.dispatch",
                    createdBy: "agent",
                    creationSource: "mcp",
                    commandId: stableCommandId({
                      scope,
                      requestKey: key,
                      operation: "dispatch-thread",
                      index,
                    }),
                    threadId,
                    modelSelection: resolvedModelSelection,
                    dispatchMode: { type: "start_immediately" },
                  })
                  .pipe(
                    Effect.mapError((error) =>
                      error._tag === "ThreadManagementProviderInstanceDisabledError"
                        ? threadManagementFailure(error)
                        : failure(
                            "orchestration_error",
                            `Unable to start thread ${index + 1}: ${userFacingDispatchErrorMessage(error) ?? errorMessage(error)}`,
                          ),
                    ),
                  );
              }
              const projection = yield* loadThreadRecords(threadId, ["runs"]);
              const run = projection.runs.at(-1);
              yield* threadManagement
                .dispatch({
                  type: "thread.created.record",
                  commandId: stableCommandId({
                    scope,
                    requestKey: key,
                    operation: "record-created-thread",
                    index,
                  }),
                  parentThreadId: scope.thread.threadId,
                  parentRunId: parentRun.id,
                  parentNodeId,
                  targetThreadId: threadId,
                  targetRunId: run?.id ?? null,
                })
                .pipe(
                  Effect.mapError((error) =>
                    failure(
                      "orchestration_error",
                      `Unable to record thread ${index + 1} in the parent timeline: ${userFacingDispatchErrorMessage(error) ?? errorMessage(error)}`,
                    ),
                  ),
                );
              return {
                threadId,
                link: formatThreadLink(
                  { environmentId: scope.environmentId, threadId },
                  projection.thread.title,
                ),
                runId: run?.id ?? null,
                status: run?.status ?? "idle",
                title: projection.thread.title,
                createdBy: projection.thread.createdBy,
                creationSource: projection.thread.creationSource,
                providerInstanceId: resolvedModelSelection.instanceId,
                model: resolvedModelSelection.model,
              } satisfies OrchestratorMcpCreatedThread;
            }),
          { concurrency: 1 },
        );
        return { threads: created };
      },
    ),
    listThreads: Effect.fn("OrchestratorMcpService.listThreads")(function* (scope, input) {
      const { parent } = yield* loadCaller(scope, []);
      if (
        scope.coreProjectMain &&
        (!parent ||
          input.allProjects ||
          (input.projectId !== undefined && input.projectId !== parent.thread.projectId))
      )
        return yield* failure("capability_denied", "项目负责人只能查找当前项目的子对话。");
      const projectId = input.allProjects
        ? null
        : yield* resolveProjectTarget(
            parent,
            input.projectId,
            "Pass projectId, or allProjects: true for every project. This MCP client is not running inside a T3 thread.",
          );
      if (!input.allProjects && input.projectId !== undefined) {
        yield* requireProject(input.projectId);
      }
      const listFailure = (error: unknown) =>
        failure("orchestration_error", `Unable to list threads: ${errorMessage(error)}`);
      const projectThreads = yield* threadManagement
        .listProjectThreads({
          projectId: projectId ?? undefined,
          includeSubagents: input.includeSubagents !== false,
        })
        .pipe(Effect.mapError(listFailure));
      const nowMs = yield* Clock.currentTimeMillis;
      // An empty list is no filter: clients that fill every optional field send `[]`.
      const statuses =
        input.statuses === undefined || input.statuses.length === 0
          ? null
          : new Set(input.statuses);
      const titleContains = input.titleContains?.toLocaleLowerCase();
      const candidates = projectThreads
        .filter(
          (t) =>
            !scope.coreProjectMain ||
            (parent &&
              t.projectId === parent.thread.projectId &&
              !t.lineage.sideChat &&
              isProjectWorker(parent.thread.id, t)),
        )
        .filter(
          (thread) =>
            input.settled === undefined || threadSettlement(thread).settled === input.settled,
        )
        .filter(
          (thread) =>
            titleContains === undefined || thread.title.toLocaleLowerCase().includes(titleContains),
        )
        // Only a snooze that ends later can hold, so the rest skip building a shell.
        .filter(
          (thread) =>
            input.snoozed !== true ||
            (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs),
        );
      // Shells are the costly part, so build them only for the threads the page needs.
      const shellsOf = (threads: ReadonlyArray<{ readonly id: ThreadId }>) =>
        threads.length === 0
          ? Effect.succeed([])
          : threadManagement
              .getShellSnapshot({ location: "active", threadIds: threads.map(({ id }) => id) })
              .pipe(
                Effect.map((snapshot) => {
                  const shellsById = new Map(snapshot.threads.map((shell) => [shell.id, shell]));
                  return threads.flatMap(({ id }) => shellsById.get(id) ?? []);
                }),
                Effect.mapError(listFailure),
              );
      const cursor = input.cursor ?? 0;
      const limit = input.limit ?? DEFAULT_THREAD_LIST_LIMIT;
      let page: ReadonlyArray<OrchestrationV2ThreadShell>;
      let total: number;
      if (statuses === null && input.snoozed === undefined) {
        total = candidates.length;
        page = yield* shellsOf(candidates.slice(cursor, cursor + limit));
      } else {
        // Status and snooze state are derived from the shell.
        const filtered = (yield* shellsOf(candidates))
          .filter((thread) => statuses === null || statuses.has(listedThreadStatus(thread)))
          .filter(
            (thread) => input.snoozed === undefined || isSnoozed(thread, nowMs) === input.snoozed,
          );
        total = filtered.length;
        page = filtered.slice(cursor, cursor + limit);
      }
      const nextCursor = cursor + limit < total ? cursor + limit : null;
      const core =
        scope.coreProjectMain && parent && page.length
          ? yield* Effect.serviceOption(CoreProjects)
          : Option.none();
      const profiles =
        parent && Option.isSome(core)
          ? yield* core.value
              .workerProfiles(
                parent.thread.id,
                page.map((thread) => thread.id),
              )
              .pipe(Effect.orElseSucceed(() => undefined))
          : undefined;
      return {
        projectId,
        currentThreadId: parent?.thread.id ?? null,
        threads: page.map((shell) => {
          const item = listItemFromShell(scope, shell, nowMs);
          const workerProfile = profiles?.get(shell.id);
          return workerProfile ? { ...item, workerProfile } : item;
        }),
        nextCursor,
        total,
      } satisfies OrchestratorMcpThreadListResult;
    }),
    readThread: Effect.fn("OrchestratorMcpService.readThread")(function* (scope, input) {
      const { parent, target, shell } = yield* loadReadableThread(scope, input.threadId);
      const view = input.view ?? "messages";
      const limit = input.limit ?? DEFAULT_THREAD_READ_LIMIT;
      const maxChars = input.maxCharsPerItem ?? DEFAULT_THREAD_ITEM_MAX_CHARS;
      // Client callers (the CLI, older linked environments) page forward from a cursorless read.
      const newestFirst =
        input.beforePosition !== undefined ||
        (input.afterPosition === undefined && scope.thread !== undefined);
      const timeline = yield* threadManagement
        .getTimelinePage(input.threadId, {
          ...(input.afterPosition === undefined ? {} : { afterPosition: input.afterPosition }),
          ...(newestFirst
            ? { beforePosition: input.beforePosition ?? Number.POSITIVE_INFINITY }
            : {}),
          limit,
          view,
          ...(input.itemId === undefined ? {} : { itemId: input.itemId }),
        })
        .pipe(Effect.mapError(threadManagementFailure));
      const messageIdsByThread = new Map<ThreadId, Array<MessageId>>();
      for (const row of timeline.items) {
        if (row.item.type !== "user_message" && row.item.type !== "assistant_message") continue;
        const ids = messageIdsByThread.get(row.sourceThreadId) ?? [];
        ids.push(row.item.messageId);
        messageIdsByThread.set(row.sourceThreadId, ids);
      }
      const sourceMessages = yield* Effect.forEach(
        [...messageIdsByThread],
        ([threadId, messageIds]) =>
          threadManagement.getThreadRecords(threadId, ["messages"], { messageIds }).pipe(
            Effect.map((records) => [threadId, records.messages] as const),
            Effect.mapError(threadManagementFailure),
          ),
        { concurrency: 1 },
      );
      const messagesByThreadId = new Map(sourceMessages);
      const thread = threadDetail(
        scope,
        target,
        timeline.totalItems,
        shell,
        yield* Clock.currentTimeMillis,
        input.afterPosition === undefined &&
          input.beforePosition === undefined &&
          input.itemId === undefined,
      );
      const recentRuns = target.runs
        .toSorted((left, right) => right.ordinal - left.ordinal)
        .slice(0, input.runLimit ?? DEFAULT_THREAD_RUN_LIMIT)
        .map((run) => threadRun(target, run));
      const { items, start } = timelineItemsWithinBudget(
        { thread, recentRuns, nextPosition: null, hasMore: false, earlierPosition: null },
        timeline.items.map((row) => ({
          row,
          maxChars,
          messagesByThreadId,
          ...(input.itemId === undefined ? {} : { textOffset: input.textOffset ?? 0 }),
        })),
        newestFirst,
      );
      const page = timeline.items.slice(start, start + items.length);
      const returnedRunIds = new Set(
        page.filter((row) => row.sourceThreadId === target.thread.id).map((row) => row.item.runId),
      );
      const tasks =
        parent === undefined
          ? []
          : directAppOwnedChildTasks(
              {
                thread: parent.thread,
                subagents: yield* loadTasks(
                  parent.thread.id,
                  directChildTaskIds(target, returnedRunIds),
                ),
              },
              target,
              returnedRunIds,
            );
      // A read past the end of an item's text shows the agent nothing to acknowledge.
      const readPastEnd = (input.textOffset ?? 0) > 0 && items.every((item) => !item.text);
      if (parent !== undefined && scope.thread !== undefined && tasks.length > 0 && !readPastEnd) {
        for (const task of tasks) {
          const transfer = taskResultTransfer(parent.thread.id, target, task);
          const resultRunId = transfer?.sourcePoint.runId ?? delegatedTaskRun(target, task)?.id;
          const resultRunIds = resultRunId === undefined ? [] : [resultRunId];
          const resultRecords = yield* threadManagement
            .getThreadRecords(target.thread.id, ["messages", "turnItems"], {
              messageRoles: ["assistant"],
              messageRunIds: resultRunIds,
              turnItemRunIds: resultRunIds,
              turnItemTypes: ["assistant_message", "error"],
            })
            .pipe(Effect.mapError(threadManagementFailure));
          if (
            pageIncludesTerminalTaskResult({
              parentThreadId: parent.thread.id,
              items,
              task,
              target: { ...target, ...resultRecords },
            })
          ) {
            yield* readTask(
              scope as McpThreadInvocationScope,
              task.id,
              false,
              true,
              "thread-read-acknowledge",
            );
          }
        }
      }
      return {
        thread,
        recentRuns,
        items,
        nextPosition: items.at(-1)?.position ?? null,
        hasMore: timeline.hasMore || (!newestFirst && items.length < timeline.items.length),
        earlierPosition: timeline.hasEarlier || start > 0 ? (items[0]?.position ?? null) : null,
      } satisfies OrchestratorMcpThreadReadResult;
    }),
    sendToThread: Effect.fn("OrchestratorMcpService.sendToThread")(function* (scope, input) {
      const { parent, limits, target } = yield* loadScopedThread(scope, input.threadId, ["runs"]);
      yield* assertLiveCallerForOtherThread(scope, parent, target);
      yield* assertTargetWithinLimits(limits, target.thread);

      const mode = input.mode ?? "auto";
      const key = yield* requestKey(input.clientRequestId);
      const messageId = stableOperationMessageId({
        scope,
        requestKey: key,
        operation: "thread-send",
      });
      const commandId = stableCommandId({ scope, requestKey: key, operation: "thread-send" });
      const ownerRun = parent && ThreadManagementService.latestActiveRun(parent);
      if (input.projectTaskThreadId && input.newProjectTaskTitle) {
        return yield* failure("invalid_request", "请选择已有任务或创建新任务，不能同时指定。");
      }
      if (
        (input.projectTaskThreadId || input.newProjectTaskTitle) &&
        (!scope.coreProjectMain || !parent || !ownerRun)
      ) {
        return yield* failure("invalid_request", "只有项目主对话可以指定本次派单的任务归属。");
      }
      const assignments =
        parent && scope.coreProjectMain
          ? (yield* threadManagement
              .getThreadRecords(
                parent.thread.id,
                ["subagents"],
                input.projectTaskThreadId
                  ? undefined
                  : {
                      subagentChildThreadIds: [input.threadId],
                    },
              )
              .pipe(Effect.mapError(threadManagementFailure))).subagents
          : [];
      const projectAssignments = assignments.filter(
        (task) => task.origin === "app_owned" && !task.remoteChild && task.childThreadId,
      );
      const requestedTask = dispatchTaskKey(input.projectTaskThreadId);
      const reference = requestedTask
        ? resolveProjectCardReference(projectAssignments, requestedTask)
        : undefined;
      if (reference?.ambiguous)
        return yield* failure(
          "invalid_request",
          "该执行者参与过多项任务，请指定任务卡的 projectTaskThreadId。",
        );
      const matched = reference?.matched;
      const core = yield* Effect.serviceOption(CoreProjects);
      const lookup = (card: string | undefined, node?: string, targetCard = false) =>
        parent && scope.coreProjectMain && Option.isSome(core)
          ? core.value
              .timelineReference(
                { projectId: parent.thread.projectId, rootThreadId: parent.thread.id },
                card,
                node,
                targetCard && ownerRun?.userMessageId
                  ? { runId: ownerRun.id, messageId: ownerRun.userMessageId }
                  : undefined,
              )
              .pipe(Effect.mapError((e) => failure("invalid_request", e.message)))
          : Effect.succeed(null);
      const registered =
        requestedTask && !matched ? yield* lookup("task:" + requestedTask, undefined, true) : null;
      const source =
        input.sourceCardId || input.sourceNodeId
          ? yield* lookup(input.sourceCardId, input.sourceNodeId)
          : null;
      if ((input.sourceCardId || input.sourceNodeId) && !source)
        return yield* failure("invalid_request", "找不到来源任务或交付节点。");
      if (requestedTask && !matched && !registered)
        return yield* failure("invalid_request", "目标任务不属于本项目。");
      const latestRun =
        parent && scope.coreProjectMain
          ? (yield* threadManagement
              .getThreadRecords(input.threadId, ["runs"], {
                runStatuses: ["running", "queued"],
                includeLatestRun: true,
              })
              .pipe(Effect.mapError(threadManagementFailure))).runs.toSorted(
              (a, b) => b.ordinal - a.ordinal,
            )[0]
          : undefined;
      const previous =
        assignments.find((task) => task.id === latestRun?.delegatedTaskId) ??
        latestCoreTaskForOwner(assignments, input.threadId);
      const projectTaskThreadId =
        input.newProjectTaskTitle && ownerRun
          ? newProjectTaskId(commandId)
          : (matched?.projectTaskThreadId ?? requestedTask ?? previous?.projectTaskThreadId);
      let steering = false;
      const projectTaskTitle =
        input.newProjectTaskTitle ??
        registered?.title ??
        projectAssignments.find(
          (task) => task.projectTaskThreadId === projectTaskThreadId && task.projectTaskTitle,
        )?.projectTaskTitle ??
        matched?.projectTaskTitle ??
        (previous?.projectTaskThreadId === projectTaskThreadId
          ? previous?.projectTaskTitle
          : undefined);
      if (
        scope.coreProjectMain &&
        parent &&
        ownerRun &&
        !(yield* threadManagement.hasReceipt(commandId))
      ) {
        if (!input.projectTaskThreadId && !input.newProjectTaskTitle) {
          const choices = new Map<ThreadId, string>();
          for (const task of projectAssignments) {
            if (task.childThreadId !== input.threadId || task.status === "cancelled") continue;
            const id = task.projectTaskThreadId ?? input.threadId;
            if (!choices.has(id) || task.projectTaskTitle)
              choices.set(id, task.projectTaskTitle ?? task.title ?? id);
          }
          if (choices.size > 1) {
            const labels = [...choices].slice(0, 8).map(([id, title]) => `${title} (${id})`);
            return yield* failure(
              "invalid_request",
              `该子对话参与过多项任务。请指定 projectTaskThreadId，或用 newProjectTaskTitle 新建任务。已有任务：${labels.join("、")}`,
            );
          }
        }
        if (
          ownerRun.projectGoalAtStart &&
          (ownerRun.projectGoalAtStart !== parent.thread.managedGoal?.objective ||
            parent.thread.managedGoal.status !== "active")
        )
          return yield* failure("invalid_request", "本轮目标已更换或清除。");
        if (parent.thread.managedGoal?.status === "paused")
          return yield* failure("invalid_request", "项目目标已暂停，请等待用户恢复或更换目标。");
        const gate = yield* Effect.serviceOption(CoreProjects);
        if (Option.isSome(gate)) {
          const context = yield* gate.value
            .taskRouting(parent.thread.id, ownerRun.id)
            .pipe(Effect.mapError((error) => failure("orchestration_error", error.message)));
          const issue = coreTaskSendIssue(context, input.threadId);
          if (issue && !input.projectTaskThreadId && !input.newProjectTaskTitle)
            return yield* failure("invalid_request", issue);
          steering = !!context?.steering && context.owners.length > 0;
          if (steering && input.freshContext)
            return yield* failure(
              "invalid_request",
              "引导续办需要保留负责人已有的上下文。如需新会话，请另开子对话或等当前轮结束后排队。",
            );
        }
      }
      const projectSend =
        scope.coreProjectMain &&
        ownerRun &&
        parent &&
        projectTaskThreadId &&
        isProjectWorker(parent.thread.id, target.thread);
      if (projectSend && (mode === "steer" || mode === "restart") && input.freshContext)
        return yield* failure(
          "invalid_request",
          "新会话不能引导或重启当前轮，请用 queue 排队或新建子对话。",
        );
      const result = yield* threadManagement
        .sendToThread({
          projectId: target.thread.projectId,
          commandId,
          threadId: input.threadId,
          ...(parent === undefined ? {} : { senderThreadId: parent.thread.id }),
          ...(input.continueDispatch ? { continueDispatch: true } : {}),
          ...(projectTaskThreadId ? { projectTaskThreadId } : {}),
          ...(projectTaskTitle ? { projectTaskTitle } : {}),
          ...(scope.coreProjectMain && ownerRun && projectTaskThreadId && input.stageTitle
            ? { stageTitle: input.stageTitle }
            : {}),
          // A linked environment's agent has no thread here; the link names it.
          ...(parent === undefined && scope.client?.senderThread !== undefined
            ? { linkedSender: scope.client.senderThread }
            : {}),
          messageId,
          ...(input.sourceCardId ? { sourceCardId: input.sourceCardId } : {}),
          ...(input.sourceNodeId ? { sourceNodeId: input.sourceNodeId } : {}),
          text: source
            ? input.message + "\n来源 " + source.title + "\n" + source.summary
            : input.message,
          attachments: [],
          mode,
          ...(projectSend
            ? {
                projectHandoff: {
                  reuseReason: input.reuseReason,
                  steering: steering || mode === "steer" || mode === "restart",
                },
              }
            : {}),
          ...(input.freshContext !== undefined ? { freshContext: input.freshContext } : {}),
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(
          Effect.mapError((error) =>
            isThreadManagementError(error)
              ? threadManagementFailure(error)
              : failure(
                  "orchestration_error",
                  `Unable to send to thread ${input.threadId}: ${userFacingDispatchErrorMessage(error) ?? errorMessage(error)}`,
                ),
          ),
        );
      const manager =
        parent &&
        target.thread.lineage.parentThreadId === parent.thread.id &&
        target.thread.lineage.relationshipToParent === "subagent" &&
        (yield* serverSettings.getSettings.pipe(
          Effect.mapError(() => failure("orchestration_error", "无法读取项目设置。")),
        )).projectCoordinators[parent.thread.projectId];
      const handingOff =
        !input.continueDispatch &&
        manager &&
        manager.enabled &&
        (manager.rootThreadId === parent?.thread.id ||
          (parent !== undefined &&
            coreTaskRole(manager.rootThreadId, parent.thread) === "manager"));
      if (handingOff && parent && ownerRun) yield* waitForManagerYield(parent.thread, ownerRun.id);
      return {
        threadId: input.threadId,
        link: threadLinkFor(scope, input.threadId, target.thread.title),
        ...(result.run.projectTaskThreadId
          ? { projectTaskThreadId: result.run.projectTaskThreadId }
          : {}),
        messageId,
        runId: result.run.id,
        ...(result.run.delegatedTaskId === undefined ? {} : { taskId: result.run.delegatedTaskId }),
        status: result.run.status,
        ...(result.run.projectDispatch
          ? {
              cardSwitch: result.run.projectDispatch.previousTaskId !== undefined,
              historyMode: result.run.projectDispatch.historyMode,
            }
          : {}),
        delivery: result.delivery,
        ...(handingOff ? { next: CORE_MANAGER_HANDOFF_NEXT } : {}),
      } satisfies OrchestratorMcpThreadSendResult;
    }),
    waitForThread: Effect.fn("OrchestratorMcpService.waitForThread")(function* (scope, input) {
      const { parent, target } = yield* loadScopedThread(scope, input.threadId, []);
      const result = yield* threadManagement
        .waitForThread({
          projectId: target.thread.projectId,
          threadId: input.threadId,
          ...(input.runId === undefined ? {} : { runId: input.runId }),
          timeoutMs: Math.min(
            MAX_WAIT_TIMEOUT_MS,
            Math.max(1, input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS),
          ),
          ...(input.untilDelegatedWorkSettled === true ? { untilDelegatedWorkSettled: true } : {}),
        })
        .pipe(Effect.mapError(threadManagementFailure));
      const status = result.run === null ? "idle" : runOutcome(result.run);
      const taskId = result.run?.delegatedTaskId;
      const ownedTask =
        result.timedOut &&
        status !== "waiting" &&
        parent !== undefined &&
        taskId !== undefined &&
        (yield* loadTasks(parent.thread.id, [taskId])).some(
          (task) =>
            task.id === taskId &&
            task.origin === "app_owned" &&
            task.threadId === parent.thread.id &&
            task.childThreadId === input.threadId &&
            task.completionDelivery?.state !== "disposed",
        );
      // A child waiting on a question or approval needs an answer, not a wake.
      const childRequests = ownedTask
        ? (yield* threadManagement
            .getThreadRecords(input.threadId, ["runtimeRequests"])
            .pipe(Effect.mapError(threadManagementFailure))).runtimeRequests
        : [];
      const wakesCaller =
        ownedTask && !childRequests.some((request) => request.status === "pending");
      return {
        threadId: input.threadId,
        runId: result.run?.id ?? null,
        status,
        timedOut: result.timedOut,
        ...(wakesCaller ? { next: ORCHESTRATOR_MCP_RUNNING_TASK_NEXT } : {}),
        ...(result.resultRun === undefined
          ? {}
          : {
              resultRun: { runId: result.resultRun.id, status: runOutcome(result.resultRun) },
            }),
      } satisfies OrchestratorMcpThreadWaitResult;
    }),
    interruptThread: Effect.fn("OrchestratorMcpService.interruptThread")(function* (scope, input) {
      const { parent, limits, target } = yield* loadScopedThread(scope, input.threadId, ["runs"]);
      yield* assertLiveCallerForOtherThread(scope, parent, target);
      yield* assertTargetWithinLimits(limits, target.thread);
      const key = yield* requestKey(input.clientRequestId);
      // A peer from before `stop` drops it when decoding, so it interrupts
      // the run instead, as this call did then.
      if (input.stop === true) {
        const commandId = stableCommandId({ scope, requestKey: key, operation: "thread-stop" });
        const reason = agentStopReason(input.reason);
        // The cause goes to the log; the caller learns only that the stop failed.
        const stopFailed = (error: unknown) =>
          Effect.logWarning("orchestrator-mcp.thread-stop-failed", {
            threadId: input.threadId,
            error,
          }).pipe(
            Effect.andThen(
              Effect.fail(
                failure("orchestration_error", `Unable to stop thread ${input.threadId}.`),
              ),
            ),
          );
        const stopped = yield* threadManagement
          .dispatch({
            type: "thread.stop",
            commandId,
            threadId: input.threadId,
            reason,
          })
          .pipe(Effect.catch(stopFailed));
        // A retry with the same clientRequestId repeats only the stops that failed.
        yield* threadManagement
          .stopDelegatedTasks({ threadId: input.threadId, commandId, reason })
          .pipe(Effect.catch(stopFailed));
        // The run this stop interrupted, from its own events, so a retry
        // reports the same run even if another has started since. Stop also
        // holds queued runs and marks runs it could not interrupt, with no
        // provider turn; neither is the run it interrupted.
        const interrupted = stopped.storedEvents.find(
          ({ event }) =>
            (event.type === "run.updated" && event.payload.status === "interrupted") ||
            (event.type === "turn-item.updated" &&
              event.payload.type === "run_interrupt_request" &&
              event.payload.providerTurnId !== null),
        )?.event.runId;
        return {
          threadId: input.threadId,
          runId: interrupted ?? null,
          status: interrupted === undefined ? "no_active_run" : "interrupt_requested",
        } satisfies OrchestratorMcpThreadInterruptResult;
      }
      const result = yield* threadManagement
        .interruptThread({
          projectId: target.thread.projectId,
          commandId: stableCommandId({
            scope,
            requestKey: key,
            operation: "thread-interrupt",
          }),
          threadId: input.threadId,
          ...(input.runId === undefined ? {} : { runId: input.runId }),
          reason: agentStopReason(input.reason),
        })
        .pipe(
          Effect.mapError((error) =>
            isThreadManagementError(error)
              ? threadManagementFailure(error)
              : failure(
                  "orchestration_error",
                  `Unable to interrupt thread ${input.threadId}: ${userFacingDispatchErrorMessage(error) ?? errorMessage(error)}`,
                ),
          ),
        );
      if (result.type === "no_active_run") {
        return {
          threadId: input.threadId,
          runId: null,
          status: "no_active_run",
        } satisfies OrchestratorMcpThreadInterruptResult;
      }
      return {
        threadId: input.threadId,
        runId: result.run.id,
        status: result.type === "already_terminal" ? result.run.status : "interrupt_requested",
      } satisfies OrchestratorMcpThreadInterruptResult;
    }),
  });
});

export const layer: Layer.Layer<
  OrchestratorMcpService,
  never,
  | SecureRandom.SecureRandom
  | ThreadManagementService.ThreadManagementService
  | ThreadLaunchService.ThreadLaunchService
  | GitVcsDriver.GitVcsDriver
  | ProviderRegistry.ProviderRegistry
  | ProviderAdapterRegistry.ProviderAdapterRegistryV2
  | ScheduledTaskService.ScheduledTaskService
  | ProjectService.ProjectService
  | SecretRequests.SecretRequests
  | ServerSettings.ServerSettingsService
  | RemoteDelegation.RemoteDelegation
> = Layer.effect(OrchestratorMcpService, make);
