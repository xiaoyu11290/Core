// @effect-diagnostics nodeBuiltinImport:off - SHA-256 keeps isolated runtime session IDs stable and bounded.
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ProviderAdapterRegistryV2 } from "./ProviderAdapterRegistry.ts";
import { projectWorkerCatalog, runModelDisabled } from "./projectWorkerCatalog.ts";
import { isDirectProjectDiscussion } from "@t3tools/shared/coreProjectMemory";
import { CHAT_CHART_HINT, requestsInlineVisual } from "@t3tools/shared/chatChart";
import { coreTaskRoutingBrief } from "./CoreTaskRouting.ts";
import { isCoreSlashCommand, isCoreTodoOnly } from "@t3tools/shared/coreProjectRole";
import { codexPluginInputs } from "@t3tools/shared/codexPluginMentions";
import {
  prepareProjectIndex,
  projectWorkerRoster,
  workerNoteDirectory,
  workerReportInScope,
  projectTaskBrief,
  projectMainRequest,
  projectTurnText,
  type ProjectMemoryReceipt,
} from "./projectCoordinator.ts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  projectComposerContextForProvider,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import {
  CommandId,
  ProviderSessionId,
  type OrchestrationV2ProviderFailure,
  latestProviderTurnForAttempt,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ContextHandoff,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2TurnItem,
  isCompactionCommandMessage,
  coreTaskRole,
  isProjectWorker,
  isIndependentProjectTaskId,
  usesCoreChildMode,
  isCoreProjectModeCommand,
  isProjectTaskBranch,
  parseGoalCommand,
  RunId,
  RunAttemptId,
  NodeId,
  ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as NodeCrypto from "node:crypto";
import * as ServerConfig from "../config.ts";
import {
  CLAUDE_PROVIDER,
  CLAUDE_QUERY_ENDED_BEFORE_TURN_DETAIL,
} from "./Adapters/ClaudeAdapterV2.ts";
import { withTurnStartReservation, withWorkspaceLease } from "../workspace/workspaceLease.ts";
import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderAuthService from "../provider/ProviderAuthService.ts";
import * as ProviderAccountService from "../provider/accounts/ProviderAccountService.ts";
import {
  accountContinuationCommand,
  classifyAccountFailure,
  exhaustedWindow,
} from "../provider/accounts/ProviderAccountFailover.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeRestoreMissingWorktree } from "../workspace/restoreMissingWorktree.ts";
import * as EventSink from "./EventSink.ts";
import * as ProviderUsageAnalytics from "../telemetry/ProviderUsageAnalytics.ts";
import * as ContextHandoffService from "./ContextHandoffService.ts";
import { isActiveRun } from "./CommandPolicy.ts";
import {
  DEFAULT_HANDOFF_TOKEN_CAP,
  handoffTokenCapConfig,
  handoffBudget,
  attachmentTokenAllowance,
  estimateTextTokens,
  contextUsageForHandoff,
  historicalMessage,
  latestNativeContextUsage,
} from "@t3tools/provider-core/server/handoffBudget";
import { deliverContextHandoffs, withInlineContext } from "./ContextHandoffDelivery.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProjectionStore from "./ProjectionStore.ts";
import { resolveManualContinuation } from "@t3tools/shared/manualContinuation";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import {
  ContextHandoffBackgroundWorkError,
  knownProviderFailureMessage,
  makeProviderFailure,
} from "@t3tools/provider-core/server/failure";
import * as RunExecutionService from "./RunExecutionService.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";
import {
  isRestartNoteContinuation,
  pendingRestartCancelledBackgroundWork,
  restartCancelledBackgroundWorkNote,
} from "./RestartBackgroundNote.ts";

export class ProviderTurnStartError extends Schema.TaggedError<ProviderTurnStartError>()(
  "ProviderTurnStartError",
  {
    runId: RunId,
    cause: Schema.optional(Schema.Defect()),
    attemptId: Schema.optional(RunAttemptId),
    rootNodeId: Schema.optional(NodeId),
  },
) {}

/** Runs that ended without completing: their provider turn may still project as running. */
const NON_COMPLETING_TERMINAL_RUN_STATUSES: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "failed",
  "interrupted",
  "cancelled",
  "rolled_back",
]);

export const isProviderTurnStartError = Schema.is(ProviderTurnStartError);
const isProviderAdapterProtocolError = Schema.is(ProviderAdapter.ProviderAdapterProtocolError);
const isProviderAdapterOpenSessionError = Schema.is(
  ProviderAdapter.ProviderAdapterOpenSessionError,
);

/**
 * Claude refuses these before it reads the prompt: replacing a process running background work,
 * launch arguments whose appended system prompt or settings cannot be read, or MCP registration
 * that never answers while the query opens. A query that ends before the turn attaches (such as a
 * rejected resume point) never received the prompt either.
 */
const PROMPT_REFUSAL_TAGS = [
  "ClaudeBackgroundWorkBlocksQueryReplacementError",
  "ClaudeAppendSystemPromptFileError",
  "ClaudeAppendSystemPromptMissingValueError",
  "ClaudeSettingsLaunchArgError",
  "ClaudeMcpRegistrationTimeoutError",
] as const;

const refusedBeforePrompt = (error: unknown): boolean =>
  PROMPT_REFUSAL_TAGS.some((tag) => Predicate.isTagged(error, tag)) ||
  (isProviderAdapterProtocolError(error) &&
    error.driver === CLAUDE_PROVIDER &&
    error.detail === CLAUDE_QUERY_ENDED_BEFORE_TURN_DETAIL) ||
  (Predicate.hasProperty(error, "cause") && refusedBeforePrompt(error.cause));

/** Missing execution records cannot be repaired by retrying a start. */
export class ProviderTurnStartRunStateMissingError extends Schema.TaggedError<ProviderTurnStartRunStateMissingError>()(
  "ProviderTurnStartRunStateMissingError",
  {
    runId: RunId,
  },
) {}

export const isProviderTurnStartRunStateMissingError = Schema.is(
  ProviderTurnStartRunStateMissingError,
);

const START_GAVE_UP_MESSAGE =
  "Core could not start this turn. Send the message again; if it keeps failing, check the server logs.";

const startFailureMessage = (error: Error): string => {
  const nestedCause = "cause" in error ? error.cause : undefined;
  return (
    knownProviderFailureMessage(error) ??
    (nestedCause instanceof Error
      ? nestedCause.message
      : typeof nestedCause === "string"
        ? nestedCause
        : error.message)
  );
};

export interface ProviderTurnStartServiceV2Shape {
  readonly start: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly willRetry?: boolean;
  }) => Effect.Effect<void, ProviderTurnStartError>;
  readonly failStartingRun: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly attemptId: RunAttemptId;
    readonly rootNodeId: NodeId;
  }) => Effect.Effect<void, ProviderTurnStartError | ProviderTurnStartRunStateMissingError>;
}

export class ProviderTurnStartServiceV2 extends Context.Service<
  ProviderTurnStartServiceV2,
  ProviderTurnStartServiceV2Shape
>()("t3/orchestration-v2/ProviderTurnStartService/ProviderTurnStartServiceV2") {}

export const layer: Layer.Layer<
  ProviderTurnStartServiceV2,
  never,
  | ProviderRegistry
  | ProviderAdapterRegistryV2
  | EventSink.EventSinkV2
  | ContextHandoffService.ContextHandoffServiceV2
  | IdAllocator.IdAllocatorV2
  | FileSystem.FileSystem
  | Path.Path
  | ServerConfig.ServerConfig
  | ServerSettings.ServerSettingsService
  | GitWorkflowService.GitWorkflowService
  | ProjectService.ProjectService
  | ProviderAuthService.ProviderAuthService
  | ProjectionStore.ProjectionStoreV2
  | ProviderSessionManager.ProviderSessionManagerV2
  | RunExecutionService.RunExecutionServiceV2
  | RuntimePolicy.RuntimePolicyV2
  | TurnItemPositionStore.TurnItemPositionStoreV2
