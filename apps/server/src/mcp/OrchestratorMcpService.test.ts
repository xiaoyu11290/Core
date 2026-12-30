import { resolveProjectCardReference } from "../orchestration-v2/projectCoordinator.ts";
import * as PubSub from "effect/PubSub";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  ComposerContextId,
  ContextTransferId,
  EnvironmentId,
  GitCommandError,
  MessageId,
  NodeId,
  ORCHESTRATOR_MCP_RUNNING_TASK_NEXT,
  type OrchestratorMcpCapabilitiesResult,
  type OrchestratorMcpListScheduledTasksInput,
  type Project,
  OrchestratorMcpTarget,
  type OrchestrationV2ThreadShell,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  ScheduledTaskId,
  ProjectId,
  ProjectChildState,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadProjection,
  type ServerProvider,
} from "@t3tools/contracts";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import { projectReportId, reportRevision } from "@t3tools/shared/coreProjectMemory";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as Core from "../orchestration-v2/CoreProjects.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as LegacyV1ThreadImporter from "../orchestration-v2/legacy/LegacyV1ThreadImporter.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  DispatchModeLimit,
  type DispatchModeRefusal,
} from "../orchestration-v2/DispatchModeLimit.ts";
import {
  OrchestratorDispatchError,
  OrchestratorProjectionError,
  OrchestratorThreadAboveModeLimitError,
} from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { buildUnavailableProviderSnapshot } from "../provider/unavailableProviderSnapshot.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import { idleThreadProjection, liveThreadShell } from "./McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";
import { resolveRuntimeMode } from "./delegatedTaskModes.ts";
import type { ProjectionRecordFilter } from "../orchestration-v2/ProjectionStore.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const decodeChildState = Schema.decodeEffect(ProjectChildState);
const decodeTarget = Schema.decodeUnknownEffect(OrchestratorMcpTarget);

const layerOrchestratorService = OrchestratorMcpService.layer.pipe(
  Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
  Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
);

it("maps an old worker ID only to an unambiguous owned card and always prefers exact current card IDs", () => {
  const w = ThreadId.make("worker"),
    a = ThreadId.make("card-A"),
    b = ThreadId.make("card-B");
  const one = { origin: "app_owned" as const, childThreadId: w, projectTaskThreadId: a };
  const two = { ...one, projectTaskThreadId: b };
  assert.deepEqual(resolveProjectCardReference([one, one], w), { matched: one, ambiguous: false });
  assert.deepEqual(resolveProjectCardReference([one, two], w), {
    matched: undefined,
    ambiguous: true,
  });
  assert.deepEqual(resolveProjectCardReference([one, two], b), { matched: two, ambiguous: false });
  assert.deepEqual(resolveProjectCardReference([{ ...one, origin: "provider_native" }], w), {
    matched: undefined,
    ambiguous: false,
  });
});

