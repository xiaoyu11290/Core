import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  ProviderDriverKind,
  ProviderInstanceId,
  CoreCoordinationAction,
  CoreCoordinationView,
  ProjectId,
  RunId,
  ThreadId,
  coreExchangeMessage,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Clock from "effect/Clock";
import * as TestClock from "effect/testing/TestClock";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { layerMemory } from "../persistence/Sqlite.ts";
import { ServerSettingsService, layerTest } from "../serverSettings.ts";
import { makeCoreCoordination } from "./CoreCoordination.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as Threads from "./ThreadManagementService.ts";
import * as CoreReviewFiles from "./CoreReviewFiles.ts";
import {
  ThreadManagementService,
  ThreadManagementThreadArchivedError,
  type ThreadManagementSendInput,
  type ThreadManagementSendResult,
} from "./ThreadManagementService.ts";

const validView = Schema.is(CoreCoordinationView);
const validAction = Schema.is(CoreCoordinationAction);
const from = { projectId: ProjectId.make("paper"), threadId: ThreadId.make("paper-root") };
const to = { projectId: ProjectId.make("metrics"), threadId: ThreadId.make("metrics-root") };
const date = "2026-12-12T00:00:00.000Z";
const init = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const root of [from, to]) {
    yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES(${root.projectId},${root.projectId},${"/workspace/" + root.projectId},'[]',${date},${date})`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES(${root.threadId},${root.projectId},'main','codex','approval-required','default',${date},${date},'{}')`;
  }
  return { sql, ...(yield* makeCoreCoordination) };
});
function environment(sent: ThreadManagementSendInput[] = [], failFirst = false) {
  return Layer.mergeAll(
    CoreReviewFiles.layer.pipe(Layer.provideMerge(layerMemory)),
    layerTest({
      projectCoordinators: {
        [from.projectId]: {
          enabled: true,
          rootThreadId: from.threadId,
          decisions: {
            source: { text: "Public schema", sourceThreadId: from.threadId },
            private: { text: "Unshared notes", sourceThreadId: from.threadId },
          },
        },
        [to.projectId]: {
          enabled: true,
          rootThreadId: to.threadId,
          decisions: { target: { text: "Calibration set", sourceThreadId: to.threadId } },
        },
      },
    }),
    Layer.mock(ThreadManagementService)({
      hasReceipt: () => Effect.succeed(false),
      sendToThread: (input) =>
        Effect.gen(function* () {
          sent.push(input);
          if (failFirst && sent.length === 1)
            return yield* new ThreadManagementThreadArchivedError({ threadId: input.threadId });
          return { run: { id: RunId.make("sent-" + sent.length) } } as ThreadManagementSendResult;
        }),
    }),
  ).pipe(Layer.provideMerge(NodeServices.layer));
}

