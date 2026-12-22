// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalFetch:off globalConsole:off - Offline, out-of-process developer smoke test.
// Run: node apps/server/scripts/verify-project-task-restart.ts
// Default: explicit user delegation. --interrupt: real agent-scoped tool proposal, approval,
// quoted follow-up, interruption and idempotent retry. --isolation: two same-named task cards in separate
// projects, focus switches on the same app connection and backend restart. --queued-crash-reopen:
// an unsent same-task correction stays held after abrupt loss and resumes exactly once. No live model is used.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as Effect from "effect/Effect";
import * as Console from "effect/Console";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import { Socket } from "effect/socket";
import { RpcClient, RpcSerialization } from "effect/rpc";
import {
  CommandId,
  ComposerContextId,
  EnvironmentId,
  TurnItemId,
  MessageId,
  NodeId,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  WsRpcGroup,
} from "@t3tools/contracts";
import { BUILT_IN_DRIVERS } from "../src/provider/builtInDrivers.ts";
import { makeStderrDiagnostic, type SmokePhase } from "./projectTaskRestartDiagnostic.ts";

const decodeToken = Schema.decodeUnknownSync(Schema.Struct({ access_token: Schema.String }));
const decodeTicket = Schema.decodeUnknownSync(Schema.Struct({ ticket: Schema.String }));
const decodeDescriptor = Schema.decodeUnknownSync(Schema.Struct({ environmentId: EnvironmentId }));
const args = process.argv.slice(2);
if (args.length === 1 && ["--help", "-h"].includes(args[0]!)) {
  console.log(`Offline Core backend verification (run from the repository root):
  node apps/server/scripts/verify-project-task-restart.ts              Explicit user delegation and persistence
  node apps/server/scripts/verify-project-task-restart.ts --immediate  One agent dispatch without a confirmation prompt
  node apps/server/scripts/verify-project-task-restart.ts --parallel   Two workers on one card, one manager wake across restart
  node apps/server/scripts/verify-project-task-restart.ts --interrupt  Agent tool proposal, approval, interruption and idempotent retry
  node apps/server/scripts/verify-project-task-restart.ts --isolation  Two projects with identical card and stage titles, switching before/after restart
  node apps/server/scripts/verify-project-task-restart.ts --crash-reopen  Kill only the fixture backend with an unanswered child question and check recovery
  node apps/server/scripts/verify-project-task-restart.ts --queued-crash-reopen  Recover an unsent same-task correction, then explicitly resume it once

Uses the real loopback HTTP/WS backend, local replay providers, a new temporary profile and SQLite.
It does not launch Electron, drive browser controls, or test a paid provider. The two crash modes simulate an unexpected process exit.
The script terminates only its own fixture backend and removes its temporary profile.`);
  process.exit(0);
}
const queuedCrashScenario = args.includes("--queued-crash-reopen");
const crashScenario = queuedCrashScenario || args.includes("--crash-reopen");
const interruptionScenario = args.includes("--interrupt");
const parallelScenario = args.includes("--parallel");
const immediateScenario = parallelScenario || args.includes("--immediate");
const agentScenario = immediateScenario || interruptionScenario || crashScenario;
const isolationScenario = args.includes("--isolation");
NodeAssert.ok(
  args.length <= 1 &&
    args.every((arg) =>
      [
        "--immediate",
        "--parallel",
        "--interrupt",
        "--isolation",
        "--crash-reopen",
        "--queued-crash-reopen",
      ].includes(arg),
    ),
  "Unknown argument",
);
const repo = NodePath.resolve(import.meta.dirname, "../../..");
const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "core-task-restart-"));
const data = NodePath.join(temp, "core");
const workspace = NodePath.join(temp, "project");
const home = NodePath.join(temp, "home");
const bootstrap = NodeCrypto.randomUUID();
const instanceId = ProviderInstanceId.make("devReplay");
const parentInstance = agentScenario ? ProviderInstanceId.make("smokeParent") : instanceId;
const marker = "offline-first-use-" + NodeCrypto.randomUUID();
const question = { instanceId, model: "question" };
const parent = { instanceId: parentInstance, model: "question" };
const cmd = () => CommandId.make(NodeCrypto.randomUUID());
const reservation = NodeNet.createServer();
await new Promise<void>((done, fail) =>
  reservation.once("error", fail).listen(0, "127.0.0.1", done),
);
const address = reservation.address();
NodeAssert.ok(address && typeof address !== "string");
const port = address.port;
await new Promise<void>((done, fail) => reservation.close((e) => (e ? fail(e) : done())));
const origin = "http://127.0.0.1:" + port;
let processUnderTest: NodeChildProcess.ChildProcess | undefined;
let phase: SmokePhase = "fixture";
let diagnostic = makeStderrDiagnostic("");
let diagnosticChild: NodeChildProcess.ChildProcess | undefined;
async function stop(forceCrash = false) {
  const child = processUnderTest;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exit = new Promise((done) => child.once("exit", done));
  child.kill(forceCrash ? "SIGKILL" : "SIGTERM");
  const deadline = setTimeout(() => child.kill("SIGKILL"), 8000);
  try {
    await exit;
  } finally {
    clearTimeout(deadline);
  }
}
async function start() {
  phase = "launch";
  diagnostic = makeStderrDiagnostic("");
  diagnosticChild = undefined;
  const server = NodeChildProcess.spawn(
    process.execPath,
    [
      NodePath.join(repo, "apps/server/src/bin.ts"),
      "start",
      "--base-dir",
      data,
      "--bootstrap-fd",
      "3",
    ],
    {
      cwd: workspace,
      env: {
        HOME: home,
        USERPROFILE: home,
        TMPDIR: temp,
        NODE_COMPILE_CACHE: NodePath.join(temp, "node-cache"),
        PATH: "/usr/bin:/bin",
        CORE_HOME: data,
        T3CODE_TELEMETRY_ENABLED: "false",
        T3CODE_DISABLE_AUTO_UPDATE: "1",
        XDG_CONFIG_HOME: NodePath.join(home, "config"),
        XDG_DATA_HOME: NodePath.join(home, "data"),
      },
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    },
  );
  processUnderTest = server;
  diagnosticChild = server;
  const pipe = server.stdio[3];
  NodeAssert.ok(pipe && "write" in pipe);
  pipe.end(
    JSON.stringify({
      mode: "desktop",
      t3Home: data,
      noBrowser: true,
      port,
      host: "127.0.0.1",
      desktopBootstrapToken: bootstrap,
      shellEnvironmentPrepared: true,
      tailscaleServeEnabled: false,
      tailscaleServePort: 443,
    }),
  );
  // Only file names in the launched bundle can label a frame. A failed lookup is not a test failure.
  const entry = server.spawnargs[1] ?? "";
  let siblings: string[] = [];
  if (NodePath.basename(entry) === "bin.mjs") {
    try {
      siblings = NodeFS.readdirSync(NodePath.dirname(entry), { withFileTypes: true })
        .filter((item) => item.isFile())
        .map((item) => item.name);
    } catch {
      /* no chunk labels */
    }
  }
  const childDiagnostic = makeStderrDiagnostic(entry, siblings);
  diagnostic = childDiagnostic;
  server.stdout?.resume(); // Drain, but never collect stdout (pairing URLs and other user data).
  server.stderr?.setEncoding("utf8").on("data", (chunk: string) => childDiagnostic.push(chunk));
  phase = "http-readiness";
  await until(async () => {
    NodeAssert.ok(
      server.exitCode === null && server.signalCode === null,
      "Backend exited before startup",
    );
    return (
      await fetch(origin + "/.well-known/t3/environment", {
        signal: AbortSignal.timeout(1000),
      }).catch(() => undefined)
    )?.ok;
  }, "backend readiness");
  phase = "bootstrap-token";
  const token = await fetch(origin + "/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: bootstrap,
      subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap",
      requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
    }),
  });
  NodeAssert.ok(token.ok, "fixture bootstrap: " + token.status);
  const auth = decodeToken(await token.json());
  const headers = {
    Authorization: "Bearer " + auth.access_token,
    "Content-Type": "application/json",
    [ORCHESTRATION_PROTOCOL_HEADER]: String(ORCHESTRATION_PROTOCOL_VERSION),
  };
  phase = "websocket-ticket";
  const socketTicket = await fetch(origin + "/api/auth/websocket-ticket", {
    method: "POST",
    headers,
  });
  NodeAssert.ok(socketTicket.ok, "socket ticket: " + socketTicket.status);
  const { ticket } = decodeTicket(await socketTicket.json());
  const socket = Socket.layerWebSocket(
    "ws://127.0.0.1:" +
      port +
      "/ws?orchestrationProtocol=" +
      ORCHESTRATION_PROTOCOL_VERSION +
      "&wsTicket=" +
      encodeURIComponent(ticket),
  ).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));
  const protocol = RpcClient.layerProtocolSocket().pipe(
    Layer.provide(socket),
    Layer.provide(RpcSerialization.layerJson),
  );
  phase = "descriptor";
  const descriptor = await fetch(origin + "/.well-known/t3/environment");
  NodeAssert.ok(descriptor.ok);
  return {
    headers,
    protocol,
    environmentId: decodeDescriptor(await descriptor.json()).environmentId,
  };
}
async function until<T>(
  read: () => Promise<T | null | undefined | false>,
  label: string,
): Promise<T> {
  const end = performance.now() + 60000;
  do {
    const value = await read();
    if (value) return value;
    await NodeTimersPromises.setTimeout(150);
  } while (performance.now() < end);
  throw Error("Timed out: " + label);
}
const snapshotSchema = Schema.Struct({
  projection: Schema.Struct({
    thread: Schema.Struct({
      id: ThreadId,
      projectId: ProjectId,
      lineage: Schema.Struct({ parentThreadId: Schema.NullOr(ThreadId) }),
    }),
    runs: Schema.Array(
      Schema.Struct({
        id: RunId,
        status: Schema.String,
        rootNodeId: Schema.NullOr(NodeId),
        userMessageId: MessageId,
        queueHeld: Schema.optional(Schema.Boolean),
        projectTaskThreadId: Schema.optional(ThreadId),
      }),
    ),
    messages: Schema.Array(
      Schema.Struct({
        id: MessageId,
        runId: Schema.NullOr(RunId),
        role: Schema.String,
        text: Schema.String,
        delegatedCompletion: Schema.optional(Schema.Struct({ taskIds: Schema.Array(NodeId) })),
      }),
    ),
    turnItems: Schema.Array(
      Schema.Struct({
        id: TurnItemId,
        type: Schema.String,
        title: Schema.optional(Schema.NullOr(Schema.String)),
        message: Schema.optional(Schema.String),
        runId: Schema.NullOr(RunId),
        messageId: Schema.optional(Schema.NullOr(MessageId)),
      }),
    ),
    subagents: Schema.Array(
      Schema.Struct({
        id: NodeId,
        createdBy: Schema.String,
        origin: Schema.String,
        childThreadId: Schema.NullOr(ThreadId),
      }),
    ),
    nodes: Schema.Array(Schema.Struct({ id: NodeId, runId: Schema.NullOr(RunId) })),
    runtimeRequests: Schema.Array(
      Schema.Struct({
        id: RuntimeRequestId,
        nodeId: NodeId,
        decision: Schema.optional(Schema.String),
        status: Schema.String,
        kind: Schema.String,
        responseCapability: Schema.Struct({ type: Schema.String }),
      }),
    ),
  }),
});
const decodeSnapshot = Schema.decodeUnknownSync(snapshotSchema);
async function snapshot(id: ThreadId, headers: Record<string, string>) {
  const response = await fetch(origin + "/api/orchestration/threads/" + encodeURIComponent(id), {
    headers,
  });
  NodeAssert.ok(response.ok, "snapshot: " + response.status);
  return decodeSnapshot(await response.json()).projection;
}