> = Layer.effect(
  ProviderTurnStartServiceV2,
  Effect.gen(function* () {
    const providerRegistry = yield* ProviderRegistry;
    const providerAdapters = yield* ProviderAdapterRegistryV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const turnAnalytics = yield* ProviderUsageAnalytics.ProviderTurnAnalytics;
    const contextHandoffService = yield* ContextHandoffService.ContextHandoffServiceV2;
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const projects = yield* ProjectService.ProjectService;
    const providerAuth = yield* ProviderAuthService.ProviderAuthService;
    const providerAccountsOpt = yield* Effect.serviceOption(
      ProviderAccountService.ProviderAccountService,
    );
    const threadManagement = Option.getOrUndefined(
      yield* Effect.serviceOption(ThreadManagement.ThreadManagementService),
    );
    const accountService = Option.getOrUndefined(providerAccountsOpt);
    const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
    const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const managedMcp = Option.getOrUndefined(yield* Effect.serviceOption(McpProviderSessions));
    const runExecution = yield* RunExecutionService.RunExecutionServiceV2;
    const runtimePolicy = yield* RuntimePolicy.RuntimePolicyV2;
    const coordinatorSettings = yield* ServerSettings.ServerSettingsService;
    const acceptedProjectIndexes = new Map<
      string,
      {
        memory?: ProjectMemoryReceipt;
        directoryContent?: string;
        taskScope: string | null;
        taskContext?: string;
      }
    >();
    const restoreMissingWorktree = yield* makeRestoreMissingWorktree;
    const turnItemPositions = yield* TurnItemPositionStore.TurnItemPositionStoreV2;

    // Build draining callbacks outside startup scope so they cannot retain full thread history.
    const makeRunControls = (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly attemptId: OrchestrationV2RunAttempt["id"];
      readonly providerThreadId: OrchestrationV2ProviderThread["id"];
      readonly runOrdinal: number;
      readonly worktreePath: string | null;
      readonly inheritedBackgroundTurnItems: ReturnType<
        typeof RunExecutionService.selectInheritedBackgroundTurnItems
      >;
    }) => {
      const isCurrentAttemptIn = (statuses: ReadonlyArray<OrchestrationV2Run["status"]>) =>
        projectionStore
          .getRun(input.threadId, input.runId)
          .pipe(
            Effect.map(
              (run) => run?.activeAttemptId === input.attemptId && statuses.includes(run.status),
            ),
          );
      const isCurrentAttemptInStatus = (expectedStatus: OrchestrationV2Run["status"]) =>
        isCurrentAttemptIn([expectedStatus]);
      return {
        isCurrentAttemptInStatus,
        loadInheritedBackgroundTurnItems: () =>
          projectionStore.getRuntimeRecoveryProjection(input.threadId).pipe(
            Effect.map((current) =>
              RunExecutionService.selectInheritedBackgroundTurnItems({
                threadId: input.threadId,
                currentProviderThreadId: input.providerThreadId,
                currentRunOrdinal: input.runOrdinal,
                runs: current.runs,
                turnItems: current.turnItems,
              }),
            ),
            Effect.catchCause(() => Effect.succeed(input.inheritedBackgroundTurnItems)),
          ),
        shouldStartProviderTurn: () => isCurrentAttemptInStatus("running"),
        shouldFinalizeRun: () => isCurrentAttemptIn(["starting", "running"]),
        hasUnpairedRunInterruptRequest: () =>
          projectionStore
            .hasUnpairedRunInterruptRequest(
              input.threadId,
              idAllocator.derive.runSignalTurnItem({
                runId: input.runId,
                signal: "interrupt-request",
              }),
              idAllocator.derive.runSignalTurnItem({
                runId: input.runId,
                signal: "interrupt-result",
              }),
            )
            .pipe(Effect.catchCause(() => Effect.succeed(false))),
        hasYieldedToChild: () =>
          projectionStore.getRun(input.threadId, input.runId).pipe(
            Effect.map((run) => run?.delegationYieldAttemptId === input.attemptId),
            Effect.catchCause(() => Effect.succeed(false)),
          ),
        hasWorkspaceMoved: () =>
          projectionStore.getRuntimeRecoveryProjection(input.threadId).pipe(
            Effect.map((current) => current.thread.worktreePath !== input.worktreePath),
            Effect.catchCause(() => Effect.succeed(false)),
          ),
        loadUnsettledWork: (threadId: ThreadId, nodeIds: ReadonlyArray<NodeId>) =>
          projectionStore
            .getThreadRecords(threadId, ["subagents", "nodes", "turnItems"], {
              nodeIds,
              subagentIds: nodeIds,
              turnItemStatuses: ["pending", "running", "waiting"],
            })
            .pipe(
              Effect.catchTags({
                ProjectionStoreThreadNotFoundError: () =>
                  Effect.succeed({ subagents: [], nodes: [], turnItems: [] }),
              }),
            ),
        loadRunInterruptReason: () =>
          projectionStore
            .getThreadRecords(input.threadId, ["turnItems"], {
              turnItemTypes: ["run_interrupt_request"],
              turnItemRunIds: [input.runId],
            })
            .pipe(
              Effect.map(({ turnItems }) => {
                const request = turnItems.find((item) => item.type === "run_interrupt_request");
                return request?.type === "run_interrupt_request" ? request.message : undefined;
              }),
              Effect.catchCause(() => Effect.undefined),
            ),
      };
    };

    const makeDeliverySession = (
      session: ProviderAdapter.ProviderAdapterV2SessionRuntime,
      startWithHandoffs: (
        input: Parameters<ProviderAdapter.ProviderAdapterV2SessionRuntime["startTurn"]>[0],
        compact?: boolean,
      ) => ReturnType<ProviderAdapter.ProviderAdapterV2SessionRuntime["startTurn"]>,
    ) => {
      let deliver: typeof startWithHandoffs | undefined = startWithHandoffs;
      const start = (
        input: Parameters<ProviderAdapter.ProviderAdapterV2SessionRuntime["startTurn"]>[0],
        compact = false,
      ) =>
        Effect.suspend(() => {
          if (deliver !== undefined) return deliver(input, compact);
          return compact && session.compactThread !== undefined
            ? session.compactThread(input)
            : session.startTurn(input);
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              deliver = undefined;
            }),
          ),
        );
      return {
        ...session,
        startTurn: (input: Parameters<typeof session.startTurn>[0]) => start(input),
        ...(session.resumeTurn === undefined
          ? {}
          : {
              resumeTurn: (input: ProviderAdapter.ProviderAdapterV2ResumeTurnInput) =>
                start(ProviderAdapter.resumeTurnInput(input)),
            }),
        ...(session.compactThread === undefined
          ? {}
          : {
              compactThread: (input: Parameters<typeof session.startTurn>[0]) => start(input, true),
            }),
      };
    };

    const settleRunBeforeStart = Effect.fn("orchestrationV2.providerTurnStart.settleBeforeStart")(
      function* (input: {
        readonly run: OrchestrationV2Run;
        readonly rootNode: OrchestrationV2ExecutionNode;
        readonly attempt: OrchestrationV2RunAttempt;
        readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
        readonly signal: string;
        readonly status: "completed" | "failed";
        readonly now: DateTime.Utc;
        readonly startedAt?: DateTime.Utc;
        readonly providerInstanceId: OrchestrationV2Run["providerInstanceId"];
        readonly itemProviderThreadId: OrchestrationV2ProviderThread["id"] | null;
        readonly item:
          | Pick<Extract<OrchestrationV2TurnItem, { type: "error" }>, "type" | "title" | "failure">
          | Pick<
              Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
              "type" | "title" | "input" | "output" | "exitCode"
            >;
        readonly providerThreadUpdate?: OrchestrationV2ProviderThread;
      }) {
        const { run, rootNode, attempt, turnItems, now, status } = input;
        const runId = run.id;
        const started = input.startedAt === undefined ? {} : { startedAt: input.startedAt };
        const item: OrchestrationV2TurnItem = {
          id: idAllocator.derive.runSignalTurnItem({ runId, signal: input.signal }),
          threadId: run.threadId,
          runId,
          nodeId: rootNode.id,
          providerThreadId: input.itemProviderThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal:
            Math.max(
              0,
              ...turnItems.filter((item) => item.runId === runId).map((item) => item.ordinal),
            ) + 1,
          status,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          ...input.item,
        };
        const eventPayloads = [
          { type: "turn-item.updated", payload: item },
          { type: "run.updated", payload: { ...run, status, ...started, completedAt: now } },
          {
            type: "run-attempt.updated",
            payload: { ...attempt, status, ...started, completedAt: now },
          },
          {
            type: "node.updated",
            payload: { ...rootNode, status, ...started, completedAt: now },
          },
          ...(input.providerThreadUpdate === undefined
            ? []
            : [
                {
                  type: "provider-thread.updated" as const,
                  payload: input.providerThreadUpdate,
                },
              ]),
        ] as const;
        const events = yield* Effect.forEach(eventPayloads, (event) =>
          Effect.gen(function* () {
            return {
              ...event,
              id: yield* idAllocator.allocate.event({ threadId: run.threadId }),
              threadId: run.threadId,
              runId,
              nodeId: rootNode.id,
              providerInstanceId: input.providerInstanceId,
              occurredAt: now,
            } satisfies OrchestrationV2DomainEvent;
          }),
        );
        const written = yield* eventSink.writeIfRunCurrent({
          threadId: run.threadId,
          runId,
          activeAttemptId: attempt.id,
          expectedStatus: "starting",
          events,
        });
        // A steering restart that cannot start still ends a run whose earlier turns counted.
        if (written.committed) {
          yield* turnAnalytics.runSettled({
            runId,
            status,
            completedAt: now,
            childrenRunning: false,
          });
        }
      },
    );

    const start = Effect.fn("orchestrationV2.providerTurnStart.start")(function* (
      input: {
        readonly threadId: ThreadId;
        readonly runId: RunId;
        readonly willRetry?: boolean;
      },
      captureStartingRun: (run: OrchestrationV2Run) => void,
    ) {
      const { runId } = input;
      const projection = yield* projectionStore.getTurnStartContext(input.threadId, runId);
      const run = projection.runs.find((candidate) => candidate.id === runId);
      if (run === undefined) {
        return yield* new ProviderTurnStartError({ runId, cause: `Run ${runId} was not found.` });
      }
      if (run.status !== "starting") {
        return;
      }
      captureStartingRun(run);
      const rootNode = projection.nodes.find((candidate) => candidate.id === run.rootNodeId);
      const attempt = projection.attempts.find((candidate) => candidate.id === run.activeAttemptId);
      const providerThread = projection.providerThreads.find(
        (candidate) => candidate.id === run.providerThreadId,
      );
      const message = projection.messages.find((candidate) => candidate.id === run.userMessageId);
      const checkpointScope = projection.checkpointScopes.find(
        (candidate) => candidate.id === rootNode?.checkpointScopeId,
      );
      // Older versions also stored subagent replies as history handoffs. Their
      // queued completion messages carry the results without a history budget.
      const subagentResultTransfers = new Set(
        projection.contextTransfers
          .filter((transfer) => transfer.type === "subagent_result")
          .map((transfer) => transfer.id),
      );
      const isPendingForRun = (handoff: OrchestrationV2ContextHandoff, anyProviderThread = false) =>
        handoff.status === "ready" &&
        (handoff.targetRunId === run.id ||
          ((anyProviderThread || handoff.toProviderThreadId === run.providerThreadId) &&
            projection.runs.some(
              (source) =>
                source.id === handoff.targetRunId &&
                (source.status === "failed" ||
                  source.status === "interrupted" ||
                  source.status === "cancelled" ||
                  (source.status === "completed" &&
                    handoff.delivery === undefined &&
                    // Compaction and /goal turns defer history to the next turn.
                    projection.messages.some(
                      (message) =>
                        message.id === source.userMessageId &&
                        (isCompactionCommandMessage(message) || parseGoalCommand(message) !== null),
                    ))),
            )));
      const isSideChatHandoff = (handoff: OrchestrationV2ContextHandoff) =>
        projection.thread.lineage.sideChat === true &&
        ContextHandoffService.isSideChatContextHandoff(handoff);
      const handoffs = projection.contextHandoffs.filter(
        (handoff) =>
          !isSideChatHandoff(handoff) &&
          (handoff.transferId == null || !subagentResultTransfers.has(handoff.transferId)) &&
          isPendingForRun(handoff),
      );
      // Carried forward until a provider turn accepts it, also after a provider switch.
      const sideChatHandoff = projection.contextHandoffs.find(
        (handoff) =>
          isSideChatHandoff(handoff) &&
          handoff.delivery === undefined &&
          isPendingForRun(handoff, true),
      );
      const nativeForkTransfer = projection.contextTransfers.find(
        (transfer) =>
          transfer.type === "fork" &&
          transfer.targetThreadId === input.threadId &&
          transfer.targetRunId === run.id &&
          transfer.status === "pending" &&
          transfer.resolution === null,
      );
      if (
        rootNode === undefined ||
        attempt === undefined ||
        providerThread === undefined ||
        providerThread.providerSessionId === null ||
        message === undefined ||
        checkpointScope === undefined
      ) {
        return yield* new ProviderTurnStartError({
          runId,
          cause: `Run ${runId} is missing its execution projection state.`,
        });
      }
      const manualResume =
        run.manualContinuationOfRunId !== undefined && attempt.reason !== "steering_restart";
      const continuation = manualResume
        ? resolveManualContinuation(run.manualContinuationOfRunId, projection, run)
        : undefined;
      const resumeSource = continuation?.unsentSource;
      const unsentResumeMessage =
        resumeSource !== undefined
          ? projection.messages.find((source) => source.id === resumeSource.userMessageId)
          : undefined;
      const switchedModel = continuation?.switchedModel === true;
      const nativeResume =
        manualResume &&
        !switchedModel &&
        unsentResumeMessage === undefined &&
        !message.id.startsWith("account-failover:");
      const providerMessage =
        unsentResumeMessage ??
        ((switchedModel || message.id.startsWith("account-failover:")) && !message.text.trim()
          ? {
              ...message,
              text: "Continue the unfinished task from the conversation history. Check existing work before repeating any operation.",
            }
          : message);
      const settleStartFailure = Effect.fn("ProviderTurnStartService.settleStartFailure")(
        function* (failed: {
          readonly signal: string;
          readonly title: string;
          readonly error: Error;
          readonly message?: string;
          readonly failure?: OrchestrationV2ProviderFailure;
        }) {
          yield* settleRunBeforeStart({
            run,
            rootNode,
            attempt,
            turnItems: projection.turnItems,
            signal: failed.signal,
            status: "failed",
            now: yield* DateTime.now,
            providerInstanceId: run.providerInstanceId,
            itemProviderThreadId: providerThread.id,
            item: {
              type: "error",
              title: failed.title,
              failure:
                failed.failure ??
                makeProviderFailure({
                  cause: failed.error,
                  message: failed.message ?? startFailureMessage(failed.error),
                  class: "provider_error",
                }),
            },
          });
        },
      );
      if (
        providerMessage.attachments.length === 0 &&
        providerMessage.text.trimStart().startsWith("/")
      ) {
        const isEmptyCompaction =
          providerMessage.text.trim().toLowerCase() === "/compact" && !projection.hasConversation;
        // Preparation may select a new provider; account commands still target the last native session.
        const nativeThreads = new Map(
          projection.providerThreads
            .filter(
              (candidate) => candidate.ownerNodeId === null && candidate.nativeThreadRef !== null,
            )
            .map((candidate) => [candidate.id, candidate]),
        );
        const previousNativeRun = projection.runs.reduce<OrchestrationV2Run | undefined>(
          (previous, candidate) =>
            candidate.ordinal < run.ordinal &&
            candidate.providerThreadId !== null &&
            nativeThreads.has(candidate.providerThreadId) &&
            (previous === undefined || candidate.ordinal > previous.ordinal)
              ? candidate
              : previous,
          undefined,
        );
        const nativeThread = nativeThreads.get(
          previousNativeRun?.providerThreadId ??
            projection.thread.activeProviderThreadId ??
            providerThread.id,
        );
        const authInstanceId = nativeThread?.providerInstanceId ?? run.providerInstanceId;
        const authResult = isEmptyCompaction
          ? null
          : yield* Effect.result(
              providerAuth.tryHandlePromptCommand({
                instanceId: authInstanceId,
                text: projectComposerContextForProvider({
                  text: providerMessage.text,
                  records: providerMessage.context?.records ?? [],
                }),
                hasAttachments: false,
              }),
            );
        if (isEmptyCompaction || authResult?._tag === "Failure" || authResult?.success) {
          const now = yield* DateTime.now;
          const failure = isEmptyCompaction
            ? makeProviderFailure({
                class: "validation_error",
                message: "Start a conversation before compacting this thread.",
              })
            : authResult?._tag === "Failure"
              ? makeProviderFailure({
                  class: "permission_error",
                  message: authResult.failure.detail,
                })
              : undefined;
          const status = failure === undefined ? "completed" : "failed";
          yield* settleRunBeforeStart({
            run,
            rootNode,
            attempt,
            turnItems: projection.turnItems,
            signal: isEmptyCompaction ? "empty-compaction" : "provider-sign-out",
            status,
            now,
            startedAt: now,
            providerInstanceId: authInstanceId,
            itemProviderThreadId: nativeThread?.id ?? providerThread.id,
            item:
              failure !== undefined
                ? {
                    type: "error",
                    title: isEmptyCompaction
                      ? "Cannot compact an empty thread"
                      : "Provider sign-out failed",
                    failure,
                  }
                : {
                    type: "command_execution",
                    title: "Provider signed out",
                    input: providerMessage.text.trim(),
                    output: "Provider signed out",
                    exitCode: 0,
                  },
            providerThreadUpdate: {
              ...providerThread,
              status: providerThread.nativeThreadRef === null ? "not_loaded" : "idle",
              updatedAt: now,
            },
          });
          return;
        }
      }
      const recreateResult = yield* Effect.result(restoreMissingWorktree(projection.thread));
      if (recreateResult._tag === "Failure") {
        if (input.willRetry === true) return yield* recreateResult.failure;
        yield* settleStartFailure({
          signal: "worktree-recreate-failure",
          title: "Couldn't recreate thread workspace",
          error: recreateResult.failure,
          message: recreateResult.failure.message,
        });
        return;
      }
      const selectInheritedBackgroundItems = (
        current: ProjectionStore.ProjectionRuntimeRecoveryState,
      ): ReturnType<typeof RunExecutionService.selectInheritedBackgroundTurnItems> =>
        RunExecutionService.selectInheritedBackgroundTurnItems({
          threadId: current.thread.id,
          currentProviderThreadId: providerThread.id,
          currentRunOrdinal: run.ordinal,
          runs: current.runs,
          turnItems: current.turnItems,
        });
      const configuration = yield* Effect.result(coordinatorSettings.getSettings);
      if (configuration._tag === "Failure") {
        yield* settleStartFailure({
          signal: "project-settings-read-failure",
          title: "无法读取项目设置",
          error: configuration.failure,
        });
        return;
      }
      // A queued or resumed run can outlive the project settings checked at dispatch.
      if (runModelDisabled(configuration.success, projection.thread.projectId, run)) {
        const message = "该模型已在项目中停用。请切换到此项目允许的模型后重试。";
        yield* settleStartFailure({
          signal: "project-model-unavailable",
          title: message,
          error: new Error(message),
        });
        return;
      }
      const recoveryResult = yield* Effect.result(
        projectionStore.getRuntimeRecoveryProjection(projection.thread.id),
      );
      if (recoveryResult._tag === "Failure") {
        if (input.willRetry === true) return yield* recoveryResult.failure;
        yield* settleStartFailure({
          signal: "runtime-recovery-read-failure",
          title: "Couldn't read thread state",
          error: recoveryResult.failure,
        });
        return;
      }
      const inheritedBackgroundTurnItems = selectInheritedBackgroundItems(recoveryResult.success);
      const routeResult =
        accountService &&
        (yield* Effect.result(
          accountService.bindThreadExecution({
            threadId: input.threadId,
            instanceId: run.providerInstanceId,
            persist: false,
          }),
        ));
      if (routeResult?._tag === "Failure") {
        yield* settleStartFailure({
          signal: "provider-account-unavailable",
          title: "Provider account unavailable",
          error: routeResult.failure,
        });
        return;
      }
      const launchAccount = routeResult && Option.getOrUndefined(routeResult.success);
      const oldAccount =
        accountService === undefined || launchAccount === undefined
          ? undefined
          : Option.getOrUndefined(yield* accountService.getThreadExecutionBinding(input.threadId));
      const accountChanged =
        oldAccount?.providerInstanceId === launchAccount?.providerInstanceId &&
        oldAccount !== undefined &&
        launchAccount !== undefined &&
        (oldAccount.accountId !== launchAccount.accountId ||
          oldAccount.credentialRevision !== launchAccount.credentialRevision);
      const sourceFailover =
        accountService && run.manualContinuationOfRunId !== undefined
          ? yield* accountService.getRunFailover(
              run.providerInstanceId,
              input.threadId,
              run.manualContinuationOfRunId,
            )
          : undefined;
      const originalSessionId = providerThread.providerSessionId;
      const accountSessionKey =
        launchAccount === undefined ||
        (!launchAccount.managed &&
          !accountChanged &&
          !originalSessionId.startsWith("account-session:"))
          ? undefined
          : NodeCrypto.createHash("sha256")
              .update(
                `${providerThread.id}\0${launchAccount.accountId}\0${launchAccount.credentialRevision}`,
              )
              .digest("hex")
              .slice(0, 32);
      const providerSessionId =
        accountSessionKey === undefined
          ? originalSessionId
          : ProviderSessionId.make(`account-session:${accountSessionKey}`);
      const automaticDispatch = message.id.startsWith("account-failover:");
      if (
        automaticDispatch &&
        (launchAccount === undefined ||
          sourceFailover?.resumedMode !== "automatic" ||
          sourceFailover.toAccountId !== launchAccount.accountId ||
          sourceFailover.targetRouteVersion !== launchAccount.routeVersion ||
          message.id !== `account-failover:${sourceFailover.idempotencyKey}`)
      ) {
        yield* settleStartFailure({
          signal: "provider-account-route-moved",
          title: "Account selection changed before continuation",
          error: new Error(
            "The account route changed. Resume this turn explicitly to use the selected account.",
          ),
          message:
            "The account route changed. Resume this turn explicitly to use the selected account.",
        });
        return;
      }
      const portableAccountResume =
        (accountChanged ||
          (oldAccount === undefined && launchAccount?.managed === true) ||
          (originalSessionId.startsWith("account-session:") &&
            originalSessionId !== providerSessionId)) &&
        providerThread.nativeThreadRef !== null &&
        (!automaticDispatch || providerThread.driver !== "claudeAgent");
      const prepareAccountFailure = Effect.fnUntraced(function* (
        failure: OrchestrationV2ProviderFailure,
      ) {
        if (!accountService || !launchAccount) return failure;
        const reason = classifyAccountFailure(failure);
        if (!reason) return failure;
        if (reason === "stale-token") return { ...failure, class: "credential_expired" as const };
        const resetAtMs = yield* accountService
          .failureRetryAt(
            launchAccount,
            failure.resetAt == null ? undefined : Date.parse(failure.resetAt),
          )
          .pipe(Effect.orElseSucceed(() => undefined));
        return {
          ...failure,
          class: "usage_limit" as const,
          ...(resetAtMs === undefined
            ? {}
            : { resetAt: DateTime.formatIso(DateTime.makeUnsafe(resetAtMs)) }),
        };
      });
      const onAccountFailure = Effect.fn("ProviderTurnStartService.onAccountFailure")(
        function* (
          failure: OrchestrationV2ProviderFailure,
          failedThread: OrchestrationV2ProviderThread,
        ) {
          if (!accountService || !launchAccount) return;
          const reason = classifyAccountFailure(failure);
          if (!reason) return yield* accountService.refreshAfterTurn(launchAccount);
          const current = yield* projectionStore.getTurnStartContext(input.threadId, run.id);
          const failedRun = current.runs.find((item) => item.id === run.id);
          if (failedRun?.status !== "failed" || failedRun.activeAttemptId !== attempt.id) return;
          const rootRunId =
            automaticDispatch && sourceFailover ? sourceFailover.rootRunId : failedRun.id;
          const safeToResume =
            threadManagement !== undefined &&
            current.thread.archivedAt === null &&
            current.thread.deletedAt === null &&
            current.thread.settledOverride !== "settled" &&
            current.thread.lineage.relationshipToParent !== "subagent" &&
            !current.thread.delegatedFrom &&
            !current.runs.some(
              (item) => item.ordinal > failedRun.ordinal && item.status !== "cancelled",
            ) &&
            current.turnItems.every((item) =>
              [
                "user_message",
                "assistant_message",
                "reasoning",
                "error",
                "handoff",
                "system_notice",
              ].includes(item.type),
            ) &&
            !current.subagents.some((item) => item.runId === run.id) &&
            !isCompactionCommandMessage(providerMessage) &&
            parseGoalCommand(providerMessage) === null;
          const event = yield* accountService.failover({
            threadId: input.threadId,
            runId: run.id,
            rootRunId,
            binding: launchAccount,
            exhaustedWindow: exhaustedWindow(failure),
            reason,
            retryAtMs: failure.resetAt == null ? null : Date.parse(failure.resetAt),
            hasNativeHistory:
              failedThread.nativeThreadRef !== null &&
              current.providerTurns.some(
                (turn) =>
                  turn.providerThreadId === failedThread.id &&
                  (turn.runAttemptId !== attempt.id || turn.status === "completed"),
              ),
            safeToResume,
          });
          if (
            event?.resumedMode !== "automatic" ||
            !event.toAccountId ||
            !threadManagement ||
            launchAccount.routeVersion === undefined ||
            (current.thread.snoozedUntil != null &&
              DateTime.toEpochMillis(current.thread.snoozedUntil) >
                DateTime.toEpochMillis(yield* DateTime.now))
          )
            return;
          yield* threadManagement.dispatch(accountContinuationCommand(run, event.idempotencyKey));
          yield* accountService.settleContinuation(input.threadId, event.idempotencyKey);
        },
        (effect) =>
          effect.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Provider account failover could not complete", { runId, cause }),
            ),
          ),
      );
      const runControls = makeRunControls({
        threadId: projection.thread.id,
        runId: run.id,
        attemptId: attempt.id,
        providerThreadId: providerThread.id,
        runOrdinal: run.ordinal,
        worktreePath: projection.thread.worktreePath,
        inheritedBackgroundTurnItems,
      });
      const { isCurrentAttemptInStatus } = runControls;

      const binding = configuration.success.projectCoordinators?.[projection.thread.projectId];
      const boundRoot =
        binding?.enabled && binding.rootThreadId
          ? binding.rootThreadId === projection.thread.id
            ? projection.thread
            : yield* projectionStore.getThreadShell(binding.rootThreadId)
          : null;
      const coordinator =
        boundRoot &&
        !boundRoot.deletedAt &&
        !boundRoot.archivedAt &&
        boundRoot.projectId === projection.thread.projectId
          ? binding
          : undefined;
      const coreProjectMain =
        coordinator?.enabled === true && coordinator.rootThreadId === projection.thread.id;
      const projectTaskRole = coreTaskRole(coordinator?.rootThreadId, projection.thread);
      const executionChild = usesCoreChildMode(
        projection.thread.lineage,
        coordinator?.rootThreadId,
      );
      if (executionChild && isCoreProjectModeCommand(providerMessage.text)) {
        const message = "请在项目主对话中使用 Plan 或 Goal。";
        yield* settleStartFailure({
          signal: "project-worker-mode",
          title: message,
          error: new Error(message),
        });
        return;
      }
      const resolvedPolicy = yield* runtimePolicy
        .resolve({
          thread:
            coordinator && boundRoot
              ? {
                  ...projection.thread,
                  runtimeMode: boundRoot.runtimeMode,
                  interactionMode: executionChild ? "default" : projection.thread.interactionMode,
                }
              : executionChild
                ? { ...projection.thread, interactionMode: "default" }
                : projection.thread,
          modelSelection: run.modelSelection,
        })
        .pipe(Effect.result);
      if (resolvedPolicy._tag === "Failure") {
        const error = resolvedPolicy.failure;
        if (error._tag !== "RuntimePolicyAboveCeilingError") return yield* error;
        yield* settleStartFailure({
          signal: "runtime-mode-above-ceiling",
          title: "Thread mode is above the policy limit",
          error,
          message: error.message,
        });
        return;
      }
      const resolvedRuntimePolicy = coreProjectMain
        ? { ...resolvedPolicy.success, coreProjectMain: true }
        : projectTaskRole
          ? { ...resolvedPolicy.success, coreTaskRole: projectTaskRole }
          : resolvedPolicy.success;
      if (!(yield* isCurrentAttemptInStatus("starting"))) return;
      const existingSessionProjection = projection.providerSessions.find(
        (candidate) => candidate.id === providerSessionId,
      );
      // A run that ended without completing can leave its provider turn projected as
      // running when the agent ignored Stop or an interrupt timed out. Every attempt
      // of such a run owns a possible abandoned turn, including attempts a steering
      // restart superseded, and the session cannot be reused until those turns stop.
      const abandonedRuns = new Map<string | null, OrchestrationV2Run>();
      for (const previous of projection.runs) {
        if (
          previous.ordinal >= run.ordinal ||
          previous.providerThreadId !== providerThread.id ||
          !NON_COMPLETING_TERMINAL_RUN_STATUSES.has(previous.status)
        ) {
          continue;
        }
        if (previous.activeAttemptId !== null) {
          abandonedRuns.set(previous.activeAttemptId, previous);
        }
        for (const attempt of projection.attempts) {
          if (attempt.runId === previous.id) abandonedRuns.set(attempt.id, previous);
        }
      }
      const abandonedTurns = projection.providerTurns.flatMap((turn) => {
        const previous = abandonedRuns.get(turn.runAttemptId);
        return turn.providerThreadId === providerThread.id &&
          turn.status === "running" &&
          previous !== undefined
          ? [{ turn, run: previous }]
          : [];
      });
      const abandonedTurn = abandonedTurns.at(-1)?.turn;
      if (abandonedTurn !== undefined) {
        const liveSession = yield* providerSessions.get(providerSessionId);
        if (Option.isSome(liveSession)) {
          // The run already ended without stopping its provider — a failed start, an
          // ignored Stop, or an interrupt that never confirmed. Recover that exact
          // turn before reusing its native conversation.
          const recovered = yield* Effect.result(
            liveSession.value.interruptTurn({
              providerThread,
              providerTurnId: abandonedTurn.id,
              requestRuntimeRestart: true,
            }),
          );
          if (recovered._tag === "Failure") {
            if (input.willRetry === true) return yield* recovered.failure;
            yield* settleStartFailure({
              signal: "provider-turn-recovery-failure",
              title: "Provider turn recovery failed",
              error: recovered.failure,
            });
            return;
          }
        }
        const completedAt = yield* DateTime.now;
        const repaired = yield* eventSink.writeIfRunCurrent({
          threadId: projection.thread.id,
          runId: run.id,
          activeAttemptId: attempt.id,
          expectedStatus: "starting",
          events: yield* Effect.forEach(abandonedTurns, ({ turn, run: abandonedRun }) =>
            Effect.gen(function* () {
              return {
                id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
                type: "provider-turn.updated" as const,
                threadId: projection.thread.id,
                runId: abandonedRun.id,
                nodeId: turn.nodeId,
                providerInstanceId: abandonedRun.providerInstanceId,
                occurredAt: completedAt,
                payload: { ...turn, status: "interrupted" as const, completedAt },
              };
            }),
          ),
        });
        if (!repaired.committed) return;
      }
      // Opening a session does not prompt the provider, so the workspace is still unchanged.
      const baseline = yield* runExecution.forkBaseline({
        appThread: projection.thread,
        run,
        checkpointScope,
      });
      if (
        sourceFailover?.resumedMode === "refreshed" &&
        launchAccount?.managed &&
        sourceFailover.fromAccountId === launchAccount.accountId
      ) {
        // Reload the isolated session so a provider cannot reuse the rejected in-memory token.
        yield* providerSessions.release({
          providerSessionId,
          reason: "manual_shutdown",
        });
      }
      const sessionResult = yield* Effect.result(
        providerSessions.open({
          threadId: projection.thread.id,
          providerSessionId,
          modelSelection: run.modelSelection,
          runtimePolicy: resolvedRuntimePolicy,
          ...(existingSessionProjection === undefined
            ? {}
            : { resumeFromSession: existingSessionProjection }),
          ...(portableAccountResume || providerThread.nativeThreadRef?.nativeId == null
            ? {}
            : { initialNativeThreadId: providerThread.nativeThreadRef.nativeId }),
          ...(providerThread.nativeMetadata?.itemIdentityVersion === undefined
            ? {}
            : {
                initialProviderItemIdentityVersion:
                  providerThread.nativeMetadata.itemIdentityVersion,
              }),
        }),
      );
      if (sessionResult._tag === "Failure") {
        const failure = sessionResult.failure;
        const requiresSignIn =
          "cause" in failure &&
          isProviderAdapterOpenSessionError(failure.cause) &&
          failure.cause.requiresSignIn === true;
        if (input.willRetry === true && !requiresSignIn) return yield* failure;
        const authFailure =
          requiresSignIn && launchAccount
            ? makeProviderFailure({
                class: "credential_expired",
                code: "stale-token",
                message: "The provider account needs to sign in again.",
              })
            : undefined;
        yield* settleStartFailure({
          signal: "provider-session-open-failure",
          title: "Provider session failed to open",
          error: sessionResult.failure,
          ...(authFailure ? { failure: authFailure } : {}),
        });
        if (authFailure) yield* onAccountFailure(authFailure, providerThread);
        return;
      }
      const session = sessionResult.success;
      if (launchAccount && accountService) {
        const active = Option.getOrUndefined(
          yield* accountService.bindThreadExecution({
            threadId: input.threadId,
            instanceId: run.providerInstanceId,
            persist: false,
          }),
        );
        if (active?.routeVersion !== launchAccount.routeVersion) {
          // This runtime may have opened on either side of the route transition.
          yield* providerSessions
            .release({
              providerSessionId,
              reason: "manual_shutdown",
            })
            .pipe(Effect.ignore);
          return yield* new ProviderTurnStartError({
            runId,
            cause: "Provider account selection changed during startup.",
          });
        }
      }
      if (!(yield* isCurrentAttemptInStatus("starting"))) return;
      const loadFromProvider = Effect.fn("ProviderTurnStartService.loadFromProvider")(function* (
        load: Effect.Effect<OrchestrationV2ProviderThread, ProviderAdapter.ProviderAdapterV2Error>,
      ) {
        const loaded = yield* Effect.result(load);
        if (loaded._tag === "Success") return loaded.success;
        if (input.willRetry === true) return yield* loaded.failure;
        yield* settleStartFailure({
          signal: "provider-thread-load-failure",
          title: "Provider turn failed to start",
          error: loaded.failure,
        });
        return undefined;
      });
      let effectiveHandoffs = handoffs;
      let resumeFellBack = false;
      const goalDriver =
        session.driver === "codex" ||
        session.driver === "claudeAgent" ||
        session.providerSession.capabilities.turns.supportsNativeGoals === true;
      const currentGoalControl =
        providerMessage.createdBy === "user" ? parseGoalCommand(providerMessage) : null;
      const projectReport =
        coreProjectMain &&
        providerMessage.creationSource === "server" &&
        (providerMessage.delegatedCompletion !== undefined ||
          providerMessage.notification?.source.kind === "delegated_task");
      const portableGoalText = () => {
        if (
          !currentGoalControl &&
          !projection.messages.some((row) => row.text.trimStart().startsWith("/goal"))
        )
          return providerMessage.text;
        const messages = new Map(
          projection.messages
            .filter((row) => row.createdBy === "user" && row.role === "user")
            .map((row) => [row.id, row]),
        );
        let objective: string | undefined;
        let paused = false;
        const apply = (control: ReturnType<typeof parseGoalCommand>) => {
          if (control?.type === "set") {
            objective = control.objective;
            paused = false;
          } else if (control?.type === "clear") {
            objective = undefined;
            paused = false;
          } else if (control?.type === "pause") paused = true;
          else if (control?.type === "resume") paused = false;
        };
        for (const prior of projection.runs) {
          if (prior.ordinal >= run.ordinal || !prior.startedAt || prior.status === "rolled_back")
            continue;
          const row = messages.get(prior.userMessageId);
          if (row && row.id !== providerMessage.id) apply(parseGoalCommand(row));
        }
        apply(currentGoalControl);
        if (currentGoalControl && !objective)
          return "There is no active conversation goal. Briefly confirm this to the user.";
        if (!objective) return providerMessage.text;
        if (paused)
          return currentGoalControl
            ? "The conversation goal is paused: " +
                objective +
                ". Report its status without continuing it."
            : providerMessage.text;
        const goal = "Conversation goal: " + objective;
        if (currentGoalControl?.type === "show") return goal + "\nReport this goal to the user.";
        if (currentGoalControl) return goal + "\nWork toward this goal.";
        return goal + "\n\nCurrent request:\n" + providerMessage.text;
      };
      const managedGoal = executionChild ? null : projection.thread.managedGoal;
      const mainUserRequest =
        coreProjectMain &&
        providerMessage.createdBy === "user" &&
        providerMessage.creationSource !== "server" &&
        !currentGoalControl &&
        !providerMessage.notification &&
        !providerMessage.delegatedCompletion &&
        !providerMessage.scheduledTaskId &&
        !providerMessage.senderThreadId;
      const managedText =
        managedGoal === undefined
          ? undefined
          : [
              managedGoal &&
                (managedGoal.status === "active"
                  ? "当前持续目标：" +
                    managedGoal.objective +
                    ("。按最新验收条件推进，收到回报后核验并安排未完成的阶段。" +
                      (coreProjectMain
                        ? "整个项目目标已达成时，在最终验收的 t3_project_review 传 completeGoal=true；工具成功后告知用户。"
                        : ""))
                  : (managedGoal.status === "complete"
                      ? "已完成的目标，仅作历史参考，请按用户的新要求安排："
                      : "已暂停的目标，记录已返回的结果，等待用户恢复：") + managedGoal.objective),
              currentGoalControl
                ? currentGoalControl.type === "show"
                  ? "向用户报告当前目标和进展。"
                  : managedGoal?.status === "active"
                    ? "根据当前目标安排下一步。"
                    : "告知用户当前目标状态。"
                : managedGoal && mainUserRequest
                  ? projectMainRequest(providerMessage.text)
                  : providerMessage.text,
            ]
              .filter(Boolean)
              .join("\n\n");
      // The task service checks every todo excerpt against the unexpanded composer line.
      const registeringTodo = mainUserRequest && isCoreTodoOnly(providerMessage.text);
      const turnText =
        registeringTodo || (!currentGoalControl && isCoreSlashCommand(providerMessage.text))
          ? providerMessage.text
          : (managedText ??
            (goalDriver || (providerMessage.createdBy !== "user" && !projectReport)
              ? providerMessage.text
              : portableGoalText()));
      const requestText = registeringTodo
        ? providerMessage.text
        : projectComposerContextForProvider({
            text: turnText,
            records: providerMessage.context?.records ?? [],
          });
      const lineage = projection.thread.lineage;
      const forkParent =
        coordinator?.enabled &&
        lineage.relationshipToParent === "fork" &&
        !lineage.sideChat &&
        lineage.rootThreadId === coordinator.rootThreadId &&
        lineage.parentThreadId &&
        lineage.parentThreadId !== coordinator.rootThreadId
          ? yield* projectionStore.getThread(lineage.parentThreadId)
          : null;
      const workerBranch = isProjectTaskBranch(coordinator?.rootThreadId, lineage, forkParent);
      const rootId = coordinator?.enabled ? coordinator.rootThreadId : undefined;
      const projectWorker =
        !!rootId &&
        (workerBranch ||
          projectTaskRole !== undefined ||
          isProjectWorker(rootId, projection.thread));
      const userRequest =
        (coreProjectMain || projectWorker) &&
        providerMessage.createdBy === "user" &&
        !currentGoalControl;
      // Preserve filenames for recall without using linked transcripts or past goals as search terms.
      const recallQuery = userRequest
        ? replaceComposerContextReferences(providerMessage.text, ({ label }) => label)
        : requestText;
      const showIndex =
        !registeringTodo &&
        !!rootId &&
        coordinator?.memoryAutoRecall !== false &&
        (coreProjectMain || projectWorker) &&
        !providerMessage.notification &&
        !providerMessage.delegatedCompletion &&
        !isCoreSlashCommand(requestText);
      const showTaskHistory =
        !registeringTodo &&
        !!rootId &&
        coreProjectMain &&
        providerMessage.createdBy === "user" &&
        !providerMessage.notification &&
        !isCoreSlashCommand(requestText);
      const routing = showTaskHistory
        ? yield* projectionStore
            .getCoreTaskRouting(projection.thread.id, run.id, providerMessage.text)
            .pipe(Effect.orElseSucceed(() => null))
        : null;
      const routingBrief = coreTaskRoutingBrief(routing);
      const selectedTask =
        routing?.referencedTaskIds?.length === 1 ? routing.referencedTaskIds[0] : undefined;
      const owner = forkParent && workerBranch ? forkParent.id : projection.thread.id;
      const reports =
        (showIndex || showTaskHistory) && rootId
          ? (yield* projectionStore.getThreadRecords(rootId, ["subagents"], {
              completedAppOwnedReportsOnly: true,
              ...(coreProjectMain
                ? selectedTask && isIndependentProjectTaskId(selectedTask)
                  ? { reportTaskThreadId: selectedTask }
                  : {}
                : run.projectTaskThreadId && coordinator?.reportReviews
                  ? { reportTaskThreadId: run.projectTaskThreadId }
                  : { subagentChildThreadIds: [owner] }),
            })).subagents
          : [];
      const memory = coreProjectMain
        ? [...projection.subagents, ...reports]
        : reports.filter((report) => workerReportInScope(report, owner, run));
      const reusableChildThreads =
        coreProjectMain &&
        (showIndex || showTaskHistory) &&
        memory.some(
          (task) =>
            task.origin === "app_owned" &&
            task.status === "completed" &&
            task.childThreadId &&
            !task.remoteChild,
        )
          ? new Set(
              (yield* projectionStore
                .listActiveThreads(projection.thread.projectId)
                .pipe(Effect.orElseSucceed(() => [])))
                .filter(
                  (thread) =>
                    thread.lineage.relationshipToParent === "subagent" &&
                    thread.lineage.parentThreadId === projection.thread.id &&
                    !thread.lineage.sideChat,
                )
                .map((thread) => thread.id),
            )
          : undefined;
      const assignment =
        projectWorker &&
        lineage.parentThreadId &&
        run.delegatedTaskId &&
        (showIndex || providerMessage.createdBy === "user") &&
        !providerMessage.notification
          ? (yield* projectionStore.getThreadRecords(lineage.parentThreadId, ["subagents"], {
              subagentIds: [run.delegatedTaskId],
            })).subagents.find(
              (candidate) =>
                candidate.id === run.delegatedTaskId &&
                candidate.childThreadId === projection.thread.id,
            )
          : undefined;
      const discussion =
        assignment && providerMessage.createdBy === "user" && isDirectProjectDiscussion(assignment)
          ? assignment
          : undefined;
      const taskContext =
        coordinator && projectWorker && !coreProjectMain && showIndex
          ? projectTaskBrief(
              coordinator,
              run.projectTaskThreadId ?? assignment?.projectTaskThreadId,
              assignment,
              reports,
            )
          : undefined;
      const directoryKey = (nativeId: string | null | undefined) =>
        nativeId
          ? JSON.stringify([
              projection.thread.projectId,
              projection.thread.id,
              run.providerInstanceId,
              nativeId,
            ])
          : undefined;
      const wantsVisual =
        projectWorker &&
        !coreProjectMain &&
        projectTaskRole !== "manager" &&
        !isCoreSlashCommand(providerMessage.text) &&
        requestsInlineVisual(providerMessage.text);
      const reviewingDelivery =
        projectReport &&
        (providerMessage.delegatedCompletion !== undefined ||
          providerMessage.notification?.outcome === "completed" ||
          providerMessage.notification?.outcome === "failed" ||
          providerMessage.notification?.outcome === "cancelled");
      const showsWorkerNotes =
        !registeringTodo &&
        !!coordinator?.enabled &&
        (coreProjectMain || projectTaskRole === "manager") &&
        !workerBranch &&
        !isCoreSlashCommand(requestText) &&
        !reviewingDelivery;
      const mcpForRouting =
        showsWorkerNotes && managedMcp ? yield* managedMcp.read(input.threadId) : undefined;
      const canSearchNotes =
        mcpForRouting?.threadId === input.threadId &&
        mcpForRouting.providerInstanceId === run.providerInstanceId &&
        mcpForRouting.capabilities?.has("orchestration") === true;
      const workerNotes: Record<string, Record<string, string>> = {};
      if (
        showsWorkerNotes &&
        (Object.keys(configuration.success.coreModelUsageNotes ?? {}).length ||
          Object.keys(coordinator?.modelUsageNotes ?? {}).length)
      ) {
        const catalog = projectWorkerCatalog(
          configuration.success,
          projection.thread.projectId,
          yield* providerRegistry.getProviders,
          new Set(yield* providerAdapters.list()),
        );
        for (const { instanceId, models } of catalog) {
          const shared = configuration.success.coreModelUsageNotes?.[instanceId];
          const project = coordinator?.modelUsageNotes?.[instanceId];
          const rows = models.flatMap(({ slug }) => {
            const note = project?.[slug]?.trim() || shared?.[slug]?.trim();
            return note ? [[slug, note] as const] : [];
          });
          if (rows.length) workerNotes[instanceId] = Object.fromEntries(rows);
        }
      }
      // A model name in a linked transcript or a past goal isn't a new assignment.
      const directory = showsWorkerNotes
        ? workerNoteDirectory(
            undefined,
            workerNotes,
            userRequest
              ? replaceComposerContextReferences(providerMessage.text, () => " ")
              : requestText,
            canSearchNotes,
          )
        : undefined;
      // Changing relevance can reorder the same rows in a native session that already has them.
      const directoryContent = directory?.split("\n").toSorted().join("\n");
      const taskScope =
        projectWorker && !coreProjectMain
          ? (run.projectTaskThreadId ?? run.delegatedTaskId ?? null)
          : null;
      const acceptedBrief = (key: string | undefined) => {
        const receipt = key ? acceptedProjectIndexes.get(key) : undefined;
        return receipt?.taskScope === taskScope ? receipt : undefined;
      };
      let receiptKey = directoryKey(providerThread.nativeThreadRef?.nativeId);
      const makeIndex = (key: string | undefined) =>
        coordinator && showIndex
          ? prepareProjectIndex(
              coordinator,
              memory,
              recallQuery,
              acceptedBrief(key)?.memory,
              reusableChildThreads,
              routing?.referencedTaskIds,
            )
          : undefined;
      const initialIndex = makeIndex(receiptKey);
      const coordinatorText = wantsVisual ? CHAT_CHART_HINT + "\n\n" + requestText : requestText;
      const roster =
        coreProjectMain && (showIndex || showTaskHistory)
          ? projectWorkerRoster(
              coordinator,
              memory,
              recallQuery,
              reusableChildThreads,
              initialIndex?.referencedReports,
              routing?.referencedTaskIds,
            )
          : undefined;
      const candidates = roster
        ? new Set(
            [...roster.active, ...roster.completed.map(({ task }) => task)].flatMap((task) =>
              task.childThreadId && !task.remoteChild ? [task.childThreadId] : [],
            ),
          )
        : undefined;
      const workerProfiles =
        showIndex && candidates?.size
          ? yield* projectionStore
              .getWorkerProfiles(projection.thread.id, [...candidates])
              .pipe(Effect.orElseSucceed(() => undefined))
          : undefined;
      const prepareBrief = (key: string | undefined, index = makeIndex(key)) => {
        const previous = acceptedBrief(key);
        const previousDirectory = previous?.directoryContent;
        const taskUpdate =
          taskContext === undefined || taskContext === previous?.taskContext
            ? ""
            : taskContext || (previous?.taskContext ? "旧任务简报已移除，以本轮要求为准。" : "");
        return {
          text: projectTurnText(
            coordinator && {
              ...coordinator,
              modelUsageNotes: workerNotes,
              dispatchDetail:
                coordinator.dispatchDetail ?? configuration.success.coreDispatchDetail ?? "normal",
            },
            projection.thread,
            coordinatorText,
            {
              kind: reviewingDelivery
                ? "delivery"
                : mainUserRequest && turnText === providerMessage.text
                  ? "request"
                  : "event",
              previous: memory,
              defaultPolicy: configuration.success.coreDefaultWorkerPolicy,
              workerBranch,
              showIndex,
              preparedIndex: {
                text: [index?.text, taskUpdate].filter(Boolean).join("\n"),
                routingBrief,
                roster,
                workerProfiles,
              },
              reusableChildThreads,
              discussion,
              routingNotes:
                directory === undefined
                  ? undefined
                  : {
                      directory,
                      accepted: directoryContent === previousDirectory,
                      replaced: !!previousDirectory && directoryContent !== previousDirectory,
                    },
            },
          ),
          index,
        };
      };
      let brief = prepareBrief(receiptKey, initialIndex);
      let userText = brief.text;
      // Native goal commands go verbatim; handoff history waits a turn.
      const goalCommand =
        managedGoal === undefined && goalDriver && parseGoalCommand(providerMessage) !== null;
      // The provider turn marks cancellation work delivered; restart continuations use their own text or resume natively.
      const noteContinuation = isRestartNoteContinuation(
        run,
        projection.runs,
        projection.providerTurns,
        projection.attempts,
      );
      const restartCancelledWork = pendingRestartCancelledBackgroundWork({
        runs: projection.runs,
        providerTurns: projection.providerTurns,
        compactionMessageIds: new Set(
          projection.messages
            .filter(
              (candidate) =>
                isCompactionCommandMessage(candidate) ||
                (goalDriver && parseGoalCommand(candidate) !== null),
            )
            .map((candidate) => candidate.id),
        ),
        run,
        attempts: projection.attempts,
      });
      const restartNote =
        restartCancelledWork.length === 0
          ? ""
          : restartCancelledBackgroundWorkNote(restartCancelledWork);
      const tokenCap = yield* handoffTokenCapConfig.pipe(
        Effect.orElseSucceed(() => DEFAULT_HANDOFF_TOKEN_CAP),
      );
      // This prefix is inline (not native history); count the same text we actually send.
      const fixedPrefix = (compact: boolean) =>
        [!compact && !goalCommand ? sideChatHandoff?.summaryText : undefined, restartNote]
          .filter(Boolean)
          .join("\n\n");
      // A bare thread ID or a legacy summary ID is not proof the exact text remains readable.
      // Only link Core's own read tool in the registered recipient thread and provider instance.
      const legacyItemFor = (destination: OrchestrationV2ProviderThread) => {
        const readTool = Effect.gen(function* () {
          if (
            session.driver !== "codex" ||
            !managedMcp ||
            !session.mcpApps ||
            !destination.nativeThreadRef
          )
            return false;
          const scope = yield* managedMcp.read(input.threadId);
          if (
            !scope ||
            scope.threadId !== input.threadId ||
            scope.providerInstanceId !== run.providerInstanceId ||
            !scope.capabilities?.has("orchestration")
          )
            return false;
          const tools = yield* session.mcpApps.listTools({
            providerThread: destination,
            server: "t3-code",
          });
          return tools.some((tool) => tool.name === "t3_thread_read");
        }).pipe(
          Effect.timeoutOption("2 seconds"),
          Effect.map(Option.getOrElse(() => false)),
          Effect.orElseSucceed(() => false),
        );
        return Effect.gen(function* () {
          const canRead = yield* Effect.cached(readTool);
          return (record: OrchestrationV2ContextHandoff) =>
            Effect.gen(function* () {
              if (
                destination.appThreadId !== input.threadId ||
                destination.providerInstanceId !== run.providerInstanceId ||
                record.threadId !== input.threadId ||
                record.toProviderThreadId !== destination.id
              )
                return undefined;
              const id = idAllocator.derive.runSignalTurnItem({
                runId: record.targetRunId,
                signal: `context-handoff:${record.id}`,
              });
              const page = yield* projectionStore.getTimelinePage(input.threadId, {
                view: "activity",
                itemId: id,
                limit: 1,
              });
              const row = page.items[0];
              return row?.sourceThreadId === input.threadId &&
                row.item.id === id &&
                row.item.type === "handoff" &&
                row.item.contextHandoffId === record.id &&
                row.item.toProviderThreadId === destination.id &&
                row.item.summary === record.summaryText &&
                (yield* canRead)
                ? id
                : undefined;
            }).pipe(Effect.orElseSucceed(() => undefined));
        });
      };
      const handoffContextForThread = (loadedProviderThread: OrchestrationV2ProviderThread) => {
        const measuredContext = latestNativeContextUsage(projection, providerThread);
        const previousSelection =
          measuredContext?.modelSelection ??
          projection.runs.findLast(
            (source) =>
              source.ordinal < run.ordinal &&
              source.startedAt !== null &&
              source.providerThreadId === providerThread.id,
          )?.modelSelection;
        const sameSelection =
          previousSelection === undefined ||
          modelSelectionsEqual(previousSelection, run.modelSelection);
        const sameNativeThread =
          loadedProviderThread.nativeThreadRef?.nativeId ===
          providerThread.nativeThreadRef?.nativeId;
        const threadUsage = loadedProviderThread.contextUsage ?? providerThread.contextUsage;
        const previousUsage = measuredContext
          ? { ...threadUsage, ...measuredContext.usage }
          : threadUsage;
        const reuseTelemetry =
          sameSelection ||
          (previousSelection !== undefined &&
            session.canReuseContextUsage?.(previousSelection, run.modelSelection) === true);
        const knownModelWindow = session.getModelContextWindow?.(
          run.modelSelection,
          resolvedRuntimePolicy.cwd,
        );
        const handoffUsage = contextUsageForHandoff({
          sameNativeThread,
          sameSelection,
          reuseTelemetry,
          previousUsage,
          knownModelWindow,
        });
        const settledHandoffs = projection.contextHandoffs.filter(
          (handoff) =>
            handoff.toProviderThreadId === providerThread.id &&
            handoff.delivery?.nativeThreadId === loadedProviderThread.nativeThreadRef?.nativeId &&
            handoff.delivery?.status !== "pending",
        );
        const deliveredItemIds = new Set(
          settledHandoffs.flatMap((handoff) => handoff.delivery?.itemIds ?? []),
        );
        const coveredItemIds = new Set([
          ...deliveredItemIds,
          ...settledHandoffs.flatMap((handoff) => handoff.delivery?.omittedItemIds ?? []),
        ]);
        const deliveredAttemptIds = new Set(
          projection.providerTurns.map((turn) => turn.runAttemptId),
        );
        const acceptedAttempts = projection.attempts.filter(
          (source) =>
            source.providerThreadId === providerThread.id && deliveredAttemptIds.has(source.id),
        );
        const nativeInputRunIds = new Set(
          acceptedAttempts
            .filter(
              (source) =>
                source.nativeThreadId !== undefined &&
                source.nativeThreadId === loadedProviderThread.nativeThreadRef?.nativeId,
            )
            .map((source) => source.runId),
        );
        const legacyInputRunIds = new Set(
          acceptedAttempts
            .filter((source) => source.nativeThreadId === undefined)
            .map((source) => source.runId),
        );
        const legacyRecoveredRunIds = new Set(
          projection.runs
            .filter(
              (source) =>
                source.providerThreadId === providerThread.id &&
                settledHandoffs.some(
                  (handoff) =>
                    handoff.strategy === "full_thread_summary" &&
                    handoff.fromProviderThreadIds.includes(providerThread.id) &&
                    source.ordinal >= handoff.coveredRunOrdinals.from &&
                    source.ordinal <= handoff.coveredRunOrdinals.to,
                ),
            )
            .map((source) => source.id),
        );
        // Row identity survives recovery; only accepted native input and delivered history occupy the new session.
        const nativeContextEstimate = Effect.gen(function* () {
          return sameNativeThread
            ? (yield* projectionStore.getTurnStartHistory(input.threadId)).reduce((sum, item) => {
                const acceptedNatively =
                  item.providerThreadId === providerThread.id &&
                  item.runId !== null &&
                  (nativeInputRunIds.has(item.runId) ||
                    (legacyInputRunIds.has(item.runId) &&
                      !coveredItemIds.has(item.id) &&
                      !legacyRecoveredRunIds.has(item.runId)));
                if (item.runId === run.id || (!acceptedNatively && !deliveredItemIds.has(item.id)))
                  return sum;
                const historical = historicalMessage(item);
                const nativeAttachments =
                  item.type === "user_message" && acceptedNatively
                    ? attachmentTokenAllowance(item.attachments)
                    : 0;
                return (
                  sum +
                  (historical === null ? 0 : estimateTextTokens(historical.text)) +
                  nativeAttachments
                );
              }, 0)
            : 0;
        });
        const modelContextWindow =
          knownModelWindow ??
          (handoffUsage !== null || reuseTelemetry ? previousUsage?.maxTokens : undefined);
        const budgetProviderThread = {
          ...loadedProviderThread,
          contextUsage: handoffUsage,
        };
        // The resume fallback summary already covers every earlier run in order. A
        // retry copy after it would rank older missed requests as the newest history.
        const missedRuns = projection.runs.filter(
          (source) =>
            !resumeFellBack &&
            source.ordinal < run.ordinal &&
            source.providerThreadId === providerThread.id &&
            (source.status === "failed" || source.status === "interrupted") &&
            !deliveredAttemptIds.has(source.activeAttemptId),
        );
        const missedRunIds = new Set(missedRuns.map((source) => source.id));
        return {
          sameNativeThread,
          handoffUsage,
          deliveredItemIds,
          coveredItemIds,
          acceptedAttempts,
          nativeInputRunIds,
          legacyInputRunIds,
          missedRuns,
          missedRunIds,
          budget: Effect.gen(function* () {
            return handoffBudget({
              tokenCap,
              modelContextWindow,
              userText: withInlineContext(
                fixedPrefix(isCompactionCommandMessage(providerMessage)),
                userText,
              ),
              attachments: providerMessage.attachments,
              providerThread: budgetProviderThread,
              nativeContextEstimate:
                budgetProviderThread.contextUsage?.usedTokens === undefined
                  ? yield* nativeContextEstimate
                  : 0,
            });
          }),
        };
      };
      const prepareRetryHandoff = Effect.fn("ProviderTurnStartService.prepareRetryHandoff")(
        function* (context: ReturnType<typeof handoffContextForThread>) {
          const { missedRunIds, coveredItemIds, missedRuns } = context;
          const missedItems =
            missedRunIds.size === 0
              ? []
              : (yield* projectionStore.getTurnStartHistory(input.threadId, [
                  ...missedRunIds,
                ])).filter(
                  (item) =>
                    item.runId !== null &&
                    missedRunIds.has(item.runId) &&
                    !coveredItemIds.has(item.id) &&
                    historicalMessage(item) !== null,
                );
          const retryHandoff =
            missedItems.length === 0
              ? []
              : [
                  yield* contextHandoffService.prepareProviderHandoff({
                    threadId: projection.thread.id,
                    targetRunId: run.id,
                    transferId: null,
                    fromProviderThreadIds: [providerThread.id],
                    toProviderThreadId: providerThread.id,
                    fromProviderInstanceId: run.providerInstanceId,
                    toProviderInstanceId: run.providerInstanceId,
                    coveredRunOrdinals: {
                      from: missedRuns[0]!.ordinal,
                      to: missedRuns.at(-1)!.ordinal,
                    },
                    strategy: "delta_since_target_last_seen",
                    items: missedItems,
                    runs: projection.runs,
                    createdAt: yield* DateTime.now,
                  }),
                ];
          return retryHandoff;
        },
      );
      const prepareRecoveryHandoff = Effect.fn("ProviderTurnStartService.prepareRecoveryHandoff")(
        function* () {
          const transferId = yield* idAllocator.allocate.contextTransfer({
            sourceThreadId: projection.thread.id,
            targetThreadId: projection.thread.id,
            type: "provider_resume_fallback",
          });
          const createdAt = yield* DateTime.now;
          const handoff = yield* contextHandoffService.prepareProviderHandoff({
            threadId: projection.thread.id,
            targetRunId: run.id,
            transferId,
            fromProviderThreadIds: [providerThread.id],
            toProviderThreadId: providerThread.id,
            fromProviderInstanceId: providerThread.providerInstanceId,
            toProviderInstanceId: run.providerInstanceId,
            coveredRunOrdinals: { from: 1, to: Math.max(1, run.ordinal - 1) },
            strategy: "full_thread_summary",
            runs: projection.runs,
            items: (yield* projectionStore.getTurnStartHistory(input.threadId)).filter(
              (item) =>
                item.runId === null ||
                projection.runs.some(
                  (source) => source.id === item.runId && source.ordinal < run.ordinal,
                ),
            ),
            createdAt,
          });
          return { handoff, transferId, createdAt };
        },
      );
      const recoveryHandoff = yield* Effect.cached(prepareRecoveryHandoff());
      const withRecoveryHandoff = (handoff: OrchestrationV2ContextHandoff) => {
        // Delivery ranks later handoffs as newer history. Pending handoffs from
        // earlier runs predate this summary; handoffs for this run (provider-switch
        // delta, merge-back) are newer and must stay last.
        return [
          ...effectiveHandoffs.filter((candidate) => candidate.targetRunId !== run.id),
          handoff,
          ...effectiveHandoffs.filter((candidate) => candidate.targetRunId === run.id),
        ];
      };
      let resumedRetryHandoff: ReadonlyArray<OrchestrationV2ContextHandoff> | undefined;
      let resumedHandoffContext: ReturnType<typeof handoffContextForThread> | undefined;
      let portableForkFallback: OrchestrationV2ContextHandoff | undefined;
      let recoveryTurnItem: OrchestrationV2TurnItem | undefined;
      const loadedProviderThread = yield* Effect.gen(function* () {
        if (nativeForkTransfer !== undefined) {
          const sourceProjection = yield* projectionStore.getThreadRecords(
            nativeForkTransfer.sourceThreadId,
            ["runs", "providerThreads", "attempts", "providerTurns"],
          );
          const sourceRun = sourceProjection.runs.find(
            (candidate) => candidate.id === nativeForkTransfer.sourcePoint.runId,
          );
          const sourceProviderThread = sourceProjection.providerThreads.find(
            (candidate) => candidate.id === sourceRun?.providerThreadId,
          );
          const sourceAttempt = sourceProjection.attempts.find(
            (candidate) => candidate.id === sourceRun?.activeAttemptId,
          );
          const sourceProviderTurn =
            latestProviderTurnForAttempt(sourceProjection.providerTurns, sourceAttempt?.id) ??
            sourceProjection.providerTurns.find(
              (candidate) => candidate.id === sourceAttempt?.providerTurnId,
            );
          if (sourceRun === undefined || sourceProviderThread === undefined) {
            return yield* new ProviderTurnStartError({
              runId,
              cause: `Native fork transfer ${nativeForkTransfer.id} has no source provider execution.`,
            });
          }
          // Providers refuse to fork a busy thread, so a source that started a turn after
          // dispatch planned this fork gets the portable context dispatch gives a busy source.
          const sourceBusy = sourceProjection.runs.some(
            (candidate) => candidate.ordinal > sourceRun.ordinal && isActiveRun(candidate),
          );
          let nativeForkFailure: string | undefined;
          if (!sourceBusy) {
            // Rolled-back turns are no longer in the source conversation, so they cannot bound a fork.
            const rolledBackAttemptIds = new Set(
              sourceProjection.attempts
                .filter((attempt) =>
                  sourceProjection.runs.some(
                    (candidate) =>
                      candidate.id === attempt.runId && candidate.status === "rolled_back",
                  ),
                )
                .map((attempt) => attempt.id),
            );
            const forked = yield* Effect.result(
              session.forkThread({
                sourceProviderThread,
                sourceProviderTurns: sourceProjection.providerTurns.filter(
                  (turn) =>
                    turn.runAttemptId === null || !rolledBackAttemptIds.has(turn.runAttemptId),
                ),
                targetThreadId: projection.thread.id,
                modelSelection: run.modelSelection,
                runtimePolicy: resolvedRuntimePolicy,
                ...(sourceProviderTurn === undefined
                  ? {}
                  : { providerTurnId: sourceProviderTurn.id }),
              }),
            );
            if (forked._tag === "Success") return forked.success;
            if (input.willRetry === true) return yield* forked.failure;
            if (!(yield* isCurrentAttemptInStatus("starting"))) return undefined;
            // Retries are spent (e.g. the source's native session is gone): start fresh with portable history.
            yield* Effect.logWarning("Starting a native fork in a fresh native session", {
              driver: session.driver,
              providerThreadId: providerThread.id,
              sourceProviderThreadId: sourceProviderThread.id,
              runId,
              errorTag: forked.failure._tag,
            });
            nativeForkFailure = makeProviderFailure({
              cause: forked.failure,
              message: startFailureMessage(forked.failure),
              class: "provider_error",
            }).message;
          }
          const nativeForkFailed = nativeForkFailure !== undefined;
          const sourceItems = yield* ContextHandoffService.readForkHistoryItems(
            projectionStore,
            sourceProjection,
            sourceRun,
          );
          const createdAt = yield* DateTime.now;
          const handoff = yield* contextHandoffService.prepareProviderHandoff({
            threadId: projection.thread.id,
            targetRunId: run.id,
            transferId: nativeForkTransfer.id,
            fromProviderThreadIds: [sourceProviderThread.id],
            toProviderThreadId: providerThread.id,
            fromProviderInstanceId: sourceRun.providerInstanceId,
            toProviderInstanceId: run.providerInstanceId,
            coveredRunOrdinals: ContextHandoffService.visibleDeltaRunOrdinals(
              sourceProjection,
              sourceItems,
            ),
            strategy: "full_thread_summary",
            items: sourceItems,
            runs: sourceProjection.runs,
            createdAt,
          });
          const loaded = yield* loadFromProvider(
            session.ensureThread({
              threadId: projection.thread.id,
              title: projection.thread.title,
              modelSelection: run.modelSelection,
              runtimePolicy: resolvedRuntimePolicy,
              providerSessionId,
              existingProviderThread: nativeForkFailed
                ? { ...providerThread, nativeThreadRef: null, forkedFrom: null }
                : { ...providerThread, forkedFrom: null },
              // The failed fork may have left the adapter's session half-switched.
              ...(nativeForkFailed ? { forceNewNativeThread: true } : {}),
            }),
          );
          if (loaded === undefined) return undefined;
          portableForkFallback = handoff;
          effectiveHandoffs = [handoff, ...effectiveHandoffs];
          yield* eventSink.write({
            events: [
              {
                id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
                type: "context-handoff.updated",
                threadId: projection.thread.id,
                runId: run.id,
                providerInstanceId: run.providerInstanceId,
                occurredAt: createdAt,
                payload: handoff,
              },
              {
                id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
                type: "context-transfer.updated",
                threadId: projection.thread.id,
                runId: run.id,
                providerInstanceId: run.providerInstanceId,
                occurredAt: createdAt,
                payload: {
                  ...nativeForkTransfer,
                  targetProviderInstanceId: run.providerInstanceId,
                  status: "resolved_portable",
                  resolution: { strategy: "portable_context", contextHandoffId: handoff.id },
                  error: null,
                  updatedAt: createdAt,
                },
              },
              ...(nativeForkFailure === undefined
                ? []
                : [
                    {
                      id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
                      type: "turn-item.updated" as const,
                      threadId: projection.thread.id,
                      runId: run.id,
                      providerInstanceId: run.providerInstanceId,
                      occurredAt: createdAt,
                      payload: {
                        id: idAllocator.derive.runSignalTurnItem({
                          runId,
                          signal: "native-fork-fallback",
                        }),
                        threadId: projection.thread.id,
                        runId,
                        nodeId: rootNode.id,
                        providerThreadId: providerThread.id,
                        providerTurnId: null,
                        nativeItemRef: null,
                        parentItemId: null,
                        ordinal:
                          Math.max(
                            0,
                            ...projection.turnItems
                              .filter((item) => item.runId === runId)
                              .map((item) => item.ordinal),
                          ) + 1,
                        status: "completed" as const,
                        title: "Native fork failed",
                        startedAt: createdAt,
                        completedAt: createdAt,
                        updatedAt: createdAt,
                        type: "system_notice" as const,
                        message: `Could not fork the source conversation natively (${nativeForkFailure}). Started a fresh session with its history.`,
                      },
                    },
                  ]),
            ],
          });
          return loaded;
        }
        if (providerThread.nativeThreadRef === null) {
          // Pass the stored provider row for adoption; adapter-minted duplicates make activeProviderThreadId flap.
          return yield* loadFromProvider(
            session.ensureThread({
              threadId: projection.thread.id,
              title: projection.thread.title,
              modelSelection: run.modelSelection,
              runtimePolicy: resolvedRuntimePolicy,
              providerSessionId,
              existingProviderThread: providerThread,
            }),
          );
        }
        const uncertainDelivery = projection.contextHandoffs.some(
          (handoff) =>
            handoff.toProviderThreadId === providerThread.id &&
            handoff.delivery?.nativeThreadId === providerThread.nativeThreadRef?.nativeId &&
            handoff.delivery?.status === "pending",
        );
        const resumed = yield* Effect.result(
          uncertainDelivery || portableAccountResume
            ? Effect.fail(
                new ProviderAdapter.ProviderAdapterTurnStartError({
                  driver: session.driver,
                  threadId: projection.thread.id,
                  providerThreadId: providerThread.id,
                  runId,
                  cause: "Uncertain native history injection",
                }),
              )
            : session.resumeThread({
                providerThread,
                threadId: projection.thread.id,
                modelSelection: run.modelSelection,
                runtimePolicy: resolvedRuntimePolicy,
              }),
        );
        if (resumed._tag === "Success") {
          const context = handoffContextForThread(resumed.success);
          context.budget = yield* Effect.cached(context.budget);
          resumedHandoffContext = context;
          resumedRetryHandoff = yield* prepareRetryHandoff(context);
          const fits = yield* deliverContextHandoffs({
            handoffs: [...handoffs, ...resumedRetryHandoff],
            providerThread: { ...resumed.success, id: providerThread.id },
            budget: context.budget,
            resolveLegacyItem: yield* legacyItemFor({ ...resumed.success, id: providerThread.id }),
            deferInline: isCompactionCommandMessage(providerMessage) || goalCommand,
            alreadyDeliveredItemIds: context.deliveredItemIds,
            persist: () => Effect.void,
          }).pipe(
            Effect.as(true),
            Effect.catchTags({ ContextHandoffBudgetError: () => Effect.succeed(false) }),
          );
          if (fits) return resumed.success;
          const freshThread = { ...resumed.success, nativeThreadRef: null };
          const freshContext = handoffContextForThread(freshThread);
          const { handoff } = yield* recoveryHandoff;
          const fitsFresh = yield* deliverContextHandoffs({
            handoffs: withRecoveryHandoff(handoff),
            providerThread: freshThread,
            budget: freshContext.budget,
            resolveLegacyItem: yield* legacyItemFor(freshThread),
            alreadyDeliveredItemIds: freshContext.deliveredItemIds,
            persist: () => Effect.void,
          }).pipe(
            Effect.as(true),
            Effect.catchTags({ ContextHandoffBudgetError: () => Effect.succeed(false) }),
          );
          if (!fitsFresh) return resumed.success;
          const hasPendingWork = yield* (
            session.hasPendingBackgroundWorkForThread?.(resumed.success, {
              includeSubagents: true,
            }) ??
              session.hasPendingBackgroundWork ??
              Effect.succeed(false)
          );
          if (hasPendingWork) {
            return yield* loadFromProvider(
              Effect.fail(
                new ProviderAdapter.ProviderAdapterTurnStartError({
                  driver: session.driver,
                  threadId: projection.thread.id,
                  providerThreadId: providerThread.id,
                  runId,
                  cause: new ContextHandoffBackgroundWorkError(),
                }),
              ),
            );
          }
        }
        resumedHandoffContext = undefined;
        resumedRetryHandoff = [];
        if (!(yield* isCurrentAttemptInStatus("starting"))) return undefined;
        // Another client is still writing to the native thread. A fresh
        // session here would silently split the conversation from it.
        if (
          resumed._tag === "Failure" &&
          resumed.failure._tag === "ProviderAdapterThreadInUseError"
        ) {
          return yield* loadFromProvider(Effect.fail(resumed.failure));
        }

        yield* Effect.logWarning("Recovering provider context in a fresh native session", {
          driver: session.driver,
          providerThreadId: providerThread.id,
          runId,
          reason: uncertainDelivery
            ? "uncertain_history_delivery"
            : resumed._tag === "Success"
              ? "handoff_budget_exhausted"
              : "resume_failed",
          errorTag: resumed._tag === "Failure" ? resumed.failure._tag : "ContextHandoffBudgetError",
        });
        const replacement = yield* loadFromProvider(
          session.ensureThread({
            threadId: projection.thread.id,
            title: projection.thread.title,
            modelSelection: run.modelSelection,
            runtimePolicy: resolvedRuntimePolicy,
            providerSessionId,
            // Clear the native ref to force a fresh session while preserving row identity.
            existingProviderThread: { ...providerThread, nativeThreadRef: null },
            forceNewNativeThread: true,
          }),
        );
        if (replacement === undefined) return undefined;
        const { handoff, transferId, createdAt } = yield* recoveryHandoff;
        effectiveHandoffs = withRecoveryHandoff(handoff);
        resumeFellBack = true;
        const previousRun = projection.runs.findLast(
          (candidate) =>
            candidate.providerThreadId === providerThread.id &&
            candidate.ordinal < run.ordinal &&
            candidate.startedAt !== null,
        );
        // Stable per run so a retried start reuses the reserved run-start position.
        const handoffTurnItemId = idAllocator.derive.runSignalTurnItem({
          runId,
          signal: "resume-fallback-handoff",
        });
        const handoffTurnItem: OrchestrationV2TurnItem = {
          id: handoffTurnItemId,
          threadId: projection.thread.id,
          runId,
          nodeId: rootNode.id,
          providerThreadId: providerThread.id,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          // The summary is delivered ahead of this run's own handoffs and message.
          ordinal: yield* turnItemPositions.allocate({
            threadId: projection.thread.id,
            turnItemId: handoffTurnItemId,
            runId,
            runOrdinal: run.ordinal,
            placement: "run_start",
          }),
          status: "completed",
          title: "Recovered context",
          startedAt: createdAt,
          completedAt: createdAt,
          updatedAt: createdAt,
          type: "handoff",
          contextHandoffId: handoff.id,
          fromProviderThreadIds: handoff.fromProviderThreadIds,
          toProviderThreadId: handoff.toProviderThreadId,
          fromProviderInstanceIds: [providerThread.providerInstanceId],
          toProviderInstanceId: run.providerInstanceId,
          fromModelSelections: previousRun === undefined ? [] : [previousRun.modelSelection],
          toModel: run.modelSelection.model,
          strategy: handoff.strategy,
          summary: handoff.summaryText,
        };
        yield* eventSink.write({
          events: [
            {
              id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
              type: "context-handoff.updated",
              threadId: projection.thread.id,
              runId: run.id,
              providerInstanceId: run.providerInstanceId,
              occurredAt: createdAt,
              payload: handoff,
            },
            {
              id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
              type: "context-transfer.updated",
              threadId: projection.thread.id,
              runId: run.id,
              providerInstanceId: run.providerInstanceId,
              occurredAt: createdAt,
              payload: {
                id: transferId,
                type: "provider_handoff",
                sourceThreadId: projection.thread.id,
                targetThreadId: projection.thread.id,
                sourcePoint: { threadId: projection.thread.id },
                basePoint: null,
                sourceProviderInstanceId: providerThread.providerInstanceId,
                targetProviderInstanceId: run.providerInstanceId,
                targetRunId: run.id,
                status: "resolved_portable",
                resolution: { strategy: "portable_context", contextHandoffId: handoff.id },
                createdBy: "system",
                error: null,
                createdAt,
                updatedAt: createdAt,
                consumedAt: null,
              },
            },
          ],
        });
        recoveryTurnItem = handoffTurnItem;
        return replacement;
      });
      if (loadedProviderThread === undefined) return;
      const loadedKey = directoryKey(loadedProviderThread.nativeThreadRef?.nativeId);
      if (loadedKey !== receiptKey || resumeFellBack) {
        receiptKey = loadedKey;
        brief = prepareBrief(resumeFellBack ? undefined : loadedKey);
        userText = brief.text;
      }
      // Set the display name once, before the role briefing can become Codex's default title.
      if (
        coordinator?.enabled &&
        session.driver === "codex" &&
        session.applyThreadTitle &&
        loadedProviderThread.nativeThreadRef?.nativeId &&
        loadedProviderThread.nativeThreadRef.nativeId !== providerThread.nativeThreadRef?.nativeId
      ) {
        const titleNativeThread = session.applyThreadTitle;
        yield* Effect.gen(function* () {
          const project = Option.getOrUndefined(
            yield* projects.getById(projection.thread.projectId),
          );
          const title = project
            ? `${project.title} · ${projection.thread.title}`
            : projection.thread.title;
          yield* titleNativeThread({ providerThread: loadedProviderThread, title });
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not name new Core conversation in Codex", { cause }),
          ),
        );
      }
      if (!(yield* isCurrentAttemptInStatus("starting"))) {
        return;
      }
      const now = yield* DateTime.now;
      const handoffContext = resumedHandoffContext ?? handoffContextForThread(loadedProviderThread);
      const {
        sameNativeThread,
        handoffUsage,
        deliveredItemIds,
        acceptedAttempts,
        nativeInputRunIds,
        legacyInputRunIds,
        budget,
      } = handoffContext;
      if (nativeResume && !portableAccountResume && session.resumeTurn === undefined) {
        yield* settleStartFailure({
          signal: "resume-unsupported",
          title: "Native resume is unavailable",
          error: new ProviderAdapter.ProviderResumeUnsupportedError({
            driver: session.driver,
            providerThreadId: providerThread.id,
          }),
        });
        return;
      }
      const retryHandoff = resumedRetryHandoff ?? (yield* prepareRetryHandoff(handoffContext));
      const runningProviderThread: OrchestrationV2ProviderThread = {
        ...loadedProviderThread,
        contextUsage: handoffUsage,
        id: providerThread.id,
        driver: session.driver,
        providerInstanceId: run.providerInstanceId,
        providerSessionId,
        appThreadId: projection.thread.id,
        ownerNodeId: providerThread.ownerNodeId,
        firstRunOrdinal: providerThread.firstRunOrdinal ?? run.ordinal,
        lastRunOrdinal: run.ordinal,
        handoffIds:
          portableForkFallback === undefined
            ? providerThread.handoffIds
            : [...providerThread.handoffIds, portableForkFallback.id],
        forkedFrom: portableForkFallback === undefined ? providerThread.forkedFrom : null,
        status: "active",
        createdAt: providerThread.createdAt,
        updatedAt: now,
      };
      const runningRun: OrchestrationV2Run = {
        ...run,
        status: "running",
        startedAt: run.startedAt ?? now,
      };
      const runningAttempt: OrchestrationV2RunAttempt = {
        ...attempt,
        supportsNativeResume: session.resumeTurn !== undefined,
        ...(runningProviderThread.nativeThreadRef?.nativeId == null
          ? {}
          : { nativeThreadId: runningProviderThread.nativeThreadRef.nativeId }),
        status: "running",
        startedAt: now,
      };
      const runningRootNode: OrchestrationV2ExecutionNode = {
        ...rootNode,
        status: "running",
        startedAt: now,
      };
      const events: Array<OrchestrationV2DomainEvent> = [
        {
          id: yield* idAllocator.allocate.event({
            threadId: projection.thread.id,
            providerSessionId,
          }),
          type: "provider-session.updated",
          threadId: projection.thread.id,
          driver: session.driver,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: session.providerSession,
        },
        {
          id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
          type: "provider-thread.updated",
          threadId: projection.thread.id,
          driver: session.driver,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: runningProviderThread,
        },
        ...(nativeForkTransfer === undefined ||
        portableForkFallback !== undefined ||
        runningProviderThread.nativeThreadRef === null
          ? []
          : [
              {
                id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
                type: "context-transfer.updated" as const,
                threadId: projection.thread.id,
                runId: run.id,
                driver: session.driver,
                providerInstanceId: run.providerInstanceId,
                occurredAt: now,
                payload: {
                  ...nativeForkTransfer,
                  targetProviderInstanceId: run.providerInstanceId,
                  targetRunId: run.id,
                  status: "consumed" as const,
                  resolution: {
                    strategy: "native_fork" as const,
                    providerThreadRef: runningProviderThread.nativeThreadRef,
                  },
                  error: null,
                  updatedAt: now,
                  consumedAt: now,
                },
              },
            ]),
        // Shown only once the replacement session commits with the running transition.
        ...(recoveryTurnItem === undefined
          ? []
          : [
              {
                id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
                type: "turn-item.updated" as const,
                threadId: projection.thread.id,
                runId: run.id,
                providerInstanceId: run.providerInstanceId,
                occurredAt: now,
                payload: recoveryTurnItem,
              },
            ]),
        {
          id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
          type: "run.updated",
          threadId: projection.thread.id,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: runningRun,
        },
        {
          id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
          type: "run-attempt.updated",
          threadId: projection.thread.id,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: runningAttempt,
        },
        {
          id: yield* idAllocator.allocate.event({ threadId: projection.thread.id }),
          type: "node.updated",
          threadId: projection.thread.id,
          runId: run.id,
          nodeId: rootNode.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: runningRootNode,
        },
      ];
      const runningWrite = yield* eventSink.writeIfRunCurrent({
        threadId: projection.thread.id,
        runId: run.id,
        activeAttemptId: attempt.id,
        expectedStatus: "starting",
        events,
      });
      if (!runningWrite.committed) {
        return;
      }
      // Delegated (app_owned) children run their own runs; routing them here ingests their items twice.
      const routableSubagents = projection.subagents.filter(
        (subagent) =>
          subagent.origin === "provider_native" &&
          RunExecutionService.canRouteRelatedSubagent(subagent.status),
      );
      const persistHandoff = Effect.fn("ProviderTurnStartService.persist")(function* (
        handoff: OrchestrationV2ContextHandoff,
      ) {
        const updatedAt = yield* DateTime.now;
        yield* eventSink.write({
          events: [
            {
              id: yield* idAllocator.allocate.event({
                threadId: projection.thread.id,
              }),
              type: "context-handoff.updated",
              threadId: projection.thread.id,
              runId: run.id,
              providerInstanceId: run.providerInstanceId,
              occurredAt: updatedAt,
              payload: { ...handoff, updatedAt },
            },
          ],
        });
      });
      // A receipt belongs to the native history that actually accepted this prompt. A refused
      // start or a message-less native resume must leave the index eligible for redelivery.
      const indexedSession: typeof session =
        !receiptKey || !(coreProjectMain || projectWorker)
          ? session
          : {
              ...session,
              startTurn: (input) =>
                session.startTurn(input).pipe(
                  Effect.tap(() =>
                    Effect.sync(() => {
                      if (
                        !receiptKey ||
                        (!brief.index && directory === undefined) ||
                        !input.message.text.endsWith(brief.text)
                      )
                        return;
                      const old = acceptedBrief(receiptKey);
                      acceptedProjectIndexes.delete(receiptKey);
                      acceptedProjectIndexes.set(receiptKey, {
                        ...old,
                        taskScope,
                        ...(brief.index ? { memory: brief.index.receipt } : {}),
                        ...(taskContext === undefined ? {} : { taskContext }),
                        ...(directoryContent === undefined ? {} : { directoryContent }),
                      });
                      if (acceptedProjectIndexes.size > 128)
                        acceptedProjectIndexes.delete(acceptedProjectIndexes.keys().next().value!);
                    }),
                  ),
                ),
              ...(session.compactThread
                ? {
                    compactThread: (input) =>
                      session.compactThread!(input).pipe(
                        Effect.tap(() =>
                          Effect.sync(() => {
                            if (receiptKey) acceptedProjectIndexes.delete(receiptKey);
                          }),
                        ),
                      ),
                  }
                : {}),
            };
      const startWithHandoffs = Effect.fn("ProviderTurnStartService.startWithHandoffs")(
        function* (turnInput: Parameters<typeof session.startTurn>[0], compact = false) {
          const delivery = yield* deliverContextHandoffs({
            handoffs: [...effectiveHandoffs, ...retryHandoff],
            deferInline: compact || goalCommand,
            providerThread: runningProviderThread,
            budget,
            resolveLegacyItem: yield* legacyItemFor(runningProviderThread),
            alreadyDeliveredItemIds: deliveredItemIds,
            ...(session.injectHistory === undefined
              ? {}
              : {
                  inject: (history: ProviderAdapter.ProviderAdapterV2HistoricalContext) =>
                    session.injectHistory!({
                      providerThread: runningProviderThread,
                      ...history,
                    }),
                }),
            persist: persistHandoff,
          });
          if (!(yield* isCurrentAttemptInStatus("running"))) return;
          const start = compact ? indexedSession.compactThread! : indexedSession.startTurn;
          // Like history, the side chat context waits for a turn that sends a prompt.
          const sideChatContext =
            sideChatHandoff === undefined || compact || goalCommand
              ? ""
              : sideChatHandoff.summaryText;
          const context = [delivery.context, fixedPrefix(compact)]
            .filter((part) => part !== "")
            .join("\n\n");
          const { restartContinuationOfRunId: _resumedRunId, ...promptedInput } = turnInput;
          const continuationText =
            portableAccountResume && manualResume && !userText.trim()
              ? "Continue the unfinished task from the conversation history. Check existing work before repeating any operation."
              : userText;
          const text = goalCommand ? userText : withInlineContext(context, continuationText);
          const startInput = noteContinuation ? promptedInput : turnInput;
          const { resume: _resume, ...contextInput } = startInput;
          const { message: resumeMessage, resume: _resumeIntent, ...resumeInput } = startInput;
          const operation =
            turnInput.resume && context === "" && session.resumeTurn !== undefined
              ? session.resumeTurn({ ...resumeInput, messageId: resumeMessage.messageId })
              : start({
                  ...(context === "" ? startInput : contextInput),
                  message: {
                    ...turnInput.message,
                    text,
                  },
                  ...(text === continuationText
                    ? {}
                    : { inlineContextLength: text.length - continuationText.length }),
                });
          yield* operation.pipe(
            // Clear pending handoff markers for refused prompts so the next turn retains the native session.
            Effect.tapError((error) =>
              refusedBeforePrompt(error)
                ? delivery.unsent.pipe(
                    Effect.catchCause(() =>
                      Effect.logWarning("Failed to restore unsent context handoffs", {
                        runId: run.id,
                      }),
                    ),
                  )
                : Effect.void,
            ),
          );
          // After provider acceptance, failed delivery bookkeeping must not stop live ingestion.
          const nativeThreadId = runningProviderThread.nativeThreadRef?.nativeId;
          yield* Effect.forEach(
            [
              delivery.delivered,
              ...(sideChatContext === "" || sideChatHandoff === undefined || nativeThreadId == null
                ? []
                : [
                    persistHandoff({
                      ...sideChatHandoff,
                      toProviderThreadId: runningProviderThread.id,
                      delivery: { nativeThreadId, status: "inline" as const, itemIds: [] },
                    }),
                  ]),
            ],
            (record) =>
              record.pipe(
                Effect.catchCause(() =>
                  Effect.logWarning("Failed to record accepted context handoff delivery", {
                    runId: run.id,
                    deliveryStatus: "pending",
                  }),
                ),
              ),
            { discard: true },
          );
        },
        Effect.mapError((cause) =>
          cause._tag === "ProviderAdapterTurnStartError"
            ? cause
            : new ProviderAdapter.ProviderAdapterTurnStartError({
                driver: session.driver,
                threadId: projection.thread.id,
                providerThreadId: providerThread.id,
                runId: run.id,
                cause,
              }),
        ),
      );
      const deliverySession =
        effectiveHandoffs.length === 0 &&
        retryHandoff.length === 0 &&
        sideChatHandoff === undefined &&
        restartNote === "" &&
        !noteContinuation
          ? indexedSession
          : makeDeliverySession(indexedSession, startWithHandoffs);
      if (launchAccount && accountService) {
        const saved = yield* Effect.result(
          accountService.saveThreadExecutionBinding(input.threadId, launchAccount),
        );
        if (saved._tag === "Failure") {
          yield* settleStartFailure({
            signal: "provider-account-binding-failed",
            title: "Could not record the provider account for this turn",
            error: saved.failure,
          });
          return;
        }
      }
      return runExecution.startRootRun({
        commandId: CommandId.make(`command:effect:provider-turn.start:${run.id}`),
        appThread: projection.thread,
        ...(coreProjectMain ? { coreProjectMain: true } : {}),
        providerSessionId,
        session: deliverySession,
        run: runningRun,
        rootNode: runningRootNode,
        checkpointScope,
        providerThread: runningProviderThread,
        attempt: runningAttempt,
        attemptId: attempt.id,
        baseline,
        loadInheritedBackgroundTurnItems: runControls.loadInheritedBackgroundTurnItems,
        relatedThreadIds: routableSubagents.flatMap((subagent) =>
          subagent.childThreadId === null ? [] : [subagent.childThreadId],
        ),
        relatedProviderThreadIds: routableSubagents.flatMap((subagent) =>
          subagent.providerThreadId === null ? [] : [subagent.providerThreadId],
        ),
        providerTurnOrdinal:
          Math.max(
            0,
            ...projection.providerTurns
              .filter((turn) => turn.providerThreadId === providerThread.id)
              .map((turn) => turn.ordinal),
          ) + 1,
        resume: nativeResume && !portableAccountResume,
        ...(launchAccount && accountService
          ? {
              prepareAccountFailure,
              onAccountFailure,
              onAccountUsed: () => accountService.refreshAfterTurn(launchAccount),
            }
          : {}),
        nativeThreadHasTurns:
          nativeInputRunIds.size > 0 ||
          (legacyInputRunIds.size > 0 &&
            sameNativeThread &&
            !acceptedAttempts.some((source) => source.nativeThreadId !== undefined)),
        shouldStartProviderTurn: runControls.shouldStartProviderTurn,
        shouldFinalizeRun: runControls.shouldFinalizeRun,
        hasUnpairedRunInterruptRequest: runControls.hasUnpairedRunInterruptRequest,
        loadRunInterruptReason: runControls.loadRunInterruptReason,
        hasWorkspaceMoved: runControls.hasWorkspaceMoved,
        ...(coreProjectMain ? { hasYieldedToChild: runControls.hasYieldedToChild } : {}),
        loadUnsettledWork: runControls.loadUnsettledWork,
        message: {
          messageId: message.id,
          text: userText,
          ...(session.driver === "codex" &&
          !providerMessage.notification &&
          !providerMessage.delegatedCompletion
            ? { pluginMentions: codexPluginInputs(providerMessage.text) }
            : {}),
          attachments: providerMessage.attachments,
          createdBy: message.createdBy,
          creationSource: message.creationSource,
          ...(message.scheduledTaskId === undefined
            ? {}
            : { scheduledTaskId: message.scheduledTaskId }),
          ...(message.senderThreadId === undefined
            ? {}
            : { senderThreadId: message.senderThreadId }),
        },
        modelSelection: run.modelSelection,
        runtimePolicy: resolvedRuntimePolicy,
      });
    });

    return ProviderTurnStartServiceV2.of({
      start: Effect.fn("ProviderTurnStartService.start")(
        function* (input) {
          let startingRun: OrchestrationV2Run | undefined;
          const captureStartingRun = (run: OrchestrationV2Run) => {
            startingRun = run;
          };
          return yield* Effect.gen(function* () {
            // Storage cleanup removes worktrees under the same lease. Only startup
            // holds it; the provider turn runs after it is released.
            const { thread } = yield* projectionStore.getThreadRecords(input.threadId, []);
            const cwd =
              thread.worktreePath ??
              (yield* projects
                .getById(thread.projectId, { includeDeleted: true })
                .pipe(Effect.map((project) => Option.getOrUndefined(project)?.workspaceRoot)));
            const providerTurn = yield* cwd === undefined
              ? start(input, captureStartingRun)
              : withTurnStartReservation(
                  fileSystem,
                  path,
                  path.resolve(cwd),
                  thread.worktreePath === null
                    ? start(input, captureStartingRun)
                    : withWorkspaceLease(
                        path.resolve(thread.worktreePath),
                        start(input, captureStartingRun),
                      ),
                );
            if (providerTurn !== undefined) {
              // Run execution owns finalization after the running write. A later
              // failure must not settle a replacement attempt committed by steering.
              yield* providerTurn.pipe(
                Effect.catchCauseIf(
                  (cause) => !Cause.hasInterruptsOnly(cause),
                  (cause) =>
                    Effect.logWarning(
                      "Run execution failed after starting",
                      { runId: input.runId },
                      cause,
                    ),
                ),
              );
            }
          }).pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) =>
                Effect.fail(
                  new ProviderTurnStartError({
                    runId: input.runId,
                    cause: Cause.squash(cause),
                    ...(startingRun?.activeAttemptId == null || startingRun.rootNodeId == null
                      ? {}
                      : {
                          attemptId: startingRun.activeAttemptId,
                          rootNodeId: startingRun.rootNodeId,
                        }),
                  }),
                ),
            ),
          );
        },
        (effect, input) =>
          effect.pipe(
            Effect.mapError((cause) =>
              isProviderTurnStartError(cause)
                ? cause
                : new ProviderTurnStartError({ runId: input.runId, cause }),
            ),
          ),
      ),
      failStartingRun: Effect.fn("ProviderTurnStartService.failStartingRun")(
        function* ({ threadId, runId, attemptId, rootNodeId }) {
          const projection = yield* projectionStore.getTurnStartContext(threadId, runId);
          const run = projection.runs.find((candidate) => candidate.id === runId);
          if (
            run === undefined ||
            run.status !== "starting" ||
            run.activeAttemptId !== attemptId ||
            run.rootNodeId !== rootNodeId
          )
            return;
          const rootNode = projection.nodes.find((candidate) => candidate.id === run.rootNodeId);
          const attempt = projection.attempts.find(
            (candidate) => candidate.id === run.activeAttemptId,
          );
          if (rootNode === undefined || attempt === undefined) {
            return yield* new ProviderTurnStartRunStateMissingError({ runId });
          }
          yield* settleRunBeforeStart({
            run,
            rootNode,
            attempt,
            turnItems: projection.turnItems,
            signal: "provider-turn-start-failure",
            status: "failed",
            now: yield* DateTime.now,
            providerInstanceId: run.providerInstanceId,
            itemProviderThreadId: run.providerThreadId,
            item: {
              type: "error",
              title: "Turn failed to start",
              failure: makeProviderFailure({ message: START_GAVE_UP_MESSAGE }),
            },
          });
        },
        (effect, { runId }) =>
          effect.pipe(
            Effect.mapError((cause) =>
              isProviderTurnStartRunStateMissingError(cause)
                ? cause
                : new ProviderTurnStartError({ runId, cause }),
            ),
          ),
      ),
    });
  }),
);
