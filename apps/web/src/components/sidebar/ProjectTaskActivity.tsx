import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { subagentCardDetail } from "@t3tools/client-runtime/state/subagent-display";
import {
  AuthOrchestrationOperateScope,
  isOrchestrationV2WorkActive,
  type CoreTaskActivity,
  type CoreTaskActorRole,
  type CoreTaskActivityEntry,
  type ProjectId,
  type RunId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  UserRoundIcon,
} from "lucide-react";
import { Fragment, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useEnvironment } from "../../state/environments";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import ChatMarkdown from "../ChatMarkdown";
import { CoreMark } from "../CoreMark";
import { ProjectWorkerLink, WorkerStatusRing } from "../chat/ProjectWorkerLink";
import { publicDispatchCopy } from "../chat/coreProjectTimeline";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

import { DispatchBranches } from "./DispatchBranches";
import { activityParticipants, taskWorkerThreads } from "./projectTaskActivityParticipants";

type Member = CoreTaskActivity["members"][number];
type Dispatch = NonNullable<CoreTaskActivity["dispatches"]>[number];
type Comment = NonNullable<CoreTaskActivity["comments"]>[number];

function activitySections(activity: CoreTaskActivity) {
  const dispatches = new Map(activity.dispatches?.map((dispatch) => [dispatch.memberId, dispatch]));
  for (const entry of activity.entries) {
    if (
      entry.kind === "dispatch" &&
      entry.memberId &&
      !dispatches.has(entry.memberId) &&
      entry.id === `dispatch/${entry.memberId}`
    ) {
      dispatches.set(entry.memberId, { memberId: entry.memberId, at: entry.at, text: entry.text });
    }
  }
  for (const entry of activity.entries) {
    if (!entry.memberId || dispatches.has(entry.memberId)) continue;
    const member = activity.members.find((candidate) => candidate.id === entry.memberId);
    if (member) {
      dispatches.set(member.id, {
        memberId: member.id,
        at: entry.at,
        text: member.title || activity.title,
      });
    }
  }
  const sections: Array<
    | { entry: CoreTaskActivityEntry; dispatch?: never; comment?: never }
    | { dispatch: Dispatch; entries: CoreTaskActivityEntry[]; comment?: never; entry?: never }
    | { comment: Comment; dispatch?: never; entry?: never }
  > = [];
  const groups = new Map<Member["id"], CoreTaskActivityEntry[]>();
  for (const entry of activity.entries) {
    if (entry.kind === "request") {
      if (
        !activity.comments?.some(
          (comment) => comment.memberId === entry.memberId && comment.at === entry.at,
        )
      )
        sections.push({ entry });
      const dispatch = entry.memberId ? dispatches.get(entry.memberId) : undefined;
      if (dispatch && !groups.has(dispatch.memberId)) {
        const entries: CoreTaskActivityEntry[] = [];
        groups.set(dispatch.memberId, entries);
        sections.push({ dispatch, entries });
      }
      continue;
    }
    const receipt =
      entry.kind === "summary"
        ? activity.entries.findLast(
            (candidate) =>
              candidate.kind === "received" &&
              candidate.actorRole === "boss" &&
              candidate.memberId &&
              candidate.at &&
              entry.at &&
              candidate.at <= entry.at,
          )
        : undefined;
    const dispatch = entry.memberId
      ? dispatches.get(entry.memberId)
      : entry.kind === "summary"
        ? ((receipt?.memberId &&
          activity.entries.some(
            (request) => request.kind === "request" && request.memberId === receipt.memberId,
          )
            ? dispatches.get(receipt.memberId)
            : undefined) ?? (dispatches.size === 1 ? dispatches.values().next().value : undefined))
        : undefined;
    if (!dispatch) {
      sections.push({ entry });
      continue;
    }
    let entries = groups.get(dispatch.memberId);
    if (entries) entries.push(entry);
    else {
      entries = [entry];
      groups.set(dispatch.memberId, entries);
      sections.push({ dispatch, entries });
    }
  }
  const start = (section: (typeof sections)[number]) =>
    section.dispatch?.at ?? section.comment?.at ?? section.entry?.at ?? "\uffff";
  for (const comment of activity.comments ?? []) {
    if (comment.memberId === comment.quotedMemberId && !groups.has(comment.memberId)) continue;
    sections.push({ comment });
    if (comment.memberId === comment.quotedMemberId) continue;
    const dispatch = dispatches.get(comment.quotedMemberId);
    if (dispatch && !groups.has(dispatch.memberId)) {
      groups.set(dispatch.memberId, []);
      sections.push({ dispatch, entries: [] });
    }
  }
  return sections.sort(
    (left, right) =>
      start(left).localeCompare(start(right)) || Number(!!left.dispatch) - Number(!!right.dispatch),
  );
}

