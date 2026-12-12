import { coreExchangeMessage, type ProjectId } from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  LockKeyholeIcon,
  PlusIcon,
  Repeat2Icon,
  SendIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useState } from "react";
import { cn, randomUUID } from "~/lib/utils";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import {
  CoordinationFilters,
  CoordinationHeader,
  CoordinationPages,
  ProjectSelect,
  createCoordinationDraft,
  formatWhen,
  inputClass,
  useCoordination,
  type Coordination,
  type Detail,
  type Evidence,
  type Exchange,
} from "./Coordination";
import type { WorkbenchProps, WorkbenchProject } from "./workbenchTypes";

interface Draft {
  id: string;
  mode: "request" | "respond" | "retry";
  from: Exchange["from"];
  to: Exchange["to"] | null;
  version: number;
  text: string;
  evidence: readonly Evidence[];
  reverse: boolean;
  approvedText?: string;
}
const useDraft = createCoordinationDraft<Draft>();
const stages = {
  sending: ["等待送达", "Sending"],
  waiting: ["请求已送达", "Request delivered"],
  returning: ["等待回传", "Sending response"],
  returned: ["已回传", "Response delivered"],
  cancelled: ["已取消", "Cancelled"],
  send_failed: ["请求未确认送达", "Delivery not confirmed"],
  return_failed: ["回传未确认送达", "Return not confirmed"],
} as const;
function status(item: Exchange, zh: boolean) {
  if (item.status === "waiting" || item.status === "returned") {
    if (item.execution === "queued")
      return item.status === "waiting"
        ? zh
          ? "请求排队中"
          : "Request queued"
        : zh
          ? "回传排队中"
          : "Response queued";
    if (item.execution === "failed") return zh ? "对话执行中断" : "Chat interrupted";
    if (item.status === "waiting") {
      if (item.execution === "working") return zh ? "对方处理中" : "In progress";
      if (item.execution === "ready") return zh ? "待你确认回传" : "Ready for review";
    }
  }
  return stages[item.status][zh ? 0 : 1];
}
function badge(item: Exchange, zh: boolean) {
  const warn =
    item.status.endsWith("_failed") || (item.execution === "failed" && item.status !== "cancelled");
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground",
        warn
          ? "bg-warning-surface text-warning-foreground"
          : item.status === "returned"
            ? "text-success"
            : item.status === "waiting" && item.execution === "ready"
              ? "bg-primary/10 text-primary"
              : "",
      )}
    >
      {status(item, zh)}
    </span>
  );
}
function endpoint(project: WorkbenchProject) {
  return { projectId: project.id, threadId: project.rootThreadId };
}
function sameChoice(a: Evidence, b: Evidence) {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.title === b.title &&
    a.excerpt === b.excerpt &&
    a.revision === b.revision &&
    a.truncated === b.truncated
  );
}

function MessagePreview({ text }: { text: string }) {
  return (
    <div className="max-h-72 overflow-y-auto rounded-lg border border-border/80 bg-muted/30 p-3 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
      {text}
    </div>
  );
}

