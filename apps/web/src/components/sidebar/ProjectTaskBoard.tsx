import { useRightPanelStore, type ThreadRightPanelState } from "../../rightPanelStore";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  type ResponseContextRecord,
  type CoreProjectTask,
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
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { captureAssistantMessageOpening } from "../../lib/assistantTextSelection";
import { responseContextRecord } from "../../lib/composerContextRecords";
import { useI18n } from "../../i18n/WebI18nContext";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { threadFamilies } from "../../state/threads";
import { useQuietThreadProjection, useTaskBoardProjectShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useDebouncedValue } from "../../state/queries";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { ProjectTaskActivityView } from "./ProjectTaskActivity";

type Disposition = NonNullable<ProjectCoordinator["taskDispositions"]>[string];
type Reply = ((record: ResponseContextRecord) => boolean) | undefined;
const boardGroups = ["attention", "active", "open", "snoozed", "closed"] as const;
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
}: {
  task: CoreProjectTask;
  writable: boolean;
  change: (id: string, disposition: Disposition) => Promise<unknown>;
  onActivity: () => void;
}) {
  const { t } = useI18n();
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
    <li data-project-task={task.id} data-task-state={task.state} className="group/task">
      <div className="relative flex min-h-8 items-center gap-1 rounded-md px-1.5 hover:bg-accent/60 focus-within:bg-accent/60">
        <button
          type="button"
          data-task-opener={task.id}
          onClick={onActivity}
          className="flex min-w-0 flex-1 items-center gap-2 rounded py-1 text-start text-sm after:absolute after:inset-0"
        >
          <Icon
            aria-label={t(`projectTasks.${task.state}`)}
            className={`size-3.5 shrink-0 ${tone}`}
          />
          {task.number !== null && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              #{task.number}
            </span>
          )}
          <span className="min-w-0 truncate">{label}</span>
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
  root,
  host,
  projectId,
  onReply,
}: {
  onReply?: Reply;
  root: ScopedThreadRef;
  host: ScopedThreadRef;
  projectId: ProjectId;
}) {
  const { t } = useI18n();
  const { environmentId } = root;
  const enabled = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.coreProjectTasks,
  );
  const [offset, setOffset] = useState(0);
  const selected = useRightPanelStore(
    (state) => state.byThreadKey[scopedThreadKey(host)]?.taskActivity,
  );
  const setSelected = (activity: ThreadRightPanelState["taskActivity"]) =>
    useRightPanelStore.getState().openProjectView(host, "tasks", activity);
  const query = useEnvironmentQuery(
    enabled
      ? serverEnvironment.coreTaskBoard({
          environmentId,
          input: {
            projectId,
            rootThreadId: root.threadId,
            closedOffset: offset,
            ...(selected
              ? {
                  activityTaskId: selected.id,
                  activityOffset: selected.offset,
                  // Include user comments and request/receipt chronology in the open journal.
                }
              : {}),
          },
        })
      : null,
  );
  const projection = useQuietThreadProjection(root)?.projection;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the family shells available while the task board is visible.
  useEffect(
    () => threadFamilies.mount(appAtomRegistry, environmentId, root.threadId),
    [environmentId, root.threadId],
  );
  const projectThreads = useTaskBoardProjectShells(scopeProjectRef(environmentId, projectId));
  const children = projectThreads.filter(
    (thread) =>
      !thread.deletedAt &&
      thread.id !== root.threadId &&
      (thread.lineage.rootThreadId === root.threadId ||
        thread.lineage.parentThreadId === root.threadId),
  );
  const manager =
    selected?.id === query.data?.activity?.taskId ? query.data?.activity?.manager : null;
  const managerProjection = useQuietThreadProjection(
    manager?.threadId
      ? scopeThreadRef(manager.environmentId ?? environmentId, manager.threadId)
      : null,
  )?.projection;
  const signature = useDebouncedValue(
    JSON.stringify([
      managerProjection?.subagents.map((a) => [
        a.id,
        a.status,
        a.progress,
        a.updatedAt.epochMilliseconds,
      ]),
      managerProjection?.runtimeRequests.map((r) => [r.id, r.status]),
      children.map((thread) => [
        thread.id,
        thread.updatedAt,
        thread.latestRun?.status,
        thread.source.latestVisibleMessage?.id,
        thread.source.itemCount,
        thread.source.visibleItemCount,
        thread.hasPendingApprovals,
        thread.hasPendingUserInput,
        thread.pendingSubagentRequest,
      ]),
      projection?.runs.map((r) => [r.id, r.status]),
      projection?.subagents.map((a) => [a.id, a.status, a.progress, a.updatedAt.epochMilliseconds]),
      selected &&
        projection?.turnItems
          .filter((i) => i.type === "assistant_message" || i.type === "user_input_request")
          .map((i) => [i.id, i.status]),
      selected && projection?.runtimeRequests.map((r) => [r.id, r.status]),
    ]),
    180,
  );
  const previous = useRef(signature);
  const { refresh } = query;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- committed execution changes invalidate the durable paged history.
  useEffect(() => {
    if (previous.current !== signature) {
      previous.current = signature;
      refresh();
    }
  }, [signature, refresh]);
  const nextWake = query.data?.nextWakeAt;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh once when the earliest snooze expires while the board stays open.
  useEffect(() => {
    if (nextWake == null) return;
    const timer = window.setTimeout(refresh, Math.max(0, nextWake - Date.now()) + 100);
    return () => window.clearTimeout(timer);
  }, [nextWake, refresh]);
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const boardScopeKey = `${environmentId}:${projectId}:${root.threadId}`;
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
  const [retainedBoard, setRetainedBoard] = useState<{
    scope: string;
    data: NonNullable<typeof query.data>;
  } | null>(null);
  if (query.data && (retainedBoard?.scope !== boardScopeKey || retainedBoard.data !== query.data)) {
    setRetainedBoard({ scope: boardScopeKey, data: query.data });
  }
  const board =
    query.data ?? (retainedBoard?.scope === boardScopeKey ? retainedBoard.data : undefined);
  const change = (id: string, value: Disposition) =>
    update({
      environmentId,
      input: {
        patch: { projectCoordinators: { [projectId]: { taskDispositions: { [id]: value } } } },
      },
    }).then((result) => {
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
      <div role="alert" className="p-4 text-xs">
        {query.error}
        <Button size="xs" variant="ghost" onClick={refresh}>
          {t("projectTasks.retry")}
        </Button>
      </div>
    );
  if (!board)
    return (
      <p role="status" className="p-4 text-xs text-muted-foreground">
        {t("projectTasks.loading")}
      </p>
    );
  if (selected) {
    const selectedTask = [...board.open, ...board.closed].find((task) => task.id === selected.id);
    return (
      <ProjectTaskActivityView
        key={selected.id + "-" + selected.offset}
        activity={board.activity?.taskId === selected.id ? board.activity : null}
        host={host}
        projectId={projectId}
        offset={selected.offset}
        onContinue={
          onReply && selectedTask?.reply
            ? () => continueTask(selectedTask, host, onReply)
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
  const sections = boardGroups.flatMap((group) => {
    const rows =
      group === "closed" ? board.closed : board.open.filter((task) => task.state === group);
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
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      {!board.open.length && !board.closedTotal ? (
        <p className="p-2 text-sm text-muted-foreground">{t("projectTasks.noTasks")}</p>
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
                {t(`projectTasks.${group}`)}
                <span className="font-normal tabular-nums">{count}</span>
              </summary>
              <ul>
                {rows.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    writable={writable}
                    change={change}
                    onActivity={() => {
                      setSectionChoice({ scope: boardScopeKey, group });
                      setSelected({ id: task.id, offset: 0 });
                    }}
                  />
                ))}
              </ul>
              {group === "closed" && (offset > 0 || offset + rows.length < count) && (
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