describe("OrchestratorMcpService", () => {
  it.effect("retries terminal acknowledgement with a fresh command id", () =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-ack-parent");
      const childThreadId = ThreadId.make("thread:mcp-ack-child");
      const childRunId = RunId.make("run:mcp-ack-child");
      const taskId = NodeId.make("node:mcp-ack-task");
      const resultTransferId = ContextTransferId.make("transfer:mcp-ack-result");
      const acknowledgementCommandIds = yield* Ref.make<ReadonlyArray<string>>([]);
      const acknowledgementAttempts = yield* Ref.make(0);
      const parentProjection = {
        thread: { id: parentThreadId },
        runs: [],
        subagents: [
          {
            id: taskId,
            threadId: parentThreadId,
            origin: "app_owned",
            childThreadId,
            driver: "codex",
            model: "gpt-5.6-terra",
            result: "terminal result",
            completionDelivery: { state: "pending" },
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;
      const childProjection = {
        thread: { id: childThreadId, title: "Child" },
        runs: [
          {
            id: childRunId,
            ordinal: 1,
            status: "completed",
            startedAt: DateTime.makeUnsafe("2026-10-03T10:00:00Z"),
            completedAt: DateTime.makeUnsafe("2026-10-03T10:10:00Z"),
          },
          {
            id: RunId.make("run:mcp-ack-continuation"),
            ordinal: 2,
            status: "failed",
            startedAt: DateTime.makeUnsafe("2026-10-03T10:02:00Z"),
            completedAt: DateTime.makeUnsafe("2026-10-03T10:05:00Z"),
          },
        ],
        contextTransfers: [
          {
            id: resultTransferId,
            type: "subagent_result",
            sourceThreadId: childThreadId,
            targetThreadId: parentThreadId,
            sourcePoint: { runId: childRunId },
          },
        ],
        messages: [
          {
            id: MessageId.make("message:mcp-ack-result"),
            runId: childRunId,
            role: "assistant",
            text: "terminal result",
            createdAt: DateTime.makeUnsafe("2026-10-03T10:10:00Z"),
            updatedAt: DateTime.makeUnsafe("2026-10-03T10:10:00Z"),
          },
        ],
        turnItems: [],
        subagents: [],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
      } as unknown as OrchestrationV2ThreadProjection;
      let hasNestedWork = true;
      let settleAfterTaskRead = false;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.sync(() => {
              if (threadId !== parentThreadId) {
                return hasNestedWork
                  ? {
                      ...childProjection,
                      contextTransfers: [],
                      subagents: [
                        { ...parentProjection.subagents[0]!, status: "running" as const },
                      ],
                    }
                  : childProjection;
              }
              const snapshot = hasNestedWork
                ? {
                    ...parentProjection,
                    subagents: parentProjection.subagents.map((task) => ({
                      ...task,
                      result: null,
                      status: "running" as const,
                    })),
                  }
                : parentProjection;
              if (settleAfterTaskRead) {
                settleAfterTaskRead = false;
                hasNestedWork = false;
              }
              return snapshot;
            }),
          delegatedTaskResultPending: () => Effect.succeed(false),
          dispatch: (command) =>
            Ref.update(acknowledgementCommandIds, (commandIds) => [
              ...commandIds,
              String(command.commandId),
            ]).pipe(
              Effect.andThen(Ref.updateAndGet(acknowledgementAttempts, (count) => count + 1)),
              Effect.flatMap((attempt) =>
                attempt === 1
                  ? Effect.fail(new Error("simulated acknowledgement failure") as never)
                  : Effect.succeed({} as never),
              ),
            ),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-ack"),
        requestNamespace: "provider-session:mcp-ack",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-ack",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const pending = yield* service.taskStatus(scope, taskId);
        assert.equal(pending.status, "running");
        assert.equal(pending.workState, "waiting_for_children");
        assert.isNull(pending.summary);
        assert.isNull(pending.resultContextTransferId);
        assert.equal(yield* Ref.get(acknowledgementAttempts), 0);
        hasNestedWork = false;
        const error = yield* service.taskStatus(scope, taskId).pipe(Effect.flip);
        assert.equal(error.code, "orchestration_error");

        // Completion lands after task selection, before the remaining parent/child reads.
        hasNestedWork = true;
        settleAfterTaskRead = true;
        const result = yield* service.taskStatus(scope, taskId);
        assert.equal(result.status, "completed");
        assert.equal(result.summary, "terminal result");
        assert.equal(result.latestTerminalRunId, childRunId);
        assert.equal(result.latestTerminalStatus, "completed");
        assert.equal(result.resultContextTransferId, resultTransferId);
        const commandIds = yield* Ref.get(acknowledgementCommandIds);
        assert.equal(commandIds.length, 2);
        assert.notEqual(commandIds[0], commandIds[1]);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect("reports a restart-cut child as working until its continuation settles", () =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-restart-parent");
      const childThreadId = ThreadId.make("thread:mcp-restart-child");
      const taskId = NodeId.make("node:mcp-restart-task");
      const cutRunId = RunId.make("run:mcp-restart-child");
      const continuationRunId = RunId.make("run:mcp-restart-continuation");
      const dispatched = yield* Ref.make(0);
      let awaitsRestart = true;
      let readFails = true;
      const parentProjection = {
        thread: { id: parentThreadId },
        runs: [],
        contextTransfers: [],
        subagents: [
          {
            id: taskId,
            threadId: parentThreadId,
            origin: "app_owned",
            childThreadId,
            driver: "codex",
            model: "gpt-5.6-terra",
            status: "running",
            result: null,
            completionDelivery: { state: "pending" },
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;
      const childProjection = {
        thread: { id: childThreadId, title: "Child" },
        runs: [
          {
            id: cutRunId,
            ordinal: 1,
            status: "cancelled",
            delegatedTaskId: taskId,
            startedAt: DateTime.makeUnsafe("2026-10-03T10:00:00Z"),
            completedAt: DateTime.makeUnsafe("2026-10-03T10:05:00Z"),
          },
          { id: RunId.make("run:mcp-restart-later"), ordinal: 2, status: "running" },
        ],
        contextTransfers: [],
        messages: [],
        subagents: [],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
        turnItems: [],
      } as unknown as OrchestrationV2ThreadProjection;
      let childRuns = childProjection.runs;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.succeed(
              threadId === parentThreadId
                ? parentProjection
                : { ...childProjection, runs: childRuns },
            ),
          delegatedTaskResultPending: () =>
            readFails
              ? Effect.fail(new OrchestratorProjectionError({ threadId: childThreadId }))
              : Effect.succeed(awaitsRestart),
          dispatch: () => Ref.update(dispatched, (count) => count + 1).pipe(Effect.as({} as never)),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-restart"),
        requestNamespace: "provider-session:mcp-restart",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-restart",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const failed = yield* service.taskStatus(scope, taskId).pipe(Effect.flip);
        assert.equal(failed.code, "orchestration_error");
        assert.equal(yield* Ref.get(dispatched), 0);
        readFails = false;
        const held = yield* service.taskStatus(scope, taskId);
        assert.equal(held.status, "running");
        assert.equal(held.workState, "working");
        assert.isNull(held.summary);
        assert.isNull(held.latestTerminalRunId);
        assert.isNull(held.latestTerminalStatus);
        assert.equal(yield* Ref.get(dispatched), 0);

        const continuationRun = {
          id: continuationRunId,
          ordinal: 3,
          status: "running",
          delegatedTaskId: taskId,
          startedAt: DateTime.makeUnsafe("2026-10-03T10:06:00Z"),
          restartContinuationOfRunId: cutRunId,
        } as unknown as (typeof childRuns)[number];
        childRuns = [...childProjection.runs, continuationRun];
        const continuing = yield* service.taskStatus(scope, taskId);
        assert.equal(continuing.status, "running");
        assert.isNull(continuing.latestTerminalRunId);
        assert.isNull(continuing.latestTerminalStatus);

        // A second restart cut the continuation, and its own continuation declined.
        childRuns = [
          ...childProjection.runs,
          {
            ...continuationRun,
            status: "cancelled",
            completedAt: DateTime.makeUnsafe("2026-10-03T10:10:00Z"),
          },
        ];
        awaitsRestart = false;
        const settled = yield* service.taskStatus(scope, taskId);
        assert.equal(settled.status, "cancelled");
        assert.equal(settled.latestTerminalRunId, continuationRunId);
        assert.equal(settled.latestTerminalStatus, "cancelled");
        assert.equal(yield* Ref.get(dispatched), 1);

        // A continuation cancelled before it started leaves the cut run as the result.
        childRuns = [
          ...childProjection.runs,
          { ...continuationRun, status: "cancelled", startedAt: null },
        ];
        const unstarted = yield* service.taskStatus(scope, taskId);
        assert.equal(unstarted.latestTerminalRunId, cutRunId);
        assert.equal(unstarted.latestTerminalStatus, "cancelled");

        // That unstarted continuation was itself continued, so the whole chain is still live.
        childRuns = [
          ...childProjection.runs,
          { ...continuationRun, status: "cancelled", startedAt: null },
          {
            ...continuationRun,
            id: RunId.make("run:mcp-restart-continuation-2"),
            ordinal: 4,
            restartContinuationOfRunId: continuationRunId,
          },
        ];
        const chained = yield* service.taskStatus(scope, taskId);
        assert.isNull(chained.latestTerminalRunId);
        assert.isNull(chained.latestTerminalStatus);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect("reports a child run the provider has not started yet as starting", () =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-starting-parent");
      const childThreadId = ThreadId.make("thread:mcp-starting-child");
      const childRunId = RunId.make("run:mcp-starting-child");
      const taskId = NodeId.make("node:mcp-starting-task");
      const parentProjection = {
        thread: { id: parentThreadId },
        runs: [],
        contextTransfers: [],
        subagents: [
          {
            id: taskId,
            threadId: parentThreadId,
            origin: "app_owned",
            childThreadId,
            driver: "codex",
            model: "gpt-5.6-terra",
            status: "running",
            result: null,
            completionDelivery: null,
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;
      let providerStarted = false;
      const childProjection = () =>
        ({
          thread: { id: childThreadId, title: "Child task" },
          runs: [
            {
              id: childRunId,
              ordinal: 1,
              status: providerStarted ? "running" : "starting",
              startedAt: providerStarted ? DateTime.makeUnsafe("2026-10-24T10:00:00Z") : null,
              delegatedTaskId: taskId,
            },
          ],
          contextTransfers: [],
          messages: [],
          subagents: [],
          providerThreads: [{ status: "not_loaded", pendingBackgroundTasks: [] }],
          providerTurns: [],
          runtimeRequests: [],
          turnItems: [],
        }) as unknown as OrchestrationV2ThreadProjection;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.succeed(threadId === parentThreadId ? parentProjection : childProjection()),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-starting"),
        requestNamespace: "provider-session:mcp-starting",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-starting",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const waiting = yield* service.taskStatus(scope, taskId);
        assert.equal(waiting.status, "starting");
        assert.equal(waiting.workState, "working");
        assert.equal(waiting.childRunId, childRunId);
        providerStarted = true;
        const started = yield* service.taskStatus(scope, taskId);
        assert.equal(started.status, "running");
        assert.equal(started.workState, "working");
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect("tells the parent to end its turn only while its task still runs", () =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-next-parent");
      const childThreadId = ThreadId.make("thread:mcp-next-child");
      const taskId = NodeId.make("node:mcp-next-task");
      let finished = false;
      let pendingRequest = false;
      const parentProjection = () =>
        ({
          thread: { id: parentThreadId },
          runs: [],
          contextTransfers: [],
          subagents: [
            {
              id: taskId,
              threadId: parentThreadId,
              origin: "app_owned",
              childThreadId,
              driver: "codex",
              model: "gpt-5.6-terra",
              status: finished ? "completed" : "running",
              result: finished ? "done" : null,
              completionDelivery: { state: "pending" },
            },
          ],
        }) as unknown as OrchestrationV2ThreadProjection;
      const childRun = () => ({
        id: RunId.make("run:mcp-next-child"),
        ordinal: 1,
        status: finished ? ("completed" as const) : ("running" as const),
        delegatedTaskId: taskId,
      });
      const childProjection = () =>
        ({
          thread: { id: childThreadId, title: "Child task" },
          runs: [childRun()],
          contextTransfers: [],
          messages: [],
          subagents: [],
          providerThreads: [],
          providerTurns: [],
          runtimeRequests: pendingRequest ? [{ status: "pending" }] : [],
          nodes: [],
          turnItems: [],
        }) as unknown as OrchestrationV2ThreadProjection;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.succeed(threadId === parentThreadId ? parentProjection() : childProjection()),
          getThreadShell: (threadId) => Effect.succeed(liveThreadShell(threadId)),
          getProjectThreadRecords: () => Effect.succeed(childProjection()),
          waitForThread: () =>
            Effect.succeed({
              threadId: childThreadId,
              run: childRun() as unknown as OrchestrationV2ThreadProjection["runs"][number],
              timedOut: !finished,
            }),
          dispatch: () => Effect.succeed({} as never),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-next"),
        requestNamespace: "provider-session:mcp-next",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-next",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const running = yield* service.taskStatus(scope, taskId);
        assert.equal(running.status, "running");
        assert.equal(running.next, ORCHESTRATOR_MCP_RUNNING_TASK_NEXT);
        const waiting = yield* service.waitForThread(scope, { threadId: childThreadId });
        assert.isTrue(waiting.timedOut);
        assert.equal(waiting.next, ORCHESTRATOR_MCP_RUNNING_TASK_NEXT);

        // A child waiting on a question or approval needs an answer, not a wake.
        pendingRequest = true;
        const asking = yield* service.waitForThread(scope, { threadId: childThreadId });
        assert.isTrue(asking.timedOut);
        assert.notProperty(asking, "next");
        pendingRequest = false;

        finished = true;
        const completed = yield* service.taskStatus(scope, taskId);
        assert.equal(completed.status, "completed");
        assert.notProperty(completed, "next");
        const waited = yield* service.waitForThread(scope, { threadId: childThreadId });
        assert.equal(waited.status, "completed");
        assert.notProperty(waited, "next");
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect("does not dispose delivery when a nonterminal task has no active child run", () =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-cancel-parent");
      const childThreadId = ThreadId.make("thread:mcp-cancel-child");
      const taskId = NodeId.make("node:mcp-cancel-task");
      const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const parentProjection = {
        thread: { id: parentThreadId },
        runs: [],
        contextTransfers: [],
        subagents: [
          {
            id: taskId,
            threadId: parentThreadId,
            origin: "app_owned",
            childThreadId,
            driver: "codex",
            model: "gpt-5.6-terra",
            result: null,
            completionDelivery: { state: "pending" },
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;
      const childProjection = {
        thread: { id: childThreadId, title: "Child" },
        runs: [],
        contextTransfers: [],
        messages: [],
        subagents: [],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
      } as unknown as OrchestrationV2ThreadProjection;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.succeed(threadId === parentThreadId ? parentProjection : childProjection),
          getThreadShell: (threadId) => Effect.succeed(liveThreadShell(threadId)),
          listAppOwnedChildThreadIds: () => Effect.succeed([]),
          dispatch: (command) =>
            Ref.update(dispatched, (commands) => [...commands, command]).pipe(
              Effect.as({} as never),
            ),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-cancel"),
        requestNamespace: "provider-session:mcp-cancel",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-cancel",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const error = yield* service
          .cancelTask(scope, { taskId, clientRequestId: "cancel-unstarted-task" })
          .pipe(Effect.flip);
        assert.equal(error.code, "task_not_cancellable");
        assert.deepEqual(yield* Ref.get(dispatched), []);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect.each(["no runs", "a finished run"] as const)(
    "cancels an orphaned follow-up through its parent when the child has %s",
    (childState) =>
      Effect.gen(function* () {
        const parentThreadId = ThreadId.make("thread:mcp-orphan-parent");
        const childThreadId = ThreadId.make("thread:mcp-orphan-child");
        const taskId = NodeId.make("node:mcp-orphan-task");
        const parentRunId = RunId.make("run:mcp-orphan-parent");
        const dispatched = yield* Ref.make<ReadonlyArray<OrchestrationV2ServerCommand>>([]);
        const status = yield* Ref.make("running");
        const parentProjection = (taskStatus: string) =>
          ({
            thread: { id: parentThreadId },
            runs: [],
            contextTransfers: [],
            subagents: [
              {
                id: taskId,
                threadId: parentThreadId,
                runId: parentRunId,
                origin: "app_owned",
                childThreadId,
                driver: "codex",
                model: "gpt-5.6-terra",
                status: taskStatus,
                result: null,
                completionDelivery: { state: "pending" },
              },
            ],
          }) as unknown as OrchestrationV2ThreadProjection;
        // A finished run whose binding to the follow-up was lost.
        const childProjection = {
          thread: { id: childThreadId, title: "Child" },
          runs:
            childState === "no runs"
              ? []
              : [{ id: RunId.make("run:mcp-orphan-child"), ordinal: 1, status: "completed" }],
          contextTransfers: [],
          messages: [],
          subagents: [],
          providerThreads: [],
          providerTurns: [],
          runtimeRequests: [],
          turnItems: [],
        } as unknown as OrchestrationV2ThreadProjection;
        const layerDependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: (threadId) =>
              threadId === parentThreadId
                ? Effect.map(Ref.get(status), parentProjection)
                : Effect.succeed(childProjection),
            getThreadShell: (threadId) => Effect.succeed(liveThreadShell(threadId)),
            listAppOwnedChildThreadIds: () => Effect.succeed([]),
            delegatedTaskResultPending: () => Effect.succeed(false),
            stopDelegatedTasks: () => Effect.void,
            cancelDelegatedTask: ({ command }) =>
              Ref.update(dispatched, (commands) => [...commands, command]),
            // The orchestrator's subagent.stop repair is covered in ThreadStop.test.ts.
            dispatch: (command) =>
              Ref.update(dispatched, (commands) => [...commands, command]).pipe(
                Effect.andThen(
                  command.type === "subagent.stop" ? Ref.set(status, "cancelled") : Effect.void,
                ),
                Effect.as({} as never),
              ),
          }),
          ServerSettings.layerTest(),
          Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
          Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
            list: () => Effect.succeed([]),
          }),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );
        const scope: McpInvocationScope = {
          environmentId: EnvironmentId.make("environment:mcp-orphan"),
          requestNamespace: "provider-session:mcp-orphan",
          thread: {
            threadId: parentThreadId,
            providerSessionId: "provider-session:mcp-orphan",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
        };

        yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const result = yield* service.cancelTask(scope, {
            taskId,
            clientRequestId: "cancel-orphan-task",
          });
          assert.deepEqual(result, { taskId, status: "cancelled" });
          const commands = yield* Ref.get(dispatched);
          // A child whose run finished can still run another turn's work, so it is stopped too.
          assert.deepEqual(
            commands.flatMap((command) =>
              command.type === "thread.stop" ? [command.threadId] : [],
            ),
            childState === "a finished run" ? [childThreadId] : [],
          );
          const stop = commands.find((command) => command.type === "subagent.stop");
          if (stop?.type !== "subagent.stop") return;
          assert.deepEqual(
            { threadId: stop.threadId, runId: stop.runId, subagentId: stop.subagentId },
            { threadId: parentThreadId, runId: parentRunId, subagentId: taskId },
          );
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
      }),
  );

  it.effect("does not dispose delivery when the child stop fails", () =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-cancel-failed-parent");
      const childThreadId = ThreadId.make("thread:mcp-cancel-failed-child");
      const childRunId = RunId.make("run:mcp-cancel-failed-child");
      const taskId = NodeId.make("node:mcp-cancel-failed-task");
      const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const parentProjection = {
        thread: { id: parentThreadId },
        runs: [],
        contextTransfers: [],
        subagents: [
          {
            id: taskId,
            threadId: parentThreadId,
            origin: "app_owned",
            childThreadId,
            driver: "codex",
            model: "gpt-5.6-terra",
            result: null,
            completionDelivery: { state: "pending" },
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;
      const childProjection = {
        thread: { id: childThreadId, title: "Child" },
        runs: [{ id: childRunId, status: "running" }],
        contextTransfers: [],
        messages: [],
        subagents: [],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
      } as unknown as OrchestrationV2ThreadProjection;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.succeed(threadId === parentThreadId ? parentProjection : childProjection),
          getThreadShell: (threadId) => Effect.succeed(liveThreadShell(threadId)),
          listAppOwnedChildThreadIds: () => Effect.succeed([]),
          dispatch: (command) =>
            Ref.update(dispatched, (commands) => [...commands, command]).pipe(
              Effect.andThen(Effect.fail(new Error("simulated stop failure") as never)),
            ),
          stopDelegatedTasks: () => Effect.void,
          cancelDelegatedTask: ({ command, stopDescendants }) =>
            stopDescendants(() => Effect.die("No remote descendants in this test")).pipe(
              Effect.andThen(Ref.update(dispatched, (commands) => [...commands, command])),
              Effect.andThen(
                Effect.fail(
                  new OrchestratorDispatchError({
                    commandId: command.commandId,
                    commandType: command.type,
                    cause: new Error("simulated stop failure"),
                  }) as never,
                ),
              ),
            ),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-cancel-failed"),
        requestNamespace: "provider-session:mcp-cancel-failed",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-cancel-failed",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const error = yield* service
          .cancelTask(scope, { taskId, clientRequestId: "cancel-failed-task" })
          .pipe(Effect.flip);
        assert.equal(error.code, "task_not_cancellable");
        assert.equal(
          error.message,
          `Unable to stop delegated task ${taskId}: simulated stop failure`,
        );
        assert.deepEqual(
          (yield* Ref.get(dispatched)).map((command) => (command as { type: string }).type),
          ["thread.stop"],
        );
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect("returns cancel requested when post-stop disposal fails", () =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-cancel-dispose-failed-parent");
      const childThreadId = ThreadId.make("thread:mcp-cancel-dispose-failed-child");
      const childRunId = RunId.make("run:mcp-cancel-dispose-failed-child");
      const taskId = NodeId.make("node:mcp-cancel-dispose-failed-task");
      const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const parentProjection = {
        thread: { id: parentThreadId },
        runs: [],
        contextTransfers: [],
        subagents: [
          {
            id: taskId,
            threadId: parentThreadId,
            origin: "app_owned",
            childThreadId,
            driver: "codex",
            model: "gpt-5.6-terra",
            result: null,
            completionDelivery: { state: "pending" },
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;
      const childProjection = {
        thread: { id: childThreadId, title: "Child" },
        runs: [{ id: childRunId, status: "running" }],
        contextTransfers: [],
        messages: [],
        subagents: [],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
      } as unknown as OrchestrationV2ThreadProjection;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.succeed(threadId === parentThreadId ? parentProjection : childProjection),
          getThreadShell: (threadId) => Effect.succeed(liveThreadShell(threadId)),
          listAppOwnedChildThreadIds: () => Effect.succeed([]),
          dispatch: (command) =>
            Ref.update(dispatched, (commands) => [...commands, command]).pipe(
              Effect.andThen(
                command.type === "delegated_task.completion-delivery.dispose"
                  ? Effect.fail(new Error("simulated disposal failure") as never)
                  : Effect.succeed({} as never),
              ),
            ),
          stopDelegatedTasks: () => Effect.void,
          cancelDelegatedTask: ({ command, stopDescendants }) =>
            stopDescendants(() => Effect.die("No remote descendants in this test")).pipe(
              Effect.andThen(Ref.update(dispatched, (commands) => [...commands, command])),
            ),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-cancel-dispose-failed"),
        requestNamespace: "provider-session:mcp-cancel-dispose-failed",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-cancel-dispose-failed",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const result = yield* service.cancelTask(scope, {
          taskId,
          clientRequestId: "cancel-dispose-failed-task",
        });
        assert.equal(result.status, "cancel_requested");
        assert.deepEqual(
          (yield* Ref.get(dispatched)).map((command) => (command as { type: string }).type),
          ["thread.stop", "delegated_task.completion-delivery.dispose"],
        );
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect(
    "reports the dispatch cause instead of the generic wrapper when disposing a finished task's completion delivery fails",
    () =>
      Effect.gen(function* () {
        const parentThreadId = ThreadId.make("thread:mcp-cancel-dispose-cause-parent");
        const childThreadId = ThreadId.make("thread:mcp-cancel-dispose-cause-child");
        const taskId = NodeId.make("node:mcp-cancel-dispose-cause-task");
        const parentProjection = {
          thread: { id: parentThreadId },
          runs: [],
          contextTransfers: [],
          subagents: [
            {
              id: taskId,
              threadId: parentThreadId,
              origin: "app_owned",
              childThreadId,
              driver: "codex",
              model: "gpt-5.6-terra",
              status: "completed",
              result: "Done.",
              completionDelivery: { state: "pending" },
            },
          ],
        } as unknown as OrchestrationV2ThreadProjection;
        const childProjection = {
          thread: { id: childThreadId, title: "Child" },
          runs: [],
          contextTransfers: [],
          messages: [],
          subagents: [],
          providerThreads: [],
          providerTurns: [],
          runtimeRequests: [],
        } as unknown as OrchestrationV2ThreadProjection;
        const layerDependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: (threadId) =>
              Effect.succeed(threadId === parentThreadId ? parentProjection : childProjection),
            getThreadShell: (threadId) => Effect.succeed(liveThreadShell(threadId)),
            listAppOwnedChildThreadIds: () => Effect.succeed([]),
            stopDelegatedTasks: () => Effect.void,
            cancelDelegatedTask: () => Effect.void,
            dispatch: (command) =>
              command.type === "delegated_task.completion-delivery.dispose"
                ? Effect.fail(
                    new OrchestratorDispatchError({
                      commandId: command.commandId,
                      commandType: command.type,
                      cause: new Error("refused by the orchestrator"),
                    }) as never,
                  )
                : Effect.succeed({} as never),
          }),
          ServerSettings.layerTest(),
          Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
          Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
            list: () => Effect.succeed([]),
          }),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );
        const scope: McpInvocationScope = {
          environmentId: EnvironmentId.make("environment:mcp-cancel-dispose-cause"),
          requestNamespace: "provider-session:mcp-cancel-dispose-cause",
          thread: {
            threadId: parentThreadId,
            providerSessionId: "provider-session:mcp-cancel-dispose-cause",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
        };
        const error = yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          return yield* service
            .cancelTask(scope, { taskId, clientRequestId: "cancel-dispose-dispatch-cause" })
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
        assert.equal(error.code, "orchestration_error");
        assert.equal(
          error.message,
          `Unable to dispose delegated task ${taskId} completion delivery: refused by the orchestrator`,
        );
      }),
  );

  it.effect("refuses to cancel a task whose child now runs above the parent's modes", () =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-cancel-dispose-failed-parent");
      const childThreadId = ThreadId.make("thread:mcp-cancel-dispose-failed-child");
      const childRunId = RunId.make("run:mcp-cancel-dispose-failed-child");
      const taskId = NodeId.make("node:mcp-cancel-dispose-failed-task");
      const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const parentProjection = {
        thread: { id: parentThreadId, runtimeMode: "approval-required", interactionMode: "plan" },
        runs: [],
        contextTransfers: [],
        subagents: [
          {
            id: taskId,
            threadId: parentThreadId,
            origin: "app_owned",
            childThreadId,
            driver: "codex",
            model: "gpt-5.6-terra",
            result: null,
            completionDelivery: { state: "pending" },
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;
      const childProjection = {
        thread: { id: childThreadId, title: "Child" },
        runs: [{ id: childRunId, status: "running" }],
        contextTransfers: [],
        messages: [],
        subagents: [],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
      } as unknown as OrchestrationV2ThreadProjection;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.succeed(threadId === parentThreadId ? parentProjection : childProjection),
          getThreadShell: (threadId) => Effect.succeed(liveThreadShell(threadId)),
          listAppOwnedChildThreadIds: () => Effect.succeed([]),
          dispatch: (command) =>
            Ref.update(dispatched, (commands) => [...commands, command]).pipe(
              Effect.andThen(
                command.type === "delegated_task.completion-delivery.dispose"
                  ? Effect.fail(new Error("simulated disposal failure") as never)
                  : Effect.succeed({} as never),
              ),
            ),
          stopDelegatedTasks: () => Effect.void,
          cancelDelegatedTask: ({ command, stopDescendants }) =>
            stopDescendants(() => Effect.die("No remote descendants in this test")).pipe(
              Effect.andThen(Ref.update(dispatched, (commands) => [...commands, command])),
            ),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-cancel-dispose-failed"),
        requestNamespace: "provider-session:mcp-cancel-dispose-failed",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-cancel-dispose-failed",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const error = yield* service
          .cancelTask(scope, { taskId, clientRequestId: "cancel-above-modes" })
          .pipe(Effect.flip);
        assert.equal(error.code, "runtime_mode_escalation_denied");
        assert.deepEqual(yield* Ref.get(dispatched), []);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  const cancelOverRaisedGrandchild = (child: {
    readonly deleted: boolean;
    readonly raisedDuringStop?: boolean;
  }) =>
    Effect.gen(function* () {
      const parentThreadId = ThreadId.make("thread:mcp-cancel-grandchild-parent");
      const childThreadId = ThreadId.make("thread:mcp-cancel-grandchild-child");
      const grandchildThreadId = ThreadId.make("thread:mcp-cancel-grandchild-grandchild");
      const taskId = NodeId.make("node:mcp-cancel-grandchild-task");
      const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const stoppedBelow = yield* Ref.make(false);
      const subagentReads = yield* Ref.make<ReadonlyArray<ProjectionRecordFilter | undefined>>([]);
      const appOwnedTask = (
        id: string,
        threadId: ThreadId,
        childId: ThreadId,
        settled?: "settled",
      ) => ({
        id: NodeId.make(id),
        threadId,
        origin: "app_owned",
        childThreadId: childId,
        driver: "codex",
        model: "gpt-5.6-terra",
        status: settled === undefined ? "running" : "completed",
        result: settled === undefined ? null : "Done.",
        completionDelivery: { state: settled === undefined ? "pending" : "delivered" },
      });
      // Older tasks the parent and child dispatched and that have long settled.
      const settledThreadId = ThreadId.make("thread:mcp-cancel-grandchild-settled");
      const projections = new Map([
        [
          parentThreadId,
          {
            thread: {
              id: parentThreadId,
              runtimeMode: "approval-required",
              interactionMode: "default",
            },
            runs: [],
            contextTransfers: [],
            subagents: [
              appOwnedTask(
                "node:mcp-cancel-grandchild-old",
                parentThreadId,
                settledThreadId,
                "settled",
              ),
              appOwnedTask(taskId, parentThreadId, childThreadId),
            ],
          },
        ],
        [
          childThreadId,
          {
            thread: { id: childThreadId, title: "Child" },
            runs: [{ id: RunId.make("run:mcp-cancel-grandchild-child"), status: "running" }],
            contextTransfers: [],
            messages: [],
            subagents: [
              appOwnedTask(
                "node:mcp-cancel-grandchild-done",
                childThreadId,
                settledThreadId,
                "settled",
              ),
              appOwnedTask("node:mcp-cancel-grandchild-below", childThreadId, grandchildThreadId),
            ],
            providerThreads: [],
            providerTurns: [],
            runtimeRequests: [],
          },
        ],
        [
          settledThreadId,
          {
            thread: { id: settledThreadId },
            runs: [],
            contextTransfers: [],
            messages: [],
            subagents: [],
            providerThreads: [],
            runtimeRequests: [],
          },
        ],
        [
          grandchildThreadId,
          {
            thread: { id: grandchildThreadId },
            runs: [],
            contextTransfers: [],
            messages: [],
            subagents: [],
            providerThreads: [],
            providerTurns: [],
            runtimeRequests: [],
          },
        ],
      ]) as unknown as ReadonlyMap<ThreadId, OrchestrationV2ThreadProjection>;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (threadId, fields, filter) =>
            ((fields as ReadonlyArray<string>).includes("subagents")
              ? Ref.update(subagentReads, (reads) => [...reads, filter])
              : Effect.void
            ).pipe(Effect.as(projections.get(threadId)!)),
          listAppOwnedChildThreadIds: (threadId) =>
            Effect.succeed(
              projections
                .get(threadId)!
                .subagents.flatMap((task) =>
                  task.origin === "app_owned" && task.childThreadId !== null
                    ? [task.childThreadId]
                    : [],
                ),
            ),
          getThreadShell: (threadId) =>
            Effect.succeed(
              threadId === grandchildThreadId && child.raisedDuringStop !== true
                ? liveThreadShell(threadId)
                : threadId === childThreadId && child.deleted
                  ? null
                  : liveThreadShell(threadId, { runtimeMode: "approval-required" }),
            ),
          dispatch: (command) =>
            Ref.update(dispatched, (commands) => [...commands, command]).pipe(
              Effect.as({} as never),
            ),
          cancelDelegatedTask: ({ command, stopDescendants }) =>
            stopDescendants(() => Effect.die("No remote descendants in this test")).pipe(
              Effect.andThen(Ref.update(dispatched, (commands) => [...commands, command])),
            ),
          stopDelegatedTasks: () =>
            Effect.gen(function* () {
              const limit = yield* DispatchModeLimit;
              if (child.raisedDuringStop === true && limit?.refused !== undefined) {
                const refusal: DispatchModeRefusal = {
                  threadId: grandchildThreadId,
                  mode: "runtime",
                  runtimeMode: "full-access",
                  interactionMode: "default",
                };
                yield* Ref.set(limit.refused, refusal);
                return yield* new OrchestratorThreadAboveModeLimitError({
                  commandId: CommandId.make("stop-grandchild"),
                  threadId: grandchildThreadId,
                  mode: "runtime",
                  runtimeMode: "full-access",
                  interactionMode: "default",
                });
              }
              yield* Ref.set(stoppedBelow, true);
            }),
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-cancel-grandchild"),
        requestNamespace: "provider-session:mcp-cancel-grandchild",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "provider-session:mcp-cancel-grandchild",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };

      return yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const error = yield* service
          .cancelTask(scope, { taskId, clientRequestId: "cancel-grandchild-above-modes" })
          .pipe(Effect.flip);
        // No read decodes every task a thread has dispatched.
        for (const filter of yield* Ref.get(subagentReads)) {
          assert.isTrue(
            filter?.subagentIds !== undefined || filter?.omitSettledSubagents !== undefined,
          );
        }
        return {
          code: error.code,
          dispatched: yield* Ref.get(dispatched),
          stoppedBelow: yield* Ref.get(stoppedBelow),
        };
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    });

  it.effect("refuses to cancel a task when a task under it now runs above the parent's modes", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* cancelOverRaisedGrandchild({ deleted: false }), {
        code: "runtime_mode_escalation_denied",
        dispatched: [],
        stoppedBelow: false,
      });
    }),
  );

  it.effect("reports a task under the child that its user raises while it is being stopped", () =>
    Effect.gen(function* () {
      const outcome = yield* cancelOverRaisedGrandchild({ deleted: false, raisedDuringStop: true });
      assert.equal(outcome.code, "runtime_mode_escalation_denied");
      assert.isFalse(outcome.stoppedBelow);
    }),
  );

  it.effect("checks the tasks under a deleted child before cancelling it", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* cancelOverRaisedGrandchild({ deleted: true }), {
        code: "runtime_mode_escalation_denied",
        dispatched: [],
        stoppedBelow: false,
      });
    }),
  );
});

describe("OrchestratorMcpService provider resolution", () => {
  const parentThreadId = ThreadId.make("thread:mcp-providers-parent");
  const childThreadId = ThreadId.make("thread:mcp-providers-child");
  const parentRunId = RunId.make("run:mcp-providers-parent");
  const parentNodeId = NodeId.make("node:mcp-providers-root");
  const taskId = NodeId.make("node:mcp-providers-task");
  const projectId = ProjectId.make("project:mcp-providers");
  const codexInstanceId = ProviderInstanceId.make("codex");
  const antigravityInstanceId = ProviderInstanceId.make("antigravity");

  const scope: McpInvocationScope = {
    environmentId: EnvironmentId.make("environment:mcp-providers"),
    requestNamespace: "provider-session:mcp-providers",
    thread: {
      threadId: parentThreadId,
      providerSessionId: "provider-session:mcp-providers",
      providerInstanceId: codexInstanceId,
    },
    client: undefined,
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  };

  const providerSnapshot = (input: {
    readonly instanceId: ProviderInstanceId;
    readonly driver: ProviderDriverKind;
    readonly model?: string;
    readonly enabled?: boolean;
  }): ServerProvider => ({
    instanceId: input.instanceId,
    driver: input.driver,
    enabled: input.enabled ?? true,
    installed: input.enabled !== false,
    version: input.enabled === false ? null : "test",
    status: input.enabled === false ? "disabled" : "ready",
    auth: { status: input.enabled === false ? "unknown" : "authenticated" },
    ...(input.enabled === false ? { message: "Provider is disabled in Core settings." } : {}),
    checkedAt: "2026-09-13T00:00:00.000Z",
    models:
      input.model === undefined
        ? []
        : [{ slug: input.model, name: input.model, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  });

  const providerRegistryLayer = (providers: ReadonlyArray<ServerProvider>) =>
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed(providers),
      refreshInstance: () => Effect.succeed(providers),
    });

  const adapterRegistryLayer = (instanceIds: ReadonlyArray<ProviderInstanceId>) =>
    Layer.succeed(
      ProviderAdapterRegistry.ProviderAdapterRegistryV2,
      ProviderAdapterRegistry.ProviderAdapterRegistryV2.of({
        list: () => Effect.succeed(instanceIds),
        get: (instanceId) =>
          instanceIds.includes(instanceId)
            ? Effect.succeed({
                instanceId,
              } as unknown as ProviderAdapter.ProviderAdapterV2["Service"])
            : Effect.fail(
                new ProviderAdapterRegistry.ProviderAdapterRegistryLookupError({ instanceId }),
              ),
      }),
    );

  const parentProjection = (
    subagents: ReadonlyArray<unknown>,
    modelSelection: {
      readonly instanceId: ProviderInstanceId;
      readonly model: string;
      readonly options?: ReadonlyArray<{ readonly id: string; readonly value: unknown }>;
    } = { instanceId: codexInstanceId, model: "gpt-5.4" },
  ): OrchestrationV2ThreadProjection =>
    ({
      thread: {
        id: parentThreadId,
        projectId,
        title: "MCP parent",
        createdBy: "user",
        creationSource: "web",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
      },
      runs: [
        {
          id: parentRunId,
          ordinal: 1,
          status: "running",
          rootNodeId: parentNodeId,
          providerInstanceId: codexInstanceId,
          modelSelection,
        },
      ],
      contextTransfers: [],
      subagents,
    }) as unknown as OrchestrationV2ThreadProjection;

  const childProjection = {
    thread: { id: childThreadId, title: "Child" },
    runs: [],
    contextTransfers: [],
    messages: [],
    subagents: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    turnItems: [],
  } as unknown as OrchestrationV2ThreadProjection;

  it.effect.each([
    "parent completion",
    "nested child completion",
    "child run completion",
    "child question",
    "child approval",
    "Node fetch's 300 s idle timeout",
  ] as const)("a task wait still returns on %s", (wake) =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<OrchestrationV2StoredEvent>();
      const subscribed = yield* Deferred.make<void>();
      const nestedId = NodeId.make("node:mcp-wait-nested");
      const childRunId = RunId.make("run:mcp-wait-child");
      const childRootId = NodeId.make("node:mcp-wait-child-root");
      const eventThreadId = wake === "parent completion" ? parentThreadId : childThreadId;
      const eventType =
        wake === "child run completion"
          ? "run.updated"
          : wake === "child question" || wake === "child approval"
            ? "runtime-request.updated"
            : "subagent.updated";
      const terminal = wake.endsWith("completion");
      let ready = false;
      const task = () => ({
        id: taskId,
        threadId: parentThreadId,
        runId: parentRunId,
        parentNodeId,
        origin: "app_owned",
        providerInstanceId: codexInstanceId,
        driver: "codex",
        childThreadId,
        model: "gpt-5.4",
        status: ready && terminal ? "completed" : "running",
        result: ready && wake === "parent completion" ? "done" : null,
      });
      const child = () =>
        ({
          ...childProjection,
          runs: [
            {
              id: childRunId,
              ordinal: 1,
              status:
                wake === "nested child completion" || (ready && terminal) ? "completed" : "running",
              startedAt: DateTime.makeUnsafe(0),
              completedAt: ready && terminal ? DateTime.makeUnsafe(1) : null,
            },
          ],
          subagents:
            wake === "nested child completion"
              ? [{ id: nestedId, status: ready ? "completed" : "running" }]
              : [],
          nodes: [{ id: childRootId, runId: childRunId }],
          runtimeRequests:
            ready && !terminal
              ? [
                  {
                    id: "request:mcp-wait-answer",
                    nodeId: childRootId,
                    kind: wake === "child question" ? "user_input" : "command",
                    status: "pending",
                    responseCapability: { type: "live" },
                    createdAt: DateTime.makeUnsafe(0),
                  },
                ]
              : [],
        }) as unknown as OrchestrationV2ThreadProjection;
      const dependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          assertProviderInstanceEnabled: () => Effect.void,
          isProviderInstanceEnabledForProject: () => Effect.succeed(true),
          getThreadRecords: (threadId) =>
            Effect.sync(() => (threadId === parentThreadId ? parentProjection([task()]) : child())),
          getThreadEventSequence: () => Effect.succeed(0),
          delegatedTaskResultPending: () => Effect.succeed(false),
          streamStoredEventsFrom: (input) =>
            input?.threadId === eventThreadId && input.eventType === eventType
              ? Stream.fromEffect(Deferred.succeed(subscribed, undefined)).pipe(
                  Stream.drain,
                  Stream.concat(Stream.fromQueue(events)),
                )
              : Stream.never,
          dispatch: () =>
            Effect.succeed({
              sequence: 1,
              storedEvents: [{ event: { type: "subagent.updated", payload: task() } }],
            } as never),
        }),
        ServerSettings.layerTest(),
        providerRegistryLayer([
          providerSnapshot({
            instanceId: codexInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
          }),
        ]),
        adapterRegistryLayer([codexInstanceId]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const waiting = yield* service
          .delegateTask(scope, { task: "Review the change.", mode: "wait" })
          .pipe(Effect.forkChild);
        yield* Deferred.await(subscribed);
        if (wake === "Node fetch's 300 s idle timeout") {
          // Nothing is written during the wait, so undici drops the call at 300 s, before any handle.
          const beforeClientTimeout = yield* Fiber.join(waiting).pipe(
            Effect.timeoutOption(Duration.seconds(299)),
            Effect.forkChild,
          );
          yield* TestClock.adjust(Duration.seconds(299));
          const result = yield* Fiber.join(beforeClientTimeout);
          assert.isTrue(
            Option.isSome(result),
            "a wait without timeoutMs was still silent at 299 s, so a Node MCP client loses the taskId",
          );
          if (Option.isSome(result)) {
            assert.equal(result.value.taskId, taskId);
            assert.isTrue(result.value.waitTimedOut);
          }
          return;
        }
        ready = true;
        if (wake === "parent completion") {
          yield* Queue.offer(events, {
            sequence: 2,
            event: {
              type: "subagent.updated",
              threadId: parentThreadId,
              payload: { ...task(), id: nestedId },
            },
          } as unknown as OrchestrationV2StoredEvent);
        }
        yield* Queue.offer(events, {
          sequence: 3,
          event: {
            type: eventType,
            threadId: eventThreadId,
            payload: { id: wake === "parent completion" ? taskId : nestedId },
          },
        } as unknown as OrchestrationV2StoredEvent);
        const result = yield* Fiber.join(waiting);
        assert.isFalse(result.waitTimedOut);
        if (terminal) {
          assert.equal(result.status, "completed");
          if (wake === "parent completion") assert.equal(result.summary, "done");
        } else {
          assert.equal(result.status, "running");
          if (wake === "child question") assert.isTrue(result.hasPendingQuestion);
          else {
            assert.deepEqual(result.pendingApproval, {
              requestId: "request:mcp-wait-answer",
              kind: "command",
              runId: childRunId,
            });
          }
        }
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
    }),
  );

  it.effect.each([
    { name: "default", timeoutMs: undefined, budgetMs: 30_000 },
    { name: "capped", timeoutMs: 3_600_000, budgetMs: 45_000 },
    { name: "shorter requested", timeoutMs: 500, budgetMs: 500 },
  ])("returns task and thread handles at the $name wait budget", (scenario) =>
    Effect.gen(function* () {
      const subscribed = yield* Deferred.make<void>();
      const returned = yield* Deferred.make<void>();
      const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const threadWaitBudgets = yield* Ref.make<ReadonlyArray<number | undefined>>([]);
      const task = {
        id: taskId,
        threadId: parentThreadId,
        runId: parentRunId,
        parentNodeId,
        origin: "app_owned",
        providerInstanceId: codexInstanceId,
        driver: "codex",
        childThreadId,
        model: "gpt-5.4",
        status: "running",
        result: null,
      };
      const dependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          assertProviderInstanceEnabled: () => Effect.void,
          isProviderInstanceEnabledForProject: () => Effect.succeed(true),
          getThreadRecords: (threadId) =>
            Effect.succeed(
              threadId === parentThreadId ? parentProjection([task]) : childProjection,
            ),
          getThreadEventSequence: () => Effect.succeed(0),
          delegatedTaskResultPending: () => Effect.succeed(false),
          streamStoredEventsFrom: () =>
            Stream.fromEffect(Deferred.succeed(subscribed, undefined)).pipe(
              Stream.drain,
              Stream.concat(Stream.never),
            ),
          waitForThread: (input) =>
            Ref.update(threadWaitBudgets, (budgets) => [...budgets, input.timeoutMs]).pipe(
              Effect.as({ threadId: parentThreadId, run: null, timedOut: true }),
            ),
          dispatch: (command) =>
            Ref.update(dispatched, (commands) => [...commands, command]).pipe(
              Effect.as({
                sequence: 1,
                storedEvents: [{ event: { type: "subagent.updated", payload: task } }],
              } as never),
            ),
        }),
        ServerSettings.layerTest(),
        providerRegistryLayer([
          providerSnapshot({
            instanceId: codexInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
          }),
        ]),
        adapterRegistryLayer([codexInstanceId]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const budget = scenario.timeoutMs === undefined ? {} : { timeoutMs: scenario.timeoutMs };
        const waiting = yield* service
          .delegateTask(scope, { task: "Review the change.", mode: "wait", ...budget })
          .pipe(
            Effect.tap(() => Deferred.succeed(returned, undefined)),
            Effect.forkChild,
          );
        yield* Deferred.await(subscribed);
        yield* TestClock.adjust(Duration.millis(scenario.budgetMs - 1));
        assert.isFalse(yield* Deferred.isDone(returned));
        yield* TestClock.adjust(Duration.millis(1));
        const result = yield* Fiber.join(waiting);
        assert.include(result, { taskId, childThreadId, status: "running", waitTimedOut: true });
        assert.include((yield* Ref.get(dispatched)).at(-1), {
          type: "delegated_task.wake-policy",
          completionWake: "always",
        });

        yield* service.waitForThread(scope, { threadId: parentThreadId, ...budget });
        assert.deepEqual(yield* Ref.get(threadWaitBudgets), [scenario.budgetMs]);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
    }),
  );

  it.effect.each([
    { name: "ten-minute default", timeoutMs: undefined, budgetMs: 600_000 },
    { name: "one-hour maximum", timeoutMs: 3_600_000, budgetMs: 3_600_000 },
  ])("keeps a secret request pending for its $name", (scenario) =>
    Effect.gen(function* () {
      const pending = yield* Deferred.make<void>();
      const returned = yield* Deferred.make<void>();
      const statuses = yield* Ref.make<ReadonlyArray<string>>([]);
      const dependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: () => Effect.succeed({ ...parentProjection([]), turnItems: [] }),
          dispatch: (command) => {
            if (command.type !== "secret_request.record") return Effect.die("Unexpected command");
            return Ref.update(statuses, (values) => [...values, command.secretStatus]).pipe(
              Effect.andThen(Deferred.succeed(pending, undefined)),
              Effect.as({} as never),
            );
          },
        }),
        ServerSettings.layerTest(),
        providerRegistryLayer([]),
        adapterRegistryLayer([]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const waiting = yield* service
          .requestSecret(scope, {
            label: "Token",
            reason: "Connect the account.",
            ...(scenario.timeoutMs === undefined ? {} : { timeoutMs: scenario.timeoutMs }),
          })
          .pipe(
            Effect.tap(() => Deferred.succeed(returned, undefined)),
            Effect.forkChild,
          );
        yield* Deferred.await(pending);
        yield* TestClock.adjust(Duration.millis(scenario.budgetMs - 1));
        assert.isFalse(yield* Deferred.isDone(returned));
        assert.deepEqual(yield* Ref.get(statuses), ["pending"]);
        yield* TestClock.adjust(Duration.millis(1));
        assert.include(yield* Fiber.join(waiting), { status: "timed_out" });
        assert.deepEqual(yield* Ref.get(statuses), ["pending", "cancelled"]);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
    }),
  );

  it.effect(
    "advertises orchestration capability from registered adapters rather than a driver allowlist",
    () =>
      Effect.gen(function* () {
        const disabledAntigravityInstanceId = ProviderInstanceId.make("antigravity-alt");
        const disabledWithoutAdapterInstanceId = ProviderInstanceId.make("codex-without-adapter");
        const projectDisabledInstanceId = ProviderInstanceId.make("codex-project-off");
        const forkOnlyInstanceId = ProviderInstanceId.make("forkOnly");
        const forkShadow = yield* buildUnavailableProviderSnapshot({
          driverKind: "forkOnly",
          instanceId: forkOnlyInstanceId,
          reason: "Driver 'forkOnly' is not registered in this build.",
          checkedAt: "2026-09-13T00:00:00.000Z",
        });
        let providers: ReadonlyArray<ServerProvider> = [
          providerSnapshot({
            instanceId: codexInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
          }),
          providerSnapshot({
            instanceId: ProviderInstanceId.make("claudeAgent"),
            driver: ProviderDriverKind.make("claudeAgent"),
            model: "claude-sonnet-4-6",
          }),
          providerSnapshot({
            instanceId: ProviderInstanceId.make("pi"),
            driver: ProviderDriverKind.make("pi"),
            model: "pi-model",
          }),
          providerSnapshot({
            instanceId: ProviderInstanceId.make("acpRegistry"),
            driver: ProviderDriverKind.make("acpRegistry"),
            model: "acp-model",
          }),
          providerSnapshot({
            instanceId: antigravityInstanceId,
            driver: ProviderDriverKind.make("antigravity"),
            model: "ant-model",
          }),
          providerSnapshot({
            instanceId: disabledAntigravityInstanceId,
            driver: ProviderDriverKind.make("antigravity"),
            model: "ant-model",
            enabled: false,
          }),
          providerSnapshot({
            instanceId: disabledWithoutAdapterInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
            enabled: false,
          }),
          providerSnapshot({
            instanceId: projectDisabledInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
          }),
          forkShadow,
        ];
        const layerDependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: () => Effect.succeed(parentProjection([])),
          }),
          ServerSettings.layerTest({
            providerInstances: {
              [ProviderInstanceId.make("pi")]: {
                driver: ProviderDriverKind.make("pi"),
                enabled: true,
              },
              [ProviderInstanceId.make("acpRegistry")]: {
                driver: ProviderDriverKind.make("acpRegistry"),
                enabled: true,
              },
              [antigravityInstanceId]: {
                driver: ProviderDriverKind.make("antigravity"),
                enabled: true,
              },
              [projectDisabledInstanceId]: { driver: ProviderDriverKind.make("codex") },
            },
            projectSettingsOverrides: {
              [projectId]: {
                providerInstances: { [projectDisabledInstanceId]: { enabled: false } },
              },
            },
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.sync(() => providers),
          }),
          adapterRegistryLayer([
            codexInstanceId,
            projectDisabledInstanceId,
            ProviderInstanceId.make("claudeAgent"),
            ProviderInstanceId.make("pi"),
            ProviderInstanceId.make("acpRegistry"),
            antigravityInstanceId,
            disabledAntigravityInstanceId,
          ]),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );

        yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const capabilities = yield* service.capabilities(scope);
          const byId = new Map(
            capabilities.providers.map((provider) => [provider.providerInstanceId, provider]),
          );
          for (const provider of providers) {
            assert.deepEqual(
              byId.get(provider.instanceId)?.models.map((model) => model.id),
              provider.models.map((model) => model.slug),
            );
          }

          providers = providers.map((provider) => ({
            ...provider,
            models: [
              ...provider.models,
              {
                slug: `${provider.driver}/custom-model-after-refresh`,
                name: "Custom model",
                isCustom: true,
                capabilities: null,
              },
            ],
          }));
          const refreshed = yield* service.capabilities(scope);
          for (const provider of providers) {
            assert.deepEqual(
              refreshed.providers
                .find((entry) => entry.providerInstanceId === provider.instanceId)
                ?.models.map((model) => model.id),
              provider.models.map((model) => model.slug),
            );
          }

          for (const instanceId of [
            codexInstanceId,
            ProviderInstanceId.make("claudeAgent"),
            ProviderInstanceId.make("pi"),
            ProviderInstanceId.make("acpRegistry"),
            antigravityInstanceId,
          ]) {
            const entry = byId.get(instanceId);
            assert.isDefined(entry);
            assert.isTrue(
              entry!.canRunChildTask,
              `expected ${instanceId} to advertise canRunChildTask`,
            );
            assert.isTrue(entry!.canRunCrossProviderChildTask);
            assert.deepEqual(entry!.constraints, []);
          }

          const disabled = byId.get(disabledAntigravityInstanceId);
          assert.isDefined(disabled);
          assert.isFalse(disabled!.canRunChildTask);
          assert.isFalse(disabled!.canRunCrossProviderChildTask);
          assert.deepEqual(disabled!.constraints, ["Provider instance is disabled."]);

          const projectDisabled = byId.get(projectDisabledInstanceId);
          assert.isDefined(projectDisabled);
          assert.isFalse(projectDisabled!.canRunChildTask);
          assert.deepEqual(projectDisabled!.constraints, ["Provider instance is disabled."]);

          const disabledWithoutAdapter = byId.get(disabledWithoutAdapterInstanceId);
          assert.isDefined(disabledWithoutAdapter);
          assert.isFalse(disabledWithoutAdapter!.canRunChildTask);
          assert.isFalse(disabledWithoutAdapter!.canRunCrossProviderChildTask);
          assert.deepEqual(disabledWithoutAdapter!.constraints, [
            "No V2 provider adapter is registered.",
            "Provider instance is disabled.",
          ]);

          const fork = byId.get(forkOnlyInstanceId);
          assert.isDefined(fork);
          assert.isFalse(fork!.canRunChildTask);
          assert.isFalse(fork!.canRunCrossProviderChildTask);
          assert.deepEqual(fork!.constraints, [
            "No V2 provider adapter is registered.",
            "Driver 'forkOnly' is not registered in this build.",
            "Provider instance is disabled.",
          ]);
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
      }),
  );

  describe("listed models", () => {
    const opencodeInstanceId = ProviderInstanceId.make("opencode");
    const model = (slug: string, extra: Partial<ServerProvider["models"][number]> = {}) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: null,
      ...extra,
    });
    const opencodeSlugs = Array.from(
      { length: 12 },
      (_, index) => `oc/m${String(index + 1).padStart(2, "0")}`,
    );
    const catalog: ReadonlyArray<ServerProvider> = [
      {
        ...providerSnapshot({
          instanceId: codexInstanceId,
          driver: ProviderDriverKind.make("codex"),
        }),
        displayName: "Codex",
        models: [
          model("gpt-6", {
            name: "Sol",
            capabilities: {
              optionDescriptors: [
                {
                  id: "effort",
                  label: "Reasoning",
                  description: "How hard the model thinks.",
                  type: "select",
                  options: [
                    { id: "low", label: "Low", description: "Fast." },
                    { id: "high", label: "High", isDefault: true },
                  ],
                  promptInjectedValues: ["high"],
                },
                { id: "fastMode", label: "Fast", type: "boolean" },
                {
                  id: "agent",
                  label: "Agent",
                  type: "select",
                  options: [{ id: "build", label: "Build" }],
                  currentValue: "build",
                },
              ],
            },
          }),
          model("gpt-5", { name: "Code Legacy", isLegacy: true }),
          model("gpt-4", { isLegacy: true }),
          model("gpt-3", { name: "GPT-3", isLegacy: true }),
          model("my-alpha", { isCustom: true }),
        ],
      },
      {
        ...providerSnapshot({
          instanceId: opencodeInstanceId,
          driver: ProviderDriverKind.make("opencode"),
        }),
        models: [
          ...opencodeSlugs.map((slug) => model(slug, { isLegacy: slug === "oc/m03" })),
          model("oc-custom", { isCustom: true }),
        ],
      },
    ];

    const capabilitiesWith = (
      search?: string,
      director = false,
      providers = catalog,
      coreWorkProfile: "general" | "research" = "general",
    ) =>
      Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.capabilities(
          { ...scope, coreProjectMain: director },
          search === undefined ? {} : { search },
        );
      }).pipe(
        Effect.provide(
          layerOrchestratorService.pipe(
            Layer.provide(
              Layer.mergeAll(
                NodeServices.layer,
                NodeCrypto.layer,
                Layer.mock(ThreadManagementService.ThreadManagementService)({
                  getThreadRecords: () =>
                    Effect.succeed(
                      parentProjection([], { instanceId: codexInstanceId, model: "gpt-3" }),
                    ),
                }),
                ServerSettings.layerTest({
                  projectSettingsOverrides: {
                    [projectId]: {
                      providerInstances: {
                        [opencodeInstanceId]: {
                          enabled: true,
                          excludedModels: ["project-excluded"],
                        },
                      },
                    },
                  },
                  coreWorkProfile,
                  coreModelReasoning: {
                    [codexInstanceId]: { "gpt-6.2-sol": "high", "sol-fast": "low" },
                  },
                  coreModelUsageNotes: {
                    [codexInstanceId]: { "gpt-6.2-sol": "项目首选开发者" },
                    [opencodeInstanceId]: { "oc/m11": "被覆盖的通用备注", "oc/m07": "通用核验" },
                  },
                  projectCoordinators: {
                    [projectId]: {
                      modelReasoning: {
                        [codexInstanceId]: { "gpt-6.2-sol": "low", "sol-fast": "retired" },
                      },
                      modelUsageNotes: {
                        [opencodeInstanceId]: {
                          "oc/m11": "复核论文",
                          "oc/m07": null,
                          "openai/gpt-6.2-sol": "仅核对图表",
                          "oc-lookup": "资料检索与数据分析",
                          "oc-web": "网页界面，不负责联网检索",
                        },
                      },
                    },
                    [ProjectId.make("another-project")]: {
                      modelUsageNotes: { [opencodeInstanceId]: { "oc/m11": "不应返回" } },
                    },
                  },
                  favorites: [
                    { provider: codexInstanceId, model: "gpt-4" },
                    { provider: opencodeInstanceId, model: "oc/m10" },
                  ],
                  providerModelPreferences: {
                    [opencodeInstanceId]: { hiddenModels: ["oc/m02"], modelOrder: ["oc/m12"] },
                  },
                }),
                providerRegistryLayer(providers),
                adapterRegistryLayer([codexInstanceId, opencodeInstanceId]),
                Layer.mock(ProjectService.ProjectService)({}),
                Layer.mock(SecretRequests.SecretRequests)({}),
                Layer.mock(RemoteDelegation.RemoteDelegation)({}),
                Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
              ),
            ),
          ),
        ),
      );

    it.effect("returns project-specific model notes to its lead and searches those notes", () =>
      Effect.gen(function* () {
        const many = [
          {
            ...catalog[0]!,
            models: [
              ...Array.from({ length: 50 }, (_, i) => model("custom-" + i, { isCustom: true })),
              model("gpt-6.2-sol"),
            ],
          },
        ];
        const compact = yield* capabilitiesWith(undefined, true, many);
        assert.lengthOf(compact.providers[0]!.models, 8);
        assert.equal(compact.providers[0]!.omittedModels, 43);
        assert.include(
          compact.providers[0]!.models.map((m) => m.id),
          "gpt-6.2-sol",
        );
        const precise = yield* capabilitiesWith("custom-49", true, many);
        assert.deepEqual(
          precise.providers[0]!.models.map((m) => m.id),
          ["custom-49"],
        );
        const result = yield* capabilitiesWith("复核论文", true);
        assert.deepEqual(
          result.providers.flatMap((p) => p.models),
          [{ id: "oc/m11", usageNote: "复核论文" }],
        );
        const restricted = yield* capabilitiesWith(undefined, true, [
          {
            ...catalog[0]!,
            models: [model("allowed"), model("gpt-3", { name: "Allowed inherited" })],
          },
          { ...catalog[1]!, models: [model("project-excluded")] },
          { ...catalog[0]!, instanceId: ProviderInstanceId.make("offline") },
        ]);
        assert.deepEqual(
          restricted.providers.map((p) => p.providerInstanceId),
          [codexInstanceId],
        );
        const crowded = [
          {
            ...catalog[1]!,
            models: [
              ...Array.from({ length: 9 }, (_, i) => model("other-" + i, { name: "复核论文" })),
              model("oc/m11"),
            ],
          },
        ];
        const preferred = yield* capabilitiesWith("复核论文", true, crowded);
        assert.equal(preferred.providers[0]?.models[0]?.id, "oc/m11");
        assert.equal(preferred.providers[0]?.omittedModels, 2);
        const translated = yield* capabilitiesWith("research", true, [
          { ...catalog[1]!, models: crowded[0]!.models.map((m) => ({ ...m, name: "research" })) },
        ]);
        assert.equal(translated.providers[0]?.models[0]?.id, "oc/m11");
        const scoped = [{ ...catalog[1]!, models: [model("openai/gpt-6.2-sol")] }];
        const front = yield* capabilitiesWith("frontend", true, scoped);
        assert.deepEqual(front.providers[0]?.models, []);
        const chart = yield* capabilitiesWith("chart", true, scoped);
        assert.equal(chart.providers[0]?.models[0]?.usageNote, "仅核对图表");
        const specialists = [{ ...catalog[1]!, models: [model("oc-web"), model("oc-lookup")] }];
        for (const [search, id] of [
          ["opencode web search", "oc-lookup"],
          ["data analysis web search", "oc-lookup"],
          ["oc-lookup web search", "oc-lookup"],
          ["web ui", "oc-web"],
        ] as const) {
          const result = yield* capabilitiesWith(search, true, specialists);
          assert.deepEqual(
            result.providers[0]?.models.map((m) => m.id),
            [id],
            search,
          );
        }
        const otherSpecialty = yield* capabilitiesWith("web search translation", true, specialists);
        assert.deepEqual(otherSpecialty.providers[0]?.models, []);
        const ordinary = yield* capabilitiesWith("web search", false, specialists);
        assert.deepEqual(ordinary.providers[0]?.models, []);
        const worker = yield* capabilitiesWith("复核论文");
        assert.deepEqual(
          worker.providers.flatMap((p) => p.models),
          [],
        );
        const fallback = yield* capabilitiesWith("通用核验", true);
        assert.deepEqual(
          fallback.providers.flatMap((p) => p.models),
          [{ id: "oc/m07", usageNote: "通用核验" }],
        );
        const replaced = yield* capabilitiesWith("被覆盖的通用备注", true);
        assert.deepEqual(
          replaced.providers.flatMap((p) => p.models),
          [],
        );
        const other = yield* capabilitiesWith("不应返回", true);
        assert.deepEqual(
          other.providers.flatMap((p) => p.models),
          [],
        );
      }),
    );

    it.effect(
      "returns supported recommended reasoning to the project director with the task note",
      () =>
        Effect.gen(function* () {
          const p = catalog[0]!;
          const models = [{ ...p.models[0]!, slug: "gpt-6.2-sol", name: "gpt-6.2-sol" }];
          const providers = [{ ...p, models }];
          const lead = yield* capabilitiesWith("项目首选开发者", true, providers);
          const item = lead.providers[0]?.models[0];
          assert.equal(item?.usageNote, "项目首选开发者");
          assert.equal(item?.assignmentFit, "delivery");
          const overridden = yield* capabilitiesWith("frontend", true, providers, "research");
          assert.deepEqual(overridden.providers[0]?.models, []);
          assert.deepEqual(item?.recommendedReasoning, { id: "effort", value: "low" });
          const custom = [{ ...p, models: [{ ...p.models[0]!, slug: "sol-fast" }] }];
          const fallback = yield* capabilitiesWith("sol-fast", true, custom);
          assert.deepEqual(fallback.providers[0]?.models[0]?.recommendedReasoning, {
            id: "effort",
            value: "low",
          });
          const levels = (slug: string, id: string, values: string[]) =>
            model(slug, {
              capabilities: {
                optionDescriptors: [
                  {
                    id,
                    label: "Reasoning",
                    role: "reasoning",
                    type: "select",
                    options: values.map((value) => ({ id: value, label: value })),
                  },
                ],
              },
            });
          const defaults = yield* capabilitiesWith(undefined, true, [
            {
              ...p,
              models: [
                levels("gpt-6.2-astra", "effort", ["low", "medium", "high", "xhigh"]),
                levels("custom-model", "thinking_level", ["low", "balanced", "high"]),
                levels("binary", "effort", ["low", "high"]),
                levels("custom-budget", "budget", ["1024", "4096"]),
                levels("without-high", "thinking_level", ["low", "balanced"]),
              ],
            },
          ]);
          assert.deepEqual(
            defaults.providers[0]?.models.map((m) => m.recommendedReasoning),
            [
              { id: "effort", value: "high" },
              { id: "thinking_level", value: "high" },
              { id: "effort", value: "high" },
              undefined,
              { id: "thinking_level", value: "balanced" },
            ],
          );
          const subset = [
            {
              ...catalog[1]!,
              models: [
                "minimax/MiniMax-M3",
                "moonshotai/kimi-k3",
                "google/gemini-4-neon",
                "project-excluded",
              ].map((id) => model(id, { name: "Web" })),
            },
          ];
          for (const query of ["前端", "frontend"]) {
            const web = yield* capabilitiesWith(query, true, subset);
            assert.deepEqual(
              web.providers.flatMap((p) => p.models.map((m) => m.id)),
              [],
            );
          }
          const worker = yield* capabilitiesWith("补测试", false, providers);
          assert.deepEqual(worker.providers[0]?.models, []);
        }),
    );
    const listing = (capabilities: OrchestratorMcpCapabilitiesResult) =>
      capabilities.providers.map((provider) => ({
        id: provider.providerInstanceId,
        models: provider.models.map((entry) => entry.id),
        omitted: provider.omittedModels ?? 0,
      }));

    it.effect(
      "skips legacy models, lists the first 8 of large catalogs, and keeps pinned models",
      () =>
        Effect.gen(function* () {
          const ids = [
            "gpt-6.2-astra",
            "gpt-6.2-sol",
            "gpt-6.1-sol",
            "gpt-6-sol",
            "gpt-6-astra",
            "gpt-5.6-sol",
            "gpt-5.6-terra",
            "gpt-5.6-luna",
            "gpt-6-luna",
          ].map((id) => "openai/" + id);
          const relay = [{ ...catalog[1]!, models: [...ids, "oc/m11"].map((id) => model(id)) }];
          const director = listing(yield* capabilitiesWith(undefined, true, relay))[0]!;
          assert.deepEqual(director.models, [...ids.slice(0, 7), "oc/m11"]);
          assert.equal(director.omitted, 2);
          const searched = yield* capabilitiesWith("gpt-6-luna", true, relay);
          assert.equal(searched.providers[0]?.models[0]?.id, "openai/gpt-6-luna");
          assert.isUndefined(searched.providers[0]?.models[0]?.usageNote);
          assert.deepEqual(listing(yield* capabilitiesWith()), [
            // gpt-4 is a favorite and gpt-3 is the caller's model; legacy gpt-5 is left out.
            { id: codexInstanceId, models: ["gpt-6", "gpt-4", "gpt-3", "my-alpha"], omitted: 1 },
            {
              id: opencodeInstanceId,
              models: [
                "oc/m12",
                "oc/m01",
                "oc/m04",
                "oc/m05",
                "oc/m06",
                "oc/m07",
                "oc/m08",
                "oc/m09",
                "oc/m10",
                "oc-custom",
              ],
              omitted: 2,
            },
          ]);
        }),
    );

    it.effect("search matches every word and caps each provider's matches", () =>
      Effect.gen(function* () {
        assert.deepEqual(listing(yield* capabilitiesWith("GPT 5")), [
          { id: codexInstanceId, models: ["gpt-5"], omitted: 0 },
          { id: opencodeInstanceId, models: [], omitted: 0 },
        ]);
        const opencode = listing(yield* capabilitiesWith("oc/m"))[1];
        assert.deepEqual(opencode, {
          id: opencodeInstanceId,
          models: ["oc/m12", "oc/m01", "oc/m03", "oc/m04", "oc/m05", "oc/m06", "oc/m07", "oc/m08"],
          omitted: 3,
        });
        // A word naming the provider matches all its models, so legacy ones stay out.
        assert.deepEqual(listing(yield* capabilitiesWith("Codex")), [
          { id: codexInstanceId, models: ["gpt-6", "gpt-4", "gpt-3", "my-alpha"], omitted: 1 },
          { id: opencodeInstanceId, models: [], omitted: 0 },
        ]);
        assert.deepEqual(listing(yield* capabilitiesWith(" ")), listing(yield* capabilitiesWith()));
        for (const search of ["code", "codex code", "  CODE  "]) {
          assert.deepEqual(listing(yield* capabilitiesWith(search))[0], {
            id: codexInstanceId,
            models: ["gpt-5"],
            omitted: 0,
          });
        }
        assert.deepEqual(
          listing(yield* capabilitiesWith("open"))[1],
          listing(yield* capabilitiesWith())[1],
        );
        assert.deepEqual(listing(yield* capabilitiesWith("codex gpt 5"))[0], {
          id: codexInstanceId,
          models: ["gpt-5"],
          omitted: 0,
        });
      }),
    );

    it.effect("describes models by id, distinct label, and option values", () =>
      Effect.gen(function* () {
        const codex = (yield* capabilitiesWith()).providers[0];
        assert.deepEqual(codex?.models.slice(0, 4), [
          {
            id: "gpt-6",
            label: "Sol",
            options: [
              { id: "effort", values: ["low", "high"], default: "high" },
              { id: "fastMode", values: [false, true] },
              { id: "agent", values: ["build"], default: "build" },
            ],
          },
          { id: "gpt-4" },
          { id: "gpt-3" },
          { id: "my-alpha" },
        ]);
      }),
    );
  });

  it.effect.each(["already advertised", "newly advertised", "still unavailable"] as const)(
    "rechecks a delegated model that is %s",
    (availability) =>
      Effect.gen(function* () {
        const museInstanceId = ProviderInstanceId.make("muse");
        const model = "muse-wonder-1.0";
        const provider = (advertisedModel: string) =>
          providerSnapshot({
            instanceId: museInstanceId,
            driver: ProviderDriverKind.make("muse"),
            model: advertisedModel,
          });
        const commands: Array<unknown> = [];
        const refreshedInstances: Array<ProviderInstanceId> = [];
        const task = {
          id: taskId,
          threadId: parentThreadId,
          origin: "app_owned",
          childThreadId,
          providerInstanceId: museInstanceId,
          model,
          status: "running",
          result: null,
        };
        const dependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            hasReceipt: () => Effect.succeed(false),
            getThreadRecords: (threadId) =>
              Effect.succeed(
                threadId === parentThreadId
                  ? parentProjection(commands.length > 0 ? [task] : [])
                  : childProjection,
              ),
            dispatch: (command) =>
              Effect.sync(() => {
                commands.push(command);
                return {
                  sequence: 1,
                  storedEvents: [{ event: { type: "subagent.updated", payload: task } }],
                } as never;
              }),
          }),
          ServerSettings.layerTest(),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([
              provider(availability === "already advertised" ? model : "muse-spark-1.3"),
            ]),
            refreshInstance: (instanceId) =>
              Effect.sync(() => {
                refreshedInstances.push(instanceId);
                return [provider(availability === "still unavailable" ? "muse-spark-1.3" : model)];
              }),
          }),
          adapterRegistryLayer([museInstanceId]),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );
        yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const delegation = service.delegateTask(scope, {
            task: "Review the change.",
            target: { providerInstanceId: museInstanceId, model },
            mode: "async",
            clientRequestId: availability,
          });
          if (availability === "still unavailable") {
            const error = yield* delegation.pipe(Effect.flip);
            assert.equal(error.code, "model_unavailable");
            assert.deepEqual(commands, []);
          } else {
            const result = yield* delegation;
            assert.equal(result.model, model);
            assert.equal(commands.length, 1);
            assert.deepEqual((commands[0] as { modelSelection: unknown }).modelSelection, {
              instanceId: museInstanceId,
              model,
            });
          }
          assert.deepEqual(
            refreshedInstances,
            availability === "already advertised" ? [] : [museInstanceId],
          );
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
      }),
  );

  it.effect("rejects delegation to a provider without a registered adapter", () =>
    Effect.gen(function* () {
      const forkOnlyInstanceId = ProviderInstanceId.make("forkOnly");
      const forkShadow = yield* buildUnavailableProviderSnapshot({
        driverKind: "forkOnly",
        instanceId: forkOnlyInstanceId,
        reason: "Driver 'forkOnly' is not registered in this build.",
        checkedAt: "2026-09-13T00:00:00.000Z",
      });
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          getThreadRecords: () => Effect.succeed(parentProjection([])),
        }),
        ServerSettings.layerTest(),
        providerRegistryLayer([
          providerSnapshot({
            instanceId: codexInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
          }),
          forkShadow,
        ]),
        adapterRegistryLayer([codexInstanceId]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const byInstance = yield* service
          .delegateTask(scope, {
            task: "Summarize the diff.",
            target: { providerInstanceId: forkOnlyInstanceId },
            mode: "async",
            clientRequestId: "delegate-fork-1",
          })
          .pipe(Effect.flip);
        assert.equal(byInstance.code, "provider_unavailable");
        assert.isTrue(byInstance.message.includes("No V2 provider adapter is registered."));

        const byDriver = yield* service
          .delegateTask(scope, {
            task: "Summarize the diff.",
            target: { driverKind: ProviderDriverKind.make("forkOnly") },
            mode: "async",
            clientRequestId: "delegate-fork-2",
          })
          .pipe(Effect.flip);
        assert.equal(byDriver.code, "provider_unavailable");
        assert.isTrue(
          byDriver.message.includes("No V2 provider adapter is registered for driver forkOnly."),
        );
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect("reports the dispatch cause instead of the generic wrapper when delegating fails", () =>
    Effect.gen(function* () {
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          getThreadRecords: () => Effect.succeed(parentProjection([])),
          dispatch: (command) =>
            Effect.fail(
              new OrchestratorDispatchError({
                commandId: command.commandId,
                commandType: command.type,
                cause: new Error("refused by the orchestrator"),
              }) as never,
            ),
        }),
        ServerSettings.layerTest(),
        providerRegistryLayer([
          providerSnapshot({
            instanceId: codexInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
          }),
        ]),
        adapterRegistryLayer([codexInstanceId]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const error = yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service
          .delegateTask(scope, {
            task: "Summarize the diff.",
            mode: "async",
            clientRequestId: "delegate-dispatch-cause",
          })
          .pipe(Effect.flip);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
      assert.equal(error.code, "orchestration_error");
      assert.equal(error.message, "Unable to create delegated task: refused by the orchestrator");
    }),
  );

  it.effect.each([
    { failingType: "thread.create", prefix: "Unable to create thread 1: " },
    { failingType: "message.dispatch", prefix: "Unable to start thread 1: " },
    {
      failingType: "thread.created.record",
      prefix: "Unable to record thread 1 in the parent timeline: ",
    },
  ] as const)(
    "reports the dispatch cause instead of the generic wrapper when create_threads' $failingType dispatch fails",
    ({ failingType, prefix }) =>
      Effect.gen(function* () {
        const childThreadId = ThreadId.make("thread:mcp-providers-create-child");
        const childShell = {
          thread: {
            id: childThreadId,
            title: "Child",
            modelSelection: { instanceId: codexInstanceId, model: "gpt-5.4" },
          },
          runs: [],
        } as unknown as OrchestrationV2ThreadProjection;
        const layerDependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            hasReceipt: () => Effect.succeed(false),
            assertProviderInstanceEnabled: () => Effect.void,
            getThreadRecords: (threadId) =>
              Effect.succeed(threadId === parentThreadId ? parentProjection([]) : childShell),
            dispatch: (command) =>
              command.type === failingType
                ? Effect.fail(
                    new OrchestratorDispatchError({
                      commandId: command.commandId,
                      commandType: command.type,
                      cause: new Error("refused by the orchestrator"),
                    }) as never,
                  )
                : Effect.succeed({ storedEvents: [] } as never),
          }),
          ServerSettings.layerTest(),
          providerRegistryLayer([
            providerSnapshot({
              instanceId: codexInstanceId,
              driver: ProviderDriverKind.make("codex"),
              model: "gpt-5.4",
            }),
          ]),
          adapterRegistryLayer([codexInstanceId]),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );
        const error = yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          return yield* service
            .createThreads(scope, {
              threads: [{ prompt: "Summarize the diff." }],
              clientRequestId: `create-threads-dispatch-cause-${failingType}`,
            })
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
        assert.equal(error.code, "orchestration_error");
        assert.equal(error.message, `${prefix}refused by the orchestrator`);
      }),
  );

  it.effect("an unadvertised model refusal names advertised slugs to retry with", () =>
    Effect.gen(function* () {
      const codex = providerSnapshot({
        instanceId: codexInstanceId,
        driver: ProviderDriverKind.make("codex"),
      });
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          getThreadRecords: () => Effect.succeed(parentProjection([])),
        }),
        ServerSettings.layerTest(),
        providerRegistryLayer([
          {
            ...codex,
            models: [
              { slug: "claude-opus-4-1", isLegacy: true },
              ...Array.from({ length: 9 }, (_, index) => ({ slug: `claude-opus-5-${index + 1}` })),
            ].map((model) => ({ ...model, name: model.slug, isCustom: false, capabilities: null })),
            version: "2.1.302",
            updateRequiredModels: [
              { slug: "claude-fable-5-2", name: "Claude Fable 5.2", minVersion: "2.1.321" },
            ],
          },
        ]),
        adapterRegistryLayer([codexInstanceId]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const refuse = (model: string) =>
          service
            .delegateTask(scope, {
              task: "Summarize the diff.",
              target: { providerInstanceId: codexInstanceId, model },
              mode: "async",
              clientRequestId: `delegate-unadvertised-${model}`,
            })
            .pipe(Effect.flip);

        const prefixed = yield* refuse("anthropic/claude-opus-5-3");
        assert.equal(prefixed.code, "model_unavailable");
        assert.equal(
          prefixed.message,
          "Model anthropic/claude-opus-5-3 is not advertised by provider codex. " +
            "Did you mean claude-opus-5-3?",
        );

        const unmatched = yield* refuse("opus-5.5");
        assert.equal(
          unmatched.message,
          "Model opus-5.5 is not advertised by provider codex. Advertised models: " +
            "claude-opus-5-1, claude-opus-5-2, claude-opus-5-3, claude-opus-5-4, claude-opus-5-5, " +
            "claude-opus-5-6, claude-opus-5-7, claude-opus-5-8 and 2 more; " +
            "orchestrator_capabilities with search finds them.",
        );

        const updateRequired = yield* refuse("claude-fable-5-2");
        assert.equal(updateRequired.code, "model_unavailable");
        assert.include(updateRequired.message, "v2.1.302");
        assert.include(updateRequired.message, "2.1.321");
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect("driver-only delegation skips an instance the project turned off", () =>
    Effect.gen(function* () {
      const altInstanceId = ProviderInstanceId.make("codex-alt");
      const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const task = {
        id: taskId,
        threadId: parentThreadId,
        runId: parentRunId,
        parentNodeId,
        origin: "app_owned",
        createdBy: "agent",
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: altInstanceId,
        providerThreadId: null,
        childThreadId,
        nativeTaskRef: null,
        prompt: "Summarize the diff.",
        title: null,
        model: "gpt-5.4",
        status: "running",
        result: null,
        startedAt: null,
        completedAt: null,
      };
      let delegated = false;
      const layerDependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          getThreadRecords: (threadId) =>
            Effect.succeed(
              threadId === parentThreadId
                ? parentProjection(delegated ? [task] : [])
                : childProjection,
            ),
          isProviderInstanceEnabledForProject: ({ instanceId }) =>
            Effect.succeed(instanceId !== codexInstanceId),
          assertProviderInstanceEnabled: ({ projectId, instanceId }) =>
            instanceId === codexInstanceId
              ? Effect.fail(
                  new ThreadManagementService.ThreadManagementProviderInstanceDisabledError({
                    projectId,
                    instanceId,
                  }),
                )
              : Effect.void,
          dispatch: (command) =>
            Ref.update(dispatched, (commands) => [...commands, command]).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  delegated = true;
                }),
              ),
              Effect.as({
                sequence: 1,
                storedEvents: [
                  {
                    sequence: 1,
                    commandId: null,
                    event: { type: "subagent.updated", payload: task },
                  },
                ],
              } as never),
            ),
        }),
        providerRegistryLayer([
          providerSnapshot({
            instanceId: codexInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
          }),
          providerSnapshot({
            instanceId: altInstanceId,
            driver: ProviderDriverKind.make("codex"),
            model: "gpt-5.4",
          }),
        ]),
        adapterRegistryLayer([codexInstanceId, altInstanceId]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        ServerSettings.layerTest(),
      );

      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const result = yield* service.delegateTask(scope, {
          task: "Summarize the diff.",
          target: { driverKind: ProviderDriverKind.make("codex") },
          mode: "async",
          clientRequestId: "delegate-driver-skip-disabled-1",
        });
        assert.equal(result.status, "running");
        const commands = yield* Ref.get(dispatched);
        assert.equal(commands.length, 1);
        const request = commands[0] as {
          modelSelection: { instanceId: string; model: string };
        };
        assert.equal(request.modelSelection.instanceId, altInstanceId);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
    }),
  );

  it.effect(
    "retrying an accepted driver-only delegation replays even after the project disables every candidate",
    () =>
      Effect.gen(function* () {
        const altInstanceId = ProviderInstanceId.make("codex-alt");
        const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
        const accepted = yield* Ref.make(false);
        const everyCandidateDisabled = yield* Ref.make(false);
        const task = {
          id: taskId,
          threadId: parentThreadId,
          runId: parentRunId,
          parentNodeId,
          origin: "app_owned",
          createdBy: "agent",
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: codexInstanceId,
          providerThreadId: null,
          childThreadId,
          nativeTaskRef: null,
          prompt: "Summarize the diff.",
          title: null,
          model: "gpt-5.4",
          status: "running",
          result: null,
          startedAt: null,
          completedAt: null,
        };
        const layerDependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: (threadId) =>
              Ref.get(accepted).pipe(
                Effect.map((isAccepted) =>
                  threadId === parentThreadId
                    ? parentProjection(isAccepted ? [task] : [])
                    : childProjection,
                ),
              ),
            hasReceipt: () => Ref.get(accepted),
            isProviderInstanceEnabledForProject: () =>
              Ref.get(everyCandidateDisabled).pipe(Effect.map((disabled) => !disabled)),
            assertProviderInstanceEnabled: ({ projectId, instanceId }) =>
              Effect.all([Ref.get(accepted), Ref.get(everyCandidateDisabled)]).pipe(
                Effect.flatMap(([isAccepted, disabled]) =>
                  isAccepted || !disabled
                    ? Effect.void
                    : Effect.fail(
                        new ThreadManagementService.ThreadManagementProviderInstanceDisabledError({
                          projectId,
                          instanceId,
                        }),
                      ),
                ),
              ),
            dispatch: (command) =>
              Ref.update(dispatched, (commands) => [...commands, command]).pipe(
                Effect.andThen(Ref.set(accepted, true)),
                Effect.as({
                  sequence: 1,
                  storedEvents: [
                    {
                      sequence: 1,
                      commandId: null,
                      event: { type: "subagent.updated", payload: task },
                    },
                  ],
                } as never),
              ),
          }),
          providerRegistryLayer([
            providerSnapshot({
              instanceId: codexInstanceId,
              driver: ProviderDriverKind.make("codex"),
              model: "gpt-5.4",
            }),
            providerSnapshot({
              instanceId: altInstanceId,
              driver: ProviderDriverKind.make("codex"),
              model: "gpt-5.4",
            }),
          ]),
          adapterRegistryLayer([codexInstanceId, altInstanceId]),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
          ServerSettings.layerTest(),
        );

        yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const first = yield* service.delegateTask(scope, {
            task: "Summarize the diff.",
            target: { driverKind: ProviderDriverKind.make("codex") },
            mode: "async",
            clientRequestId: "delegate-driver-retry-after-disable-1",
          });
          assert.equal(first.status, "running");

          yield* Ref.set(everyCandidateDisabled, true);

          const retry = yield* service.delegateTask(scope, {
            task: "Summarize the diff.",
            target: { driverKind: ProviderDriverKind.make("codex") },
            mode: "async",
            clientRequestId: "delegate-driver-retry-after-disable-1",
          });
          assert.equal(retry.status, "running");

          const commands = yield* Ref.get(dispatched);
          assert.equal(commands.length, 2);
          const retryCommand = commands[1] as {
            modelSelection: { instanceId: string; model: string };
          };
          assert.equal(retryCommand.modelSelection.instanceId, codexInstanceId);
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
      }),
  );

  it.effect.each([
    { name: "parent instance", parentEnabled: true, model: "gpt-5.4" },
    { name: "alternate instance", parentEnabled: false, model: "gpt-5.5" },
  ])(
    "replays accepted creation on the $name without authorizing new disabled work",
    ({ parentEnabled, model }) =>
      Effect.gen(function* () {
        const altInstanceId = ProviderInstanceId.make("codex-alt");
        const driver = ProviderDriverKind.make("codex");
        const cwd = yield* checkpointWorkspace("mcp-create-retry");
        const layerRegistry = ProviderAdapterRegistry.layerFromAdapters(
          [codexInstanceId, altInstanceId].map((instanceId) => ({
            instanceId,
            driver,
            getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
            planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
            openSession: () =>
              Effect.die("These tests exercise committed commands before provider execution."),
          })),
        );
        const layerDatabase = SqlitePersistence.layerMemory;
        const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
          { name: "mcp-create-retry", runtimePolicyOverride: { cwd } },
          layerRegistry,
          { databaseLayer: layerDatabase, runEffectWorker: false },
        );
        const layerSettings = ServerSettings.layerTest({
          providerInstances: {
            [codexInstanceId]: { driver: "codex", enabled: true },
            [altInstanceId]: { driver: "codex", enabled: true },
          },
          projectSettingsOverrides: {
            [projectId]: { providerInstances: { [codexInstanceId]: { enabled: parentEnabled } } },
          },
        });
        const layerThreads = ThreadManagementService.layer.pipe(
          Layer.provideMerge(layerOrchestrator),
          Layer.provide(
            LegacyV1ThreadImporter.layer.pipe(
              Layer.provide(layerOrchestrator),
              Layer.provide(layerDatabase),
            ),
          ),
          Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
          Layer.provideMerge(layerSettings),
        );
        const layerTest = layerOrchestratorService.pipe(
          Layer.provideMerge(layerThreads),
          Layer.provide(
            Layer.mergeAll(
              NodeServices.layer,
              NodeCrypto.layer,
              layerRegistry,
              layerSettings,
              providerRegistryLayer([
                providerSnapshot({ instanceId: codexInstanceId, driver, model: "gpt-5.4" }),
                providerSnapshot({ instanceId: altInstanceId, driver, model: "gpt-5.5" }),
              ]),
              Layer.mock(ProjectService.ProjectService)({}),
              Layer.mock(SecretRequests.SecretRequests)({}),
              Layer.mock(RemoteDelegation.RemoteDelegation)({}),
              Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
            ),
          ),
        );
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const settings = yield* ServerSettings.ServerSettingsService;
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("parent:create"),
            threadId: parentThreadId,
            projectId,
            title: "MCP parent",
            modelSelection: { instanceId: codexInstanceId, model: "gpt-5.4" },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("parent:start"),
            threadId: parentThreadId,
            messageId: MessageId.make("parent:message"),
            text: "Create a thread.",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          const request = {
            threads: [{ target: { driverKind: driver, model } }],
            clientRequestId: "create-retry",
          };
          const first = yield* service.createThreads(scope, request);
          const child = first.threads[0]!;
          const selection = parentEnabled
            ? { instanceId: codexInstanceId, model: "gpt-5.4" }
            : { instanceId: altInstanceId, model: "gpt-5.5" };
          assert.equal(first.threads.length, 1);
          assert.equal(child.providerInstanceId, selection.instanceId);
          assert.equal(child.model, selection.model);
          assert.deepEqual(yield* service.createThreads(scope, request), first);

          // The creation receipt exists, but this prompt has not been accepted yet.
          const withPrompt = {
            ...request,
            threads: [{ ...request.threads[0]!, prompt: "Start work." }],
          };
          const started = yield* service.createThreads(scope, withPrompt);
          assert.equal(started.threads[0]?.threadId, child.threadId);
          const before = yield* orchestrator.getThreadProjection(child.threadId);
          assert.deepEqual(before.runs[0]?.modelSelection, selection);
          assert.equal(before.messages.length, 1);
          const empty = yield* service.createThreads(scope, {
            ...request,
            clientRequestId: "empty",
          });
          const emojiAtLimit = yield* service.createThreads(scope, {
            threads: [{ ...request.threads[0]!, prompt: `${"a".repeat(76)}😀 and more work.` }],
            clientRequestId: "emoji-title",
          });
          const titled = yield* orchestrator.getThreadProjection(emojiAtLimit.threads[0]!.threadId);
          assert.equal(titled.thread.title, `${"a".repeat(76)}...`);
          // One commit holds a prompted thread and its run, so no client sees it idle between.
          const promptedCommits = yield* orchestrator
            .streamStoredEventsFrom({ threadId: titled.thread.id })
            .pipe(
              Stream.filter(
                ({ event }) => event.type === "thread.created" || event.type === "run.created",
              ),
              Stream.take(2),
              Stream.runCollect,
            );
          assert.equal(promptedCommits[0]?.commandId, promptedCommits[1]?.commandId);

          yield* settings.updateSettings({
            projectSettingsOverrides: {
              [projectId]: {
                providerInstances: {
                  [codexInstanceId]: { enabled: false },
                  [altInstanceId]: { enabled: false },
                },
              },
            },
          });
          assert.deepEqual(yield* service.createThreads(scope, withPrompt), started);
          const after = yield* orchestrator.getThreadProjection(child.threadId);
          assert.deepEqual(after.thread.modelSelection, selection);
          assert.deepEqual(after.runs, before.runs);
          assert.deepEqual(after.messages, before.messages);

          const freshError = yield* service
            .createThreads(scope, {
              ...request,
              clientRequestId: "fresh",
            })
            .pipe(Effect.flip);
          assert.equal(freshError.code, "provider_unavailable");
          const promptError = yield* service
            .createThreads(scope, {
              ...withPrompt,
              clientRequestId: "empty",
            })
            .pipe(Effect.flip);
          assert.equal(promptError.code, "invalid_request");
          assert.include(promptError.message, "disabled");
          const untouched = yield* orchestrator.getThreadProjection(empty.threads[0]!.threadId);
          assert.equal(untouched.messages.length, 0);
          assert.equal(untouched.runs.length, 0);
        }).pipe(Effect.provide(layerTest));
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect.each(["local", "remote"] as const)(
    "a blocking %s delegation cancelled mid-wait wakes its parent like an async task",
    (placement) =>
      Effect.gen(function* () {
        const driver = ProviderDriverKind.make("codex");
        const layerRegistry = ProviderAdapterRegistry.layerFromAdapters([
          {
            instanceId: codexInstanceId,
            driver,
            getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
            planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
            openSession: () => Effect.die("The child never starts: the effect worker is off."),
          },
        ]);
        const layerDatabase = SqlitePersistence.layerMemory;
        const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
          { name: "mcp-wait-cancelled" },
          layerRegistry,
          { databaseLayer: layerDatabase, runEffectWorker: false },
        );
        const layerSettings = ServerSettings.layerTest({
          providerInstances: { [codexInstanceId]: { driver: "codex", enabled: true } },
        });
        const layerThreads = ThreadManagementService.layer.pipe(
          Layer.provideMerge(layerOrchestrator),
          Layer.provide(
            LegacyV1ThreadImporter.layer.pipe(
              Layer.provide(layerOrchestrator),
              Layer.provide(layerDatabase),
            ),
          ),
          Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
          Layer.provideMerge(layerSettings),
        );
        const waiting = yield* Deferred.make<void>();
        const layerWatchedThreads = Layer.effect(
          ThreadManagementService.ThreadManagementService,
          Effect.gen(function* () {
            const threads = yield* ThreadManagementService.ThreadManagementService;
            return {
              ...threads,
              streamStoredEventsFrom: (input) =>
                Stream.unwrap(
                  Deferred.succeed(waiting, undefined).pipe(
                    Effect.as(threads.streamStoredEventsFrom(input)),
                  ),
                ),
            } satisfies ThreadManagementService.ThreadManagementService["Service"];
          }),
        ).pipe(Layer.provideMerge(layerThreads));
        const remoteChild = {
          environmentId: EnvironmentId.make("environment:mcp-providers-box"),
          threadId: ThreadId.make("thread:mcp-providers-on-the-box"),
          label: "Box",
        };
        // Records the task as the real delegation does once the linked environment launched it.
        const layerRemoteDelegation = Layer.unwrap(
          Effect.gen(function* () {
            const orchestrator = yield* Orchestrator.OrchestratorV2;
            return Layer.mock(RemoteDelegation.RemoteDelegation)({
              delegate: (_scope, input) =>
                Effect.gen(function* () {
                  const run = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
                  yield* orchestrator.dispatch({
                    type: "delegated_task.remote.request",
                    commandId: CommandId.make("command:remote-delegate:wait-cancelled"),
                    parentThreadId,
                    parentRunId: run.id,
                    parentNodeId: run.rootNodeId!,
                    task: input.task,
                    driver: ProviderDriverKind.make("remote"),
                    modelSelection: run.modelSelection,
                    remoteChild,
                    completionWake: "settled_only",
                  });
                  const parent = yield* orchestrator.getThreadProjection(parentThreadId);
                  return { taskId: parent.subagents[0]!.id };
                }).pipe(Effect.orDie),
              runStatus: () => Effect.succeed(null),
            });
          }),
        ).pipe(Layer.provide(layerWatchedThreads));
        const layerTest = layerOrchestratorService.pipe(
          Layer.provideMerge(layerWatchedThreads),
          Layer.provide(
            Layer.mergeAll(
              NodeServices.layer,
              layerRegistry,
              layerSettings,
              providerRegistryLayer([
                providerSnapshot({ instanceId: codexInstanceId, driver, model: "gpt-5.4" }),
              ]),
              Layer.mock(ProjectService.ProjectService)({}),
              Layer.mock(SecretRequests.SecretRequests)({}),
              layerRemoteDelegation,
              Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
            ),
          ),
        );
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("parent:create"),
            threadId: parentThreadId,
            projectId,
            title: "MCP parent",
            modelSelection: { instanceId: codexInstanceId, model: "gpt-5.4" },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("parent:start"),
            threadId: parentThreadId,
            messageId: MessageId.make("parent:message"),
            text: "Delegate a review and wait for it.",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          const call = yield* service
            .delegateTask(scope, {
              task: "Review the change.",
              ...(placement === "remote"
                ? { target: { environmentId: remoteChild.environmentId } }
                : {}),
              mode: "wait",
              clientRequestId: "delegate-wait-cancelled",
            })
            .pipe(Effect.forkChild);
          yield* Deferred.await(waiting);
          // A steered Claude parent cancels the tools/call, which interrupts this fiber.
          yield* Fiber.interrupt(call);
          const parent = yield* orchestrator.getThreadProjection(parentThreadId);
          const task = parent.subagents.find((subagent) => subagent.origin === "app_owned");
          assert.equal(task?.status, "running");
          assert.equal(
            task?.completionWake,
            "always",
            "a cancelled blocking delegation left the task settled_only, so its result never reaches the still-live parent run",
          );
        }).pipe(Effect.provide(layerTest));
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect(
    "inherits an available parent instance for driver-only targets and otherwise selects a healthy peer",
    () =>
      Effect.gen(function* () {
        const codexAltInstanceId = ProviderInstanceId.make("codex-alt");
        const driver = ProviderDriverKind.make("codex");
        const claudeDriver = ProviderDriverKind.make("claudeAgent");
        const parentModelSelection = {
          instanceId: codexInstanceId,
          model: "gpt-5.4",
          options: [{ id: "reasoningEffort", value: "high" }],
        } as const;
        const task = {
          id: taskId,
          threadId: parentThreadId,
          runId: parentRunId,
          parentNodeId,
          origin: "app_owned",
          createdBy: "agent",
          driver,
          providerInstanceId: codexInstanceId,
          providerThreadId: null,
          childThreadId,
          nativeTaskRef: null,
          prompt: "Summarize the diff.",
          title: null,
          model: "gpt-5.4",
          status: "running",
          result: null,
          startedAt: null,
          completedAt: null,
        };
        const cases = [
          {
            name: "healthy-inherited",
            inheritedEnabled: true,
            peerEnabled: true,
            explicit: false,
            selectedInstanceId: codexInstanceId,
            candidateDriver: driver,
          },
          {
            name: "inherited-project-model-excluded",
            inheritedEnabled: true,
            peerEnabled: true,
            explicit: false,
            selectedInstanceId: codexAltInstanceId,
            candidateDriver: driver,
          },
          {
            name: "requested-model-on-peer",
            inheritedEnabled: true,
            peerEnabled: true,
            explicit: false,
            selectedInstanceId: codexAltInstanceId,
            candidateDriver: driver,
            model: "codex-alt-model",
          },
          {
            name: "unavailable-inherited-falls-back-to-healthy-peer",
            inheritedEnabled: false,
            peerEnabled: true,
            explicit: false,
            selectedInstanceId: codexAltInstanceId,
            candidateDriver: driver,
          },
          {
            name: "no-available-peer",
            inheritedEnabled: false,
            peerEnabled: false,
            explicit: false,
            selectedInstanceId: null,
            candidateDriver: driver,
          },
          {
            name: "cross-driver-no-available-candidate",
            inheritedEnabled: false,
            peerEnabled: false,
            explicit: false,
            selectedInstanceId: null,
            candidateDriver: claudeDriver,
          },
          {
            name: "explicit-unavailable",
            inheritedEnabled: false,
            peerEnabled: true,
            explicit: true,
            selectedInstanceId: null,
            candidateDriver: driver,
          },
          {
            name: "inherited-unavailable",
            inheritedEnabled: false,
            peerEnabled: true,
            explicit: false,
            selectedInstanceId: null,
            candidateDriver: driver,
          },
          {
            name: "explicit-disabled-without-adapter",
            inheritedEnabled: false,
            peerEnabled: true,
            explicit: true,
            selectedInstanceId: null,
            candidateDriver: driver,
          },
          {
            name: "explicit-healthy",
            inheritedEnabled: true,
            peerEnabled: true,
            explicit: true,
            selectedInstanceId: codexAltInstanceId,
            candidateDriver: driver,
          },
        ] as const;

        for (const testCase of cases) {
          const dispatched = yield* Ref.make<ReadonlyArray<unknown>>([]);
          let delegated = false;
          const layerDependencies = Layer.mergeAll(
            NodeServices.layer,
            NodeCrypto.layer,
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              hasReceipt: () => Effect.succeed(false),
              waitForThread: () =>
                Effect.succeed({ threadId: parentThreadId, run: null, timedOut: false }),
              assertProviderInstanceEnabled: () => Effect.void,
              isProviderInstanceEnabledForProject: () => Effect.succeed(true),
              getThreadRecords: (threadId) =>
                Effect.succeed(
                  threadId === parentThreadId
                    ? parentProjection(delegated ? [task] : [], parentModelSelection)
                    : childProjection,
                ),
              dispatch: (command) =>
                Ref.update(dispatched, (commands) => [...commands, command]).pipe(
                  Effect.andThen(
                    Effect.sync(() => {
                      delegated = true;
                    }),
                  ),
                  Effect.as({
                    sequence: 1,
                    storedEvents: [
                      {
                        sequence: 1,
                        commandId: null,
                        event: { type: "subagent.updated", payload: task },
                      },
                    ],
                  } as never),
                ),
            }),
            Layer.mock(Core.CoreProjects)({
              request: (_projectId, command) =>
                Ref.update(dispatched, (commands) => [...commands, command]).pipe(
                  Effect.map(() => {
                    delegated = true;
                    return taskId;
                  }),
                ),
            }),
            ServerSettings.layerTest(
              testCase.name === "inherited-project-model-excluded" ||
                testCase.name === "requested-model-on-peer"
                ? {
                    projectCoordinators: {
                      [projectId]: {
                        enabled: true,
                        rootThreadId: parentThreadId,
                        workerPolicy: "inherit",
                      },
                    },
                    projectSettingsOverrides: {
                      [projectId]: {
                        providerInstances: {
                          [codexInstanceId]: {
                            enabled: true,
                            excludedModels:
                              testCase.name === "inherited-project-model-excluded"
                                ? ["gpt-5.4"]
                                : [],
                          },
                          [codexAltInstanceId]: { enabled: true },
                        },
                      },
                    },
                  }
                : {},
            ),
            providerRegistryLayer([
              providerSnapshot({
                instanceId: codexInstanceId,
                driver,
                model: "gpt-5.4",
                enabled: testCase.inheritedEnabled,
              }),
              providerSnapshot({
                instanceId: codexAltInstanceId,
                driver: testCase.candidateDriver,
                model: "codex-alt-model",
                enabled: testCase.peerEnabled,
              }),
            ]),
            adapterRegistryLayer(
              testCase.name === "explicit-disabled-without-adapter"
                ? [codexAltInstanceId]
                : [codexInstanceId, codexAltInstanceId],
            ),
            Layer.mock(ProjectService.ProjectService)({}),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(RemoteDelegation.RemoteDelegation)({}),
            Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
          );

          yield* Effect.gen(function* () {
            const service = yield* OrchestratorMcpService.OrchestratorMcpService;
            const target =
              testCase.name === "inherited-unavailable"
                ? undefined
                : testCase.explicit
                  ? ({
                      providerInstanceId:
                        testCase.selectedInstanceId === null
                          ? codexInstanceId
                          : testCase.selectedInstanceId,
                    } as const)
                  : ({
                      driverKind: testCase.candidateDriver,
                      ...("model" in testCase ? { model: testCase.model } : {}),
                    } as const);
            if (testCase.selectedInstanceId === null) {
              const error = yield* service
                .delegateTask(scope, {
                  task: "Summarize the diff.",
                  target,
                  mode: "async",
                  clientRequestId: `delegate-select-${testCase.name}`,
                })
                .pipe(Effect.flip);
              assert.equal(error.code, "provider_unavailable", testCase.name);
              if (
                testCase.name === "explicit-unavailable" ||
                testCase.name === "inherited-unavailable" ||
                testCase.name === "explicit-disabled-without-adapter"
              ) {
                const expectedMessage =
                  `Provider ${codexInstanceId} cannot run a child task: ` +
                  (testCase.name === "explicit-disabled-without-adapter"
                    ? "No V2 provider adapter is registered. "
                    : "") +
                  "Provider instance is disabled.";
                assert.equal(error.message, expectedMessage);
                const threadError = yield* service
                  .createThreads(scope, {
                    threads: [{ prompt: "Summarize the diff.", target }],
                    clientRequestId: `disabled-threads-${testCase.name}`,
                  })
                  .pipe(Effect.flip);
                assert.equal(threadError.code, "provider_unavailable");
                assert.equal(threadError.message, expectedMessage);
              }
              if (testCase.name === "cross-driver-no-available-candidate") {
                assert.isTrue(error.message.includes("driver claudeAgent"), testCase.name);
                const threadError = yield* service
                  .createThreads(scope, {
                    threads: [{ prompt: "Summarize the diff.", target }],
                    clientRequestId: `delegate-threads-${testCase.name}`,
                  })
                  .pipe(Effect.flip);
                assert.equal(
                  threadError.code,
                  "provider_unavailable",
                  `${testCase.name}-createThreads`,
                );
                assert.isTrue(
                  threadError.message.includes("driver claudeAgent"),
                  `${testCase.name}-createThreads`,
                );
              }
              assert.deepEqual(yield* Ref.get(dispatched), [], testCase.name);
              return;
            }
            const result = yield* service.delegateTask(scope, {
              task: "Summarize the diff.",
              target,
              mode: "async",
              clientRequestId: `delegate-select-${testCase.name}`,
            });
            assert.equal(result.status, "running", testCase.name);
            const commands = yield* Ref.get(dispatched);
            assert.equal(commands.length, 1, testCase.name);
            const request = commands[0] as {
              type: string;
              modelSelection: {
                instanceId: string;
                model: string;
                options?: ReadonlyArray<{ id: string; value: unknown }>;
              };
            };
            assert.equal(request.type, "delegated_task.request", testCase.name);
            assert.equal(
              request.modelSelection.instanceId,
              testCase.selectedInstanceId,
              testCase.name,
            );
            if (testCase.name === "healthy-inherited") {
              assert.deepEqual(request.modelSelection, parentModelSelection, testCase.name);
            } else {
              assert.equal(request.modelSelection.model, "codex-alt-model", testCase.name);
            }
          }).pipe(
            Effect.provide(layerOrchestratorService.pipe(Layer.provideMerge(layerDependencies))),
          );
        }
      }),
  );

  describe("scheduled tasks at modes above the caller's", () => {
    const projectId = ProjectId.make("project:scheduled");
    const boundThreadId = ThreadId.make("thread:scheduled-bound");
    const task = (overrides: Partial<ScheduledTask>): ScheduledTask => ({
      id: ScheduledTaskId.make("scheduled-task:webhook"),
      title: "On push",
      prompt: "Do {{body.instruction}}",
      enabled: true,
      schedule: { type: "webhook", signature: null },
      projectId,
      threadId: null,
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      createdBy: "agent",
      creationSource: "mcp",
      createdAt: "2026-10-05T00:00:00.000Z",
      updatedAt: "2026-10-05T00:00:00.000Z",
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: "never",
      lastRunError: null,
      runCount: 0,
      webhook: {
        path: "/hooks/scheduled-task/secret",
        url: "https://t3.example/hooks/secret",
        hasSecret: false,
      },
      ...overrides,
    });
    const supervisedClient: McpInvocationScope = {
      environmentId: EnvironmentId.make("environment:scheduled"),
      requestNamespace: "client:scheduled",
      thread: undefined,
      client: {
        sessionId: "scheduled",
        label: "Claude Code",
        access: "approval-required",
      },
      capabilities: new Set(["orchestration"]),
      issuedAt: 1,
    };
    const service = (
      tasks: ReadonlyArray<ScheduledTask>,
      boundThread: OrchestrationV2ThreadShell | null,
      upserted: Ref.Ref<number>,
      saved: ScheduledTask = tasks[0]!,
    ) =>
      OrchestratorMcpService.layer.pipe(
        Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
        Layer.provide(
          Layer.mock(GitVcsDriver.GitVcsDriver)({
            resolvePrimaryRemoteName: () => Effect.succeed("origin"),
            resolveDefaultBranchName: () => Effect.succeed("main"),
            resolveCommit: () => Effect.succeed({ commitSha: "abc123" }),
          }),
        ),
        Layer.provide(
          Layer.mergeAll(
            NodeServices.layer,
            NodeCrypto.layer,
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: (threadId) =>
                Effect.succeed(threadId === boundThreadId ? boundThread : null),
            }),
            ServerSettings.layerTest(),
            Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
            Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
              list: () => Effect.succeed([]),
            }),
            Layer.mock(ProjectService.ProjectService)({
              getById: (id) =>
                Effect.succeedSome({
                  id,
                  workspaceRoot: "/repo/scheduled",
                  defaultModelSelection: saved.modelSelection,
                } as Project),
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(RemoteDelegation.RemoteDelegation)({}),
            Layer.mock(ScheduledTaskService.ScheduledTaskService)({
              list: () => Effect.succeed({ tasks }),
              upsert: () =>
                Ref.update(upserted, (count) => count + 1).pipe(Effect.as({ task: saved })),
            }),
          ),
        ),
      );

    it.effect("lists a webhook task without its URL to a caller that may run it", () =>
      Effect.gen(function* () {
        const upserted = yield* Ref.make(0);
        const listed = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.flatMap((mcp) => mcp.listScheduledTasks(supervisedClient, { projectId })),
          Effect.provide(service([task({})], null, upserted)),
        );
        assert.deepEqual(
          listed.tasks.map((summary) => [summary.webhookUrl, summary.webhookSignature]),
          [[undefined, "none"]],
        );
      }),
    );

    it.effect("lists only the named task within the requested project", () =>
      Effect.gen(function* () {
        const upserted = yield* Ref.make(0);
        const first = task({});
        const second = task({ id: ScheduledTaskId.make("scheduled-task:second") });
        const elsewhere = task({
          id: ScheduledTaskId.make("scheduled-task:elsewhere"),
          projectId: ProjectId.make("project:elsewhere"),
        });
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(service([first, second, elsewhere], null, upserted)),
        );
        const ids = (input: OrchestratorMcpListScheduledTasksInput) =>
          mcp
            .listScheduledTasks(supervisedClient, input)
            .pipe(Effect.map(({ tasks }) => tasks.map((summary) => summary.scheduledTaskId)));
        assert.deepEqual(yield* ids({ scheduledTaskId: second.id }), [second.id]);
        assert.deepEqual(yield* ids({ projectId, scheduledTaskId: elsewhere.id }), []);
      }),
    );

    it.effect("returns a webhook URL when creating a task, not when updating it", () =>
      Effect.gen(function* () {
        const upserted = yield* Ref.make(0);
        const hook = task({});
        const timer = task({
          schedule: { type: "interval", everyMs: 3_600_000 },
          webhook: undefined,
        });
        const created = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.flatMap((mcp) =>
            mcp.scheduleTask(supervisedClient, {
              projectId,
              prompt: hook.prompt,
              schedule: { type: "webhook" },
            }),
          ),
          Effect.provide(service([hook], null, upserted)),
        );
        assert.equal(created.webhookUrl, "https://t3.example/hooks/secret");
        const converted = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.flatMap((mcp) =>
            mcp.updateScheduledTask(supervisedClient, {
              scheduledTaskId: timer.id,
              schedule: { type: "webhook" },
            }),
          ),
          Effect.provide(service([timer], null, upserted, hook)),
        );
        assert.equal(converted.webhookUrl, undefined);
      }),
    );

    it.effect("checks a bound task against its thread's current modes", () =>
      Effect.gen(function* () {
        const upserted = yield* Ref.make(0);
        const bound = task({ threadId: boundThreadId });
        const layer = service(
          [bound],
          liveThreadShell(boundThreadId, { runtimeMode: "full-access" }),
          upserted,
        );
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(layer),
        );
        const listed = yield* mcp.listScheduledTasks(supervisedClient, { projectId });
        assert.equal(listed.tasks[0]?.webhookUrl, undefined);
        const error = yield* mcp
          .updateScheduledTask(supervisedClient, {
            scheduledTaskId: bound.id,
            prompt: "Something else",
          })
          .pipe(Effect.flip);
        assert.equal(error.code, "runtime_mode_escalation_denied");
        assert.equal(yield* Ref.get(upserted), 0);
      }),
    );

    it.effect("reports a saved task even when its bound thread cannot be read", () =>
      Effect.gen(function* () {
        const upserted = yield* Ref.make(0);
        const bound = task({ threadId: boundThreadId });
        const lookups = yield* Ref.make(0);
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(
            layerOrchestratorService.pipe(
              Layer.provide(
                Layer.mergeAll(
                  NodeServices.layer,
                  NodeCrypto.layer,
                  Layer.mock(ThreadManagementService.ThreadManagementService)({
                    getThreadShell: (threadId) =>
                      Ref.getAndUpdate(lookups, (count) => count + 1).pipe(
                        Effect.flatMap((count) =>
                          count === 0
                            ? Effect.succeed(
                                liveThreadShell(threadId, { runtimeMode: "approval-required" }),
                              )
                            : Effect.fail(new OrchestratorProjectionError({ threadId })),
                        ),
                      ),
                  }),
                  ServerSettings.layerTest(),
                  Layer.mock(ProviderRegistry.ProviderRegistry)({
                    getProviders: Effect.succeed([]),
                  }),
                  Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
                    list: () => Effect.succeed([]),
                  }),
                  Layer.mock(ProjectService.ProjectService)({}),
                  Layer.mock(SecretRequests.SecretRequests)({}),
                  Layer.mock(RemoteDelegation.RemoteDelegation)({}),
                  Layer.mock(ScheduledTaskService.ScheduledTaskService)({
                    list: () => Effect.succeed({ tasks: [bound] }),
                    upsert: () =>
                      Ref.update(upserted, (count) => count + 1).pipe(Effect.as({ task: bound })),
                  }),
                ),
              ),
            ),
          ),
        );
        const updated = yield* mcp.updateScheduledTask(supervisedClient, {
          scheduledTaskId: bound.id,
          prompt: "Something else",
        });
        assert.equal(yield* Ref.get(upserted), 1);
        assert.equal(updated.scheduledTaskId, bound.id);
        assert.equal(updated.webhookUrl, undefined);
      }),
    );
  });

  describe("the base branch of an unbound scheduled task", () => {
    const projectId = ProjectId.make("project:scheduled-base");
    const workspaceRoot = "/repo/scheduled-base";
    const existing: ScheduledTask = {
      id: ScheduledTaskId.make("scheduled-task:base"),
      title: "Nightly",
      prompt: "Check the build",
      enabled: true,
      schedule: { type: "interval", everyMs: 3_600_000 },
      projectId,
      threadId: null,
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      createdBy: "agent",
      creationSource: "mcp",
      createdAt: "2026-10-05T00:00:00.000Z",
      updatedAt: "2026-10-05T00:00:00.000Z",
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: "never",
      lastRunError: null,
      runCount: 0,
    };
    const client: McpInvocationScope = {
      environmentId: EnvironmentId.make("environment:scheduled-base"),
      requestNamespace: "client:scheduled-base",
      thread: undefined,
      client: {
        sessionId: "scheduled-base",
        label: "Claude Code",
        access: "approval-required",
      },
      capabilities: new Set(["orchestration"]),
      issuedAt: 1,
    };
    const service = (
      git: Partial<GitVcsDriver.GitVcsDriver["Service"]>,
      saved: Ref.Ref<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>,
      task: ScheduledTask = existing,
      inputs?: Ref.Ref<ReadonlyArray<ScheduledTaskUpsertInput>>,
      defaults: {
        readonly project: ScheduledTask["modelSelection"] | null;
        readonly environment?: ScheduledTask["modelSelection"];
      } = { project: existing.modelSelection },
    ) =>
      OrchestratorMcpService.layer.pipe(
        Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
        Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)(git)),
        Layer.provide(
          Layer.mergeAll(
            NodeServices.layer,
            NodeCrypto.layer,
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(null),
            }),
            ServerSettings.layerTest(
              defaults.environment === undefined
                ? {}
                : { defaultModelSelection: defaults.environment },
            ),
            Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
            Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
              list: () => Effect.succeed([]),
            }),
            Layer.mock(ProjectService.ProjectService)({
              getById: () =>
                Effect.succeedSome({
                  id: projectId,
                  workspaceRoot,
                  defaultModelSelection: defaults.project,
                } as never),
            }),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(RemoteDelegation.RemoteDelegation)({}),
            Layer.mock(ScheduledTaskService.ScheduledTaskService)({
              list: () => Effect.succeed({ tasks: [task] }),
              upsert: (input) =>
                Ref.update(saved, (strategies) => [...strategies, input.workspaceStrategy]).pipe(
                  Effect.andThen(
                    inputs === undefined
                      ? Effect.void
                      : Ref.update(inputs, (all) => [...all, input]),
                  ),
                  Effect.as({ task }),
                ),
            }),
          ),
        ),
      );
    const masterRepository: Partial<GitVcsDriver.GitVcsDriver["Service"]> = {
      resolvePrimaryRemoteName: () => Effect.succeed("origin"),
      resolveDefaultBranchName: (cwd, remoteName) =>
        Effect.succeed(cwd === workspaceRoot && remoteName === "origin" ? "master" : null),
      resolveCommit: () => Effect.succeed({ commitSha: "abc123" }),
    };
    const schedule = { type: "interval", everyMs: 3_600_000 } as const;

    it.effect("starts from the project's default branch", () =>
      Effect.gen(function* () {
        const saved = yield* Ref.make<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>([]);
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(service(masterRepository, saved)),
        );
        yield* mcp.scheduleTask(client, { projectId, prompt: "Check the build", schedule });
        assert.deepEqual(yield* Ref.get(saved), [
          { type: "worktree", baseRef: "origin/master", startFromOrigin: true },
        ]);
      }),
    );

    it.effect("uses the environment's default model when the project inherits it", () =>
      Effect.gen(function* () {
        const environmentDefault = {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-opus-5-5",
        };
        const inputs = yield* Ref.make<ReadonlyArray<ScheduledTaskUpsertInput>>([]);
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(
            service(
              masterRepository,
              yield* Ref.make<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>([]),
              existing,
              inputs,
              { project: null, environment: environmentDefault },
            ),
          ),
        );
        yield* mcp.scheduleTask(client, { projectId, prompt: "Check the build", schedule });
        assert.deepEqual(
          (yield* Ref.get(inputs)).map((input) => input.modelSelection),
          [environmentDefault],
        );
      }),
    );

    it.effect.each([
      {
        name: "drops an emoji the limit splits",
        prompt: `${"a".repeat(79)}😀 rest`,
        title: "a".repeat(79),
      },
      {
        name: "keeps an emoji that ends at the limit",
        prompt: `${"a".repeat(78)}😀 rest`,
        title: `${"a".repeat(78)}😀`,
      },
    ])("a prompt-derived title $name", ({ prompt, title }) =>
      Effect.gen(function* () {
        const inputs = yield* Ref.make<ReadonlyArray<ScheduledTaskUpsertInput>>([]);
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(
            service(
              masterRepository,
              yield* Ref.make<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>([]),
              existing,
              inputs,
            ),
          ),
        );
        yield* mcp.scheduleTask(client, { projectId, prompt, schedule });
        assert.deepEqual(
          (yield* Ref.get(inputs)).map((input) => input.title),
          [title],
        );
      }),
    );

    it.effect("keeps one thread when fresh sessions are turned off before the first run", () =>
      Effect.gen(function* () {
        const inputs = yield* Ref.make<ReadonlyArray<ScheduledTaskUpsertInput>>([]);
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(
            service(
              masterRepository,
              yield* Ref.make<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>([]),
              { ...existing, threadMode: "fresh_session" },
              inputs,
            ),
          ),
        );
        yield* mcp.updateScheduledTask(client, {
          scheduledTaskId: existing.id,
          freshSession: false,
        });
        yield* mcp.updateScheduledTask(client, {
          scheduledTaskId: existing.id,
          bindToCurrentThread: false,
        });
        assert.deepEqual(
          (yield* Ref.get(inputs)).map((input) => input.threadMode),
          ["continue", "new_thread"],
        );
      }),
    );

    it.effect(
      "refuses unbinding into fresh sessions in one call, which would keep the thread",
      () =>
        Effect.gen(function* () {
          const inputs = yield* Ref.make<ReadonlyArray<ScheduledTaskUpsertInput>>([]);
          const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
            Effect.provide(
              service(
                masterRepository,
                yield* Ref.make<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>([]),
                {
                  ...existing,
                  threadId: ThreadId.make("thread:scheduled-base"),
                  threadMode: "continue",
                },
                inputs,
              ),
            ),
          );
          const refused = yield* mcp
            .updateScheduledTask(client, {
              scheduledTaskId: existing.id,
              bindToCurrentThread: false,
              freshSession: true,
            })
            .pipe(Effect.flip);
          assert.include(refused.message, "first unbind it");
          assert.deepEqual(yield* Ref.get(inputs), []);
        }),
    );

    it.effect("follows the default branch when a task is unbound from its thread", () =>
      Effect.gen(function* () {
        const saved = yield* Ref.make<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>([]);
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(
            service(masterRepository, saved, {
              ...existing,
              threadId: ThreadId.make("thread:scheduled-base"),
              threadMode: "continue",
            }),
          ),
        );
        yield* mcp.updateScheduledTask(client, {
          scheduledTaskId: existing.id,
          bindToCurrentThread: false,
        });
        assert.deepEqual(yield* Ref.get(saved), [
          { type: "worktree", baseRef: "origin/master", startFromOrigin: true },
        ]);
      }),
    );

    it.effect("keeps the saved workspace when an unbound task stays unbound", () =>
      Effect.gen(function* () {
        const saved = yield* Ref.make<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>([]);
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(service(masterRepository, saved)),
        );
        yield* mcp.updateScheduledTask(client, {
          scheduledTaskId: existing.id,
          bindToCurrentThread: false,
        });
        assert.deepEqual(yield* Ref.get(saved), [{ type: "root" }]);
      }),
    );

    it.effect.each([
      {
        name: "no remote, only master",
        remote: null,
        remoteDefault: null,
        refs: ["refs/heads/master"],
        baseRef: "master",
      },
      {
        name: "no remote, main and master",
        remote: null,
        remoteDefault: null,
        refs: ["refs/heads/master", "refs/heads/main"],
        baseRef: "main",
      },
      {
        name: "no remote, neither main nor master",
        remote: null,
        remoteDefault: null,
        refs: ["refs/heads/develop"],
        baseRef: "main",
      },
      {
        name: "no recorded HEAD, remote main and a stale local master",
        remote: "origin",
        remoteDefault: null,
        refs: ["refs/heads/master", "refs/remotes/origin/main"],
        baseRef: "origin/main",
      },
      {
        name: "no recorded HEAD, master only on the remote",
        remote: "origin",
        remoteDefault: null,
        refs: ["refs/remotes/origin/master"],
        baseRef: "origin/master",
      },
      {
        name: "no recorded HEAD, local main and master only on the remote",
        remote: "origin",
        remoteDefault: null,
        refs: ["refs/heads/main", "refs/remotes/origin/master"],
        baseRef: "origin/master",
      },
      {
        name: "no recorded HEAD, nothing conventional on the remote, local main",
        remote: "origin",
        remoteDefault: null,
        refs: ["refs/heads/main", "refs/remotes/origin/develop"],
        baseRef: "main",
      },
      {
        name: "a recorded HEAD whose branch is gone",
        remote: "origin",
        remoteDefault: "main",
        refs: ["refs/heads/main", "refs/remotes/origin/master"],
        baseRef: "origin/master",
      },
      {
        name: "a remote not called origin",
        remote: "upstream",
        remoteDefault: "develop",
        refs: ["refs/remotes/upstream/develop"],
        baseRef: "upstream/develop",
      },
      {
        name: "a remote not called origin, no recorded HEAD",
        remote: "upstream",
        remoteDefault: null,
        refs: ["refs/remotes/upstream/main"],
        baseRef: "upstream/main",
      },
    ])("$name starts from $baseRef", ({ remote, remoteDefault, refs, baseRef }) =>
      Effect.gen(function* () {
        const saved = yield* Ref.make<ReadonlyArray<ScheduledTask["workspaceStrategy"]>>([]);
        const gitFailure = (cwd: string, detail: string) =>
          new GitCommandError({ operation: "GitVcsDriver.test", command: "git", cwd, detail });
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(
            service(
              {
                resolvePrimaryRemoteName: (cwd) =>
                  remote === null
                    ? Effect.fail(gitFailure(cwd, "No git remote is configured."))
                    : Effect.succeed(remote),
                resolveDefaultBranchName: () => Effect.succeed(remoteDefault),
                resolveCommit: ({ cwd, revision }) =>
                  refs.includes(revision)
                    ? Effect.succeed({ commitSha: "abc123" })
                    : Effect.fail(gitFailure(cwd, "Needed a single revision")),
              },
              saved,
            ),
          ),
        );
        yield* mcp.scheduleTask(client, { projectId, prompt: "Check the build", schedule });
        assert.deepEqual(yield* Ref.get(saved), [
          { type: "worktree", baseRef, startFromOrigin: true },
        ]);
      }),
    );
  });
  it.effect(
    "reports the child run's selection after a restart and the thread selection before launch",
    () =>
      Effect.gen(function* () {
        const runSelection = {
          instanceId: ProviderInstanceId.make("claudeAgent-personal"),
          model: "claude-opus-4-6",
          options: [
            { id: "effort", value: "max" },
            { id: "fastMode", value: true },
          ],
        } as const;
        const threadSelection = {
          instanceId: codexInstanceId,
          model: "gpt-5.4",
          options: [{ id: "reasoningEffort", value: "high" }],
        } as const;
        let hasRun = true;
        const task = {
          id: taskId,
          threadId: parentThreadId,
          origin: "app_owned",
          childThreadId,
          providerInstanceId: ProviderInstanceId.make("claudeAgent-work"),
          model: "claude-sonnet-4-6",
          status: "running",
          result: null,
        };
        const dependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: (threadId) =>
              Effect.succeed(
                threadId === parentThreadId
                  ? parentProjection([task])
                  : ({
                      ...childProjection,
                      thread: { ...childProjection.thread, modelSelection: threadSelection },
                      runs: hasRun
                        ? [
                            {
                              id: RunId.make("run:mcp-restarted-child"),
                              ordinal: 1,
                              status: "running",
                              modelSelection: runSelection,
                              activeAttemptId: "attempt:mcp-restarted-child",
                            },
                          ]
                        : [],
                      // Claude ran the requested Opus on Sonnet.
                      providerTurns: [
                        {
                          runAttemptId: "attempt:mcp-restarted-child",
                          ordinal: 1,
                          model: "claude-sonnet-4-6",
                        },
                      ],
                    } as unknown as OrchestrationV2ThreadProjection),
              ),
          }),
          ServerSettings.layerTest(),
          providerRegistryLayer([]),
          adapterRegistryLayer([]),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );
        yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          for (const [selection, executedModel] of [
            [runSelection, "claude-sonnet-4-6"],
            [threadSelection, null],
          ] as const) {
            const result = yield* service.taskStatus(scope, taskId);
            assert.equal(result.providerInstanceId, selection.instanceId);
            assert.equal(result.model, selection.model);
            assert.deepEqual(result.options, selection.options);
            assert.equal(result.executedModel, executedModel);
            hasRun = false;
          }
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
      }),
  );

  it.effect(
    "inherits delegated options, merges overrides, and resets on explicit clearing or a new target",
    () =>
      Effect.gen(function* () {
        const peerId = ProviderInstanceId.make("codex-subscription-2");
        const driver = ProviderDriverKind.make("codex");
        const inherited = {
          instanceId: codexInstanceId,
          model: "gpt-5.4",
          options: [
            { id: "reasoningEffort", value: "high" },
            { id: "serviceTier", value: "priority" },
          ],
        } as const;
        const override = [{ id: "reasoningEffort", value: "max" }] as const;
        const cases = [
          {
            name: "partial override",
            target: { options: override },
            expected: { ...inherited, options: [...override, inherited.options[1]] },
          },
          {
            name: "clear with array",
            target: { options: [] },
            expected: { ...inherited, options: [] },
          },
          {
            name: "clear with object",
            target: { options: {} },
            expected: { ...inherited, options: [] },
          },
          {
            name: "same model by alias",
            target: { model: "GPT" },
            expected: { ...inherited, model: "GPT" },
          },
          {
            name: "parent named the same model by alias",
            parent: { ...inherited, model: "gpt" },
            target: { model: inherited.model },
            expected: inherited,
          },
          {
            name: "change model",
            target: { model: "other-model" },
            expected: { instanceId: codexInstanceId, model: "other-model" },
          },
          {
            name: "change provider with override",
            target: { providerInstanceId: peerId, options: { reasoningEffort: "max" } },
            expected: { instanceId: peerId, model: inherited.model, options: override },
          },
          {
            name: "old Ultracode effort level",
            target: { model: "ultracode-model", options: { effort: "ultracode" } },
            expected: {
              instanceId: codexInstanceId,
              model: "ultracode-model",
              options: [
                { id: "effort", value: "xhigh" },
                { id: "ultracode", value: true },
              ],
            },
          },
        ] as const;
        for (const testCase of cases) {
          const commands: Array<unknown> = [];
          const task = {
            id: taskId,
            threadId: parentThreadId,
            origin: "app_owned",
            childThreadId,
            providerInstanceId: testCase.expected.instanceId,
            model: testCase.expected.model,
            status: "running",
            result: null,
          };
          const dependencies = Layer.mergeAll(
            NodeServices.layer,
            NodeCrypto.layer,
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              hasReceipt: () => Effect.succeed(false),
              assertProviderInstanceEnabled: () => Effect.void,
              getThreadRecords: (threadId) =>
                Effect.succeed(
                  threadId === parentThreadId
                    ? parentProjection(
                        commands.length > 0 ? [task] : [],
                        "parent" in testCase ? testCase.parent : inherited,
                      )
                    : childProjection,
                ),
              dispatch: (command) =>
                Effect.sync(() => {
                  commands.push(command);
                  return {
                    sequence: 1,
                    storedEvents: [{ event: { type: "subagent.updated", payload: task } }],
                  } as never;
                }),
            }),
            ServerSettings.layerTest(),
            providerRegistryLayer([
              {
                ...providerSnapshot({
                  instanceId: codexInstanceId,
                  driver,
                  model: inherited.model,
                }),
                models: [
                  ...[inherited.model, "other-model"].map((model) => ({
                    slug: model,
                    name: model,
                    isCustom: false,
                    capabilities: null,
                    ...(model === inherited.model ? { aliases: ["gpt"] } : {}),
                  })),
                  {
                    slug: "ultracode-model",
                    name: "ultracode-model",
                    isCustom: false,
                    capabilities: {
                      optionDescriptors: [
                        {
                          id: "effort",
                          label: "Reasoning",
                          type: "select",
                          options: [
                            { id: "high", label: "High" },
                            { id: "xhigh", label: "Extra High" },
                          ],
                        },
                        { id: "ultracode", label: "Ultracode", type: "boolean" },
                      ],
                    },
                  },
                ],
              },
              providerSnapshot({ instanceId: peerId, driver, model: inherited.model }),
            ]),
            adapterRegistryLayer([codexInstanceId, peerId]),
            Layer.mock(ProjectService.ProjectService)({}),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(RemoteDelegation.RemoteDelegation)({}),
            Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
          );
          yield* Effect.gen(function* () {
            const service = yield* OrchestratorMcpService.OrchestratorMcpService;
            const capabilities = yield* service.capabilities(scope);
            assert.deepEqual(capabilities.inheritedOptions, inherited.options);
            yield* service.delegateTask(scope, {
              task: "Review the change.",
              target: yield* decodeTarget(testCase.target),
              mode: "async",
              clientRequestId: testCase.name,
            });
            assert.deepEqual(
              (commands[0] as { modelSelection: unknown }).modelSelection,
              testCase.expected,
              testCase.name,
            );
          }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
        }
      }),
  );

  it.effect("accepts the inherited options it reports back as a delegate target", () =>
    Effect.gen(function* () {
      // t3_thread_launch keeps a model selection as given, so a thread can hold an option its model lacks.
      const inherited = {
        instanceId: codexInstanceId,
        model: "gpt-5.4",
        options: [
          { id: "reasoningEffort", value: "low" },
          { id: "fastMode", value: false },
        ],
      } as const;
      const commands: Array<{ readonly modelSelection?: unknown }> = [];
      const task = {
        id: taskId,
        threadId: parentThreadId,
        origin: "app_owned",
        childThreadId,
        providerInstanceId: codexInstanceId,
        model: inherited.model,
        status: "running",
        result: null,
      };
      const dependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          assertProviderInstanceEnabled: () => Effect.void,
          getThreadRecords: (threadId) =>
            Effect.succeed(
              threadId === parentThreadId
                ? parentProjection(commands.length > 0 ? [task] : [], inherited)
                : childProjection,
            ),
          dispatch: (command) =>
            Effect.sync(() => {
              commands.push(command as { readonly modelSelection?: unknown });
              return {
                sequence: 1,
                storedEvents: [{ event: { type: "subagent.updated", payload: task } }],
              } as never;
            }),
        }),
        ServerSettings.layerTest(),
        providerRegistryLayer([
          {
            ...providerSnapshot({
              instanceId: codexInstanceId,
              driver: ProviderDriverKind.make("codex"),
            }),
            models: [
              {
                slug: inherited.model,
                name: inherited.model,
                isCustom: false,
                capabilities: {
                  optionDescriptors: [
                    {
                      id: "reasoningEffort",
                      label: "Reasoning",
                      type: "select",
                      options: [{ id: "low", label: "Low" }],
                    },
                  ],
                },
              },
            ],
          },
        ]),
        adapterRegistryLayer([codexInstanceId]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const { inheritedOptions } = yield* service.capabilities(scope);
        yield* service.delegateTask(scope, {
          task: "Review the change.",
          target: yield* decodeTarget({ options: inheritedOptions }),
          mode: "async",
        });
        assert.deepEqual(commands[0]?.modelSelection, {
          ...inherited,
          options: [inherited.options[0]],
        });
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
    }),
  );

  it.effect("validates options against the model a target names by alias", () =>
    Effect.gen(function* () {
      const dependencies = Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          assertProviderInstanceEnabled: () => Effect.void,
          getThreadRecords: (threadId) =>
            Effect.succeed(threadId === parentThreadId ? parentProjection([]) : childProjection),
          dispatch: () => Effect.die("an invalid target must not dispatch"),
        }),
        ServerSettings.layerTest(),
        providerRegistryLayer([
          {
            ...providerSnapshot({
              instanceId: codexInstanceId,
              driver: ProviderDriverKind.make("codex"),
            }),
            models: [
              {
                slug: "gpt-5.4",
                name: "gpt-5.4",
                aliases: ["gpt"],
                isCustom: false,
                capabilities: {
                  optionDescriptors: [{ id: "fastMode", label: "Fast", type: "boolean" }],
                },
              },
            ],
          },
        ]),
        adapterRegistryLayer([codexInstanceId]),
        Layer.mock(ProjectService.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      );
      const error = yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service
          .delegateTask(scope, {
            task: "Review the change.",
            target: yield* decodeTarget({ model: "GPT", options: { bogus: "x" } }),
            mode: "async",
          })
          .pipe(Effect.flip);
      }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
      assert.equal(error.code, "invalid_request");
      assert.include(error.message, "Unknown option bogus");
    }),
  );

  it.effect(
    "reports the dispatch cause instead of the generic wrapper when interrupting fails",
    () =>
      Effect.gen(function* () {
        const layerDependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: () => Effect.succeed(parentProjection([])),
            interruptThread: (input) =>
              Effect.fail(
                new OrchestratorDispatchError({
                  commandId: input.commandId,
                  commandType: "thread.interrupt",
                  cause: new Error("refused by the orchestrator"),
                }) as never,
              ),
          }),
          ServerSettings.layerTest(),
          Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
          Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
            list: () => Effect.succeed([]),
          }),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );
        const error = yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          return yield* service
            .interruptThread(scope, {
              threadId: parentThreadId,
              clientRequestId: "interrupt-dispatch-cause",
            })
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(layerDependencies))));
        assert.equal(error.code, "orchestration_error");
        assert.equal(
          error.message,
          `Unable to interrupt thread ${parentThreadId}: refused by the orchestrator`,
        );
      }),
  );

  describe("resolveRuntimeMode", () => {
    const muse = {
      modelSelection: { instanceId: ProviderInstanceId.make("muse"), model: "muse-model" },
      supportedRuntimeModes: ["approval-required", "full-access"] as const,
    };

    it.effect("refuses an explicit mode the target provider does not offer", () =>
      Effect.gen(function* () {
        const error = yield* resolveRuntimeMode("full-access", "auto-accept-edits", muse).pipe(
          Effect.flip,
        );
        assert.equal(error.code, "invalid_request");
        assert.include(error.message, "approval-required, full-access");
      }),
    );

    it.effect("steps an inherited mode down to the broadest one the provider offers", () =>
      Effect.gen(function* () {
        assert.equal(yield* resolveRuntimeMode("full-access", "inherit", muse), "full-access");
        assert.equal(yield* resolveRuntimeMode("auto", undefined, muse), "approval-required");
      }),
    );
  });
});