type Backend = Awaited<ReturnType<typeof start>>;
const queuedCorrection = (threadId: ThreadId, projectTaskThreadId: ThreadId) =>
  ({
    type: "message.dispatch",
    commandId: cmd(),
    threadId,
    projectTaskThreadId,
    messageId: MessageId.make(NodeCrypto.randomUUID()),
    createdBy: "user",
    creationSource: "web",
    text: "Apply the queued revision to this same offline task.",
    attachments: [],
    modelSelection: { instanceId, model: "command-output" },
    dispatchMode: { type: "queue_after_active" },
  }) as const;

async function createJourney(
  first: Backend,
  projectWorkspace: string,
  tag: string,
  childModel: string,
) {
  const projectId = ProjectId.make(NodeCrypto.randomUUID());
  const child = { instanceId, model: childModel };
  const parentText = "Check the fixture: " + (agentScenario ? marker : tag);
  const created = await fetch(origin + "/api/projects/mutate", {
    method: "POST",
    headers: first.headers,
    body: JSON.stringify({
      type: "project.create",
      commandId: cmd(),
      projectId,
      title: "Offline QA " + tag,
      workspaceRoot: projectWorkspace,
    }),
  });
  NodeAssert.ok(created.ok, "project creation: " + created.status);
  return Effect.runPromise(
    Effect.gen(function* () {
      const api = yield* RpcClient.make(WsRpcGroup);
      const root = yield* api["core.openProject"]({ projectId, fallback: parent });
      yield* api["orchestration.dispatchCommand"]({
        type: "message.dispatch",
        commandId: cmd(),
        threadId: root,
        messageId: MessageId.make(NodeCrypto.randomUUID()),
        createdBy: "user",
        creationSource: "web",
        modelSelection: parent,
        text: parentText,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      const run = yield* Effect.promise(() =>
        until(async () => {
          const p = await snapshot(root, first.headers);
          NodeAssert.ok(!p.runs.some((r) => r.status === "failed"), "Replay parent failed");
          return (
            p.runtimeRequests.some((r) => r.status === "pending") &&
            p.runs.find((r) => r.rootNodeId)
          );
        }, "replay parent awaiting input"),
      );
      NodeAssert.ok(run.rootNodeId);
      if (agentScenario && !immediateScenario) {
        const proposal = yield* api["core.proposals"]({ threadId: root }).pipe(
          Stream.filter((xs) => xs.length > 0),
          Stream.runHead,
          Effect.timeoutOption("20 seconds"),
          Effect.map(Option.flatten),
        );
        if (Option.isNone(proposal)) {
          const state = yield* Effect.promise(() =>
            NodeFSP.readFile(NodePath.join(workspace, ".fixture-dispatch"), "utf8").catch(
              () => "marker not received",
            ),
          );
          throw Error("No formal agent proposal: " + state);
        }
        const firstProposal = proposal.value[0]!;
        NodeAssert.equal(firstProposal.recommendation.instanceId, instanceId);
        yield* api["core.decision"]({ id: firstProposal.id, threadId: root, action: "accept" });
      } else if (!agentScenario)
        yield* api["orchestration.dispatchCommand"]({
          type: "delegated_task.request",
          commandId: cmd(),
          parentThreadId: root,
          parentRunId: run.id,
          parentNodeId: run.rootNodeId,
          task: "Review local fixture",
          title: "Offline reviewer",
          projectTaskTitle: "Offline QA task",
          stageTitle: "Verification",
          createdBy: "user",
          creationSource: "web",
          modelSelection: child,
          runtimeMode: "approval-required",
          interactionMode: "default",
          completionWake: "settled_only",
        });
      const input = { projectId, rootThreadId: root, closedOffset: 0 };
      const deliveryOnBoard = Effect.gen(function* () {
        for (let n = 0; n < 180; n++) {
          const board = yield* api["core.taskBoard"](input);
          const row = [...board.open, ...board.closed].find((t) => t.title === "Offline QA task");
          if (row) {
            const detailed = yield* api["core.taskBoard"]({ ...input, activityTaskId: row.id });
            const worker = detailed.activity?.members.find(
              (m) => m.threadId !== null && m.stageTitle === "Verification",
            );
            const deliveries =
              detailed.activity?.entries.filter((e) => e.kind === "delivery" && e.text.trim()) ??
              [];
            const delivery = parallelScenario
              ? deliveries.find((e) => e.memberId === worker?.id)
              : deliveries[0];
            if (delivery && worker?.threadId && (!parallelScenario || deliveries.length >= 2))
              return {
                root,
                taskId: row.id,
                childId: worker.threadId,
                delivery: delivery.text,
                deliveryId: delivery.id,
              };
          }
          yield* Effect.sleep("250 millis");
        }
        throw Error("No completed worker delivery on task board");
      });
      const ready = yield* immediateScenario
        ? Effect.raceFirst(
            deliveryOnBoard,
            api["core.proposals"]({ threadId: root }).pipe(
              Stream.filter((xs) => xs.length > 0),
              Stream.runHead,
              Effect.andThen(Effect.die("Unexpected confirmation for immediate dispatch")),
            ),
          )
        : deliveryOnBoard;
      const before = yield* Effect.promise(() => snapshot(ready.childId, first.headers));
      NodeAssert.equal(before.thread.lineage.parentThreadId, root);
      const result = before.messages.find(
        (m) => m.role === "assistant" && m.text.trim() === ready.delivery.trim(),
      );
      NodeAssert.ok(result, "Task board does not match the child's reply");
      if (parallelScenario) {
        const review = yield* Effect.promise(() =>
          until(async () => {
            const p = await snapshot(root, first.headers);
            const wake = p.messages.find((m) => m.delegatedCompletion);
            if (!wake?.runId) return;
            verifyParallelDelivery(p);
            const pending = p.runtimeRequests.find(
              (r) =>
                r.status === "pending" &&
                r.responseCapability.type === "live" &&
                p.nodes.some((node) => node.id === r.nodeId && node.runId === wake.runId),
            );
            return pending && { id: pending.id, runId: wake.runId };
          }, "combined manager delivery"),
        );
        yield* api["orchestration.dispatchCommand"]({
          type: "runtime-request.respond",
          commandId: cmd(),
          threadId: root,
          requestId: review.id,
          answers: { schema_vs_ui_flexibility: "Strict schemas (Recommended)" },
        });
        yield* Effect.promise(() =>
          until(async () => {
            const p = await snapshot(root, first.headers);
            return p.runs.some((r) => r.id === review.runId && r.status === "completed");
          }, "completed manager review"),
        );
      }
      const parentProjection = yield* Effect.promise(() => snapshot(root, first.headers));
      if (parallelScenario) verifyParallelDelivery(parentProjection);
      const initialAssignments = parentProjection.subagents.filter(
        (a) => a.childThreadId === ready.childId,
      );
      NodeAssert.equal(initialAssignments.length, 1);
      if (immediateScenario && !parallelScenario)
        NodeAssert.equal(parentProjection.subagents.length, 1);
      NodeAssert.equal(initialAssignments[0]?.createdBy, agentScenario ? "agent" : "user");
      NodeAssert.equal(initialAssignments[0]?.origin, "app_owned");
      let pendingAtCrash: { id: RuntimeRequestId; runId: RunId } | null = null;
      let queuedAtCrash: { command: ReturnType<typeof queuedCorrection>; runId: RunId } | null =
        null;
      let interrupted: RunId | null = null;
      let retry: RunId | null = null;
      if (agentScenario && !immediateScenario) {
        const progressQuery = {
          ...input,
          activityTaskId: ready.taskId,
          activityProgressOnly: true,
        };
        const prior = yield* api["core.taskBoard"](progressQuery);
        const priorDelivery = prior.activity?.entries.find(
          (e) => e.kind === "delivery" && e.text === ready.delivery,
        );
        NodeAssert.ok(
          priorDelivery,
          "Canonical stage did not have its original delivery before interruption",
        );
        const item = before.turnItems.find(
          (i) => i.type === "assistant_message" && i.messageId === result.id,
        );
        NodeAssert.ok(item, "Missing original response item");
        const text = result.text.trim();
        const command = {
          type: "message.dispatch" as const,
          commandId: cmd(),
          threadId: ready.childId,
          messageId: MessageId.make(NodeCrypto.randomUUID()),
          createdBy: "user" as const,
          creationSource: "web" as const,
          text: "Please review the quoted result",
          attachments: [],
          modelSelection: question,
          dispatchMode: { type: "start_immediately" as const },
          context: {
            version: 1 as const,
            records: [
              {
                version: 1 as const,
                kind: "response" as const,
                contextId: ComposerContextId.make("response-fixture"),
                label: "Prior delivery",
                itemId: item.id,
                citation: {
                  version: 1 as const,
                  environmentId: first.environmentId,
                  threadId: ready.childId,
                  messageId: result.id,
                  text,
                  start: 0,
                  end: text.length,
                  prefix: "",
                  suffix: "",
                },
              },
            ],
          },
        };
        yield* api["orchestration.dispatchCommand"](command);
        const follow = yield* Effect.promise(() =>
          until(async () => {
            const p = await snapshot(ready.childId, first.headers);
            return (
              p.runtimeRequests.some((q) => q.status === "pending") &&
              p.runs.find((r) => !before.runs.some((b) => b.id === r.id))
            );
          }, "quoted child follow-up requesting input"),
        );
        if (crashScenario) {
          const live = yield* Effect.promise(() => snapshot(ready.childId, first.headers));
          const q = live.runtimeRequests.find(
            (r) =>
              r.status === "pending" &&
              r.kind === "user_input" &&
              live.nodes.some((n) => n.id === r.nodeId && n.runId === follow.id),
          );
          NodeAssert.ok(
            q && q.responseCapability.type === "live",
            "Fixture did not reach a live child question",
          );
          pendingAtCrash = { id: q.id, runId: follow.id };
          if (queuedCrashScenario) {
            const taskKey =
              follow.projectTaskThreadId ??
              before.runs.find((r) => r.id === result.runId)?.projectTaskThreadId;
            NodeAssert.ok(taskKey, "Missing task key for queued correction");
            const send = queuedCorrection(ready.childId, taskKey);
            yield* api["orchestration.dispatchCommand"](send);
            yield* api["orchestration.dispatchCommand"](send);
            const state = yield* Effect.promise(() => snapshot(ready.childId, first.headers));
            const matches = state.runs.filter((r) => r.userMessageId === send.messageId);
            NodeAssert.equal(matches.length, 1);
            const waiting = matches[0]!;
            NodeAssert.equal(waiting.status, "queued");
            NodeAssert.notEqual(
              waiting.queueHeld,
              true,
              "Queue was already paused before the crash",
            );
            NodeAssert.equal(waiting.projectTaskThreadId, taskKey);
            NodeAssert.equal(state.messages.filter((m) => m.id === send.messageId).length, 1);
            NodeAssert.ok(
              !state.messages.some((m) => m.runId === waiting.id && m.role === "assistant"),
            );
            queuedAtCrash = { command: send, runId: waiting.id };
          }
        } else {
          interrupted = follow.id;
          const stopCommand = {
            type: "run.interrupt" as const,
            commandId: cmd(),
            threadId: ready.childId,
            runId: follow.id,
            holdQueue: true,
          };
          yield* api["orchestration.dispatchCommand"](stopCommand);
          yield* Effect.promise(() =>
            until(async () => {
              const p = await snapshot(ready.childId, first.headers);
              return p.runs.some(
                (r) => r.id === follow.id && ["cancelled", "interrupted"].includes(r.status),
              );
            }, "interrupted revision"),
          );
          const retained = yield* api["core.taskBoard"](progressQuery);
          NodeAssert.ok(
            retained.activity?.entries.some(
              (e) =>
                e.kind === "delivery" &&
                e.id === priorDelivery.id &&
                e.memberId === priorDelivery.memberId &&
                e.text === ready.delivery,
            ),
            "An interrupted revision replaced the original delivery",
          );
          const resume = {
            type: "message.dispatch" as const,
            commandId: cmd(),
            threadId: ready.childId,
            messageId: MessageId.make(NodeCrypto.randomUUID()),
            createdBy: "user" as const,
            creationSource: "web" as const,
            text: "",
            attachments: [],
            modelSelection: { instanceId, model: "command-output" },
            manualContinuationOfRunId: follow.id,
            dispatchMode: { type: "start_immediately" as const },
          };
          yield* api["orchestration.dispatchCommand"](resume);
          yield* api["orchestration.dispatchCommand"](resume);
          const done = yield* Effect.promise(() =>
            until(async () => {
              const p = await snapshot(ready.childId, first.headers);
              return p.runs.find(
                (r) =>
                  r.id !== follow.id &&
                  !before.runs.some((b) => b.id === r.id) &&
                  r.status === "completed",
              );
            }, "single completed retry"),
          );
          retry = done.id;
        }
      }
      const settledParent = yield* Effect.promise(() => snapshot(root, first.headers));
      const assignmentIds = settledParent.subagents
        .filter((a) => a.childThreadId === ready.childId)
        .map((a) => a.id)
        .sort();
      NodeAssert.equal(
        assignmentIds.length,
        queuedCrashScenario ? 3 : crashScenario ? 2 : interruptionScenario ? 3 : 1,
        "Expected one assignment per child run",
      );
      NodeAssert.equal(new Set(assignmentIds).size, assignmentIds.length);
      return {
        ...ready,
        projectId,
        parentText,
        messageId: result.id,
        interrupted,
        retry,
        assignmentIds,
        originalRunCount: before.runs.length,
        pendingAtCrash,
        queuedAtCrash,
      };
    }).pipe(Effect.scoped, Effect.provide(first.protocol), Effect.timeout("100 seconds")),
  );
}

function verifyParallelDelivery(parent: Awaited<ReturnType<typeof snapshot>>) {
  const tasks = parent.subagents;
  NodeAssert.equal(tasks.length, 2);
  NodeAssert.equal(new Set(tasks.map((t) => t.childThreadId)).size, 2);
  const wakes = parent.messages.flatMap((message) => message.delegatedCompletion ?? []);
  NodeAssert.equal(wakes.length, 1);
  NodeAssert.deepEqual(wakes[0]?.taskIds.toSorted(), tasks.map((t) => t.id).sort());
}

type Journey = Awaited<ReturnType<typeof createJourney>>;
async function verifyFocusedProjects(second: Backend, ordered: readonly Journey[]) {
  await Effect.runPromise(
    Effect.gen(function* () {
      const api = yield* RpcClient.make(WsRpcGroup);
      for (const expected of ordered) {
        const projectId = expected.projectId;
        NodeAssert.equal(yield* api["core.openProject"]({ projectId }), expected.root);
        const board = yield* api["core.taskBoard"]({
          projectId,
          rootThreadId: expected.root,
          closedOffset: 0,
          activityTaskId: expected.taskId,
        });
        NodeAssert.deepEqual(
          [...board.open, ...board.closed].map((t) => t.id),
          [expected.taskId],
          "Wrong card for focused project",
        );
        NodeAssert.ok(
          board.activity?.members.some(
            (m) => m.threadId === expected.childId && m.stageTitle === "Verification",
          ),
        );
        const deliveries = board.activity?.entries.filter(
          (e) => e.kind === "delivery" && e.id === expected.deliveryId,
        );
        NodeAssert.equal(deliveries?.length, 1);
        NodeAssert.equal(deliveries?.[0]?.text, expected.delivery);
        const parentAgain = yield* Effect.promise(() => snapshot(expected.root, second.headers));
        if (parallelScenario) {
          verifyParallelDelivery(parentAgain);
          NodeAssert.equal(
            board.activity?.entries.filter((entry) => entry.kind === "delivery").length,
            2,
          );
        }
        NodeAssert.deepEqual(
          parentAgain.subagents
            .filter((a) => a.childThreadId === expected.childId)
            .map((a) => a.id)
            .sort(),
          expected.assignmentIds,
        );
        const after = yield* Effect.promise(() => snapshot(expected.childId, second.headers));
        NodeAssert.equal(after.thread.lineage.parentThreadId, expected.root);
        NodeAssert.equal(parentAgain.thread.projectId, projectId);
        NodeAssert.equal(after.thread.projectId, projectId);
        NodeAssert.ok(
          parentAgain.messages.some((m) => m.role === "user" && m.text === expected.parentText),
        );
        for (const other of ordered.filter((t) => t.projectId !== expected.projectId)) {
          NodeAssert.ok(!board.activity?.members.some((m) => m.threadId === other.childId));
          NodeAssert.ok(
            !board.activity?.entries.some(
              (e) => e.id === other.deliveryId || e.text === other.delivery,
            ),
          );
          NodeAssert.ok(!parentAgain.messages.some((m) => m.text === other.parentText));
          NodeAssert.ok(
            !after.messages.some((m) => m.id === other.messageId || m.text === other.delivery),
          );
        }
        NodeAssert.equal(
          after.messages.filter(
            (m) => m.id === expected.messageId && m.text.trim() === expected.delivery.trim(),
          ).length,
          1,
        );
        if (expected.pendingAtCrash) {
          const original = expected.pendingAtCrash;
          const recovered = after.runtimeRequests.find((r) => r.id === original.id);
          NodeAssert.ok(recovered, "Original input request disappeared on crash");
          const run = after.runs.find((r) => r.id === original.runId);
          NodeAssert.ok(
            run && ["cancelled", "interrupted", "failed"].includes(run.status),
            "Lost provider left a running child",
          );
          const progress = yield* api["core.taskBoard"]({
            projectId,
            rootThreadId: expected.root,
            activityTaskId: expected.taskId,
            activityProgressOnly: true,
            closedOffset: 0,
          });
          NodeAssert.ok(
            progress.activity?.entries.some(
              (e) => e.kind === "delivery" && e.text === expected.delivery,
            ),
            "Crash erased prior canonical delivery",
          );
          if (expected.queuedAtCrash) {
            const { command, runId } = expected.queuedAtCrash;
            NodeAssert.equal(after.runs.length, expected.originalRunCount + 2);
            const matches = after.runs.filter((r) => r.userMessageId === command.messageId);
            NodeAssert.equal(matches.length, 1);
            const held = matches[0]!;
            NodeAssert.equal(held.id, runId);
            NodeAssert.equal(held.projectTaskThreadId, command.projectTaskThreadId);
            NodeAssert.equal(held.status, "queued");
            NodeAssert.equal(
              held.queueHeld,
              true,
              "Unsent human correction must wait for explicit resume",
            );
            NodeAssert.equal(after.messages.filter((m) => m.id === command.messageId).length, 1);
            NodeAssert.ok(!after.messages.some((m) => m.runId === runId && m.role === "assistant"));
            NodeAssert.ok(
              after.turnItems.some(
                (i) =>
                  i.type === "system_notice" &&
                  i.runId === original.runId &&
                  i.title === "Server restarted",
              ),
            );
            const resume = {
              type: "queued-run.start" as const,
              commandId: cmd(),
              threadId: expected.childId,
              runId,
            };
            yield* api["orchestration.dispatchCommand"](resume);
            yield* api["orchestration.dispatchCommand"](resume);
            yield* api["orchestration.dispatchCommand"](command);
            const output = "The command printed one JSON line.";
            const finished = yield* Effect.promise(() =>
              until(async () => {
                const state = await snapshot(expected.childId, second.headers);
                return (
                  state.runs.some((r) => r.id === runId && r.status === "completed") &&
                  state.messages.some(
                    (m) => m.runId === runId && m.role === "assistant" && m.text.trim() === output,
                  ) &&
                  state
                );
              }, "the recovered queued correction to complete"),
            );
            NodeAssert.equal(finished.runs.length, after.runs.length);
            NodeAssert.equal(finished.messages.filter((m) => m.id === command.messageId).length, 1);
            NodeAssert.equal(
              finished.messages.filter((m) => m.runId === runId && m.role === "assistant").length,
              1,
            );
            const history = yield* api["core.taskBoard"]({
              projectId,
              rootThreadId: expected.root,
              activityTaskId: expected.taskId,
              closedOffset: 0,
            });
            const deliveries = history.activity?.entries.filter((e) => e.kind === "delivery") ?? [];
            NodeAssert.equal(
              deliveries.filter((e) => e.id === expected.deliveryId && e.text === expected.delivery)
                .length,
              1,
            );
            NodeAssert.equal(deliveries.filter((e) => e.text.trim() === output).length, 1);
            const parent = yield* Effect.promise(() => snapshot(expected.root, second.headers));
            NodeAssert.deepEqual(
              parent.subagents
                .filter((a) => a.childThreadId === expected.childId)
                .map((a) => a.id)
                .sort(),
              expected.assignmentIds,
            );
            yield* Console.log(
              "PASS: same-task correction preserved on abrupt restart as queued and held, not resent. Explicit resume plus duplicate requests completed the original run once, with both old and new deliveries retained.",
            );
            continue;
          }
          NodeAssert.equal(after.runs.length, expected.originalRunCount + 1);
          if (recovered.status === "pending") {
            NodeAssert.equal(
              recovered.responseCapability.type,
              "message",
              "Unreachable provider left a dead live prompt",
            );
            const answerCommand = {
              type: "runtime-request.respond" as const,
              commandId: cmd(),
              threadId: expected.childId,
              requestId: original.id,
              answers: { schema_vs_ui_flexibility: "Strict schemas (Recommended)" },
            };
            yield* api["orchestration.dispatchCommand"](answerCommand);
            yield* api["orchestration.dispatchCommand"](answerCommand);
            const newState = yield* Effect.promise(() =>
              until(async () => {
                const p = await snapshot(expected.childId, second.headers);
                return (
                  p.runtimeRequests.find((r) => r.id === original.id)?.status === "resolved" &&
                  p.runs.length > after.runs.length &&
                  p
                );
              }, "recovered question consumed once"),
            );
            const newRuns = newState.runs.filter((r) => !after.runs.some((h) => h.id === r.id));
            NodeAssert.equal(newRuns.length, 1);
            const continuationId = newRuns[0]!.id;
            NodeAssert.ok(
              newState.messages.some(
                (m) =>
                  m.role === "user" &&
                  m.runId === continuationId &&
                  m.text.includes("Strict schemas (Recommended)"),
              ),
            );
            const next = yield* Effect.promise(() =>
              until(async () => {
                const p = await snapshot(expected.childId, second.headers);
                NodeAssert.ok(
                  !p.runs.some((r) => r.id === continuationId && r.status === "failed"),
                );
                return p.runtimeRequests.find(
                  (q) =>
                    p.nodes.some((n) => n.id === q.nodeId && n.runId === continuationId) &&
                    q.status === "pending" &&
                    q.responseCapability.type === "live",
                );
              }, "new provider receives the recovered answer"),
            );
            yield* api["orchestration.dispatchCommand"]({
              ...answerCommand,
              commandId: cmd(),
              requestId: next.id,
            });
            yield* Effect.promise(() =>
              until(async () => {
                const p = await snapshot(expected.childId, second.headers);
                return (
                  p.runs.some((r) => r.id === continuationId && r.status === "completed") &&
                  p.messages.some(
                    (m) =>
                      m.runId === continuationId &&
                      m.text.trim() === "plan questions fixture complete",
                  )
                );
              }, "completed post-crash continuation"),
            );
            yield* Console.log(
              "PASS: prior stage delivery survived abrupt backend loss; pending ACP question became a message, duplicate answers started one fresh run, and the new provider completed.",
            );
          } else {
            const closedAsCancelled =
              recovered.status === "resolved" && recovered.decision === "cancel";
            const closedAsExpired =
              ["cancelled", "expired"].includes(recovered.status) &&
              recovered.responseCapability.type === "not_resumable";
            NodeAssert.ok(
              closedAsCancelled || closedAsExpired,
              "Crash left an ambiguous request state",
            );
            NodeAssert.ok(
              after.turnItems.some(
                (i) =>
                  i.type === "system_notice" &&
                  i.runId === original.runId &&
                  i.title === "Server restarted" &&
                  i.message?.includes("server restarted before the provider work completed"),
              ),
              "No durable interruption notice on the affected turn",
            );
            const tryAgain = {
              type: "message.dispatch" as const,
              commandId: cmd(),
              threadId: expected.childId,
              messageId: MessageId.make(NodeCrypto.randomUUID()),
              createdBy: "user" as const,
              creationSource: "web" as const,
              modelSelection: { instanceId, model: "command-output" },
              text: "Continue the interrupted offline review",
              attachments: [],
              dispatchMode: { type: "start_immediately" as const },
            };
            yield* api["orchestration.dispatchCommand"](tryAgain);
            yield* api["orchestration.dispatchCommand"](tryAgain);
            const fresh = yield* Effect.promise(() =>
              until(async () => {
                const p = await snapshot(expected.childId, second.headers);
                const newRuns = p.runs.filter((r) => !after.runs.some((old) => old.id === r.id));
                NodeAssert.ok(newRuns.length <= 1, "Crash retry created duplicate runs");
                const one = newRuns[0];
                return (
                  one?.status === "completed" &&
                  p.messages.some(
                    (m) =>
                      m.runId === one.id &&
                      m.role === "assistant" &&
                      m.text.trim() === "The command printed one JSON line.",
                  ) &&
                  p
                );
              }, "new child follow-up in the original thread after crash"),
            );
            NodeAssert.equal(fresh.thread.lineage.parentThreadId, expected.root);
            yield* Console.log(
              "PASS: process killed at live child question; after restart original run is " +
                run.status +
                ", request " +
                recovered.status +
                " (" +
                (recovered.decision ?? recovered.responseCapability.type) +
                "), prior stage result and restart notice retained. A new user follow-up in the same child completed exactly once.",
            );
          }
        } else if (expected.interrupted && expected.retry) {
          const answer = after.messages.filter(
            (m) =>
              m.runId === expected.retry &&
              m.role === "assistant" &&
              m.text.trim() === "The command printed one JSON line.",
          );
          NodeAssert.equal(answer.length, 1, "Retry answer missing or duplicated");
          NodeAssert.equal(
            board.activity?.entries.filter(
              (e) => e.kind === "delivery" && e.text.trim() === answer[0]!.text.trim(),
            ).length,
            1,
            "Retry delivery missing or duplicated",
          );
          NodeAssert.equal(
            after.runs.length,
            expected.originalRunCount + 2,
            "Retry or reopen created duplicate runs",
          );
          NodeAssert.ok(
            after.runs.some(
              (r) =>
                r.id === expected.interrupted && ["cancelled", "interrupted"].includes(r.status),
            ),
          );
          NodeAssert.ok(
            after.runs.some((r) => r.id === expected.retry && r.status === "completed"),
          );
        } else {
          NodeAssert.equal(after.runs.length, expected.originalRunCount);
          NodeAssert.ok(
            after.runs.every((r) => r.status === "completed"),
            "Unexpected resumed or failed child",
          );
        }
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(second.protocol),
      Effect.timeout(crashScenario ? "90 seconds" : "30 seconds"),
    ),
  );
}

try {
  await Promise.all([
    NodeFSP.mkdir(NodePath.join(data, "userdata"), { recursive: true }),
    NodeFSP.mkdir(home),
    NodeFSP.mkdir(workspace),
  ]);
  // Only the repository's inert local agent is registered. Never inherit provider credentials.
  await NodeFSP.writeFile(
    NodePath.join(data, "userdata/settings.json"),
    JSON.stringify({
      removedDefaultProviderInstances: BUILT_IN_DRIVERS.map((d) => d.driverKind),
      coreConfirmationSeconds: 30,
      coreImmediateDispatch: immediateScenario,
      providerInstances: {
        ...(agentScenario
          ? {
              [parentInstance]: {
                driver: "acpRegistry",
                displayName: "Offline parent",
                enabled: true,
                config: {
                  source: "local",
                  commandPath: process.execPath,
                  commandArgs: [
                    "--import",
                    NodePath.join(repo, "apps/server/scripts/dev-replay/project-task-parent.ts"),
                    NodePath.join(repo, "apps/server/scripts/dev-replay-agent.ts"),
                    marker,
                    origin,
                    workspace,
                    ...(parallelScenario ? ["parallel"] : []),
                  ],
                },
              },
            }
          : {}),
        [instanceId]: {
          driver: "acpRegistry",
          displayName: "Offline fixture",
          enabled: true,
          config: {
            source: "local",
            commandPath: process.execPath,
            commandArgs: [NodePath.join(repo, "apps/server/scripts/dev-replay-agent.ts")],
          },
        },
      },
      defaultModelSelection: parent,
    }),
  );
  const first = await start();
  phase = "first-journey";
  const a = await createJourney(first, workspace, "alpha", "multi-turn");
  const order = [a];
  if (isolationScenario) {
    const otherWorkspace = NodePath.join(temp, "second-project");
    await NodeFSP.mkdir(otherWorkspace);
    const b = await createJourney(first, otherWorkspace, "beta", "command-output");
    NodeAssert.notEqual(a.delivery, b.delivery);
    NodeAssert.notEqual(a.root, b.root);
    NodeAssert.notEqual(a.childId, b.childId);
    NodeAssert.notEqual(a.taskId, b.taskId);
    order.push(b, a);
    await verifyFocusedProjects(first, order);
  }
  phase = "restart";
  await stop(crashScenario);
  const second = await start();
  phase = "reopened-journey";
  await verifyFocusedProjects(second, order);
  if (isolationScenario)
    console.log(
      "PASS: two projects with identical task/stage titles isolate card, parent/child messages and delivery IDs through A → B → A on one connection before and after restart.",
    );
  if (parallelScenario)
    console.log(
      "PASS: two workers, one project card and one combined manager wake before and after restart.",
    );
  else if (immediateScenario)
    console.log("PASS: one agent assignment reached the board without a confirmation prompt.");
  if (interruptionScenario)
    console.log(
      "PASS: interrupted child revision preserves prior delivery; duplicate retry and backend restart keep exactly one retry run.",
    );
  console.log(
    "PASS: new project → parent awaits input → child dispatch → same child and task-board result after backend restart.",
  );
} catch {
  // Assertion messages and child output can both contain fixture data. Emit only allowlisted fields.
  console.error(
    "FAIL: offline service verification",
    diagnostic.report(phase, diagnosticChild?.exitCode, diagnosticChild?.signalCode),
  );
  process.exitCode = 1;
} finally {
  await stop();
  await NodeFSP.rm(temp, { recursive: true, force: true });
}
