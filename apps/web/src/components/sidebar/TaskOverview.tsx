import type { Manage } from "./TaskClaimActions";
import { taskBodyText } from "@t3tools/shared/coreTaskText";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { WorkerStatusRing } from "../chat/ProjectWorkerLink";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isOrchestrationV2WorkActive,
  type CoreTaskIndexEntry,
  type RunId,
  type ThreadId,
  type CoreProjectTask,
  type CoreTaskActivity,
  type CoreTaskDiscussion,
  type ProjectCoordinator,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ChevronDownIcon,
  CheckIcon,
  MessagesSquareIcon,
  PencilIcon,
  RotateCcwIcon,
  FileCheck2Icon,
  ArrowUpRightIcon,
} from "lucide-react";
import { useState, type Ref } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { markdownPlainText } from "../chat/timelineMinimapItems";
import { ProjectWorkerLink } from "../chat/ProjectWorkerLink";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

type Actions = {
  onSave?: ((patch: ProjectCoordinator) => Promise<boolean>) | undefined;
  onDraft?: ((text: string) => void) | undefined;
};
export function taskProgressLabel(task: CoreProjectTask, zh: boolean, unread = false) {
  if (task.state === "closed") return zh ? "已结项" : "Closed";
  if (task.state === "snoozed") return zh ? "稍后提醒" : "Snoozed";
  if (task.executing)
    return task.latestDiscussion && isOrchestrationV2WorkActive(task.latestDiscussion.status)
      ? zh
        ? "子对话进行中"
        : "Discussing"
      : zh
        ? "进行中"
        : "In progress";
  if (task.reviewStatus === "needs_work") return zh ? "需修改" : "Changes requested";
  if (task.state === "attention") return zh ? "需要处理" : "Needs attention";
  if (task.state === "stopped") return zh ? "已中断" : "Stopped";
  if (task.reviewStatus === "pending") return zh ? "待验收" : "Awaiting review";
  if (unread) return zh ? "有新回复" : "New reply";
  if (task.state === "completed") return zh ? "已交付" : "Delivered";
  return zh ? "待继续" : "To continue";
}
function reviewDraft(task: CoreProjectTask, d: CoreTaskDiscussion, zh: boolean) {
  return zh
    ? `请验收任务「${task.title}」中「${d.title}」提交的修订。用 t3_project_memory 读取 entryId=${d.entryId}（提交版本 ${d.revision}），核对原要求和实际交付后用 t3_project_review 记录通过或需修改及理由。不要自动结项。`
    : `Review the revision from “${d.title}” for “${task.title}”. Read entryId=${d.entryId} (revision ${d.revision}) via t3_project_memory, verify the result against the requirements, and record an evidence-based verdict with t3_project_review. Leave the task open.`;
}

