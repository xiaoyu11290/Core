import { ChevronRightIcon } from "lucide-react";
import { taskBodyText, taskNodeTitle } from "@t3tools/shared/coreTaskText";
import { TaskDetailCache } from "./taskDetailCache";
import {
  ClaimActions,
  useTaskManage,
  control,
  subtle,
  type Scope,
  type Manage,
  type Action,
} from "./TaskClaimActions";
import { useNavigate } from "@tanstack/react-router";
import { randomUUID } from "../../lib/utils";
import { TaskStatusButton, TimelineTaskOverview, ClippedTitle } from "./TaskOverview";
import { DispatchBranches } from "./DispatchBranches";
import {
  AuthOrchestrationOperateScope,
  CORE_TASK_ACTIVITY_PAGE_SIZE,
  ThreadId,
  type RunId,
  MessageId,
  type CoreTaskBoard,
  type CoreTaskIndexEntry,
  type CoreTaskTimelineNode,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { memo, useLayoutEffect, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useStableCallback } from "../../hooks/useStableCallback";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentQuery } from "../../state/query";
import { useRightPanelStore } from "../../rightPanelStore";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { threadEnvironment } from "../../state/threads";
import { Button } from "../ui/button";
import { WorkerStatusRing } from "../chat/ProjectWorkerLink";

