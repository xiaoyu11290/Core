import * as NodeSqlite from "node:sqlite";
import { undispatchedOriginTitle } from "./CoreTaskTimeline.ts";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  coreProjectMainThreadId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type CoreTaskActivity,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadShell,
  type Project,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { projectReportId, projectDeliveryRevision } from "@t3tools/shared/coreProjectMemory";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import { layerMemory } from "../persistence/Sqlite.ts";
import { traceSqlRouting } from "../persistence/testkit/SqliteRouting.ts";
import { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService, layerTest as settingsLayer } from "../serverSettings.ts";
import { goalDeliveriesAccepted } from "./CoreProjectTaskBoard.ts";
import { CoreProjects, layer } from "./CoreProjects.ts";
import {
  coreTaskRoutingBrief,
  coreTaskSendIssue,
  newCoreTaskIssue,
  readCoreTaskRouting,
} from "./CoreTaskRouting.ts";
import { ThreadLaunchService } from "./ThreadLaunchService.ts";
import { ThreadManagementService } from "./ThreadManagementService.ts";

const projectId = ProjectId.make("project:core");
const threadId = ThreadId.make("thread:root");
const taskId = NodeId.make("core:task");
const instanceId = ProviderInstanceId.make("codex");
const recommendation = { instanceId, model: "standard" };
const alternate = { instanceId, model: "quick" };
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "fixture",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-09-13T00:00:00.000Z",
  models: [recommendation, alternate].map(({ model }) => ({
    slug: model,
    name: model,
    isCustom: false,
    capabilities: null,
  })),
  slashCommands: [],
  skills: [],
};
function command(key: string) {
  return {
    type: "delegated_task.request",
    createdBy: "agent",
    creationSource: "mcp",
    commandId: CommandId.make(key),
    parentThreadId: threadId,
    parentRunId: RunId.make("run:root"),
    parentNodeId: NodeId.make("node:root"),
    task: "Read only the project entry point",
    title: "Read entry point",
    modelSelection: recommendation,
    runtimeMode: "approval-required",
    interactionMode: "default",
  } as const;
}
const catalog = [provider];
function testLayer(
  dispatched: ModelSelection[],
  defaultSeconds: 10 | 20 | 30 = 10,
  projectSeconds?: 10 | 20 | 30,
  saved?: {
    project: Pick<Project, "id" | "archivedAt">;
    root: Pick<OrchestrationV2ThreadShell, "id" | "projectId" | "archivedAt" | "deletedAt"> | null;
    restores: ThreadId[];
    managers?: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>;
    offline?: boolean;
    receipts?: string[];
  },
) {
  const event = {
    event: {
      type: "subagent.updated",
      payload: { origin: "app_owned", id: taskId, childThreadId: null },
    },
  } as OrchestrationV2StoredEvent;
  return layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        layerMemory,
        settingsLayer({
          coreConfirmationSeconds: defaultSeconds,
          projectCoordinators: {
            [projectId]: {
              enabled: true,
              rootThreadId: threadId,
              ...(projectSeconds ? { confirmationSeconds: projectSeconds } : {}),
            },
          },
        }),
        Layer.mock(ProjectService)({
          withMainThreadLock: (_id, open) => open,
          listShells: () => Effect.succeed(saved ? [saved.project as Project] : []),
          getById: () =>
            Effect.succeed(saved ? Option.some(saved.project as Project) : Option.none()),
        }),
        Layer.mock(ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          isScratchProject: () => Effect.succeed(false),
        }),
        Layer.mock(ThreadLaunchService)({}),
        Layer.mock(ProviderRegistry)({
          getProviders: Effect.succeed(saved?.offline ? [] : [provider]),
          refresh: () => Effect.succeed(saved?.offline ? [] : [provider]),
        }),
        Layer.mock(ThreadManagementService)({
          streamDomainEvents: Stream.never,
          getThreadShell: (id) =>
            Effect.succeed(
              (saved?.managers?.get(id) ??
                saved?.root ??
                null) as OrchestrationV2ThreadShell | null,
            ),
          hasReceipt: () => Effect.succeed(false),
          dispatch: (cmd) =>
            Effect.sync(() => {
              if (cmd.type === "message.dispatch" && saved?.receipts) {
                saved.receipts.push(cmd.text);
                return { storedEvents: [], sequence: 1 };
              }
              if (cmd.type === "thread.unarchive" && saved?.root) {
                saved.restores.push(cmd.threadId);
                saved.root = { ...saved.root, archivedAt: null };
                return { storedEvents: [], sequence: 1 };
              }
              if (cmd.type === "thread.create") {
                dispatched.push(cmd.modelSelection);
                return { storedEvents: [], sequence: 1 };
              }
              assert.equal(cmd.type, "delegated_task.request");
              if (cmd.type === "delegated_task.request") dispatched.push(cmd.modelSelection);
              return { storedEvents: [event], sequence: 1 };
            }),
        }),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );
}
const waiting = (gate: CoreProjects["Service"], root = threadId) =>
  gate.watch(root).pipe(
    Stream.filter((rows) => rows.length > 0),
    Stream.runHead,
  );
it.effect("dispatches two projects independently while neither is open", () => {
  const dispatched: ModelSelection[] = [];
  return Effect.gen(function* () {
    const gate = yield* CoreProjects;
    const otherProject = ProjectId.make("project:two"),
      otherRoot = ThreadId.make("thread:two");
    yield* (yield* ServerSettingsService).updateSettings({
      projectCoordinators: {
        [otherProject]: { enabled: true, rootThreadId: otherRoot, confirmationSeconds: 20 },
      },
    });
    const first = yield* gate.request(projectId, command("first"), catalog).pipe(Effect.forkScoped);
    const second = yield* gate
      .request(
        otherProject,
        {
          ...command("second"),
          parentThreadId: otherRoot,
          parentRunId: RunId.make("run:two"),
          modelSelection: alternate,
        },
        catalog,
      )
      .pipe(Effect.forkScoped);
    yield* waiting(gate);
    yield* waiting(gate, otherRoot);
    yield* TestClock.adjust(10_000);
    assert.equal(yield* Fiber.join(first), taskId);
    assert.deepStrictEqual(dispatched, [recommendation]);
    yield* TestClock.adjust(10_000);
    assert.equal(yield* Fiber.join(second), taskId);
    assert.deepStrictEqual(dispatched, [recommendation, alternate]);
  }).pipe(Effect.provide(testLayer(dispatched, 10)));
});

it.effect("does not reread a waiting dispatch when other cards change in either project", () => {
  const dispatched: ModelSelection[] = [];
  return Effect.gen(function* () {
    const gate = yield* CoreProjects;
    const otherProject = ProjectId.make("project:noisy");
    const otherRoot = ThreadId.make("thread:noisy");
    yield* (yield* ServerSettingsService).updateSettings({
      projectCoordinators: { [otherProject]: { enabled: true, rootThreadId: otherRoot } },
    });
    const target = command("quiet-request");
    const traced = traceSqlRouting();
    const reads = () =>
      traced.queries.filter(({ query }) => query.includes("SELECT * FROM core_dispatch WHERE id="))
        .length;
    const first = yield* gate
      .request(projectId, target, catalog)
      .pipe(traced.trace, Effect.forkScoped);
    yield* waiting(gate);
    yield* TestClock.adjust(0);
    const before = reads();
    assert.isAtLeast(before, 1);

    for (let i = 0; i < 8; i++) {
      const local = i % 2 === 0;
      const root = local ? threadId : otherRoot;
      const cmd = { ...command("sibling-" + i), parentThreadId: root };
      const sibling = yield* gate
        .request(local ? projectId : otherProject, cmd, catalog)
        .pipe(Effect.result, Effect.forkScoped);
      yield* gate.watch(root).pipe(
        Stream.filter((cards) => cards.some((card) => card.id === cmd.commandId)),
        Stream.runHead,
      );
      yield* gate.decide({ threadId: root, id: cmd.commandId, action: "cancel" });
      assert.equal((yield* Fiber.join(sibling))._tag, "Failure");
    }
    yield* TestClock.adjust(0);
    assert.equal(reads() - before, 0, "unrelated creates/cancels must not requery this command");
    yield* gate.decide({ threadId, id: target.commandId, action: "choose", selection: alternate });
    assert.equal(yield* Fiber.join(first), taskId);
    assert.deepStrictEqual(dispatched, [alternate]);
  }).pipe(Effect.provide(testLayer(dispatched)));
});

it.effect.each(["cancel", "choose", "deadline"] as const)(
  "decides only the whole displayed batch once (%s)",
  (action) => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const gate = yield* CoreProjects;
      const first = command("batch");
      const second = { ...command("partner"), title: "Review entry point" };
      const request = gate.requestBatch(projectId, [{ cmd: first }, { cmd: second }], catalog);
      const work = yield* request.pipe(Effect.result, Effect.forkScoped);
      const items = Option.getOrThrow(yield* waiting(gate));
      assert.lengthOf(items, 2);
      assert.equal(items[0]?.deadline, items[1]?.deadline);
      const base = { threadId, id: first.commandId };
      const batch = [{ id: first.commandId }, { id: second.commandId, selection: alternate }];
      assert.isTrue(
        yield* Effect.isFailure(
          gate.decide({ ...base, action: "accept", batch: batch.slice(0, 1) }),
        ),
      );
      assert.isTrue(
        yield* Effect.isFailure(
          gate.decide({
            ...base,
            action: "choose",
            batch: [
              batch[0]!,
              { id: second.commandId, selection: { ...alternate, model: "forged" } },
            ],
          }),
        ),
      );
      assert.isEmpty(dispatched);
      if (action === "deadline") {
        yield* gate.restore;
      } else yield* gate.decide({ ...base, action, batch });
      yield* TestClock.adjust(10000);
      const response = yield* Fiber.join(work);
      assert.equal(response._tag, action === "cancel" ? "Failure" : "Success");
      assert.deepStrictEqual(yield* Effect.result(request), response);
      assert.deepStrictEqual(
        dispatched,
        action === "cancel"
          ? []
          : [recommendation, action === "choose" ? alternate : recommendation],
      );
    }).pipe(Effect.provide(testLayer(dispatched)));
  },
);

it.effect(
  "loads candidate evidence in one statement without copying transcripts or path prefixes",
  () =>
    Effect.gen(function* () {
      const gate = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-01-01T00:00:00.000Z";
      const children = [ThreadId.make("old"), ThreadId.make("second")];
      for (const child of children) {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json,active_provider_thread_id)
        VALUES (${child},${projectId},'worker','codex','auto','default',${at},${at},'{}',${child})`;
        for (const key of ["slides", "script"]) {
          yield* sql`INSERT INTO orchestration_v2_projection_subagents
          (subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json,task_artifact_paths)
          VALUES (${child + key},${threadId},'node','codex',${child},'app_owned','completed',${at},${at},${at},
          ${JSON.stringify({
            projectTaskThreadId: key,
            projectTaskTitle: key,
            stageTitle: "Print",
            prompt: "private prompt",
            result:
              child === "old" ? "完成校对。后文不应出现" : "See /Users/jane/Private Folder/report",
          })},
          ${"/Users/jane/a.docx\nC:\\Private\\b.pdf\n/c.png"})`;
        }
      }
      yield* sql`INSERT INTO orchestration_v2_projection_provider_turns
      (provider_turn_id,thread_id,provider_thread_id,node_id,ordinal,status,payload_json)
      VALUES ('pt','second','second','node',1,'completed',${JSON.stringify({ tokenUsage: { usedTokens: 330, maxTokens: 800, updatedAt: at } })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES ('working','second',1,'codex','running',${at},'{"projectTaskThreadId":"script"}'),
               ('later','second',2,'codex','queued',${at},'{"projectTaskThreadId":"slides"}')`;
      let reads = 0;
      const summaries = yield* gate.workerProfiles(threadId, children).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) => {
          reads++;
          return Effect.succeed(statement);
        }),
      );
      assert.equal(reads, 1);
      assert.equal(summaries.size, 2);
      const old = summaries.get(ThreadId.make("old"))!;
      assert.equal(old.lastCard, "script");
      assert.equal(old.lastStage, "Print");
      assert.equal(old.cardCount, 2);
      assert.equal(old.summary, "完成校对");
      assert.deepEqual(old.artifacts, ["a.docx", "b.pdf"]);
      assert.isNull(old.usage);
      const second = summaries.get(ThreadId.make("second"))!;
      assert.isUndefined(second.summary);
      assert.equal(second.activeCard, "script");
      assert.deepEqual(second.usage, { usedTokens: 330, maxTokens: 800, updatedAt: at });
      assert.notInclude(JSON.stringify([...summaries]), "jane");
      assert.equal((yield* gate.workerProfiles(ThreadId.make("unrelated"), children)).size, 0);
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect("reports only measured, current-project outcomes to the worker picker", () =>
  Effect.gen(function* () {
    const gate = yield* CoreProjects;
    const sql = yield* SqlClient.SqlClient;
    const settings = yield* ServerSettingsService;
    const started = "2026-01-01T00:00:00.000Z";
    const child = ThreadId.make("child");
    yield* sql`INSERT INTO orchestration_v2_projection_threads
      (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES (${threadId},${projectId},'main','codex','auto','default',${started},${started},'{}'),
        (${child},${projectId},'worker','codex','auto','default',${started},${started},'{}')`;
    for (const [id, seconds, status] of [
      ["old", 1, "completed"],
      ["reviewed", 7, "completed"],
      ["returned", 40, "completed"],
      ["failed", 3, "failed"],
      ["skip", 9, "cancelled"],
      ["other", 5, "completed"],
      ["comment", 99, "completed"],
    ] as const) {
      const ended = DateTime.formatIso(DateTime.makeUnsafe(Date.parse(started) + seconds * 1000));
      const payload = {
        modelSelection: alternate,
        executedModel: recommendation.model,
        ...(id === "comment" ? { createdBy: "user", quote: {} } : {}),
      };
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json,report_revision)
        VALUES (${id},${id === "other" ? "other" : threadId},'node','codex',${child},'app_owned',${status},${started},${ended},${ended},${JSON.stringify(payload)},'version')`;
    }
    yield* settings.updateSettings({
      projectCoordinators: {
        [projectId]: {
          enabled: true,
          rootThreadId: threadId,
          reportReviews: {
            [projectReportId("reviewed")]: { revision: "version", outcome: "accepted", note: "ok" },
            [projectReportId("returned")]: {
              revision: "version",
              outcome: "needs_work",
              note: "retry",
            },
            [projectReportId("old")]: {
              revision: "superseded",
              outcome: "accepted",
              note: "stale",
            },
          },
        },
      },
    });
    const pending = yield* gate
      .request(projectId, command("with-history"), catalog)
      .pipe(Effect.forkScoped);
    const proposal = Option.getOrThrow(yield* waiting(gate))[0]!;
    assert.deepEqual(proposal.history, [
      {
        ...recommendation,
        completedCount: 3,
        failedCount: 1,
        returnedCount: 1,
        acceptedCount: 1,
        sampleCount: 3,
        medianDurationMs: 7000,
      },
    ]);
    yield* gate.decide({ threadId, id: proposal.id, action: "accept" });
    yield* Fiber.join(pending);
    yield* sql`INSERT INTO orchestration_v2_projection_subagents
      (subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
      VALUES ('active',${threadId},'node','codex',${child},'app_owned','running',${started},${started},
        '{"projectTaskThreadId":"active-card","model":"standard"}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs
      (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES ('waiting',${child},1,'codex','waiting',${started},'{"delegatedTaskId":"active"}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_nodes
      (node_id,thread_id,run_id,root_node_id,kind,status,payload_json)
      VALUES ('input',${child},'waiting','input','root_turn','waiting','{}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests
      (runtime_request_id,thread_id,node_id,kind,status,created_at,payload_json)
      VALUES ('ask',${child},'input','user_input','pending',${started},'{}')`;
    const board = gate.taskBoard({
      projectId,
      rootThreadId: threadId,
      closedOffset: 0,
      activityTaskId: "task:active-card",
    });
    assert.equal((yield* board).activity?.members[0]?.waitingFor, "answer");
    yield* sql`UPDATE orchestration_v2_projection_runtime_requests SET status='resolved' WHERE runtime_request_id='ask'`;
    const active = (yield* board).activity!.members[0]!;
    assert.isUndefined(active.waitingFor);
    assert.deepEqual(active.estimate, { sampleCount: 3, medianDurationMs: 7000 });
  }).pipe(Effect.provide(testLayer([]))),
);

it.effect("recovers an interrupted group and does not create an owner for a failed card", () => {
  const dispatched: ModelSelection[] = [];
  return Effect.gen(function* () {
    const gate = yield* CoreProjects;
    const sql = yield* SqlClient.SqlClient;
    const first = command("failed-card");
    const second = { ...command("waiting-partner"), title: "Check evidence" };
    const request = gate.requestBatch(projectId, [{ cmd: first }, { cmd: second }], catalog);
    const work = yield* request.pipe(Effect.result, Effect.forkScoped);
    yield* waiting(gate);
    yield* sql`UPDATE core_dispatch SET state='accepted',picked_json=${JSON.stringify(recommendation)} WHERE batch_id=${first.commandId}`;
    yield* sql`UPDATE core_dispatch SET picked_json='{}' WHERE id=${first.commandId}`;
    yield* gate.restore;
    assert.equal((yield* Fiber.join(work))._tag, "Failure");
    yield* gate.restore;
    yield* TestClock.adjust(10000);
    assert.isEmpty(dispatched);
    const rows = yield* sql<{
      state: string;
    }>`SELECT state FROM core_dispatch WHERE batch_id=${first.commandId}`;
    assert.deepEqual(
      rows.map((row) => row.state),
      ["failed", "failed"],
    );
  }).pipe(Effect.provide(testLayer(dispatched)));
});

it.effect("shares a durable result across retries when another waiter disconnects", () => {
  const dispatched: ModelSelection[] = [];
  return Effect.gen(function* () {
    const gate = yield* CoreProjects;
    const cmd = command("same-request");
    const request = gate.request(projectId, cmd, catalog);
    const active = yield* request.pipe(Effect.forkScoped);
    yield* waiting(gate);
    const disconnected = yield* request.pipe(Effect.forkScoped);
    const retry = yield* request.pipe(Effect.forkScoped);
    yield* TestClock.adjust(0);
    yield* Fiber.interrupt(disconnected);
    yield* gate.decide({ threadId, id: cmd.commandId, action: "accept" });
    assert.equal(yield* Fiber.join(active), taskId);
    assert.equal(yield* Fiber.join(retry), taskId);
    assert.equal(yield* request, taskId);
    assert.deepStrictEqual(dispatched, [recommendation]);
  }).pipe(Effect.provide(testLayer(dispatched)));
});

it.effect(
  "starts one immediate job once, honoring model availability and a project delay override",
  () => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const gate = yield* CoreProjects;
      const settings = yield* ServerSettingsService;
      yield* settings.updateSettings({ coreImmediateDispatch: true });
      const start = gate.request(projectId, command("start"), catalog);
      assert.equal(yield* start, taskId);
      assert.equal(yield* start, taskId);
      const invalid = { ...command("stale"), modelSelection: { instanceId, model: "removed" } };
      const failure = yield* Effect.flip(gate.request(projectId, invalid, catalog));
      assert.include(failure.message, "模型");
      assert.deepStrictEqual(dispatched, [recommendation]);
      yield* settings.updateSettings({
        projectCoordinators: { [projectId]: { confirmationSeconds: 20 } },
      });
      const delayed = yield* gate
        .request(projectId, command("delayed"), catalog)
        .pipe(Effect.forkScoped);
      yield* waiting(gate);
      yield* TestClock.adjust(19_999);
      assert.lengthOf(dispatched, 1);
      yield* TestClock.adjust(1);
      assert.equal(yield* Fiber.join(delayed), taskId);
      assert.deepStrictEqual(dispatched, [recommendation, recommendation]);
    }).pipe(Effect.provide(testLayer(dispatched)));
  },
);

it.effect.each(["project", "environment"] as const)(
  "starts a batch once without a confirmation card when immediate dispatch is enabled for the %s",
  (scope) => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const gate = yield* CoreProjects;
      yield* (yield* ServerSettingsService).updateSettings(
        scope === "project"
          ? { projectCoordinators: { [projectId]: { immediateDispatch: true } } }
          : { coreImmediateDispatch: true },
      );
      const batch = [
        { cmd: command("fast") },
        { cmd: command("second"), routing: { independent: true } },
      ];
      const pending = yield* gate.requestBatch(projectId, batch, catalog).pipe(Effect.forkScoped);
      yield* TestClock.adjust(0);
      assert.deepStrictEqual(dispatched, [recommendation, recommendation]);
      const completed = yield* Fiber.join(pending);
      assert.equal(completed.taskId, taskId);
      assert.deepStrictEqual(yield* gate.requestBatch(projectId, batch, catalog), completed);
      assert.lengthOf(dispatched, 2);
      assert.deepStrictEqual(yield* gate.watch(threadId).pipe(Stream.runHead), Option.some([]));
    }).pipe(Effect.provide(testLayer(dispatched)));
  },
);

