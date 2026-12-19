import { ReadableTimeline } from "./ReadableTimeline";
import { taskBodyText } from "@t3tools/shared/coreTaskText";
import { TaskDetailCache } from "./taskDetailCache";
import { ClaimActions, useTaskManage, control, type Scope, type Manage } from "./TaskClaimActions";
import { useNavigate } from "@tanstack/react-router";
import { randomUUID } from "../../lib/utils";
import {
  TaskDiscussion,
  TaskStatusButton,
  TimelineTaskOverview,
  ClippedTitle,
} from "./TaskOverview";
import { ClockIcon, EllipsisIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  AuthOrchestrationOperateScope,
  isOrchestrationV2WorkActive,
  type ProjectCoordinator,
  CORE_TASK_ACTIVITY_PAGE_SIZE,
  ThreadId,
  type RunId,
  MessageId,
  type CoreTaskBoard,
  type CoreTaskIndexEntry,
  type CoreTaskTimelineNode,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useStableCallback } from "../../hooks/useStableCallback";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentQuery } from "../../state/query";
import { useRightPanelStore } from "../../rightPanelStore";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { threadEnvironment } from "../../state/threads";
import { Button } from "../ui/button";

type Choice = { id: string; offset: number; revision?: number };
type ReviewActions = {
  onSave?: ((patch: ProjectCoordinator) => Promise<boolean>) | undefined;
  onDraft?: ((text: string) => void) | undefined;
};
type BoardActions = ReviewActions & {
  onDisposition?:
    | ((
        task: CoreTaskIndexEntry,
        value: NonNullable<ProjectCoordinator["taskDispositions"]>[string],
      ) => Promise<void>)
    | undefined;
};
const closed = (task: CoreTaskIndexEntry) => ["closed", "completed"].includes(task.status);
function TaskOptions({
  task,
  onDisposition,
}: Pick<BoardActions, "onDisposition"> & { task: CoreTaskIndexEntry }) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const running = task.members?.some((m) => isOrchestrationV2WorkActive(m.status));
  if (!onDisposition || !task.dispositionKey || (closed(task) && running)) return null;
  const later = task.status === "snoozed";
  const apply = async (value: NonNullable<ProjectCoordinator["taskDispositions"]>[string]) => {
    if (busy) return;
    setBusy(true);
    await onDisposition(task, value).finally(() => setBusy(false));
  };
  return (
    <div className="relative z-10 shrink-0">
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={busy}
              aria-label={locale === "zh-CN" ? "更多任务操作" : "More task actions"}
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          {!closed(task) && (
            <MenuItem
              onClick={() => void apply({ snoozedUntil: later ? 0 : Date.now() + 3_600_000 })}
            >
              {later ? <RotateCcwIcon /> : <ClockIcon />}
              {t(later ? "projectTasks.restore" : "projectTasks.later")}
            </MenuItem>
          )}
          {!running && (
            <MenuItem variant="destructive" onClick={() => void apply("deleted")}>
              <Trash2Icon />
              {t("projectTasks.delete")}
            </MenuItem>
          )}
        </MenuPopup>
      </Menu>
    </div>
  );
}
function Evidence({
  scope,
  id,
  zh,
  host,
  onDraft,
  onSave,
}: ReviewActions & { scope: Scope; id: string; zh: boolean; host: ScopedThreadRef }) {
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
  const reviewTask =
    q.data?.activityTask ??
    q.data?.open.find((task) => task.id === id) ??
    q.data?.closed.find((task) => task.id === id);
  const discussions =
    q.data?.activity?.entries.flatMap((e) => (e.discussion ? [e.discussion] : [])) ?? [];
  const evidence = Object.entries({
    [zh ? "文件复核" : "File review"]: reviewTask?.fileReview,
    [zh ? "Token 用量" : "Token usage"]: q.data?.activity?.usage,
    [zh ? "历史摘要" : "Historical summary"]: reviewTask?.reply?.text,
  }).filter(([, v]) => v);
  return (
    <div className="text-xs">
      {reviewTask && discussions.length > 0 && (
        <ul className="my-2 space-y-2">
          {discussions.map((d) => (
            <TaskDiscussion
              key={d.memberId}
              discussion={d}
              task={reviewTask}
              host={host}
              onDraft={
                reviewTask.rootThreadId && reviewTask.rootThreadId !== scope.root.threadId
                  ? undefined
                  : onDraft
              }
              onSave={onSave}
            />
          ))}
        </ul>
      )}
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
            : discussions.length
              ? null
              : zh
                ? "暂无复核记录"
                : "No review records")}
      {q.data?.activity && q.data.activity.entries.length > discussions.length && (
        <details className="mt-2">
          <summary>{zh ? "原始活动记录" : "Original activity log"}</summary>
          <ol className="space-y-2 py-2">
            {q.data.activity.entries
              .filter((entry) => !entry.discussion)
              .map((entry) => (
                <li key={entry.id}>
                  <span className="font-medium">{t(`projectActivity.${entry.kind}`)}</span>
                  <p className="whitespace-pre-wrap wrap-anywhere">{taskBodyText(entry.text)}</p>
                </li>
              ))}
          </ol>
        </details>
      )}
      {q.data?.activity && (
        <Pager
          offset={offset}
          size={CORE_TASK_ACTIVITY_PAGE_SIZE}
          total={q.data.activity.total}
          change={setOffset}
          zh={zh}
        />
      )}
    </div>
  );
}
export function CausalTaskBoard({
  onDisposition,
  onDraft,
  onSave,
  root,
  host,
  projectId,
  board,
  selected,
  offset,
  onOffset,
  onSelect,
}: Scope &
  BoardActions & {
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
          host,
          onDisposition,
          onSave,
          onDraft,
          scope,
          cache,
          board,
          selected,
          onSelect,
          manage,
          writable,
          jump,
          onOffset,
        }}
      />
    );
  return (
    <section className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm">
      {(["active", "snoozed", "history"] as const).map((kind) => {
        const group = cards.filter(
          (task) =>
            (closed(task) ? "history" : task.status === "snoozed" ? "snoozed" : "active") === kind,
        );
        if (kind === "snoozed" && !group.length) return null;
        return (
          <section key={kind} data-task-section={kind}>
            <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
              {t(
                kind === "snoozed"
                  ? "projectTasks.snoozed"
                  : kind === "history"
                    ? "projectTimeline.historyGroup"
                    : "projectTimeline.activeGroup",
              )}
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
                    actions={<TaskOptions task={c} onDisposition={onDisposition} />}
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
  host,
  onDisposition,
  onDraft,
  onSave,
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
  onOffset,
}: BoardActions & {
  host: ScopedThreadRef;
  zh: boolean;
  task: CoreTaskIndexEntry | undefined;
  scope: Scope;
  cache: TaskDetailCache;
  board: CoreTaskBoard;
  selected: Choice;
  onSelect: (c: Choice | null) => void;
  manage: Manage;
  writable: boolean;
  onOffset: (n: number) => void;
  jump: (thread: string, card?: string, message?: string | null) => Promise<void>;
}) {
  const { t } = useI18n();
  const [focus, setFocus] = useState(false),
    [evidence, setEvidence] = useState(false);
  const version = selected.revision ?? null;
  const revision = version ?? task?.revisionNum;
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
  const cards = board.tasks ?? [];
  const snapshot = board.revisions?.find((r) => r.revisionNum === version);
  return (
    <section className="flex min-h-0 flex-1 flex-col text-sm">
      <header data-task-titlebar="" className="space-y-2 border-b bg-background p-3">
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
                version === null && task.status === "snoozed"
                  ? "projectTasks.snoozed"
                  : version !== null || task.status === "completed"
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
          {task && version === null && <TaskOptions task={task} onDisposition={onDisposition} />}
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
              onChanged={() => {
                onOffset(0);
                onSelect({ id: selected.id, offset: 0 });
              }}
            />
          )}
        </div>
      </header>
      <div className="min-h-0 space-y-3 overflow-y-auto p-3">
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
        <ReadableTimeline
          key={JSON.stringify([revision, selected.offset])}
          nodes={board.nodes}
          revision={revision}
          task={task}
          cards={cards}
          focus={focus}
          zh={zh}
          scope={scope}
          cache={cache}
          onJump={onJump}
          onSource={onSource}
        />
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
          {evidence && (
            <Evidence
              scope={scope}
              id={selected.id}
              zh={zh}
              host={host}
              onSave={version === null ? onSave : undefined}
              onDraft={onDraft}
            />
          )}
        </details>
      </div>
    </section>
  );
}