type Choice = { id: string; offset: number; revision?: number };
const closed = (task: CoreTaskIndexEntry) => ["closed", "completed"].includes(task.status);
const names = {
  user_request: ["用户提出要求", "Request"],
  boss_decision: ["主对话决策", "Decision"],
  dispatch: ["派单", "Dispatch"],
  child_interim: ["中途进展", "Progress"],
  question_gate: ["阻塞提问", "Question"],
  child_followup_comment: ["用户评论", "Comment"],
  child_delivery: ["子对话交付", "Worker delivery"],
  boss_delivery: ["主对话最终汇总", "Final delivery"],
  task_lifecycle: ["生命周期", "Lifecycle"],
} as const;
const nodeTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const mainline = new Set([
  "user_request",
  "boss_decision",
  "boss_delivery",
  "child_delivery",
  "task_lifecycle",
  "child_followup_comment",
]);
function NodeDetail({
  node,
  scope,
  cache,
  tools,
  zh,
}: {
  node: CoreTaskTimelineNode;
  scope: Scope;
  cache: TaskDetailCache;
  tools: boolean;
  zh: boolean;
}) {
  const key = JSON.stringify([node.nodeId, node.toolCount, node.status, node.previewText]);
  const [cached] = useState(() => cache.get(key));
  const query = useEnvironmentQuery(
    cached
      ? null
      : serverEnvironment.coreTaskNodeDetail({
          environmentId: scope.root.environmentId,
          input: {
            rootThreadId: scope.root.threadId,
            projectId: scope.projectId,
            nodeId: node.nodeId,
          },
        }),
  );
  const detail = cached ?? query.data;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain successful RPC responses in the root-scoped cache until eviction or unmount.
  useLayoutEffect(() => {
    if (detail) cache.set(key, detail);
  }, [cache, key, detail]);
  return (
    <div className="mt-2 border-t border-border pt-2">
      {detail ? (
        <>
          <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
            {taskBodyText(detail.body)}
            {detail.bodyTruncated && "…"}
          </p>
          {detail.toolTrace.length > 0 && (
            <details
              key={String(tools)}
              open={tools}
              className="mt-2 rounded border border-border/60 px-2 py-1.5 text-muted-foreground [&_summary]:cursor-pointer"
            >
              <summary>
                {zh ? "工具记录" : "Tool trace"} · {detail.toolTrace.length}
                {node.toolCount > detail.toolTrace.length && " / " + node.toolCount}
              </summary>
              {detail.toolTrace.map((t) => (
                <details key={t.id}>
                  <summary>
                    {t.type} · {t.status}
                  </summary>
                  <pre className="whitespace-pre-wrap wrap-anywhere">{taskBodyText(t.detail)}</pre>
                </details>
              ))}
            </details>
          )}
        </>
      ) : (
        (query.error ?? (query.isPending ? "…" : zh ? "原文不可用" : "Source unavailable"))
      )}
    </div>
  );
}
const NodeCard = memo(function NodeCard({
  node,
  zh,
  source,
  delivery,
  expanded,
  tools,
  onExpand,
  onJump,
  onSource,
  onEdit,
  manage,
  scope,
  cache,
  writable,
}: {
  node: CoreTaskTimelineNode;
  zh: boolean;
  source: string;
  delivery: CoreTaskTimelineNode | undefined;
  expanded: boolean;
  tools: boolean;
  onExpand: (id: string, tools: boolean) => void;
  onSource: (n: CoreTaskTimelineNode) => void;
  onJump: (n: CoreTaskTimelineNode) => void;
  onEdit: (n: CoreTaskTimelineNode) => void;
  manage: Manage;
  scope: Scope;
  cache: TaskDetailCache;
  writable: boolean;
}) {
  const { t } = useI18n();
  const comment = node.kind === "child_followup_comment";
  const repeated =
    delivery &&
    node.kind === "child_interim" &&
    node.runId &&
    delivery.runId === node.runId &&
    delivery.threadId === node.threadId &&
    delivery.previewText === node.previewText;
  const exposed = comment || node.kind === "user_request" || node.kind === "boss_delivery";
  const title = taskBodyText(node.title) || taskNodeTitle(node.previewText, "");
  const time = new Date(node.createdAt);
  const status = node.status;
  const state =
    status === "completed" ||
    status === "running" ||
    status === "waiting" ||
    status === "pending" ||
    status === "cancelled" ||
    status === "interrupted" ||
    status === "idle" ||
    status === "failed"
      ? t(`projectTasks.${status}`)
      : status;
  const toggle = () => onExpand(node.nodeId, false);
  return (
    <article
      data-causal-node={node.nodeId}
      data-user-comment={comment ? "" : undefined}
      className={`relative min-w-0 px-3 py-2 text-xs ${comment ? "border-s border-primary bg-primary/5" : "rounded-lg border border-border/70 bg-card"} ${node.kind === "task_lifecycle" ? "border-dashed bg-muted/40" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs text-muted-foreground">
        <span className="tabular-nums">#{node.seq}</span>
        <span className={exposed ? "font-semibold text-foreground" : "font-medium text-primary"}>
          {repeated
            ? (zh ? "执行记录 · 交付 #" : "Execution · Delivery #") + delivery.seq
            : names[node.kind][zh ? 0 : 1]}
        </span>
        <span>v{node.revisionNum}</span>
        {state && (
          <span
            className={
              status === "failed"
                ? "text-destructive"
                : status === "running"
                  ? "inline-flex items-center gap-1 text-primary"
                  : ""
            }
          >
            {status === "running" && <WorkerStatusRing state="running" label={state} />}
            <span aria-hidden={status === "running"}>{state}</span>
          </span>
        )}
        <span className="ms-auto inline-flex items-center gap-1">
          {Number.isFinite(time.getTime()) && (
            <time
              className="tabular-nums"
              dateTime={node.createdAt}
              aria-label={time.toLocaleString()}
            >
              {nodeTime.format(time)}
            </time>
          )}
          {writable && (
            <button
              className={subtle + " cursor-pointer leading-none"}
              type="button"
              aria-label={zh ? "管理节点" : "Manage node"}
              onClick={() => onEdit(node)}
            >
              •••
            </button>
          )}
        </span>
      </div>
      {node.quotePreview && (
        <blockquote className="my-1 border-s ps-2 text-muted-foreground wrap-anywhere">
          {taskBodyText(node.quotePreview)}
        </blockquote>
      )}
      {repeated ? null : exposed ? (
        !expanded && (
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
            {taskBodyText(node.previewText) || title}
            {Array.from(node.previewText).length === 240 && "…"}
          </p>
        )
      ) : (
        <button
          type="button"
          className="mt-1 block w-full cursor-pointer rounded text-start text-sm font-semibold hover:text-primary"
          aria-expanded={expanded}
          onClick={toggle}
        >
          <span className="line-clamp-2 wrap-anywhere">{title}</span>
        </button>
      )}
      {!!node.reusedWindow && (
        <span className="text-2xs text-primary">{zh ? "同窗复用" : "Reused chat"}</span>
      )}
      {source && (
        <button
          type="button"
          onClick={() => onSource(node)}
          disabled={!node.sourceCardId}
          className="my-1 block max-w-full truncate border-s border-dashed border-primary ps-2 text-2xs text-primary"
        >
          ⑂ {zh ? "复用 · 引自任务" : "Reused from task"} {source}{" "}
          {node.sourceRevision ? "v" + node.sourceRevision + " · " : ""}
          {taskBodyText(node.sourceTitle ?? "")}
        </button>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground [&_button]:cursor-pointer">
        <button
          type="button"
          aria-expanded={expanded}
          className="inline-flex items-center gap-0.5 rounded py-0.5 hover:text-foreground"
          onClick={toggle}
        >
          <ChevronRightIcon aria-hidden className={`size-3.5 ${expanded ? "rotate-90" : ""}`} />
          {expanded ? (zh ? "收起细节" : "Collapse details") : zh ? "展开细节" : "Expand details"}
        </button>
        {node.toolCount > 0 && (
          <button
            type="button"
            className="rounded bg-muted px-1.5 py-0.5 hover:text-foreground"
            onClick={() => onExpand(node.nodeId, true)}
          >
            {zh ? "工具" : "Tools"} {node.toolCount}
          </button>
        )}
        {node.threadId && (
          <button className={subtle} onClick={() => onJump(node)}>
            {zh ? "跳原对话 ↗" : "Open chat ↗"}
          </button>
        )}
        {writable && node.syncState === "pending_sync_to_boss" && (
          <button
            className="text-primary"
            onClick={() => void manage({ action: "sync_child_to_boss", nodeId: node.nodeId })}
          >
            {zh ? "同步此结果给主对话" : "Sync result to main chat"}
          </button>
        )}
      </div>
      {expanded && (
        <NodeDetail
          key={JSON.stringify([node.nodeId, node.toolCount, node.status, node.previewText])}
          node={node}
          scope={scope}
          cache={cache}
          tools={tools}
          zh={zh}
        />
      )}
    </article>
  );
});
function Evidence({ scope, id, zh }: { scope: Scope; id: string; zh: boolean }) {
  const [offset, setOffset] = useState(0);
  const { t } = useI18n();
  const q = useEnvironmentQuery(
    serverEnvironment.coreTaskBoard({
      environmentId: scope.root.environmentId,
      input: {
        projectId: scope.projectId,
        rootThreadId: scope.root.threadId,
        closedOffset: 0,
        activityTaskId: id,
        activityOffset: offset,
        includeDiscussions: true,
      },
    }),
  );
  const evidence = Object.entries({
    [zh ? "文件复核" : "File review"]: q.data?.activityTask?.fileReview,
    [zh ? "Token 用量" : "Token usage"]: q.data?.activity?.usage,
    [zh ? "历史摘要" : "Historical summary"]: q.data?.activityTask?.reply?.text,
  }).filter(([, v]) => v);
  return (
    <div className="text-xs">
      {q.error ??
        (q.isPending
          ? "…"
          : evidence.length
            ? evidence.map(([label, e]) => (
                <pre key={label} className="whitespace-pre-wrap wrap-anywhere">
                  {label}
                  {"\n"}
                  {typeof e === "string" ? taskBodyText(e) : JSON.stringify(e, null, 2)}
                </pre>
              ))
            : zh
              ? "暂无复核记录"
              : "No review records")}
      {!!q.data?.activity?.entries.length && (
        <details className="mt-2">
          <summary>{zh ? "原始活动记录" : "Original activity log"}</summary>
          <ol className="space-y-2 py-2">
            {q.data.activity.entries.map((entry) => (
              <li key={entry.id}>
                <span className="font-medium">{t(`projectActivity.${entry.kind}`)}</span>
                <p className="whitespace-pre-wrap wrap-anywhere">{taskBodyText(entry.text)}</p>
              </li>
            ))}
          </ol>
          <Pager
            offset={offset}
            size={CORE_TASK_ACTIVITY_PAGE_SIZE}
            total={q.data.activity.total}
            change={setOffset}
            zh={zh}
          />
        </details>
      )}
    </div>
  );
}
export function CausalTaskBoard({
  root,
  host,
  projectId,
  board,
  selected,
  offset,
  onOffset,
  onSelect,
}: Scope & {
  host: ScopedThreadRef;
  board: CoreTaskBoard;
  selected: Choice | null;
  offset: number;
  onOffset: (n: number) => void;
  onSelect: (c: Choice | null) => void;
}) {
  const { locale, t } = useI18n(),
    zh = locale === "zh-CN";
  const manage = useTaskManage({ root, projectId }),
    writable = useEnvironmentScope(root.environmentId, AuthOrchestrationOperateScope);
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn);
  const cards = board.tasks ?? [],
    task =
      board.selectedCard?.cardId === selected?.id
        ? board.selectedCard
        : cards.find((c) => c.cardId === selected?.id);
  const [scope] = useState(() => ({ root, projectId })),
    [cache] = useState(() => new TaskDetailCache());
  const navigate = useNavigate();
  const jump = useStableCallback(
    async (thread: string, cardId?: string, message?: string | null) => {
      if (thread !== root.threadId && cardId && writable)
        await manage({ action: "set_child_default_card", childThreadId: thread, cardId });
      if (thread !== host.threadId)
        useRightPanelStore
          .getState()
          .openSideChat(host, ThreadId.make(thread), root.threadId, root.environmentId);
      if (message)
        await navigate({
          to: "/$environmentId/$threadId",
          params: host,
          resetScroll: false,
          state: (state) => ({
            ...state,
            taskSource: {
              environmentId: root.environmentId,
              threadId: ThreadId.make(thread),
              messageId: MessageId.make(message),
              key: randomUUID(),
            },
          }),
        });
    },
  );
  const openCard = useStableCallback((id: string) => onSelect({ id, offset: 0 }));
  const pause = useStableCallback((threadId: ThreadId, runId: RunId) => {
    void interrupt({
      environmentId: root.environmentId,
      input: { threadId, runId, holdQueue: true },
    });
  });
  if (selected)
    return (
      <TimelineView
        key={selected.id}
        {...{
          zh,
          task,
          scope,
          cache,
          board,
          selected,
          onSelect,
          manage,
          writable,
          jump,
          offset,
          onOffset,
        }}
      />
    );
  return (
    <section className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm">
      {[false, true].map((history) => {
        const group = cards.filter((t) => closed(t) === history);
        return (
          <section key={String(history)}>
            <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
              {t(history ? "projectTimeline.historyGroup" : "projectTimeline.activeGroup")}
            </h3>
            {group.length === 0 && (
              <p className="text-xs text-muted-foreground">{zh ? "暂无任务" : "No tasks"}</p>
            )}
            <div className="space-y-2">
              {group.map((c) => {
                const claims =
                  board.pendingClaims?.filter((n) =>
                    c.members?.some((m) => m.threadId === n.threadId),
                  ) ?? [];
                return (
                  <TimelineTaskOverview
                    key={c.cardId}
                    task={c}
                    claims={claims.length}
                    zh={zh}
                    writable={writable}
                    jump={jump}
                    pause={pause}
                    onOpen={openCard}
                    manage={manage}
                    onChanged={() => onOffset(0)}
                  />
                );
              })}
            </div>
          </section>
        );
      })}
      <Pager offset={offset} size={20} total={board.taskTotal ?? 0} change={onOffset} zh={zh} />
    </section>
  );
}
function Pager({
  offset,
  size,
  total,
  change,
  zh,
}: {
  offset: number;
  size: number;
  total: number;
  change: (n: number) => void;
  zh: boolean;
}) {
  if (total <= size && !offset) return null;
  return (
    <nav className="flex items-center justify-between text-xs">
      <Button size="xs" disabled={!offset} onClick={() => change(Math.max(0, offset - size))}>
        {zh ? "上一页" : "Previous"}
      </Button>
      {offset + 1}–{Math.min(total, offset + size)} / {total}
      <Button size="xs" disabled={offset + size >= total} onClick={() => change(offset + size)}>
        {zh ? "加载更多" : "Load more"}
      </Button>
    </nav>
  );
}
function TimelineView({
  zh,
  task,
  scope,
  cache,
  board,
  selected,
  onSelect,
  manage,
  writable,
  jump,
  offset,
  onOffset,
}: {
  zh: boolean;
  task: CoreTaskIndexEntry | undefined;
  scope: Scope;
  cache: TaskDetailCache;
  board: CoreTaskBoard;
  selected: Choice;
  onSelect: (c: Choice | null) => void;
  manage: Manage;
  writable: boolean;
  offset: number;
  onOffset: (n: number) => void;
  jump: (thread: string, card?: string, message?: string | null) => Promise<void>;
}) {
  const { t } = useI18n();
  const [focus, setFocus] = useState(false),
    [open, setOpen] = useState<{ id: string; tools: boolean } | null>(null),
    [evidence, setEvidence] = useState(false),
    [edit, setEdit] = useState<CoreTaskTimelineNode | "task" | null>(null);
  const [mode, setMode] = useState<Action["action"]>("complete_task"),
    [value, setValue] = useState(""),
    [busy, setBusy] = useState(false);
  const version = selected.revision ?? null;
  const revision = version ?? task?.revisionNum;
  const nodes =
    board.nodes?.filter(
      (n) =>
        (revision === undefined || n.revisionNum === revision) && (!focus || mainline.has(n.kind)),
    ) ?? [];
  const deliveries = new Map(
    nodes
      .filter((n) => n.kind === "child_delivery" && n.assignmentId)
      .map((n) => [n.assignmentId, n]),
  );
  const expand = useStableCallback((id: string, tools: boolean) =>
    setOpen((prev) => (prev?.id === id && (!tools || prev.tools) ? null : { id, tools })),
  );
  const onJump = useStableCallback((n: CoreTaskTimelineNode) => {
    if (n.threadId)
      void jump(
        n.threadId,
        task?.members?.some((m) => m.threadId === n.threadId) ? selected.id : undefined,
        n.messageId ?? n.anchorMessageId,
      );
  });
  const onSource = useStableCallback((n: CoreTaskTimelineNode) => {
    if (n.sourceCardId)
      onSelect({
        id: n.sourceCardId,
        offset: n.sourceOffset ?? 0,
        ...(n.sourceRevision ? { revision: n.sourceRevision } : {}),
      });
  });
  const onEdit = useStableCallback((n: CoreTaskTimelineNode) => {
    setEdit(n);
    setMode("split_to_new_task");
    setValue("");
  });
  const cards = board.tasks ?? [],
    targets = cards.filter(
      (c) => c.cardId !== selected.id && (mode !== "merge_tasks" || !closed(c)),
    ),
    done = task && closed(task);
  const snapshot = board.revisions?.find((r) => r.revisionNum === version);
  const options =
    edit === "task"
      ? ([done ? "reopen_task" : "complete_task", "merge_tasks"] as const)
      : (["split_to_new_task", "move_node_to_task"] as const);
  const labels = {
    complete_task: zh ? "完成任务" : "Complete task",
    reopen_task: zh ? "重开修订" : "Reopen revision",
    merge_tasks: zh ? "合并任务" : "Merge tasks",
    split_to_new_task: zh ? "拆分出新任务" : "Split into new task",
    move_node_to_task: zh ? "改挂其他卡" : "Move to another task",
  };
  const targetMode = mode === "merge_tasks" || mode === "move_node_to_task";
  const submit = async () => {
    if (busy || !edit) return;
    setBusy(true);
    const ok = await manage({
      action: mode,
      cardId: selected.id,
      ...(edit === "task" ? {} : { nodeId: edit.nodeId }),
      ...(targetMode
        ? { targetCardId: value }
        : mode === "split_to_new_task"
          ? { title: value.trim() }
          : { reason: value.trim() }),
    }).finally(() => setBusy(false));
    if (ok) {
      setEdit(null);
      if (mode === "merge_tasks") onSelect({ id: value, offset: 0 });
      else onSelect({ id: selected.id, offset: 0 });
    }
  };
  return (
    <section className="flex min-h-0 flex-1 flex-col text-sm">
      <header className="space-y-2 border-b bg-background p-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            className={control}
            onClick={() => onSelect(null)}
            aria-label={zh ? "返回列表" : "Back to tasks"}
          >
            ←
          </button>
          <strong className="min-w-0">
            <ClippedTitle text={task ? "#" + task.number + " " + taskBodyText(task.title) : "…"} />
          </strong>
          {task && (
            <span className="ms-auto shrink-0 text-2xs text-muted-foreground">
              {t(
                version !== null || task.status === "completed"
                  ? "projectTimeline.completed"
                  : task.status === "closed"
                    ? "projectTimeline.closed"
                    : task.status === "waiting_user"
                      ? "projectTimeline.waiting"
                      : task.status === "open"
                        ? "projectTimeline.pending"
                        : "projectTimeline.active",
              )}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          <select
            aria-label={zh ? "版本" : "Version"}
            className={control}
            value={version ?? ""}
            onChange={(e) => {
              onSelect({
                id: selected.id,
                offset: 0,
                ...(e.target.value ? { revision: Number(e.target.value) } : {}),
              });
            }}
          >
            <option value="">
              {zh ? "当前" : "Current"} v{task?.revisionNum}
            </option>
            {board.revisions?.map((r) => (
              <option key={r.revisionNum} value={r.revisionNum}>
                v{r.revisionNum} {zh ? "已完成快照" : "Completed snapshot"}
              </option>
            ))}
          </select>
          <select
            aria-label={zh ? "聚焦模式" : "Focus mode"}
            className={control}
            value={focus ? "focus" : "all"}
            onChange={(e) => setFocus(e.target.value === "focus")}
          >
            <option value="all">{zh ? "全部因果过程" : "Full timeline"}</option>
            <option value="focus">{zh ? "仅主线决策与交付" : "Decisions and deliveries"}</option>
          </select>
          {task && writable && version === null && (
            <TaskStatusButton
              task={task}
              zh={zh}
              manage={manage}
              disabled={busy}
              onChanged={() => {
                setEdit(null);
                onOffset(0);
                onSelect({ id: selected.id, offset: 0 });
              }}
            />
          )}
          {writable && version === null && (
            <button
              className={control}
              onClick={() => {
                setEdit("task");
                setMode(done ? "reopen_task" : "complete_task");
                setValue("");
              }}
            >
              {zh ? "任务管理" : "Manage task"}
            </button>
          )}
        </div>
      </header>
      <div className="min-h-0 space-y-3 overflow-y-auto p-3">
        {edit && (
          <div
            role="dialog"
            aria-label={zh ? "任务操作" : "Task action"}
            className="space-y-2 rounded-lg border bg-muted/30 p-3"
          >
            <select
              className={control}
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as typeof mode);
                setValue("");
              }}
            >
              {options.map((o) => (
                <option key={o} value={o}>
                  {labels[o]}
                </option>
              ))}
            </select>
            {targetMode ? (
              <select value={value} className={control} onChange={(e) => setValue(e.target.value)}>
                <option value="">{zh ? "选择目标卡" : "Choose task"}</option>
                {targets.map((t) => (
                  <option value={t.cardId} key={t.cardId}>
                    #{t.number} {t.title}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className={control + " block w-full"}
                placeholder={
                  mode === "split_to_new_task"
                    ? zh
                      ? "新任务标题"
                      : "New task title"
                    : zh
                      ? "原因"
                      : "Reason"
                }
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            )}
            {targetMode && (
              <Pager
                offset={offset}
                size={20}
                total={board.taskTotal ?? 0}
                change={onOffset}
                zh={zh}
              />
            )}
            <div className="flex gap-2">
              <Button
                size="xs"
                disabled={
                  busy || (mode !== "complete_task" && mode !== "reopen_task" && !value.trim())
                }
                onClick={() => void submit()}
              >
                {zh ? "确认" : "Confirm"}
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setEdit(null)}>
                {zh ? "取消" : "Cancel"}
              </Button>
            </div>
          </div>
        )}
        {writable && version === null && !!board.pendingClaims?.length && (
          <details className="rounded border border-warning/40 px-2 py-1 text-xs">
            <summary className="text-warning">
              {t(
                (board.pendingClaimCount ?? board.pendingClaims.length) === 1
                  ? "projectTimeline.oneClaim"
                  : "projectTimeline.claims",
                { count: board.pendingClaimCount ?? board.pendingClaims.length },
              )}
            </summary>
            {board.pendingClaims.map((n) => (
              <ClaimActions
                key={n.nodeId}
                node={n}
                cards={cards}
                current={selected.id}
                manage={manage}
                zh={zh}
              />
            ))}
          </details>
        )}
        {snapshot && (
          <blockquote className="rounded border-s-2 border-primary bg-muted/40 p-2 text-xs">
            <b>
              v{snapshot.revisionNum} · {snapshot.completedAt.slice(0, 10)}
            </b>
            <p className="whitespace-pre-wrap wrap-anywhere">{taskBodyText(snapshot.summary)}</p>
          </blockquote>
        )}
        <DispatchBranches nodes={nodes}>
          <div className="space-y-2">
            {nodes.map((n) => (
              <NodeCard
                key={n.nodeId}
                node={n}
                delivery={deliveries.get(n.assignmentId)}
                zh={zh}
                source={
                  n.sourceNumber
                    ? "#" + n.sourceNumber
                    : n.sourceCardId || n.sourceNodeId
                      ? cards.find((c) => c.cardId === n.sourceCardId)
                        ? "#" + cards.find((c) => c.cardId === n.sourceCardId)?.number
                        : zh
                          ? "历史来源"
                          : "Earlier source"
                      : ""
                }
                expanded={open?.id === n.nodeId}
                tools={open?.id === n.nodeId && open.tools}
                onExpand={expand}
                onSource={onSource}
                onJump={onJump}
                onEdit={onEdit}
                manage={manage}
                scope={scope}
                cache={cache}
                writable={writable && version === null}
              />
            ))}
          </div>
        </DispatchBranches>
        <Pager
          offset={selected.offset}
          size={30}
          total={board.nodeTotal ?? 0}
          change={(offset) => onSelect({ ...selected, offset })}
          zh={zh}
        />
        <details
          onToggle={(e) => setEvidence(e.currentTarget.open)}
          className="border-t pt-2 text-xs text-muted-foreground"
        >
          <summary>{zh ? "证据与复核" : "Evidence and review"}</summary>
          {evidence && <Evidence scope={scope} id={selected.id} zh={zh} />}
        </details>
      </div>
    </section>
  );
}