describe("OrchestratorMcpService thread lookup", () => {
  const bareId = ThreadId.make("5d0b4a3e-8c1f-4a52-9d37-2f6c7e1b9a04");
  const launched = liveThreadShell(ThreadId.make(`mcp:${bareId}`));
  const deletedLaunched = { ...launched, deletedAt: DateTime.makeUnsafe("2026-10-05T00:00:00Z") };
  const client: McpInvocationScope = {
    environmentId: EnvironmentId.make("environment:thread-lookup"),
    requestNamespace: "client:thread-lookup",
    thread: undefined,
    client: { sessionId: "thread-lookup", label: "Claude Code", access: "full-access" },
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
    linkedEnvironments: false,
  };
  const service = (
    shells: ReadonlyArray<OrchestrationV2ThreadShell>,
    sent: Ref.Ref<number>,
    overrides: Partial<ThreadManagementService.ThreadManagementService["Service"]> = {},
  ) =>
    layerOrchestratorService.pipe(
      Layer.provide(
        Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: (threadId) =>
              Effect.succeed(shells.find((shell) => shell.id === threadId) ?? null),
            sendToThread: () => Ref.update(sent, (count) => count + 1).pipe(Effect.as({} as never)),
            ...overrides,
          }),
          ServerSettings.layerTest(),
          Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
          Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
            list: () => Effect.succeed([]),
          }),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        ),
      ),
    );
  const failuresFor = (shells: ReadonlyArray<OrchestrationV2ThreadShell>) =>
    Effect.gen(function* () {
      const sent = yield* Ref.make(0);
      return yield* Effect.gen(function* () {
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
        const read = yield* mcp.readThread(client, { threadId: bareId }).pipe(Effect.flip);
        const send = yield* mcp
          .sendToThread(client, { threadId: bareId, message: "hello" })
          .pipe(Effect.flip);
        const wait = yield* mcp.waitForThread(client, { threadId: bareId }).pipe(Effect.flip);
        return { read, send, wait, sends: yield* Ref.get(sent) };
      }).pipe(Effect.provide(service(shells, sent)));
    });

  it.effect(
    "rejects the lead's stale child ID after archive before creating or steering a run",
    () =>
      Effect.gen(function* () {
        const lead = liveThreadShell(ThreadId.make("lead"));
        const archived = {
          ...launched,
          lineage: {
            ...launched.lineage,
            rootThreadId: lead.id,
            parentThreadId: lead.id,
            relationshipToParent: "subagent" as const,
          },
          archivedAt: DateTime.makeUnsafe("2026-11-20T00:00:00Z"),
        };
        const sent = yield* Ref.make(0);
        const scope: McpInvocationScope = {
          ...client,
          client: undefined,
          coreProjectMain: true,
          thread: {
            threadId: lead.id,
            providerSessionId: "lead-session",
            providerInstanceId: lead.providerInstanceId,
          },
        };
        yield* Effect.gen(function* () {
          const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
          for (const mode of ["queue", "steer", "restart"] as const) {
            const error = yield* mcp
              .sendToThread(scope, { threadId: archived.id, message: "resume", mode })
              .pipe(Effect.flip);
            assert.equal(error.code, "capability_denied");
            assert.include(error.message, "接手这项交付");
          }
          assert.equal(yield* Ref.get(sent), 0);
        }).pipe(
          Effect.provide(
            service([lead, archived], sent, {
              getThreadRecords: () => Effect.succeed(idleThreadProjection(lead)),
              getProjectThreadRecords: () => Effect.succeed(idleThreadProjection(archived)),
            }),
          ),
        );
      }),
  );

  it.effect("points a bare uuid at the mcp: thread it belongs to", () =>
    Effect.gen(function* () {
      const { read, send, wait, sends } = yield* failuresFor([launched]);
      for (const error of [read, send, wait]) {
        assert.equal(error.code, "thread_not_found");
        assert.include(error.message, `mcp:${bareId}`);
      }
      assert.equal(sends, 0);
    }),
  );

  it.effect("keeps the plain message for an id that matches nothing", () =>
    Effect.gen(function* () {
      const { read, send, wait } = yield* failuresFor([]);
      assert.equal(read.code, "thread_not_found");
      assert.equal(read.message, `Thread ${bareId} is no longer available.`);
      assert.equal(send.code, "thread_not_found");
      assert.equal(send.message, `Thread ${bareId} was not found.`);
      assert.equal(wait.code, "thread_not_found");
      assert.equal(wait.message, send.message);
    }),
  );

  it.effect("does not name an mcp: thread that was deleted", () =>
    Effect.gen(function* () {
      const { read, send, wait } = yield* failuresFor([deletedLaunched]);
      assert.equal(read.message, `Thread ${bareId} is no longer available.`);
      assert.equal(send.message, `Thread ${bareId} was not found.`);
      assert.equal(wait.message, send.message);
    }),
  );

  it.effect("tells an agent steering a finished thread to start a new turn instead", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make(0);
      return yield* Effect.gen(function* () {
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
        for (const mode of ["steer", "restart"] as const) {
          const error = yield* mcp
            .sendToThread(client, { threadId: launched.id, message: "hello", mode })
            .pipe(Effect.flip);
          assert.equal(error.code, "thread_not_sendable");
          assert.include(error.message, 'mode: "auto"');
          assert.include(error.message, '"queue"');
        }
      }).pipe(
        Effect.provide(
          service([launched], sent, {
            getProjectThreadRecords: () => Effect.succeed(idleThreadProjection(launched)),
            sendToThread: (input) =>
              Effect.fail(
                new ThreadManagementService.ThreadManagementNoSteerableRunError({
                  threadId: input.threadId,
                  mode: input.mode === "restart" ? "restart" : "steer",
                }),
              ),
          }),
        ),
      );
    }),
  );

  it.effect("records the linked environment's thread that sent a message", () =>
    Effect.gen(function* () {
      const target = liveThreadShell(ThreadId.make("thread:target"));
      const sender = {
        environmentId: EnvironmentId.make("environment:a"),
        threadId: ThreadId.make("thread:orc"),
        title: "orc lead",
      };
      const linked = (senderThread?: typeof sender): McpInvocationScope => ({
        ...client,
        client: {
          sessionId: "link-a",
          label: "A",
          access: "full-access",
          linked: true,
          ...(senderThread === undefined ? {} : { senderThread }),
        },
      });
      const sendAs = (scope: McpInvocationScope) =>
        Effect.gen(function* () {
          const inputs: Array<ThreadManagementService.ThreadManagementSendInput> = [];
          const sent = yield* Ref.make(0);
          yield* Effect.gen(function* () {
            const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
            yield* mcp.sendToThread(scope, { threadId: target.id, message: "hello" });
          }).pipe(
            Effect.provide(
              service([target], sent, {
                getProjectThreadRecords: () => Effect.succeed(idleThreadProjection(target)),
                sendToThread: (input) => {
                  inputs.push(input);
                  assert.isUndefined(input.projectHandoff);
                  assert.isUndefined(input.freshContext);
                  return Effect.succeed({
                    run: { id: RunId.make("run:sent"), status: "running" },
                    delivery: "started",
                  } as never);
                },
              }),
            ),
          );
          return inputs[0];
        });

      const fromLink = yield* sendAs(linked(sender));
      assert.deepStrictEqual(fromLink?.linkedSender, sender);
      assert.isUndefined(fromLink?.senderThreadId);
      assert.isUndefined((yield* sendAs(linked()))?.linkedSender);
    }),
  );

  it.effect("refuses waiting without orchestration capability before reading the target", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make(0);
      return yield* Effect.gen(function* () {
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
        const error = yield* mcp
          .waitForThread({ ...client, capabilities: new Set() }, { threadId: bareId })
          .pipe(Effect.flip);
        assert.equal(error.code, "capability_denied");
      }).pipe(
        Effect.provide(
          service([], sent, {
            getThreadShell: () => Effect.die("Unauthorized target access"),
          }),
        ),
      );
    }),
  );

  it.effect("waits on the caller's own thread without a separate shell lookup", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make(0);
      return yield* Effect.gen(function* () {
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
        const result = yield* mcp.waitForThread(
          {
            ...client,
            thread: {
              threadId: launched.id,
              providerSessionId: "provider-session:wait-self",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          },
          { threadId: launched.id },
        );
        assert.deepEqual(result, {
          threadId: launched.id,
          runId: null,
          status: "idle",
          timedOut: false,
        });
      }).pipe(
        Effect.provide(
          service([], sent, {
            getThreadShell: () => Effect.die("Unexpected shell lookup for the caller"),
            getThreadRecords: () => Effect.succeed(idleThreadProjection(launched)),
            waitForThread: () =>
              Effect.succeed({ threadId: launched.id, run: null, timedOut: false }),
          }),
        ),
      );
    }),
  );
});