it.effect(
  "orders live actions across projects, wakes snoozes and guards manual changes against stale writes",
  () =>
    Effect.gen(function* () {
      const { sql, coordinationQuery: query, coordinationAction: apply } = yield* init;
      const settings = yield* ServerSettingsService;
      yield* settings.updateSettings({
        projectCoordinators: {
          [to.projectId]: {
            decisions: {
              a: { text: "格式：PDF", sourceThreadId: to.threadId },
              b: { text: "格式：DOCX", sourceThreadId: to.threadId },
            },
          },
        },
      });
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests(runtime_request_id,thread_id,node_id,kind,status,created_at,payload_json)
    VALUES('one',${from.threadId},'n','user_input','pending',${date},'{}'),
      ('two',${to.threadId},'n','permission','pending',${date},'{}'),
      ('done',${to.threadId},'n','permission','resolved',${date},'{}'),
      ('internal',${to.threadId},'n','dynamic_tool_call','pending',${date},'{}')`;
      yield* sql`INSERT INTO core_workflow_runs(id,project_id,root_thread_id,state,revision,updated_at,in_flight,summary_json,run_json) VALUES('flow',${to.projectId},${to.threadId},'review',1,10,0,'{"title":"Review the paper"}','{}')`;
      const now = yield* Clock.currentTimeMillis;
      const op = {
        id: "manual-todo",
        kind: "create" as const,
        projectId: from.projectId,
        title: "Inspect outcomes",
        note: "Read conclusions",
        dueAt: now + 1000,
      };
      const saved = yield* apply({ operation: op });
      assert.deepEqual(yield* apply({ operation: op }), saved);
      const home = yield* query({ view: "inbox" });
      assert.isTrue(validView(home));
      assert.sameMembers(
        home.items.map((item) => item.kind),
        ["approval", "question", "memory", "todo", "workflow"],
      );
      const main = { view: "inbox" as const, projectId: from.projectId };
      assert.equal((yield* query({ ...main, query: "read" })).total, 1);
      const manual = { id: saved.id, projectId: from.projectId, version: saved.version };
      const pause = {
        kind: "remind" as const,
        ...manual,
        dueAt: op.dueAt,
        snoozedUntil: now + 2000,
      };
      const deferred = yield* apply({ operation: pause });
      assert.isTrue(yield* Effect.isFailure(apply({ operation: pause })));
      assert.equal((yield* query(main)).total, 1);
      assert.equal((yield* query({ ...main, tab: "later" })).items[0]?.id, saved.id);
      yield* TestClock.adjust(2000);
      assert.equal((yield* query({ ...main, tab: "overdue" })).items[0]?.id, saved.id);
      const done = yield* apply({
        operation: { kind: "complete", ...manual, version: deferred.version, completed: true },
      });
      assert.equal((yield* query({ ...main, tab: "completed" })).total, 1);
      yield* apply({
        operation: { kind: "complete", ...manual, version: done.version, completed: false },
      });
      assert.equal((yield* query(main)).counts.overdue, 1);
      const question = home.items.find((item) => item.kind === "question")!;
      assert.isTrue(
        yield* Effect.isFailure(
          apply({
            operation: {
              ...manual,
              kind: "complete",
              id: question.id,
              version: 0,
              completed: true,
            },
          }),
        ),
      );
      yield* apply({
        operation: { ...pause, id: question.id, version: 0, snoozedUntil: now + 10000 },
      });
      yield* sql`UPDATE orchestration_v2_projection_runtime_requests SET status='resolved' WHERE runtime_request_id='one'`;
      assert.equal((yield* query({ ...main, tab: "later" })).total, 0);
      yield* sql`UPDATE projection_projects SET archived_at=${date} WHERE project_id=${from.projectId}`;
      assert.isTrue(yield* Effect.isFailure(query(main)));
      assert.isTrue(
        (yield* query({ view: "inbox" })).items.every((row) => row.projectId === to.projectId),
      );
    }).pipe(Effect.provide(environment())),
);

it.effect(
  "shares only selected text with each main chat, requires separate return consent and rejects stale or unrelated evidence",
  () => {
    const sent: ThreadManagementSendInput[] = [];
    return Effect.gen(function* () {
      const { sql, coordinationQuery: query, coordinationAction: apply } = yield* init;
      const source = yield* query({ view: "exchange", evidenceProjectId: from.projectId });
      const pick = source.evidence.find((item) => item.excerpt === "Public schema")!;
      const packet = { text: "Check metrics", evidence: [pick] };
      const op = {
        kind: "request" as const,
        id: "exchange-unit",
        from,
        to,
        packet,
        approvedText: coreExchangeMessage("request", packet),
        confirmed: true as const,
      };
      assert.isFalse(validAction({ operation: { ...op, confirmed: false } }));
      for (const invalid of [
        { ...op, approvedText: "Only the text I approved" },
        { ...op, to: from },
        { ...op, to: { ...to, threadId: from.threadId } },
        { ...op, packet: { ...packet, evidence: [{ ...pick, excerpt: "modified" }] } },
      ]) {
        assert.isTrue(yield* Effect.isFailure(apply({ operation: invalid })));
      }
      assert.isEmpty(sent);
      const [started, replay] = yield* Effect.all(
        [apply({ operation: op }), apply({ operation: op })],
        { concurrency: 2 },
      );
      assert.deepEqual(replay, started);
      assert.equal(started.status, "waiting");
      assert.lengthOf(sent, 1);
      assert.equal(sent[0]?.threadId, to.threadId);
      assert.equal(sent[0]?.mode, "queue");
      assert.equal(sent[0]?.text, coreExchangeMessage("request", packet));
      assert.isUndefined(sent[0]?.senderThreadId);
      assert.notInclude(sent[0]!.text, "Unshared notes");
      assert.deepEqual(sent[0]?.attachments, []);
      const inbox = { view: "inbox" as const, projectId: from.projectId };
      const row = (yield* query(inbox)).items[0]!;
      yield* apply({
        operation: {
          kind: "remind",
          id: row.id,
          projectId: row.projectId,
          version: row.version,
          dueAt: null,
          snoozedUntil: 50000,
        },
      });
      assert.equal((yield* query({ view: "inbox", tab: "later" })).items[0]?.id, row.id);
      assert.equal(
        (yield* query({ ...inbox, projectId: to.projectId, tab: "later" })).items[0]?.id,
        row.id,
      );

      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES('sent-1',${to.threadId},1,'codex','completed',${date},'{}'),('another',${to.threadId},2,'codex','completed',${date},'{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
      VALUES('answer',${to.threadId},'sent-1',1,'assistant_message','completed',${date},'{"text":"Metric = 15"}'),
        ('other',${to.threadId},'another',2,'assistant_message','completed',${date},'{"text":"Other conversation"}')`;
      const input = {
        view: "exchange" as const,
        exchangeId: op.id,
        evidenceProjectId: to.projectId,
      };
      const result = yield* query(input);
      assert.isTrue(validView(result));
      assert.deepEqual(
        result.evidence.map((e) => e.excerpt),
        ["Metric = 15", "Calibration set"],
      );
      assert.lengthOf(sent, 1);
      const response = { text: "Validated", evidence: [result.evidence[0]!] };
      const answer = {
        kind: "respond" as const,
        id: op.id,
        version: started.version,
        confirmed: true as const,
        packet: response,
        approvedText: coreExchangeMessage("response", response),
      };
      assert.isTrue(
        yield* Effect.isFailure(
          apply({
            operation: { ...answer, packet, approvedText: coreExchangeMessage("response", packet) },
          }),
        ),
      );
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET payload_json='{"text":"Metric = 16"}' WHERE turn_item_id='answer'`;
      assert.isTrue(yield* Effect.isFailure(apply({ operation: answer })));
      const reply = {
        ...answer,
        packet: { text: "Validated", evidence: [(yield* query(input)).evidence[0]!] },
      };
      reply.approvedText = coreExchangeMessage("response", reply.packet);
      const returned = yield* apply({ operation: reply });
      assert.equal((yield* query({ view: "inbox", tab: "later" })).total, 0);
      assert.equal(returned.status, "returned");
      assert.equal(sent[1]?.threadId, from.threadId);
      assert.equal(sent[1]?.text, coreExchangeMessage("response", reply.packet));
      assert.deepEqual(yield* apply({ operation: reply }), returned);
      assert.lengthOf(sent, 2);
      const detail = (yield* query(input)).detail;
      assert.deepEqual(
        detail?.events.map((e) => e.status),
        ["sending", "waiting", "returning", "returned"],
      );
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at=${date} WHERE thread_id=${to.threadId}`;
      assert.isTrue(yield* Effect.isFailure(query(input)));
      assert.isEmpty((yield* query({ view: "exchange", history: true })).exchanges);
    }).pipe(Effect.provide(environment(sent)));
  },
);
it.effect(
  "retries an unconfirmed delivery with its original command id and closes the reverse direction on cancellation",
  () => {
    const sent: ThreadManagementSendInput[] = [];
    return Effect.gen(function* () {
      const { coordinationAction: apply, coordinationQuery: query } = yield* init;
      const request = {
        kind: "request" as const,
        id: "exchange-retry",
        from,
        to,
        packet: { text: "Check", evidence: [] },
        approvedText: coreExchangeMessage("request", { text: "Check", evidence: [] }),
        confirmed: true as const,
      };
      const failure = yield* apply({ operation: request });
      assert.equal(failure.status, "send_failed");
      assert.equal((yield* query({ view: "inbox" })).items[0]?.kind, "exchange");
      const retried = yield* apply({
        operation: {
          kind: "retry",
          id: request.id,
          version: failure.version,
          confirmed: true,
          approvedText: request.approvedText,
        },
      });
      assert.equal(retried.status, "waiting");
      assert.equal(sent[0]?.commandId, sent[1]?.commandId);
      const another = yield* apply({ operation: { ...request, id: "race-case" } });
      const packet = { text: "Race", evidence: [] };
      const race = yield* Effect.all(
        [
          Effect.result(
            apply({ operation: { kind: "cancel", id: another.id, version: another.version } }),
          ),
          Effect.result(
            apply({
              operation: {
                kind: "respond",
                id: another.id,
                version: another.version,
                packet,
                approvedText: coreExchangeMessage("response", packet),
                confirmed: true,
              },
            }),
          ),
        ],
        { concurrency: 2 },
      );
      assert.lengthOf(
        race.filter((outcome) => outcome._tag === "Success"),
        1,
      );
      const previous = sent.length;
      const cancelled = yield* apply({
        operation: { kind: "cancel", id: request.id, version: retried.version },
      });
      assert.equal(cancelled.status, "cancelled");
      assert.isTrue(
        yield* Effect.isFailure(
          apply({
            operation: {
              kind: "respond",
              id: request.id,
              version: cancelled.version,
              packet: request.packet,
              approvedText: coreExchangeMessage("response", request.packet),
              confirmed: true,
            },
          }),
        ),
      );
      assert.lengthOf(sent, previous);
    }).pipe(Effect.provide(environment(sent, true)));
  },
);