export function TaskDiscussion({
  discussion: d,
  host,
  task,
  onSave,
  onDraft,
  target,
}: Actions & {
  discussion: CoreTaskDiscussion;
  host: ScopedThreadRef;
  task: CoreProjectTask;
  target?: Ref<HTMLElement> | undefined;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const ongoing = isOrchestrationV2WorkActive(d.status);
  const pending = d.review === "pending";
  const submit = async () => {
    if (!onSave || !d.revision || !onDraft || busy) return;
    if (!pending) {
      setBusy(true);
      const saved = await onSave({ taskSubmissions: { [d.entryId]: d.revision } }).finally(() =>
        setBusy(false),
      );
      if (!saved) return;
    }
    onDraft(reviewDraft(task, d, zh));
    toastManager.add({
      type: "info",
      title: zh
        ? "验收请求已放入主对话，请确认发送"
        : "Review request drafted in the main chat. Send it when ready.",
    });
  };
  const canSubmit = onSave && onDraft && d.revision && task.state !== "closed" && !task.executing;
  return (
    <li
      className="relative ms-2 min-w-0 border-s border-border pb-3 ps-4"
      data-task-event="discussion"
      data-task-event-id={"comment/" + d.memberId}
    >
      <span
        aria-hidden
        className="absolute -start-1 top-4 size-[7px] rounded-full border border-primary bg-background"
      />
      <article
        tabIndex={-1}
        ref={target}
        aria-label={zh ? "子对话讨论" : "Child discussion"}
        className="space-y-2 rounded-lg border border-border/70 px-3 py-2.5 text-sm break-words focus-visible:outline-ring"
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <MessagesSquareIcon className="size-3.5" />
          {d.digest
            ? zh
              ? `讨论摘要 · ${d.digest.rounds} 轮`
              : `Discussion summary · ${d.digest.rounds} turns`
            : zh
              ? "子对话"
              : "Discussion"}
          <ProjectWorkerLink
            target={scopeThreadRef(d.environmentId ?? host.environmentId, d.threadId)}
            host={host}
            title={d.title}
            status={d.status}
            appearance="plain"
            size="compact"
            showStatus={false}
          />
          <time className="ms-auto tabular-nums" dateTime={d.at}>
            {new Date(d.at).toLocaleTimeString(locale, {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}
          </time>
        </div>
        {d.digest && (
          <div className="space-y-1.5 [overflow-wrap:anywhere]">
            {d.digest.topic && <p className="font-medium">{d.digest.topic}</p>}
            <p className="leading-relaxed">
              {d.digest.outcome || (zh ? "在原对话中查看讨论" : "See discussion in chat")}
            </p>
            {d.digest.constraint && (
              <p className="border-s-2 border-primary/45 ps-2 text-xs leading-relaxed text-muted-foreground">
                {zh ? "讨论要点" : "Key point"} · {d.digest.constraint}
              </p>
            )}
          </div>
        )}
        {(!d.digest || expanded) && (
          <>
            <p
              className={
                expanded
                  ? "whitespace-pre-wrap font-medium [overflow-wrap:anywhere]"
                  : "line-clamp-3 whitespace-pre-wrap font-medium [overflow-wrap:anywhere]"
              }
            >
              {d.question || (zh ? "继续讨论" : "Follow-up")}
            </p>
            <div className="border-s-2 border-primary/35 ps-2.5">
              <p
                className={`whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere] ${expanded ? "" : "line-clamp-3"}`}
              >
                {ongoing
                  ? zh
                    ? "正在回复…"
                    : "Replying…"
                  : (expanded ? d.reply : markdownPlainText(d.reply.slice(0, 500))) ||
                    (d.status === "completed"
                      ? zh
                        ? "已回复，打开对话查看"
                        : "Open the conversation to see the reply"
                      : zh
                        ? "本轮已中断或失败"
                        : "Stopped or failed")}
              </p>
            </div>
          </>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {(d.digest ||
            d.question.length > 80 ||
            d.question.includes("\n") ||
            d.reply.length > 80 ||
            d.reply.includes("\n")) && (
            <Button
              size="xs"
              variant="ghost-muted"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded
                ? zh
                  ? "收起"
                  : "Collapse"
                : d.digest
                  ? zh
                    ? "最近一轮"
                    : "Latest exchange"
                  : zh
                    ? "展开回复"
                    : "Show reply"}
            </Button>
          )}
          {d.review && (
            <span className="text-xs font-medium text-muted-foreground">
              {pending
                ? zh
                  ? "待验收"
                  : "Awaiting review"
                : d.review === "accepted"
                  ? zh
                    ? "修订已验收"
                    : "Revision accepted"
                  : d.review === "superseded"
                    ? zh
                      ? "已提交新版"
                      : "Superseded"
                    : zh
                      ? "修订需修改"
                      : "Changes requested"}
            </span>
          )}
          {canSubmit && !d.review && (
            <div className="ms-auto">
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void submit()}>
                <FileCheck2Icon />
                {zh ? "提交修订" : "Submit revision"}
              </Button>
            </div>
          )}
          {canSubmit && pending && (
            <>
              <Button size="xs" variant="ghost-muted" onClick={() => void submit()} disabled={busy}>
                {zh ? "起草验收请求" : "Draft review request"}
              </Button>
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => void onSave?.({ taskSubmissions: { [d.entryId]: null } })}
              >
                {zh ? "撤回提交" : "Withdraw"}
              </Button>
            </>
          )}
        </div>
      </article>
    </li>
  );
}

export function TaskOverview({
  task,
  activity,
  coordinator,
  onSave,
  onDraft,
  onDisposition,
  onDiscussion,
}: Actions & {
  task: CoreProjectTask;
  activity: CoreTaskActivity;
  coordinator: ProjectCoordinator | undefined;
  onDisposition?: ((value: "open" | "closed") => Promise<void>) | undefined;
  onDiscussion?: (() => void) | undefined;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const saved = coordinator?.taskBriefs?.[task.id];
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ goal: "", stage: "", next: "" });
  const goal = saved?.goal || task.sourceRequest?.title || task.title;
  const stage = saved?.stage || task.currentStage;
  const closed = task.state === "closed";
  const discussion = task.latestDiscussion;
  const delivery = task.latestDelivery;
  const next = task.executing
    ? zh
      ? "等待执行对话回报。"
      : "Waiting for an update."
    : task.reviewStatus === "needs_work"
      ? zh
        ? "根据验收意见继续修改。"
        : "Revise using the review feedback."
      : task.reviewStatus === "pending"
        ? zh
          ? "核对本轮交付，完成验收。"
          : "Review the latest delivery."
        : saved?.next ||
          (task.state === "attention" || task.state === "stopped"
            ? zh
              ? "查看中断原因，决定如何继续。"
              : "Check the last attempt before continuing."
            : discussion && discussion.at >= task.updatedAt
              ? zh
                ? "继续讨论，或提交这轮修订供验收。"
                : "Continue the discussion or submit this revision."
              : zh
                ? "继续推进下一阶段，或确认结项。"
                : "Continue to the next stage or close this task.");
  const background = coordinator?.instructions?.trim();
  const confirm = async () => {
    if (!onSave || busy) return;
    setBusy(true);
    const saved = await onSave({
      taskBriefs: {
        [task.id]: {
          goal: draft.goal.trim(),
          stage: draft.stage.trim(),
          next: draft.next.trim(),
        },
      },
    }).finally(() => setBusy(false));
    if (saved) setEditing(false);
  };
  const records = activity.evidence ?? [];
  const commands = records.reduce((n, r) => n + r.commands, 0);
  const searches = records.reduce((n, r) => n + r.searches, 0);
  const files = [...new Set(records.flatMap((r) => r.files))];
  return (
    <div className="mt-2 min-w-0 space-y-1.5 rounded-lg bg-muted/45 px-2.5 py-2 text-sm [overflow-wrap:anywhere]">
      {editing ? (
        <div className="space-y-2">
          <label className="block text-xs">
            {zh ? "任务目标" : "Task goal"}
            <Textarea
              size="sm"
              rows={2}
              aria-label={zh ? "任务目标" : "Task goal"}
              maxLength={600}
              value={draft.goal}
              onChange={(e) => setDraft({ ...draft, goal: e.target.value })}
            />
          </label>
          <label className="block text-xs">
            {zh ? "当前阶段" : "Current stage"}
            <Input
              aria-label={zh ? "当前阶段" : "Current stage"}
              maxLength={120}
              value={draft.stage}
              onChange={(e) => setDraft({ ...draft, stage: e.target.value })}
            />
          </label>
          <label className="block text-xs">
            {zh ? "下一步" : "Next step"}
            <Textarea
              rows={2}
              size="sm"
              aria-label={zh ? "下一步" : "Next step"}
              maxLength={600}
              value={draft.next}
              onChange={(e) => setDraft({ ...draft, next: e.target.value })}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            {coordinator?.memoryAutoRecall === false
              ? zh
                ? "自动回忆已关闭。仅保存在任务卡。"
                : "Automatic recall is off. Saved on this card only."
              : zh
                ? "保存后，同一任务的执行者会在下一轮收到这些内容。"
                : "Workers on this task will receive this brief on their next turn."}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button size="xs" disabled={busy} onClick={() => void confirm()}>
              {zh ? "保存任务说明" : "Save brief"}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {closed ? (zh ? "最后阶段" : "Last stage") : zh ? "当前阶段" : "Current stage"}
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">
              {stage || (zh ? "未指定" : "Not set")}
            </span>
            {onSave && (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={zh ? "编辑任务说明" : "Edit task brief"}
                onClick={() => {
                  setDraft({
                    goal: goal.slice(0, 600),
                    stage: (stage ?? "").slice(0, 120),
                    next: saved?.next ?? "",
                  });
                  setEditing(true);
                }}
              >
                <PencilIcon />
              </Button>
            )}
            {onDisposition && !task.executing && (
              <Button
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void onDisposition(closed ? "open" : "closed").finally(() => setBusy(false));
                }}
              >
                {closed ? <RotateCcwIcon /> : <CheckIcon />}
                {closed ? (zh ? "重新打开" : "Reopen") : zh ? "确认结项" : "Close task"}
              </Button>
            )}
          </div>
          {task.reviewStatus === "accepted" && !closed && (
            <div className="flex items-center gap-1.5 text-xs font-medium text-success">
              <CheckIcon className="size-3.5" />
              {zh ? "本轮交付已验收" : "This delivery has been accepted"}
            </div>
          )}
          {delivery && (
            <details className="group/result min-w-0">
              <summary className="flex cursor-pointer list-none items-baseline gap-2 text-start text-xs leading-5 [&::-webkit-details-marker]:hidden">
                <span className="shrink-0 font-medium text-muted-foreground">
                  {zh ? "最近交付" : "Last delivery"}
                </span>
                <span className="min-w-0 flex-1 line-clamp-2 group-open/result:line-clamp-none">
                  {markdownPlainText(delivery.text)}
                </span>
                <ChevronDownIcon className="size-3 shrink-0 self-center text-muted-foreground group-open/result:rotate-180" />
              </summary>
            </details>
          )}
          {discussion && (
            <button
              type="button"
              disabled={!onDiscussion}
              onClick={onDiscussion}
              className="flex w-full min-w-0 items-center gap-1.5 rounded-md bg-accent/55 px-2.5 py-2 text-start text-xs hover:bg-accent focus-visible:outline-ring"
            >
              <MessagesSquareIcon className="size-3.5 shrink-0 text-primary" />
              <span className="shrink-0 font-medium">{zh ? "最近讨论" : "Latest discussion"}</span>
              <span className="min-w-0 flex-1 truncate">
                {isOrchestrationV2WorkActive(discussion.status)
                  ? zh
                    ? "正在回复…"
                    : "Replying…"
                  : zh
                    ? `共 ${task.discussionCount} 轮 · 查看进展`
                    : `${task.discussionCount} turns · View progress`}
              </span>
              <time
                dateTime={discussion.at}
                className="shrink-0 tabular-nums text-muted-foreground"
              >
                {new Date(discussion.at).toLocaleString(locale, {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                })}
              </time>
              <ArrowUpRightIcon className="size-3 shrink-0" />
            </button>
          )}
          {!closed && (
            <div className="flex flex-wrap items-baseline gap-2 text-xs">
              <span className="text-xs font-medium text-primary">
                {zh ? "下一步" : "Next step"}
              </span>
              <span className="min-w-32 flex-1 whitespace-pre-wrap">{next}</span>
              {task.pendingSubmission && onDraft && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onDraft(reviewDraft(task, task.pendingSubmission!, zh))}
                >
                  {zh ? "起草验收请求" : "Draft review request"}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      <details className="group/brief text-xs text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
          <ChevronDownIcon className="size-3 -rotate-90 group-open/brief:rotate-0" />
          {zh ? "任务背景与执行记录" : "Brief and execution history"}
        </summary>
        <div className="mt-2 space-y-2 ps-4 leading-relaxed">
          <div className="whitespace-pre-wrap text-foreground">
            {zh ? "目标" : "Goal"} · {goal}
          </div>
          {closed && saved?.next && (
            <div>
              {zh ? "下一步" : "Next step"} · {saved.next}
            </div>
          )}
          <div className="whitespace-pre-wrap">
            {background ||
              (zh
                ? "暂未填写项目要求。可在项目设置中补充长期背景。"
                : "Add standing instructions in project settings.")}
          </div>
          <div>
            {zh
              ? `已完成命令 ${commands} 次 · 检索 ${searches} 次 · 子对话讨论 ${task.discussionCount ?? 0} 轮`
              : `${commands} successful commands · ${searches} searches · ${task.discussionCount ?? 0} discussions`}
          </div>
          {files.length > 0 && (
            <p>
              {zh ? "执行中修改的文件" : "Files changed"} · {files.slice(0, 10).join("、")}
            </p>
          )}
          {activity.dispatches?.map((d) => (
            <details key={d.memberId}>
              <summary className="cursor-pointer">
                {zh ? "派工原文" : "Assignment"} ·{" "}
                {activity.members.find((m) => m.id === d.memberId)?.threadTitle ||
                  d.text.slice(0, 42)}
              </summary>
              <p className="mt-1 whitespace-pre-wrap text-foreground">{d.text}</p>
            </details>
          ))}
        </div>
      </details>
    </div>
  );
}
export function ClippedTitle({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="block min-w-0 truncate" />}>{text}</TooltipTrigger>
      <TooltipPopup>{text}</TooltipPopup>
    </Tooltip>
  );
}

export function TaskStatusButton({
  task,
  zh,
  manage,
  compact = false,
  onChanged,
  disabled = false,
}: {
  task: CoreTaskIndexEntry;
  zh: boolean;
  manage: Manage;
  compact?: boolean;
  onChanged: () => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const done = task.status === "completed" || task.status === "closed";
  const label = done ? (zh ? "重开任务" : "Reopen task") : zh ? "标记完成" : "Mark complete";
  return (
    <Button
      size="xs"
      variant={compact ? "outline" : "default"}
      aria-label={label}
      title={done ? label + " · v" + (task.revisionNum + 1) : label}
      disabled={busy || disabled}
      onClick={async (event) => {
        event.stopPropagation();
        if (busy) return;
        setBusy(true);
        try {
          const ok = await manage({
            action: done ? "reopen_task" : "complete_task",
            cardId: task.cardId,
          });
          if (ok) onChanged();
        } finally {
          setBusy(false);
        }
      }}
    >
      {done ? <RotateCcwIcon /> : <CheckIcon />}
      {compact ? (done ? (zh ? "重开" : "Reopen") : zh ? "完成" : "Complete") : label}
    </Button>
  );
}

export function TimelineTaskOverview({
  manage,
  onChanged,
  task: c,
  zh,
  claims,
  writable,
  onOpen,
  jump,
  pause,
}: {
  task: CoreTaskIndexEntry;
  zh: boolean;
  claims: number;
  manage: Manage;
  onChanged: () => void;
  writable: boolean;
  onOpen: (id: string) => void;
  jump: (thread: string, cardId: string) => Promise<void>;
  pause: (threadId: ThreadId, runId: RunId) => void;
}) {
  return (
    <article
      data-task-card={c.cardId}
      className="relative min-w-0 cursor-pointer rounded-lg border border-border bg-card px-3 py-3 transition-colors hover:border-primary/60 hover:bg-accent/65 focus-within:border-primary has-[button[data-task-opener]:active]:border-primary has-[button[data-task-opener]:active]:bg-primary/20 has-[button[data-task-opener]:active]:transition-none"
    >
      <div className="flex min-w-0 items-start gap-2">
        <button
          type="button"
          data-task-opener={c.cardId}
          className="flex w-full min-w-0 cursor-pointer items-start gap-2 text-start after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          onClick={() => onOpen(c.cardId)}
        >
          <span className="mt-0.5 shrink-0 text-xs text-muted-foreground tabular-nums">
            #{c.number}
          </span>
          <strong className="line-clamp-2 min-w-0 text-base leading-snug wrap-anywhere">
            {taskBodyText(c.title) || c.title}
          </strong>
          <span className="ms-auto shrink-0 rounded bg-muted px-1.5 text-2xs">
            v{c.revisionNum}
            {c.revisionNum > 1 && (zh ? " 修订" : " revision")}
          </span>
        </button>
        {writable && (
          <div className="relative z-10 shrink-0">
            <TaskStatusButton task={c} zh={zh} manage={manage} compact onChanged={onChanged} />
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
        {c.members?.map((m) => (
          <span
            key={m.threadId}
            className="relative z-10 inline-flex min-w-0 max-w-full items-center rounded-full border bg-background text-2xs"
          >
            <button
              aria-label={m.title}
              type="button"
              className="flex min-w-0 cursor-pointer items-center gap-1 rounded-full px-2 py-1 hover:bg-accent active:bg-primary/15"
              onClick={(e) => {
                e.stopPropagation();
                void jump(m.threadId, c.cardId);
              }}
            >
              <WorkerStatusRing state={m.status} label={m.status} />
              <ClippedTitle text={m.title} />
            </button>
            {m.activeRunId && writable && (
              <button
                aria-label={zh ? "暂停" : "Pause"}
                type="button"
                className="cursor-pointer rounded-full px-1.5 py-1 hover:bg-accent active:bg-primary/15"
                onClick={(e) => {
                  e.stopPropagation();
                  pause(m.threadId, m.activeRunId!);
                }}
              >
                Ⅱ
              </button>
            )}
          </span>
        ))}
        {(c.pendingCount ?? claims) > 0 && (
          <button
            className="relative z-10 cursor-pointer rounded bg-warning/15 px-2 text-2xs text-warning"
            onClick={() => onOpen(c.cardId)}
          >
            {c.pendingCount ?? claims} {zh ? "条直聊待认领" : "unclaimed"}
          </button>
        )}
      </div>
    </article>
  );
}
