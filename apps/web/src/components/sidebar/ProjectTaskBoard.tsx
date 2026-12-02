import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { subagentCardDetail } from "@t3tools/client-runtime/state/subagent-display";
import {
  AuthSettingsWriteScope,
  type CoreProjectTask,
  type CoreTaskMember,
  type ProjectCoordinator,
  type ResponseContextRecord,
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
  ActivityIcon,
  ArrowLeftIcon,
  HistoryIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { captureAssistantMessageOpening } from "../../lib/assistantTextSelection";
import { responseContextRecord } from "../../lib/composerContextRecords";
import { useEnvironment } from "../../state/environments";
import { useQuietThreadProjection } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useDebouncedValue } from "../../state/queries";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { RelativeTime } from "../RelativeTime";
import { ProjectWorkerLink } from "../chat/ProjectWorkerLink";
import { Button } from "../ui/button";
import { ProjectReviewRow, ProjectTaskActivityView } from "./ProjectTaskActivity";

type Disposition = NonNullable<ProjectCoordinator["taskDispositions"]>[string];
type Reply = ((record: ResponseContextRecord) => boolean) | undefined;
const stateIcon = {
  active: [CircleDotIcon, "text-warning"],
  attention: [CircleAlertIcon, "text-destructive"],
  open: [CircleDotIcon, "text-muted-foreground"],
  snoozed: [ClockIcon, "text-muted-foreground"],
  completed: [CircleCheckIcon, "text-success"],
  closed: [CircleCheckIcon, "text-muted-foreground"],
  stopped: [CircleMinusIcon, "text-muted-foreground"],
} as const;

function TaskMember({ member, host }: { member: CoreTaskMember; host: ScopedThreadRef }) {
  const { t } = useI18n();
  const env = useEnvironment(member.environmentId);
  const detail = subagentCardDetail(member.detail);
  const ref =
    member.threadId && (!member.environmentId || env)
      ? scopeThreadRef(member.environmentId ?? host.environmentId, member.threadId)
      : null;
  return (
    <li className="min-w-0 py-1.5">
      <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
        <div className="min-w-0 truncate">
          <ProjectWorkerLink
            host={host}
            target={ref}
            title={member.title || t("projectTasks.worker")}
            status={member.status}
            driver={member.driver}
            providerInstanceId={member.instanceId}
          />
        </div>
        <span className="shrink-0 text-muted-foreground">{t(`projectTasks.${member.status}`)}</span>
      </div>
      {detail && (
        <p className="mt-1 line-clamp-3 text-xs leading-relaxed break-words text-muted-foreground">
          {detail}
        </p>
      )}
    </li>
  );
}