describe("OrchestratorMcpService thread list", () => {
  const client: McpInvocationScope = {
    environmentId: EnvironmentId.make("environment:thread-list"),
    requestNamespace: "client:thread-list",
    thread: undefined,
    client: { sessionId: "thread-list", label: "Claude Code", access: "full-access" },
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  };
  const shell = (
    id: string,
    projectId: string,
    snoozed: boolean,
    waiting = false,
    pinned = false,
  ) => ({
    ...liveThreadShell(ThreadId.make(id)),
    projectId: ProjectId.make(projectId),
    status: "completed" as const,
    snoozedUntil: snoozed ? DateTime.makeUnsafe("2099-01-01T00:00:00Z") : null,
    pinnedAt: pinned ? DateTime.makeUnsafe("2026-01-01T00:00:00Z") : null,
    blockedOnThreadWait: waiting,
    pendingBackgroundTasks: waiting
      ? [
          {
            taskId: "task-subagent",
            kind: "subagent" as const,
            description: "Review the diff",
            parentTaskId: "task-parent",
            providerInstanceId: ProviderInstanceId.make("codex"),
            childThreadId: ThreadId.make("thread:b-child"),
          },
          { taskId: "task-tests", kind: "command" as const, awaited: true as const },
        ]
      : [],
  });
  const shells = [
    shell("thread:a-snoozed", "project:a", true),
    shell("thread:a-awake", "project:a", false),
    shell("thread:b-snoozed", "project:b", true, true, true),
    {
      ...shell("thread:a-awaiting-command", "project:a", false),
      activityRunStatus: null,
      pendingBackgroundTasks: [
        { taskId: "sleep-600", kind: "command" as const, awaited: true as const },
      ],
    },
  ];
  const shellRequests: Array<ReadonlyArray<ThreadId>> = [];
  const service = layerOrchestratorService.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          listProjectThreads: (input) =>
            Effect.succeed(
              shells.filter(
                (thread) => input.projectId === undefined || thread.projectId === input.projectId,
              ),
            ),
          getShellSnapshot: (options) => {
            const threadIds = options?.threadIds ?? shells.map((thread) => thread.id);
            shellRequests.push(threadIds);
            return Effect.succeed({
              threads: shells.filter((thread) => threadIds.includes(thread.id)),
            } as never);
          },
        }),
        ServerSettings.layerTest(),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: (id) =>
            shells.some((thread) => thread.projectId === id)
              ? Effect.succeedSome({
                  id,
                  title: id,
                  workspaceRoot: `/projects/${id}`,
                  defaultModelSelection: null,
                  scripts: [],
                  createdAt: "2026-10-18T00:00:00.000Z",
                  updatedAt: "2026-10-18T00:00:00.000Z",
                  deletedAt: null,
                })
              : Effect.succeedNone,
        }),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      ),
    ),
  );

  it.effect("lists snoozed threads across every project with allProjects", () =>
    Effect.gen(function* () {
      const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
      const listed = yield* mcp.listThreads(client, {
        allProjects: true,
        projectId: ProjectId.make("project:a"),
        snoozed: true,
      });
      assert.equal(listed.projectId, null);
      assert.deepStrictEqual(
        listed.threads.map((thread) => [thread.threadId, thread.projectId]),
        [
          ["thread:a-snoozed", "project:a"],
          ["thread:b-snoozed", "project:b"],
        ],
      );
      assert.deepStrictEqual(
        listed.threads.map((thread) => thread.pinned),
        [false, true],
      );
      assert.deepStrictEqual(
        listed.threads.map((thread) => [thread.blockedOnThreadWait, thread.pendingBackgroundTasks]),
        [
          [false, []],
          [
            true,
            [
              {
                taskId: "task-subagent",
                kind: "subagent",
                description: "Review the diff",
                childThreadId: ThreadId.make("thread:b-child"),
              },
              { taskId: "task-tests", kind: "command", awaited: true },
            ],
          ],
        ],
      );
    }).pipe(Effect.provide(service)),
  );

  it.effect("refuses a projectId that names no project", () =>
    Effect.gen(function* () {
      const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
      const listed = yield* mcp
        .listThreads(client, { projectId: ProjectId.make("project:missing") })
        .pipe(Effect.result);
      if (Result.isSuccess(listed)) {
        assert.fail(`listed threads for a missing project: ${JSON.stringify(listed.success)}`);
      }
      assert.equal(listed.failure.code, "invalid_request");
      assert.include(listed.failure.message, "not found");
    }).pipe(Effect.provide(service)),
  );

  it.effect("counts a thread holding awaited background work as live in the status filter", () =>
    Effect.gen(function* () {
      const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
      const listed = yield* mcp.listThreads(client, {
        projectId: ProjectId.make("project:a"),
        statuses: ["preparing", "queued", "starting", "running", "waiting"],
      });
      assert.deepStrictEqual(
        listed.threads.map((thread) => thread.threadId),
        ["thread:a-awaiting-command"],
      );
    }).pipe(Effect.provide(service)),
  );

  it.effect("builds shells only for the threads on the page", () =>
    Effect.gen(function* () {
      const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
      shellRequests.length = 0;
      const listed = yield* mcp.listThreads(client, {
        projectId: ProjectId.make("project:a"),
        limit: 1,
      });
      assert.deepStrictEqual(
        [listed.threads.map((thread) => thread.threadId), listed.total, listed.nextCursor],
        [["thread:a-snoozed"], 3, 1],
      );
      assert.deepStrictEqual(shellRequests, [[ThreadId.make("thread:a-snoozed")]]);
    }).pipe(Effect.provide(service)),
  );

  it.effect("points a caller outside any thread at allProjects when it omits projectId", () =>
    Effect.gen(function* () {
      const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
      const error = yield* mcp.listThreads(client, {}).pipe(Effect.flip);
      assert.equal(error.code, "target_required");
      assert.include(error.message, "allProjects");
    }).pipe(Effect.provide(service)),
  );
});