function ExchangeComposer({
  ctx,
  props,
  draft,
  saveDraft,
  close,
  finish,
}: {
  ctx: Coordination;
  props: WorkbenchProps;
  draft: Draft;
  saveDraft: (value: Draft | undefined) => void;
  close: () => void;
  finish: (id: string, history: boolean) => void;
}) {
  const { zh, busy, projects } = ctx;
  const retry = draft.mode === "retry";
  const choosing = draft.mode === "request";
  const [preview, setPreview] = useState(retry);
  const existing = choosing ? undefined : draft.id;
  const refs = useEnvironmentQuery(
    retry
      ? null
      : serverEnvironment.coreCoordinationQuery({
          environmentId: props.environmentId,
          input: {
            view: "exchange",
            evidenceProjectId: draft.from.projectId,
            ...(existing ? { exchangeId: existing } : {}),
          },
        }),
  );
  const choices = refs.data?.evidence ?? [];
  const stale =
    !retry &&
    draft.evidence.some((current) => !choices.some((candidate) => sameChoice(current, candidate)));
  const valid = (root: Exchange["from"] | null) =>
    root && projects.some((p) => p.id === root.projectId && p.rootThreadId === root.threadId);
  const endpoints =
    valid(draft.from) &&
    (!draft.to || valid(draft.to)) &&
    draft.from.projectId !== draft.to?.projectId;
  const pendingChange = refs.data?.detail && refs.data.detail.version !== draft.version;
  const packet = { text: draft.text.trim(), evidence: draft.evidence };
  const full =
    draft.approvedText ?? coreExchangeMessage(draft.reverse ? "response" : "request", packet);
  const ready = !busy && endpoints && draft.to && packet.text && !stale && !pendingChange;
  const find = (id: ProjectId | undefined) => projects.find((p) => p.id === id);
  const change = (patch: Partial<Draft>) => saveDraft({ ...draft, ...patch });
  const submit = async () => {
    if (!ready || !draft.to || !preview) return;
    const common = { id: draft.id, confirmed: true as const, approvedText: full };
    const result = await ctx.submit(
      draft.mode === "request"
        ? { ...common, kind: "request", from: draft.from, to: draft.to, packet }
        : draft.mode === "respond"
          ? { ...common, kind: "respond", version: draft.version, packet }
          : { ...common, kind: "retry", version: draft.version },
    );
    if (!result) return;
    const failed = result.status === "send_failed" || result.status === "return_failed";
    toastManager.add({
      type: failed ? "error" : "success",
      title: failed
        ? zh
          ? "未确认送达，已保留原文供重试。"
          : "Delivery unconfirmed. You can retry the saved message."
        : draft.reverse
          ? zh
            ? "回传内容已提交"
            : "Response submitted"
          : zh
            ? "协作请求已提交"
            : "Request submitted",
    });
    saveDraft(undefined);
    finish(result.id, result.status === "returned");
  };
  const direction = draft.reverse ? (zh ? "回传" : "Return") : zh ? "发送" : "Send";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !ctx.pending) close();
      }}
    >
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {preview
              ? zh
                ? "确认共享范围"
                : "Confirm sharing"
              : draft.reverse
                ? zh
                  ? "选择回传内容"
                  : "Prepare response"
                : zh
                  ? "发起跨项目协作"
                  : "New exchange"}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid min-w-0 gap-4">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2 rounded-xl bg-muted/40 p-3 text-sm">
              <div className="grid min-w-0 gap-1.5">
                <span className="text-xs text-muted-foreground">
                  {zh ? "发起方 · 主对话" : "From · main chat"}
                </span>
                {preview || !choosing ? (
                  <strong className="min-w-0 font-medium [overflow-wrap:anywhere]">
                    {ctx.projectName(draft.from.projectId)}
                  </strong>
                ) : (
                  <ProjectSelect
                    ctx={ctx}
                    label={zh ? "发起项目" : "Source project"}
                    value={draft.from.projectId}
                    disabled={busy}
                    onChange={(id) => {
                      const from = find(id);
                      if (from)
                        change({
                          from: endpoint(from),
                          to: draft.to?.projectId === id ? null : draft.to,
                          evidence: [],
                        });
                    }}
                  />
                )}
              </div>
              <ArrowRightIcon aria-hidden className="mb-1 size-4 text-muted-foreground" />
              <div className="grid min-w-0 gap-1.5">
                <span className="text-xs text-muted-foreground">
                  {zh ? "接收方 · 主对话" : "To · main chat"}
                </span>
                {preview || !choosing ? (
                  <strong className="min-w-0 font-medium [overflow-wrap:anywhere]">
                    {draft.to && ctx.projectName(draft.to.projectId)}
                  </strong>
                ) : (
                  <ProjectSelect
                    ctx={ctx}
                    label={zh ? "接收项目" : "Destination project"}
                    value={draft.to?.projectId}
                    exclude={draft.from.projectId}
                    disabled={busy}
                    onChange={(id) => {
                      const to = find(id);
                      if (to) change({ to: endpoint(to) });
                    }}
                  />
                )}
              </div>
            </div>
            {preview ? (
              <div className="grid min-w-0 gap-2">
                <h3 className="text-sm font-medium">
                  {zh ? "接收方将收到的完整消息" : "Exact message for the recipient"}
                </h3>
                <MessagePreview text={full} />
                <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                  <ShieldCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {zh
                    ? "本次仅发送上方文字。请核对引用中的路径和敏感信息。消息将进入接收方主对话，并可能消耗模型额度。"
                    : "Only the text above is sent. Check paths and sensitive details before sending. This queues a turn in the recipient's main chat and may use model quota."}
                </p>
              </div>
            ) : (
              <>
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium">
                    {draft.reverse
                      ? zh
                        ? "回传说明"
                        : "Response note"
                      : zh
                        ? "需要对方提供什么"
                        : "Request"}
                  </span>
                  <textarea
                    autoFocus
                    disabled={busy}
                    maxLength={4000}
                    rows={4}
                    className={inputClass}
                    placeholder={
                      draft.reverse
                        ? zh
                          ? "说明结论、适用条件和证据。"
                          : "Summarize the findings, conditions and evidence."
                        : zh
                          ? "请核对最新实验的指标、数据划分和配置，注明结果来源。"
                          : "Please check the latest metrics, dataset split and settings. Include the source."
                    }
                    value={draft.text}
                    onChange={(e) => change({ text: e.currentTarget.value })}
                  />
                </label>
                <div className="grid min-w-0 gap-2">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <h3 className="font-medium">
                      {zh ? "附上文字摘录（可选）" : "Attach excerpts (optional)"}
                    </h3>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {draft.evidence.length} / 5
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {zh
                      ? "仅列出本次答复和近期有效决定、已验收成果。只发送选中的文字，附件和对话历史不会随附。"
                      : "Choose from this reply, recent decisions and accepted reports. No attachments or chat history are included."}
                  </p>
                  {refs.error ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center gap-2 text-xs text-warning-foreground"
                    >
                      {zh
                        ? "摘录暂不可用。可以只发送自己填写的内容。"
                        : "Excerpts unavailable. You may send just your note."}
                      <Button size="xs" variant="outline" disabled={busy} onClick={refs.refresh}>
                        {zh ? "重试" : "Retry"}
                      </Button>
                    </div>
                  ) : !refs.data ? (
                    <p role="status" className="text-xs text-muted-foreground">
                      {zh ? "正在查找可用摘录…" : "Loading excerpts…"}
                    </p>
                  ) : choices.length === 0 ? (
                    <p className="rounded-lg bg-muted/30 p-3 text-xs text-muted-foreground">
                      {zh
                        ? "暂无可选摘录，也可自行填写。"
                        : "No excerpts available. You can still write a note."}
                    </p>
                  ) : (
                    <ul className="max-h-64 min-w-0 divide-y divide-border overflow-y-auto rounded-lg border border-border/80">
                      {choices.map((option) => {
                        const selected = draft.evidence.some((current) =>
                          sameChoice(option, current),
                        );
                        const kind =
                          option.kind === "answer"
                            ? zh
                              ? "答复"
                              : "Answer"
                            : option.kind === "report"
                              ? zh
                                ? "成果"
                                : "Report"
                              : zh
                                ? "决定"
                                : "Decision";
                        return (
                          <li key={option.id} className={cn("p-2.5", selected && "bg-primary/5")}>
                            <label className="flex cursor-pointer items-start gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={selected}
                                className="mt-1 size-4 shrink-0 accent-primary"
                                disabled={busy || (!selected && draft.evidence.length >= 5)}
                                onChange={() =>
                                  change({
                                    evidence: selected
                                      ? draft.evidence.filter((item) => item.id !== option.id)
                                      : [
                                          ...draft.evidence.filter((item) => item.id !== option.id),
                                          option,
                                        ],
                                  })
                                }
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium">
                                  {kind} · {option.title}
                                </span>
                                <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed break-words text-muted-foreground">
                                  {option.excerpt}
                                </span>
                              </span>
                            </label>
                            <details className="mt-1 ml-6 text-xs leading-relaxed text-muted-foreground">
                              <summary className="cursor-pointer hover:text-foreground">
                                {option.truncated
                                  ? zh
                                    ? "展开摘录 · 仅取前 1,800 字符"
                                    : "View excerpt · first 1,800 characters"
                                  : zh
                                    ? "展开原文"
                                    : "Read excerpt"}
                              </summary>
                              <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                                {option.excerpt}
                              </p>
                            </details>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </>
            )}
            {stale && !refs.isPending && (
              <p
                role="alert"
                className="flex flex-wrap items-center gap-2 text-xs text-warning-foreground"
              >
                {zh
                  ? "引用已变化或无法核实，请重新选择。"
                  : "Sources changed or are no longer available. Reselect them."}
                <Button
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  onClick={() => {
                    change({ evidence: [] });
                    setPreview(false);
                  }}
                >
                  {zh ? "清除引用" : "Clear excerpts"}
                </Button>
              </p>
            )}
            {(!endpoints || pendingChange) && (
              <p role="alert" className="text-xs text-warning-foreground">
                {zh
                  ? "项目主对话或协作状态已变化，请刷新后重新选择。"
                  : "The main chat or exchange changed. Refresh and reselect."}
              </p>
            )}
            {!ctx.writable && (
              <p role="status" className="text-xs text-warning-foreground">
                {zh ? "暂时无法发送，已保留草稿。" : "Cannot send right now. Draft retained."}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="ghost-muted"
            disabled={ctx.pending}
            onClick={() => {
              saveDraft(undefined);
              close();
            }}
          >
            {zh ? "取消" : "Cancel"}
          </Button>
          {preview && !retry && (
            <Button variant="outline" disabled={ctx.pending} onClick={() => setPreview(false)}>
              <ArrowLeftIcon />
              {zh ? "返回修改" : "Edit"}
            </Button>
          )}
          {preview ? (
            <Button disabled={!ready} onClick={() => void submit()}>
              <SendIcon />
              {zh ? `确认${direction}` : `Confirm ${direction.toLowerCase()}`}
            </Button>
          ) : (
            <Button disabled={!ready} onClick={() => setPreview(true)}>
              {zh ? "预览完整消息" : "Preview message"}
              <ArrowRightIcon />
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ExchangeDetails({
  ctx,
  props,
  item,
  begin,
  onCancel,
}: {
  ctx: Coordination;
  props: WorkbenchProps;
  item: Detail;
  begin: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const { zh, busy, projectName } = ctx;
  const [confirm, setConfirm] = useState(false);
  const failed = item.execution === "failed" || item.status.endsWith("_failed");
  const retry =
    (failed || item.status === "sending" || item.status === "returning") &&
    item.status !== "cancelled";
  const returned = !!item.response;
  const closed =
    item.status === "cancelled" ||
    (item.status === "returned" && !failed && item.execution !== "queued");
  const response = item.status === "waiting";
  const activePacket = item.response ?? item.request;
  async function cancel() {
    const result = await ctx.submit({ kind: "cancel", id: item.id, version: item.version });
    if (result) {
      setConfirm(false);
      onCancel();
    }
  }
  return (
    <article className="min-w-0 space-y-4 rounded-xl border border-border/80 bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-[min(100%,10rem)] flex-1 text-base font-semibold break-words">
          {item.summary}
        </h3>
        {badge(item, zh)}
      </header>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {[item.from, item.to].map((root, index) => (
          <div key={root.projectId} className="flex min-w-0 max-w-full items-center gap-1.5">
            {index === 1 && <ArrowRightIcon aria-hidden className="size-3.5 shrink-0" />}
            <button
              type="button"
              className="inline-flex min-w-0 items-center gap-1 text-left text-foreground hover:underline focus-visible:outline-ring"
              onClick={() => props.openThread(root.threadId)}
            >
              <span className="truncate">{projectName(root.projectId)}</span>
              <ArrowUpRightIcon className="size-3 shrink-0" aria-hidden />
            </button>
          </div>
        ))}
      </div>
      <div className="space-y-2 text-sm">
        <h4 className="font-medium">{zh ? "请求内容" : "Request"}</h4>
        <p className="leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          {item.request.text}
        </p>
        <details className="text-xs text-muted-foreground">
          <summary className="mb-2 cursor-pointer hover:text-foreground">
            {zh ? "查看授权原文" : "See approved message"} · {item.request.evidence.length}{" "}
            {zh ? "条摘录" : "excerpts"}
          </summary>
          <MessagePreview text={item.request.approvedText} />
        </details>
      </div>
      {item.response && (
        <div className="space-y-2 border-t border-border/70 pt-3 text-sm">
          <h4 className="font-medium">{zh ? "回传内容" : "Response"}</h4>
          <p className="leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {item.response.text}
          </p>
          <details className="text-xs text-muted-foreground">
            <summary className="mb-2 cursor-pointer hover:text-foreground">
              {zh ? "查看授权原文" : "See approved message"} · {item.response.evidence.length}{" "}
              {zh ? "条摘录" : "excerpts"}
            </summary>
            <MessagePreview text={item.response.approvedText} />
          </details>
        </div>
      )}
      {item.error && (
        <p role="alert" className="text-xs leading-relaxed text-warning-foreground">
          {zh
            ? item.error
            : "Delivery unconfirmed. Check the chat and review the message before retrying."}
        </p>
      )}
      {response && (
        <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          <LockKeyholeIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {item.execution === "queued"
            ? zh
              ? "请求仍在排队。对方主对话开始处理后可选择回传内容。"
              : "The request is queued. You can prepare a response once it starts."
            : item.execution === "working"
              ? zh
                ? "对方仍在处理。你可以先查看主对话，或自行填写答复。"
                : "The request is still in progress. Open the recipient’s chat or write a response."
              : zh
                ? "答复和证据只有在你选定并确认后才会回传。"
                : "A reply is sent back only after you choose and confirm what to share."}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {response && (
          <Button
            size="sm"
            disabled={busy || item.execution === "queued"}
            onClick={() =>
              begin({
                mode: "respond",
                from: item.to,
                to: item.from,
                id: item.id,
                version: item.version,
                text: "",
                evidence: [],
                reverse: true,
              })
            }
          >
            <ClipboardCheckIcon />
            {zh ? "选择回传内容" : "Prepare response"}
          </Button>
        )}
        {retry && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              begin({
                mode: "retry",
                from: returned ? item.to : item.from,
                to: returned ? item.from : item.to,
                id: item.id,
                version: item.version,
                text: activePacket.text,
                approvedText: activePacket.approvedText,
                evidence: activePacket.evidence,
                reverse: returned,
              })
            }
          >
            {zh ? "核对并重试" : "Review and retry"}
          </Button>
        )}
        {item.status !== "cancelled" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              props.openThread(item.status === "returned" ? item.from.threadId : item.to.threadId)
            }
          >
            {item.status === "returned"
              ? zh
                ? "查看接收对话"
                : "Open receiving chat"
              : zh
                ? "查看对方主对话"
                : "Open other chat"}
            <ArrowUpRightIcon />
          </Button>
        )}
        {!closed && !confirm && (
          <Button variant="ghost-muted" size="sm" disabled={busy} onClick={() => setConfirm(true)}>
            {zh ? "取消协作" : "Cancel exchange"}
          </Button>
        )}
      </div>
      {!closed && confirm && (
        <div className="space-y-2 rounded-lg bg-warning-surface p-3 text-xs leading-relaxed text-warning-foreground">
          <p>
            {zh
              ? "取消后不能继续回传。仍在排队的本条消息会取消，已送达的内容不会撤回，也不会中断正在执行的对话。"
              : "This closes the exchange and cancels its queued message. Delivered text and active turns remain."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={ctx.pending}
              onClick={() => setConfirm(false)}
            >
              {zh ? "保留协作" : "Keep exchange"}
            </Button>
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={busy}
              onClick={() => void cancel()}
            >
              {zh ? "确认取消" : "Confirm cancellation"}
            </Button>
          </div>
        </div>
      )}
      <section className="space-y-2 border-t border-border/70 pt-3">
        <h4 className="text-xs font-semibold">
          {zh ? "授权与送达记录" : "Approval and delivery history"}
        </h4>
        <ol className="space-y-2 text-xs text-muted-foreground">
          {item.events.map((event) => (
            <li key={event.version} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <CheckIcon aria-hidden className="size-3.5" />
              <span>
                {event.status === "sending"
                  ? zh
                    ? "已确认发送"
                    : "Send approved"
                  : event.status === "returning"
                    ? zh
                      ? "已确认回传"
                      : "Return approved"
                    : stages[event.status][zh ? 0 : 1]}
              </span>
              <span className="ml-auto tabular-nums">{formatWhen(event.at, zh)}</span>
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}

export function ProjectExchange(props: WorkbenchProps) {
  const [filter, setFilter] = useState<ProjectId>();
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState(false);
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, saveDraft] = useDraft(JSON.stringify([props.environmentId, props.project.id]));
  const term = useDebouncedValue(query.trim(), 200);
  const id = props.item && /^[a-zA-Z0-9_-]{8,96}$/u.test(props.item) ? props.item : undefined;
  const ctx = useCoordination(props, {
    view: "exchange",
    history,
    offset,
    query: term,
    ...(id ? { exchangeId: id } : {}),
    ...(filter ? { projectId: filter } : {}),
  });
  const { data, zh, busy, projects } = ctx;
  function select(item?: string) {
    props.navigate("exchange", { item });
  }
  function begin(next: Draft) {
    if (draft && (draft.id !== next.id || draft.mode !== next.mode)) {
      toastManager.add({
        type: "info",
        title: zh ? "请先继续编辑或取消上次草稿。" : "Resume or discard your existing draft first.",
      });
      return;
    }
    if (!draft) saveDraft(next);
    setEditing(true);
  }
  function showHistory(done: boolean, item?: string) {
    setHistory(done);
    setOffset(0);
    select(item);
  }
  function finish(item: string, done: boolean) {
    setEditing(false);
    setFilter(undefined);
    setQuery("");
    showHistory(done, item);
  }
  const detail = data?.detail;
  return (
    <section
      aria-label={zh ? "跨项目协作" : "Project exchange"}
      className="mx-auto w-full max-w-[1160px] space-y-5 py-5"
    >
      <CoordinationHeader
        ctx={ctx}
        title={zh ? "跨项目协作" : "Project exchange"}
        summary={
          zh
            ? "在两个项目主对话间传递指定资料，发送和回传分别确认。"
            : "Share selected material between two main chats. Approve each direction separately."
        }
      >
        <Button
          size="sm"
          disabled={busy || (!draft && projects.length < 2)}
          onClick={() =>
            draft
              ? setEditing(true)
              : begin({
                  mode: "request",
                  id: randomUUID(),
                  from: endpoint(props.project),
                  to: null,
                  version: 0,
                  text: "",
                  evidence: [],
                  reverse: false,
                })
          }
        >
          <PlusIcon />
          {draft ? (zh ? "继续编辑" : "Resume draft") : zh ? "发起协作" : "New exchange"}
        </Button>
      </CoordinationHeader>
      {projects.length < 2 && (
        <p role="status" className="rounded-xl bg-muted/50 p-3 text-sm text-muted-foreground">
          {zh
            ? "请先在同一环境打开另一个项目的主对话。"
            : "Open another project's main chat in this environment to start."}
        </p>
      )}
      <CoordinationFilters
        ctx={ctx}
        query={query}
        setQuery={(value) => {
          setQuery(value);
          setOffset(0);
          if (id) select();
        }}
        selected={filter}
        select={(value) => {
          setFilter(value);
          setOffset(0);
          if (id) select();
        }}
      />
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          variant={history ? "ghost-muted" : "secondary"}
          aria-pressed={!history}
          onClick={() => showHistory(false)}
        >
          {zh ? "待处理" : "Active"} {data?.counts.attention}
        </Button>
        <Button
          size="sm"
          variant={history ? "secondary" : "ghost-muted"}
          aria-pressed={history}
          onClick={() => showHistory(true)}
        >
          {zh ? "历史记录" : "History"} {data?.counts.completed}
        </Button>
        {id && (
          <Button size="sm" variant="ghost-muted" onClick={() => select()}>
            <ArrowLeftIcon />
            {zh ? "返回列表" : "Back to list"}
          </Button>
        )}
      </div>
      {!data || term !== query.trim() ? (
        ctx.query.error ? null : (
          <p role="status" className="text-sm text-muted-foreground">
            {zh ? "正在读取协作记录…" : "Loading exchanges…"}
          </p>
        )
      ) : (
        <div
          className={cn(
            "grid min-w-0 gap-4",
            detail && "lg:grid-cols-[minmax(16rem,0.72fr)_minmax(0,1.28fr)]",
          )}
        >
          <div className={cn("min-w-0 space-y-3", detail && "hidden lg:block")}>
            {data.exchanges.length ? (
              <ul className="divide-y divide-border/70 rounded-xl border border-border/80 bg-card">
                {data.exchanges.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={cn(
                        "flex w-full min-w-0 items-center gap-3 rounded-xl p-3.5 text-left hover:bg-muted/45 focus-visible:outline-ring",
                        item.id === detail?.id && "bg-primary/5",
                      )}
                      aria-current={item.id === detail?.id ? "true" : undefined}
                      onClick={() => select(item.id)}
                    >
                      <span className="grid min-w-0 flex-1 gap-2">
                        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="truncate">{ctx.projectName(item.from.projectId)}</span>
                          <ArrowRightIcon aria-hidden className="size-3.5 shrink-0" />
                          <span className="truncate">{ctx.projectName(item.to.projectId)}</span>
                        </span>
                        <span className="line-clamp-2 text-sm font-medium break-words">
                          {item.summary}
                        </span>
                        <span className="flex flex-wrap items-center gap-2">
                          {badge(item, zh)}
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatWhen(item.updatedAt, zh)}
                          </span>
                        </span>
                      </span>
                      <ChevronRightIcon
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p
                role="status"
                className="grid justify-items-center gap-2 rounded-xl border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground"
              >
                <Repeat2Icon aria-hidden className="size-6" />
                {query || filter
                  ? zh
                    ? "没有匹配的协作。"
                    : "No matching exchanges."
                  : history
                    ? zh
                      ? "暂无历史记录。"
                      : "No history yet."
                    : zh
                      ? "暂时没有待处理的协作。"
                      : "No active exchanges."}
              </p>
            )}
            <CoordinationPages
              ctx={ctx}
              onChange={(value) => {
                setOffset(value);
                select();
              }}
            />
          </div>
          {detail && (
            <ExchangeDetails
              key={detail.id}
              ctx={ctx}
              props={props}
              item={detail}
              begin={begin}
              onCancel={() => showHistory(true, detail.id)}
            />
          )}
        </div>
      )}
      {editing && draft && (
        <ExchangeComposer
          key={draft.id}
          ctx={ctx}
          props={props}
          draft={draft}
          saveDraft={saveDraft}
          close={() => setEditing(false)}
          finish={finish}
        />
      )}
    </section>
  );
}