function dispatchGoal(text: string, assignee: string): string {
  const copy = publicDispatchCopy(text);
  if (copy) {
    const lead = copy.before.trim();
    if (/^(?:请|让)$/u.test(lead) || !lead) return copy.after.trim() || assignee;
    return (copy.after ? `${copy.before}${assignee}${copy.after}` : lead).trim() || assignee;
  }
  const first = text
    .replace(/^Act as the [^\n]+ sub-agent for this task\.\s*/u, "")
    .trim()
    .split(/\r?\n/u, 1)[0]
    ?.trim();
  return first && first.length <= 160 ? first : assignee;
}

function TaskWorker({ member, host }: { member: Member; host: ScopedThreadRef }) {
  const { t } = useI18n();
  const env = useEnvironment(member.environmentId);
  const target =
    member.threadId && (!member.environmentId || env)
      ? scopeThreadRef(member.environmentId ?? host.environmentId, member.threadId)
      : null;
  const shell = useQuietThreadShell(target);
  const runId =
    member.activeRunId ?? (member.activeRunId === undefined ? shell?.source.activeRunId : null);
  const canOperate = useEnvironmentScope(
    target?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn);
  const [pauseRequestedFor, setPauseRequestedFor] = useState<RunId | null>(null);
  const name = member.title || t("projectTasks.worker");
  const label = t("chatResidual.pauseTask", { name });
  const pause = async () => {
    if (!target || !runId || !canOperate || runId === pauseRequestedFor) return;
    setPauseRequestedFor(runId);
    const result = await interrupt({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, runId },
    });
    if (result._tag === "Failure") {
      setPauseRequestedFor((id) => (id === runId ? null : id));
      toastManager.add({ type: "error", title: t("projectActivity.pauseFailed", { name }) });
    }
  };
  return (
    <li className="inline-flex max-w-full items-center gap-0.5 rounded-md border border-border/65 px-1.5">
      <ProjectWorkerLink
        target={target}
        host={host}
        title={name}
        status={member.status}
        shell={runId === shell?.source.activeRunId ? shell : null}
        driver={member.driver}
        providerInstanceId={member.instanceId}
        model={member.model ?? undefined}
      />
      {isOrchestrationV2WorkActive(member.status) && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={label}
          title={label}
          disabled={!canOperate || !runId || runId === pauseRequestedFor}
          onClick={() => void pause()}
        >
          <PauseIcon />
        </Button>
      )}
    </li>
  );
}

const roleLabels = {
  boss: "projectActivity.manager",
  manager: "projectActivity.taskManager",
  worker: "projectActivity.executionAgent",
  agent: "projectTasks.worker",
  user: "projectActivity.user",
} as const;

function Participant({
  member,
  role,
  entry,
  host,
}: {
  member: Member | undefined;
  role: CoreTaskActorRole | undefined | null;
  entry?: CoreTaskActivityEntry;
  host: ScopedThreadRef;
}) {
  const { t } = useI18n();
  const env = useEnvironment(member?.environmentId ?? null);
  if (member)
    return (
      <>
        {(role === "manager" || role === "worker") && (
          <span className="text-muted-foreground">{t(roleLabels[role])}</span>
        )}
        <ProjectWorkerLink
          host={host}
          target={
            member.threadId && (!member.environmentId || env)
              ? scopeThreadRef(member.environmentId ?? host.environmentId, member.threadId)
              : null
          }
          title={
            member.title || t(role && role !== "unknown" ? roleLabels[role] : "projectTasks.worker")
          }
          driver={member.driver}
          providerInstanceId={member.instanceId}
          model={member.model ?? undefined}
          status={member.status}
          {...(entry && { activityAuthor: { entry, member } })}
          showStatus={false}
        />
      </>
    );
  if (!role || role === "unknown") return null;
  return (
    <span className="inline-flex items-center gap-1.5 font-medium">
      {role === "user" && <UserRoundIcon aria-hidden className="size-3.5" />}
      {role === "boss" && <CoreMark aria-hidden className="size-3.5" />}
      {t(roleLabels[role])}
    </span>
  );
}

