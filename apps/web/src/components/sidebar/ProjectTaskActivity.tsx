import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { subagentCardDetail } from "@t3tools/client-runtime/state/subagent-display";
import type {
  CoreProjectTask,
  CoreTaskActivity,
  CoreTaskActivityEntry,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  UserRoundIcon,
} from "lucide-react";
import { Fragment, useState } from "react";
import { useI18n } from "../../i18n/WebI18nContext";
import { useEnvironment } from "../../state/environments";
import { useProject } from "../../state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { CoreMark } from "../CoreMark";
import { ProjectWorkerLink } from "../chat/ProjectWorkerLink";
import { markdownPlainText } from "../chat/timelineMinimapItems";
import { Button } from "../ui/button";

type Member = CoreTaskActivity["members"][number];

function ActivityBody({
  text,
  cwd,
  thread,
}: {
  text: string;
  cwd: string | undefined;
  thread: ScopedThreadRef | undefined;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 420;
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
  member,
  host,
  cwd,
  time,
}: {
  entry: CoreTaskActivityEntry;
  member: Member | undefined;
  host: ScopedThreadRef;
  cwd: string | undefined;
  time: string;
}) {
  const { t } = useI18n();
  const env = useEnvironment(member?.environmentId ?? null);
  const target =
    member?.threadId && (!member.environmentId || env)
      ? scopeThreadRef(member.environmentId ?? host.environmentId, member.threadId)
      : null;
  const { kind } = entry;
  const [briefOpen, setBriefOpen] = useState(false);
  const handoff = kind === "dispatch" || kind === "received";
  const human = kind === "answer" || kind === "request";
  const outcome =
    kind === "failed" || kind === "interrupted" || kind === "cancelled" || kind === "delivery";
  const text = outcome && !subagentCardDetail(entry.text) ? "" : entry.text;
  const showBody = !!text && (kind !== "dispatch" || briefOpen);
  return (
    <li data-task-event={kind} className="relative mb-2 ml-2 border-l border-border pl-4">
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
            {(handoff || !member || human) && (
              <span className="inline-flex items-center gap-1.5 font-medium">
                {human ? (
                  <UserRoundIcon aria-hidden className="size-3.5" />
                ) : (
                  <CoreMark aria-hidden className="size-3.5" />
                )}
                {t(human ? "projectActivity.user" : "projectActivity.manager")}
              </span>
            )}
            {handoff && (
              <span className="text-muted-foreground">{t(`projectActivity.${kind}`)}</span>
            )}
            {member && (
              <ProjectWorkerLink
                host={host}
                target={target}
                title={member.title || t("projectTasks.worker")}
                driver={member.driver}
                providerInstanceId={member.instanceId}
                model={member.model ?? undefined}
                status={member.status}
                activityAuthor={{ entry, member }}
                showStatus={false}
              />
            )}
            {member?.model && kind === "dispatch" && (
              <span className="max-w-full truncate text-2xs text-muted-foreground">
                {member.model}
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
            {!handoff && (
              <span
                className={
                  kind === "summary" ? "font-semibold text-foreground" : "text-muted-foreground"
                }
              >
                {t(`projectActivity.${kind}`)}
              </span>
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
            cwd={
              member?.environmentId && member.environmentId !== host.environmentId ? undefined : cwd
            }
            thread={member ? (target ?? undefined) : host}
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
  fromReview,
}: {
  activity: CoreTaskActivity | null;
  host: ScopedThreadRef;
  projectId: ProjectId;
  offset: number;
  onPage: (offset: number) => void;
  onBack: () => void;
  fromReview: boolean;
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
  return (
    <section
      aria-label={t("projectActivity.title")}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2"
    >
      <Button size="xs" variant="ghost-muted" onClick={onBack}>
        <ArrowLeftIcon />
        {t(fromReview ? "projectActivity.backReview" : "projectActivity.back")}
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
            <p className="mt-1 text-xs text-muted-foreground">{t("projectActivity.title")}</p>
          </header>
          <ol aria-label={t("projectActivity.title")}>
            {activity.entries.map((e, index) => {
              const prev = activity.entries[index - 1]?.at;
              const date = e.at ? day.format(new Date(e.at)) : null;
              const newDay = date && (!prev || date !== day.format(new Date(prev)));
              return (
                <Fragment key={e.id}>
                  {newDay && (
                    <li className="mb-1.5 mt-3 pl-1 text-2xs font-medium text-muted-foreground">
                      {date}
                    </li>
                  )}
                  <ActivityCard
                    entry={e}
                    member={e.memberId ? byId.get(e.memberId) : undefined}
                    host={host}
                    cwd={project?.workspaceRoot}
                    time={e.at ? clock.format(new Date(e.at)) : t("projectActivity.unknownTime")}
                  />
                </Fragment>
              );
            })}
          </ol>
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
    </section>
  );
}

export function ProjectReviewRow({ task, onOpen }: { task: CoreProjectTask; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <li className="mb-1">
      <button
        type="button"
        onClick={onOpen}
        className="w-full rounded-md px-2 py-2 text-start hover:bg-accent/55 focus-visible:outline-ring"
      >
        <span className="flex items-baseline gap-1.5 text-sm">
          {task.number !== null && (
            <span className="shrink-0 text-xs text-muted-foreground">#{task.number}</span>
          )}
          <span className="min-w-0 flex-1 font-medium break-words">
            {task.title || t("projectTasks.untitled")}
          </span>
          <span className="shrink-0 text-2xs text-muted-foreground">
            {t(`projectTasks.${task.state}`)}
          </span>
          <ArrowUpRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        </span>
        {task.reply ? (
          <span className="mt-1 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
            {task.reply.isSummary && (
              <CheckIcon
                aria-label={t("projectActivity.summary")}
                className="mr-1 inline size-3 text-success"
              />
            )}
            <span className="mr-1 font-medium">
              {t(task.reply.isSummary ? "projectActivity.summary" : "projectActivity.recent")}
            </span>
            {markdownPlainText(task.reply.text)}
          </span>
        ) : (
          <span className="mt-1 block text-xs text-muted-foreground">
            {t("projectActivity.noSummary")}
          </span>
        )}
      </button>
    </li>
  );
}
