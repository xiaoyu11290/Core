import * as Schema from "effect/Schema";
import {
  MessageId,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(512));
const ClientId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{8,96}$/u));
const Time = Schema.NullOr(NonNegativeInt.check(Schema.isLessThanOrEqualTo(253402300799999)));
const ItemKind = Schema.Literals([
  "question",
  "approval",
  "blocked",
  "review",
  "memory",
  "exchange",
  "workflow",
  "todo",
  "running",
]);
const InboxTab = Schema.Literals(["attention", "later", "completed", "running", "overdue"]);
const Root = Schema.Struct({ projectId: ProjectId, threadId: ThreadId });

export const CoreCoordinationQuery = Schema.Struct({
  view: Schema.Literals(["inbox", "exchange"]),
  projectId: Schema.optionalKey(ProjectId),
  tab: Schema.optionalKey(InboxTab),
  kind: Schema.optionalKey(ItemKind),
  query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(240))),
  offset: Schema.optionalKey(NonNegativeInt),
  exchangeId: Schema.optionalKey(ClientId),
  evidenceProjectId: Schema.optionalKey(ProjectId),
  history: Schema.optionalKey(Schema.Boolean),
});
export type CoreCoordinationQuery = typeof CoreCoordinationQuery.Type;

const InboxItem = Schema.Struct({
  id: Id,
  projectId: ProjectId,
  threadId: Schema.NullOr(ThreadId),
  taskId: Schema.optionalKey(Schema.String),
  exchangeId: Schema.optionalKey(ClientId),
  partnerProjectId: Schema.optionalKey(ProjectId),
  decisionId: Schema.optionalKey(Schema.String),
  workflowId: Schema.optionalKey(Schema.String),
  kind: ItemKind,
  title: Schema.String,
  detail: Schema.String,
  updatedAt: NonNegativeInt,
  version: NonNegativeInt,
  dueAt: Time,
  snoozedUntil: Time,
  completedAt: Time,
});
const Evidence = Schema.Struct({
  id: Id,
  kind: Schema.Literals(["decision", "report", "answer"]),
  title: Schema.String.check(Schema.isMaxLength(120)),
  excerpt: TrimmedNonEmptyString.check(Schema.isMaxLength(1800)),
  revision: Id,
  truncated: Schema.Boolean,
});
export const CoreExchangePacket = Schema.Struct({
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(4000)),
  evidence: Schema.Array(Evidence).check(Schema.isMaxLength(5)),
});
const ApprovedText = Schema.String.check(Schema.isMaxLength(16000));
export const CoreExchangeEnvelope = Schema.Struct({
  ...CoreExchangePacket.fields,
  approvedText: ApprovedText,
});
const ExchangeStatus = Schema.Literals([
  "sending",
  "waiting",
  "returning",
  "returned",
  "cancelled",
  "send_failed",
  "return_failed",
]);
const Exchange = Schema.Struct({
  id: ClientId,
  from: Root,
  to: Root,
  version: NonNegativeInt,
  status: ExchangeStatus,
  createdAt: NonNegativeInt,
  updatedAt: NonNegativeInt,
  summary: Schema.String,
  requestRunId: Schema.NullOr(RunId),
  returnRunId: Schema.NullOr(RunId),
  execution: Schema.Literals(["queued", "working", "ready", "failed", "sent", "unknown"]),
  error: Schema.NullOr(Schema.String),
});
const ExchangeDetail = Schema.Struct({
  ...Exchange.fields,
  request: CoreExchangeEnvelope,
  response: Schema.NullOr(CoreExchangeEnvelope),
  events: Schema.Array(
    Schema.Struct({
      at: NonNegativeInt,
      version: NonNegativeInt,
      status: ExchangeStatus,
      messageId: Schema.NullOr(MessageId),
    }),
  ),
});
export const CoreCoordinationView = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({ id: ProjectId, title: Schema.String, rootThreadId: Schema.NullOr(ThreadId) }),
  ),
  counts: Schema.Struct({
    attention: NonNegativeInt,
    later: NonNegativeInt,
    completed: NonNegativeInt,
    running: NonNegativeInt,
    overdue: NonNegativeInt,
  }),
  items: Schema.Array(InboxItem),
  exchanges: Schema.Array(Exchange),
  detail: Schema.optionalKey(ExchangeDetail),
  evidence: Schema.Array(Evidence),
  offset: NonNegativeInt,
  total: NonNegativeInt,
  nextOffset: Time,
  nextWakeAt: Time,
  unavailable: Schema.Array(ProjectId),
});
export type CoreCoordinationView = typeof CoreCoordinationView.Type;

const TodoFields = {
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  note: Schema.String.check(Schema.isMaxLength(2000)),
  dueAt: Time,
};
const Entry = { id: Id, projectId: ProjectId, version: NonNegativeInt };
const Change = { id: ClientId, version: NonNegativeInt };
export const CoreCoordinationAction = Schema.Struct({
  operation: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("create"),
      id: ClientId,
      projectId: ProjectId,
      ...TodoFields,
    }),
    Schema.Struct({ kind: Schema.Literal("edit"), ...Entry, ...TodoFields }),
    Schema.Struct({ kind: Schema.Literal("complete"), ...Entry, completed: Schema.Boolean }),
    Schema.Struct({ kind: Schema.Literal("remind"), ...Entry, dueAt: Time, snoozedUntil: Time }),
    Schema.Struct({
      kind: Schema.Literal("request"),
      id: ClientId,
      from: Root,
      to: Root,
      packet: CoreExchangePacket,
      approvedText: ApprovedText,
      confirmed: Schema.Literal(true),
    }),
    Schema.Struct({
      kind: Schema.Literal("respond"),
      ...Change,
      packet: CoreExchangePacket,
      approvedText: ApprovedText,
      confirmed: Schema.Literal(true),
    }),
    Schema.Struct({
      kind: Schema.Literal("retry"),
      ...Change,
      approvedText: ApprovedText,
      confirmed: Schema.Literal(true),
    }),
    Schema.Struct({ kind: Schema.Literal("cancel"), ...Change }),
  ]),
});
export type CoreCoordinationAction = typeof CoreCoordinationAction.Type;
export const CoreCoordinationReceipt = Schema.Struct({
  id: Id,
  version: NonNegativeInt,
  status: Schema.optionalKey(ExchangeStatus),
});
export type CoreCoordinationReceipt = typeof CoreCoordinationReceipt.Type;

export function coreExchangeMessage(
  direction: "request" | "response",
  packet: typeof CoreExchangePacket.Type,
) {
  const introduction =
    direction === "request"
      ? "跨项目协作请求。请在本项目范围内核对问题并整理可供用户审阅的答复。用户选定内容后再回传。"
      : "跨项目协作回传。请结合当前项目核对这些资料，向用户说明可用于本项目的结论和限制。";
  return [
    introduction,
    "本次仅共享以下文字。引用材料仅供核验，未授予其他项目的文件或会话访问权限。",
    packet.text,
    ...packet.evidence.map((item, index) =>
      ["引用 " + (index + 1) + " · " + item.title, item.excerpt].join("\n"),
    ),
  ].join("\n\n");
}
