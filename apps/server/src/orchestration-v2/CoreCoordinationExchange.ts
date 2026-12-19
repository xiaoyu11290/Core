import {
  CommandId,
  CoreExchangeEnvelope,
  MessageId,
  coreExchangeMessage,
  type CoreCoordinationQuery,
  type CoreCoordinationView,
  type CoreProjectError,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { projectMemoryEntries, projectReportId } from "@t3tools/shared/coreProjectMemory";
import { quietChildReceipt } from "@t3tools/shared/coreProjectRole";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CoreReviewFiles } from "./CoreReviewFiles.ts";
import { ThreadManagementService } from "./ThreadManagementService.ts";
import {
  digest,
  emptyView,
  entry,
  invalid,
  label,
  outdated,
  pageOf,
  scopeRows,
  type Detail,
  type Evidence,
  type Exchange,
  type Item,
  type Operation,
  type Packet,
  type Scope,
} from "./CoreCoordinationModel.ts";

type ExchangeOperation = Exclude<Operation, { projectId: ProjectId }>;
type Status = Exchange["status"];
type Directory = () => Effect.Effect<Scope, CoreProjectError>;
interface Row {
  id: string;
  source_project: ProjectId;
  source_thread: ThreadId;
  target_project: ProjectId;
  target_thread: ThreadId;
  request_run: RunId | null;
  return_run: RunId | null;
  version: number;
  state: Status;
  created_at: number;
  updated_at: number;
  error: string | null;
  summary: string;
  runStatus: string | null;
  pending: number;
}
interface RecordRow extends Row {
  request_json: string;
  response_json: string | null;
  attempt: number;
}

const packetJson = Schema.fromJsonString(CoreExchangeEnvelope);
function sendKey(row: RecordRow) {
  return CommandId.make(
    `core:exchange:${row.id}:${row.response_json ? "response" : "request"}:${row.attempt}`,
  );
}
const encode = Schema.encodeEffect(packetJson);
const decode = Schema.decodeEffect(packetJson);
const belongs = (scope: Scope, row: Row) =>
  row.source_project !== row.target_project &&
  scope.bindings.get(row.source_project) === row.source_thread &&
  scope.bindings.get(row.target_project) === row.target_thread;
function summary(row: Row): Exchange {
  const execution: Exchange["execution"] =
    row.runStatus === "queued"
      ? "queued"
      : row.pending ||
          row.runStatus === "starting" ||
          row.runStatus === "running" ||
          row.runStatus === "waiting" ||
          row.runStatus === "preparing"
        ? "working"
        : row.runStatus === "completed"
          ? row.state === "returned"
            ? "sent"
            : "ready"
          : row.runStatus
            ? "failed"
            : "unknown";
  return {
    id: row.id,
    from: { projectId: row.source_project, threadId: row.source_thread },
    to: { projectId: row.target_project, threadId: row.target_thread },
    status: row.state,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    requestRunId: row.request_run,
    returnRunId: row.return_run,
    execution,
    summary: label(row.summary),
    error: row.error,
  };
}
function closed(row: Exchange) {
  return (
    row.status === "cancelled" ||
    (row.status === "returned" && row.execution !== "failed" && row.execution !== "queued")
  );
}
const receipt = (row: RecordRow) => ({ id: row.id, version: row.version, status: row.state });
function excerpt(
  kind: Evidence["kind"],
  id: string,
  title: string,
  text: string,
  revision: string,
): Evidence {
  const value = text.trim();
  return {
    kind,
    id,
    title: label(title),
    excerpt: value.slice(0, 1800).trim(),
    revision,
    truncated: value.length > 1800,
  };
}

