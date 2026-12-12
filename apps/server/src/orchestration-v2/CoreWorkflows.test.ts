import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type CoreWorkflowDefinition,
  type Project,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as EventSink from "./EventSink.ts";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { layerMemory } from "../persistence/Sqlite.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import { makeCoreWorkflows } from "./CoreWorkflows.ts";
import { readProjectTaskBoard } from "./CoreProjectTaskBoard.ts";

const projectId = ProjectId.make("project:workflow");
const rootThreadId = ThreadId.make("main");
const scope = { projectId, rootThreadId };
const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const model = { instanceId, model: "writer" };
const other = { instanceId, model: "reviewer" };
const provider: ServerProvider = {
  driver,
  instanceId,
  enabled: true,
  installed: true,
  version: "fixture",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-10-13T00:00:00.000Z",
  models: [model, other].map((m) => ({
    slug: m.model,
    name: m.model,
    isCustom: false,
    capabilities: null,
  })),
  slashCommands: [],
  skills: [],
};
const step = (id: string, dependsOn: string[] = []) => ({
  id,
  title: id,
  goal: "Read " + id,
  deliverable: id + ".md",
  acceptance: "Check the contents",
  review: false,
  dependsOn,
  model: null,
});
const definition: CoreWorkflowDefinition = {
  name: "Report",
  description: "",
  steps: [step("one"), step("two"), { ...step("three", ["one", "two"]), review: true }],
};
const settings = ServerSettings.layerTest({
  projectCoordinators: {
    [projectId]: { enabled: true, rootThreadId, workerPolicy: "mixed", dispatchDetail: "simple" },
  },
});
const adapters = ProviderAdapterRegistry.layerSingle({
  driver,
  instanceId,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("The provider must stay offline"),
});
const runtime = ProviderReplayHarness.layerWithRegistry({ name: "core-workflows" }, adapters, {
  databaseLayer: layerMemory,
  runEffectWorker: false,
  settingsLayer: settings.pipe(Layer.orDie),
});
const services = Layer.mergeAll(
  settings,
  layerMemory,
  NodeServices.layer,
  Layer.mock(ProjectService)({
    getById: () =>
      Effect.succeedSome({ id: projectId, workspaceRoot: "/work", archivedAt: null } as Project),
  }),
  Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed([provider]) }),
  ThreadManagementService.layer.pipe(
    Layer.provideMerge(runtime),
    Layer.provide(settings),
    Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerMemory))),
  ),
);
const fixture = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  yield* threads.dispatch({
    type: "thread.create",
    threadId: rootThreadId,
    projectId,
    commandId: CommandId.make("create"),
    title: "Main",
    modelSelection: model,
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  const api = yield* makeCoreWorkflows;
  const request = {
    ...scope,
    action: "save" as const,
    requestId: "save_1",
    definition,
    revision: 0,
  };
  const receipt = yield* api.workflowsAction(request);
  const templateId = receipt.templateId!;
  const start = {
    ...scope,
    requestId: "launch_1",
    templateId,
    action: "start" as const,
    revision: 1,
    title: "Review the report",
    request: "Read the specified files",
    models: [model, other, model],
    workspaceRoot: "/work",
    maxParallel: 2,
    runtimeMode: "approval-required" as const,
    confirmed: true as const,
  };
  const attemptCount = sql<{
    n: number;
  }>`SELECT COUNT(*) AS n FROM orchestration_v2_projection_threads WHERE thread_id!=${rootThreadId}`.pipe(
    Effect.map((rows) => rows[0]!.n),
  );
  const query = (runId: string) =>
    api.workflowsQuery({ ...scope, runId }).pipe(Effect.map((view) => view.run!));
  const finish = Effect.fn("fixture.finish")(function* (thread: ThreadId, report: string) {
    const rows = yield* sql<{
      run_id: string;
    }>`SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=${thread}`;
    assert.lengthOf(rows, 1);
    const run = rows[0]!.run_id;
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id=${run}`;
    yield* sql`INSERT INTO orchestration_v2_projection_turn_items
    (turn_item_id,thread_id,run_id,node_id,ordinal,type,status,updated_at,payload_json)
     VALUES (${run},${thread},${run},'node',91,'assistant_message','completed','2026-12-12T00:00:03Z',json_object('phase','final_answer','text',${report}))`;
  });
  return { ...api, request, receipt, templateId, start, threads, query, attemptCount, finish };
});
it.effect(
  "validates template edits, authorization, model choices and immutable launch receipts",
  () =>
    Effect.gen(function* () {
      const {
        workflowsAction: act,
        workflowsQuery: read,
        request,
        start,
        receipt,
        templateId,
        attemptCount,
      } = yield* fixture;
      assert.deepEqual(yield* act(request), receipt);
      assert.isTrue(
        yield* Effect.isFailure(
          act({ ...request, definition: { ...definition, name: "changed" } }),
        ),
      );
      assert.isTrue(
        yield* Effect.isFailure(
          act({
            ...request,
            requestId: "cycle",
            definition: {
              ...definition,
              name: "invalid",
              steps: [step("a", ["b"]), step("b", ["a"])],
            },
          }),
        ),
      );
      assert.isTrue(
        yield* Effect.isFailure(read({ ...scope, rootThreadId: ThreadId.make("other") })),
      );
      const view = yield* read(scope);
      assert.lengthOf(
        view.templates.filter((t) => t.builtin),
        5,
      );
      assert.lengthOf(
        view.templates.filter((t) => !t.builtin),
        1,
      );
      assert.isTrue(
        yield* Effect.isFailure(
          act({ ...start, requestId: "mismatch", runtimeMode: "full-access" }),
        ),
      );
      assert.isTrue(
        yield* Effect.isFailure(
          act({
            ...start,
            requestId: "unknown",
            models: [model, other, { ...model, model: "other" }],
          }),
        ),
      );
      assert.isTrue(yield* Effect.isFailure(act({ ...start, requestId: "limit", maxParallel: 4 })));
      assert.equal(yield* attemptCount, 0);
      yield* act({
        ...request,
        requestId: "update",
        templateId,
        revision: 1,
        definition: { ...definition, name: "Updated" },
      });
      assert.isTrue(yield* Effect.isFailure(act(start)));
      yield* act({ ...scope, action: "delete", requestId: "delete", templateId, revision: 2 });
      assert.isFalse((yield* read(scope)).templates.some((t) => t.id === templateId));
    }).pipe(Effect.provide(services)),
);

it.effect(
  "persists parallel launches, pauses successors and resumes only failed stages with bounded handoff",
  () =>
    Effect.gen(function* () {
      const {
        workflowsAction: act,
        start,
        threads,
        attemptCount,
        query,
        finish,
        restoreWorkflows: restore,
      } = yield* fixture;
      const [first, repeated] = yield* Effect.all([act(start), act(start)], { concurrency: 2 });
      assert.deepEqual(first, repeated);
      const runId = first.runId!;
      const run = yield* query(runId);
      const cards = readProjectTaskBoard(
        { ...scope, closedOffset: 0 },
        { enabled: true, rootThreadId },
        new Map(),
      );
      assert.equal((yield* cards).workflows?.[0]?.id, runId);
      assert.equal(yield* attemptCount, 2);
      assert.deepEqual(
        run.steps.map((step) => step.state),
        ["running", "running", "pending"],
      );
      const t1 = run.steps[0]!.attempts[0]!.threadId;
      const t2 = run.steps[1]!.attempts[0]!.threadId;
      assert.equal((yield* threads.getThreadShell(t1))?.runtimeMode, "approval-required");
      assert.equal((yield* threads.getThreadShell(t2))?.modelSelection.model, "reviewer");
      yield* act({ ...scope, runId, requestId: "pause", revision: run.revision, action: "pause" });
      yield* finish(t1, "Source file one.md");
      yield* finish(t2, "未完成，缺少依据");
      yield* restore;
      const paused = yield* query(runId);
      assert.equal(paused.state, "paused");
      assert.equal(paused.completed, 1);
      assert.equal(paused.steps[1]?.state, "failed");
      assert.equal(yield* attemptCount, 2);
      yield* act({
        ...scope,
        runId,
        requestId: "resume",
        action: "resume",
        revision: paused.revision,
      });
      const failed = yield* query(runId);
      assert.equal(failed.state, "failed");
      const retry = {
        ...scope,
        runId,
        requestId: "retry",
        stepId: "two",
        action: "retry" as const,
        model,
        revision: failed.revision,
        confirmed: true as const,
      };
      yield* act(retry);
      yield* act(retry);
      const restored = yield* makeCoreWorkflows;
      yield* restored.restoreWorkflows;
      assert.equal(yield* attemptCount, 3);
      const current = yield* query(runId);
      assert.equal(current.steps[1]?.attempts.length, 2);
      yield* finish(current.steps[1]!.attempts[1]!.threadId, "Source file two.md");
      yield* restore;
      const final = (yield* query(runId)).steps[2]!;
      assert.equal(final.state, "running");
      const out = yield* threads.getThreadProjection(final.attempts[0]!.threadId);
      assert.include(out.messages[0]!.text, "Source file one.md");
      assert.include(out.messages[0]!.text, "Source file two.md");
      assert.notInclude(out.messages[0]!.text, "缺少依据");
      yield* finish(out.thread.id, "report.md");
      yield* restore;
      const pending = yield* query(runId);
      assert.equal(pending.state, "review");
      yield* act({
        ...scope,
        runId,
        requestId: "accept",
        action: "approve",
        stepId: "three",
        revision: pending.revision,
        feedback: "checked",
      });
      assert.equal((yield* query(runId)).state, "completed");
      assert.isEmpty((yield* cards).workflows ?? []);
      assert.equal(yield* attemptCount, 4);
    }).pipe(Effect.provide(services)),
);

it.effect(
  "recovers a committed launch and starts its successor on the terminal event without a UI reader",
  () =>
    Effect.gen(function* () {
      const { workflowsAction: act, start, query, threads, attemptCount, finish } = yield* fixture;
      const runId = (yield* act({ ...start, maxParallel: 1 })).runId!;
      const attempt = (yield* query(runId)).steps[0]!.attempts[0]!;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE core_workflow_runs SET run_json=json_set(run_json,'$.steps[0].state','launching','$.steps[0].attempts[0].runId',NULL) WHERE id=${runId}`;
      const recovered = yield* makeCoreWorkflows;
      yield* recovered.restoreWorkflows;
      assert.equal(yield* attemptCount, 1);
      assert.equal((yield* query(runId)).steps[0]?.attempts[0]?.runId, attempt.runId);
      const sink = yield* EventSink.EventSinkV2;
      const sequence = yield* sink.latestSequence();
      const pending = yield* threads
        .streamStoredEventsFrom({ afterSequence: sequence, eventType: "thread.created" })
        .pipe(Stream.runHead, Effect.forkScoped);
      const current = (yield* threads.getThreadProjection(attempt.threadId)).runs[0]!;
      yield* finish(attempt.threadId, "Source file one.md");
      const now = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            type: "run.updated",
            threadId: attempt.threadId,
            runId: current.id,
            occurredAt: now,
            id: EventId.make("workflow:finished"),
            payload: { ...current, status: "completed", completedAt: now },
          },
        ],
      });
      const next = yield* Fiber.join(pending);
      assert.equal(next._tag, "Some");
      yield* recovered.restoreWorkflows;
      const step = (yield* query(runId)).steps[1]!;
      assert.equal(step.state, "running");
      assert.equal(step.attempts.length, 1);
      assert.equal(yield* attemptCount, 2);
    }).pipe(Effect.provide(services)),
);

it.effect(
  "does not run a cancelled successor after restart or duplicate the initial turn on replay",
  () =>
    Effect.gen(function* () {
      const {
        workflowsAction: act,
        start,
        query,
        attemptCount,
        restoreWorkflows,
        finish,
      } = yield* fixture;
      const launch = { ...start, maxParallel: 1 };
      const runId = (yield* act(launch)).runId!;
      const run = yield* query(runId);
      assert.equal(yield* attemptCount, 1);
      yield* finish(run.steps[0]!.attempts[0]!.threadId, "done");
      yield* act({
        ...scope,
        runId,
        requestId: "cancel",
        action: "cancel",
        revision: run.revision,
      });
      yield* restoreWorkflows;
      assert.equal((yield* query(runId)).state, "cancelled");
      assert.equal((yield* act(launch)).runId, runId);
      assert.equal(yield* attemptCount, 1);
    }).pipe(Effect.provide(services)),
);