function TaskRow({
  task,
  host,
  writable,
  change,
  onReply,
  onActivity,
}: {
  task: CoreProjectTask;
  host: ScopedThreadRef;
  writable: boolean;
  change: (id: string, disposition: Disposition) => Promise<unknown>;
  onReply: Reply;
  onActivity: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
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
      <div className="flex min-h-8 items-center gap-1 rounded-md px-1.5 hover:bg-accent/60 focus-within:bg-accent/60">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded py-1 text-start text-sm"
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
          <span className={expanded ? "min-w-0 break-words" : "min-w-0 truncate"}>{label}</span>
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
            className={`col-start-1 row-start-1 px-1 text-2xs text-muted-foreground tabular-nums ${writable && expanded ? "invisible" : writable ? "group-hover/task:invisible group-focus-within/task:invisible" : ""}`}
          >
            <RelativeTime timestamp={task.updatedAt} />
          </time>
          {writable && (
            <div
              className={`col-start-1 row-start-1 flex items-center ${expanded ? "" : "invisible group-hover/task:visible group-focus-within/task:visible"}`}
            >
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
            </div>
          )}
        </div>
      </div>
      {expanded && (
        <div className="my-1 mr-2 ml-3.5 border-l border-border pl-3">
          {task.reply && (
            <p className="line-clamp-3 py-1 text-xs leading-relaxed break-words">
              {task.reply.text}
            </p>
          )}
          {task.members.length ? (
            <ul>
              {task.members.map((member) => (
                <TaskMember key={member.id} member={member} host={host} />
              ))}
            </ul>
          ) : !task.reply ? (
            <p className="py-1 text-xs text-muted-foreground">{t("projectTasks.noMembers")}</p>
          ) : null}
          {onActivity && (
            <Button size="xs" variant="ghost-muted" onClick={onActivity}>
              <ActivityIcon />
              {t("projectActivity.open")}
            </Button>
          )}
          {onReply && task.reply && (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => {
                if (!task.reply) return;
                const opening = captureAssistantMessageOpening(null, task.reply.text);
                if (opening)
                  onReply(
                    responseContextRecord({
                      citation: {
                        version: 1,
                        ...host,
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
              }}
            >
              {t("projectTasks.continue")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

export default function ProjectTaskBoard({
  root,
  host,
  projectId,
  onReply,
}: {
  root: ScopedThreadRef;
  host: ScopedThreadRef;
  projectId: ProjectId;
  onReply: Reply;
}) {
  const { t } = useI18n();
  const { environmentId } = root;
  const enabled = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.coreProjectTasks,
  );
  const [offset, setOffset] = useState(0);
  const [review, setReview] = useState(false);
  const [selected, setSelected] = useState<{ id: string; offset: number } | null>(null);
  const query = useEnvironmentQuery(
    enabled
      ? serverEnvironment.coreTaskBoard({
          environmentId,
          input: {
            projectId,
            rootThreadId: root.threadId,
            closedOffset: offset,
            ...(selected ? { activityTaskId: selected.id, activityOffset: selected.offset } : {}),
          },
        })
      : null,
  );
  const projection = useQuietThreadProjection(root)?.projection;
  const signature = useDebouncedValue(
    JSON.stringify([
      projection?.runs.map((r) => [r.id, r.status]),
      projection?.subagents.map((a) => [a.id, a.status, a.updatedAt.epochMilliseconds]),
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
  const board = query.data;
  const change = (id: string, value: Disposition) =>
    update({
      environmentId,
      input: {
        patch: { projectCoordinators: { [projectId]: { taskDispositions: { [id]: value } } } },
      },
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
  if (selected)
    return (
      <ProjectTaskActivityView
        key={selected.id + "-" + selected.offset}
        activity={board.activity ?? null}
        host={host}
        projectId={projectId}
        offset={selected.offset}
        fromReview={review}
        onPage={(page) => setSelected({ id: selected.id, offset: page })}
        onBack={() => setSelected(null)}
      />
    );
  if (!board.open.length && !board.closedTotal)
    return <p className="p-4 text-sm text-muted-foreground">{t("projectTasks.noTasks")}</p>;
  return (
    <section
      aria-label={t(review ? "projectActivity.review" : "projectTasks.title")}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2"
    >
      {board.counts && (
        <header className="mb-2 border-b border-border/60 px-1 pb-2">
          <Button
            variant="ghost-muted"
            size="xs"
            onClick={() => {
              setReview(!review);
              setOffset(0);
            }}
          >
            {review ? <ArrowLeftIcon /> : <HistoryIcon />}
            {t(review ? "projectActivity.back" : "projectActivity.review")}
          </Button>
          {review && (
            <>
              <h3 className="mt-2 text-sm font-semibold">{t("projectActivity.review")}</h3>
              <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>
                  {t("projectActivity.tasksTotal", {
                    count: board.open.length + board.closedTotal,
                  })}
                </span>
                <span>{t("projectActivity.done", { count: board.counts.completed ?? 0 })}</span>
                {board.open.length > 0 && (
                  <span>{t("projectActivity.outstanding", { count: board.open.length })}</span>
                )}
                {!!board.counts.stopped && (
                  <span>{t("projectActivity.stopped", { count: board.counts.stopped })}</span>
                )}
                {!!board.counts.closed && (
                  <span>{t("projectActivity.closed", { count: board.counts.closed })}</span>
                )}
              </p>
            </>
          )}
        </header>
      )}
      {(["attention", "active", "open", "snoozed", "closed"] as const).map((group) => {
        const rows =
          group === "closed" ? board.closed : board.open.filter((task) => task.state === group);
        if (!rows.length && !(group === "closed" && offset)) return null;
        const count = group === "closed" ? board.closedTotal : rows.length;
        return (
          <details key={group} open className="group/section mb-2">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded px-1.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
              <ChevronDownIcon
                aria-hidden
                className="size-3 -rotate-90 group-open/section:rotate-0"
              />
              {t(`projectTasks.${group}`)}
              <span className="font-normal tabular-nums">{count}</span>
            </summary>
            <ul>
              {rows.map((task) =>
                review ? (
                  <ProjectReviewRow
                    key={task.id}
                    task={task}
                    onOpen={() => setSelected({ id: task.id, offset: 0 })}
                  />
                ) : (
                  <TaskRow
                    key={task.id}
                    task={task}
                    host={host}
                    writable={writable}
                    change={change}
                    onReply={onReply}
                    onActivity={
                      board.counts ? () => setSelected({ id: task.id, offset: 0 }) : undefined
                    }
                  />
                ),
              )}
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
      })}
    </section>
  );
}