describe("OrchestratorMcpService thread stop", () => {
  const driver = ProviderDriverKind.make("codex");
  const instanceId = ProviderInstanceId.make("codex");
  const modelSelection = { instanceId, model: "gpt-5.4" };
  const threadId = ThreadId.make("thread:mcp-stop");
  const client: McpInvocationScope = {
    environmentId: EnvironmentId.make("environment:mcp-stop"),
    requestNamespace: "client:mcp-stop",
    thread: undefined,
    client: { sessionId: "mcp-stop", label: "Claude Code", access: "full-access" },
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  };

  // A provider whose turns run until they are interrupted.
  type FinishFixtureTurn = (
    status: "completed" | "interrupted",
    result?: string,
  ) => Effect.Effect<void>;
  const liveAdapter = (
    cwd: string,
    starts?: Map<ThreadId, boolean>,
    finish?: Map<ThreadId, FinishFixtureTurn>,
    beforeInterrupt: Effect.Effect<unknown> = Effect.void,
    observed?: { starts: Array<{ threadId: ThreadId; text: string }>; steers: ThreadId[] },
  ): ProviderAdapter.ProviderAdapterV2["Service"] => ({
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (input) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const events = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
        const activeTurns = new Map<ProviderTurnId, FinishFixtureTurn>();
        return {
          instanceId,
          driver,
          providerSessionId: input.providerSessionId,
          providerSession: {
            id: input.providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready",
            cwd,
            model: modelSelection.model,
            capabilities: CodexProviderCapabilitiesV2,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.fromPubSub(events),
          ensureThread: ({ threadId: appThreadId }) =>
            Effect.succeed({
              id: ProviderThreadId.make(`provider-thread:${appThreadId}`),
              driver,
              providerInstanceId: instanceId,
              providerSessionId: input.providerSessionId,
              appThreadId,
              ownerNodeId: null,
              nativeThreadRef: { driver, nativeId: `native:${appThreadId}`, strength: "strong" },
              nativeConversationHeadRef: null,
              status: "idle",
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (turn) => {
            starts?.set(turn.threadId, turn.coreProjectMain === true);
            observed?.starts.push({ threadId: turn.threadId, text: turn.message.text });
            const providerTurn = {
              id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
              providerThreadId: turn.providerThread.id,
              nodeId: turn.rootNodeId,
              runAttemptId: turn.attemptId,
              nativeTurnRef: null,
              ordinal: turn.providerTurnOrdinal,
              status: "running" as const,
              startedAt: now,
              completedAt: null,
            };
            if (finish) {
              const settle: FinishFixtureTurn = (status, result) =>
                Effect.gen(function* () {
                  if (status === "completed" && turn.threadId !== threadId) {
                    yield* PubSub.publish(events, {
                      type: "message.updated",
                      driver,
                      message: {
                        id: MessageId.make("report:" + turn.attemptId),
                        threadId: turn.threadId,
                        runId: turn.runId,
                        nodeId: turn.rootNodeId,
                        role: "assistant",
                        text: result ?? "已完成骨架，文件在 [大纲](outline.md)。",
                        attachments: [],
                        streaming: false,
                        createdAt: now,
                        updatedAt: now,
                        createdBy: "agent",
                        creationSource: "provider",
                      },
                    });
                  }
                  yield* PubSub.publish(events, {
                    type: "provider_turn.updated",
                    driver,
                    providerTurn: { ...providerTurn, status, completedAt: yield* DateTime.now },
                  });
                  yield* PubSub.publish(events, {
                    type: "turn.terminal",
                    driver,
                    providerThreadId: turn.providerThread.id,
                    providerTurnId: providerTurn.id,
                    runOrdinal: turn.runOrdinal,
                    status,
                    failure: null,
                    threadDisposition: "reusable",
                  });
                });
              activeTurns.set(providerTurn.id, settle);
              finish.set(turn.threadId, settle);
            }
            return PubSub.publish(events, {
              type: "provider_turn.updated",
              driver,
              providerTurn,
            }).pipe(Effect.asVoid);
          },
          steerTurn: (turn) =>
            Effect.sync(() => {
              observed?.steers.push(turn.threadId);
            }),
          interruptTurn: ({ providerTurnId }) =>
            beforeInterrupt.pipe(
              Effect.andThen(() => activeTurns.get(providerTurnId)?.("interrupted") ?? Effect.void),
            ),
          respondToRuntimeRequest: () => Effect.die("unused"),
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        };
      }),
  });

  it.live.each([
    false,
    true,
    "stages",
    "parallel",
    "batch",
    "components",
    "busy-router",
    "silent-router",
    "quoted-active-owner-reopen",
    "discussion-timeline",
    "registered-surveys",
    "batch-card",
    "batch-origin",
    "batch-new",
    "plan-queue",
  ] as const)(
    "routes a Core MCP dispatch through confirmation into a real shared-workspace child (fast result: %s)",
    (scenario) =>
      Effect.gen(function* () {
        const fastResult = scenario === true;
        const checkQuotedRestart = scenario === "quoted-active-owner-reopen";
        const usesBusyRouter =
          checkQuotedRestart || scenario === "busy-router" || scenario === "silent-router";
        const correction =
          "A-only correction: revise the original evidence figure; leave paper B untouched.";
        const delivered = "A-only verified delivery: corrected evidence figure in evidence-A.md.";
        const paperResult = "B-only verified delivery: unchanged final paper in paper-B.md.";
        let persisted:
          | {
              worker: ThreadId;
              a: ThreadId;
              b: ThreadId;
              sourceAssignment: NodeId;
              revisedRun: RunId;
              revisedAssignment: NodeId;
              bRun: RunId;
            }
          | undefined;

        const cwd = yield* checkpointWorkspace("core-delegate");
        const starts = new Map<ThreadId, boolean>();
        const finish = new Map<ThreadId, FinishFixtureTurn>();
        const releaseInterrupt = yield* Deferred.make<void>();
        const observed = {
          starts: new Array<{ threadId: ThreadId; text: string }>(),
          steers: new Array<ThreadId>(),
        };
        const adapters = ProviderAdapterRegistry.layerSingle(
          liveAdapter(
            cwd,
            starts,
            finish,
            fastResult ? Deferred.await(releaseInterrupt) : Effect.void,
            observed,
          ),
        );
        const dbPath = checkQuotedRestart
          ? (yield* checkpointWorkspace("core-quoted-sqlite")) + "/routing.sqlite"
          : undefined;
        const database = dbPath
          ? SqlitePersistence.layerFromPath(dbPath).pipe(Layer.provide(NodeServices.layer))
          : SqlitePersistence.layerMemory;
        const projectId = ProjectId.make("project:core-e2e");
        const developerModel = scenario === "components" ? "gpt-6.2-sol" : "editor";
        const projectCoordinators = {
          [projectId]: {
            enabled: true,
            rootThreadId: threadId,
            ...(scenario === "components"
              ? { modelReasoning: { [instanceId]: { [developerModel]: "medium" } } }
              : {}),
            workerPolicy: scenario === "components" ? ("inherit" as const) : ("mixed" as const),
          },
        };
        const settings = ServerSettings.layerTest({
          responseStreamingMode: "turn",
          projectCoordinators,
          ...(scenario === "stages"
            ? { coreModelUsageNotes: { [instanceId]: { editor: "文稿编辑" } } }
            : {}),
          coreModelReasoning: {
            [instanceId]: { [modelSelection.model]: "xhigh", [developerModel]: "low" },
          },
        });
        const componentOptions =
          scenario === "components"
            ? {
                optionDescriptors: [
                  {
                    id: "effort",
                    type: "select" as const,
                    label: "Reasoning",
                    options: ["low", "medium", "high", "xhigh"].map((id) => ({ id, label: id })),
                  },
                ],
              }
            : null;
        const registry = Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([
            {
              driver,
              instanceId,
              enabled: true,
              installed: true,
              version: "fixture",
              status: "ready",
              auth: { status: "authenticated" },
              checkedAt: "2026-09-13T00:00:00.000Z",
              models: [
                {
                  slug: developerModel,
                  name: developerModel,
                  capabilities: componentOptions,
                  isCustom: false,
                },
                {
                  slug: modelSelection.model,
                  name: "Fixture",
                  capabilities: componentOptions,
                  isCustom: false,
                },
              ],
              slashCommands: [],
              skills: [],
            },
          ]),
        });
        const runtime = ProviderReplayHarness.layerWithRegistry(
          { name: "core-delegate" },
          adapters,
          {
            databaseLayer: database,
            runEffectWorker: scenario === "plan-queue",
            runContinuationWorker: true,
            settingsLayer: settings.pipe(Layer.orDie),
          },
        );
        const threads = ThreadManagementService.layer.pipe(
          Layer.provideMerge(runtime),
          Layer.provide(settings),
          Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(database))),
        );
        const deps = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          adapters,
          settings,
          registry,
          database,
          threads,
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );
        const services = layerOrchestratorService.pipe(
          Layer.provideMerge(Core.layer),
          Layer.provideMerge(deps),
        );
        yield* Effect.gen(function* () {
          const engine = yield* Orchestrator.OrchestratorV2,
            worker = yield* EffectWorker.OrchestrationEffectWorkerV2,
            gate = yield* Core.CoreProjects,
            mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
          yield* engine.dispatch({
            type: "thread.create",
            commandId: CommandId.make("core:create"),
            threadId,
            projectId,
            title: "Core",
            modelSelection:
              scenario === "components"
                ? { ...modelSelection, options: [{ id: "effort", value: "high" }] }
                : modelSelection,
            runtimeMode: "approval-required",
            interactionMode:
              scenario === "components" || scenario === "plan-queue" ? "plan" : "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });
          if (scenario === "components")
            yield* engine.dispatch({
              type: "thread.metadata.update",
              threadId,
              commandId: CommandId.make("components-goal"),
              managedGoal: {
                managed: true,
                objective: "Deliver visuals and interactions",
                status: "active",
              },
            });
          const started = (parent: boolean) =>
            engine.streamDomainEvents.pipe(
              Stream.filter(
                (e) =>
                  e.type === "provider-turn.updated" &&
                  e.payload.status === "running" &&
                  (e.threadId === threadId) === parent,
              ),
              Stream.take(1),
              Stream.runDrain,
              Effect.forkScoped,
            );
          const preference = "下次修复好后，直接打开桌面端的最新版软件";
          const main = yield* started(true);
          yield* engine.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("core:send"),
            threadId,
            messageId: MessageId.make("core:msg"),
            text:
              scenario === "components"
                ? "开始，模型主力用sol开发，强度极高，美术素材其他的你看着派活"
                : scenario === "registered-surveys"
                  ? "Optimize the topology colors and redesign the dashboard"
                  : scenario === "discussion-timeline"
                    ? preference
                    : scenario === "batch-new"
                      ? "待办：Project background"
                      : "Project background plus a private unrelated detail",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Fiber.join(main);
          if (scenario === "components") {
            const mainThread = (yield* engine.getThreadProjection(threadId)).thread;
            assert.equal(mainThread.interactionMode, "plan");
            assert.equal(mainThread.runtimeMode, "approval-required");
          }
          if (scenario === "plan-queue") {
            const approval = {
              type: "message.dispatch" as const,
              threadId,
              commandId: CommandId.make("core:approve-plan"),
              messageId: MessageId.make("core:execute-plan"),
              text: "开始开发，推理强度为max",
              attachments: [],
              dispatchMode: { type: "start_immediately" as const },
              deliveryIntent: "auto" as const,
              createdBy: "user" as const,
              creationSource: "mobile" as const,
            };
            yield* engine.dispatch(approval);
            yield* engine.dispatch(approval);
            const planning = yield* engine.getThreadProjection(threadId);
            assert.equal(planning.thread.interactionMode, "plan");
            assert.deepEqual(
              planning.runs.map((r) => r.status),
              ["running", "queued"],
            );
            assert.equal(planning.runs[1]?.projectPlanApproved, true);
            const next = yield* started(true);
            yield* finish.get(threadId)!("completed");
            yield* Fiber.join(next);
            const building = yield* engine.getThreadProjection(threadId);
            assert.equal(building.thread.interactionMode, "plan");
            assert.equal(building.thread.runtimeMode, "approval-required");
            assert.deepEqual(
              building.runs.map((r) => r.status),
              ["completed", "running"],
            );
            const sendControl = (id: string, text: string) =>
              engine.dispatch({
                ...approval,
                commandId: CommandId.make("goal-command:" + id),
                messageId: MessageId.make("goal-message:" + id),
                text,
              });
            const persistedGoal = () =>
              engine
                .getShellSnapshot({ location: "active", threadIds: [threadId] })
                .pipe(Effect.map((snapshot) => snapshot.threads[0]?.goal));
            yield* sendControl("new", "/goal Ship the verified files");
            assert.deepEqual(yield* persistedGoal(), {
              managed: true,
              objective: "Ship the verified files",
              status: "active",
            });
            const beforePause = yield* engine.getThreadProjection(threadId);
            yield* sendControl("pause", "/goal pause");
            yield* sendControl("pause", "/goal pause");
            assert.equal((yield* persistedGoal())?.status, "paused");
            assert.lengthOf(
              (yield* engine.getThreadProjection(threadId)).runs,
              beforePause.runs.length,
            );
            yield* sendControl("resume", "/goal resume");
            assert.equal((yield* persistedGoal())?.status, "active");
            yield* sendControl("edit", "/goal Verify the second milestone");
            yield* sendControl("done", "/goal complete");
            assert.deepEqual(yield* persistedGoal(), {
              managed: true,
              objective: "Verify the second milestone",
              status: "complete",
            });
            yield* sendControl("clear", "/goal clear");
            assert.isNull(yield* persistedGoal());
            assert.equal(
              (yield* engine.getThreadProjection(threadId)).thread.interactionMode,
              "plan",
            );
            return;
          }
          const scope: McpInvocationScope = {
            ...client,
            client: undefined,
            thread: { threadId, providerInstanceId: instanceId, providerSessionId: "session:core" },
          };
          const args = {
            task: "Read README and find the entry point",
            title: "Find entry point",
            target: { providerInstanceId: instanceId, model: modelSelection.model },
            clientRequestId: "core-task",
            mode: fastResult ? ("wait" as const) : ("async" as const),
          };
          if (scenario === "discussion-timeline") {
            const caller = { ...scope, coreProjectMain: true };
            const sql = yield* SqlClient.SqlClient;
            const old = "task:project-task:v2:empty";
            yield* sql`INSERT INTO core_project_tasks(card_id,project_id,root_thread_id,seq_num,title,created_at,updated_at,status)
              VALUES(${old},${projectId},${threadId},1,'Topology','1','1','completed')`;
            const board = (timeline: boolean) =>
              gate.taskBoard({
                projectId,
                rootThreadId: threadId,
                closedOffset: 0,
                timeline,
                activityTaskId: old,
              });
            const drafts = [];
            for (const [action, excerpt] of [
              ["create", "下次修复好后"],
              ["split", "直接打开桌面端的最新版软件"],
            ] as const) {
              const [draft] = yield* mcp.projectTask(caller, { action, excerpt, title: excerpt });
              drafts.push(draft!.cardId);
              assert.equal(draft!.status, "draft");
              const forged = yield* Effect.flip(
                mcp.projectTask(caller, { action, excerpt, title: excerpt, registerTodo: true }),
              );
              assert.equal(forged.code, "invalid_request");
            }
            assert.notEqual(drafts[0], drafts[1]);
            for (const action of ["continue", "reopen"] as const) {
              const denied = yield* Effect.flip(
                mcp.projectTask(caller, {
                  action,
                  cardId: old,
                  excerpt: preference,
                  reason: preference,
                }),
              );
              assert.equal(denied.code, "invalid_request");
            }
            assert.deepEqual(
              yield* mcp.projectTask(caller, { action: "lookup_archive", query: "直接打开" }),
              [],
            );
            assert.lengthOf((yield* board(false)).open, 0);
            assert.lengthOf(yield* sql`SELECT 1 FROM core_task_drafts`, 2);
            const ended = yield* engine.streamDomainEvents.pipe(
              Stream.filter(
                (e) =>
                  e.type === "run.updated" &&
                  e.threadId === threadId &&
                  (e.payload.status === "waiting" || e.payload.status === "completed"),
              ),
              Stream.take(1),
              Stream.runDrain,
              Effect.forkScoped({ startImmediately: true }),
            );
            yield* finish.get(threadId)!("completed");
            yield* Fiber.join(ended);
            yield* worker.drain();
            assert.lengthOf(yield* sql`SELECT 1 FROM core_task_drafts`, 0);
            assert.lengthOf((yield* engine.getThreadProjection(threadId)).subagents, 0);
            const after = yield* board(true);
            assert.lengthOf(after.tasks!, 1);
            assert.equal(after.selectedCard?.revisionNum, 1);
            assert.equal(after.selectedCard?.status, "completed");
            assert.equal(after.selectedCard?.updatedAt, "1");
            assert.deepEqual(after.nodes, []);
            return;
          }
          if (
            scenario === "batch" ||
            scenario === "batch-card" ||
            scenario === "batch-origin" ||
            scenario === "batch-new"
          ) {
            const caller = { ...scope, coreProjectMain: true };
            const card =
              scenario === "batch"
                ? undefined
                : (yield* mcp.projectTask(caller, {
                    action: "create",
                    title: "Background",
                    excerpt: "Project background",
                    registerTodo: scenario === "batch-new",
                  }))[0]!;
            const request = {
              ...args,
              contract: {
                version: 1 as const,
                deliverables: ["implementation patch"],
                acceptance: ["focused test passes"],
                artifacts: ["src/main.ts"],
                retry: { maxAttempts: 2, on: ["transient"] as const },
              },
              ...(card ? { sourceCardId: card.cardId } : {}),
              ...(scenario === "batch-card"
                ? { projectTaskThreadId: ThreadId.make(card!.cardId) }
                : {}),
              ...(scenario === "batch" || scenario === "batch-new"
                ? { newProjectTaskTitle: "Release evidence" }
                : {}),
              parallel: [
                {
                  title: "Review docs",
                  task: "Review the documentation independently.",
                  target: { model: developerModel },
                  independentWork: {
                    deliverable: "Checklist",
                    reason: "independent_review" as const,
                  },
                  contract: {
                    version: 1 as const,
                    deliverables: ["review checklist"],
                    acceptance: ["review evidence recorded"],
                    artifacts: ["docs/review.md"],
                  },
                },
              ],
            };
            for (const badRequest of [
              { ...request, mode: "wait" as const },
              { ...request, parallel: [{ ...request.parallel[0]!, title: request.title }] },
              {
                ...request,
                parallel: [
                  {
                    ...request.parallel[0]!,
                    target: { ...args.target, projectId: ProjectId.make("another") },
                  },
                ],
              },
              {
                ...request,
                parallel: [
                  { ...request.parallel[0]!, target: { ...args.target, model: "not-enabled" } },
                ],
              },
            ]) {
              const denied = yield* Effect.flip(mcp.delegateTask(caller, badRequest));
              assert.equal(denied.code, "invalid_request");
            }
            const pending = yield* mcp.delegateTask(caller, request).pipe(Effect.forkScoped);
            const batch = Option.getOrThrow(
              yield* gate.watch(threadId).pipe(
                Stream.filter((rows) => rows.length > 0),
                Stream.runHead,
              ),
            );
            assert.deepEqual(
              batch.map((item) => item.title),
              [args.title, "Review docs"],
            );
            assert.deepEqual(
              batch.map((item) => item.batchId),
              [batch[0]!.id, batch[0]!.id],
            );
            assert.lengthOf((yield* engine.getThreadProjection(threadId)).subagents, 0);
            const timeline = { projectId, rootThreadId: threadId, closedOffset: 0, timeline: true };
            assert.lengthOf(
              (yield* gate.taskBoard(timeline)).tasks!,
              scenario === "batch-new" ? 1 : 0,
            );
            yield* gate.decide({
              threadId,
              id: batch[0]!.id,
              action: "accept",
              batch: batch.map(({ id }) => ({ id })),
            });
            yield* worker.drain();
            const ack = yield* Fiber.join(pending);
            yield* worker.drain();
            const team = yield* engine.getThreadProjection(threadId);
            assert.lengthOf(team.subagents, 2);
            assert.equal(team.runs[0]?.status, "completed");
            assert.isDefined(ack.projectTaskThreadId);
            const target = `task:${ack.projectTaskThreadId}`;
            const board = yield* gate.taskBoard({ ...timeline, activityTaskId: target });
            assert.lengthOf(board.tasks!, scenario === "batch-new" ? 2 : 1);
            if (card) assert.equal(target === card.cardId, scenario !== "batch-new");
            assert.equal(board.selectedCard?.number, scenario === "batch-new" ? 2 : 1);
            const nodes = board.nodes!.filter((n) => n.kind === "dispatch");
            assert.lengthOf(nodes, 2);
            for (const node of nodes)
              assert.equal(node.sourceCardId, scenario === "batch-new" ? card!.cardId : null);
            for (const item of team.subagents) {
              const child = yield* engine.getThreadProjection(item.childThreadId!);
              assert.equal(child.runs[0]?.status, "running");
            }
            assert.isTrue(
              team.subagents.every((item) => item.projectTaskThreadId === ack.projectTaskThreadId),
            );
            assert.sameMembers(
              team.subagents.map((item) => item.id),
              [ack.taskId, ack.parallel![0]!.taskId!],
            );
            assert.sameMembers(
              team.subagents.map((item) => item.modelSelection?.model),
              [modelSelection.model, developerModel],
            );
            assert.deepEqual(
              team.subagents.map((item) => item.contract?.deliverables),
              [["implementation patch"], ["review checklist"]],
            );
            return;
          }
          if (
            scenario === "parallel" ||
            scenario === "components" ||
            usesBusyRouter ||
            scenario === "registered-surveys"
          ) {
            const caller = { ...scope, coreProjectMain: true };
            const registered =
              scenario === "registered-surveys"
                ? ([
                    (yield* mcp.projectTask(caller, {
                      action: "create",
                      title: "Topology colors",
                      excerpt: "Optimize the topology colors",
                    }))[0]!,
                    (yield* mcp.projectTask(caller, {
                      action: "split",
                      title: "Dashboard redesign",
                      excerpt: "redesign the dashboard",
                    }))[0]!,
                  ] as const)
                : undefined;
            if (registered) {
              assert.lengthOf(
                (yield* gate.taskBoard({
                  projectId,
                  rootThreadId: threadId,
                  closedOffset: 0,
                  timeline: true,
                })).tasks!,
                0,
              );
            }
            const firstOutput = scenario === "components" ? "visual-assets.svg" : "gather-evidence";
            const secondOutput = scenario === "components" ? "interactions.js" : "draft-outline";
            const assign = (id: string, more: boolean, projectTaskThreadId?: ThreadId) =>
              mcp
                .delegateTask(registered ? caller : scope, {
                  ...args,
                  task: registered ? "Survey " + registered[more ? 0 : 1].title : id,
                  title: id,
                  stageTitle: registered
                    ? "Survey"
                    : more
                      ? "Gather evidence"
                      : "Draft deliverables",
                  target: {
                    ...args.target,
                    model: more ? modelSelection.model : developerModel,
                    ...(scenario === "components"
                      ? { options: more ? [] : [{ id: "effort", value: "xhigh" }] }
                      : {}),
                  },
                  ...(scenario === "components"
                    ? more
                      ? { interactionMode: "plan" as const }
                      : { goal: "Ship interactions.js" }
                    : {}),
                  clientRequestId: id,
                  ...(projectTaskThreadId ? { projectTaskThreadId } : {}),
                  ...(registered
                    ? more
                      ? { sourceCardId: registered[0].cardId }
                      : { projectTaskThreadId: registered[1].projectTaskThreadId! }
                    : !projectTaskThreadId && {
                        newProjectTaskTitle: more ? "Release evidence" : "Release outline",
                      }),
                  continueDispatch: more,
                  independentWork: {
                    deliverable: id,
                    reason:
                      more || scenario === "components"
                        ? "separate_deliverable"
                        : "independent_review",
                  },
                })
                .pipe(Effect.forkScoped);
            const accept = () =>
              gate.watch(threadId).pipe(
                Stream.filter((rows) => rows.length > 0),
                Stream.runHead,
                Effect.flatMap((rows) =>
                  gate.decide({ threadId, id: Option.getOrThrow(rows)[0]!.id, action: "accept" }),
                ),
              );
            const first = yield* assign(firstOutput, true);
            yield* accept();
            const firstAck = yield* Fiber.join(first);
            assert.isDefined(firstAck.projectTaskThreadId);
            yield* worker.drain();
            assert.equal((yield* engine.getThreadProjection(threadId)).runs[0]?.status, "running");
            assert.equal(
              (yield* engine.getThreadProjection(firstAck.childThreadId!)).runs[0]?.status,
              "running",
            );
            if (scenario === "components") {
              const childId = firstAck.childThreadId!;
              const before = (yield* engine.getThreadProjection(childId)).thread;
              for (const legacy of [
                "plan",
                "execute",
                "goal",
                "pause_goal",
                "resume_goal",
                "clear_goal",
              ] as const) {
                const state = yield* decodeChildState(legacy);
                const refusal = yield* Effect.flip(
                  mcp.setProjectChildState(
                    { ...scope, coreProjectMain: true },
                    {
                      threadId: childId,
                      state,
                      ...(state === "goal" ? { objective: "legacy test goal" } : {}),
                    },
                  ),
                );
                assert.equal(refusal.code, "invalid_request");
                assert.include(refusal.message, "项目主对话");
              }
              const after = (yield* engine.getThreadProjection(childId)).thread;
              assert.equal(after.interactionMode, before.interactionMode);
              assert.deepEqual(after.managedGoal, before.managedGoal);
            }
            const retry = yield* assign(firstOutput, true);
            assert.equal((yield* Fiber.join(retry)).taskId, firstAck.taskId);
            const second = yield* assign(
              secondOutput,
              false,
              scenario === "components" ? firstAck.childThreadId! : undefined,
            );
            yield* accept();
            yield* worker.drain();
            const lastAck = yield* Fiber.join(second);
            yield* worker.drain();
            const team = yield* engine.getThreadProjection(threadId);
            assert.equal(team.runs[0]?.status, "completed");
            assert.equal(team.subagents.length, 2);
            assert.sameMembers(
              team.subagents.map((task) => task.modelSelection?.model),
              [modelSelection.model, developerModel],
            );
            assert.notEqual(firstAck.childThreadId, lastAck.childThreadId);
            assert.isDefined(firstAck.projectTaskThreadId);
            assert.notEqual(firstAck.projectTaskThreadId, firstAck.childThreadId);
            const firstCard = `task:${firstAck.projectTaskThreadId}`;
            const boardInput = {
              projectId,
              rootThreadId: threadId,
              closedOffset: 0,
              activityTaskId: firstCard,
            };
            const board = yield* gate.taskBoard(boardInput);
            if (registered) {
              const timeline = yield* gate.taskBoard({ ...boardInput, timeline: true });
              assert.sameMembers(
                timeline.tasks!.map((t) => t.cardId),
                registered.map((c) => c.cardId),
              );
              assert.equal(firstCard, registered[0].cardId);
              assert.equal(`task:${lastAck.projectTaskThreadId}`, registered[1].cardId);
            }
            assert.lengthOf(board.open, scenario === "components" ? 1 : 2);
            assert.equal(
              board.open.find((task) => task.id === firstCard)?.title,
              registered?.[0].title ?? "Release evidence",
            );
            assert.equal(
              team.subagents.find((task) => task.id === lastAck.taskId)?.projectTaskTitle,
              registered?.[1].title ??
                (scenario === "components" ? "Release evidence" : "Release outline"),
            );
            const ownAssignments =
              scenario === "components" ? [firstAck.taskId, lastAck.taskId] : [firstAck.taskId];
            assert.sameMembers(
              board.activity!.entries.filter((e) => e.kind === "dispatch").map((e) => e.memberId),
              ownAssignments,
            );
            assert.isNull(board.activity!.manager);
            assert.equal(
              board.activity?.members.find((member) => member.id === firstAck.taskId)?.stageTitle,
              registered ? "Survey" : "Gather evidence",
            );
            assert.sameMembers(
              board.activity!.workers!.map((m) => m.id),
              ownAssignments,
            );
            const childScope = {
              ...scope,
              coreTaskRole: "worker" as const,
              thread: { ...scope.thread!, threadId: firstAck.childThreadId! },
            };
            assert.equal(
              (yield* Effect.flip(mcp.delegateTask(childScope, args))).code,
              "capability_denied",
            );
            for (const task of team.subagents) {
              const child = yield* engine.getThreadProjection(task.childThreadId!);
              if (scenario === "components") {
                assert.equal(child.thread.interactionMode, "default");
                assert.isNull(child.thread.managedGoal ?? null);
                assert.deepEqual(child.thread.modelSelection.options, [
                  {
                    id: "effort",
                    value: task.childThreadId === firstAck.childThreadId ? "xhigh" : "medium",
                  },
                ]);
              }
              assert.equal(child.runs[0]?.status, "running");
              assert.equal(child.runs[0]?.delegatedTaskId, task.id);
              assert.equal(child.thread.lineage.parentThreadId, threadId);
              assert.equal(child.thread.lineage.coreTaskRole, "worker");
              assert.equal(child.thread.lineage.projectTaskThreadId, task.projectTaskThreadId);
            }
            const finishing = (id: ThreadId) =>
              engine.streamDomainEvents.pipe(
                Stream.filter(
                  (event) =>
                    event.type === "run.updated" &&
                    event.threadId === id &&
                    (event.payload.status === "waiting" || event.payload.status === "completed"),
                ),
                Stream.take(1),
                Stream.runDrain,
                Effect.forkScoped,
              );
            if (usesBusyRouter) {
              const discussing = yield* started(true);
              yield* engine.dispatch({
                type: "message.dispatch",
                commandId: CommandId.make("core:other-discussion"),
                threadId,
                messageId: MessageId.make("core:other-input"),
                text: "Discuss the next milestone",
                attachments: [],
                dispatchMode: { type: "start_immediately" },
                createdBy: "user",
                creationSource: "web",
              });
              yield* worker.drain();
              yield* Fiber.join(discussing);
              for (const ack of [lastAck, firstAck]) {
                const delivered = yield* engine.streamDomainEvents.pipe(
                  Stream.filter(
                    (event) =>
                      event.type === "message.updated" &&
                      event.threadId === threadId &&
                      event.payload.delegatedCompletion?.taskIds.includes(ack.taskId) === true,
                  ),
                  Stream.take(1),
                  Stream.runDrain,
                  Effect.forkScoped,
                );
                const checkpoint = yield* finishing(ack.childThreadId!);
                yield* finish.get(ack.childThreadId!)!("completed");
                yield* Fiber.join(checkpoint);
                yield* worker.drain();
                yield* Fiber.join(delivered);
              }
              const busy = yield* engine.getThreadProjection(threadId);
              const deliveries = busy.messages.filter((message) => message.delegatedCompletion);
              assert.notInclude(observed.steers, threadId);
              assert.lengthOf(deliveries, 1);
              assert.deepEqual(
                deliveries[0]!.delegatedCompletion!.taskIds.toSorted(),
                [firstAck.taskId, lastAck.taskId].toSorted(),
              );
              assert.deepEqual(
                busy.runs.map((run) => run.status),
                ["completed", "running", "queued"],
              );
              const review = yield* started(true);
              const discussionEnded = yield* finishing(threadId);
              yield* finish.get(threadId)!("completed");
              yield* Fiber.join(discussionEnded);
              yield* worker.drain();
              yield* Fiber.join(review);
              const after = yield* engine.getThreadProjection(threadId);
              const routerStarts = observed.starts.filter((turn) => turn.threadId === threadId);
              assert.lengthOf(routerStarts, 3);
              assert.include(routerStarts[2]!.text, firstAck.taskId);
              assert.include(routerStarts[2]!.text, lastAck.taskId);
              assert.equal(after.runs.length, 3);
              assert.equal(after.runs[2]!.userMessageId, deliveries[0]!.id);
              const reviewOwners = yield* gate.taskRouting(threadId, after.runs[2]!.id);
              assert.sameMembers(
                reviewOwners!.owners.map((owner) => owner.threadId),
                [firstAck.childThreadId!, lastAck.childThreadId!],
              );

              const branchId = ThreadId.make("core:worker-discussion-branch");
              yield* engine.dispatch({
                type: "thread.fork",
                commandId: CommandId.make("core:worker-discussion-fork"),
                sourceThreadId: firstAck.childThreadId!,
                targetThreadId: branchId,
                sourcePoint: { type: "latest_stable" },
                createdBy: "user",
                creationSource: "web",
              });
              assert.equal(
                (yield* engine.getThreadProjection(branchId)).thread.interactionMode,
                "default",
              );
              const restricted = yield* Effect.flip(
                engine.dispatch({
                  type: "thread.interaction-mode.set",
                  commandId: CommandId.make("core:branch-plan"),
                  threadId: branchId,
                  interactionMode: "plan",
                }),
              );
              assert.include(String(restricted.cause), "主对话");
              const continuing = yield* started(false);
              const quotedHistory = yield* engine.getThreadProjection(firstAck.childThreadId!);
              const quotedItem = quotedHistory.turnItems.findLast(
                (item) => item.type === "assistant_message" || item.type === "user_message",
              );
              assert.isDefined(quotedItem);
              if (quotedItem?.type !== "assistant_message" && quotedItem?.type !== "user_message")
                throw new Error("Missing fixture response");
              if (scenario === "silent-router") {
                const direct = (id: string, text: string, hint?: ThreadId) =>
                  Effect.gen(function* () {
                    const messageId = MessageId.make(id);
                    yield* engine.dispatch({
                      type: "message.dispatch",
                      commandId: CommandId.make(id),
                      threadId: firstAck.childThreadId!,
                      messageId,
                      ...(hint ? { projectTaskThreadId: hint } : {}),
                      text,
                      attachments: [],
                      dispatchMode: { type: "start_immediately" },
                      createdBy: "user",
                      creationSource: "web",
                    });
                    const history = yield* engine.getThreadProjection(firstAck.childThreadId!);
                    const run = history.runs.find((run) => run.userMessageId === messageId);
                    assert.isDefined(run);
                    return run!;
                  });
                const plain = yield* direct("core:plain", "Recheck the notes");
                assert.equal(plain.projectTaskThreadId, firstAck.projectTaskThreadId);
                assert.isUndefined(plain.projectDispatch);
                assert.isUndefined(plain.freshContext);
                const listed = yield* mcp.listThreads(caller, { includeSubagents: true });
                const profile = listed.threads.find(
                  (item) => item.threadId === firstAck.childThreadId,
                )?.workerProfile;
                assert.equal(profile?.lastCard, "Release evidence");
                assert.equal(profile?.cardCount, 1);
                yield* worker.drain();
                yield* Fiber.join(continuing);
                const reuse = yield* mcp.sendToThread(
                  { ...scope, coreProjectMain: true },
                  {
                    threadId: firstAck.childThreadId!,
                    message: "Research for paper",
                    newProjectTaskTitle: "Write paper",
                    stageTitle: "Research sources",
                    continueDispatch: true,
                    clientRequestId: "silent-reuse",
                  },
                );
                const named = yield* direct(
                  "core:named",
                  "Check Research sources",
                  firstAck.projectTaskThreadId,
                );
                assert.isDefined(reuse.projectTaskThreadId);
                assert.equal(named.projectTaskThreadId, reuse.projectTaskThreadId);
                // Stale links must never attach a message to another worker's card.
                const stale = yield* direct(
                  "core:stale",
                  "Recheck the outline",
                  lastAck.childThreadId!,
                );
                assert.isUndefined(stale.projectTaskThreadId);
                const board = yield* gate.taskBoard({ ...boardInput, timeline: true });
                assert.isTrue(board.pendingClaims?.some((n) => n.messageId === "core:stale"));
                const comments = board.nodes!.filter(
                  (node) => node.kind === "child_followup_comment",
                );
                assert.deepEqual(
                  comments.map((node) => node.previewText),
                  ["Recheck the notes"],
                );
                assert.equal(comments[0]?.messageId, "core:plain");
                const secondBoard = yield* gate.taskBoard({
                  ...boardInput,
                  timeline: true,
                  activityTaskId: `task:${reuse.projectTaskThreadId}`,
                });
                assert.deepEqual(
                  secondBoard
                    .nodes!.filter((node) => node.kind === "child_followup_comment")
                    .map((node) => node.previewText),
                  ["Check Research sources"],
                );
                return;
              }
              yield* engine.dispatch({
                type: "message.dispatch",
                commandId: CommandId.make("core:worker-follow-up"),
                threadId: firstAck.childThreadId!,
                messageId: MessageId.make("core:worker-follow-up-input"),
                text: "Recheck outline.md",
                context: {
                  version: 1,
                  records: [
                    {
                      version: 1,
                      kind: "response",
                      contextId: ComposerContextId.make("response-fixture"),
                      label: "Quoted delivery",
                      itemId: quotedItem.id,
                      citation: {
                        version: 1,
                        environmentId: EnvironmentId.make("test"),
                        threadId: firstAck.childThreadId!,
                        messageId: quotedItem.messageId,
                        text: quotedItem.text,
                        start: 0,
                        end: quotedItem.text.length,
                        prefix: "",
                        suffix: "",
                      },
                    },
                  ],
                },
                attachments: [],
                dispatchMode: { type: "start_immediately" },
                createdBy: "user",
                creationSource: "web",
              });
              yield* worker.drain();
              yield* Fiber.join(continuing);
              const followUp = observed.starts.findLast(
                (turn) => turn.threadId === firstAck.childThreadId,
              );
              assert.include(followUp!.text, "Release evidence");
              assert.notInclude(followUp!.text, "Release outline");
              const resumed = yield* gate.taskBoard(boardInput);
              const cards = [...resumed.open, ...resumed.closed];
              assert.lengthOf(cards, 2);
              const original = cards.find((card) => card.id === firstCard)!;
              assert.equal(original.state, "active");
              assert.equal(original.revision, firstAck.taskId);
              assert.sameMembers(
                original.workers!.map((member) => member.threadId),
                [firstAck.childThreadId],
              );
              const sibling = yield* gate.taskBoard({
                ...boardInput,
                activityTaskId: `task:${lastAck.projectTaskThreadId}`,
              });
              assert.isFalse(
                sibling.activity!.entries.some((e) => e.text.includes("Recheck outline.md")),
              );
              const commentBoard = yield* gate.taskBoard({
                ...boardInput,
                activityTaskId: firstCard,
              });
              assert.equal(commentBoard.activity?.comments?.[0]?.quotedMemberId, firstAck.taskId);
              const reused = yield* mcp.sendToThread(
                { ...scope, coreProjectMain: true },
                {
                  threadId: firstAck.childThreadId!,
                  message: "Research for paper",
                  newProjectTaskTitle: "Write paper",
                  stageTitle: "Research sources",
                  continueDispatch: true,
                  clientRequestId: "cross-task-paper",
                },
              );
              const reusedRun = (yield* engine.getThreadProjection(
                firstAck.childThreadId!,
              )).runs.find((run) => run.id === reused.runId)!;
              assert.notEqual(reusedRun.projectTaskThreadId, firstAck.projectTaskThreadId);
              assert.isTrue(reusedRun.freshContext);
              assert.equal(reusedRun.projectDispatch?.previousTaskId, firstAck.projectTaskThreadId);
              assert.equal(reusedRun.projectDispatch?.previousTitle, "Release evidence");
              assert.equal(reusedRun.projectDispatch?.title, "Write paper");
              const replay = yield* mcp.sendToThread(caller, {
                threadId: firstAck.childThreadId!,
                message: "Research for paper",
                newProjectTaskTitle: "Write paper",
                stageTitle: "Research sources",
                continueDispatch: true,
                clientRequestId: "cross-task-paper",
              });
              assert.equal(replay.runId, reused.runId);
              assert.equal(replay.taskId, reused.taskId);
              assert.equal(replay.historyMode, "fresh");
              assert.isTrue(replay.cardSwitch);
              const conflict = yield* Effect.flip(
                mcp.sendToThread(caller, {
                  threadId: firstAck.childThreadId!,
                  message: "Start fresh",
                  projectTaskThreadId: firstAck.projectTaskThreadId!,
                  freshContext: true,
                  mode: "steer",
                  clientRequestId: "cannot-steer-fresh",
                }),
              );
              assert.equal(conflict.code, "invalid_request");
              assert.include(conflict.message, "queue");
              const implicitConflict = yield* Effect.flip(
                mcp.sendToThread(caller, {
                  threadId: firstAck.childThreadId!,
                  message: "Resume original work",
                  projectTaskThreadId: firstAck.projectTaskThreadId!,
                  mode: "steer",
                  clientRequestId: "cannot-steer-another-card",
                }),
              );
              assert.include(implicitConflict.message, "新会话");
              assert.isTrue(reused.cardSwitch);
              assert.equal(reused.historyMode, "fresh");
              const paper = yield* gate.taskBoard({
                ...boardInput,
                activityTaskId: `task:${reusedRun.projectTaskThreadId}`,
              });
              assert.equal(paper.activity?.title, "Write paper");
              assert.equal(
                paper.activity?.members.find((member) => member.id === reused.taskId)?.stageTitle,
                "Research sources",
              );
              const activeComment = (yield* engine.getThreadProjection(
                firstAck.childThreadId!,
              )).runs.find((run) => run.status === "running")!;
              assert.equal(reusedRun.status, "queued");
              const disposable = yield* mcp.sendToThread(
                { ...scope, coreProjectMain: true },
                {
                  threadId: firstAck.childThreadId!,
                  message: "A separate queued edit",
                  newProjectTaskTitle: "Index the notes",
                  continueDispatch: true,
                  clientRequestId: "queued-index",
                },
              );
              yield* mcp.cancelTask(
                { ...scope, coreProjectMain: true },
                {
                  taskId: disposable.taskId!,
                  clientRequestId: "cancel-queued-index",
                },
              );
              yield* worker.drain();
              const afterCancel = yield* engine.getThreadProjection(firstAck.childThreadId!);
              assert.equal(
                afterCancel.runs.find((r) => r.id === activeComment.id)?.status,
                "running",
              );
              assert.equal(afterCancel.runs.find((r) => r.id === reused.runId)?.status, "queued");
              assert.equal(
                afterCancel.runs.find((r) => r.id === disposable.runId)?.status,
                "cancelled",
              );
              assert.isFalse(
                afterCancel.turnItems.some(
                  (item) =>
                    item.runId === activeComment.id && item.type === "run_interrupt_request",
                ),
              );
              assert.isNull(
                paper.activity?.workers?.find((w) => w.threadId === firstAck.childThreadId)
                  ?.activeRunId,
              );
              assert.deepEqual(paper.activity?.comments, []);
              assert.isFalse(
                paper.activity!.entries.some((entry) => entry.text.includes("Recheck outline.md")),
              );
              const paperStarted = yield* started(false);
              const commentFinished = yield* finishing(firstAck.childThreadId!);
              yield* finish.get(firstAck.childThreadId!)!("completed");
              yield* Fiber.join(commentFinished);
              yield* worker.drain();
              yield* Fiber.join(paperStarted);
              const paperHistory = yield* engine.getThreadProjection(firstAck.childThreadId!);
              const paperTurn = paperHistory.turnItems.find(
                (item) => item.type === "user_message" && item.messageId === reused.messageId,
              );
              assert.equal(
                paperTurn?.type === "user_message" && paperTurn.projectDispatch?.historyMode,
                "fresh",
              );
              assert.notEqual(
                paperHistory.runs.find((run) => run.id === reused.runId)?.providerThreadId,
                activeComment.providerThreadId,
              );
              if (checkQuotedRestart) {
                const owner = firstAck.childThreadId!;
                const a = firstAck.projectTaskThreadId!,
                  b = reusedRun.projectTaskThreadId!;
                assert.notEqual(a, b);
                assert.equal(
                  paperHistory.runs.find((r) => r.id === reused.runId)?.status,
                  "running",
                );
                assert.equal(
                  paperHistory.runs.find((r) => r.id === reused.runId)?.projectTaskThreadId,
                  b,
                );
                const source = paperHistory.runs.find((r) => r.id === quotedItem.runId);
                assert.equal(source?.projectTaskThreadId, a);
                const correctionId = MessageId.make("core:quoted-A-while-B-active");
                yield* engine.dispatch({
                  type: "message.dispatch",
                  commandId: CommandId.make("core:quoted-A-while-B-active"),
                  threadId: owner,
                  messageId: correctionId,
                  text: correction,
                  attachments: [],
                  dispatchMode: { type: "queue_after_active" },
                  createdBy: "user",
                  creationSource: "web",
                  context: {
                    version: 1,
                    records: [
                      {
                        version: 1,
                        kind: "response",
                        contextId: ComposerContextId.make("quote-A-during-B"),
                        label: "Original A",
                        itemId: quotedItem.id,
                        citation: {
                          version: 1,
                          environmentId: EnvironmentId.make("test"),
                          threadId: owner,
                          messageId: quotedItem.messageId,
                          text: quotedItem.text,
                          start: 0,
                          end: quotedItem.text.length,
                          prefix: "",
                          suffix: "",
                        },
                      },
                    ],
                  },
                });
                const pending = yield* engine.getThreadProjection(owner);
                const queued = pending.runs.find((r) => r.userMessageId === correctionId);
                if (!queued?.delegatedTaskId)
                  throw new Error("Quoted correction missing its bound run/assignment");
                assert.equal(queued.status, "queued");
                assert.equal(queued.projectTaskThreadId, a);
                assert.equal(pending.runs.find((r) => r.id === reused.runId)?.status, "running");
                const waitCorrected = yield* engine.streamDomainEvents.pipe(
                  Stream.filter(
                    (e) =>
                      e.type === "provider-turn.updated" &&
                      e.threadId === owner &&
                      e.payload.status === "running",
                  ),
                  Stream.take(1),
                  Stream.runDrain,
                  Effect.forkScoped,
                );
                const bFinished = yield* finishing(owner);
                yield* finish.get(owner)!("completed", paperResult);
                yield* Fiber.join(bFinished);
                yield* worker.drain();
                yield* Fiber.join(waitCorrected);
                assert.equal(
                  (yield* engine.getThreadProjection(owner)).runs.find((r) => r.id === queued.id)
                    ?.status,
                  "running",
                );
                const aFinished = yield* finishing(owner);
                const aDelivered = yield* engine.streamDomainEvents.pipe(
                  Stream.filter(
                    (e) =>
                      e.type === "subagent.updated" &&
                      e.threadId === threadId &&
                      e.payload.id === queued.delegatedTaskId &&
                      e.payload.status === "completed" &&
                      e.payload.result === delivered,
                  ),
                  Stream.take(1),
                  Stream.runDrain,
                  Effect.forkScoped,
                );
                yield* finish.get(owner)!("completed", delivered);
                yield* Fiber.join(aFinished);
                yield* worker.drain();
                yield* Fiber.join(aDelivered);
                const paperStatus = yield* mcp.taskStatus(scope, reused.taskId!);
                assert.equal(paperStatus.latestTerminalRunId, reused.runId);
                assert.equal(paperStatus.summary, paperResult);

                persisted = {
                  worker: owner,
                  a,
                  b,
                  sourceAssignment: firstAck.taskId,
                  revisedRun: queued.id,
                  revisedAssignment: queued.delegatedTaskId,
                  bRun: reused.runId,
                };
                return;
              }
              const reviewedAssignment = (yield* engine.getThreadProjection(
                threadId,
              )).subagents.find((task) => task.id === firstAck.taskId);
              if (!reviewedAssignment?.result) throw new Error("Missing completed report");
              const reviewScope = { ...scope, coreProjectMain: true };
              const entryId = projectReportId(reviewedAssignment.id);
              yield* (yield* FileSystem.FileSystem).writeFileString(
                cwd + "/outline.md",
                "# outline",
              );
              const detail = yield* mcp.projectMemory(reviewScope, { entryId });
              const verdict = {
                entryId,
                revision: detail.text.match(/revision ([a-f0-9]{20})/u)![1]!,
                outcome: "accepted" as const,
                note: "The outline belongs to the first task.",
              };
              yield* mcp.reviewProjectReport(reviewScope, verdict);
              const paperInput = paperHistory.turnItems.find(
                (item) => item.type === "user_message" && item.runId === reused.runId,
              );
              if (paperInput?.type !== "user_message") throw new Error("Missing paper input");
              yield* engine.dispatch({
                type: "message.dispatch",
                commandId: CommandId.make("core:paper-comment"),
                threadId: firstAck.childThreadId!,
                messageId: MessageId.make("core:paper-comment"),
                text: "Paper comment only",
                attachments: [],
                dispatchMode: { type: "start_immediately" },
                createdBy: "user",
                creationSource: "web",
                context: {
                  version: 1,
                  records: [
                    {
                      version: 1,
                      kind: "response",
                      contextId: ComposerContextId.make("paper-quote"),
                      label: "Paper",
                      itemId: paperInput.id,
                      citation: {
                        version: 1,
                        environmentId: EnvironmentId.make("test"),
                        threadId: firstAck.childThreadId!,
                        messageId: paperInput.messageId,
                        text: paperInput.text,
                        start: 0,
                        end: paperInput.text.length,
                        prefix: "",
                        suffix: "",
                      },
                    },
                  ],
                },
              });
              const paperWithComment = yield* gate.taskBoard({
                ...boardInput,
                activityTaskId: `task:${reusedRun.projectTaskThreadId}`,
              });
              assert.equal(paperWithComment.activity?.comments?.[0]?.quotedMemberId, reused.taskId);
              const pptWithComment = yield* gate.taskBoard({
                ...boardInput,
                activityTaskId: firstCard,
              });
              assert.deepEqual(
                pptWithComment.activity?.comments?.map((comment) => comment.text),
                ["Recheck outline.md"],
              );
              const continuationArgs = {
                threadId: firstAck.childThreadId!,
                message: "Continue the paper",
                continueDispatch: true,
                clientRequestId: "paper-continuation",
              };
              const ambiguous = yield* Effect.flip(
                mcp.sendToThread({ ...scope, coreProjectMain: true }, continuationArgs),
              );
              assert.equal(ambiguous.code, "invalid_request");
              assert.notInclude(ambiguous.message, "Index the notes");
              const joinedExistingTask = yield* mcp.sendToThread(
                { ...scope, coreProjectMain: true },
                {
                  threadId: firstAck.childThreadId!,
                  projectTaskThreadId: lastAck.childThreadId!,
                  stageTitle: "Cross-task review",
                  message: "Review the sibling outline",
                  continueDispatch: true,
                  clientRequestId: "join-existing-sibling-task",
                },
              );
              assert.equal(joinedExistingTask.projectTaskThreadId, lastAck.projectTaskThreadId);
              assert.isTrue(joinedExistingTask.cardSwitch);
              assert.equal(joinedExistingTask.historyMode, "fresh");
              const siblingWithReusedWorker = yield* gate.taskBoard({
                ...boardInput,
                activityTaskId: `task:${lastAck.projectTaskThreadId}`,
              });
              const siblingCard = [
                ...siblingWithReusedWorker.open,
                ...siblingWithReusedWorker.closed,
              ].find((card) => card.id === `task:${lastAck.projectTaskThreadId}`)!;
              assert.sameMembers(
                siblingCard.workers!.map((member) => member.threadId),
                [lastAck.childThreadId, firstAck.childThreadId],
              );
              assert.equal(
                siblingWithReusedWorker.activity?.members.find(
                  (member) => member.id === joinedExistingTask.taskId,
                )?.stageTitle,
                "Cross-task review",
              );
              assert.isFalse(
                siblingWithReusedWorker.activity!.entries.some(
                  (entry) =>
                    entry.text.includes("Recheck outline.md") ||
                    entry.text.includes("Research for paper"),
                ),
              );
              const continued = yield* mcp.sendToThread(
                { ...scope, coreProjectMain: true },
                {
                  ...continuationArgs,
                  projectTaskThreadId: reusedRun.projectTaskThreadId!,
                },
              );
              assert.equal(continued.projectTaskThreadId, reusedRun.projectTaskThreadId);
              assert.isTrue(continued.cardSwitch);
              assert.equal(continued.historyMode, "fresh");
              const returned = yield* mcp.sendToThread(
                { ...scope, coreProjectMain: true },
                {
                  threadId: firstAck.childThreadId!,
                  projectTaskThreadId: firstAck.projectTaskThreadId!,
                  message: "Return to gathering evidence",
                  freshContext: false,
                  reuseReason: "Keep the paper's evidence checklist",
                  continueDispatch: true,
                  clientRequestId: "return-to-gathering",
                },
              );
              assert.equal(returned.projectTaskThreadId, firstAck.projectTaskThreadId);
              assert.isTrue(returned.cardSwitch);
              assert.equal(returned.historyMode, "continued");
              const returnedRun = (yield* engine.getThreadProjection(
                firstAck.childThreadId!,
              )).runs.find((run) => run.id === returned.runId);
              assert.equal(
                returnedRun?.projectDispatch?.previousTaskId,
                reusedRun.projectTaskThreadId,
              );
              assert.equal(
                returnedRun?.projectDispatch?.reuseReason,
                "Keep the paper's evidence checklist",
              );
              assert.notEqual(returnedRun?.freshContext, true);
              const staleReport = yield* Effect.flip(mcp.reviewProjectReport(reviewScope, verdict));
              assert.equal(staleReport.code, "invalid_request");
              const selectedAgain = yield* gate.taskBoard(boardInput);
              assert.equal(selectedAgain.activity?.title, original.title);
              return;
            }
            // Complete in reverse order. The manager handles the first report while its sibling still runs.
            for (const ack of [lastAck, firstAck]) {
              const wake = yield* started(true);
              const created = yield* engine.streamDomainEvents.pipe(
                Stream.filter((e) => e.type === "run.created" && e.threadId === threadId),
                Stream.take(1),
                Stream.runDrain,
                Effect.forkScoped,
              );
              const reached = yield* engine.streamDomainEvents.pipe(
                Stream.filter(
                  (e) =>
                    e.type === "run.updated" &&
                    e.threadId === ack.childThreadId &&
                    e.payload.status === "waiting",
                ),
                Stream.take(1),
                Stream.runDrain,
                Effect.forkScoped,
              );
              const fileDelivery = scenario === "components" && ack.taskId === firstAck.taskId;
              if (fileDelivery)
                yield* (yield* FileSystem.FileSystem).writeFileString(
                  cwd + "/diagram.svg",
                  "<svg>first</svg>",
                );
              yield* finish.get(ack.childThreadId!)!(
                "completed",
                fileDelivery
                  ? "已导出 [图稿](diagram.svg)"
                  : scenario === "components"
                    ? "已验证键盘操作。"
                    : undefined,
              );
              yield* Fiber.join(reached);
              yield* worker.drain();
              yield* Fiber.join(created);
              yield* worker.drain();
              yield* Fiber.join(wake);
              if (scenario === "components" && ack.taskId === lastAck.taskId) {
                const id = ack.childThreadId!;
                for (const mode of ["plan", "goal"]) {
                  const denied = yield* Effect.flip(
                    engine.dispatch({
                      type: "message.dispatch",
                      threadId: id,
                      commandId: CommandId.make(`child:slash:${mode}`),
                      messageId: MessageId.make(`child:slash:${mode}`),
                      text: `/${mode} Review`,
                      attachments: [],
                      dispatchMode: { type: "start_immediately" },
                      createdBy: "user",
                      creationSource: "web",
                    }),
                  );
                  assert.match(String("cause" in denied ? denied.cause : denied), /主对话/u);
                }
                const plan = yield* Effect.flip(
                  engine.dispatch({
                    type: "thread.interaction-mode.set",
                    commandId: CommandId.make("child:try-plan"),
                    threadId: id,
                    interactionMode: "plan",
                  }),
                );
                assert.match(String("cause" in plan ? plan.cause : plan), /主对话/u);
                const goal = yield* Effect.flip(
                  engine.dispatch({
                    type: "thread.metadata.update",
                    commandId: CommandId.make("child:try-goal"),
                    threadId: id,
                    managedGoal: { managed: true, objective: "Review", status: "active" },
                  }),
                );
                assert.match(String("cause" in goal ? goal.cause : goal), /主对话/u);
                assert.equal(
                  (yield* engine.getThreadProjection(id)).thread.interactionMode,
                  "default",
                );
                assert.equal(
                  (yield* engine.getThreadProjection(threadId)).thread.interactionMode,
                  "plan",
                );
              }
              if (ack.taskId === lastAck.taskId) {
                const partial = yield* engine.getThreadProjection(threadId);
                assert.deepEqual(
                  partial.messages.flatMap((m) => m.delegatedCompletion?.taskIds ?? []),
                  [lastAck.taskId],
                );
                assert.equal(
                  partial.subagents.find((t) => t.id === firstAck.taskId)?.status,
                  "running",
                );
                const reviewEnded = yield* finishing(threadId);
                yield* finish.get(threadId)!("completed");
                yield* Fiber.join(reviewEnded);
                yield* worker.drain();
              }
            }
            const settled = yield* engine.getThreadProjection(threadId);
            assert.deepEqual(
              settled.subagents.map((t) => t.status),
              ["completed", "completed"],
            );
            if (registered) {
              for (const [card, survey] of [
                [registered[0], firstAck],
                [registered[1], lastAck],
              ] as const) {
                assert.equal(card.projectTaskThreadId, survey.projectTaskThreadId);
                yield* mcp.projectTask(caller, { action: "complete", cardId: card.cardId });
                const [validated] = yield* mcp.projectTask(caller, {
                  action: "continue",
                  cardId: card.cardId,
                });
                assert.equal(validated?.status, "completed");
                assert.equal(validated?.revisionNum, 1);
                const implementation = yield* mcp.sendToThread(caller, {
                  threadId: survey.childThreadId!,
                  projectTaskThreadId: card.projectTaskThreadId!,
                  message: "Implement " + card.summary,
                  stageTitle: "Implementation",
                  clientRequestId: "implement-" + card.cardId,
                  continueDispatch: true,
                });
                yield* worker.drain();
                assert.equal(implementation.projectTaskThreadId, card.projectTaskThreadId);
                assert.isFalse(implementation.cardSwitch);
                assert.equal(implementation.historyMode, "continued");
                const view = yield* gate.taskBoard({
                  ...boardInput,
                  timeline: true,
                  activityTaskId: card.cardId,
                });
                assert.lengthOf(view.tasks!, 2);
                const nodes = view.nodes!.filter((n) => n.kind === "dispatch");
                assert.equal(view.selectedCard?.revisionNum, 2);
                assert.equal(view.selectedCard?.status, "in_progress");
                assert.deepEqual(
                  nodes.map((n) => n.revisionNum),
                  [1, 2],
                );
                assert.isDefined(implementation.taskId);
                assert.deepEqual(
                  nodes.map((n) => n.assignmentId),
                  [survey.taskId, implementation.taskId!],
                );
                assert.equal(nodes[0]?.parentNodeId, view.nodes![0]!.nodeId);
                assert.equal(view.nodes![0]!.previewText, card.summary);
                assert.isNull(nodes[0]!.sourceCardId);
                assert.deepEqual(
                  view.selectedCard?.members?.map((m) => m.threadId),
                  [survey.childThreadId],
                );
              }
              return;
            }
            if (scenario === "components") {
              const visual = settled.subagents.find((task) => task.id === firstAck.taskId)!;
              const interactions = settled.subagents.find((task) => task.id === lastAck.taskId)!;
              const fs = yield* FileSystem.FileSystem;
              const visualId = projectReportId(visual.id);
              const currentVersion = () =>
                mcp
                  .projectMemory(caller, { entryId: visualId })
                  .pipe(Effect.map((page) => page.text.match(/revision ([a-f0-9]{20})/u)?.[1]));
              let checkedRevision = yield* currentVersion();
              assert.isDefined(checkedRevision);
              const review = (
                task: typeof visual,
                outcome: "accepted" | "needs_work",
                completeGoal = false,
              ) => {
                if (!task?.childThreadId || !task.result) throw Error("Missing component delivery");
                const entryId = projectReportId(task.id);
                return mcp.reviewProjectReport(caller, {
                  entryId,
                  revision:
                    task.id === visual.id
                      ? checkedRevision!
                      : reportRevision({
                          id: entryId,
                          source: task.childThreadId,
                          text: task.result,
                        }),
                  outcome,
                  completeGoal,
                  note: "Checked the component",
                });
              };
              yield* review(visual, "needs_work");
              assert.include(
                (yield* Effect.flip(review(interactions, "accepted", true))).message,
                "未通过验收的交付",
              );
              assert.equal(
                (yield* engine.getThreadProjection(threadId)).thread.managedGoal?.status,
                "active",
              );
              yield* fs.writeFileString(cwd + "/diagram.svg", "<svg>other</svg>");
              assert.include(
                (yield* Effect.flip(review(visual, "accepted", true))).message,
                "文件",
              );
              checkedRevision = yield* currentVersion();
              yield* review(visual, "accepted");
              assert.deepEqual((yield* gate.taskBoard(boardInput)).open[0]?.fileReview, {
                checked: 1,
                changes: [],
              });
              yield* fs.writeFileString(cwd + "/diagram.svg", "<svg>shift</svg>");
              assert.include(
                (yield* Effect.flip(review(interactions, "accepted", true))).message,
                "未通过验收",
              );
              const changed = (yield* gate.taskBoard(boardInput)).open[0];
              assert.equal(changed?.executing, true);
              assert.deepEqual(changed?.fileReview, {
                checked: 1,
                changes: [{ path: "diagram.svg", state: "changed" }],
              });
              assert.include(
                (yield* mcp.projectMemory(caller, { entryId: visualId })).text,
                "需重新验收",
              );
              assert.equal(
                (yield* gate.searchMemory({
                  projectId,
                  rootThreadId: threadId,
                  offset: 0,
                  query: "",
                  filter: "pending",
                })).entries[0]?.id,
                visualId,
              );
              yield* fs.remove(cwd + "/diagram.svg");
              checkedRevision = yield* currentVersion();
              assert.isTrue(yield* Effect.isFailure(review(visual, "accepted")));
              assert.equal(
                (yield* gate.taskBoard(boardInput)).open[0]?.fileReview?.changes[0]?.state,
                "missing",
              );
              yield* fs.writeFileString(cwd + "/diagram.svg", "<svg>final</svg>");
              checkedRevision = yield* currentVersion();
              yield* review(visual, "accepted", true);
              assert.equal(
                (yield* engine.getThreadProjection(threadId)).thread.managedGoal?.status,
                "complete",
              );
              const reviewEnded = yield* finishing(threadId);
              yield* finish.get(threadId)!("completed");
              yield* Fiber.join(reviewEnded);
              yield* worker.drain();
              assert.equal((yield* gate.taskBoard(boardInput)).closed[0]?.reviewStatus, "accepted");
              yield* fs.writeFileString(cwd + "/diagram.svg", "<svg>after</svg>");
              assert.equal((yield* gate.taskBoard(boardInput)).open[0]?.reviewStatus, "pending");
            }
            const deliveredIds = settled.messages.flatMap(
              (m) => m.delegatedCompletion?.taskIds ?? [],
            );
            assert.deepEqual(deliveredIds.toSorted(), [firstAck.taskId, lastAck.taskId].toSorted());
            return;
          }
          const request = yield* mcp
            .delegateTask(scope, {
              ...args,
              ...(scenario === false ? { newProjectTaskTitle: "Locate the entry point" } : {}),
            })
            .pipe(Effect.forkScoped);
          const proposals = yield* gate.watch(threadId).pipe(
            Stream.filter((rows) => rows.length > 0),
            Stream.runHead,
          );
          assert.isTrue(Option.isSome(proposals));
          const proposal = Option.getOrThrow(proposals)[0]!;
          assert.equal((yield* engine.getThreadProjection(threadId)).subagents.length, 0);
          // A parallel proposal may still be on screen when the first confirmed child starts.
          const sibling = yield* mcp
            .delegateTask(scope, {
              ...args,
              task: "Inspect the test index",
              independentWork: { deliverable: "Test index review", reason: "independent_review" },
              clientRequestId: "core-sibling",
              mode: "async",
            })
            .pipe(Effect.forkScoped);
          const siblings = yield* gate.watch(threadId).pipe(
            Stream.filter((rows) => rows.length === 2),
            Stream.runHead,
          );
          const siblingProposal = Option.getOrThrow(siblings).find(
            (row) => row.id !== proposal.id,
          )!;
          const startedChild = yield* started(false);
          yield* gate.decide({ threadId, id: proposal.id, action: "accept" });
          const draining = yield* Effect.all([worker.drain(), worker.drain()], {
            concurrency: 2,
          }).pipe(Effect.forkScoped);
          yield* Fiber.join(startedChild);
          if (!fastResult) yield* Fiber.join(draining);
          const parent = yield* engine.getThreadProjection(threadId);
          assert.equal(parent.subagents.length, 1);
          const child = yield* engine.getThreadProjection(parent.subagents[0]!.childThreadId!);
          assert.equal(starts.get(threadId), true);
          assert.equal(starts.get(child.thread.id), false);
          assert.equal(child.thread.projectId, projectId);
          assert.equal(child.thread.worktreePath, cwd);
          assert.equal(child.thread.lineage.parentThreadId, threadId);
          assert.isTrue(child.messages.some((m) => m.text.includes("Read README")));
          assert.isFalse(child.messages.some((m) => m.text.includes("private unrelated detail")));
          assert.equal(parent.runs[0]?.status, fastResult ? "running" : "completed");
          assert.equal(child.runs[0]?.status, "running");
          assert.isUndefined(parent.subagents[0]!.completionDelivery?.state);
          const nextParentRun = () =>
            engine.streamDomainEvents.pipe(
              Stream.filter((event) => event.threadId === threadId && event.type === "run.created"),
              Stream.take(1),
              Stream.runDrain,
              Effect.forkScoped,
            );
          const awake = yield* started(true);
          const woke = yield* nextParentRun();
          const workerFinished = yield* engine.streamDomainEvents.pipe(
            Stream.filter(
              (e) =>
                e.type === "run.updated" &&
                e.threadId === child.thread.id &&
                e.payload.status === "waiting",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          yield* finish.get(child.thread.id)!("completed");
          yield* Fiber.join(workerFinished);
          yield* worker.drain();
          yield* Fiber.join(woke);
          if (fastResult) {
            const handoff = yield* engine.getThreadProjection(threadId);
            assert.deepEqual(
              handoff.runs.map((r) => r.status),
              ["running", "queued"],
            );
            yield* Deferred.succeed(releaseInterrupt, undefined);
          }
          yield* Fiber.join(draining);
          const ack = yield* Fiber.join(request);
          assert.include(ack.next ?? "", "End this turn");
          yield* worker.drain();
          yield* Fiber.join(awake);
          const resumed = yield* engine.getThreadProjection(threadId);
          assert.equal(resumed.runs.length, 2);
          assert.equal(
            resumed.messages.filter((m) => m.delegatedCompletion !== undefined).length,
            1,
          );
          if (scenario === "stages") {
            const sourceCardId = `task:${ack.projectTaskThreadId}`;
            const timeline = { projectId, rootThreadId: threadId, closedOffset: 0, timeline: true };
            const delivered = yield* gate.taskBoard({ ...timeline, activityTaskId: sourceCardId });
            assert.isTrue(delivered.nodes!.some((n) => n.kind === "child_delivery"));
            const stage = yield* mcp
              .delegateTask(
                { ...scope, coreProjectMain: true },
                {
                  ...args,
                  sourceCardId,
                  mode: "async",
                  clientRequestId: "core-edit",
                  target: { providerInstanceId: instanceId, model: modelSelection.model },
                  task: "润色文档",
                  afterTaskId: ack.taskId,
                },
              )
              .pipe(Effect.forkScoped);
            const editProposal = yield* gate.watch(threadId).pipe(
              Stream.map((rows) => rows.find((row) => row.id !== siblingProposal.id)),
              Stream.filter((row) => row !== undefined),
              Stream.runHead,
            );
            yield* gate.decide({
              threadId,
              id: Option.getOrThrow(editProposal).id,
              action: "accept",
            });
            const second = yield* Fiber.join(stage);
            yield* worker.drain();
            assert.notEqual(second.projectTaskThreadId, ack.projectTaskThreadId);
            const target = yield* gate.taskBoard({
              ...timeline,
              activityTaskId: `task:${second.projectTaskThreadId}`,
            });
            assert.lengthOf(target.tasks!, 2);
            assert.equal(
              target.nodes!.find((n) => n.kind === "dispatch")?.sourceCardId,
              sourceCardId,
            );
            const next = yield* engine.getThreadProjection(second.childThreadId!);
            assert.equal(next.thread.modelSelection.model, modelSelection.model);
            assert.notEqual(next.thread.id, child.thread.id);
            const detail = yield* gate.taskBoard({
              projectId,
              rootThreadId: threadId,
              closedOffset: 0,
              activityTaskId: `task:${second.projectTaskThreadId}`,
            });
            assert.equal(
              detail.activity?.members[0]?.sourceTask?.id,
              `task:${ack.projectTaskThreadId}`,
            );
            assert.isTrue(
              next.messages.some(
                (m) =>
                  m.text.includes("润色文档") &&
                  m.text.includes("outline.md") &&
                  m.text.includes("上阶段回报"),
              ),
            );
            return;
          }
          const childRestarted = yield* started(false);
          const followupQueued = yield* engine.streamDomainEvents.pipe(
            Stream.filter(
              (e) =>
                e.type === "subagent.updated" &&
                e.threadId === threadId &&
                e.payload.id !== parent.subagents[0]!.id,
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          const followup = yield* mcp
            .sendToThread(scope, {
              threadId: child.thread.id,
              message: "Check the second entry",
              clientRequestId: "core-followup",
            })
            .pipe(Effect.forkScoped);
          yield* Fiber.join(followupQueued);
          // A message arriving while the native parent turn is winding down must survive the handoff.
          const yieldingRun = resumed.runs[1]!;
          yield* engine.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("core:during-handoff"),
            threadId,
            messageId: MessageId.make("core:during-handoff"),
            text: "Please include the second entry in your summary.",
            attachments: [],
            dispatchMode: { type: "steer_active", targetRunId: yieldingRun.id },
            createdBy: "user",
            creationSource: "web",
          });
          const duringHandoff = yield* engine.getThreadProjection(threadId);
          assert.equal(duringHandoff.runs.at(-1)?.status, "queued");
          assert.equal(duringHandoff.runs.length, 3);
          yield* worker.drain();
          yield* Fiber.join(childRestarted);
          assert.include((yield* Fiber.join(followup)).next ?? "", "End this turn");
          const following = yield* engine.getThreadProjection(threadId);
          assert.equal(
            following.runs.find((run) => run.id === yieldingRun.id)?.status,
            "completed",
          );
          assert.equal(following.subagents.at(-1)?.childThreadId, child.thread.id);
          assert.equal(
            (yield* engine.getThreadProjection(child.thread.id)).runs.at(-1)?.status,
            "running",
          );
          yield* gate.decide({ threadId, id: siblingProposal.id, action: "accept" });
          const siblingResult = yield* Fiber.join(sibling);
          assert.notEqual(siblingResult.childThreadId, child.thread.id);
          assert.equal(
            (yield* engine.getThreadProjection(threadId)).subagents.filter(
              (task) => task.childThreadId === siblingResult.childThreadId,
            ).length,
            1,
          );
        }).pipe(Effect.provide(services), Effect.scoped);
        if (checkQuotedRestart) {
          const expected = persisted;
          if (!expected || !dbPath) throw new Error("Missing committed correction fixture");
          // Rebuild the real service graph after its first scope (including both SQLite
          // workers) closed; no in-memory projection or board reference is reused.
          yield* Effect.gen(function* () {
            const reopened = yield* Orchestrator.OrchestratorV2,
              board = yield* Core.CoreProjects;
            const child = yield* reopened.getThreadProjection(expected.worker);
            const taskRun = child.runs.find((r) => r.id === expected.revisedRun);
            assert.equal(taskRun?.projectTaskThreadId, expected.a);
            assert.equal(taskRun?.delegatedTaskId, expected.revisedAssignment);
            assert.equal(
              child.runs.find((r) => r.id === expected.bRun)?.projectTaskThreadId,
              expected.b,
            );
            const root = yield* reopened.getThreadProjection(threadId);
            const revised = root.subagents.filter((t) => t.id === expected.revisedAssignment);
            assert.lengthOf(revised, 1);
            assert.equal(revised[0]?.projectTaskThreadId, expected.a);
            assert.equal(revised[0]?.followupToAssignmentId, expected.sourceAssignment);
            assert.equal(revised[0]?.quote?.delegatedTaskId, expected.sourceAssignment);
            assert.equal(revised[0]?.result, delivered);
            assert.equal(revised[0]?.status, "completed");
            assert.isFalse(
              root.subagents.some(
                (t) =>
                  t.projectTaskThreadId === expected.b &&
                  (t.prompt === correction || t.result === delivered),
              ),
            );
            const activity = (id: ThreadId) =>
              board.taskBoard({
                projectId,
                rootThreadId: threadId,
                closedOffset: 0,
                activityTaskId: "task:" + id,
              });
            const a = (yield* activity(expected.a)).activity,
              b = (yield* activity(expected.b)).activity;
            assert.isDefined(a);
            assert.isDefined(b);
            const comments = a?.comments?.filter((c) => c.text === correction) ?? [];
            assert.lengthOf(comments, 1);
            assert.equal(comments[0]?.quotedMemberId, expected.sourceAssignment);
            assert.equal(comments[0]?.memberId, expected.revisedAssignment);
            assert.equal(comments[0]?.result, delivered);
            assert.isFalse(
              b?.comments?.some((c) => c.text === correction || c.result === delivered) ?? false,
            );
            assert.isFalse(b?.members.some((m) => m.id === expected.revisedAssignment) ?? false);
            assert.isTrue(
              root.subagents.some(
                (t) => t.projectTaskThreadId === expected.b && t.result === paperResult,
              ),
            );
          }).pipe(Effect.provide(services), Effect.scoped);
        }
      }),
  );

  it.effect.each([
    {
      name: "a running turn",
      queued: false,
      stop: { reason: undefined, message: "Stopped by an agent" },
    },
    {
      name: "a running turn with a queued message",
      queued: true,
      stop: { reason: "Make room", message: "Stopped by an agent: Make room" },
    },
  ])("t3_thread_interrupt stop reports the run it interrupted on $name", ({ queued, stop }) =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("mcp-thread-stop");
      const layerAdapters = ProviderAdapterRegistry.layerSingle(liveAdapter(cwd));
      const layerDatabase = SqlitePersistence.layerMemory;
      const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
        { name: "mcp-thread-stop" },
        layerAdapters,
        { databaseLayer: layerDatabase, runEffectWorker: false },
      );
      const layerThreads = ThreadManagementService.layer.pipe(
        Layer.provideMerge(layerOrchestrator),
        Layer.provide(ServerSettings.layerTest()),
        Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
      );
      const layerTest = layerOrchestratorService.pipe(
        Layer.provideMerge(layerThreads),
        Layer.provide(
          Layer.mergeAll(
            NodeServices.layer,
            NodeCrypto.layer,
            layerAdapters,
            ServerSettings.layerTest(),
            Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
            Layer.mock(ProjectService.ProjectService)({}),
            Layer.mock(SecretRequests.SecretRequests)({}),
            Layer.mock(RemoteDelegation.RemoteDelegation)({}),
            Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const send = (text: string, type: "start_immediately" | "queue_after_active") =>
          orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`send:${text}`),
            threadId,
            messageId: MessageId.make(`message:${text}`),
            text,
            attachments: [],
            dispatchMode: { type },
            createdBy: "user",
            creationSource: "web",
          });
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create"),
          threadId,
          projectId: ProjectId.make("project:mcp-stop"),
          title: "Stop",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });
        const running = yield* orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* send("work", "start_immediately");
        yield* worker.drain();
        yield* Fiber.join(running);
        if (queued) yield* send("later", "queue_after_active");
        const before = yield* orchestrator.getThreadProjection(threadId);
        const runningRun = before.runs.find((run) => run.status === "running")!;
        assert.equal(before.runs.filter((run) => run.status === "queued").length, queued ? 1 : 0);
        // A task the thread delegated, running when the thread is stopped.
        const childRunning = yield* orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) =>
              event.type === "provider-turn.updated" &&
              event.threadId !== threadId &&
              event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make("delegate"),
          parentThreadId: threadId,
          parentRunId: runningRun.id,
          parentNodeId: runningRun.rootNodeId!,
          task: "child work",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          completionWake: "always",
          createdBy: "agent",
          creationSource: "mcp",
        });
        yield* worker.drain();
        yield* Fiber.join(childRunning);
        const childThreadId = (yield* orchestrator.getThreadProjection(threadId)).subagents[0]!
          .childThreadId!;

        const stopped = yield* service.interruptThread(client, {
          threadId,
          stop: true,
          clientRequestId: "stop",
          ...(stop.reason === undefined ? {} : { reason: stop.reason }),
        });
        assert.deepEqual(stopped, {
          threadId,
          runId: runningRun.id,
          status: "interrupt_requested",
        });
        // An agent's Stop must not read as the user's, on its thread or a task it delegated.
        const interruptMessages = (id: ThreadId) =>
          orchestrator
            .getThreadProjection(id)
            .pipe(
              Effect.map(({ turnItems }) =>
                turnItems.flatMap((item) =>
                  item.type === "run_interrupt_request" ? [item.message] : [],
                ),
              ),
            );
        assert.deepEqual(yield* interruptMessages(threadId), [stop.message]);
        assert.deepEqual(yield* interruptMessages(childThreadId), [stop.message]);
      }).pipe(Effect.provide(layerTest));
    }),
  );
});