function ActivityBody({
  text,
  cwd,
  thread,
  collapsible = true,
}: {
  text: string;
  cwd: string | undefined;
  thread: ScopedThreadRef | undefined;
  collapsible?: boolean;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const long = collapsible && text.length > 420;
  return (
    <div className="mt-1.5 min-w-0 text-sm leading-relaxed break-words">
      <ChatMarkdown
        text={long && !expanded ? text.slice(0, 420).trimEnd() + "…" : text}
        cwd={cwd}
        threadRef={thread}
        environmentId={thread?.environmentId}
        parseRawHtml={false}
        renderInsights={false}
      />
      {long && (
        <Button
          variant="ghost-muted"
          size="xs"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? "projectActivity.less" : "projectActivity.full")}
        </Button>
      )}
    </div>
  );
}

function ActivityCard({
  entry,
  members,
  host,
  cwd,
  time,
}: {
  entry: CoreTaskActivityEntry;
  members: ReadonlyMap<Member["id"], Member>;
  host: ScopedThreadRef;
  cwd: string | undefined;
  time: string;
}) {
  const { t } = useI18n();
  const { kind } = entry;
  const [briefOpen, setBriefOpen] = useState(false);
  const handoff = kind === "dispatch" || kind === "received";
  const { actorId, actorRole, recipientId, recipientRole } = activityParticipants(entry);
  const actor = actorId ? members.get(actorId) : undefined;
  const recipient = recipientId ? members.get(recipientId) : undefined;
  const bodyMember =
    (entry.memberId ? members.get(entry.memberId) : undefined) ?? actor ?? recipient;
  const env = useEnvironment(bodyMember?.environmentId ?? null);
  const target =
    bodyMember?.threadId && (!bodyMember.environmentId || env)
      ? scopeThreadRef(bodyMember.environmentId ?? host.environmentId, bodyMember.threadId)
      : undefined;
  const outcome =
    kind === "failed" || kind === "interrupted" || kind === "cancelled" || kind === "delivery";
  const text = outcome && !subagentCardDetail(entry.text) ? "" : entry.text;
  const showBody = !!text && (kind !== "dispatch" || briefOpen);
  return (
    <li
      data-task-event={kind}
      data-task-event-id={entry.id}
      className="relative mb-2 ml-2 border-l border-border pl-4"
    >
      <span
        aria-hidden
        className={`absolute top-3 -left-1 size-[7px] rounded-full border bg-background ${kind === "summary" || kind === "delivery" ? "border-success" : kind === "failed" ? "border-destructive" : "border-muted-foreground/65"}`}
      />
      <article
        className={
          showBody
            ? "min-w-0 rounded-lg border border-border/65 bg-card px-3 py-2.5"
            : "min-w-0 px-1 py-1.5"
        }
      >
        <header className="flex items-start justify-between gap-2 text-xs leading-5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
            <Participant member={actor} role={actorRole} host={host} entry={entry} />
            <span
              className={
                kind === "summary" ? "font-semibold text-foreground" : "text-muted-foreground"
              }
            >
              {t(`projectActivity.${kind}`)}
            </span>
            {(recipient || (recipientRole && recipientRole !== "unknown")) && (
              <>
                {!handoff && (
                  <span aria-hidden className="text-muted-foreground">
                    →
                  </span>
                )}
                <Participant member={recipient} role={recipientRole} host={host} />
              </>
            )}
            {recipient?.model && kind === "dispatch" && (
              <span className="max-w-full truncate text-2xs text-muted-foreground">
                {recipient.model}
              </span>
            )}
            {kind === "dispatch" && text && (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-expanded={briefOpen}
                aria-label={t("projectActivity.brief")}
                title={t("projectActivity.brief")}
                onClick={() => setBriefOpen(!briefOpen)}
              >
                {briefOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
              </Button>
            )}
          </div>
          <time
            dateTime={entry.at ?? undefined}
            className="shrink-0 text-2xs text-muted-foreground tabular-nums"
          >
            {time}
          </time>
        </header>
        {showBody && (
          <ActivityBody
            text={text}
            collapsible={kind !== "request"}
            cwd={
              bodyMember?.environmentId && bodyMember.environmentId !== host.environmentId
                ? undefined
                : cwd
            }
            thread={bodyMember ? target : host}
          />
        )}
      </article>
    </li>
  );
}

export function ProjectTaskActivityView({
  activity,
  host,
  projectId,
  offset,
  onPage,
  onBack,
  onContinue,
}: {
  activity: CoreTaskActivity | null;
  host: ScopedThreadRef;
  projectId: ProjectId;
  offset: number;
  onPage: (offset: number) => void;
  onBack: () => void;
  onContinue?: (() => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const project = useProject(scopeProjectRef(host.environmentId, projectId));
  const day = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" });
  const clock = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const byId = new Map(activity?.members.map((m) => [m.id, m]));
  const sections = activity ? activitySections(activity) : [];
  const rounds = sections.flatMap((section) => section.dispatch ?? []);
  const renderEntry = (entry: CoreTaskActivityEntry, date: string | null) => (
    <ActivityCard
      key={entry.id}
      entry={entry}
      members={byId}
      host={host}
      cwd={project?.workspaceRoot}
      time={
        entry.at
          ? [
              date && day.format(new Date(entry.at)) !== date
                ? day.format(new Date(entry.at))
                : null,
              clock.format(new Date(entry.at)),
            ]
              .filter(Boolean)
              .join(" ")
          : t("projectActivity.unknownTime")
      }
    />
  );
  const workers = taskWorkerThreads(activity?.members ?? [], host.environmentId);
  return (
    <section
      aria-label={t("projectActivity.title")}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2"
    >
      <Button size="xs" variant="ghost-muted" onClick={onBack}>
        <ArrowLeftIcon />
        {t("projectActivity.back")}
      </Button>
      {activity ? (
        <>
          <header className="my-3">
            <h3 className="text-sm font-semibold leading-relaxed break-words">
              {activity.number !== null && (
                <span className="mr-1.5 font-normal text-muted-foreground">#{activity.number}</span>
              )}
              {activity.title || t("projectTasks.untitled")}
            </h3>
            {activity.rootThreadId && (
              <ProjectWorkerLink
                target={scopeThreadRef(host.environmentId, activity.rootThreadId)}
                host={host}
                title={locale === "zh-CN" ? "原对话" : "Original chat"}
                status="completed"
                showStatus={false}
              />
            )}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {workers.size > 0 ? (
                <>
                  <span>{t("projectActivity.workerThreads")}</span>
                  <ul
                    aria-label={t("projectActivity.workerThreads")}
                    className="flex min-w-0 flex-wrap gap-1"
                  >
                    {Array.from(workers, ([key, member]) => (
                      <TaskWorker key={key} member={member} host={host} />
                    ))}
                  </ul>
                </>
              ) : (
                <span>{t("projectActivity.noWorkerThreads")}</span>
              )}
            </div>
          </header>
          <DispatchBranches rounds={rounds}>
            <ol aria-label={t("projectActivity.title")}>
              {sections.map((section, index) => {
                const at = section.dispatch?.at ?? section.comment?.at ?? section.entry?.at;
                const previous = sections[index - 1];
                const prev = previous?.dispatch?.at ?? previous?.comment?.at ?? previous?.entry?.at;
                const date = at ? day.format(new Date(at)) : null;
                const newDay = date && (!prev || date !== day.format(new Date(prev)));
                const assignee = section.dispatch ? byId.get(section.dispatch.memberId) : undefined;
                const sources = section.dispatch?.sources
                  ?.map((source) => byId.get(source.memberId)?.title)
                  .filter(Boolean);
                const handoff = sources?.length
                  ? t("projectActivity.branchFrom", {
                      names: sources.join(locale.startsWith("zh") ? "、" : ", "),
                    })
                  : undefined;
                const key = section.dispatch
                  ? `round/${section.dispatch.memberId}`
                  : section.comment
                    ? `comment/${section.comment.memberId}`
                    : section.entry.id;
                return (
                  <Fragment key={key}>
                    {newDay && (
                      <li className="mb-1.5 mt-3 pl-1 text-2xs font-medium text-muted-foreground">
                        {date}
                      </li>
                    )}
                    {section.dispatch ? (
                      <li className="my-2">
                        <details
                          data-round={section.dispatch.memberId}
                          className="group/round rounded-lg border border-border/65"
                        >
                          <summary
                            aria-description={handoff}
                            className="flex cursor-pointer list-none items-start gap-2 rounded-lg px-2.5 py-2.5 hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
                          >
                            <ChevronRightIcon
                              aria-hidden
                              className="mt-0.5 size-4 shrink-0 text-muted-foreground group-open/round:rotate-90"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block text-xs text-muted-foreground group-open/round:hidden">
                                {locale === "zh-CN" ? "展开细节" : "Show details"}
                              </span>
                              <span className="hidden text-xs text-muted-foreground group-open/round:block">
                                {locale === "zh-CN" ? "收起细节" : "Hide details"}
                              </span>
                              <span className="block text-sm font-semibold break-words">
                                {!section.entries.some((entry) => entry.kind === "dispatch") &&
                                activity.comments?.some(
                                  (comment) =>
                                    comment.memberId === section.dispatch.memberId &&
                                    comment.quotedMemberId === comment.memberId,
                                )
                                  ? assignee?.title || t("projectActivity.brief")
                                  : dispatchGoal(
                                      section.dispatch.text,
                                      assignee?.title || t("projectActivity.brief"),
                                    )}
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                                {section.dispatch.at && (
                                  <time dateTime={section.dispatch.at} className="tabular-nums">
                                    {clock.format(new Date(section.dispatch.at))}
                                  </time>
                                )}
                                {assignee && (
                                  <span
                                    className={
                                      assignee.status === "failed" ? "text-destructive" : undefined
                                    }
                                  >
                                    {t(`projectTasks.${assignee.status}`)}
                                  </span>
                                )}
                              </span>
                            </span>
                          </summary>
                          <ol className="px-2 pb-1">
                            {section.entries
                              .filter((entry) => entry.kind !== "request")
                              .map((entry) => renderEntry(entry, date))}
                          </ol>
                        </details>
                      </li>
                    ) : section.comment ? (
                      <li>
                        <article
                          key={section.comment.memberId}
                          data-user-comment={section.comment.memberId}
                          className="mt-2 ml-2 min-w-0 border-l border-border py-1 pl-4"
                        >
                          <header className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <UserRoundIcon className="size-3.5 shrink-0" />
                            <span>{t("projectActivity.userComment")}</span>
                            <span className="min-w-0 flex-1 truncate">
                              <Participant
                                member={byId.get(section.comment.memberId)}
                                role={undefined}
                                host={host}
                              />
                            </span>
                            <WorkerStatusRing
                              state={section.comment.status}
                              label={t(`projectTasks.${section.comment.status}`)}
                            />
                          </header>
                          <ActivityBody
                            text={section.comment.text}
                            collapsible={false}
                            cwd={project?.workspaceRoot}
                            thread={host}
                          />
                          <div className="mt-2 space-y-2">
                            {section.comment.snippet && (
                              <div className="text-muted-foreground">
                                <span className="text-xs text-muted-foreground">
                                  {t("projectActivity.quotedText")}
                                </span>
                                <ActivityBody
                                  text={section.comment.snippet}
                                  cwd={project?.workspaceRoot}
                                  thread={host}
                                />
                              </div>
                            )}
                            {section.comment.result && (
                              <ActivityBody
                                text={section.comment.result}
                                cwd={project?.workspaceRoot}
                                thread={host}
                              />
                            )}
                            <p className="text-xs text-muted-foreground">
                              {t(
                                section.comment.notified
                                  ? "projectActivity.commentNotified"
                                  : "projectActivity.commentNotNotified",
                              )}
                            </p>
                          </div>
                        </article>
                      </li>
                    ) : (
                      renderEntry(section.entry, date)
                    )}
                  </Fragment>
                );
              })}
            </ol>
          </DispatchBranches>
          {!activity.entries.length && (
            <p className="p-2 text-xs text-muted-foreground">{t("projectActivity.noHistory")}</p>
          )}
          {(offset > 0 || offset + activity.entries.length < activity.total) && (
            <div className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
              {activity.entries.length > 0 &&
                t("projectActivity.range", {
                  first: offset + 1,
                  last: offset + activity.entries.length,
                  total: activity.total,
                })}
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={t("projectActivity.earlier")}
                disabled={!offset}
                onClick={() => onPage(Math.max(0, offset - 24))}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={t("projectActivity.later")}
                disabled={offset + activity.entries.length >= activity.total}
                onClick={() => onPage(offset + 24)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="p-2 text-sm text-muted-foreground">{t("projectActivity.noTask")}</p>
      )}
      {onContinue && (
        <Button size="xs" variant="ghost-muted" onClick={onContinue}>
          {t("projectTasks.continue")}
        </Button>
      )}
    </section>
  );
}