it.effect.each([
  { defaultSeconds: 10, projectSeconds: undefined },
  { defaultSeconds: 20, projectSeconds: undefined },
  { defaultSeconds: 20, projectSeconds: 30 },
] as const)(
  "starts the configured timer without opening a project and dispatches only once ($defaultSeconds / $projectSeconds)",
  ({ defaultSeconds, projectSeconds }) => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const gate = yield* CoreProjects,
        cmd = command("timeout");
      const result = yield* gate.request(projectId, cmd, catalog).pipe(Effect.forkScoped);
      yield* waiting(gate);
      assert.equal(dispatched.length, 0);
      const shown = { threadId, id: cmd.commandId, action: "shown" } as const;
      yield* TestClock.adjust((projectSeconds ?? defaultSeconds) * 1000 - 1);
      assert.equal(dispatched.length, 0);
      yield* TestClock.adjust(1);
      assert.equal(yield* Fiber.join(result), taskId);
      yield* gate.decide({ ...shown, action: "choose", selection: alternate });
      assert.equal(yield* gate.request(projectId, cmd, catalog), taskId);
      assert.deepStrictEqual(dispatched, [recommendation]);
    }).pipe(Effect.provide(testLayer(dispatched, defaultSeconds, projectSeconds)));
  },
);
it.effect(
  "rejects a forged model and gives the first valid override precedence over a late cancellation",
  () => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const gate = yield* CoreProjects,
        cmd = command("choose");
      const response = yield* gate.request(projectId, cmd, catalog).pipe(Effect.forkScoped);
      yield* waiting(gate);
      const target = { threadId, id: cmd.commandId };
      assert.equal(
        (yield* gate
          .decide({ ...target, action: "choose", selection: { instanceId, model: "unavailable" } })
          .pipe(Effect.result))._tag,
        "Failure",
      );
      yield* gate.decide({ ...target, action: "choose", selection: alternate });
      const cancellation = yield* Effect.flip(gate.decide({ ...target, action: "cancel" }));
      assert.equal(cancellation.message, "这张派单已确认，取消未生效。");
      assert.equal(yield* Fiber.join(response), taskId);
      assert.deepStrictEqual(dispatched, [alternate]);
    }).pipe(Effect.provide(testLayer(dispatched)));
  },
);
it.effect("retains a cancellation across retries and never launches a cancelled child", () => {
  const dispatched: ModelSelection[] = [];
  return Effect.gen(function* () {
    const gate = yield* CoreProjects,
      cmd = command("cancel");
    const response = yield* gate
      .request(projectId, cmd, catalog)
      .pipe(Effect.result, Effect.forkScoped);
    yield* waiting(gate);
    yield* gate.decide({ threadId, id: cmd.commandId, action: "shown" });
    yield* gate.decide({ threadId, id: cmd.commandId, action: "cancel" });
    yield* TestClock.adjust(12_000);
    assert.equal((yield* Fiber.join(response))._tag, "Failure");
    assert.equal((yield* Effect.result(gate.request(projectId, cmd, catalog)))._tag, "Failure");
    assert.deepStrictEqual(dispatched, []);
  }).pipe(Effect.provide(testLayer(dispatched)));
});
it.effect(
  "a manual cancellation never accepts an expired pending card; its sibling timer still wins once",
  () => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const gate = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const a = command("cancel-before-timer-lock");
      const b = { ...command("sibling-timer-wins"), modelSelection: alternate };
      const aResult = yield* gate
        .request(projectId, a, catalog)
        .pipe(Effect.result, Effect.forkScoped);
      const bResult = yield* gate.request(projectId, b, catalog).pipe(Effect.forkScoped);
      yield* gate.watch(threadId).pipe(
        Stream.filter((cards) => cards.length === 2),
        Stream.runHead,
      );

      // Reproduce an elapsed deadline before the sleeping timer fiber has acquired the card lock.
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE core_dispatch SET deadline=${now - 1} WHERE id=${a.commandId}`;
      const cancelA = { id: a.commandId, threadId, action: "cancel" } as const;
      yield* gate.decide(cancelA);
      yield* gate.decide(cancelA);
      assert.equal((yield* Fiber.join(aResult))._tag, "Failure");
      assert.deepStrictEqual(dispatched, []);
      const remaining = Option.getOrThrow(yield* waiting(gate));
      assert.deepStrictEqual(
        remaining.map((card) => card.id),
        [b.commandId],
      );

      yield* TestClock.adjust(10_000);
      assert.equal(yield* Fiber.join(bResult), taskId);
      const cancelB = { id: b.commandId, threadId, action: "cancel" } as const;
      assert.equal(
        (yield* Effect.flip(gate.decide(cancelB))).message,
        "这张派单已确认，取消未生效。",
      );
      yield* gate.decide(cancelA);
      assert.deepStrictEqual(dispatched, [alternate]);
    }).pipe(Effect.provide(testLayer(dispatched)));
  },
);

it.effect.each([
  { state: "accepted", message: "这张派单已确认，取消未生效。" },
  { state: "failed", message: "这张派单已标记为失败，无需取消。" },
] as const)(
  "does not change a persisted $state decision on manual cancel",
  ({ state, message }) => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const gate = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const id = command("terminal-cancel-feedback").commandId;
      yield* sql`INSERT INTO core_dispatch(id,thread_id,project_id,command_json,choices_json,state,created)
      VALUES(${id},${threadId},${projectId},'{}','[]',${state},0)`;
      const error = yield* Effect.flip(gate.decide({ id, threadId, action: "cancel" }));
      assert.equal(error.message, message);
      const rows = yield* sql<{ state: string }>`SELECT state FROM core_dispatch WHERE id=${id}`;
      assert.equal(rows[0]?.state, state);
      assert.deepStrictEqual(dispatched, []);
    }).pipe(Effect.provide(testLayer(dispatched)));
  },
);

it.effect("restores a persisted accepted choice and releases a retried caller", () => {
  const dispatched: ModelSelection[] = [];
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient,
      gate = yield* CoreProjects,
      cmd = command("restore");
    const invalid = command("invalid-choice");
    const pending = command("invalid-pending");
    yield* sql`INSERT INTO core_dispatch(id,thread_id,project_id,command_json,choices_json,state,created) VALUES(${pending.commandId},${threadId},${projectId},${JSON.stringify(pending)},'{}','pending',0)`;
    yield* sql`INSERT INTO core_dispatch(id,thread_id,project_id,command_json,choices_json,state,picked_json,created) VALUES(${invalid.commandId},${threadId},${projectId},${JSON.stringify(invalid)},${JSON.stringify([recommendation, alternate])},'accepted','{}',0)`;
    yield* sql`INSERT INTO core_dispatch(id,thread_id,project_id,command_json,choices_json,state,picked_json,created) VALUES(${cmd.commandId},${threadId},${projectId},${JSON.stringify(cmd)},${JSON.stringify([recommendation, alternate])},'accepted',${JSON.stringify(alternate)},0)`;
    yield* gate.restore;
    yield* gate.restore;
    assert.equal(yield* gate.request(projectId, cmd, catalog), taskId);
    assert.isTrue(yield* Effect.isFailure(gate.request(projectId, invalid, catalog)));
    assert.deepStrictEqual(yield* gate.watch(threadId).pipe(Stream.runHead), Option.some([]));
    assert.isTrue(yield* Effect.isFailure(gate.request(projectId, pending, catalog)));
    assert.deepStrictEqual(dispatched, [alternate]);
  }).pipe(Effect.provide(testLayer(dispatched)));
});

it.effect.each(["hidden", "reasoning-removed"] as const)(
  "rechecks a saved choice before executing (%s)",
  (change) => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient,
        gate = yield* CoreProjects,
        settings = yield* ServerSettingsService;
      const cmd = command("changed-catalog");
      const selection =
        change === "hidden"
          ? alternate
          : { ...alternate, options: [{ id: "reasoningEffort", value: "high" }] };
      if (change === "hidden")
        yield* settings.updateSettings({
          providerModelPreferences: {
            [instanceId]: { hiddenModels: [alternate.model], modelOrder: [] },
          },
        });
      yield* sql`INSERT INTO core_dispatch(id,thread_id,project_id,command_json,choices_json,state,picked_json,created) VALUES(${cmd.commandId},${threadId},${projectId},${JSON.stringify(cmd)},${JSON.stringify([selection])},'accepted',${JSON.stringify(selection)},0)`;
      yield* gate.restore;
      const [row] = yield* sql<{
        state: string;
      }>`SELECT state FROM core_dispatch WHERE id=${cmd.commandId}`;
      assert.equal(row?.state, "failed");
      assert.deepStrictEqual(dispatched, []);
    }).pipe(Effect.provide(testLayer(dispatched)));
  },
);
it.effect("opens a new project with a visible available model when its default is stale", () => {
  const dispatched: ModelSelection[] = [];
  const fresh = ProjectId.make("project:fresh");
  return Effect.gen(function* () {
    const gate = yield* CoreProjects,
      settings = yield* ServerSettingsService;
    yield* settings.updateSettings({
      defaultModelSelection: recommendation,
      providerModelPreferences: {
        [instanceId]: { hiddenModels: [recommendation.model], modelOrder: [] },
      },
    });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO orchestration_events(event_id,aggregate_kind,stream_id,stream_version,event_type,occurred_at,command_id,
      actor_kind,payload_json,metadata_json,application_event_version)
      VALUES ('fresh-create','project',${fresh},1,'project.created','2026-01-01T00:00:00Z','fresh-create','server',
      '{"initialInstructions":"Cite each source and its page."}','{}',2)`;
    yield* gate.open(fresh, { instanceId, model: "removed" });
    assert.equal(
      (yield* settings.getSettings).projectCoordinators[fresh]?.instructions,
      "Cite each source and its page.",
    );
    yield* settings.updateSettings({ projectCoordinators: { [fresh]: { instructions: "" } } });
    yield* gate.initializeMissing;
    assert.equal((yield* settings.getSettings).projectCoordinators[fresh]?.instructions, "");
    assert.deepStrictEqual(dispatched, [alternate]);
  }).pipe(
    Effect.provide(
      testLayer(dispatched, 10, undefined, {
        project: { id: fresh, archivedAt: null },
        root: null,
        restores: [],
      }),
    ),
  );
});
it.effect(
  "initializes the main conversation for historical projects before any agent signs in",
  () => {
    const dispatched: ModelSelection[] = [];
    const fresh = ProjectId.make("project:offline");
    return Effect.gen(function* () {
      const gate = yield* CoreProjects;
      const settings = yield* ServerSettingsService;
      const selected = { ...alternate, options: [{ id: "reasoningEffort", value: "high" }] };
      yield* settings.updateSettings({ defaultModelSelection: selected });
      yield* gate.initializeMissing;
      yield* gate.initializeMissing;
      const id = (yield* settings.getSettings).projectCoordinators[fresh]?.rootThreadId;
      assert.deepStrictEqual(dispatched, [selected]);
      assert.equal(id, coreProjectMainThreadId(fresh));
    }).pipe(
      Effect.provide(
        testLayer(dispatched, 10, undefined, {
          project: { id: fresh, archivedAt: null },
          root: null,
          restores: [],
          offline: true,
        }),
      ),
    );
  },
);
it.effect("distinguishes a removed project from a broken main thread binding", () =>
  Effect.gen(function* () {
    const service = yield* CoreProjects;
    const failure = yield* Effect.flip(service.open(projectId));
    assert.equal(failure.reason, "project-not-found");
  }).pipe(Effect.provide(testLayer([]))),
);

it.effect.each(["active", "archived-root", "archived-project", "missing", "moved"] as const)(
  "opens only the saved project's own live conversation (%s)",
  (scenario) => {
    const restores: ThreadId[] = [];
    return Effect.gen(function* () {
      const service = yield* CoreProjects;
      const result = yield* Effect.result(service.open(projectId));
      if (scenario === "active" || scenario === "archived-root") {
        assert.equal(result._tag, "Success");
        assert.equal(yield* service.open(projectId), threadId);
        assert.deepStrictEqual(restores, scenario === "archived-root" ? [threadId] : []);
      } else {
        assert.equal(result._tag, "Failure");
        if (result._tag === "Failure") assert.isUndefined(result.failure.reason);
        assert.deepStrictEqual(restores, []);
      }
    }).pipe(
      Effect.provide(
        testLayer([], 10, undefined, {
          project: {
            id: projectId,
            archivedAt: scenario === "archived-project" ? "2026-11-20T00:00:00.000Z" : null,
          },
          root:
            scenario === "missing"
              ? null
              : {
                  id: threadId,
                  projectId: scenario === "moved" ? ProjectId.make("other") : projectId,
                  archivedAt: scenario === "archived-root" ? DateTime.makeUnsafe(1000) : null,
                  deletedAt: null,
                },
          restores,
        }),
      ),
    );
  },
);

it.effect("refuses a memory listing or lookup for another project's binding", () =>
  Effect.gen(function* () {
    const core = yield* CoreProjects;
    const otherRoot = ThreadId.make("thread:other-root");
    for (const target of [
      { projectId, rootThreadId: otherRoot },
      { projectId: ProjectId.make("other-project"), rootThreadId: threadId },
    ]) {
      const list = yield* Effect.result(
        core.searchMemory({ ...target, query: "", filter: "all", offset: 0 }),
      );
      const detail = yield* Effect.result(
        core.lookupMemory({ ...target, source: threadId, id: "r/other" }),
      );
      assert.equal(list._tag, "Failure");
      assert.equal(detail._tag, "Failure");
    }
  }).pipe(Effect.provide(testLayer([]))),
);

