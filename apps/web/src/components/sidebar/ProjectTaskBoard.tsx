import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { CausalTaskBoard } from "./CausalTaskBoard";
import { useProjectTaskBoard } from "./useProjectTaskBoard";
import { Alert, AlertTitle, AlertDescription, AlertAction } from "../ui/alert";
import { useRightPanelStore, type ThreadRightPanelState } from "../../rightPanelStore";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  AuthSettingsWriteScope,
  type ResponseContextRecord,
  type CoreProjectTask,
  type CoreTaskBoard,
  type ProjectCoordinator,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleMinusIcon,
  CircleAlertIcon,
  ClockIcon,
  ListChecksIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { groupBy } from "effect/Array";
import { useRef, useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import * as Schema from "effect/Schema";
import { taskProgressLabel } from "./TaskOverview";
import { captureAssistantMessageOpening } from "../../lib/assistantTextSelection";
import { responseContextRecord } from "../../lib/composerContextRecords";
import { useI18n } from "../../i18n/WebI18nContext";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { ProjectTaskActivityView } from "./ProjectTaskActivity";

const loadingTimeline: CoreTaskBoard = {
  open: [],
  closed: [],
  closedTotal: 0,
  nextWakeAt: null,
  tasks: [],
};
const seenSchema = Schema.Record(Schema.String, Schema.String);
type Disposition = NonNullable<ProjectCoordinator["taskDispositions"]>[string];
type Reply = ((record: ResponseContextRecord) => boolean) | undefined;
const boardGroups = [
  "attention",
  "needs_work",
  "active",
  "awaitingReview",
  "open",
  "snoozed",
  "closed",
] as const;
type BoardGroup = (typeof boardGroups)[number];
const stateIcon = {
  active: [CircleDotIcon, "text-warning"],
  attention: [CircleAlertIcon, "text-destructive"],
  open: [CircleDotIcon, "text-muted-foreground"],
  snoozed: [ClockIcon, "text-muted-foreground"],
  completed: [CircleCheckIcon, "text-success"],
  closed: [CircleCheckIcon, "text-muted-foreground"],
  stopped: [CircleMinusIcon, "text-muted-foreground"],
} as const;

function displayTaskState(task: CoreProjectTask) {
  if (task.state === "open" && task.reviewStatus === "accepted") return "open";
  return task.reviewStatus === "pending" ? "awaitingReview" : (task.reviewStatus ?? task.state);
}

function continueTask(task: CoreProjectTask, host: ScopedThreadRef, onReply: NonNullable<Reply>) {
  if (!task.reply) return;
  const opening = captureAssistantMessageOpening(null, task.reply.text);
  if (opening)
    onReply(
      responseContextRecord({
        citation: {
          version: 1,
          ...host,
          ...(task.rootThreadId ? { threadId: task.rootThreadId } : {}),
          messageId: task.reply.messageId,
          ...opening,
        },
        itemId: task.reply.itemId,
        subagents: task.members.flatMap((m) =>
          m.threadId
            ? [
                {
                  threadId: m.threadId,
                  title: m.title,
                  ...(m.environmentId ? { environmentId: m.environmentId } : {}),
                },
              ]
            : [],
        ),
      }),
    );
}

function TaskRow({
  task,
  writable,
  change,
  onActivity,
  unread,
}: {
  unread: boolean;
  task: CoreProjectTask;
  writable: boolean;
  change: (id: string, disposition: Disposition) => Promise<unknown>;
  onActivity: () => void;
}) {
  const { t, locale } = useI18n();
  const [saving, setSaving] = useState(false);
  const [Icon, tone] = stateIcon[task.state];
  const closed = task.state === "closed" || task.state === "completed" || task.state === "stopped";
  const later = task.state === "snoozed";
  const act = (disposition: Disposition) => {
    if (saving) return;
    setSaving(true);
    return change(task.revision, disposition).finally(() => setSaving(false));
  };
  const label = task.title || t("projectTasks.untitled");
  return (
    <li
      data-project-task={task.id}
      data-task-state={task.state}
      className="group/task [contain-intrinsic-block-size:auto_2rem] [content-visibility:auto]"
    >
      <div className="relative flex min-h-8 items-center gap-1 rounded-md px-1.5 hover:bg-accent/60 focus-within:bg-accent/60">
        <button
          type="button"
          data-task-opener={task.id}
          onClick={onActivity}
          className="flex min-w-0 flex-1 items-center gap-2 rounded py-1 text-start text-sm after:absolute after:inset-0"
        >
          <Icon
            aria-label={t(`projectTasks.${displayTaskState(task)}`)}
            className={`size-3.5 shrink-0 ${tone}`}
          />
          {task.number !== null && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              #{task.number}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate">{label}</span>
            {task.discussionCount !== undefined && (
              <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                {unread && (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-primary"
                    aria-label={locale === "zh-CN" ? "未读回复" : "Unread reply"}
                  />
                )}
                <span className="shrink-0">
                  {taskProgressLabel(task, locale === "zh-CN", unread)}
                </span>
                <span className="truncate">
                  {task.latestDiscussion?.at === task.updatedAt
                    ? [
                        task.currentStage,
                        locale === "zh-CN"
                          ? `讨论 ${task.discussionCount} 轮`
                          : `${task.discussionCount} discussion turns`,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : task.currentStage}
                </span>
              </span>
            )}
          </span>
          {!!task.fileReview?.changes.length && (
            <span className="shrink-0 text-2xs text-warning">
              {locale === "zh-CN" ? "需复验" : "Review files"}
            </span>
          )}
          {task.members.length > 1 && (
            <span
              className="shrink-0 text-2xs text-muted-foreground"
              aria-label={t("projectTasks.memberCount", { count: task.members.length })}
            >
              ×{task.members.length}
            </span>
          )}
        </button>
        <div className="grid shrink-0 items-center justify-items-end">
          <time
            dateTime={task.updatedAt}
            aria-label={new Date(task.updatedAt).toLocaleString()}
            className={`col-start-1 row-start-1 px-1 text-2xs text-muted-foreground tabular-nums ${writable ? "group-hover/task:invisible group-focus-within/task:invisible pointer-coarse:invisible" : ""}`}
          >
            <RelativeTime timestamp={task.updatedAt} />
          </time>
          {writable && (
            <div className="invisible relative col-start-1 row-start-1 flex items-center group-hover/task:visible group-focus-within/task:visible pointer-coarse:visible">
              {closed || later ? (
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  disabled={saving}
                  aria-label={t(later ? "projectTasks.restore" : "projectTasks.reopen")}
                  title={t(later ? "projectTasks.restore" : "projectTasks.reopen")}
                  onClick={() => void act("open")}
                >
                  <RotateCcwIcon />
                </Button>
              ) : (
                <>
                  {!task.executing && (
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      disabled={saving}
                      aria-label={t("projectTasks.close")}
                      title={t("projectTasks.close")}
                      onClick={() => void act("closed")}
                    >
                      <CheckIcon />
                    </Button>
                  )}
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    disabled={saving}
                    aria-label={t("projectTasks.later")}
                    title={t("projectTasks.later")}
                    onClick={() => void act({ snoozedUntil: Date.now() + 3_600_000 })}
                  >
                    <ClockIcon />
                  </Button>
                </>
              )}
              {!task.executing && (
                <Button
                  variant="ghost-destructive"
                  size="icon-xs"
                  disabled={saving}
                  aria-label={t("projectTasks.delete")}
                  title={t("projectTasks.delete")}
                  onClick={() => void act("deleted")}
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

export default function ProjectTaskBoard({
  active = true,
  root,
  host,
  projectId,
  onReply,
  onDraft,
}: {
  active?: boolean;
  onReply?: Reply;
  onDraft?: ((prompt: string) => void) | undefined;
  root: ScopedThreadRef;
  host: ScopedThreadRef;
  projectId: ProjectId;
}) {
  const { t, locale } = useI18n();
  const { environmentId } = root;
  const [offset, setOffset] = useState(0);
  const selected = useRightPanelStore(
    (state) => state.byThreadKey[scopedThreadKey(host)]?.taskActivity,
  );
  const setSelected = (activity: ThreadRightPanelState["taskActivity"]) =>
    useRightPanelStore.getState().openProjectView(host, "tasks", activity);
  const { enabled, query } = useProjectTaskBoard(root, projectId, offset, selected, true, active);
  const refreshOverview = useAtomRefresh(
    serverEnvironment.coreTaskBoard({
      environmentId,
      input: { projectId, rootThreadId: root.threadId, closedOffset: 0, includeDiscussions: true },
    }),
  );
  const { refresh } = query;
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const boardScopeKey = `${environmentId}:${projectId}:${root.threadId}`;
  const [seen, markSeen] = useLocalStorage("core.task.seen:" + boardScopeKey, {}, seenSchema);
  const coordinator = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.settings.projectCoordinators[projectId],
  );
  const save = async (patch: ProjectCoordinator) => {
    const res = await update({
      environmentId,
      input: { patch: { projectCoordinators: { [projectId]: patch } } },
    });
    if (res._tag !== "Success") return false;
    refreshOverview();
    refresh();
    return true;
  };
  const [sectionChoice, setSectionChoice] = useState<{
    scope: string;
    group: BoardGroup | null;
  } | null>(null);
  const returnFocus = useRef<{ scope: string; taskId: string | null } | null>(null);
  const restoreBoardFocus = (node: HTMLElement | null) => {
    if (!node || !returnFocus.current) return;
    const request = returnFocus.current;
    returnFocus.current = null;
    if (request.scope !== boardScopeKey) return;
    const row = request.taskId
      ? node.querySelector<HTMLButtonElement>(`[data-task-opener="${CSS.escape(request.taskId)}"]`)
      : null;
    (row ?? node).focus();
  };
  const returnToBoard = (taskId: string | null, focus = true) => {
    returnFocus.current = focus ? { scope: boardScopeKey, taskId } : null;
    setSelected(null);
  };
  const pageKey = JSON.stringify([offset, selected]);
  const [retainedBoard, setRetainedBoard] = useState<{
    scope: string;
    pageKey: string;
    activityOffset: number;
    data: NonNullable<typeof query.data>;
  } | null>(null);
  if (
    query.data &&
    (retainedBoard?.scope !== boardScopeKey ||
      retainedBoard.pageKey !== pageKey ||
      retainedBoard.data !== query.data)
  ) {
    setRetainedBoard({
      scope: boardScopeKey,
      pageKey,
      activityOffset: selected?.offset ?? 0,
      data: query.data,
    });
  }
  const board =
    query.data ??
    (retainedBoard?.scope === boardScopeKey
      ? retainedBoard.data.tasks && retainedBoard.pageKey !== pageKey
        ? loadingTimeline
        : retainedBoard.data
      : undefined);
  const change = (id: string, value: Disposition) =>
    update({
      environmentId,
      input: {
        patch: { projectCoordinators: { [projectId]: { taskDispositions: { [id]: value } } } },
      },
    }).then((result) => {
      if (result._tag !== "Success") return result;
      if (selected || offset !== 0) refreshOverview();
      if (
        value === "deleted" &&
        offset > 0 &&
        board?.closed.length === 1 &&
        board.closed[0]?.revision === id
      ) {
        setOffset(Math.max(0, offset - 20));
      } else {
        refresh();
      }
      return result;
    });
  if (!enabled)
    return <p className="p-4 text-xs text-muted-foreground">{t("projectTasks.unsupported")}</p>;
  if (query.error)
    return (
      <div className="p-3">
        <Alert variant="error" controlAlignment="first-line">
          <CircleAlertIcon aria-hidden />
          <AlertTitle>{t("projectTasks.loadError")}</AlertTitle>
          <AlertDescription>{query.error}</AlertDescription>
          <AlertAction>
            <Button size="xs" variant="ghost" onClick={refresh}>
              {t("projectTasks.retry")}
            </Button>
          </AlertAction>
        </Alert>
      </div>
    );
  if (!board)
    return (
      <p role="status" className="p-4 text-xs text-muted-foreground">
        {t("projectTasks.loading")}
      </p>
    );
  if (board.tasks)
    return (
      <CausalTaskBoard
        key={boardScopeKey}
        root={root}
        host={host}
        projectId={projectId}
        board={board}
        selected={selected ?? null}
        onDraft={onDraft}
        onSave={writable ? save : undefined}
        onDisposition={
          writable
            ? async (task, value) => {
                if (!task.dispositionKey) return;
                const result = await change(task.dispositionKey, value);
                if (result._tag !== "Success" || value !== "deleted") return;
                const current = useRightPanelStore.getState().byThreadKey[scopedThreadKey(host)];
                if (
                  current?.isOpen &&
                  current.activeSurfaceId === "project:tasks" &&
                  current.taskActivity?.id === task.cardId
                )
                  setSelected(null);
                if (board.tasks?.length === 1 && offset > 0) setOffset(Math.max(0, offset - 20));
              }
            : undefined
        }
        offset={offset}
        onOffset={setOffset}
        onSelect={setSelected}
      />
    );
  if (selected) {
    const selectedTask =
      board.activityTask?.id === selected.id
        ? board.activityTask
        : [...board.open, ...board.closed].find((task) => task.id === selected.id);
    return (
      <ProjectTaskActivityView
        key={`${boardScopeKey}:${selected.id}`}
        state={selectedTask && displayTaskState(selectedTask)}
        task={selectedTask}
        coordinator={coordinator}
        onSave={writable ? save : undefined}
        onDisposition={
          writable && selectedTask && !selectedTask.executing
            ? async (value) => {
                await change(selectedTask.revision, value);
              }
            : undefined
        }
        activity={board.activity?.taskId === selected.id ? board.activity : null}
        fileReview={selectedTask?.fileReview}
        onDraft={
          selectedTask &&
          !selectedTask.executing &&
          (!selectedTask.rootThreadId || selectedTask.rootThreadId === root.threadId)
            ? onDraft
            : undefined
        }
        host={host}
        projectId={projectId}
        offset={query.data ? selected.offset : (retainedBoard?.activityOffset ?? 0)}
        onContinue={
          onReply && selectedTask?.reply
            ? () => continueTask(selectedTask, host, onReply)
            : selectedTask &&
                onDraft &&
                !selectedTask.executing &&
                selectedTask.rootThreadId === root.threadId
              ? () =>
                  onDraft(
                    (locale === "zh-CN" ? "继续任务" : "Continue task") +
                      "「" +
                      selectedTask.title +
                      "」 (" +
                      selectedTask.id +
                      ") " +
                      (coordinator?.taskBriefs?.[selectedTask.id]?.next ?? ""),
                  )
              : undefined
        }
        onPage={(page) => setSelected({ id: selected.id, offset: page })}
        onBack={() => returnToBoard(selectedTask?.id ?? null)}
        {...(writable && selectedTask && !selectedTask.executing
          ? {
              onDelete: async () => {
                const origin = document.activeElement;
                const result = await change(selectedTask.revision, "deleted");
                const current = useRightPanelStore.getState().byThreadKey[scopedThreadKey(host)];
                if (
                  result._tag !== "Success" ||
                  !current?.isOpen ||
                  current.activeSurfaceId !== "project:tasks" ||
                  current.taskActivity?.id !== selectedTask.id
                )
                  return;
                returnToBoard(
                  null,
                  document.activeElement === origin || document.activeElement === document.body,
                );
              },
            }
          : {})}
      />
    );
  }
  const openGroups = groupBy(board.open, displayTaskState);
  const sections = boardGroups.flatMap((group) => {
    const rows = group === "closed" ? board.closed : (openGroups[group] ?? []);
    return rows.length || (group === "closed" && offset) ? [{ group, rows }] : [];
  });
  const selectedGroup = sectionChoice?.scope === boardScopeKey ? sectionChoice.group : undefined;
  const expandedGroup =
    selectedGroup === null || sections.some(({ group }) => group === selectedGroup)
      ? selectedGroup
      : sections[0]?.group;
  return (
    <section
      ref={restoreBoardFocus}
      tabIndex={-1}
      aria-label={t("projectTasks.title")}
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      {!board.open.length && !board.closedTotal ? (
        <div className="mx-auto flex min-h-[80%] max-w-72 flex-col items-center justify-center gap-3 px-4 py-7 text-center">
          <ListChecksIcon
            aria-hidden
            strokeWidth={1.5}
            className="size-7 text-muted-foreground/75"
          />
          <p className="text-sm leading-relaxed text-balance text-muted-foreground">
            {t("projectTasks.noTasks")}
          </p>
        </div>
      ) : (
        sections.map(({ group, rows }) => {
          const count = group === "closed" ? board.closedTotal : rows.length;
          return (
            <details key={group} open={expandedGroup === group} className="group/section mb-2">
              <summary
                onClick={(event) => {
                  event.preventDefault();
                  setSectionChoice({
                    scope: boardScopeKey,
                    group: expandedGroup === group ? null : group,
                  });
                }}
                className="flex cursor-pointer list-none items-center gap-1.5 rounded px-1.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden"
              >
                <ChevronDownIcon
                  aria-hidden
                  className="size-3 -rotate-90 group-open/section:rotate-0"
                />
                {group === "open"
                  ? locale === "zh-CN"
                    ? "待继续"
                    : "To continue"
                  : t(`projectTasks.${group}`)}
                <span className="font-normal tabular-nums">{count}</span>
              </summary>
              {expandedGroup === group && (
                <ul>
                  {rows.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      writable={writable}
                      change={change}
                      unread={
                        !!task.latestDiscussion?.reply &&
                        task.latestDiscussion.status === "completed" &&
                        seen[task.id] !== task.latestDiscussion.memberId
                      }
                      onActivity={() => {
                        if (task.latestDiscussion?.status === "completed") {
                          const id = task.latestDiscussion.memberId;
                          markSeen((previous) => ({ ...previous, [task.id]: id }));
                        }
                        setSectionChoice({ scope: boardScopeKey, group });
                        setSelected({ id: task.id, offset: 0 });
                      }}
                    />
                  ))}
                </ul>
              )}
              {expandedGroup === group &&
                group === "closed" &&
                (offset > 0 || offset + rows.length < count) && (
                  <div className="flex items-center justify-end gap-1 py-1 text-xs text-muted-foreground">
                    {rows.length > 0 &&
                      t("projectTasks.page", {
                        start: offset + 1,
                        end: offset + rows.length,
                        total: count,
                      })}
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={t("projectTasks.previous")}
                      disabled={!offset}
                      onClick={() => setOffset(Math.max(0, offset - 20))}
                    >
                      <ChevronLeftIcon />
                    </Button>
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={t("projectTasks.next")}
                      disabled={offset + rows.length >= count}
                      onClick={() => setOffset(offset + rows.length)}
                    >
                      <ChevronRightIcon />
                    </Button>
                  </div>
                )}
            </details>
          );
        })
      )}
    </section>
  );
}