export const makeExchange = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagementService;
  const reviews = yield* CoreReviewFiles;
  const locks = yield* KeyedLock.make<string>();
  const columns =
    sql.literal(`e.id,e.source_project,e.source_thread,e.target_project,e.target_thread,e.request_run,e.return_run,
    e.version,e.state,e.created_at,e.updated_at,e.error,substr(json_extract(e.request_json,'$.text'),1,120) AS summary,
    r.status AS runStatus,CASE WHEN r.status='completed' THEN EXISTS (
      SELECT 1 FROM orchestration_v2_projection_subagents child WHERE child.thread_id=r.thread_id
       AND child.run_id=r.run_id AND child.origin='app_owned' AND child.status IN ('starting','running','waiting')
    ) ELSE 0 END AS pending`);
  const join =
    sql.literal(`LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=coalesce(e.return_run,e.request_run)
      AND r.thread_id=CASE WHEN e.return_run IS NULL THEN e.target_thread ELSE e.source_thread END`);
  const get = Effect.fn("CoreExchange.get")(function* (id: string) {
    const [row] =
      yield* sql<RecordRow>`SELECT ${columns},e.attempt,e.request_json,e.response_json FROM core_project_exchanges e ${join} WHERE e.id=${id}`;
    return row;
  });
  const list = Effect.fn("CoreExchange.list")(function* (
    scope: Scope,
    selected?: ProjectId,
    activeOnly = false,
  ) {
    const roots = scopeRows(scope);
    const rows =
      yield* sql<Row>`WITH live AS (SELECT json_extract(value,'$[0]') AS project,json_extract(value,'$[1]') AS root FROM json_each(${roots}))
      SELECT ${columns} FROM core_project_exchanges e
      JOIN live src ON src.project=e.source_project AND src.root=e.source_thread
      JOIN live dst ON dst.project=e.target_project AND dst.root=e.target_thread
      ${join}
      WHERE (${selected ?? null} IS NULL OR e.source_project=${selected ?? null} OR e.target_project=${selected ?? null})
      AND (${activeOnly ? 1 : 0}=0 OR (e.state!='cancelled' AND (e.state!='returned' OR r.status IN ('failed','interrupted','queued','cancelled','rolled_back'))))
      ORDER BY e.updated_at DESC,e.id`;
    return rows.map(summary);
  });
  const inbox = Effect.fn("CoreExchange.inbox")(function* (scope: Scope, selected?: ProjectId) {
    const rows = yield* list(scope, selected, true);
    const items: Item[] = [];
    for (const item of rows) {
      if (closed(item)) continue;
      const failed =
        item.status === "send_failed" ||
        item.status === "return_failed" ||
        item.execution === "failed";
      const running = !failed && (item.execution === "working" || item.execution === "queued");
      items.push(
        entry({
          id: "exchange:" + item.id,
          exchangeId: item.id,
          kind: running ? "running" : "exchange",
          projectId: item.from.projectId,
          partnerProjectId: item.to.projectId,
          threadId: item.from.threadId,
          title: item.summary,
          detail: failed
            ? "跨项目协作需处理"
            : running
              ? "协作对话进行中"
              : item.status === "waiting"
                ? "等待你选择回传内容"
                : "核对协作发送状态",
          updatedAt: item.updatedAt,
        }),
      );
    }
    return items;
  });

  const evidence = Effect.fn("CoreExchange.evidence")(function* (
    scope: Scope,
    projectId: ProjectId,
    row?: RecordRow,
  ) {
    const root = scope.bindings.get(projectId);
    const config = scope.coordinators[projectId];
    if (!root || !config || (row && row.target_project !== projectId))
      return yield* invalid("只能从当前发送方选择资料。");
    const choices: Evidence[] = [];
    // Follow only this request's delivery wakes. A later independent chat is never a reply candidate.
    if (row?.request_run) {
      const answers = yield* sql<{ id: string; text: string }>`
        WITH RECURSIVE related(id) AS (
          SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=${root} AND run_id=${row.request_run} AND status='completed'
          UNION
          SELECT child.run_id FROM related parent
          JOIN orchestration_v2_projection_messages message
            ON message.thread_id=${root} AND json_extract(message.payload_json,'$.delegatedCompletion.parentRunId')=parent.id
            AND json_extract(message.payload_json,'$.createdBy')='agent' AND json_extract(message.payload_json,'$.creationSource')='server'
          JOIN orchestration_v2_projection_runs child ON child.thread_id=${root} AND child.run_id=message.run_id
            AND child.status='completed' AND json_extract(child.payload_json,'$.userMessageId')=message.message_id
        )
        SELECT item.turn_item_id AS id,substr(json_extract(item.payload_json,'$.text'),1,1801) AS text
        FROM related JOIN orchestration_v2_projection_turn_items item ON item.thread_id=${root} AND item.run_id=related.id
        WHERE item.type='assistant_message' AND item.status='completed'
          AND coalesce(json_extract(item.payload_json,'$.phase'),'final_answer')='final_answer'
          AND length(trim(json_extract(item.payload_json,'$.text')))>0 AND trim(json_extract(item.payload_json,'$.text'))!=${quietChildReceipt}
        ORDER BY item.updated_at DESC,item.ordinal DESC LIMIT 4`;
      for (const answer of answers)
        if (answer.text.trim())
          choices.push(
            excerpt(
              "answer",
              "answer:" + digest(answer.id),
              "本次请求的主对话答复",
              answer.text,
              digest(answer.text),
            ),
          );
    }
    const decisions = projectMemoryEntries(config, [], { now: yield* Clock.currentTimeMillis });
    for (const decision of decisions.slice(0, 16)) {
      if (!decision.text.trim()) continue;
      choices.push(
        excerpt("decision", decision.id, "项目决定", decision.text, digest(decision.text)),
      );
    }
    const verdicts = config.reportReviews;
    if (verdicts && Object.keys(verdicts).length) {
      const reports = yield* sql<{
        id: string;
        title: string | null;
        text: string;
        revision: string;
      }>`
        SELECT s.subagent_id AS id,s.report_revision AS revision,
        coalesce(json_extract(s.payload_json,'$.projectTaskTitle'),json_extract(s.payload_json,'$.title')) AS title,
        substr(json_extract(s.payload_json,'$.result'),1,1801) AS text
        FROM orchestration_v2_projection_subagents s
        JOIN orchestration_v2_projection_threads child ON child.thread_id=s.child_thread_id AND child.project_id=${projectId} AND child.deleted_at IS NULL
        WHERE s.thread_id=${root} AND s.origin='app_owned' AND s.status='completed' AND s.report_revision IS NOT NULL
        AND json_type(s.payload_json,'$.result')='text' AND json_extract(s.payload_json,'$.createdBy') IS NOT 'user'
        ORDER BY s.updated_at DESC,s.subagent_id LIMIT 60`;
      const candidates = reports.filter((r) => {
        const verdict = verdicts[projectReportId(r.id)];
        return verdict?.outcome === "accepted" && verdict.revision === r.revision && r.text.trim();
      });
      const checked = yield* reviews.check(
        projectId,
        root,
        Object.fromEntries(
          candidates.map((r) => {
            const key = projectReportId(r.id);
            return [key, verdicts[key]!];
          }),
        ),
      );
      for (const report of candidates) {
        const id = projectReportId(report.id);
        const verdict = verdicts[id]!;
        const check = checked.get(id);
        if (
          verdict.fileRevision &&
          (!check || check.fileRevision !== verdict.fileRevision || check.fileReview.changes.length)
        )
          continue;
        choices.push(
          excerpt(
            "report",
            id,
            report.title || "已验收成果",
            report.text,
            digest(report.revision + (verdict.fileRevision ?? "")),
          ),
        );
        if (choices.length >= 32) break;
      }
    }
    return choices;
  });
  const verify = Effect.fn("CoreExchange.verify")(function* (
    scope: Scope,
    project: ProjectId,
    packet: Packet,
    row?: RecordRow,
  ) {
    if (!packet.text.trim() || packet.evidence.length > 5 || packet.text.length > 4000)
      return yield* invalid("请填写协作内容，最多选择 5 条引用。");
    if (!packet.evidence.length) return;
    const available = yield* evidence(scope, project, row);
    const seen = new Set<string>();
    for (const choice of packet.evidence) {
      const latest = available.find((item) => item.id === choice.id);
      if (
        !latest ||
        seen.has(choice.id) ||
        latest.kind !== choice.kind ||
        latest.title !== choice.title ||
        latest.excerpt !== choice.excerpt ||
        latest.revision !== choice.revision ||
        latest.truncated !== choice.truncated
      )
        return yield* invalid("所选资料已改变或不再可用，请刷新并重新确认。");
      seen.add(choice.id);
    }
  });

  const view = Effect.fn("CoreExchange.view")(function* (
    scope: Scope,
    input: CoreCoordinationQuery,
  ) {
    const all = yield* list(scope, input.projectId);
    const query = input.query?.normalize("NFKC").trim().toLowerCase();
    const names = new Map(scope.projects.map((item) => [item.id, item.title]));
    const results = all.filter(
      (item) =>
        !query ||
        [item.summary, names.get(item.from.projectId), names.get(item.to.projectId)]
          .join("\n")
          .normalize("NFKC")
          .toLowerCase()
          .includes(query),
    );
    const history = results.filter(closed).length;
    const { rows, ...page } = pageOf(
      results.filter((item) => closed(item) === !!input.history),
      input.offset,
    );
    const selected = input.exchangeId ? yield* get(input.exchangeId) : undefined;
    if (input.exchangeId && (!selected || !belongs(scope, selected)))
      return yield* invalid("协作项目已归档、已更换主对话或记录不可用。");
    let detail: Detail | undefined;
    if (selected) {
      const events = yield* sql<
        Detail["events"][number]
      >`SELECT at,version,state AS status,message_id AS messageId FROM core_exchange_log
          WHERE exchange_id=${selected.id} ORDER BY version ASC`;
      detail = {
        ...summary(selected),
        request: yield* decode(selected.request_json),
        response: selected.response_json ? yield* decode(selected.response_json) : null,
        events,
      };
    }
    const options = input.evidenceProjectId
      ? yield* evidence(scope, input.evidenceProjectId, selected)
      : [];
    return {
      ...emptyView,
      projects: scope.projects,
      exchanges: rows,
      ...page,
      ...(detail ? { detail } : {}),
      evidence: options,
      counts: { ...emptyView.counts, attention: results.length - history, completed: history },
    } satisfies CoreCoordinationView;
  });

  const change = Effect.fn("CoreExchange.change")(function* (
    before: RecordRow,
    state: Status,
    patch: {
      attempt?: number;
      response?: string;
      requestRun?: RunId;
      returnRun?: RunId;
      error?: string;
      message?: MessageId;
    } = {},
  ) {
    const now = yield* Clock.currentTimeMillis;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [row] = yield* sql<{
          version: number;
        }>`UPDATE core_project_exchanges SET version=version+1,updated_at=${now},
       state=${state},error=${patch.error ?? null},attempt=${patch.attempt ?? before.attempt},
       response_json=${patch.response ?? before.response_json},request_run=${patch.requestRun ?? before.request_run},
       return_run=${patch.returnRun ?? before.return_run}
       WHERE id=${before.id} AND version=${before.version} RETURNING version`;
        if (!row) return yield* outdated();
        yield* sql`INSERT INTO core_exchange_log(exchange_id,version,at,state,message_id)
        VALUES(${before.id},${row.version},${now},${state},${patch.message ?? null})`;
        return (yield* get(before.id))!;
      }),
    );
  });
  const deliver = Effect.fn("CoreExchange.deliver")(function* (
    directory: Directory,
    row: RecordRow,
  ) {
    const reverse = row.state === "returning";
    const recipient = reverse ? row.source_project : row.target_project;
    const threadId = reverse ? row.source_thread : row.target_thread;
    const packet = yield* decode(reverse ? row.response_json! : row.request_json);
    const text = packet.approvedText;
    const commandId = sendKey(row);
    const messageId = MessageId.make(commandId + ":message");
    const sent = yield* Effect.result(
      Effect.gen(function* () {
        const scope = yield* directory();
        if (!belongs(scope, row)) return yield* invalid("项目主对话已变化，发送已停止。");
        const [recorded] = yield* sql<{
          status: string;
        }>`SELECT status FROM orchestration_command_receipts
          WHERE command_id=${commandId} AND aggregate_kind='thread' AND aggregate_id=${threadId} AND command_type='message.dispatch'`;
        if (recorded || (yield* threads.hasReceipt(commandId))) {
          const [existing] = yield* sql<{
            runId: RunId;
          }>`SELECT run_id AS runId FROM orchestration_v2_projection_messages
          WHERE thread_id=${threadId} AND message_id=${messageId} AND run_id IS NOT NULL
            AND json_extract(payload_json,'$.text')=${text}`;
          if (!existing) return yield* invalid("已存在发送回执，请先在目标对话核对。");
          return existing.runId;
        }
        // This is a new queued turn, never a live steer. No sender id, attachment or access grant crosses projects.
        const delivery = yield* threads.sendToThread({
          projectId: recipient,
          threadId,
          commandId,
          messageId,
          text,
          attachments: [],
          mode: "queue",
          createdBy: "agent",
          creationSource: "server",
        });
        return delivery.run.id;
      }),
    );
    if (sent._tag === "Failure") {
      return receipt(
        yield* change(row, reverse ? "return_failed" : "send_failed", {
          error: "未确认送达。请检查项目主对话及模型接入，再核对原文重试。",
        }),
      );
    }
    return receipt(
      yield* change(row, reverse ? "returned" : "waiting", {
        ...(reverse ? { returnRun: sent.success } : { requestRun: sent.success }),
        message: messageId,
      }),
    );
  });
  const mutate = Effect.fn("CoreExchange.mutate")(function* (
    directory: Directory,
    op: ExchangeOperation,
  ) {
    const scope = yield* directory();
    const record = yield* get(op.id);
    if (op.kind !== "cancel" && op.confirmed !== true)
      return yield* invalid("发送前请确认共享范围。");
    if (
      (op.kind === "request" || op.kind === "respond") &&
      op.approvedText !==
        coreExchangeMessage(op.kind === "request" ? "request" : "response", op.packet)
    )
      return yield* invalid("预览与发送内容不一致，请刷新后重新确认。");
    if (op.kind === "request") {
      if (
        op.from.projectId === op.to.projectId ||
        op.from.threadId === op.to.threadId ||
        scope.bindings.get(op.from.projectId) !== op.from.threadId ||
        scope.bindings.get(op.to.projectId) !== op.to.threadId
      )
        return yield* invalid("请选择同一环境内两个不同且有效的项目主对话。");
      const packet = yield* encode({ ...op.packet, approvedText: op.approvedText });
      if (record) {
        if (
          record.state === "cancelled" ||
          !belongs(scope, record) ||
          record.source_thread !== op.from.threadId ||
          record.target_thread !== op.to.threadId ||
          record.request_json !== packet
        )
          return yield* outdated();
        return receipt(record);
      }
      yield* verify(scope, op.from.projectId, op.packet);
      const now = yield* Clock.currentTimeMillis;
      const pending = yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO core_project_exchanges(id,version,source_project,source_thread,target_project,target_thread,request_json,attempt,state,created_at,updated_at)
          VALUES(${op.id},1,${op.from.projectId},${op.from.threadId},${op.to.projectId},${op.to.threadId},${packet},1,'sending',${now},${now})`;
          yield* sql`INSERT INTO core_exchange_log(exchange_id,version,at,state) VALUES(${op.id},1,${now},'sending')`;
          return (yield* get(op.id))!;
        }),
      );
      return yield* deliver(directory, pending);
    }
    if (!record || !belongs(scope, record))
      return yield* invalid("协作记录或主对话不可用，请刷新。");
    if (op.kind === "cancel" && record.state === "cancelled") return receipt(record);
    if (record.state === "cancelled") return yield* outdated();
    const version = summary(record);
    if (
      op.kind === "respond" &&
      record.response_json &&
      record.response_json === (yield* encode({ ...op.packet, approvedText: op.approvedText }))
    )
      return receipt(record);
    if (record.version !== op.version || closed(version)) return yield* outdated();
    if (op.kind === "cancel") {
      if (record.runStatus === "queued") {
        const runId = record.return_run ?? record.request_run;
        if (runId)
          yield* threads
            .dispatch({
              type: "queued-run.cancel",
              threadId: record.return_run ? record.source_thread : record.target_thread,
              commandId: CommandId.make("core:exchange:cancel:" + record.id + ":" + record.version),
              runId,
            })
            .pipe(Effect.mapError(() => invalid("排队任务状态已变化，请刷新后再取消。")));
      }
      return receipt(yield* change(record, "cancelled"));
    }
    if (op.kind === "respond") {
      if (record.state !== "waiting") return yield* outdated();
      if (record.runStatus === "queued")
        return yield* invalid("请求仍在排队，请等对方主对话开始处理后再回传。");
      yield* verify(scope, record.target_project, op.packet, record);
      const sending = yield* change(record, "returning", {
        response: yield* encode({ ...op.packet, approvedText: op.approvedText }),
        attempt: 1,
      });
      return yield* deliver(directory, sending);
    }
    const recoverable =
      record.state === "send_failed" ||
      record.state === "return_failed" ||
      record.state === "sending" ||
      record.state === "returning";
    if (!recoverable && version.execution !== "failed")
      return yield* invalid("对话已收到内容，无需重复发送。");
    const reverse = !!record.response_json;
    const packet = yield* decode(record.response_json ?? record.request_json);
    if (op.approvedText !== packet.approvedText)
      return yield* invalid("协作原文已变化，请重新预览。");
    const [previous] = yield* sql<{
      status: string;
    }>`SELECT status FROM orchestration_command_receipts WHERE command_id=${sendKey(record)} AND aggregate_kind='thread' AND aggregate_id=${reverse ? record.source_thread : record.target_thread} AND command_type='message.dispatch'`;
    // An accepted receipt reconciles a completed send, even if its evidence has since changed.
    if (!recoverable || previous?.status !== "accepted")
      yield* verify(
        scope,
        reverse ? record.target_project : record.source_project,
        packet,
        reverse ? record : undefined,
      );
    const sending = yield* change(record, reverse ? "returning" : "sending", {
      attempt: recoverable && previous?.status !== "rejected" ? record.attempt : record.attempt + 1,
    });
    return yield* deliver(directory, sending);
  });
  const action = Effect.fn("CoreExchange.action")(function* (
    directory: Directory,
    op: ExchangeOperation,
  ) {
    return yield* locks.withLock(op.id, mutate(directory, op));
  });
  return { view, inbox, action };
});