it.effect("remembers only exact project decisions from the latest human message, once", () =>
  Effect.gen(function* () {
    const gate = yield* CoreProjects;
    const sql = yield* SqlClient.SqlClient;
    const current = yield* ServerSettingsService;
    const t = "2026-01-10T00:00:00Z";
    yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES(${projectId},'test','/work','[]',${t},${t})`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES(${threadId},${projectId},'main','codex','full-access','default',${t},${t},'{}')`;
    for (const [id, actor, text] of [
      ["old", "user", "旧要求"],
      ["recent", "user", "导出文件一律使用 PDF。"],
      ["worker", "agent", "worker-only text"],
    ]) {
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
        VALUES(${id!},${threadId},'user',0,${t},${t},${JSON.stringify({ text, createdBy: actor, creationSource: actor === "user" ? "web" : "mcp" })})`;
    }
    yield* gate.remember(projectId, threadId, "导出文件一律使用 PDF");
    yield* gate.remember(projectId, threadId, "导出文件一律使用 PDF");
    assert.equal(
      Object.keys((yield* current.getSettings).projectCoordinators[projectId]!.decisions!).length,
      1,
    );
    const decision = Object.values(
      (yield* current.getSettings).projectCoordinators[projectId]!.decisions!,
    )[0]!;
    assert.equal(decision.sourceMessageId, "recent");
    yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
        VALUES('mobile',${threadId},'user',0,${t},${t},${JSON.stringify({ text: "移动端也要追踪出处", createdBy: "user", creationSource: "mobile" })})`;
    yield* gate.remember(projectId, threadId, "移动端也要追踪出处");
    const decisions = Object.values(
      (yield* current.getSettings).projectCoordinators[projectId]!.decisions!,
    );
    assert.equal(decisions[1]?.sourceMessageId, "mobile");
    yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
      VALUES('auto',${threadId},'user',0,${t},${t},${JSON.stringify({ text: "自动任务说明", createdBy: "user", creationSource: "server", scheduledTaskId: "auto" })})`;
    assert.isTrue(yield* Effect.isFailure(gate.remember(projectId, threadId, "自动任务说明")));
    const target = { projectId, rootThreadId: threadId };
    const listed = yield* gate.searchMemory({
      ...target,
      filter: "decision",
      query: "移动端",
      offset: 0,
    });
    assert.equal(listed.total, 1);
    const lookup = { ...target, source: threadId, id: listed.entries[0]!.id };
    const quote = yield* gate.lookupMemory(lookup);
    assert.equal(quote?.sourceMessageId, "mobile");
    assert.equal(quote?.sourceKind, "quote");
    yield* current.updateSettings({
      projectCoordinators: { [projectId]: { decisionReviews: { [lookup.id]: { paused: true } } } },
    });
    assert.isTrue(
      yield* Effect.isFailure(gate.remember(projectId, threadId, "移动端也要追踪出处")),
    );
    assert.equal((yield* gate.lookupMemory(lookup))?.decision?.state, "paused");
    yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json=json_set(payload_json,'$.text','已修改') WHERE message_id='mobile'`;
    const replaced = yield* gate.lookupMemory(lookup);
    assert.equal(replaced?.sourceKind, "missing");
    assert.isUndefined(replaced?.sourceMessageId);
    assert.equal(replaced?.text, "移动端也要追踪出处");
    for (const q of ["旧要求", "worker-only text", "推测出来的要求"])
      assert.isTrue(yield* Effect.isFailure(gate.remember(projectId, threadId, q)));
    assert.isTrue(
      yield* Effect.isFailure(
        gate.remember(ProjectId.make("unrelated"), threadId, "导出文件一律使用 PDF"),
      ),
    );
  }).pipe(
    Effect.provide(
      testLayer([], 10, undefined, {
        project: { id: projectId, archivedAt: null },
        root: { id: threadId, projectId, deletedAt: null, archivedAt: null },
        restores: [],
      }),
    ),
  ),
);

it.effect("keeps a new task open until the current results of all its workers are accepted", () =>
  Effect.gen(function* () {
    const core = yield* CoreProjects;
    const sql = yield* SqlClient.SqlClient;
    const settings = yield* ServerSettingsService;
    const at = "2026-10-03T10:00:00.000Z";
    const key = "project-task:v2:review";
    const input = { projectId, rootThreadId: threadId, closedOffset: 0 };
    const delivery = "Evidence ".repeat(40);
    const add = (
      id: string,
      worker: string,
      stage: string,
    ) => sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,completed_at,payload_json,report_revision)
        VALUES (${id},${threadId},'node','codex',${worker},'app_owned','completed',${at},${at},${at},
          ${JSON.stringify({ projectTaskThreadId: key, projectTaskTitle: "Two-page deck", stageTitle: stage, result: delivery + id })},
          ${projectDeliveryRevision(id, ThreadId.make(worker), delivery + id)})`;
    yield* add("research", "research", "Sources");
    yield* add("design", "design", "Layout");
    const review = (
      assignment: string,
      outcome: "accepted" | "needs_work",
      worker = assignment,
    ) => {
      const id = projectReportId(assignment);
      const revision = projectDeliveryRevision(
        assignment,
        ThreadId.make(worker),
        delivery + assignment,
      )!;
      return settings.updateSettings({
        projectCoordinators: {
          [projectId]: {
            reportReviews: { [id]: { revision, outcome, note: "Checked" } },
          },
        },
      });
    };
    assert.deepInclude((yield* core.taskBoard(input)).open[0], {
      state: "open",
      reviewStatus: "pending",
      executing: false,
    });
    yield* review("research", "needs_work");
    yield* add("research-tables", "research", "Tables");
    yield* review("research-tables", "accepted", "research");
    yield* review("design", "accepted");
    const task = (yield* core.taskBoard(input)).open[0]!;
    assert.equal(task.members.length, 2);
    assert.equal(task.reviewStatus, "needs_work");
    yield* settings.updateSettings({
      projectCoordinators: {
        [projectId]: {
          taskDispositions: {
            [task.revision]: { snoozedUntil: (yield* Clock.currentTimeMillis) + 60_000 },
          },
        },
      },
    });
    assert.equal((yield* core.taskBoard(input)).open[0]?.state, "snoozed");
    const later = yield* core.taskBoard({ ...input, timeline: true });
    assert.equal(later.tasks?.[0]?.dispositionKey, task.revision);
    assert.equal(later.tasks?.[0]?.status, "snoozed");
    assert.equal(later.nextWakeAt, (yield* Clock.currentTimeMillis) + 60_000);
    yield* TestClock.adjust("1 minute");
    assert.equal((yield* core.taskBoard({ ...input, timeline: true })).tasks?.[0]?.status, "open");
    assert.deepInclude((yield* core.taskBoard(input)).open[0], {
      state: "attention",
      reviewStatus: "needs_work",
    });
    yield* review("research", "accepted");
    assert.deepInclude((yield* core.taskBoard(input)).closed[0], {
      state: "completed",
      reviewStatus: "accepted",
    });
    const ongoing = {
      ...input,
      includeDiscussions: true,
      activityProgressOnly: true,
      activityTaskId: "task:" + key,
    };
    const accepted = (yield* core.taskBoard(ongoing)).closed[0]!;
    assert.deepInclude(accepted, { state: "completed", reviewStatus: "accepted" });
    const revise = "revision";
    const revision = projectDeliveryRevision(revise, ThreadId.make("design"), delivery + revise)!;
    yield* add(revise, "design", "Layout");
    yield* sql`UPDATE orchestration_v2_projection_subagents SET
      payload_json=json_set(payload_json,'$.createdBy','user','$.followupToAssignmentId','design','$.prompt','One more question')
      WHERE subagent_id=${revise}`;
    const followup = (yield* core.taskBoard(ongoing)).closed[0]!;
    assert.equal(followup.revision, accepted.revision);
    assert.equal(followup.members.length, 2);
    assert.equal(followup.reviewStatus, "accepted");
    const submission = projectReportId(revise);
    yield* settings.updateSettings({
      projectCoordinators: { [projectId]: { taskSubmissions: { [submission]: revision } } },
    });
    assert.equal((yield* core.taskBoard(ongoing)).open[0]?.reviewStatus, "pending");
    yield* review(revise, "accepted", "design");
    const checked = (yield* core.taskBoard(ongoing)).closed[0]!;
    assert.equal(checked.reviewStatus, "accepted");
    assert.equal(checked.members.length, 2);
    yield* settings.updateSettings({
      projectCoordinators: { [projectId]: { taskDispositions: { [checked.revision]: "closed" } } },
    });
    assert.equal((yield* core.taskBoard(ongoing)).closed[0]?.state, "closed");
    yield* settings.updateSettings({
      projectCoordinators: { [projectId]: { taskDispositions: { [checked.revision]: "open" } } },
    });
    assert.equal((yield* core.taskBoard(ongoing)).open[0]?.state, "open");
    const timeline = () => core.taskBoard({ ...ongoing, timeline: true });
    assert.equal((yield* timeline()).selectedCard?.status, "open");
    yield* core.taskManage({ ...ongoing, action: "complete_task", cardId: ongoing.activityTaskId });
    assert.equal((yield* timeline()).selectedCard?.status, "completed");
    yield* sql`INSERT INTO orchestration_v2_projection_runs
      (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES ('review-goal',${threadId},1,'codex','completed',${at},'{"projectGoalAtStart":"Publish"}')`;
    yield* sql`UPDATE orchestration_v2_projection_subagents SET run_id='review-goal' WHERE subagent_id='design'`;
    yield* sql`INSERT INTO orchestration_v2_projection_subagents
      (subagent_id,thread_id,parent_node_id,provider,origin,status,started_at,updated_at,payload_json)
      VALUES ('other',${threadId},'node','codex','app_owned','running',${at},${at},'{"projectTaskThreadId":"unrelated"}')`;
    const reviews = (yield* settings.getSettings).projectCoordinators[projectId]?.reportReviews;
    assert.isTrue(yield* goalDeliveriesAccepted(threadId, "Publish", reviews));
    yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.result',${delivery + "design edited"}), report_revision=${projectDeliveryRevision("design", ThreadId.make("design"), delivery + "design edited")} WHERE subagent_id='design'`;
    assert.isFalse(yield* goalDeliveriesAccepted(threadId, "Publish", reviews));
    assert.deepInclude(
      (yield* core.taskBoard(input)).open.find((row) => row.id === task.id),
      {
        state: "open",
        reviewStatus: "pending",
      },
    );
  }).pipe(Effect.provide(testLayer([]))),
);

it.effect("keeps workers, result wakes and retries on their original project task", () =>
  Effect.gen(function* () {
    const core = yield* CoreProjects;
    const sql = yield* SqlClient.SqlClient;
    const at = "2026-10-03T10:00:00.000Z";
    const input = { projectId, rootThreadId: threadId, closedOffset: 0 };
    for (const [ordinal, run, title, parent] of [
      [1, "first", "Prepare the release", null],
      [2, "other", "Check the documentation", null],
      [3, "wake", "Returned result", "first"],
    ] as const) {
      const message = "input-" + run;
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES (${run},${threadId},${ordinal},'codex','completed',${at},${at},${JSON.stringify({ userMessageId: message })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${message},${threadId},${run},'user',0,${at},${at},${JSON.stringify(
          parent
            ? {
                text: title,
                createdBy: "agent",
                creationSource: "server",
                delegatedCompletion: { parentRunId: parent, taskIds: ["a"], generation: 1 },
              }
            : { text: title, createdBy: "user" },
        )})`;
    }
    for (const [id, run, owner, status] of [
      ["a", "first", "editor", "completed"],
      ["b", "wake", "reviewer", "running"],
      ["c", "other", "editor", "completed"],
    ]) {
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES (${id!},${threadId},${run!},'node','codex',${owner!},'app_owned',${status!},${at},${at},${JSON.stringify({ projectTaskThreadId: run === "other" ? "other" : "first", projectTaskTitle: run === "other" ? "Check the documentation" : "Prepare the release" })})`;
    }
    yield* sql`INSERT INTO orchestration_v2_projection_turn_items
      (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
      VALUES ('wake-check',${threadId},'wake','root',1,'assistant_message','completed',${at},
        '{"phase":"commentary","text":"Reviewing the returned result"}')`;
    yield* recordUsage(threadId, "first", [35, "missing"]);
    yield* recordUsage(threadId, "wake", [10, "partial"]);
    yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.afterTaskId','a')
      WHERE subagent_id='b'`;
    const detail = (yield* core.taskBoard({ ...input, activityTaskId: "task:first" })).activity!;
    assert.deepInclude(
      detail.members.find((m) => m.id === "b"),
      { afterTaskId: NodeId.make("a"), startedAt: at },
    );
    assert.deepEqual(detail.dispatches!.find((round) => round.memberId === "b")?.sources, [
      {
        memberId: NodeId.make("a"),
        files: [],
      },
    ]);
    assert.deepInclude(detail.usage![0], {
      role: "boss",
      memberId: null,
      model: "actual",
      shared: false,
      inputTokens: 56,
      outputTokens: 2,
      turns: 4,
      incomplete: 2,
    });
    yield* sql`UPDATE orchestration_v2_projection_subagents SET run_id='first' WHERE subagent_id='c'`;
    const shared = (yield* core.taskBoard({ ...input, activityTaskId: "task:first" })).activity!
      .usage!;
    assert.deepInclude(
      shared.find((row) => row.shared),
      { inputTokens: 35, outputTokens: 1, turns: 2, incomplete: 1 },
    );
    assert.deepInclude(
      shared.find((row) => !row.shared),
      { inputTokens: 21, outputTokens: 1, turns: 2, incomplete: 1 },
    );
    yield* sql`UPDATE orchestration_v2_projection_subagents SET run_id='other' WHERE subagent_id='c'`;
    const stageUpdate = (yield* core.taskBoard({
      ...input,
      activityTaskId: "task:first",
    })).activity?.entries.find((entry) => entry.sourceId === "wake-check");
    assert.deepInclude(stageUpdate, {
      kind: "managerUpdate",
      actorRole: "boss",
      memberId: NodeId.make("a"),
    });
    assert.isUndefined(stageUpdate?.recipientRole);
    const board = yield* core.taskBoard(input);
    assert.deepEqual(
      board.open.map((task) => [task.number, task.title, task.members.map((m) => String(m.id))]),
      [[1, "Prepare the release", ["a", "b"]]],
    );
    assert.deepEqual(
      board.closed.map((task) => [task.number, String(task.members[0]?.id)]),
      [[2, "c"]],
    );
    yield* sql`UPDATE orchestration_v2_projection_subagents SET status='failed' WHERE subagent_id='b'`;
    assert.equal((yield* core.taskBoard(input)).open[0]?.state, "attention");
    yield* sql`INSERT INTO orchestration_v2_projection_subagents
      (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
      VALUES ('retry',${threadId},'wake','node','codex','reviewer','app_owned','completed',${at},${at},'{"projectTaskThreadId":"first"}')`;
    assert.equal((yield* core.taskBoard(input)).closedTotal, 2);
    assert.deepEqual(
      (yield* core.taskBoard(input)).closed
        .find((task) => task.number === 1)
        ?.members.map((m) => m.id),
      ["a", "retry"],
    );
    assert.deepEqual(
      (yield* core.taskBoard({ ...input, closedOffset: 1 })).closed.map((t) => t.number),
      [1],
    );
    assert.isTrue(
      yield* Effect.isFailure(core.taskBoard({ ...input, rootThreadId: ThreadId.make("other") })),
    );
    const settings = yield* ServerSettingsService;
    yield* settings.updateSettings({
      projectCoordinators: {
        [projectId]: {
          taskDispositions: { retry: { snoozedUntil: (yield* Clock.currentTimeMillis) + 60000 } },
        },
      },
    });
    assert.equal((yield* core.taskBoard(input)).open[0]?.state, "snoozed");
    yield* TestClock.adjust("1 minute");
    assert.equal((yield* core.taskBoard(input)).open[0]?.state, "open");
    yield* settings.updateSettings({
      projectCoordinators: { [projectId]: { taskDispositions: { retry: "closed" } } },
    });
    yield* settings.updateSettings({
      projectCoordinators: { [projectId]: { taskDispositions: { retry: "deleted" } } },
    });
    const afterDelete = yield* core.taskBoard({ ...input, activityTaskId: "task:first" });
    assert.isFalse(
      [...afterDelete.open, ...afterDelete.closed].some((task) => task.id === "task:first"),
    );
    assert.equal(afterDelete.closedTotal, 1);
    assert.isNull(afterDelete.activity);
    yield* settings.updateSettings({
      projectCoordinators: { [projectId]: { taskDispositions: { retry: "closed" } } },
    });
    yield* sql`INSERT INTO orchestration_v2_projection_messages
      (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES ('report',${threadId},'wake','assistant',0,${at},${at},'{"text":"Ready for review"}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs
      (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES ('followup',${threadId},4,'codex','running',${at},'{"userMessageId":"reply"}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_messages
      (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES ('reply',${threadId},'followup','user',0,${at},${at},${JSON.stringify({ text: "Check once more", createdBy: "user", context: { records: [{ kind: "response", citation: { threadId, messageId: "report" } }] } })})`;
    const continued = yield* core.taskBoard(input);
    assert.equal(continued.open[0]?.number, 1);
    assert.equal(continued.open[0]?.revision, "retry");
    assert.equal(continued.closedTotal, 1);
    for (const [id, ordinal, status] of [
      ["draft", 5, "rolled_back"],
      ["new-request", 6, "completed"],
    ] as const) {
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES (${id},${threadId},${ordinal},'codex',${status},${at},'{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${"input-" + id},${threadId},${id},'user',0,${at},${at},'{"text":"Another task"}')`;
    }
    yield* sql`INSERT INTO orchestration_v2_projection_subagents
      (subagent_id,thread_id,run_id,parent_node_id,provider,origin,status,started_at,updated_at,payload_json)
      VALUES ('internal-helper',${threadId},'new-request','node','codex','provider_native','completed',${at},${at},'{}')`;
    const fresh = yield* core.taskBoard(input);
    // Pure Q&A Boss runs without any dispatched subagents do not enter the project task list.
    assert.deepEqual(
      fresh.closed.map((task) => task.number),
      [2],
    );
    for (const run of ["first", "new-request"]) {
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,origin,status,started_at,updated_at,payload_json)
        VALUES (${"scoped-" + run},${threadId},${run},'node','codex','app_owned','completed',${at},${at},
          '{"projectTaskThreadId":"release-notes","projectTaskTitle":"Release notes","remoteChild":{"threadId":"remote-editor","environmentId":"other"}}')`;
    }
    const scoped = yield* core.taskBoard({ ...input, activityTaskId: "task:release-notes" });
    const offPage = yield* core.taskBoard({
      ...input,
      closedOffset: 20,
      activityTaskId: "task:release-notes",
    });
    assert.isEmpty(offPage.closed);
    assert.deepInclude(offPage.activityTask, { id: "task:release-notes", state: "completed" });
    assert.equal(scoped.closedTotal, 2);
    assert.equal(scoped.closed.find((task) => task.id === "task:release-notes")?.members.length, 1);
  }).pipe(Effect.provide(testLayer([]))),
);

const recordUsage = Effect.fn("test.recordUsage")(function* (
  thread: string,
  run: string,
  turns: readonly (number | "missing" | "partial" | "local")[],
) {
  const sql = yield* SqlClient.SqlClient;
  const attempt = "attempt:" + run;
  yield* sql`INSERT INTO orchestration_v2_projection_run_attempts
    (attempt_id,thread_id,run_id,attempt_ordinal,root_node_id,provider,provider_thread_id,status,payload_json)
    VALUES (${attempt},${thread},${run},1,'node','codex',${run},'completed','{}')`;
  for (const [index, count] of turns.entries()) {
    const turnTokenUsage =
      count === "missing"
        ? undefined
        : {
            usageScope: "main_agent",
            usageStatus: count === "partial" ? "partial" : "complete",
            hasSubagents: false,
            localCommand: count === "local",
            inputTokens: typeof count === "number" ? count : 11,
            outputTokens: count === "partial" ? undefined : 1,
            cachedInputTokens: 1,
            reasoningTokens: 1,
          };
    yield* sql`INSERT INTO orchestration_v2_projection_provider_turns
      (provider_turn_id,thread_id,provider_thread_id,node_id,run_attempt_id,ordinal,status,payload_json)
      VALUES (${attempt + ":" + index},${thread},${run},'node',${attempt},${index + 1},'completed',
        ${JSON.stringify({ model: "actual", turnTokenUsage, tokenUsage: { usedTokens: 99999 } })})`;
  }
});

it.effect.each(["direct", "managed"] as const)(
  "does not give a reused worker's unowned runs to its original task or stage (%s)",
  (tier) =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const time = (n: number) => `2026-12-01T09:${String(n).padStart(2, "0")}:00.000Z`;
      const parent = tier === "direct" ? threadId : ThreadId.make("manager:editor");
      if (tier === "managed") {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES (${parent},${projectId},'Manager','codex','approval-required','default',${time(0)},${time(16)},
          '{"lineage":{"coreTaskRole":"manager"},"forkedFrom":{"nodeId":"manager-assignment"}}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('manager-assignment',${threadId},'node','codex',${parent},'app_owned','completed',${time(0)},${time(16)},${time(16)},
          '{"title":"Manage editing","result":"Delivered"}')`;
      }
      yield* sql`INSERT INTO orchestration_v2_projection_threads
      (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES ('shared-worker',${projectId},'Editor','codex','approval-required','default',${time(0)},${time(16)},
        '{"forkedFrom":{"nodeId":"original"},"lineage":{"coreTaskRole":"worker"}}')`;
      for (const [id, task, at, stageTitle] of [
        ["original", "slides", 1, "Draft"],
        ["other", "paper", 6, "Write"],
        ["revision", "slides", 10, "Revise"],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES (${id},${parent},'node','codex','shared-worker','app_owned','completed',${time(at)},${time(at + 1)},${time(at + 1)},
          ${JSON.stringify({ projectTaskThreadId: task, stageTitle, title: stageTitle, result: id + " delivered" })})`;
      }
      for (const [ordinal, at, payload, question] of [
        [1, 2, {}, "First run"],
        [2, 3, {}, "Legacy single-owner continuation"],
        [3, 4, { projectTaskThreadId: "unrelated" }, "Other project task before reuse"],
        [4, 7, { delegatedTaskId: "other", projectTaskThreadId: "paper" }, "Paper run"],
        [5, 7, {}, "Unassigned after reuse"],
        [6, 11, { projectTaskThreadId: "slides" }, "Task known but stage ambiguous"],
        [7, 12, { delegatedTaskId: "revision" }, "Explicit revised stage"],
        [8, 13, { delegatedTaskId: "elsewhere" }, "Different assignment"],
        [9, 14, { projectTaskThreadId: "unrelated" }, "Other project task after reuse"],
      ] as const) {
        const run = `child-run:${ordinal}`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES (${run},'shared-worker',${ordinal},'codex','completed',${time(at)},${time(at)},${JSON.stringify(payload)})`;
        yield* recordUsage(
          "shared-worker",
          run,
          ordinal === 1 ? [ordinal, 10, "local"] : [ordinal],
        );
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES (${"question:" + ordinal},'shared-worker',${run},'node',${ordinal},'user_input_request','waiting',${time(at)},
          ${JSON.stringify({ startedAt: time(at), questions: [{ id: "q", question }] })})`;
      }
      const board = (activityTaskId: string) =>
        core.taskBoard({
          projectId,
          rootThreadId: threadId,
          closedOffset: 0,
          activityTaskId,
        });
      const selected = tier === "direct" ? "task:slides" : `manager:${parent}`;
      const questions = (activity: CoreTaskActivity) =>
        activity.entries
          .filter((entry) => entry.kind === "question")
          .map((entry) => [entry.text, entry.memberId]);
      const activityBoard = yield* board(selected);
      assert.equal(
        activityBoard.activity!.entries.find((entry) => entry.text === "First run")?.recipientRole,
        "user",
        "a pending question still prompts the user",
      );
      const expected = [
        ["First run", "original"],
        ["Legacy single-owner continuation", "original"],
        ...(tier === "managed" ? [["Paper run", "other"]] : []),
        ["Explicit revised stage", "revision"],
      ];
      assert.deepEqual(questions(activityBoard.activity!), expected);
      const usage = activityBoard.activity!.usage!;
      assert.deepInclude(
        usage.find((row) => row.memberId === "original"),
        {
          role: "worker",
          model: "actual",
          inputTokens: 13,
          outputTokens: 3,
          turns: 3,
          incomplete: 0,
        },
      );
      assert.deepInclude(
        usage.find((row) => row.memberId === "revision"),
        { inputTokens: 7, outputTokens: 1 },
      );
      assert.equal(
        usage.reduce((sum, row) => sum + (row.inputTokens ?? 0), 0),
        tier === "direct" ? 26 : 24,
      );
      if (tier === "direct") {
        assert.deepInclude(
          usage.find((row) => row.memberId === null),
          { role: "worker", inputTokens: 6 },
        );
        assert.deepInclude((yield* board("task:paper")).activity!.usage![0], {
          memberId: NodeId.make("other"),
          inputTokens: 4,
        });
        assert.deepEqual(questions((yield* board("task:paper")).activity!), [
          ["Paper run", "other"],
        ]);
      }
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at=${time(16)} WHERE thread_id='shared-worker'`;
      assert.deepEqual(questions((yield* board(selected)).activity!), expected);
      yield* sql`UPDATE orchestration_v2_projection_threads SET project_id='different-project' WHERE thread_id='shared-worker'`;
      const moved = yield* board(selected);
      assert.isNotNull(moved.activity, "the parent project still owns its task");
      assert.deepEqual(questions(moved.activity!), []);
      assert.deepEqual(moved.activity!.usage, []);
      if (tier === "direct") {
        const card = [...moved.open, ...moved.closed].find((task) => task.id === selected)!;
        assert.isTrue(
          card.members.every((member) => member.threadId === null && member.activeRunId == null),
        );
      }
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "keeps actual two-tier exchanges and the original dispatch goal when later entries appear on a new page",
  () =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const time = (minute: number) =>
        "2026-12-01T09:" + String(minute).padStart(2, "0") + ":00.000Z";
      const input = {
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: "task:child-B",
      };
      for (const [ordinal, id, when, body] of [
        [1, "origin", 0, { text: "Ship the report", createdBy: "user" }],
        [
          2,
          "wake",
          12,
          {
            text: "internal envelope",
            createdBy: "agent",
            delegatedCompletion: { parentRunId: "origin", taskIds: ["B", "C", "A"] },
          },
        ],
        [3, "other", 15, { text: "Separate request", createdBy: "user" }],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES (${id},${threadId},${ordinal},'codex','completed',${time(when)},${time(when + 1)},'{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${"m-" + id},${threadId},${id},'user',0,${time(when)},${time(when)},${JSON.stringify(body)})`;
      }
      for (const [id, start, end, job] of [
        ["A", 1, 11, "Draft the changes"],
        ["B", 2, 7, "Check the keyboard"],
        ["C", 3, 9, "Check contrast"],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES (${id},${threadId},'origin','root','codex',${"child-" + id},'app_owned',${id === "B" ? "running" : "completed"},${time(start)},${id === "B" ? null : time(end)},${time(start)},
                ${JSON.stringify({ title: id, projectTaskThreadId: "child-B", projectTaskTitle: "Ship the report", prompt: job, result: id + " report", model: "reviewer" })})`;
      }
      for (const [at, detail] of [
        [3, "Checked focus order"],
        [5, "Verified buttons"],
        [6, "Verified buttons"],
      ] as const)
        yield* sql`UPDATE orchestration_v2_projection_subagents SET updated_at=${time(at)},payload_json=json_set(payload_json,'$.progress',${detail}) WHERE subagent_id='B'`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('worker-note',${threadId},'origin','user',0,${time(3)},${time(3)},
          '{"text":"Checked focus order","createdBy":"agent","senderThreadId":"child-B"}')`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET status='completed',completed_at=${time(7)},updated_at=${time(14)} WHERE subagent_id='B'`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('question',${threadId},'origin','root',5,'user_input_request','completed',${time(6)},
          ${JSON.stringify({ startedAt: time(4), completedAt: time(6), questions: [{ id: "target", question: "Which build?" }], questionAnswer: { answers: { target: { answers: ["macOS"] } } } })})`;
      for (const [id, run, when, phase, text] of [
        ["plan", "origin", 4, "final_answer", "Three workers assigned"],
        ["progress", "origin", 6, "commentary", "Checking the first draft"],
        ["partial", "origin", 7, "partial_answer", "The outline is ready"],
        ["unrelated", "other", 17, "final_answer", "Unrelated conclusion"],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES (${id},${threadId},${run},'root',${when},'assistant_message','completed',${time(when)},
                ${JSON.stringify({ messageId: "reply-" + id, text, phase })})`;
      }
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('origin-error',${threadId},'origin','root',7,'error','failed',${time(6)},
          '{"failure":{"class":"unknown","message":"Main chat connection closed","code":null,"retryable":null}}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('delivery-note',${threadId},'origin','root',8,'dynamic_tool','completed',${time(6)},
          '{"toolName":"mcp__t3_code__send_to_user","output":{"structuredContent":{"sentMessage":"The appendix is ready"}}}')`;
      const before = yield* core.taskBoard(input);
      assert.isFalse(before.closed.find((task) => task.id === "task:child-B")?.reply?.isSummary);
      const historical = yield* core.taskBoard({ ...input, timeline: true });
      const nodes = historical.nodes!;
      assert.equal(
        nodes.filter((n) => n.kind === "user_request" && n.messageId === "m-origin").length,
        1,
      );
      assert.deepEqual(
        nodes.filter((n) => n.kind === "dispatch").map((n) => n.assignmentId),
        ["A", "B", "C"],
      );
      assert.isTrue(nodes.some((n) => n.previewText === "Checking the first draft"));
      assert.isFalse(nodes.some((n) => n.previewText === "Unrelated conclusion"));
      const entries = before.activity!.entries;
      assert.deepInclude(
        entries.find((entry) => entry.id === "error/origin-error"),
        {
          kind: "failed",
          actorRole: "boss",
          recipientRole: "user",
          text: "Main chat connection closed",
        },
      );
      assert.deepInclude(
        entries.find((entry) => entry.id === "assistant/partial"),
        {
          kind: "managerUpdate",
          actorRole: "boss",
          recipientRole: "user",
          text: "The outline is ready",
        },
      );
      assert.deepInclude(
        entries.find((entry) => entry.id === "sent/delivery-note"),
        {
          kind: "managerUpdate",
          actorRole: "boss",
          recipientRole: "user",
          text: "The appendix is ready",
        },
      );
      yield* sql`DELETE FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id IN ('origin-error','partial','delivery-note')`;
      assert.deepEqual(
        entries.filter((e) => e.kind === "workerUpdate").map((e) => e.text),
        ["Checked focus order", "Verified buttons"],
      );
      assert.deepEqual(
        entries.find((entry) => entry.text === "Checked focus order")?.recipientRole,
        "boss",
      );
      assert.deepEqual(
        entries.filter((e) => e.kind === "dispatch").map((e) => [e.memberId, e.text]),
        [
          ["A", "Draft the changes"],
          ["B", "Check the keyboard"],
          ["C", "Check contrast"],
        ],
      );
      assert.deepEqual(
        entries.filter((e) => e.kind === "delivery").map((e) => [e.memberId, e.at]),
        [
          ["B", time(7)],
          ["C", time(9)],
          ["A", time(11)],
        ],
      );
      assert.deepEqual(
        entries
          .filter((e) => e.kind === "delivery")
          .map((e) => [e.memberId, e.recipientRole, e.receivedAt]),
        [
          ["B", "boss", time(12)],
          ["C", "boss", time(12)],
          ["A", "boss", time(12)],
        ],
      );
      assert.isFalse(entries.some((e) => e.kind === "received"));
      assert.isNull(entries.find((e) => e.sourceId === "progress")?.memberId);
      assert.isTrue(
        entries.some((e) => e.kind === "managerUpdate" && e.text === "Checking the first draft"),
      );
      assert.deepEqual(
        entries
          .filter((e) => e.kind === "question" || e.kind === "answer")
          .map((e) => [e.text, e.at]),
        [
          ["Which build?", time(4)],
          ["macOS", time(6)],
        ],
      );
      assert.isFalse(
        entries.some(
          (e) =>
            e.kind === "summary" ||
            e.text === "Unrelated conclusion" ||
            e.text === "internal envelope",
        ),
      );
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
      (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
      VALUES ('final',${threadId},'wake','root',13,'assistant_message','completed',${time(13)},'{"messageId":"final-message","text":"Merged all three reports"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('ack',${threadId},'wake','root',2,'assistant_message','completed',${time(13)},
          ${JSON.stringify({ messageId: "quiet", text: quietChildReceipt, phase: "final_answer" })})`;
      const after = yield* core.taskBoard(input);
      assert.deepEqual(after.activity!.entries.at(-1)?.kind, "summary");
      const oversizedFinal = "z".repeat(512 * 1024);
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET payload_json=json_set(payload_json,'$.text',${oversizedFinal}) WHERE turn_item_id='final'`;
      const boundedActivity = yield* core.taskBoard(input);
      assert.equal(
        boundedActivity.activity!.entries.at(-1)?.text,
        oversizedFinal.slice(0, 16_384) + "…",
      );
      assert.isBelow(JSON.stringify(boundedActivity).length, 128 * 1024);
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET payload_json=json_set(payload_json,'$.text','Merged all three reports') WHERE turn_item_id='final'`;
      assert.equal(after.activity!.entries.at(-1)?.text, "Merged all three reports");
      assert.isTrue(after.closed.find((task) => task.id === "task:child-B")?.reply?.isSummary);
      assert.equal((yield* core.taskBoard({ ...input, activityTaskId: "missing" })).activity, null);
      assert.equal(after.counts?.completed, 1);
      // The same child later works on another request; each dispatch owns its own messages.
      yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES ('child-B',${projectId},'Reviewer','codex','approval-required','default',${time(2)},${time(19)},'{"forkedFrom":{"nodeId":"B"}}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('B-second',${threadId},'other','root','codex','child-B','app_owned','failed',${time(16)},${time(19)},${time(19)},
          ${JSON.stringify({ projectTaskThreadId: "other", title: "Review this request", prompt: "Review again", result: "Connection closed\n\nLast assistant message before the run failed:\n\nI will open the browser" })})`;
      for (const [id, ordinal, at, run, text] of [
        ["first", 1, 4, {}, "First assignment only"],
        ["second", 2, 17, { delegatedTaskId: "B-second" }, "Second assignment only"],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_runs
          (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
          VALUES (${id},'child-B',${ordinal},'codex','completed',${time(at)},${time(at + 1)},${JSON.stringify(run)})`;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
          VALUES (${"child-msg-" + id},'child-B',${id},'child-node',${ordinal},'user_input_request','waiting',${time(at)},${JSON.stringify({ startedAt: time(at), questions: [{ id: "approval", question: text }] })})`;
      }
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('private-commentary','child-B','first','child-node',4,'assistant_message','completed',${time(5)},
          '{"messageId":"private","phase":"commentary","text":"I will open the browser"}')`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.createdBy','user') WHERE subagent_id='B-second'`;
      const followup = (yield* core.taskBoard({ ...input, activityTaskId: "task:other" }))
        .activity!;
      assert.equal(
        followup.dispatches?.find((round) => round.memberId === "B-second")?.text,
        "Review this request",
      );
      assert.isFalse(followup.entries.some((entry) => entry.id === "dispatch/B-second"));
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.prompt','[Prior passage](t3-context://v1/response/historical) Please fix the buildings') WHERE subagent_id='B-second'`;
      const quotedFollowup = (yield* core.taskBoard({ ...input, activityTaskId: "task:other" }))
        .activity!;
      assert.equal(
        quotedFollowup.dispatches?.find((round) => round.memberId === "B-second")?.text,
        "Review this request",
      );
      assert.equal(
        quotedFollowup.comments?.find((comment) => comment.memberId === "B-second")?.text,
        "Please fix the buildings",
      );
      assert.equal(
        quotedFollowup.comments?.find((comment) => comment.memberId === "B-second")?.snippet,
        "Prior passage",
      );
      assert.equal(
        quotedFollowup.comments?.find((comment) => comment.memberId === "B-second")?.quotedMemberId,
        "B-second",
      );
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('followup-context','child-B','second','user',0,${time(16)},${time(16)},
          ${JSON.stringify({ createdBy: "user", text: "[Prior passage](t3-context://v1/response/historical) Please fix the buildings", context: { records: [{ kind: "response", itemId: "private-commentary", label: "Prior passage", citation: { text: "Full original passage" } }] } })})`;
      const contextualFollowup = (yield* core.taskBoard({ ...input, activityTaskId: "task:other" }))
        .activity!;
      const inlineComment = contextualFollowup.comments?.find(
        (comment) => comment.memberId === "B-second",
      );
      assert.equal(inlineComment?.text, "Please fix the buildings");
      assert.equal(inlineComment?.snippet, "Full original passage");
      assert.isNull(inlineComment?.result);
      const request = contextualFollowup.entries.find(
        (entry) => entry.kind === "request" && entry.memberId === "B-second",
      )!;
      const execution = contextualFollowup.entries.find((entry) => entry.kind === "failed")!;
      assert.equal(request.memberId, inlineComment?.memberId);
      assert.equal(request.at, inlineComment?.at);
      assert.isTrue(request.at! < execution.at!);
      assert.equal(execution.memberId, inlineComment?.memberId);
      assert.equal(
        contextualFollowup.dispatches?.find((round) => round.memberId === request.memberId)?.at,
        request.at,
      );
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_remove(payload_json,'$.createdBy') WHERE subagent_id='B-second'`;
      const legacyRequest = (yield* core.taskBoard({ ...input, activityTaskId: "task:other" }))
        .activity!;
      assert.isEmpty(legacyRequest.comments!);
      assert.equal(
        legacyRequest.entries.find(
          (entry) => entry.kind === "request" && entry.memberId === "B-second",
        )?.memberId,
        "B-second",
      );
      assert.isBelow(
        legacyRequest.entries.findIndex(
          (entry) => entry.kind === "request" && entry.memberId === "B-second",
        ),
        legacyRequest.entries.findIndex((entry) => entry.kind === "failed"),
      );
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.createdBy','user') WHERE subagent_id='B-second'`;
      assert.equal(
        contextualFollowup.dispatches?.find((round) => round.memberId === "B-second")?.text,
        "Review this request",
      );
      yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id='followup-context'`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.prompt','Review again') WHERE subagent_id='B-second'`;

      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_remove(payload_json,'$.createdBy') WHERE subagent_id='B-second'`;
      const firstWork = (yield* core.taskBoard(input)).activity!.entries.map((e) => e.text);
      const secondWork = (yield* core.taskBoard({
        ...input,
        activityTaskId: "task:other",
      })).activity!.entries.map((e) => e.text);
      assert.include(firstWork, "First assignment only");
      assert.notInclude(firstWork, "Second assignment only");
      assert.notInclude(firstWork, "I will open the browser");
      assert.include(secondWork, "Second assignment only");
      assert.include(secondWork, "Connection closed");
      assert.notInclude(secondWork.join(" "), "I will open the browser");
      assert.notInclude(secondWork, "First assignment only");
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_set(payload_json,'$.lineage.coreTaskRole','worker') WHERE thread_id='child-B'`;
      const modern = (yield* core.taskBoard({ ...input, activityTaskId: "task:child-B" }))
        .activity!;
      assert.notInclude(
        modern.entries.map((entry) => entry.text),
        "I will open the browser",
      );
      assert.include(
        modern.entries.map((entry) => entry.text),
        "Verified buttons",
      );
      assert.include(
        modern.entries.map((entry) => entry.text),
        "Checked focus order",
      );
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,
        '$.projectTaskThreadId','paper','$.projectTaskTitle','Write paper') WHERE subagent_id='B-second'`;
      for (const [id, task, quoted, status] of [
        ["comment-ppt", "child-B", "B", "completed"],
        ["comment-paper", "paper", "B-second", "running"],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_subagents
          (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
          VALUES (${id},${threadId},${task === "paper" ? "other" : "origin"},'root','codex','child-B','app_owned',${status},${time(20)},${status === "completed" ? time(21) : null},${time(21)},
            ${JSON.stringify({ createdBy: "user", projectTaskThreadId: task, quote: { delegatedTaskId: quoted, snippet: quoted + " quote" }, prompt: id, result: status === "completed" ? "PPT comment delivery" : null, completionDelivery: { state: "delivered" } })})`;
      }
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests
        (runtime_request_id,thread_id,node_id,kind,status,created_at,resolved_at,payload_json)
        VALUES ('paper-question','child-B','paper-question-node','user_input','resolved',${time(17)},${time(22)},'{}'),
          ('paper-proxy',${threadId},'paper-proxy-node','user_input','resolved',${time(18)},${time(22)},
            '{"delegatedQuestion":{"threadId":"child-B","requestId":"paper-question"}}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('paper-answer',${threadId},10,'codex','completed',${time(22)},${time(23)},'{"userMessageId":"async-answer:paper-proxy"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('async-answer:paper-proxy',${threadId},'paper-answer','user',0,${time(22)},${time(22)},'{"createdBy":"user","text":"Conference version"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('paper-q','child-B','second','paper-question-node',20,'user_input_request','completed',${time(22)},'{"requestId":"paper-question"}'),
          ('paper-a',${threadId},'paper-answer','paper-answer-node',1,'assistant_message','completed',${time(23)},'{"messageId":"paper-reply","text":"Conference version confirmed"}')`;
      const ppt = yield* core.taskBoard({ ...input, activityTaskId: "task:child-B" });
      const paper = yield* core.taskBoard({ ...input, activityTaskId: "task:paper" });
      assert.notEqual(
        ppt.closed.find((task) => task.id === "task:child-B")?.reply?.text,
        "Conference version confirmed",
      );
      assert.equal(
        paper.open.find((task) => task.id === "task:paper")?.reply?.text,
        "Conference version confirmed",
      );
      assert.isTrue(
        ppt.activity!.entries.find((entry) => entry.memberId === "B" && entry.kind === "delivery")!
          .at! < ppt.activity!.comments![0]!.at!,
      );
      assert.equal(ppt.closed.find((task) => task.id === "task:child-B")?.state, "completed");
      assert.equal(paper.open.find((task) => task.id === "task:paper")?.state, "attention");
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES ('ppt-discussion',${threadId},'origin','root','codex','child-B','app_owned','running',${time(24)},${time(24)},
          '{"createdBy":"user","projectTaskThreadId":"child-B","followupToAssignmentId":"B","prompt":"Which slides contain the evidence?"}')`;
      const tracking = { ...input, activityProgressOnly: true, includeDiscussions: true };
      const live = yield* core.taskBoard(tracking);
      const trackingCard = live.open.find((task) => task.id === input.activityTaskId);
      assert.strictEqual(trackingCard?.state, "active");
      assert.isTrue(trackingCard?.executing);
      assert.strictEqual(trackingCard?.latestDiscussion?.memberId, "ppt-discussion");
      assert.strictEqual(trackingCard?.updatedAt, time(24));
      assert.isFalse(live.activity!.members.some((item) => item.id === "ppt-discussion"));
      const discussion = yield* core.taskBoard({ ...input, activityTaskId: "task:child-B" });
      assert.equal(
        discussion.closed.find((task) => task.id === "task:child-B")?.state,
        "completed",
      );
      assert.deepInclude([...(discussion.activity!.comments ?? [])], {
        memberId: NodeId.make("ppt-discussion"),
        quotedMemberId: NodeId.make("B"),
        snippet: "",
        text: "Which slides contain the evidence?",
        result: null,
        status: "running",
        at: time(24),
        notified: false,
      });
      assert.notInclude(
        (yield* core.taskBoard({ ...input, activityTaskId: "task:paper" })).activity!.comments!.map(
          (comment) => comment.memberId,
        ),
        NodeId.make("ppt-discussion"),
      );
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES ('ppt-revision',${threadId},'origin','root','codex','child-B','app_owned','running',${time(25)},${time(25)},
          '{"createdBy":"agent","projectTaskThreadId":"child-B","followupToAssignmentId":"B","stageTitle":"Revise evidence slides","prompt":"Update the verified slides"}')`;
      const overview = (yield* core.taskBoard({
        ...input,
        activityTaskId: "task:child-B",
        activityProgressOnly: true,
      })).activity!;
      assert.isEmpty(overview.comments ?? []);
      assert.isFalse(
        overview.entries.some(
          (entry) => entry.memberId === "ppt-discussion" || entry.memberId === "comment-ppt",
        ),
      );
      const currentDelivery = (activity: typeof overview) =>
        activity.entries.find((entry) => entry.memberId === "B" && entry.kind === "delivery");
      assert.equal(currentDelivery(overview)?.text, "PPT comment delivery");
      assert.equal(currentDelivery(overview)?.at, time(21));
      yield* sql`UPDATE orchestration_v2_projection_subagents
        SET completed_at=${time(26)},status='completed',
          payload_json=json_set(payload_json,'$.followupToAssignmentId','comment-ppt','$.result','Updated evidence slides')
        WHERE subagent_id='ppt-discussion'`;
      const tracked = (yield* core.taskBoard(tracking)).activity!;
      assert.equal(currentDelivery(tracked)?.text, "B report");
      const answer = tracked.entries.find(
        (entry) => entry.discussion?.memberId === "ppt-discussion",
      );
      assert.equal(answer?.at, time(26));
      assert.equal(answer?.discussion?.reply, "Updated evidence slides");
      assert.equal(answer?.discussion?.threadId, "child-B");
      assert.equal(answer?.discussion?.digest?.rounds, 2);
      assert.equal(answer?.discussion?.digest?.outcome, "Updated evidence slides");
      assert.isFalse(tracked.entries.some((e) => e.discussion?.memberId === "comment-ppt"));
      assert.equal(tracked.destinations?.discussion, tracked.entries.indexOf(answer!));
      assert.isFalse(JSON.stringify(answer?.discussion?.digest).includes("comment-paper"));
      assert.equal(
        tracked.entries.filter((entry) => entry.discussion?.memberId === "ppt-discussion").length,
        1,
      );
      const revisedActivity = () => core.taskBoard({ ...input, activityProgressOnly: true });
      const revised = (yield* revisedActivity()).activity!;
      assert.equal(currentDelivery(revised)?.text, "Updated evidence slides");
      assert.equal(currentDelivery(revised)?.sourceId, "ppt-discussion");
      assert.equal(revised.total, overview.total);
      const history = (yield* core.taskBoard(input)).activity!;
      assert.includeMembers(
        history.entries.filter((entry) => entry.kind === "delivery").map((entry) => entry.text),
        ["PPT comment delivery", "Updated evidence slides"],
      );
      // A stored previous-assignment id is not permission to cross either a task or a project.
      const foreignRoot = ThreadId.make("thread:foreign-discussion-root");
      yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES (${foreignRoot},'foreign-project','Other project','codex','approval-required','default',${time(1)},${time(1)},'{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES ('foreign-bridge',${foreignRoot},'foreign-run','foreign-node','codex','child-B','app_owned','completed',${time(25)},${time(25)},
          '{"createdBy":"user","followupToAssignmentId":"comment-ppt","result":"Foreign delivery"}')`;
      for (const foreignParent of ["comment-paper", "foreign-bridge"]) {
        yield* sql`UPDATE orchestration_v2_projection_subagents
          SET payload_json=json_set(payload_json,'$.followupToAssignmentId',${foreignParent})
          WHERE subagent_id='ppt-discussion'`;
        const scoped = (yield* revisedActivity()).activity!;
        assert.equal(currentDelivery(scoped)?.sourceId, "comment-ppt");
        assert.equal(currentDelivery(scoped)?.text, "PPT comment delivery");
        assert.isFalse(scoped.entries.some((entry) => entry.text === "Foreign delivery"));
      }
      yield* sql`UPDATE orchestration_v2_projection_subagents
        SET payload_json=json_set(payload_json,'$.followupToAssignmentId','comment-ppt') WHERE subagent_id='ppt-discussion'`;
      assert.equal(
        currentDelivery((yield* revisedActivity()).activity!)?.sourceId,
        "ppt-discussion",
      );
      for (const status of ["running", "failed", "interrupted", "cancelled"]) {
        yield* sql`UPDATE orchestration_v2_projection_subagents SET status=${status} WHERE subagent_id='ppt-discussion'`;
        assert.equal(
          currentDelivery((yield* revisedActivity()).activity!)?.text,
          "PPT comment delivery",
        );
      }
      for (const empty of [
        "  ",
        "\n\t\r",
        "[[core:acknowledged]]",
        "Requested model A; the provider reported running B.\n\n[[core:acknowledged]]",
        "Requested model A; the provider reported running B.\n\nChild task completed without an assistant result.",
      ]) {
        yield* sql`UPDATE orchestration_v2_projection_subagents SET status='completed',
          payload_json=json_set(payload_json,'$.result',${empty}) WHERE subagent_id='ppt-discussion'`;
        assert.equal(
          currentDelivery((yield* revisedActivity()).activity!)?.text,
          "PPT comment delivery",
        );
      }
      assert.isTrue(
        overview.entries.some(
          (entry) => entry.memberId === "ppt-revision" && entry.kind === "dispatch",
        ),
      );
      assert.equal(overview.total, overview.entries.length);
      const reopened = yield* core.taskBoard({ ...input, activityTaskId: "task:child-B" });
      assert.equal(reopened.open.find((task) => task.id === "task:child-B")?.state, "active");
      assert.deepInclude(
        reopened.activity!.dispatches!.find((round) => round.memberId === "ppt-revision")!.sources!,
        { memberId: NodeId.make("B"), files: [] },
      );
      yield* sql`UPDATE orchestration_v2_projection_subagents SET status='completed',completed_at=${time(26)}
        WHERE subagent_id='ppt-revision'`;
      const reclosed = yield* core.taskBoard({ ...input, activityTaskId: "task:child-B" });
      assert.equal(reclosed.closed.find((task) => task.id === "task:child-B")?.state, "completed");
      yield* sql`DELETE FROM orchestration_v2_projection_subagents WHERE subagent_id IN ('ppt-discussion','ppt-revision')`;
      assert.deepEqual(
        ppt.activity?.comments?.map((comment) => [
          comment.memberId,
          comment.quotedMemberId,
          comment.result,
        ]),
        [["comment-ppt", "B", "PPT comment delivery"]],
      );
      assert.deepEqual(
        ppt.activity?.entries
          .filter((entry) => entry.memberId === "comment-ppt")
          .map((entry) => [entry.kind, entry.at, entry.text]),
        [
          ["request", time(20), "comment-ppt"],
          ["delivery", time(21), "PPT comment delivery"],
        ],
      );
      assert.deepEqual(
        paper.activity?.comments?.map((comment) => [
          comment.memberId,
          comment.quotedMemberId,
          comment.status,
        ]),
        [["comment-paper", "B-second", "running"]],
      );
      assert.isFalse(
        ppt.activity!.entries.some(
          (entry) => entry.memberId === "B-second" || entry.memberId === "comment-paper",
        ),
      );
      assert.isFalse(
        paper.activity!.entries.some(
          (entry) => entry.memberId === "B" || entry.memberId === "comment-ppt",
        ),
      );
      yield* sql`UPDATE orchestration_v2_projection_subagents
        SET payload_json=json_remove(payload_json,'$.projectTaskThreadId')
        WHERE subagent_id='comment-paper'`;
      const recoveredPaper = yield* core.taskBoard({ ...input, activityTaskId: "task:paper" });
      const recoveredPpt = yield* core.taskBoard({ ...input, activityTaskId: "task:child-B" });
      assert.deepEqual(
        recoveredPaper.activity?.comments?.map((comment) => comment.quotedMemberId),
        ["B-second"],
      );
      assert.isFalse(
        recoveredPpt.activity?.comments?.some((comment) => comment.memberId === "comment-paper"),
      );
      assert.isFalse(
        [...recoveredPpt.open, ...recoveredPpt.closed].find((task) => task.id === "task:child-B")
          ?.executing,
      );
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('legacy-ppt-followup',${threadId},'origin','root','codex','child-B','app_owned','completed',${time(24)},${time(25)},${time(25)},
          '{"createdBy":"user","projectTaskThreadId":"child-B","prompt":"Recheck the keyboard"}')`;
      const historicalPpt = yield* core.taskBoard({ ...input, activityTaskId: "task:child-B" });
      assert.equal(
        historicalPpt.activity?.dispatches?.find(
          (round) => round.memberId === "legacy-ppt-followup",
        )?.text,
        "Check the keyboard",
      );
      yield* sql`DELETE FROM orchestration_v2_projection_subagents WHERE subagent_id='legacy-ppt-followup'`;
      yield* sql`DELETE FROM orchestration_v2_projection_subagents WHERE subagent_id IN ('comment-ppt','comment-paper')`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_remove(payload_json,'$.projectTaskThreadId','$.projectTaskTitle') WHERE subagent_id='B-second'`;
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_remove(payload_json,'$.lineage.coreTaskRole') WHERE thread_id='child-B'`;
      yield* sql`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<25)
        INSERT INTO orchestration_v2_projection_messages
          (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        SELECT 'exchange-'||n,${threadId},'origin','user',0,${time(5)},${time(5)},
          json_object('text','Check '||n,'createdBy','agent','senderThreadId','child-B') FROM seq`;
      const firstPage = (yield* core.taskBoard(input)).activity!;
      const nextPage = (yield* core.taskBoard({ ...input, activityOffset: 24 })).activity!;
      assert.lengthOf(firstPage.entries, 24);
      const events = [...firstPage.entries, ...nextPage.entries];
      const delivery = events.findLastIndex((e) => e.kind === "delivery" && !!e.text.trim());
      assert.isAtLeast(delivery, 24);
      for (const page of [firstPage, nextPage]) {
        assert.equal(page.destinations?.delivery, delivery);
        assert.isNull(page.destinations?.failed);
        assert.isNull(page.destinations?.stopped);
      }
      assert.isFalse(nextPage.entries.some((entry) => entry.id === "dispatch/B"));
      assert.includeDeepMembers(
        [...nextPage.dispatches!],
        [{ memberId: NodeId.make("B"), at: time(2), text: "Check the keyboard" }],
      );
      assert.equal(
        new Set([...firstPage.entries, ...nextPage.entries].map((entry) => entry.id)).size,
        firstPage.total,
      );
      assert.equal(nextPage.entries.at(-1)?.kind, "summary");
      yield* sql`INSERT OR REPLACE INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
        VALUES (${projectId},'Artifacts','/work','[]',${time(0)},${time(0)})`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json=json_set(payload_json,'$.result',
        '[design](file:///work/artifacts/spec.md)') WHERE subagent_id='A'`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('handoff',${threadId},4,'codex','completed',${time(20)},${time(22)},'{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('handoff-input',${threadId},'handoff','user',0,${time(20)},${time(20)},
          '{"createdBy":"agent","delegatedCompletion":{"parentRunId":"origin","taskIds":["B"]}}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,origin,status,started_at,updated_at,payload_json)
        VALUES ('model',${threadId},'handoff','root','codex','app_owned','running',${time(21)},${time(21)},
          ${JSON.stringify({ projectTaskThreadId: "child-B", prompt: "Build from `artifacts/spec.md`" })})`;
      let receiptRead: readonly [string, ReadonlyArray<unknown>] | undefined;
      const handoffPage = (yield* core.taskBoard({ ...input, activityOffset: 24 }).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) => {
          const compiled = statement.compile();
          if (compiled[0].includes("m.created_at AS receivedAt,m.run_id AS runId"))
            receiptRead = compiled;
          return Effect.succeed(statement);
        }),
      )).activity!;
      assert.deepEqual(
        handoffPage.dispatches?.find((round) => round.memberId === "model")?.sources,
        [
          { memberId: NodeId.make("A"), files: ["artifacts/spec.md"] },
          { memberId: NodeId.make("B"), files: [] },
        ],
      );

      // Use the actual off-page receipt query and its parameters. Unrelated history must
      // change neither its data nor the work needed to find earlier source deliveries.
      assert.isDefined(receiptRead);
      const [query, args] = receiptRead!;
      const path = "file:/task-receipts-isolation?vfs=memdb";
      using copy = new NodeSqlite.DatabaseSync(path);
      yield* sql`VACUUM INTO ${path}`;
      const read = () => {
        const statement = copy.prepare(query);
        const rows = statement.all(...(args as ReadonlyArray<NodeSqlite.SQLInputValue>));
        // Node 24 has no VM counter; the exact row/ordering checks still apply there.
        const steps = typeof statement.stat === "function" ? statement.stat("vmStep") : null;
        return { rows, steps };
      };
      const original = read();
      assert.isAbove(original.rows.length, 1);
      const member = copy.prepare(`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,completed_at,payload_json)
        VALUES (?,?,?,'root','codex',?,'app_owned','completed',?,?,?,?)`);
      const receipt = copy.prepare(`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (?,?,?,'user',0,?,?,?)`);
      const completed = time(1);
      const received = time(25);
      const notify = (ids: string[]) => JSON.stringify({ delegatedCompletion: { taskIds: ids } });
      for (let index = 0; index < 96; index++) {
        const id = "unrelated-" + index;
        member.run(
          id,
          threadId,
          id,
          "worker-" + id,
          completed,
          completed,
          completed,
          JSON.stringify({
            projectTaskTitle: "Ship the report",
            projectTaskThreadId: id,
            result: id,
          }),
        );
        receipt.run("notice-" + id, threadId, id, received, received, notify([id]));
      }
      // A selected ID in another root/run, or an unrelated task ID in the selected run,
      // is not a receipt for this page, even if its task title is identical.
      receipt.run(
        "different-root-notice",
        "other-root",
        "handoff",
        received,
        received,
        notify(["A"]),
      );
      receipt.run(
        "different-run-notice",
        threadId,
        "unrelated-0",
        received,
        received,
        notify(["A"]),
      );
      receipt.run(
        "different-task-notice",
        threadId,
        "handoff",
        received,
        received,
        notify(["unrelated-0"]),
      );
      const withHistory = read();
      assert.deepEqual(withHistory.rows, original.rows);
      if (original.steps !== null && withHistory.steps !== null) {
        assert.isBelow(withHistory.steps, original.steps * 3 + 1_000);
      }
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "keeps ordinary historical conversations out of the board while preserving explicitly assigned tasks",
  () =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const settings = yield* ServerSettingsService;
      const before = yield* settings.getSettings;
      const at = "2026-10-03T10:00:00.000Z";
      for (const [root, project, payload, dispatched] of [
        ["old-root", projectId, {}, true],
        ["old-second", projectId, {}, true],
        ["pure-chat", projectId, {}, false],
        ["foreign-origin", projectId, {}, true],
        ["forked-root", projectId, { forkedFrom: { nodeId: "stale" } }, true],
        ["side-discussion", projectId, { lineage: { sideChat: true } }, true],
        ["foreign-root", "other-project", {}, true],
        ["nested-worker", projectId, { lineage: { parentThreadId: "old-root" } }, true],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES (${root},${project},${root},'codex','approval-required','default',${at},${at},${JSON.stringify(payload)})`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES (${root + "-run"},${root},1,'codex','completed',${at},${at},'{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${root + "-input"},${root},${root + "-run"},'user',0,${at},${at},
          ${JSON.stringify({ text: root, createdBy: "user" })})`;
        if (dispatched)
          yield* sql`INSERT INTO orchestration_v2_projection_subagents
          (subagent_id,thread_id,run_id,parent_node_id,provider,origin,status,started_at,completed_at,updated_at,payload_json)
          VALUES (${root + "-dispatch"},${root},${root + "-run"},'node','codex',${root === "foreign-origin" ? "provider_native" : "app_owned"},'completed',${at},${at},${at},'{}')`;
      }
      yield* sql`UPDATE orchestration_v2_projection_subagents
        SET payload_json=json_set(payload_json,'$.projectTaskThreadId','preserved-task')
        WHERE subagent_id='old-second-dispatch'`;
      const input = { projectId, rootThreadId: threadId, closedOffset: 0 };
      const board = yield* core.taskBoard({ ...input, activityTaskId: "old-root-run" });
      assert.deepEqual(
        board.closed.map((task) => task.id),
        ["task:preserved-task"],
      );
      assert.equal(board.closedTotal, 1);
      assert.equal(board.activity, null);
      assert.equal(board.closed[0]?.rootThreadId, "old-second");

      // An imported or replayed receipt in a different main conversation cannot change this task.
      yield* sql`UPDATE orchestration_v2_projection_messages
        SET payload_json=json_set(payload_json,'$.notification.source.taskIds',json_array('old-second-dispatch'))
        WHERE message_id='old-root-input'`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='running' WHERE run_id='old-root-run'`;
      const afterOtherMainWoke = yield* core.taskBoard({
        ...input,
        activityTaskId: "task:preserved-task",
      });
      assert.deepEqual(afterOtherMainWoke.open, []);
      assert.deepEqual(afterOtherMainWoke.closed, board.closed);
      const savedChat = yield* sql<{ id: string }>`SELECT thread_id AS id
        FROM orchestration_v2_projection_threads WHERE thread_id='old-root' AND deleted_at IS NULL`;
      assert.equal(savedChat[0]?.id, "old-root");
      assert.equal(
        (yield* core.taskBoard({ ...input, activityTaskId: "foreign-root-run" })).activity,
        null,
      );
      assert.isTrue(
        yield* Effect.isFailure(
          core.taskBoard({ ...input, rootThreadId: ThreadId.make("old-root") }),
        ),
      );
      assert.deepEqual(
        (yield* settings.getSettings).projectCoordinators,
        before.projectCoordinators,
      );
      yield* settings.updateSettings({
        projectCoordinators: {
          [projectId]: { enabled: true, rootThreadId: ThreadId.make("foreign-root") },
        },
      });
      assert.isTrue(
        yield* Effect.isFailure(
          core.taskBoard({ ...input, rootThreadId: ThreadId.make("foreign-root") }),
        ),
      );
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "leaves unscoped dispatches in the main conversation without creating project tasks",
  () =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-10-03T10:00:00.000Z";
      const input = { projectId, rootThreadId: threadId, closedOffset: 0 };
      for (const [ordinal, run, title, parent] of [
        [1, "first", "Prepare the release", null],
        [2, "other", "Check the documentation", null],
        [3, "wake", "Returned result", "first"],
      ] as const) {
        const message = "input-" + run;
        yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES (${run},${threadId},${ordinal},'codex','completed',${at},${at},${JSON.stringify({ userMessageId: message })})`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${message},${threadId},${run},'user',0,${at},${at},${JSON.stringify(
          parent
            ? {
                text: title,
                createdBy: "agent",
                creationSource: "server",
                delegatedCompletion: { parentRunId: parent, taskIds: ["a"], generation: 1 },
              }
            : { text: title, createdBy: "user" },
        )})`;
      }
      for (const [id, run, owner, status] of [
        ["a", "first", "editor", "completed"],
        ["b", "wake", "reviewer", "running"],
        ["c", "other", "editor", "completed"],
      ]) {
        yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES (${id!},${threadId},${run!},'node','codex',${owner!},'app_owned',${status!},${at},${at},'{}')`;
      }
      const board = yield* core.taskBoard({ ...input, activityTaskId: "first" });
      assert.isEmpty(board.open);
      assert.isEmpty(board.closed);
      assert.equal(board.closedTotal, 0);
      assert.equal(board.activity, null);
      const retained = yield* sql<{
        count: number;
      }>`SELECT COUNT(*) AS count FROM orchestration_v2_projection_subagents
        WHERE thread_id=${threadId} AND subagent_id IN ('a','b','c')`;
      assert.equal(retained[0]?.count, 3);
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "routes a live correction to the original owner and discards a stale confirmation",
  () => {
    const dispatched: ModelSelection[] = [];
    return Effect.gen(function* () {
      const gate = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const owner = ThreadId.make("thread:comparison-owner");
      const other = ThreadId.make("thread:other-owner");
      const previous = RunId.make("run:original");
      const returned = RunId.make("run:result-wake");
      const current = command("unused").parentRunId;
      const at = "2026-10-03T10:00:00.000Z";

      for (const [id, title, lineage] of [
        [threadId, "Main", {}],
        [
          other,
          "Unrelated assignment",
          { parentThreadId: threadId, relationshipToParent: "subagent" },
        ],
        [
          owner,
          "Compare aerial detection methods",
          { parentThreadId: threadId, relationshipToParent: "subagent" },
        ],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES (${id},${projectId},${title},'codex','approval-required','default',${at},${at},${JSON.stringify({ lineage })})`;
      }

      const addMessage = (id: string, run: RunId, actor: "user" | "agent", date = at) =>
        sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES (${id},${threadId},${run},'user',0,${date},${date},${JSON.stringify({ createdBy: actor })})`;

      for (const [run, order, message, actor] of [
        [previous, 1, "original-request", "user"],
        [returned, 2, "agent-result", "agent"],
        [current, 3, "request-refinement", "user"],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES (${run},${threadId},${order},'codex','running',${at},${JSON.stringify({ userMessageId: message })})`;
        yield* addMessage(message, run, actor);
      }

      yield* sql`INSERT INTO orchestration_v2_projection_subagents
      (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
      VALUES ('task:comparison',${threadId},${previous},'node:original','codex',${owner},'app_owned','completed',${at},${at},'{"projectTaskThreadId":"archive-10"}')`;

      for (const seq of [1, 10, 11, 12]) {
        yield* sql`INSERT INTO core_project_tasks(card_id,project_id,root_thread_id,seq_num,title,created_at,updated_at,status)
          VALUES(${"task:archive-" + seq},${projectId},${threadId},${seq},${"Draft " + seq},${at},${at},${seq === 11 ? "deleted" : "completed"})`;
      }
      const archived = yield* readCoreTaskRouting(threadId, current, "对比 #10 和 #11");
      assert.include(archived?.archiveIndex ?? "", "task:archive-10");
      assert.notInclude(archived?.archiveIndex ?? "", "#1 ");
      assert.notInclude(archived?.archiveIndex ?? "", "#11 ");
      assert.notInclude(archived?.archiveIndex ?? "", "#12 ");
      assert.deepEqual(archived?.referencedTaskIds, ["archive-10"]);
      const references = yield* readCoreTaskRouting(
        threadId,
        current,
        "对照 PR #10 和 issue #10，背景为 #10ffee，继续任务 12",
      );
      assert.deepEqual(references?.referencedTaskIds, ["archive-12"]);
      assert.include(coreTaskRoutingBrief(archived), "projectTaskThreadId=archive-10");
      const numbered = yield* readCoreTaskRouting(threadId, current, "继续第 12 号任务");
      assert.deepEqual(numbered?.referencedTaskIds, ["archive-12"]);
      assert.notInclude(coreTaskRoutingBrief(numbered), owner);
      assert.include(
        coreTaskRoutingBrief(yield* readCoreTaskRouting(threadId, current, "继续")),
        "projectTaskThreadId=archive-10",
      );
      const proposed = yield* gate.taskRouting(threadId, current);
      assert.isUndefined(proposed?.archiveIndex);
      assert.isUndefined(
        newCoreTaskIssue(proposed, {
          independent: false,
          projectTaskThreadId: ThreadId.make("archive-12"),
        }),
      );
      assert.isString(
        newCoreTaskIssue(proposed, {
          independent: false,
          projectTaskThreadId: ThreadId.make("archive-10"),
        }),
      );
      assert.isString(newCoreTaskIssue(proposed, { independent: false }));
      assert.isFalse(proposed?.steering);
      assert.deepEqual(
        proposed?.owners.map((candidate) => candidate.threadId),
        [owner],
      );
      yield* sql`UPDATE orchestration_v2_projection_threads SET interaction_mode = 'plan' WHERE thread_id = ${owner}`;
      assert.include(
        (yield* gate.taskRouting(threadId, current))?.owners.map((entry) => entry.threadId) ?? [],
        owner,
      );
      yield* sql`UPDATE orchestration_v2_projection_threads SET interaction_mode = 'default' WHERE thread_id = ${owner}`;
      const missingIntent = yield* Effect.flip(
        gate.request(projectId, command("no-intent"), catalog),
      );
      assert.include(missingIntent.message, "t3_thread_send");

      const independent = command("independent-accepted");
      const first = yield* gate
        .request(projectId, independent, catalog, { independent: true })
        .pipe(Effect.forkScoped);
      yield* waiting(gate);
      yield* gate.decide({ id: independent.commandId, threadId, action: "accept" });
      assert.equal(yield* Fiber.join(first), taskId);
      assert.lengthOf(dispatched, 1);

      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES ('task:first-part',${threadId},${current},'node:first','codex',${other},'app_owned','running',${at},${at},'{"continueDispatch":true}')`;
      const batch = yield* gate.taskRouting(threadId, current);
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES ('task:second-part',${threadId},${current},'node:second','codex',${owner},'app_owned','running',${at},${at},'{}')`;
      const twoOwners = yield* gate.taskRouting(threadId, current);
      assert.include(
        newCoreTaskIssue(twoOwners, { independent: true, detail: "simple" }) ?? "",
        "2",
      );
      assert.isUndefined(newCoreTaskIssue(twoOwners, { independent: true, detail: "normal" }));
      yield* sql`DELETE FROM orchestration_v2_projection_subagents WHERE subagent_id='task:second-part'`;
      assert.isUndefined(
        newCoreTaskIssue(batch, { independent: false, title: "Second deliverable" }),
      );
      assert.isString(
        newCoreTaskIssue(batch, { independent: false, title: "Unrelated assignment" }),
      );
      yield* sql`UPDATE orchestration_v2_projection_subagents SET payload_json='{}' WHERE subagent_id='task:first-part'`;
      assert.isString(
        newCoreTaskIssue(yield* gate.taskRouting(threadId, current), {
          independent: false,
          title: "Second deliverable",
        }),
      );
      yield* sql`DELETE FROM orchestration_v2_projection_subagents WHERE subagent_id='task:first-part'`;

      const obsolete = command("awaiting-confirmation");
      const pending = yield* gate
        .request(projectId, obsolete, catalog, { independent: true })
        .pipe(Effect.result, Effect.forkScoped);
      yield* waiting(gate);
      yield* addMessage("refinement-steer", current, "user", "2026-10-03T10:00:02.000Z");
      // A restart-style steer updates userMessageId. Both original and updated inputs remain on the run.
      yield* sql`UPDATE orchestration_v2_projection_runs
      SET payload_json = '{"userMessageId":"refinement-steer"}' WHERE run_id = ${current}`;
      yield* gate.decide({ id: obsolete.commandId, threadId, action: "accept" });
      const result = yield* Fiber.join(pending);
      assert.equal(result._tag, "Failure");
      if (result._tag === "Failure") assert.include(result.failure.message, "收到更新的要求");
      assert.lengthOf(dispatched, 1);

      const route = yield* gate.taskRouting(threadId, current);
      assert.isTrue(route?.steering);
      assert.deepEqual(
        route?.owners.map((candidate) => candidate.threadId),
        [owner],
      );
      assert.isUndefined(coreTaskSendIssue(route, owner));
      assert.isUndefined(
        newCoreTaskIssue(route, {
          independent: true,
          specialistHandoff: true,
          title: "Draft a speech",
        }),
      );
      assert.include(coreTaskSendIssue(route, other) ?? "", owner);
      const duplicate = yield* Effect.flip(
        gate.request(projectId, command("steering-is-not-new"), catalog, { independent: true }),
      );
      assert.include(duplicate.message, owner);
      assert.lengthOf(dispatched, 1);

      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
        VALUES ('task:other',${threadId},${current},'node:other','codex',${other},'app_owned','running',${at},${at},'{}')`;
      const review = RunId.make("run:review-comparison");
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES (${review},${threadId},4,'codex','running',${at},'{"userMessageId":"review-result"}')`;
      const report = {
        createdBy: "agent",
        creationSource: "server",
        delegatedCompletion: { parentRunId: previous, generation: 1, taskIds: ["task:comparison"] },
      };
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('review-result',${threadId},${review},'user',0,${at},${at},${JSON.stringify(report)})`;
      const traced = traceSqlRouting();
      const reviewRoute = yield* traced.trace(gate.taskRouting(threadId, review));
      const routingQuery = traced.queries.find(({ query }) =>
        query.includes("WITH current_request AS"),
      );
      assert.isDefined(routingQuery);
      const plan = (yield* sql.unsafe<{ readonly detail: string }>(
        "EXPLAIN QUERY PLAN " + routingQuery.query,
      )).map((row) => row.detail);
      assert.isTrue(
        plan.some((step) => step.includes("subagents_assignment_idx (thread_id=? AND run_id=?)")),
      );
      assert.isTrue(plan.some((step) => step.includes("(subagent_id=?)")));
      assert.isFalse(reviewRoute?.steering);
      assert.deepEqual(
        reviewRoute?.owners.map((candidate) => candidate.threadId),
        [owner],
      );

      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('worker-limit',${owner},1,'codex','failed',${at},${at},
          '{"rootNodeId":"worker-root","projectTaskThreadId":"archive-12"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('worker-error',${owner},'worker-limit','worker-root',1,'error','failed',${at},
          '{"failure":{"class":"usage_limit"}}')`;
      const reviewNext = { independent: true, projectTaskThreadId: ThreadId.make("archive-10") };
      const limited = yield* gate.taskRouting(threadId, review);
      assert.isUndefined(newCoreTaskIssue(limited, reviewNext));
      assert.include(newCoreTaskIssue(limited, { independent: true }) ?? "", "额度");
      assert.include(
        newCoreTaskIssue(limited, {
          independent: true,
          projectTaskThreadId: ThreadId.make("archive-12"),
        }) ?? "",
        "额度",
      );
      for (const scope of [{ projectTaskThreadId: "archive-10" }, {}]) {
        yield* sql`UPDATE orchestration_v2_projection_runs
          SET payload_json = ${JSON.stringify({ ...scope, rootNodeId: "worker-root" })}
          WHERE run_id = 'worker-limit'`;
        assert.include(
          newCoreTaskIssue(yield* gate.taskRouting(threadId, review), reviewNext) ?? "",
          "额度",
        );
      }

      yield* addMessage("review-correction", review, "user", "2026-10-03T10:00:05.000Z");
      yield* sql`UPDATE orchestration_v2_projection_runs
        SET payload_json = '{"userMessageId":"review-correction"}' WHERE run_id = ${review}`;
      const correction = yield* gate.taskRouting(threadId, review);
      assert.isTrue(correction?.steering);
      assert.deepEqual(
        correction?.owners.map((candidate) => candidate.threadId),
        [owner],
      );
      assert.isUndefined(coreTaskSendIssue(correction, owner));
      assert.include(coreTaskSendIssue(correction, other) ?? "", owner);

      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = ${at} WHERE thread_id = ${owner}`;
      assert.deepEqual((yield* gate.taskRouting(threadId, review))?.owners, []);
    }).pipe(Effect.provide(testLayer(dispatched)));
  },
);

it.effect(
  "binds each three-tier project task to its Layer 2 manager, rolls up Layer 3 workers and rework, and replays full three-tier activity with actor roles",
  () =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const time = (minute: number) =>
        "2026-12-02T10:" + String(minute).padStart(2, "0") + ":00.000Z";
      const managerA = ThreadId.make("thread:manager-a");
      const managerB = ThreadId.make("thread:manager-b");
      const workerA1 = ThreadId.make("thread:worker-a1");
      const workerA2 = ThreadId.make("thread:worker-a2");
      const workerA3 = ThreadId.make("thread:worker-a3");

      for (const [id, title, lineage, forkedNode] of [
        [threadId, "Main", {}, null],
        [
          managerA,
          "Build login UI",
          {
            rootThreadId: threadId,
            parentThreadId: threadId,
            relationshipToParent: "subagent",
            coreTaskRole: "manager",
          },
          "sub:mA-1",
        ],
        [
          managerB,
          "Write auth API docs",
          {
            rootThreadId: threadId,
            parentThreadId: threadId,
            relationshipToParent: "subagent",
            coreTaskRole: "manager",
          },
          "sub:mB-1",
        ],
        [
          workerA1,
          "Implement form component",
          {
            rootThreadId: threadId,
            parentThreadId: managerA,
            relationshipToParent: "subagent",
            coreTaskRole: "worker",
          },
          "sub:wA1",
        ],
        [
          workerA2,
          "Run visual check",
          {
            rootThreadId: threadId,
            parentThreadId: managerA,
            relationshipToParent: "subagent",
            coreTaskRole: "worker",
          },
          "sub:wA2",
        ],
        [
          workerA3,
          "Polish responsive layout",
          {
            rootThreadId: threadId,
            parentThreadId: managerA,
            relationshipToParent: "subagent",
            coreTaskRole: "worker",
          },
          "sub:wA3",
        ],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
          (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
          VALUES (${id},${projectId},${title},'codex','approval-required','default',${time(0)},${time(0)},
            ${JSON.stringify({ lineage, ...(forkedNode ? { forkedFrom: { nodeId: forkedNode } } : {}) })})`;
      }

      // Boss run 1 dispatches 2 Managers in parallel; Boss run 2 is pure Q&A (no dispatches).
      for (const [ordinal, runId, at, body] of [
        [1, "boss:req1", 0, { text: "Build login UI and write auth API docs", createdBy: "user" }],
        [2, "boss:qa", 1, { text: "What version of Node do we use?", createdBy: "user" }],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_runs
          (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
          VALUES (${runId},${threadId},${ordinal},'codex','completed',${time(at)},${time(at + 1)},'{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages
          (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
          VALUES (${"msg:" + runId},${threadId},${runId},'user',0,${time(at)},${time(at)},${JSON.stringify(body)})`;
      }

      // Two independent Managers dispatched from the same Boss request.
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('sub:mA-1',${threadId},'boss:req1','root','codex',${managerA},'app_owned','running',${time(2)},NULL,${time(2)},
          ${JSON.stringify({ title: "Build login UI", prompt: "Coordinate login UI", model: "gpt-5.4" })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('sub:mB-1',${threadId},'boss:req1','root','codex',${managerB},'app_owned','completed',${time(3)},${time(5)},${time(5)},
          ${JSON.stringify({ title: "Write auth API docs", prompt: "Coordinate API docs", result: "Docs ready", model: "claude-sonnet" })})`;

      // Manager A runs: initial run (dispatches 2 Workers) + wake run (receives Workers & summarizes).
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('mA:run1',${managerA},1,'codex','completed',${time(2)},${time(4)},'{"delegatedTaskId":"sub:mA-1"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('mA:plan',${managerA},'mA:run1','node',1,'assistant_message','completed',${time(3)},'{"text":"Splitting login form and visual check","phase":"commentary"}')`;

      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('manager-note',${threadId},'boss:req1','user',0,${time(3)},${time(3)},
          ${JSON.stringify({ createdBy: "agent", senderThreadId: managerA, text: "Splitting login form and visual check" })})`;

      // Layer 3 Workers under Manager A.
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('sub:wA1',${managerA},'mA:run1','node','codex',${workerA1},'app_owned','running',${time(4)},NULL,${time(4)},
          ${JSON.stringify({ title: "Implement form component", prompt: "Create LoginForm.tsx", model: "codex-mini" })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('sub:wA2',${managerA},'mA:run1','node','codex',${workerA2},'app_owned','failed',${time(5)},${time(9)},${time(9)},
          ${JSON.stringify({ title: "Run visual check", prompt: "Verify layout", result: "Viewport overflow", model: "codex-mini" })})`;

      // Worker A1 progress (via trigger -> core_task_progress), question/answer, and completion.
      yield* sql`UPDATE orchestration_v2_projection_subagents SET updated_at=${time(6)}, payload_json=json_set(payload_json,'$.progress','Created form fields') WHERE subagent_id='sub:wA1'`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('wA1:run1',${workerA1},1,'codex','completed',${time(4)},${time(8)},'{"delegatedTaskId":"sub:wA1"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('wA1:q1',${workerA1},'wA1:run1','node',1,'user_input_request','completed',${time(7)},
          ${JSON.stringify({ startedAt: time(6), completedAt: time(7), questions: [{ id: "q", question: "Support SSO?" }], questionAnswer: { answers: { q: { answers: ["Yes"] } } } })})`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET status='completed', completed_at=${time(8)}, updated_at=${time(8)}, payload_json=json_set(payload_json,'$.result','LoginForm.tsx implemented') WHERE subagent_id='sub:wA1'`;

      // The initial assignment also exists as the child's input. A later steer is a distinct instruction.
      yield* sql`UPDATE orchestration_v2_projection_runs SET payload_json=json_set(payload_json,'$.userMessageId','worker-input') WHERE run_id='wA1:run1'`;
      for (const [id, text] of [
        ["worker-input", "Create LoginForm.tsx"],
        ["worker-steer", "Also keep the tab order"],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_messages
          (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
          VALUES (${id},${workerA1},'wA1:run1','user',0,${time(5)},${time(5)},
            ${JSON.stringify({ createdBy: "agent", senderThreadId: managerA, text })})`;
      }

      // A worker asks on its own thread. The manager and Boss can mirror that exact request.
      // Only the Boss card has the user's answer until the asynchronous forwards drain.
      for (const [request, thread, run, minute, source, answer] of [
        ["worker:layout", workerA1, "wA1:run1", 4, null, null],
        ["manager:proxy", managerA, "mA:run1", 5, [workerA1, "worker:layout"], null],
        ["boss:proxy", threadId, "boss:req1", 6, [managerA, "manager:proxy"], ["Small", "Wide"]],
        ["worker:agent", workerA1, "wA1:run1", 7, null, "Use the agreed palette"],
      ] as const) {
        const payload = {
          ...(source && { delegatedQuestion: { threadId: source[0], requestId: source[1] } }),
          ...(answer && {
            answers: { layout: answer },
            answerAuthor:
              request === "worker:agent" ? { type: "agent", threadId: managerA } : { type: "user" },
          }),
        };
        yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests
          (runtime_request_id,thread_id,node_id,kind,status,created_at,resolved_at,payload_json)
          VALUES (${request},${thread},${request},'user_input',${answer ? "resolved" : "pending"},
            ${time(minute)},${answer ? time(8) : null},${JSON.stringify(payload)})`;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
          VALUES (${"card:" + request},${thread},${run},${request},${minute + 30},'user_input_request',
            ${answer ? "completed" : "waiting"},${time(minute)},
            ${JSON.stringify({ requestId: request, questions: [{ id: "layout", question: request === "worker:agent" ? "Which palette?" : "Which layouts?" }] })})`;
      }
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('async-answer:boss:proxy',${threadId},'boss:req1','user',0,${time(8)},${time(8)},
          '{"createdBy":"user","creationSource":"server","text":"Which layouts? Wrapped answer"}')`;
      for (const [id, thread, run, text] of [
        ["boss:private", threadId, "boss:req1", "Internal note for the other parallel task"],
        ["worker:private", workerA1, "wA1:run1", "Reading individual files now"],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
          VALUES (${id},${thread},${run},'node',45,'assistant_message','completed',${time(8)},
            ${JSON.stringify({ phase: "commentary", text })})`;
      }

      // Manager A wakes on Workers' completion (note: wake run has no delegatedTaskId!) and delivers summary.
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('mA:wake',${managerA},2,'codex','completed',${time(10)},${time(11)},'{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('mA:receipt',${managerA},'mA:wake','user',0,${time(10)},${time(10)},
          ${JSON.stringify({ createdBy: "agent", delegatedCompletion: { parentRunId: "mA:run1", taskIds: ["sub:wA1", "sub:wA2"] } })})`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET status='completed', completed_at=${time(11)}, updated_at=${time(11)}, payload_json=json_set(payload_json,'$.result','Login UI delivered; noted viewport check') WHERE subagent_id='sub:mA-1'`;

      // Boss wakes on Manager A's completion and sends closing summary.
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('boss:wakeA',${threadId},3,'codex','completed',${time(12)},${time(13)},'{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('msg:bossWakeA',${threadId},'boss:wakeA','user',0,${time(12)},${time(12)},
          ${JSON.stringify({ createdBy: "agent", delegatedCompletion: { parentRunId: "boss:req1", taskIds: ["sub:mA-1"] } })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('boss:summaryA',${threadId},'boss:wakeA','root',1,'assistant_message','completed',${time(13)},
          ${JSON.stringify({ messageId: "m-summaryA", startedAt: time(13), text: "Login UI accepted and shipped", phase: "final_answer" })})`;

      const board = yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: `manager:${managerA}`,
      });

      // Pure Q&A is excluded; 2 parallel Managers = 2 separate tasks.
      assert.equal(board.open.length, 0);
      assert.equal(board.closedTotal, 2);
      const taskA = board.closed.find((t) => t.id === `manager:${managerA}`)!;
      const taskB = board.closed.find((t) => t.id === `manager:${managerB}`)!;
      assert.equal(taskA.number, 1);
      assert.equal(taskB.number, 2);
      assert.equal(taskA.title, "Build login UI");
      assert.equal(taskB.title, "Write auth API docs");
      assert.equal(taskA.manager?.threadId, managerA);
      assert.equal(taskA.manager?.role, "manager");
      assert.equal(taskA.manager?.model, "gpt-5.4");
      assert.equal(board.activity?.manager?.threadTitle, "Build login UI");
      assert.deepEqual(
        taskA.workers?.map((w) => [String(w.id), w.status, w.role]),
        [
          ["sub:wA1", "completed", "worker"],
          ["sub:wA2", "failed", "worker"],
        ],
      );
      assert.equal(taskA.sourceRequest?.runId, "boss:req1");
      assert.equal(taskA.reply?.text, "Login UI accepted and shipped");
      assert.isTrue(taskA.reply?.isSummary);

      const entries = board.activity!.entries;
      assert.isTrue(entries.some((e) => e.kind === "request" && e.actorRole === "user"));
      assert.isTrue(
        entries.some(
          (e) => e.kind === "dispatch" && e.actorRole === "boss" && e.memberId === "sub:mA-1",
        ),
      );
      assert.isTrue(
        entries.some(
          (e) =>
            e.kind === "managerUpdate" &&
            e.actorRole === "manager" &&
            e.text === "Splitting login form and visual check",
        ),
      );
      assert.isTrue(
        entries.some(
          (e) =>
            e.kind === "dispatch" &&
            e.actorRole === "manager" &&
            e.memberId === "sub:wA1" &&
            e.parentMemberId === "sub:mA-1",
        ),
      );
      assert.isTrue(
        entries.some(
          (e) =>
            e.kind === "workerUpdate" &&
            e.actorRole === "worker" &&
            e.memberId === "sub:wA1" &&
            e.text === "Created form fields",
        ),
      );
      assert.isTrue(
        entries.some(
          (e) => e.kind === "question" && e.actorRole === "worker" && e.text === "Support SSO?",
        ),
      );
      assert.isTrue(
        entries.some((e) => e.kind === "answer" && e.actorRole === "unknown" && e.text === "Yes"),
      );
      assert.isTrue(
        entries.some(
          (e) => e.kind === "delivery" && e.actorRole === "worker" && e.memberId === "sub:wA1",
        ),
      );
      assert.isTrue(
        entries.some(
          (e) => e.kind === "failed" && e.actorRole === "worker" && e.memberId === "sub:wA2",
        ),
      );
      assert.isTrue(
        entries.some(
          (e) =>
            e.kind === "delivery" &&
            e.recipientRole === "manager" &&
            e.recipientMemberId === "sub:mA-1" &&
            !!e.receivedAt &&
            e.memberId === "sub:wA1" &&
            e.parentMemberId === "sub:mA-1",
        ),
      );
      assert.isTrue(
        entries.some(
          (e) => e.kind === "delivery" && e.actorRole === "manager" && e.memberId === "sub:mA-1",
        ),
      );
      assert.isTrue(
        entries.some(
          (e) =>
            e.kind === "delivery" &&
            e.recipientRole === "boss" &&
            !!e.receivedAt &&
            e.memberId === "sub:mA-1",
        ),
      );
      assert.equal(entries.at(-1)?.kind, "summary");
      assert.equal(entries.at(-1)?.actorRole, "boss");

      assert.deepEqual(
        entries.filter((entry) => entry.text === "Which layouts?").map((entry) => entry.actorRole),
        ["worker"],
      );
      assert.deepEqual(
        entries
          .filter((entry) => entry.kind === "dispatch" && entry.recipientMemberId === "sub:wA1")
          .map((entry) => [entry.text, entry.actorMemberId]),
        [
          ["Create LoginForm.tsx", "sub:mA-1"],
          ["Also keep the tab order", "sub:mA-1"],
        ],
      );
      const actualAnswer = entries.find((entry) => entry.text === "Small\nWide");
      assert.deepEqual(
        [actualAnswer?.actorRole, actualAnswer?.at, actualAnswer?.recipientMemberId],
        ["user", time(8), "sub:wA1"],
      );
      assert.equal(actualAnswer?.sourceThreadId, threadId);
      assert.equal(actualAnswer?.sourceId, "boss:proxy");
      assert.equal(entries.find((entry) => entry.text === "Which layouts?")?.recipientRole, "user");
      assert.equal(
        entries.find((entry) => entry.text === "Which palette?")?.recipientRole,
        "manager",
      );
      const agentAnswer = entries.find((entry) => entry.text === "Use the agreed palette");
      assert.deepEqual(
        [agentAnswer?.actorRole, agentAnswer?.actorMemberId, agentAnswer?.recipientMemberId],
        ["manager", "sub:mA-1", "sub:wA1"],
      );
      assert.isFalse(
        entries.some((entry) =>
          /Wrapped answer|other parallel task|individual files/.test(entry.text),
        ),
      );
      const second = (yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: taskB.id,
      })).activity!;
      assert.isFalse(
        second.entries.some((entry) =>
          /layouts|Wrapped answer|palette|other parallel task|Login UI accepted/.test(entry.text),
        ),
      );

      const statusText = "Splitting login form and visual check";
      assert.lengthOf(
        entries.filter((entry) => entry.text === statusText),
        1,
      );
      // Older managers only published their updates in their own task conversation.
      yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id='manager-note'`;
      const historical = (yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: taskA.id,
      })).activity!.entries.find((entry) => entry.text === statusText);
      assert.equal(historical?.actorMemberId, "sub:mA-1");
      assert.equal(historical?.sourceThreadId, managerA);
      assert.isUndefined(historical?.recipientRole);

      // The forwarding effect delivers the same answer into the child later; keep the user's actual card and timestamp.
      yield* sql`UPDATE orchestration_v2_projection_runtime_requests
        SET status='resolved',resolved_at=${time(10)},payload_json=${JSON.stringify({ answers: { layout: ["Small", "Wide"] }, answerAuthor: { type: "user" } })}
        WHERE runtime_request_id='worker:layout'`;
      // Before authors were stored, the resolution event still identifies an MCP answer, but not which agent sent it.
      yield* sql`UPDATE orchestration_v2_projection_runtime_requests SET payload_json=json_remove(payload_json,'$.answerAuthor')
        WHERE runtime_request_id='worker:agent'`;
      // An old resolution may outlive its raw event. The persisted exchange and
      // delivery still belong to this assignment; only the respondent is unknown.
      const withoutEvent = (yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: taskA.id,
        activityProgressOnly: true,
      })).activity!;
      assert.deepEqual(
        withoutEvent.entries
          .filter(
            (entry) => entry.text === "Which palette?" || entry.text === "Use the agreed palette",
          )
          .map((entry) => [entry.kind, entry.actorRole, entry.recipientRole, entry.memberId]),
        [
          ["question", "worker", "unknown", NodeId.make("sub:wA1")],
          ["answer", "unknown", "worker", NodeId.make("sub:wA1")],
        ],
      );
      const delivered = (entry: (typeof entries)[number]) =>
        entry.kind === "delivery" && entry.memberId === "sub:wA1";
      assert.deepEqual(withoutEvent.entries.find(delivered), entries.find(delivered));
      yield* sql`INSERT INTO orchestration_events(event_id,aggregate_kind,stream_id,stream_version,event_type,occurred_at,command_id,
          actor_kind,payload_json,metadata_json,application_event_version)
        VALUES ('historic-answer','thread',${workerA1},89,'runtime-request.updated',${time(8)},'mcp:old','server',
          '{"id":"worker:agent","status":"resolved"}','{}',2)`;
      const replay = (yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: taskA.id,
      })).activity!;
      assert.deepEqual(
        replay.entries.filter((e) => e.text === "Small\nWide").map((e) => [e.at, e.sourceId]),
        [[time(8), "boss:proxy"]],
      );
      assert.equal(
        replay.entries.find((e) => e.text === "Use the agreed palette")?.actorRole,
        "agent",
      );

      for (const status of ["failed", "interrupted", "cancelled"]) {
        yield* sql`UPDATE orchestration_v2_projection_runs SET status=${status} WHERE run_id='boss:wakeA'`;
        const wake = yield* core.taskBoard({
          projectId,
          rootThreadId: threadId,
          closedOffset: 0,
          activityTaskId: taskA.id,
          activityProgressOnly: true,
        });
        const current = [...wake.open, ...wake.closed].find((t) => t.id === taskA.id);
        assert.equal(current?.state, status === "failed" ? "attention" : "stopped");
        assert.deepEqual(
          wake.activity?.entries
            .filter((e) => e.actorRole === "boss" && e.kind === status)
            .map((e) => e.sourceId),
          ["boss:wakeA"],
        );
      }
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='failed' WHERE run_id='boss:wakeA'`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('boss:error',${threadId},'boss:wakeA','node',2,'error','failed',${time(13)},'{"failure":{"message":"Report failed"}}')`;
      const withReason = yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: taskA.id,
      });
      assert.deepEqual(
        withReason.activity?.entries
          .filter((e) => e.actorRole === "boss" && e.kind === "failed")
          .map((e) => e.text),
        ["Report failed"],
      );
      yield* sql`DELETE FROM orchestration_v2_projection_turn_items WHERE turn_item_id='boss:error'`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id='boss:wakeA'`;

      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('mA:after-summary',${managerA},3,'codex','failed',${time(14)},${time(15)},'{}')`;
      const afterFollowUp = yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
      });
      assert.isFalse(afterFollowUp.open.find((task) => task.id === taskA.id)?.reply?.isSummary);
      yield* sql`DELETE FROM orchestration_v2_projection_runs WHERE run_id='mA:after-summary'`;

      // Boss follows up on Manager A via t3_thread_send: stays on the SAME task (#1) with a new revision.
      yield* (yield* ServerSettingsService).updateSettings({
        projectCoordinators: { [projectId]: { taskDispositions: { "sub:mA-1": "closed" } } },
      });
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('boss:reworkA',${threadId},4,'codex','completed',${time(20)},${time(21)},'{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('msg:reworkA',${threadId},'boss:reworkA','user',0,${time(20)},${time(20)},'{"text":"Fix mobile spacing","createdBy":"user"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('sub:mA-2',${threadId},'boss:reworkA','root','codex',${managerA},'app_owned','running',${time(21)},NULL,${time(21)},
          ${JSON.stringify({ title: "Build login UI", prompt: "Fix mobile spacing", model: "gpt-5.4" })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('sub:wA3',${managerA},'mA:run2','node','codex',${workerA3},'app_owned','running',${time(22)},NULL,${time(22)},
          ${JSON.stringify({ title: "Polish responsive layout", prompt: "Adjust mobile grid", model: "codex-mini" })})`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES
          ('wA3:run1',${workerA3},1,'codex','waiting',${time(22)},'{}'),
          ('wA3:run2',${workerA3},2,'codex','queued',${time(23)},'{"delegatedTaskId":"another-task"}')`;

      const reworked = yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: `manager:${managerA}`,
      });
      assert.equal(reworked.open.length, 1);
      assert.equal(reworked.closedTotal, 1);
      const activeA = reworked.open[0]!;
      assert.equal(activeA.id, `manager:${managerA}`);
      assert.equal(activeA.number, 1);
      assert.equal(activeA.revision, "sub:mA-2");
      assert.equal(activeA.state, "active");
      assert.equal(activeA.workers?.length, 3);
      assert.equal(
        reworked.activity?.workers?.find((worker) => worker.id === "sub:wA3")?.activeRunId,
        "wA3:run1",
      );
      assert.isTrue(
        reworked.activity!.entries.some(
          (e) =>
            e.kind === "dispatch" &&
            e.actorRole === "manager" &&
            e.memberId === "sub:wA3" &&
            e.parentMemberId === "sub:mA-2",
        ),
      );

      // Rolling back a Manager run excludes Workers dispatched in that run from both board and activity timeline.
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('mA:run2',${managerA},3,'codex','rolled_back',${time(21)},${time(23)},'{"delegatedTaskId":"sub:mA-2"}')`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET status='completed', completed_at=${time(24)}, updated_at=${time(24)} WHERE subagent_id='sub:mA-2'`;

      yield* sql`UPDATE orchestration_v2_projection_runs SET status='failed' WHERE run_id='boss:wakeA'`;
      const retried = yield* core.taskBoard({ projectId, rootThreadId: threadId, closedOffset: 0 });
      assert.equal(retried.closed.find((task) => task.id === taskA.id)?.state, "completed");
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id='boss:wakeA'`;

      const afterRollback = yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: `manager:${managerA}`,
      });
      const taskAAfterRollback = afterRollback.closed.find((t) => t.id === `manager:${managerA}`)!;
      assert.isFalse(taskAAfterRollback.workers?.some((w) => String(w.id) === "sub:wA3"));
      assert.isFalse(afterRollback.activity!.entries.some((e) => String(e.memberId) === "sub:wA3"));
      const rollbackProgress = yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: `manager:${managerA}`,
        activityProgressOnly: true,
      });
      assert.isFalse(
        rollbackProgress.activity!.entries.some(
          (e) => e.memberId === "sub:wA3" || e.sourceId === "sub:wA3",
        ),
      );

      // A direct user follow-up run in the Manager thread that fails after completion moves the task to attention.
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('mA:directFail',${managerA},4,'codex','failed',${time(25)},${time(26)},'{}')`;
      const followUp = {
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: taskA.id,
        activityProgressOnly: true,
      };
      for (const status of ["interrupted", "cancelled"]) {
        yield* sql`UPDATE orchestration_v2_projection_runs SET status=${status} WHERE run_id='mA:directFail'`;
        const stopped = yield* core.taskBoard(followUp);
        assert.equal(stopped.closed.find((t) => t.id === taskA.id)?.state, "stopped", status);
        assert.equal(stopped.closed.find((t) => t.id === taskB.id)?.state, "completed");
        assert.equal(
          stopped.activity?.destinations?.stopped,
          stopped.activity?.entries.findLastIndex((e) => e.kind === status),
        );
        assert.deepEqual(
          stopped.activity?.entries
            .filter((entry) => entry.kind === status)
            .map((entry) => [entry.actorRole, entry.memberId]),
          [["manager", NodeId.make("sub:mA-2")]],
        );
      }
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='interrupted',payload_json='{"delegationYieldAttemptId":"handoff"}' WHERE run_id='mA:directFail'`;
      const handedOff = yield* core.taskBoard(followUp);
      assert.equal(handedOff.closed.find((t) => t.id === taskA.id)?.state, "completed");
      assert.isFalse(handedOff.activity!.entries.some((entry) => entry.kind === "interrupted"));
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='failed',payload_json='{}' WHERE run_id='mA:directFail'`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
        VALUES ('mA:error',${managerA},'mA:directFail','node',1,'error','failed',${time(26)},
          '{"failure":{"message":"Connection lost"}}')`;
      const afterDirectFail = yield* core.taskBoard(followUp);
      assert.equal(
        afterDirectFail.activity?.destinations?.failed,
        afterDirectFail.activity?.entries.findLastIndex((e) => e.kind === "failed"),
      );
      assert.deepEqual(
        afterDirectFail.activity?.entries
          .filter((entry) => entry.actorRole === "manager" && entry.kind === "failed")
          .map((entry) => [entry.memberId, entry.text]),
        [["sub:mA-2", "Connection lost"]],
      );
      const failedTaskA = afterDirectFail.open.find((t) => t.id === `manager:${managerA}`);
      assert.equal(failedTaskA?.state, "attention");

      // A subsequent direct run that succeeds clears the attention state back to completed.
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('mA:directRecover',${managerA},5,'codex','completed',${time(27)},${time(28)},'{}')`;
      const afterDirectRecover = yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
      });
      assert.equal(
        afterDirectRecover.closed.find((t) => t.id === `manager:${managerA}`)?.state,
        "completed",
      );

      // The manager still has its first assignment. Undoing only the Boss rework must not import that revision's worker.
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='rolled_back' WHERE run_id='boss:reworkA'`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id='mA:run2'`;
      const undone = yield* core.taskBoard({
        projectId,
        rootThreadId: threadId,
        closedOffset: 0,
        activityTaskId: taskA.id,
      });
      assert.equal(undone.closed.find((task) => task.id === taskA.id)?.revision, "sub:mA-1");
      assert.isFalse(
        undone.activity!.entries.some(
          (entry) => entry.memberId === "sub:wA3" || entry.text === "Fix mobile spacing",
        ),
      );
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "publishes manager-to-worker dispatch proposals on the project confirmation channel and executes on confirmation",
  () => {
    const dispatched: ModelSelection[] = [];
    const managerThreadId = ThreadId.make("thread:manager-1");
    const managerShell = {
      id: managerThreadId,
      projectId,
      archivedAt: null,
      deletedAt: null,
      lineage: {
        rootThreadId: threadId,
        parentThreadId: threadId,
        relationshipToParent: "subagent" as const,
        coreTaskRole: "manager" as const,
      },
    };
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const gate = yield* CoreProjects;
      const at = "2026-12-02T10:00:00.000Z";
      yield* sql`INSERT INTO orchestration_v2_projection_threads
        (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES (${managerThreadId},${projectId},'Frontend Manager','codex','approval-required','default',${at},${at},
          ${JSON.stringify({ lineage: managerShell.lineage })})`;

      const workerCmd = {
        ...command("manager-dispatches-worker"),
        parentThreadId: managerThreadId,
        parentRunId: RunId.make("run:manager-1"),
        title: "Build header component",
      };
      const pending = yield* gate.request(projectId, workerCmd, catalog).pipe(Effect.forkScoped);
      const proposals = Option.getOrThrow(yield* waiting(gate, threadId));
      assert.equal(proposals.length, 1);
      assert.equal(proposals[0]!.threadId, threadId);
      assert.equal(proposals[0]!.dispatcherRole, "manager");
      assert.equal(proposals[0]!.dispatcherThreadId, managerThreadId);
      assert.equal(proposals[0]!.dispatcherTitle, "Frontend Manager");
      yield* gate.decide({
        id: proposals[0]!.id,
        threadId,
        action: "choose",
        selection: alternate,
      });
      assert.equal(yield* Fiber.join(pending), taskId);
      assert.deepStrictEqual(dispatched, [alternate]);

      // Cancelling a manager-to-worker proposal rejects that request without launching, and a new proposal can still recover.
      const cancelledCmd = {
        ...command("manager-dispatches-worker-cancel"),
        parentThreadId: managerThreadId,
        parentRunId: RunId.make("run:manager-1"),
        title: "Cancelled worker",
      };
      const cancelledPending = yield* gate
        .request(projectId, cancelledCmd, catalog)
        .pipe(Effect.result, Effect.forkScoped);
      const cancelProposals = Option.getOrThrow(yield* waiting(gate, threadId));
      assert.equal(cancelProposals[0]!.dispatcherRole, "manager");
      yield* gate.decide({ id: cancelProposals[0]!.id, threadId, action: "cancel" });
      const cancelOutcome = yield* Fiber.join(cancelledPending);
      assert.equal(cancelOutcome._tag, "Failure");
      assert.deepStrictEqual(dispatched, [alternate]);

      const recoveredCmd = {
        ...command("manager-dispatches-worker-recover"),
        parentThreadId: managerThreadId,
        parentRunId: RunId.make("run:manager-1"),
        title: "Recovered worker",
      };
      const recoveredPending = yield* gate
        .request(projectId, recoveredCmd, catalog)
        .pipe(Effect.forkScoped);
      const recoverProposals = Option.getOrThrow(yield* waiting(gate, threadId));
      yield* gate.decide({ id: recoverProposals[0]!.id, threadId, action: "accept" });
      assert.equal(yield* Fiber.join(recoveredPending), taskId);
      assert.deepStrictEqual(dispatched, [alternate, recommendation]);
    }).pipe(
      Effect.provide(
        testLayer(dispatched, 10, undefined, {
          project: { id: projectId, archivedAt: null },
          root: managerShell as unknown as Pick<
            OrchestrationV2ThreadShell,
            "id" | "projectId" | "archivedAt" | "deletedAt"
          >,
          restores: [],
        }),
      ),
    );
  },
);

it.effect.each(["confirm", "timeout"] as const)(
  "rejects only the corrected manager's stale worker proposal on %s",
  (decision) => {
    const dispatched: ModelSelection[] = [];
    const design = ThreadId.make("thread:design-manager");
    const docs = ThreadId.make("thread:docs-manager");
    const lineage = {
      rootThreadId: threadId,
      parentThreadId: threadId,
      relationshipToParent: "subagent",
      coreTaskRole: "manager",
    } as const;
    const managers = new Map(
      [design, docs].map((id) => [
        id,
        { id, projectId, archivedAt: null, deletedAt: null, lineage } as OrchestrationV2ThreadShell,
      ]),
    );
    const designRun = RunId.make("run:design");
    const docsRun = RunId.make("run:docs");
    const old = {
      ...command("design-old"),
      parentThreadId: design,
      parentRunId: designRun,
      task: "Export the diagram as PNG",
    };
    const sibling = {
      ...command("docs-unchanged"),
      parentThreadId: docs,
      parentRunId: docsRun,
      modelSelection: alternate,
    };
    const revised = {
      ...old,
      commandId: CommandId.make("design-revised"),
      task: "Export the diagram as SVG",
    };

    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const gate = yield* CoreProjects;
      const at = "2026-12-03T10:00:00.000Z";
      for (const [id, run] of [
        [design, designRun],
        [docs, docsRun],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
          (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
          VALUES (${id},${projectId},${id},'codex','approval-required','default',${at},${at},${JSON.stringify({ lineage })})`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs
          (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
          VALUES (${run},${id},1,'codex','running',${at},${JSON.stringify({ userMessageId: "assignment:" + id, projectTaskThreadId: id })})`;
      }
      const waitForCard = (id: CommandId) =>
        gate.watch(threadId).pipe(
          Stream.filter((rows) => rows.some((card) => card.id === id)),
          Stream.runHead,
        );
      const pending = yield* gate
        .request(projectId, old, catalog)
        .pipe(Effect.result, Effect.forkScoped);
      const unrelated = yield* gate.request(projectId, sibling, catalog).pipe(Effect.forkScoped);
      yield* waitForCard(old.commandId);
      yield* waitForCard(sibling.commandId);
      yield* sql`INSERT INTO orchestration_v2_projection_messages
        (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('human-correction',${design},${designRun},'user',0,${at},${at},'{"createdBy":"user","text":"Use SVG, not PNG."}')`;

      if (decision === "confirm") {
        const manual = yield* gate
          .decide({ id: old.commandId, threadId, action: "accept" })
          .pipe(Effect.result);
        assert.equal(manual._tag, "Failure");
        if (manual._tag === "Failure")
          assert.include(manual.failure.message, "请依据最新消息重新分派");
        yield* gate.decide({ id: sibling.commandId, threadId, action: "accept" });
      } else {
        yield* TestClock.adjust(10_000);
      }
      const result = yield* Fiber.join(pending);
      assert.equal(result._tag, "Failure");
      if (result._tag === "Failure") assert.include(result.failure.message, "收到更新的要求");
      assert.equal(yield* Fiber.join(unrelated), taskId);
      assert.deepEqual(dispatched, [alternate]);

      // A queued edit is not an applied revision. Do not let the old run open another card
      // while it is waiting, or mistake another task's input / an agent report for this edit.
      const queuedId = RunId.make("run:queued-edit");
      const newMessage = "edit:queued";
      const queueTask = (id: ThreadId, queueHeld = false) =>
        sql`UPDATE orchestration_v2_projection_runs SET payload_json=${JSON.stringify({ userMessageId: newMessage, projectTaskThreadId: id, queueHeld })} WHERE run_id=${queuedId}`;
      const queueAuthor = (payload: object) =>
        sql`UPDATE orchestration_v2_projection_messages SET payload_json=${JSON.stringify(payload)} WHERE message_id=${newMessage}`;
      const route = () => gate.taskRouting(design, designRun);
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES(${queuedId},${design},2,'codex','queued',${at},'{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES(${newMessage},${design},${queuedId},'user',0,${at},${at},'{"createdBy":"user"}')`;
      yield* queueTask(docs);
      assert.isUndefined((yield* route())?.pendingTaskInput);
      yield* queueTask(design, true);
      assert.isUndefined((yield* route())?.pendingTaskInput);
      yield* queueTask(design);
      for (const payload of [
        { createdBy: "agent" },
        { createdBy: "user", notification: {} },
        { createdBy: "user", delegatedCompletion: {} },
        { createdBy: "user", scheduledTaskId: "later" },
      ]) {
        yield* queueAuthor(payload);
        assert.isUndefined((yield* route())?.pendingTaskInput);
      }
      yield* queueAuthor({ createdBy: "user" });
      assert.equal((yield* route())?.pendingTaskInput, true);
      assert.equal((yield* route())?.revision, "human-correction");
      const blocked = yield* Effect.flip(
        gate.request(
          projectId,
          { ...old, commandId: CommandId.make("retry-while-queued") },
          catalog,
        ),
      );
      assert.include(blocked.message, "正在排队");
      assert.deepEqual(dispatched, [alternate]);
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='cancelled' WHERE run_id=${queuedId}`;
      assert.isUndefined((yield* route())?.pendingTaskInput);

      const next = yield* gate.request(projectId, revised, catalog).pipe(Effect.forkScoped);
      const cards = Option.getOrThrow(yield* waitForCard(revised.commandId));
      assert.deepEqual(
        cards.map((card) => card.id),
        [revised.commandId],
      );
      yield* gate.decide({ id: revised.commandId, threadId, action: "accept" });
      assert.equal(yield* Fiber.join(next), taskId);
      assert.equal(yield* gate.request(projectId, revised, catalog), taskId);
      assert.deepEqual(dispatched, [alternate, recommendation]);
    }).pipe(
      Effect.provide(
        testLayer(dispatched, 10, undefined, {
          project: { id: projectId, archivedAt: null },
          root: null,
          restores: [],
          managers,
        }),
      ),
    );
  },
);

it.effect(
  "registers explicitly marked to-dos as independent durable cards and reopens only its selected revision",
  () =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const scope = { projectId, rootThreadId: threadId };
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json) VALUES('faq',${threadId},'faq-turn','user',0,'0','0',json_object('text','What does this project do?'))`;
      for (const timeline of [true, false, true]) {
        const discussion = yield* core.taskBoard({ ...scope, closedOffset: 0, timeline });
        assert.lengthOf(discussion.tasks ?? discussion.open, 0);
        assert.lengthOf(discussion.closed, 0);
      }
      const long = "待办: write report\r\n" + "x".repeat(512 * 1024) + "\n/todo draw graph";
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json) VALUES('question',${threadId},'turn','user',0,'1','1',json_object('text',${long}))`;
      const create = (title: string) =>
        core.projectTask(
          scope,
          { action: "create", registerTodo: true, title, excerpt: title },
          "turn",
          "question",
        );
      assert.include((yield* Effect.flip(create("write"))).message, "登记待办");
      const [report] = yield* create("write report");
      const [graph] = yield* create("draw graph");
      assert.notEqual(report!.cardId, graph!.cardId);
      assert.equal("task:" + report!.projectTaskThreadId, report!.cardId);
      assert.equal("task:" + graph!.projectTaskThreadId, graph!.cardId);
      assert.equal((yield* create("write report"))[0]?.cardId, report!.cardId);
      const board = () =>
        core.taskBoard({
          ...scope,
          closedOffset: 0,
          timeline: true,
          activityTaskId: report!.cardId,
        });
      const first = yield* board();
      assert.lengthOf(first.tasks!, 2);
      assert.lengthOf(first.nodes!, 1);
      const node = first.nodes![0]!;
      assert.equal(node.previewText, "write report");
      assert.equal(node.messageId, "question");
      assert.isBelow(JSON.stringify(first).length, 16_384);
      const detail = yield* core.taskNodeDetail({ ...scope, nodeId: node.nodeId });
      assert.equal(detail?.body.length, 16_384);
      assert.isTrue(detail?.bodyTruncated);
      assert.isTrue(long.startsWith(detail!.body));
      yield* core.taskManage({ ...scope, action: "complete_task", cardId: report!.cardId });
      assert.equal(
        (yield* core.projectTask(
          scope,
          { action: "lookup_archive", query: "report" },
          "turn",
          "question",
        ))[0]?.status,
        "completed",
      );
      yield* core.taskManage({
        ...scope,
        action: "reopen_task",
        cardId: report!.cardId,
        reason: "add appendix",
      });
      const reopened = yield* board();
      assert.equal(reopened.tasks!.find((t) => t.cardId === report!.cardId)?.revisionNum, 2);
      assert.equal(reopened.revisions![0]?.revisionNum, 1);
      assert.equal(reopened.nodes!.at(-1)?.previewText, "add appendix");
      for (const revisionNum of [0, 1]) {
        const view = yield* core.taskBoard({
          ...scope,
          closedOffset: 0,
          timeline: true,
          activityTaskId: report!.cardId,
          revisionNum,
        });
        assert.isAbove(view.nodes!.length, 0);
        assert.equal(view.nodeTotal, view.nodes!.length);
        assert.isTrue(view.nodes!.every((n) => n.revisionNum === (revisionNum || 2)));
      }
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect("expires abandoned drafts on every terminal path without consuming card numbers", () =>
  Effect.gen(function* () {
    const core = yield* CoreProjects;
    const sql = yield* SqlClient.SqlClient;
    const scope = { projectId, rootThreadId: threadId };
    for (const [ordinal, status] of [
      "failed",
      "cancelled",
      "interrupted",
      "rolled_back",
    ].entries()) {
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES(${status},${threadId},${ordinal + 1},'codex','running','1',json_object('userMessageId',${status}))`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES(${status},${threadId},${status},'user',0,'1','1','{"text":"优化一下"}')`;
      const create = () =>
        core.projectTask(
          scope,
          { action: "split", title: "Layout", excerpt: "优化一下" },
          status,
          status,
        );
      const [draft] = yield* create();
      assert.equal(draft?.status, "draft");
      assert.equal((yield* create())[0]?.cardId, draft!.cardId);
      const reference = (runId: string) =>
        core.timelineReference(scope, draft!.cardId, undefined, { runId, messageId: status });
      assert.isNull(yield* reference("other"));
      assert.equal((yield* reference(status))?.title, "Layout");
      yield* sql`UPDATE orchestration_v2_projection_runs SET status=${status} WHERE run_id=${status}`;
      assert.isNull(yield* reference(status));
      yield* Effect.flip(create());
    }
    for (const table of [
      "core_project_tasks",
      "core_task_root_anchors",
      "core_task_timeline_nodes",
      "core_task_drafts",
    ]) {
      assert.lengthOf(yield* sql`SELECT 1 FROM ${sql(table)}`, 0);
    }
  }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "keeps continuation read-only and starts one revision per batch of fresh assignments",
  () =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const scope = { projectId, rootThreadId: threadId };
      const cardId = "task:project-task:v2:work";
      const board = () =>
        core.taskBoard({ ...scope, timeline: true, closedOffset: 0, activityTaskId: cardId });
      const assign = (
        id: string,
        by: string,
        status: string,
      ) => sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
    VALUES(${id},${threadId},'parent','codex',${id},'app_owned',${status},'1','2',json_object('projectTaskThreadId','project-task:v2:work','createdBy',${by},'prompt','work'))`;
      yield* assign("first", "agent", "completed");
      yield* core.taskManage({ ...scope, action: "complete_task", cardId });
      const original = yield* board();
      const [valid] = yield* core.projectTask(scope, { action: "continue", cardId }, "other", "m");
      assert.equal(valid?.status, "completed");
      yield* Effect.flip(
        core.projectTask(scope, { action: "reopen", cardId, reason: "reminder" }, "other", "m"),
      );
      assert.deepEqual((yield* board()).nodes, original.nodes);
      yield* sql`UPDATE orchestration_v2_projection_subagents SET updated_at='3' WHERE subagent_id='first'`;
      yield* assign("discussion", "user", "running");
      assert.equal((yield* board()).selectedCard?.status, "completed");
      assert.equal((yield* board()).selectedCard?.revisionNum, 1);
      yield* assign("next", "agent", "running");
      yield* assign("review", "agent", "running");
      const revised = yield* board();
      assert.equal(revised.selectedCard?.revisionNum, 2);
      assert.equal(revised.selectedCard?.status, "in_progress");
      assert.deepEqual(
        revised.nodes!.filter((n) => n.kind === "dispatch").map((n) => n.revisionNum),
        [1, 2, 2],
      );
      assert.lengthOf(revised.revisions!, 1);
      yield* sql`UPDATE orchestration_v2_projection_subagents SET updated_at='4'`;
      assert.equal((yield* board()).selectedCard?.revisionNum, 2);
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "limits first dispatch recovery to an unassigned origin of the exact request, even before a board refresh",
  () =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const scope = { projectId, rootThreadId: threadId };
      const origin = { projectId, runId: "turn", messageId: "request" };
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES('request',${threadId},'turn','user',0,'1','1',json_object('text',${"待办：Write report\n待办：draw graph"}))`;
      const register = (title: string) =>
        core.projectTask(
          scope,
          { action: "create", registerTodo: true, title, excerpt: title },
          origin.runId,
          origin.messageId,
        );
      const [report] = yield* register("Write report");
      const [graph] = yield* register("draw graph");
      const key = report!.projectTaskThreadId!;
      assert.equal(yield* undispatchedOriginTitle(threadId, key, origin), "Write report");
      for (const other of [
        { ...origin, runId: "another" },
        { ...origin, messageId: "another" },
        { ...origin, projectId: ProjectId.make("other") },
      ]) {
        assert.isNull(yield* undispatchedOriginTitle(threadId, key, other));
      }
      assert.isNull(yield* undispatchedOriginTitle(ThreadId.make("other-root"), key, origin));
      yield* sql`INSERT INTO core_task_thread_bindings(id,project_id,root_thread_id,child_thread_id,card_id,binding_mode,last_active_at)
      VALUES ('binding',${projectId},${threadId},'worker',${graph!.cardId},'exclusive','2')`;
      assert.isNull(yield* undispatchedOriginTitle(threadId, graph!.projectTaskThreadId!, origin));
      yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,updated_at,payload_json)
      VALUES('live',${threadId},'turn','parent','codex','worker','app_owned','running','2',json_object('projectTaskThreadId',${key}))`;
      assert.isNull(yield* undispatchedOriginTitle(threadId, key, origin));
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "backfills one root, keeps same-window assignments separate and claims an ambiguous child message",
  () => {
    const receipts: string[] = [];
    return Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const scope = { projectId, rootThreadId: threadId };
      const child = ThreadId.make("shared-window");
      for (const [id, root, card, previous] of [
        ["a", threadId, "project-task:v2:aaa", null],
        ["b", threadId, "project-task:v2:bbb", "a"],
        ["outside", "other", "ccc", null],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,updated_at,payload_json) VALUES(${id},${root},'parent','codex',${child},'app_owned','completed',${id},json_object('projectTaskThreadId',${card},'projectTaskTitle',${card},'afterTaskId',${previous},'prompt','prompt','result','delivery'))`;
      }
      yield* sql`INSERT INTO core_project_tasks(card_id,project_id,root_thread_id,seq_num,title,created_at,updated_at) VALUES('task:reused-key','other-project','old-root',1,'Older task','1','1')`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,updated_at,payload_json) VALUES('legacy-collision',${threadId},'parent','codex',${child},'app_owned','completed','c','{"projectTaskThreadId":"reused-key"}')`;
      const input = {
        ...scope,
        closedOffset: 0,
        timeline: true,
        childThreadId: child,
        activityTaskId: "task:project-task:v2:bbb",
      };
      const board = yield* core.taskBoard(input);
      assert.lengthOf(board.tasks!, 2);
      assert.isFalse(board.childCards!.some((c) => c.cardId === "task:reused-key"));
      assert.lengthOf(
        yield* sql`SELECT 1 FROM core_task_thread_bindings WHERE card_id='task:reused-key'`,
        0,
      );
      assert.equal(board.nodes![0]?.sourceCardId, "task:project-task:v2:aaa");
      assert.equal(board.nodes![0]?.sourceNodeId, "delivery/a");
      assert.isNumber(board.nodes![0]?.sourceNumber);
      assert.equal(board.nodes![0]?.reusedWindow, 1);
      assert.equal(board.selectedCard?.members?.[0]?.threadId, child);
      assert.equal(board.selectedCard?.members?.[0]?.activeRunId, null);
      const attribution = yield* core.taskBoard({ ...input, attributionOnly: true });
      assert.lengthOf(attribution.tasks!, 0);
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json) VALUES('chat-only',${child},1,'codex','completed','1','{"taskChatOnly":true}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json) VALUES('private',${child},'chat-only','user',0,'c','c','{"text":"only in chat"}')`;
      assert.equal(
        (yield* core.taskBoard({ ...input, attributionOnly: true })).pendingClaimCount,
        0,
      );
      assert.lengthOf(yield* sql`SELECT * FROM core_task_backfills`, 1);
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json) VALUES('ambiguous',${child},'user',0,'c','c','{"text":"revise it"}')`;
      const pending = yield* core.taskBoard(input);
      assert.equal(pending.pendingClaimCount, 1);
      assert.deepEqual(
        pending.tasks?.map((task) => task.pendingCount),
        [1, 1],
      );
      assert.deepEqual(pending.tasks?.map((task) => task.dispositionKey).sort(), ["a", "b"]);
      const nodeId = pending.pendingClaims![0]!.nodeId;
      yield* core.taskManage({
        ...scope,
        action: "claim_node",
        cardId: "task:project-task:v2:bbb",
        nodeId,
      });
      yield* core.taskManage({
        ...scope,
        action: "set_child_default_card",
        childThreadId: child,
        cardId: "task:project-task:v2:aaa",
      });
      const unbound = yield* Effect.flip(
        core.taskManage({
          ...scope,
          action: "set_child_default_card",
          childThreadId: ThreadId.make("unbound"),
        }),
      );
      assert.include(unbound.message, "绑定");
      const claimed = yield* core.taskBoard(input);
      assert.equal(claimed.pendingClaimCount, 0);
      assert.deepEqual(
        claimed.tasks?.map((task) => task.pendingCount),
        [0, 0],
      );
      assert.equal(claimed.childDefaultCard, "task:project-task:v2:aaa");
      assert.equal(claimed.nodes!.at(-1)?.syncState, "pending_sync_to_boss");
      assert.deepEqual(receipts, []);
      yield* core.taskManage({ ...scope, nodeId, action: "sync_child_to_boss" });
      yield* core.taskManage({ ...scope, nodeId, action: "sync_child_to_boss" });
      assert.lengthOf(receipts, 1);
      assert.include(receipts[0]!, nodeId);
      assert.equal((yield* core.taskNodeDetail({ ...scope, nodeId }))?.node.syncState, "synced");
    }).pipe(
      Effect.provide(
        testLayer([], 10, undefined, {
          receipts,
          project: { id: projectId, archivedAt: null },
          root: null,
          restores: [],
        }),
      ),
    );
  },
);

it.effect(
  "attributes wake-driven work to the delivery and keeps protocol messages out of the tree",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const core = yield* CoreProjects;
      const scope = { projectId, rootThreadId: threadId };
      const board = () =>
        core.taskBoard({ ...scope, timeline: true, closedOffset: 0, activityTaskId: "task:guide" });
      const wake =
        "Delegated task node:delegated-task:command%3Amcp sourceThreadId=thread:delegated-1";
      for (const [i, id, payload] of [
        [1, "request", { text: "我想了解 Delegated task 的来源。", createdBy: "user" }],
        [
          2,
          "wake",
          {
            text: "internal envelope",
            createdBy: "agent",
            delegatedCompletion: { taskIds: ["request"] },
          },
        ],
        [3, "legacy", { text: wake }],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES(${id},${threadId},${i},'codex','completed','1',json_object('userMessageId',${id}))`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES(${id},${threadId},${id},'user',0,'1','1',${JSON.stringify(payload)})`;
        yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,run_id,parent_node_id,provider,origin,status,started_at,updated_at,payload_json)
        VALUES(${id},${threadId},${id},'parent','codex','app_owned','completed',${String(i)},'3',json_object('projectTaskThreadId','guide','title','提交说明','prompt',${"Act as the review sub-agent for this task.\n派单说明：请 [[worker]] **核对[赛程原文](/Users/demo/file.md)。** 再检查。"},'result','已核实。'))`;
      }
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES('answer',${threadId},'wake','assistant',0,'4','4','{"text":"**建议今天就提交。** [原文](https://example.org)"}'),
      ('ack',${threadId},'wake','assistant',0,'5','5',json_object('text',${quietChildReceipt}))`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
      VALUES('ack-item',${threadId},'wake',1,'assistant_message','completed','5',json_object('text',${quietChildReceipt},'phase','final_answer'))`;
      const rows = (yield* board()).nodes!;
      assert.deepEqual(
        rows.filter((n) => n.kind === "user_request").map((n) => n.messageId),
        ["request"],
      );
      assert.isFalse(rows.some((n) => n.previewText === quietChildReceipt));
      assert.equal(
        rows.find((n) => n.nodeId === "dispatch/wake")?.parentNodeId,
        "delivery/request",
      );
      assert.equal(rows.find((n) => n.nodeId === "dispatch/wake")?.title, "核对赛程原文。");
      assert.equal(rows.find((n) => n.messageId === "answer")?.title, "建议今天就提交。");
      yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json='{"text":"**更正提交日期。**"}' WHERE message_id='answer'`;
      assert.equal(
        (yield* board()).nodes!.find((n) => n.messageId === "answer")?.title,
        "更正提交日期。",
      );
      yield* Effect.flip(
        core.projectTask(
          scope,
          { action: "create", title: "invalid", excerpt: "internal envelope" },
          "wake",
          "wake",
        ),
      );
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "pages compact timeline metadata in SQL and reads only the selected reply's tool interval",
  () =>
    Effect.gen(function* () {
      const core = yield* CoreProjects;
      const sql = yield* SqlClient.SqlClient;
      const scope = { projectId, rootThreadId: threadId };
      const input = { ...scope, timeline: true, closedOffset: 0 };
      const text = "draft " + "z".repeat(700);
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json) VALUES('r',${threadId},1,'codex','completed','1','{"userMessageId":"u"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json) VALUES('u',${threadId},'r','user',0,'1','1','{"text":"待办：draft"}')`;
      const [card] = yield* core.projectTask(
        scope,
        { action: "create", registerTodo: true, title: "draft", excerpt: "draft" },
        "r",
        "u",
      );
      const cardId = card!.cardId;
      for (let n = 0; n < 32; n++) {
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json) VALUES(${"tool" + n},${threadId},'r',${n * 2},'command_execution','completed','2',json_object('input','pwd','output',${n === 31 ? "z".repeat(512 * 1024) : text}))`;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json) VALUES(${"reply" + n},${threadId},'r',${n * 2 + 1},'assistant_message','completed','3',json_object('text',${text},'phase',${n === 31 ? "final_answer" : "partial_answer"}))`;
      }
      const first = yield* core.taskBoard({ ...input, activityTaskId: cardId });
      const second = yield* core.taskBoard({
        ...input,
        activityTaskId: cardId,
        activityOffset: 30,
      });
      assert.lengthOf(first.nodes!, 30);
      assert.equal(second.nodes![0]?.seq, 31);
      assert.isTrue([...first.nodes!, ...second.nodes!].every((n) => n.previewText.length <= 240));
      const reply = second.nodes!.find((n) => n.kind === "boss_delivery")!;
      assert.equal(reply.toolCount, 1);
      assert.equal(first.tasks![0]?.status, "open");
      assert.deepEqual(first.revisions, []);
      const detail = yield* core.taskNodeDetail({ ...scope, nodeId: reply.nodeId });
      assert.equal(detail?.body, text);
      const bodyOnly = yield* core.taskNodeDetail({
        ...scope,
        nodeId: reply.nodeId,
        includeToolTrace: false,
      });
      assert.equal(bodyOnly?.body, text);
      assert.deepEqual(bodyOnly?.toolTrace, []);
      assert.lengthOf(detail!.toolTrace[0]!.detail, 4097);
      assert.isTrue(detail!.toolTrace[0]!.detail.endsWith("…"));
      assert.deepEqual(
        detail?.toolTrace.map((t) => t.id),
        ["tool31"],
      );
      const plan = yield* sql<{
        detail: string;
      }>`EXPLAIN QUERY PLAN SELECT node_id FROM core_task_timeline_nodes WHERE card_id=${cardId} ORDER BY seq LIMIT 30`;
      assert.isTrue(plan.some((r) => r.detail.includes("INDEX") && r.detail.includes("card_id")));
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect("pages the readable timeline by assignment and preserves raw history for evidence", () =>
  Effect.gen(function* () {
    const core = yield* CoreProjects;
    const sql = yield* SqlClient.SqlClient;
    const card = "task:tree";
    const input = {
      projectId,
      rootThreadId: threadId,
      timeline: true,
      activityTaskId: card,
      closedOffset: 0,
    };
    yield* sql`INSERT INTO core_project_tasks(card_id,project_id,root_thread_id,seq_num,title,created_at,updated_at) VALUES(${card},${projectId},${threadId},1,'Report','1','1')`;
    yield* sql`WITH RECURSIVE steps(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM steps WHERE i<65)
        INSERT INTO core_task_timeline_nodes(node_id,root_thread_id,card_id,seq,kind,parent_node_id,thread_id,run_id,assignment_id,title,preview_text,created_at,updated_at)
        SELECT CASE i WHEN 30 THEN 'dispatch/a' WHEN 64 THEN 'delivery/a' ELSE 'event/'||i END,${threadId},${card},i,
          CASE WHEN i<30 OR i=65 THEN 'user_request' WHEN i=30 THEN 'dispatch' WHEN i=31 THEN 'question_gate' WHEN i=64 THEN 'child_delivery' ELSE 'child_interim' END,
          CASE WHEN i BETWEEN 31 AND 64 THEN 'dispatch/a' END,'worker','run',CASE WHEN i BETWEEN 30 AND 64 THEN 'a' END,'Title',
          CASE WHEN i IN (63,64) THEN '42 ms' ELSE 'step '||i END,'1','1' FROM steps`;
    yield* sql`UPDATE core_task_timeline_nodes SET assignment_id=null,parent_node_id=null WHERE node_id='event/63'`;
    yield* sql`UPDATE core_task_timeline_nodes SET parent_node_id='event/63',source_node_id='delivery/a',source_card_id=${card} WHERE node_id='event/65'`;
    const page = yield* core.taskBoard({ ...input, activityProgressOnly: true, revisionNum: 0 });
    assert.equal(page.nodeTotal, 31);
    assert.includeMembers(
      page.nodes!.map((n) => n.nodeId),
      ["dispatch/a", "event/31", "event/62", "delivery/a"],
    );
    assert.isAtMost(page.nodes!.length, 35);
    assert.lengthOf(
      page.nodes!.filter((n) => n.previewText === "42 ms"),
      1,
    );
    const next = yield* core.taskBoard({
      ...input,
      activityProgressOnly: true,
      revisionNum: 0,
      activityOffset: 30,
    });
    assert.deepEqual(
      next.nodes!.map((n) => n.seq),
      [65],
    );
    assert.equal(next.nodes![0]?.sourceOffset, 0);
    assert.equal(next.nodes![0]?.parentNodeId, "dispatch/a");
    const raw = yield* core.taskBoard(input);
    assert.equal(raw.nodeTotal, 65);
    assert.lengthOf(raw.nodes!, 30);
  }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "reconciles a settled delivery after delayed acknowledgements without replaying it into v2",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const core = yield* CoreProjects;
      const scope = { projectId, rootThreadId: threadId };
      const cardId = "task:project-task:v2:deployment";
      const board = () =>
        core.taskBoard({ ...scope, timeline: true, closedOffset: 0, activityTaskId: cardId });
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES('root',${threadId},1,'codex','running','1','{"userMessageId":"request"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES('request',${threadId},'root','user',0,'1','1','{"text":"deploy"}')`;
      for (const id of ["worker", "reviewer"]) {
        yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES(${id},${threadId},'root','parent','codex',${id},'app_owned','completed','2','3','4.944','{"projectTaskThreadId":"project-task:v2:deployment","result":"ready"}')`;
      }
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
      VALUES('answer',${threadId},'root',1,'assistant_message','completed','4.876','{"text":"deployment done"}')`;
      const first = yield* board();
      assert.deepEqual(
        first.selectedCard?.members?.map((m) => m.status),
        ["completed", "completed"],
      );
      assert.notEqual(first.selectedCard?.status, "completed");
      const change = (action: "complete_task" | "reopen_task") =>
        core.taskManage({ ...scope, cardId, action });
      assert.include((yield* Effect.flip(change("complete_task"))).message, "运行");
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed',completed_at='4.907' WHERE run_id='root'`;
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests(runtime_request_id,thread_id,node_id,kind,status,created_at,payload_json)
      VALUES('approve',${threadId},'node','command','pending','4','{}')`;
      assert.notEqual((yield* board()).selectedCard?.status, "completed");
      assert.include((yield* Effect.flip(change("complete_task"))).message, "审批");
      const complete = () => core.projectTask(scope, { action: "complete", cardId }, "review", "m");
      assert.include((yield* Effect.flip(complete())).message, "审批");
      yield* sql`UPDATE orchestration_v2_projection_runtime_requests SET status='resolved'`;
      yield* sql`UPDATE orchestration_v2_projection_subagents SET completed_at='5' WHERE subagent_id='reviewer'`;
      assert.notEqual((yield* board()).selectedCard?.status, "completed");
      yield* sql`UPDATE orchestration_v2_projection_subagents SET completed_at='3' WHERE subagent_id='reviewer'`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES('follow-up','reviewer',1,'codex','queued','4','{"delegatedTaskId":"reviewer"}')`;
      assert.notEqual((yield* board()).selectedCard?.status, "completed");
      assert.include((yield* Effect.flip(complete())).message, "运行");
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id='follow-up'`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES('stream',${threadId},'root','assistant',1,'4','4','{}')`;
      assert.notEqual((yield* board()).selectedCard?.status, "completed");
      yield* sql`UPDATE orchestration_v2_projection_messages SET streaming=0 WHERE message_id='stream'`;
      assert.lengthOf(yield* sql`SELECT 1 FROM core_task_dirty_items`, 0);
      const offPage = yield* core.taskBoard({
        ...scope,
        timeline: true,
        closedOffset: 0,
        taskOffset: 20,
        activityTaskId: cardId,
      });
      assert.lengthOf(offPage.tasks!, 0);
      assert.equal(offPage.selectedCard?.status, "completed");
      assert.equal((yield* board()).closedTotal, 1);
      yield* change("complete_task");
      const changes = yield* Stream.toPull(core.taskBoardChanges(scope));
      assert.deepEqual(yield* changes, [0]);
      yield* change("reopen_task");
      yield* change("reopen_task");
      assert.deepEqual(yield* changes, [1]);
      const reopened = yield* board();
      assert.equal(reopened.selectedCard?.revisionNum, 2);
      assert.equal(reopened.selectedCard?.status, "in_progress");
      assert.lengthOf(reopened.revisions!, 1);
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect.each(["failed", "interrupted"] as const)(
  "settles a %s assignment only after its own continuation delivers, then invalidates the rolled back turn",
  (status) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const core = yield* CoreProjects;
      const scope = { projectId, rootThreadId: threadId };
      const cardId = "task:project-task:v2:resume";
      const board = () =>
        core.taskBoard({ ...scope, timeline: true, closedOffset: 0, activityTaskId: cardId });
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES('root',${threadId},1,'codex','completed','1','{"userMessageId":"request"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES('request',${threadId},'root','user',0,'1','1','{"text":"write report"}')`;
      for (const [index, id] of ["first", "retry"].entries()) {
        const outcome = index === 0 ? status : "completed";
        const createdBy = index === 1 && status === "interrupted" ? "user" : "agent";
        yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
          VALUES(${id},${threadId},'root','parent','codex','worker','app_owned',${outcome},${String(2 * index + 2)},${String(2 * index + 3)},${String(2 * index + 3)},json_object('createdBy',${createdBy},'projectTaskThreadId','project-task:v2:resume','result',${outcome}))`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
          VALUES(${id},'worker',${index + 1},'codex',${outcome},'2',json_object('delegatedTaskId',${id}))`;
      }
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
        VALUES('resume',${threadId},'root',2,'subagent','completed','5','{"subagentId":"retry"}'),
          ('final',${threadId},'root',3,'assistant_message','completed','6','{"text":"delivered","phase":"final_answer"}')`;
      assert.equal((yield* board()).selectedCard?.status, "open");
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET payload_json=json_set(payload_json,'$.continuationOfSubagentId','first') WHERE turn_item_id='resume'`;
      const settled = yield* board();
      assert.equal(settled.selectedCard?.status, "completed");
      assert.lengthOf(settled.revisions!, 1);
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='rolled_back' WHERE run_id='root'`;
      const after = yield* board();
      assert.isUndefined(after.selectedCard);
      assert.deepEqual(after.nodes, []);
      assert.deepEqual(after.revisions, []);
      assert.deepEqual(
        yield* core.projectTask(scope, { action: "lookup_archive" }, "next", "m"),
        [],
      );
      assert.deepEqual(yield* sql`PRAGMA foreign_key_check`, []);
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect("restores the previous delivered revision when a later dispatch is rolled back", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const core = yield* CoreProjects;
    const scope = { projectId, rootThreadId: threadId };
    const cardId = "task:project-task:v2:report";
    const board = () =>
      core.taskBoard({ ...scope, closedOffset: 0, timeline: true, activityTaskId: cardId });
    for (const [ordinal, id] of ["first", "second"].entries()) {
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES(${id},${threadId},${ordinal + 1},'codex','completed','1',json_object('userMessageId',${id}))`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES(${id},${threadId},${id},'user',0,'1','1',json_object('text',${id}))`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,run_id,parent_node_id,provider,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES(${id},${threadId},${id},'parent','codex','worker','app_owned','completed','2','3','3',json_object('projectTaskThreadId','project-task:v2:report','result',${id}))`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
        VALUES(${id},${threadId},${id},1,'assistant_message','completed','4',json_object('text',${id}))`;
      assert.equal((yield* board()).selectedCard?.revisionNum, ordinal + 1);
    }
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='rolled_back' WHERE run_id='second'`;
    const restored = yield* board();
    assert.deepInclude(restored.selectedCard!, {
      status: "completed",
      revisionNum: 1,
      summary: "first",
    });
    assert.deepEqual(
      restored.revisions?.map((r) => r.summary),
      ["first"],
    );
    assert.isTrue(restored.nodes!.every((n) => n.revisionNum === 1));
    assert.equal((yield* board()).selectedCard?.dispositionKey, "first");
    assert.deepEqual(yield* sql`PRAGMA foreign_key_check`, []);
  }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "keeps interrupted work open but permits explicit completion and reopening with unclaimed messages",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const core = yield* CoreProjects;
      const scope = { projectId, rootThreadId: threadId };
      const cardId = "task:project-task:v2:backup";
      const board = () =>
        core.taskBoard({ ...scope, timeline: true, closedOffset: 0, activityTaskId: cardId });
      yield* sql`INSERT INTO orchestration_v2_projection_subagents(subagent_id,thread_id,parent_node_id,provider,child_thread_id,origin,status,started_at,updated_at,payload_json)
      VALUES('backup',${threadId},'parent','codex','shared','app_owned','interrupted','1','2','{"projectTaskThreadId":"project-task:v2:backup","result":"partial"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES('summary',${threadId},1,'codex','completed','3','{}')`;
      yield* board();
      yield* sql`INSERT INTO core_task_timeline_nodes(node_id,root_thread_id,card_id,seq,kind,thread_id,run_id,title,preview_text,sync_state,status,created_at,updated_at)
      VALUES('summary',${threadId},${cardId},3,'boss_delivery',${threadId},'summary','summary','partial','synced','completed','4','4'),
        ('unclaimed',${threadId},NULL,1,'child_followup_comment','shared',NULL,'note','note','pending_claim',NULL,'5','5')`;
      assert.equal((yield* board()).selectedCard?.status, "open");
      for (const status of ["failed", "cancelled", "interrupted"]) {
        yield* sql`UPDATE orchestration_v2_projection_subagents SET status=${status} WHERE subagent_id='backup'`;
        assert.equal((yield* board()).selectedCard?.status, "open");
      }
      const changes = yield* Stream.toPull(core.taskBoardChanges(scope));
      assert.deepEqual(yield* changes, [0]);
      yield* core.taskManage({ ...scope, action: "complete_task", cardId });
      assert.deepEqual(yield* changes, [1]);
      const completed = yield* board();
      assert.equal(completed.selectedCard?.status, "completed");
      assert.equal(completed.pendingClaimCount, 1);
      assert.equal(completed.selectedCard?.members?.[0]?.status, "interrupted");
      yield* core.taskManage({ ...scope, action: "reopen_task", cardId });
      assert.equal((yield* board()).selectedCard?.revisionNum, 2);
      yield* sql`INSERT INTO core_project_tasks(card_id,project_id,root_thread_id,seq_num,title,created_at,updated_at) VALUES('brief',${projectId},${threadId},2,'summary','1','1')`;
      yield* core.taskManage({ ...scope, action: "complete_task", cardId: "brief" });
      yield* core.taskManage({ ...scope, action: "reopen_task", cardId: "brief" });
      assert.equal((yield* board()).tasks?.find((c) => c.cardId === "brief")?.revisionNum, 2);
    }).pipe(Effect.provide(testLayer([]))),
);

it.effect(
  "keeps an unassigned todo pending even when the board is open during acknowledgement",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const core = yield* CoreProjects;
      const scope = { projectId, rootThreadId: threadId };
      const board = () => core.taskBoard({ ...scope, timeline: true, closedOffset: 0 });
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES('todo',${threadId},1,'codex','running','1','{"userMessageId":"request"}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES('request',${threadId},'todo','user',0,'1','1','{"text":"待办：写报告"}')`;
      yield* core.projectTask(
        scope,
        { action: "create", registerTodo: true, title: "写报告", excerpt: "写报告" },
        "todo",
        "request",
      );
      yield* board();
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
      VALUES('answer',${threadId},'todo',1,'assistant_message','completed','2','{"text":"已记下，稍后再做。","phase":"final_answer"}')`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id='todo'`;
      assert.equal((yield* board()).tasks?.[0]?.status, "open");
    }).pipe(Effect.provide(testLayer([]))),
);