it.effect.each(["accepted", "rejected"] as const)(
  "reconciles a persisted %s queue receipt before retrying",
  (status) => {
    const sent: ThreadManagementSendInput[] = [];
    return Effect.gen(function* () {
      const { sql, coordinationAction: apply } = yield* init;
      const packet = { text: "Review", evidence: [] };
      const approvedText = coreExchangeMessage("request", packet);
      const request = {
        kind: "request" as const,
        id: "receipt-issue",
        from,
        to,
        packet,
        confirmed: true as const,
        approvedText,
      };
      const failure = yield* apply({ operation: request });
      const original = sent[0]!;
      yield* sql`INSERT INTO orchestration_command_receipts(command_id,aggregate_kind,aggregate_id,command_type,accepted_at,result_sequence,status)
     VALUES(${original.commandId},'thread',${to.threadId},'message.dispatch',${date},1,${status})`;
      if (status === "accepted") {
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
       VALUES(${original.messageId},${to.threadId},'existing','user',0,${date},${date},${JSON.stringify({ text: approvedText })})`;
      }
      const restored = yield* apply({
        operation: {
          kind: "retry",
          id: request.id,
          version: failure.version,
          confirmed: true,
          approvedText,
        },
      });
      assert.equal(restored.status, "waiting");
      if (status === "accepted") assert.lengthOf(sent, 1);
      else assert.notEqual(sent[0]?.commandId, sent[1]?.commandId);
    }).pipe(Effect.provide(environment(sent, true)));
  },
);

it.effect("queues and cancels only the authorized exchange in a busy live projection", () => {
  const instanceId = ProviderInstanceId.make("codex");
  const settings = layerTest({
    projectCoordinators: {
      [from.projectId]: { enabled: true, rootThreadId: from.threadId },
      [to.projectId]: { enabled: true, rootThreadId: to.threadId },
    },
  });
  const adapters = ProviderAdapterRegistry.layerSingle({
    driver: ProviderDriverKind.make("codex"),
    instanceId,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: () => Effect.die("Provider must stay offline"),
  });
  const runtime = ProviderReplayHarness.layerWithRegistry({ name: "core-exchange" }, adapters, {
    databaseLayer: layerMemory,
    runEffectWorker: false,
    settingsLayer: settings.pipe(Layer.orDie),
  });
  const deps = Layer.mergeAll(
    settings,
    CoreReviewFiles.layer.pipe(Layer.provideMerge(layerMemory)),
    NodeServices.layer,
    Threads.layer.pipe(
      Layer.provideMerge(runtime),
      Layer.provide(settings),
      Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerMemory))),
    ),
  );
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threads = yield* ThreadManagementService;
    const { coordinationQuery: query, coordinationAction: apply } = yield* makeCoreCoordination;
    for (const root of [from, to]) {
      yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES(${root.projectId},${root.projectId},${"/workspace/" + root.projectId},'[]',${date},${date})`;
      yield* threads.dispatch({
        type: "thread.create",
        ...root,
        commandId: CommandId.make("create-" + root.threadId),
        title: "Main",
        modelSelection: { instanceId, model: "editor" },
        runtimeMode: "approval-required",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
    }
    const packet = { text: "Please review", evidence: [] };
    const op = {
      kind: "request" as const,
      id: "live-one",
      packet,
      from,
      to,
      approvedText: coreExchangeMessage("request", packet),
      confirmed: true as const,
    };
    const first = yield* apply({ operation: op });
    const second = yield* apply({ operation: { ...op, id: "live-two" } });
    assert.equal(first.status, "waiting");
    assert.equal(second.status, "waiting");
    const projection = () => threads.getProjectThreadRecords(to, ["messages", "runs"]);
    const current = yield* projection();
    assert.lengthOf(current.messages, 2);
    assert.equal(current.messages[0]?.text, op.approvedText);
    assert.equal(current.runs[1]?.status, "queued");
    const state = yield* query({ view: "exchange", exchangeId: second.id });
    assert.equal(state.detail?.execution, "queued");
    assert.equal(state.detail?.request.approvedText, op.approvedText);
    const responsePacket = { text: "Premature response", evidence: [] };
    assert.isTrue(
      yield* Effect.isFailure(
        apply({
          operation: {
            kind: "respond",
            id: second.id,
            version: second.version,
            confirmed: true,
            packet: responsePacket,
            approvedText: coreExchangeMessage("response", responsePacket),
          },
        }),
      ),
    );
    yield* apply({ operation: { kind: "cancel", id: second.id, version: second.version } });
    const after = yield* projection();
    assert.equal(after.runs[1]?.status, "cancelled");
    assert.equal(after.runs[0]?.status, current.runs[0]?.status);
    assert.isEmpty((yield* threads.getProjectThreadRecords(from, ["messages"])).messages);
  }).pipe(Effect.provide(deps));
});
