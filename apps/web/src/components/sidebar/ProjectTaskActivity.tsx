import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { subagentCardDetail } from "@t3tools/client-runtime/state/subagent-display";
import {
  AuthOrchestrationOperateScope,
  CORE_TASK_ACTIVITY_PAGE_SIZE,
  coreTaskKeyFromCard,
  isOrchestrationV2WorkActive,
  type CoreTaskActivity,
  type CoreProjectTask,
  type ProjectCoordinator,
  type CoreTaskActorRole,
  type CoreTaskActivityEntry,
  type ProjectId,
  type RunId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ArrowDownToLineIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CircleAlertIcon,
  CircleStopIcon,
  CornerDownRightIcon,
  SendIcon,
  FileCheck2Icon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  Trash2Icon,
  UserRoundIcon,
} from "lucide-react";
import { Fragment, useLayoutEffect, useRef, useState, type ComponentProps, type Ref } from "react";
import { projectModelName } from "../../deepSeekHarness";
import { useI18n } from "../../i18n/WebI18nContext";
import { useEnvironment } from "../../state/environments";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import ChatMarkdown from "../ChatMarkdown";
import { CoreMark } from "../CoreMark";
import { ProjectWorkerLink, WorkerStatusRing, WorkerLinkTask } from "../chat/ProjectWorkerLink";
import { dispatchSummary, stripDispatchRole } from "@t3tools/shared/coreTaskText";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";

import {
  activityParticipants,
  managerActivityAuthorRef,
  taskWorkerThreads,
} from "./projectTaskActivityParticipants";
import { DispatchBranches } from "./DispatchBranches";
import { ProjectTaskSummary } from "./ProjectTaskSummary";
import "./projectTaskActivity.css";
import { TaskOverview, TaskDiscussion, taskProgressLabel } from "./TaskOverview";

type Member = CoreTaskActivity["members"][number];
type Dispatch = NonNullable<CoreTaskActivity["dispatches"]>[number];
type RoundSection = { dispatch: Dispatch; entries: CoreTaskActivityEntry[]; entry?: never };
type SingleSection = { entry: CoreTaskActivityEntry; dispatch?: never };
type ActivitySection = SingleSection | RoundSection;

function isUserReply(entry: CoreTaskActivityEntry) {
  return (
    (entry.kind === "managerUpdate" || entry.kind === "summary") &&
    (entry.userFacing ||
      entry.id.startsWith("sent/") ||
      (entry.kind === "summary" && entry.recipientRole === "user"))
  );
}

function activitySections(activity: CoreTaskActivity) {
  const members = new Map(activity.members.map((member) => [member.id, member]));
  const dispatches = new Map(activity.dispatches?.map((dispatch) => [dispatch.memberId, dispatch]));
  // Old servers can return the full journal even when the client requested stage progress.
  // A result attached to the original dispatch is a delivery; a reply in its own discussion isn't.
  const legacyComments = new Map(activity.comments?.map((c) => [c.memberId, c]));
  const discussionRows = new Set(
    activity.entries.flatMap((entry) =>
      entry.memberId && entry.id === `comment/${entry.memberId}` ? [entry.memberId] : [],
    ),
  );
  const entriesOnPage = activity.entries.filter((entry) => {
    if (entry.discussion) return true;
    if (entry.id.startsWith("comment/")) return false;
    const id = entry.memberId;
    if (!id) return true;
    const onMain = entry.sourceThreadId != null && entry.sourceThreadId === activity.rootThreadId;
    if (entry.kind === "request" && onMain) return true;
    const comment = legacyComments.get(id);
    return (
      (!discussionRows.has(id) ||
        (entry.kind === "delivery" && entry.sourceId != null && entry.sourceId !== id)) &&
      (!comment || (comment.quotedMemberId === id && entry.kind !== "request"))
    );
  });
  for (const entry of entriesOnPage) {
    if (
      entry.kind === "dispatch" &&
      entry.memberId &&
      !dispatches.has(entry.memberId) &&
      entry.id === `dispatch/${entry.memberId}`
    ) {
      dispatches.set(entry.memberId, { memberId: entry.memberId, at: entry.at, text: entry.text });
    }
  }
  for (const entry of entriesOnPage) {
    if (!entry.memberId || dispatches.has(entry.memberId)) continue;
    const member = members.get(entry.memberId);
    if (member) {
      dispatches.set(member.id, {
        memberId: member.id,
        at: entry.at,
        text: member.title || activity.title,
      });
    }
  }
  const sections: ActivitySection[] = [];
  const groups = new Map<Member["id"], CoreTaskActivityEntry[]>();
  for (const entry of entriesOnPage) {
    if (entry.discussion) {
      sections.push({ entry });
      continue;
    }
    if (entry.kind === "request") {
      sections.push({ entry });
      const dispatch = entry.memberId ? dispatches.get(entry.memberId) : undefined;
      if (dispatch && !groups.has(dispatch.memberId)) {
        const entries: CoreTaskActivityEntry[] = [];
        groups.set(dispatch.memberId, entries);
        sections.push({ dispatch, entries });
      }
      continue;
    }
    if (isUserReply(entry) || entry.id.startsWith("followup/")) {
      sections.push({ entry });
      continue;
    }
    const receipt =
      entry.kind === "summary"
        ? entriesOnPage.findLast(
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
      : entry.kind === "summary" && !entry.userFacing
        ? ((receipt?.memberId &&
          entriesOnPage.some(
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
    section.dispatch?.at ?? section.entry?.at ?? "\uffff";
  sections.sort(
    (a, b) =>
      start(a).localeCompare(start(b)) || Number(Boolean(a.dispatch)) - Number(Boolean(b.dispatch)),
  );
  const latestDeliveryId = !activity.destinations
    ? entriesOnPage.findLast((e) => e.kind === "delivery" && subagentCardDetail(e.text))?.id
    : undefined;
  type StageSection = RoundSection & { rounds: RoundSection[]; owners: Map<string, Member> };
  const stageKey = (member: Member | undefined, id: string) =>
    member?.stageTitle
      ? "title/" + member.stageTitle
      : "round/" + (member?.stageAssignmentId ?? id);
  const stages = new Map<string, StageSection>();
  const timeline: Array<StageSection | SingleSection> = [];
  for (const section of sections) {
    if (!section.dispatch) {
      timeline.push(section);
      continue;
    }
    const member = members.get(section.dispatch.memberId);
    const key = stageKey(member, section.dispatch.memberId);
    const stage = stages.get(key);
    if (stage) stage.rounds.push(section);
    else {
      const first: StageSection = { ...section, rounds: [section], owners: new Map() };
      stages.set(key, first);
      timeline.push(first);
    }
  }
  // Entries are paged. Members cover the entire task, oldest assignment first.
  for (const member of activity.members) {
    if (discussionRows.has(member.id) || legacyComments.has(member.id)) continue;
    const stage = stages.get(stageKey(member, member.id));
    if (!stage) continue;
    const owner = member.threadId
      ? JSON.stringify([member.environmentId, member.threadId])
      : member.id;
    const previous = stage.owners.get(owner);
    if (
      !previous ||
      !isOrchestrationV2WorkActive(previous.status) ||
      isOrchestrationV2WorkActive(member.status)
    ) {
      stage.owners.set(owner, member);
    }
  }
  const representative = new Map(
    [...stages.values()].flatMap((stage) =>
      stage.rounds.map((round) => [round.dispatch.memberId, stage.dispatch.memberId] as const),
    ),
  );
  for (const stage of stages.values()) {
    const files = new Map<Member["id"], Set<string>>();
    for (const round of stage.rounds) {
      for (const source of round.dispatch.sources ?? []) {
        const id = representative.get(source.memberId) ?? source.memberId;
        if (id === stage.dispatch.memberId) continue;
        const paths = files.get(id) ?? new Set<string>();
        for (const path of source.files) paths.add(path);
        files.set(id, paths);
      }
    }
    stage.dispatch = {
      ...stage.dispatch,
      sources: Array.from(files, ([memberId, paths]) => ({ memberId, files: [...paths] })),
    };
  }
  return { sections: timeline, latestDeliveryId };
}

const assignmentPromptTitle = /^(?:act as the\b|\[\[)/iu;

function memberTitle(member: Member, fallback: string, shellTitle?: string) {
  return (
    [shellTitle, member.threadTitle, member.title]
      .find((title) => title?.trim() && !assignmentPromptTitle.test(title.trim()))
      ?.trim() ?? fallback
  );
}

function dispatchBody(text: string, name: string) {
  const label = name.replace(/[\\`*_{}[\]<>]/gu, "\\$&");
  return stripDispatchRole(text).replace(/\[\[worker\]\]/giu, () => label);
}

function TaskWorker({
  member,
  host,
  taskKey,
  onDraft,
}: {
  member: Member;
  host: ScopedThreadRef;
  taskKey: string | undefined;
  onDraft: ((text: string) => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const zh = locale === "zh-CN";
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
  const name = memberTitle(member, t("projectTasks.worker"), shell?.title);
  const label = t("chatResidual.pauseTask", { name });
  const pause = async () => {
    if (!target || !runId || !canOperate || runId === pauseRequestedFor) return;
    setPauseRequestedFor(runId);
    const result = await interrupt({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, runId, holdQueue: true },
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
        title={
          target && member.status === "failed"
            ? t("projectActivity.failedWorkerLink", { name })
            : name
        }
        status={member.status}
        shell={runId === shell?.source.activeRunId ? shell : null}
        driver={member.driver}
        providerInstanceId={member.instanceId}
        model={member.model ?? undefined}
        managerAvatar={member.role === "manager" ? (target ?? undefined) : undefined}
      />
      {onDraft &&
        taskKey &&
        target &&
        target.environmentId === host.environmentId &&
        shell?.lineage.parentThreadId === host.threadId &&
        !shell.lineage.sideChat &&
        shell.lineage.relationshipToParent === "subagent" &&
        !shell.archivedAt &&
        !shell.source.activeRunId &&
        member.status === "completed" && (
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={zh ? "复用对话" : "Reuse chat"}
                  className="ms-0.5 inline-flex h-5 items-center gap-0.5 rounded px-1 text-2xs font-medium text-primary hover:bg-accent focus-visible:outline-ring"
                />
              }
            >
              {zh ? "复用" : "Reuse"}
              <ChevronDownIcon className="size-3" aria-hidden />
            </MenuTrigger>
            <MenuPopup side="bottom" align="end">
              <MenuItem
                onClick={() =>
                  onDraft(
                    zh
                      ? `请交给「${name}」继续原任务（threadId=${target.threadId}，projectTaskThreadId=${taskKey}）。本次要求是 `
                      : `Continue the existing task with “${name}” (threadId=${target.threadId}, projectTaskThreadId=${taskKey}). Follow-up request `,
                  )
                }
              >
                {zh ? "续办原任务" : "Continue with this chat"}
              </MenuItem>
              <MenuItem
                onClick={() =>
                  onDraft(
                    zh
                      ? `请复用「${name}」（threadId=${target.threadId}），为以下独立交付新建任务卡，保留原卡状态。新任务是 `
                      : `Reuse “${name}” (threadId=${target.threadId}) on a new card and keep the old card unchanged. New deliverable `,
                  )
                }
              >
                {zh ? "用此对话做新任务" : "New task with this chat"}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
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
  assignmentLink = false,
}: {
  member: Member | undefined;
  role: CoreTaskActorRole | undefined | null;
  entry?: CoreTaskActivityEntry | undefined;
  host: ScopedThreadRef;
  assignmentLink?: boolean;
}) {
  const { t } = useI18n();
  const env = useEnvironment(member?.environmentId ?? null);
  const target =
    member?.threadId && (!member.environmentId || env)
      ? scopeThreadRef(member.environmentId ?? host.environmentId, member.threadId)
      : null;
  if (member)
    return (
      <>
        {(role === "manager" || role === "worker") && (
          <span className="text-muted-foreground">{t(roleLabels[role])}</span>
        )}
        <ProjectWorkerLink
          host={host}
          target={target}
          title={memberTitle(
            member,
            t(role && role !== "unknown" ? roleLabels[role] : "projectTasks.worker"),
          )}
          driver={member.driver}
          providerInstanceId={member.instanceId}
          model={member.model ?? undefined}
          managerAvatar={managerActivityAuthorRef(entry, member, target)}
          status={member.status}
          showStatus={assignmentLink}
          appearance={assignmentLink ? "plain" : "chip"}
          size={assignmentLink ? "compact" : "default"}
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

/** Truncate markdown text without cutting through a link, inline code span, or bold marker. */
function truncateMarkdownPreview(text: string, limit = 420): string {
  if (text.length <= limit) return text;
  let cut = limit;
  // Avoid cutting inside `[label](destination)` links (which otherwise exposes raw paths).
  const linkPattern = /!?\[[^\]\n]*\]\([^)\n]*\)/gu;
  for (const match of text.matchAll(linkPattern)) {
    const start = match.index;
    const end = start + match[0].length;
    if (start < cut && cut < end) {
      cut = start;
      break;
    }
  }
  // Avoid cutting inside inline code or unclosed `**` spans.
  const slice = text.slice(0, cut);
  const backticks = (slice.match(/`/gu) ?? []).length;
  if (backticks % 2 === 1) {
    const lastTick = slice.lastIndexOf("`");
    if (lastTick > 0) cut = lastTick;
  }
  const bolds = (text.slice(0, cut).match(/\*\*/gu) ?? []).length;
  if (bolds % 2 === 1) {
    const lastBold = text.slice(0, cut).lastIndexOf("**");
    if (lastBold > 0) cut = lastBold;
  }
  // If an unmatched `[` remains near the cut (e.g. truncated link start), back up before it.
  const afterTrim = text.slice(0, cut);
  const openBracket = afterTrim.lastIndexOf("[");
  if (openBracket > 0 && afterTrim.indexOf("]", openBracket) === -1) {
    cut = openBracket;
  }
  const trimmed = text.slice(0, Math.max(1, cut)).trimEnd();
  return trimmed + "…";
}

/** Receipts do not store a historical cwd; use only the producer's currently known checkout. */
function ChildDeliveryBody({
  text,
  target,
  host,
}: {
  text: string;
  target: ScopedThreadRef | undefined;
  host: ScopedThreadRef;
}) {
  // Other environments keep their existing unbased relative-link handling.
  const local = target?.environmentId === host.environmentId ? target : null;
  const shell = useQuietThreadShell(local);
  const project = useProject(
    local && shell && !shell.deletedAt
      ? scopeProjectRef(local.environmentId, shell.projectId)
      : null,
  );
  return (
    <ActivityBody
      text={text}
      thread={target}
      cwd={shell && project ? (shell.worktreePath ?? project.workspaceRoot) : undefined}
    />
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
        text={long && !expanded ? truncateMarkdownPreview(text, 420) : text}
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

/** The actual brief, not a second headline inferred from a stage title. */
function AssignmentBrief({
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
  const full = text.trim();
  if (!full) return null;
  const preview = truncateMarkdownPreview(full.split("\n", 1)[0]!, 160);
  return (
    <>
      <ActivityBody
        text={expanded ? full : preview}
        collapsible={false}
        thread={thread}
        cwd={cwd}
      />
      {preview !== full && (
        <Button
          size="xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
          {t(expanded ? "projectActivity.less" : "projectActivity.brief")}
        </Button>
      )}
    </>
  );
}

function ActivityTimelineRow({
  kind,
  children,
  ...props
}: Omit<ComponentProps<"li">, "className"> & { kind?: CoreTaskActivityEntry["kind"] }) {
  const markerBorder =
    kind === "summary" || kind === "delivery"
      ? "border-success"
      : kind === "failed"
        ? "border-destructive"
        : "border-muted-foreground/65";
  return (
    <li {...props} className="relative ms-2 min-w-0 border-s border-border pb-2 ps-4">
      <span
        aria-hidden
        data-task-timeline-marker
        className={`pointer-events-none absolute -start-1 top-4 size-[7px] rounded-full border bg-background ${markerBorder}`}
      />
      {children}
    </li>
  );
}

function ActivityCard({
  entry,
  members,
  host,
  cwd,
  formatTime,
  mainRequest,
  legacyReceipt,
  outcomeTarget,
}: {
  entry: CoreTaskActivityEntry;
  members: ReadonlyMap<Member["id"], Member>;
  host: ScopedThreadRef;
  cwd: string | undefined;
  formatTime: (at: string | null) => string;
  mainRequest: boolean;
  legacyReceipt?: CoreTaskActivityEntry;
  outcomeTarget?: Ref<HTMLElement>;
}) {
  const { t } = useI18n();
  const { kind } = entry;
  const assignment = entry.memberId ? members.get(entry.memberId) : undefined;
  const handoff = kind === "dispatch" || kind === "received";
  const delivery = kind === "delivery";
  const revised = delivery && entry.sourceId && entry.sourceId !== entry.memberId;
  const participants = activityParticipants(entry);
  const receipt = legacyReceipt && activityParticipants(legacyReceipt);
  const dispatch = kind === "dispatch";
  const instruction = dispatch && entry.id.startsWith("instruction/");
  const legacyParent = dispatch && !entry.actorRole ? entry.parentMemberId : null;
  const actorId = participants.actorId ?? legacyParent;
  const actorRole = legacyParent
    ? "manager"
    : (participants.actorRole ?? (delivery ? (assignment?.role ?? "worker") : null));
  const recipientId =
    participants.recipientId ?? (delivery ? (receipt?.actorId ?? entry.parentMemberId) : null);
  // A member used only to group the stage is not evidence that anyone sent it feedback.
  const directedUpdate =
    entry.recipientRole === "worker" ||
    entry.recipientRole === "manager" ||
    !!entry.recipientMemberId;
  const userReply = isUserReply(entry);
  const stageSummary =
    kind === "managerUpdate" && actorRole === "boss" && !directedUpdate && !userReply;
  const recipientRole = stageSummary
    ? null
    : (participants.recipientRole ??
      (userReply ? "user" : mainRequest ? "boss" : null) ??
      (delivery ? (receipt?.actorRole ?? (entry.parentMemberId ? "manager" : "boss")) : null));
  const actor = actorId ? members.get(actorId) : undefined;
  const recipient = recipientId ? members.get(recipientId) : undefined;
  const childDelivery = delivery && actorRole !== "boss" && actorRole !== "user";
  const bodyMember = childDelivery
    ? actorId
      ? actor
      : assignment
    : actorRole === "boss" && !handoff
      ? undefined
      : (assignment ?? actor ?? recipient);
  const env = useEnvironment(bodyMember?.environmentId ?? null);
  const target =
    bodyMember?.threadId && (!bodyMember.environmentId || env)
      ? scopeThreadRef(bodyMember.environmentId ?? host.environmentId, bodyMember.threadId)
      : undefined;
  const outcome = kind === "failed" || kind === "interrupted" || kind === "cancelled" || delivery;
  const worker = recipient ?? assignment;
  const text =
    kind === "dispatch"
      ? dispatchBody(
          entry.text,
          worker
            ? memberTitle(worker, t("projectTasks.worker"))
            : t("projectActivity.executionAgent"),
        )
      : outcome && !subagentCardDetail(entry.text)
        ? ""
        : entry.text;
  const receivedAt = entry.receivedAt ?? legacyReceipt?.at;
  const laterReceipt = receivedAt && receivedAt !== entry.at ? receivedAt : null;
  const action = instruction
    ? t("projectActivity.instruction")
    : delivery
      ? t(revised ? "projectActivity.updatedDelivery" : "projectActivity.delivery")
      : stageSummary
        ? t("projectActivity.stageSummary")
        : userReply
          ? t(kind === "summary" ? "projectActivity.finalReply" : "projectActivity.progressReply")
          : t(`projectActivity.${kind}`);
  // "received" is authored by the receiver, while memberId identifies the assignment that reported.
  const received = kind === "received";
  const from = received ? assignment : actor;
  const fromRole = received ? assignment?.role : actorRole;
  const to = received ? actor : recipient;
  const toRole = received ? actorRole : recipientRole;
  const hasFrom = Boolean(from || (fromRole && fromRole !== "unknown"));
  const hasTo = Boolean(to || (toRole && toRole !== "unknown"));
  const bodyCwd =
    bodyMember?.environmentId && bodyMember.environmentId !== host.environmentId ? undefined : cwd;
  const bodyThread = bodyMember ? target : host;
  return (
    <ActivityTimelineRow kind={kind} data-task-event={kind} data-task-event-id={entry.id}>
      <article
        ref={outcomeTarget}
        tabIndex={outcomeTarget ? -1 : undefined}
        aria-label={action}
        data-task-journal-entry={text || dispatch || outcomeTarget ? "" : undefined}
        data-task-handoff={dispatch ? (instruction ? "instruction" : "assignment") : undefined}
        className={text || dispatch ? "min-w-0" : "min-w-0 px-1 py-1.5"}
      >
        <header className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 text-xs leading-5">
          <div className="min-w-0 flex-1 basis-36">
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
              {dispatch &&
                (instruction ? (
                  <CornerDownRightIcon aria-hidden className="size-3.5" />
                ) : (
                  <SendIcon aria-hidden className="size-3.5" />
                ))}
              {delivery && text && (
                <FileCheck2Icon aria-hidden className="size-3.5 shrink-0 text-success" />
              )}
              {action}
            </span>
            {(hasFrom || hasTo) && (
              <div
                data-task-participants
                className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted-foreground"
              >
                {hasFrom && (
                  <span
                    data-task-sender
                    className="inline-flex min-w-0 max-w-full items-center gap-1"
                  >
                    <span className="sr-only">{t("projectActivity.from")}</span>
                    <Participant
                      member={from}
                      role={fromRole}
                      entry={received ? undefined : entry}
                      host={host}
                    />
                  </span>
                )}
                {hasFrom && hasTo && <ArrowRightIcon aria-hidden className="size-3 shrink-0" />}
                {hasTo && (
                  <span
                    data-task-recipient
                    className="inline-flex min-w-0 max-w-full items-center gap-1"
                  >
                    <span className="sr-only">{t("projectActivity.to")}</span>
                    <Participant
                      member={to}
                      role={toRole}
                      host={host}
                      assignmentLink={dispatch && !instruction}
                    />
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
            <time
              dateTime={entry.at ?? undefined}
              data-task-event-id={!laterReceipt ? legacyReceipt?.id : undefined}
            >
              {formatTime(entry.at)}
            </time>
            {laterReceipt && (
              <div>
                {t("projectActivity.receiptTime")}{" "}
                <time dateTime={laterReceipt} data-task-event-id={legacyReceipt?.id}>
                  {formatTime(laterReceipt)}
                </time>
              </div>
            )}
          </div>
        </header>
        {dispatch && !instruction && to && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-2xs text-muted-foreground">
            <span>
              {t("projectActivity.assignmentStatus", { status: t(`projectTasks.${to.status}`) })}
            </span>
            {to.model && <span className="max-w-full truncate">{projectModelName(to.model)}</span>}
          </div>
        )}
        {dispatch ? (
          <AssignmentBrief text={text} thread={bodyThread} cwd={bodyCwd} />
        ) : (
          text &&
          (childDelivery ? (
            <ChildDeliveryBody text={text} target={target} host={host} />
          ) : (
            <ActivityBody
              text={text}
              collapsible={kind !== "request"}
              cwd={bodyCwd}
              thread={bodyThread}
            />
          ))
        )}
      </article>
    </ActivityTimelineRow>
  );
}

function ExecutionChatLink({ member, host }: { member: Member; host: ScopedThreadRef }) {
  const { t } = useI18n();
  const env = useEnvironment(member.environmentId);
  if (!member.threadId || (member.environmentId && !env)) return null;
  const target = scopeThreadRef(member.environmentId ?? host.environmentId, member.threadId);
  return (
    <ActivityTimelineRow>
      <ProjectWorkerLink
        host={host}
        target={target}
        title={memberTitle(member, t("projectTasks.worker"))}
        status={member.status}
        driver={member.driver}
        providerInstanceId={member.instanceId}
        model={member.model ?? undefined}
        managerAvatar={member.role === "manager" ? target : undefined}
        appearance="plain"
        size="compact"
      />
    </ActivityTimelineRow>
  );
}

function revealActivityEntry(target: HTMLElement | null) {
  if (!target) return;
  for (
    let node = target.parentElement;
    node && !node.hasAttribute("data-task-journal");
    node = node.parentElement
  ) {
    if (node instanceof HTMLDetailsElement) node.open = true;
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
}

export function ProjectTaskActivityView({
  state,
  task,
  coordinator,
  onSave,
  onDisposition,
  activity,
  fileReview,
  onDraft,
  host,
  projectId,
  offset,
  onPage,
  onBack,
  onDelete,
  onContinue,
}: {
  state?: CoreProjectTask["state"] | "awaitingReview" | "needs_work" | "accepted" | undefined;
  task?: CoreProjectTask | undefined;
  coordinator?: ProjectCoordinator | undefined;
  onSave?: ((patch: ProjectCoordinator) => Promise<boolean>) | undefined;
  onDisposition?: ((value: "open" | "closed") => Promise<void>) | undefined;
  activity: CoreTaskActivity | null;
  fileReview?: CoreProjectTask["fileReview"];
  onDraft?: ((prompt: string) => void) | undefined;
  host: ScopedThreadRef;
  projectId: ProjectId;
  offset: number;
  onPage: (offset: number) => void;
  onBack: () => void;
  onContinue?: (() => void) | undefined;
  onDelete?: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const [deleting, setDeleting] = useState(false);
  const deliveryTarget = useRef<HTMLElement>(null);
  const discussionTarget = useRef<HTMLElement>(null);
  const issueTarget = useRef<HTMLElement>(null);
  const pendingJump = useRef<{ offset: number; target: typeof deliveryTarget } | null>(null);
  const project = useProject(scopeProjectRef(host.environmentId, projectId));
  const day = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" });
  const clock = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const byId = new Map(activity?.members.map((m) => [m.id, m]));
  const { sections, latestDeliveryId } = activity
    ? activitySections(activity)
    : { sections: [], latestDeliveryId: undefined };
  const destinations = activity?.destinations;
  const delivery = destinations?.delivery;
  const issue =
    state === "attention"
      ? destinations?.failed
      : state === "stopped"
        ? destinations?.stopped
        : null;
  const deliveryId = delivery != null ? activity?.entries[delivery - offset]?.id : latestDeliveryId;
  const issueId = issue != null ? activity?.entries[issue - offset]?.id : undefined;
  const changePage = (next: number, target?: typeof deliveryTarget) => {
    pendingJump.current = target ? { offset: next, target } : null;
    onPage(next);
  };
  const jump = (index: number | null | undefined, target: typeof deliveryTarget) => {
    if (index != null && (index < offset || index >= offset + CORE_TASK_ACTIVITY_PAGE_SIZE)) {
      const page = index - (index % CORE_TASK_ACTIVITY_PAGE_SIZE);
      changePage(page, target);
      return;
    }
    revealActivityEntry(target.current);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveal the requested record after its page has mounted.
  useLayoutEffect(() => {
    const request = pendingJump.current;
    if (!request || request.offset !== offset || !activity) return;
    pendingJump.current = null;
    revealActivityEntry(request.target.current);
  }, [offset, activity]);
  const rounds = sections.flatMap((section) => (section.dispatch ? [section.dispatch] : []));
  const sourceNames = (dispatch: Dispatch | undefined) => [
    ...new Set(
      dispatch?.sources?.flatMap(({ memberId }) => {
        const source = byId.get(memberId);
        return source ? [source.stageTitle || memberTitle(source, t("projectTasks.worker"))] : [];
      }),
    ),
  ];
  const formatTime = (at: string | null) =>
    at ? clock.format(new Date(at)) : t("projectActivity.unknownTime");
  const sectionTime = (section: ActivitySection) =>
    section.dispatch?.at ?? section.entry?.at ?? null;
  const renderEntry = (entry: CoreTaskActivityEntry, legacyReceipt?: CoreTaskActivityEntry) =>
    entry.discussion && task ? (
      <TaskDiscussion
        key={entry.id}
        discussion={entry.discussion}
        host={host}
        task={task}
        onDraft={onDraft}
        onSave={onSave}
        target={
          destinations?.discussion != null &&
          activity?.entries[destinations.discussion - offset]?.id === entry.id
            ? discussionTarget
            : undefined
        }
      />
    ) : (
      <ActivityCard
        key={entry.id}
        entry={entry}
        members={byId}
        host={host}
        cwd={project?.workspaceRoot}
        formatTime={formatTime}
        mainRequest={
          entry.kind === "request" &&
          entry.sourceThreadId != null &&
          entry.sourceThreadId === activity?.rootThreadId
        }
        {...(entry.id === deliveryId
          ? { outcomeTarget: deliveryTarget }
          : entry.id === issueId
            ? { outcomeTarget: issueTarget }
            : {})}
        {...(legacyReceipt ? { legacyReceipt } : {})}
      />
    );
  const renderRoundEntries = (entries: CoreTaskActivityEntry[], assignee: Member | undefined) => {
    const dispatch = entries.find((entry) => entry.kind === "dispatch");
    const delivery = entries.find((entry) => entry.kind === "delivery");
    const receipt = delivery?.sourceId
      ? entries.find((entry) => entry.kind === "received")
      : undefined;
    const hasChatLink =
      assignee &&
      entries.some((entry) => {
        const { actorId, recipientId } = activityParticipants(entry);
        return actorId === assignee.id || recipientId === assignee.id;
      });
    const link = assignee && !hasChatLink && (
      <ExecutionChatLink key="execution-chat" member={assignee} host={host} />
    );
    const anchor = dispatch ?? entries[0];
    return entries.flatMap((entry) => {
      const card =
        entry === receipt ? null : renderEntry(entry, entry === delivery ? receipt : undefined);
      if (entry !== anchor || !link) return [card];
      return dispatch ? [card, link] : [link, card];
    });
  };
  const taskKey = activity ? coreTaskKeyFromCard(activity.taskId) : undefined;
  const settled =
    task?.state === "closed" || task?.state === "completed" || task?.reviewStatus === "accepted";
  const grouped = new Map<number, CoreTaskActivityEntry[]>();
  const included = new Set<number>();
  if (
    task &&
    !task.executing &&
    !task.pendingSubmission &&
    task.state !== "attention" &&
    task.state !== "stopped"
  ) {
    for (let i = 0; i < sections.length; i++) {
      const first = sections[i]?.entry;
      if (first?.kind !== "question" || !first.at) continue;
      const items = [first];
      for (let j = i + 1; j < sections.length; j++) {
        const e = sections[j]?.entry;
        if (
          !e?.at ||
          e.discussion ||
          day.format(new Date(e.at)) !== day.format(new Date(first.at)) ||
          !(
            e.kind === "question" ||
            e.kind === "answer" ||
            (e.kind === "managerUpdate" && !isUserReply(e))
          )
        )
          break;
        items.push(e);
      }
      if (items.at(-1)?.kind !== "answer") continue;
      grouped.set(i, items);
      for (let j = 1; j < items.length; j++) included.add(i + j);
      i += items.length - 1;
    }
  }
  const workers = taskWorkerThreads(activity?.members ?? [], host.environmentId);
  return (
    <section
      aria-label={t("projectActivity.title")}
      data-task-journal
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div
        key={offset}
        data-task-journal-scroll
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2"
      >
        <div className="flex items-center justify-between gap-2">
          <Button size="xs" variant="ghost-muted" onClick={onBack}>
            <ArrowLeftIcon />
            {t("projectActivity.back")}
          </Button>
          {onDelete && (
            <Button
              size="icon-xs"
              variant="ghost-destructive"
              disabled={deleting}
              aria-label={t("projectTasks.delete")}
              title={t("projectTasks.delete")}
              onClick={() => {
                if (deleting) return;
                setDeleting(true);
                void onDelete().finally(() => setDeleting(false));
              }}
            >
              <Trash2Icon />
            </Button>
          )}
        </div>
        {activity ? (
          <WorkerLinkTask value={taskKey ? { id: taskKey, title: activity.title } : undefined}>
            <header className="mb-3 mt-2 border-b border-border/65 pb-2">
              {(activity.number !== null ||
                (activity.rootThreadId && activity.rootThreadId !== host.threadId)) && (
                <div className="mb-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  {activity.number !== null && (
                    <span className="font-medium tabular-nums">#{activity.number}</span>
                  )}
                  {activity.rootThreadId && activity.rootThreadId !== host.threadId && (
                    <ProjectWorkerLink
                      target={scopeThreadRef(host.environmentId, activity.rootThreadId)}
                      host={host}
                      title={locale === "zh-CN" ? "原对话" : "Original chat"}
                      status="completed"
                      showStatus={false}
                      appearance="plain"
                      size="compact"
                    />
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="min-w-0 text-base font-semibold leading-snug break-words">
                  {activity.title || t("projectTasks.untitled")}
                </h3>
                {state && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${settled ? "bg-success/10 text-success" : task?.executing ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}
                    >
                      {state === "attention" && (
                        <CircleAlertIcon aria-hidden className="size-3.5 text-destructive" />
                      )}
                      {state === "stopped" && (
                        <CircleStopIcon aria-hidden className="size-3.5 text-muted-foreground" />
                      )}
                      {t("projectTasks.taskStatus", {
                        state:
                          task?.discussionCount !== undefined
                            ? taskProgressLabel(task, locale === "zh-CN")
                            : t(`projectTasks.${state}`),
                      })}
                    </span>
                    {issue != null && (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        onClick={() => jump(issue, issueTarget)}
                      >
                        {t(
                          state === "attention"
                            ? "projectActivity.jumpToFailure"
                            : "projectActivity.jumpToStop",
                        )}
                        <ArrowRightIcon />
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {workers.size > 0 ? (
                  <>
                    <span>{t("projectActivity.workerThreads")}</span>
                    <ul
                      aria-label={t("projectActivity.workerThreads")}
                      className="flex min-w-0 flex-wrap gap-1"
                    >
                      {Array.from(workers, ([key, member]) => (
                        <TaskWorker
                          key={key}
                          member={member}
                          host={host}
                          taskKey={taskKey}
                          onDraft={onDraft}
                        />
                      ))}
                    </ul>
                  </>
                ) : (
                  <span>{t("projectActivity.noWorkerThreads")}</span>
                )}
              </div>
              {task?.discussionCount !== undefined && (
                <TaskOverview
                  task={task}
                  activity={activity}
                  coordinator={coordinator}
                  onSave={onSave}
                  onDraft={onDraft}
                  onDisposition={onDisposition}
                  onDiscussion={
                    destinations?.discussion != null
                      ? () => jump(destinations.discussion, discussionTarget)
                      : undefined
                  }
                />
              )}
              <ProjectTaskSummary
                activity={activity}
                host={host}
                fileReview={fileReview}
                onDraft={onDraft}
                interrupted={state === "attention" || state === "stopped"}
                reviewOnly={state === "needs_work"}
              />
            </header>
            <div className="mb-1 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <h4 className="text-xs font-semibold text-foreground">
                {t("projectActivity.title")}
              </h4>
              {(delivery != null || latestDeliveryId) && (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => jump(delivery, deliveryTarget)}
                >
                  <ArrowDownToLineIcon />
                  {t(
                    destinations
                      ? "projectActivity.latestDelivery"
                      : "projectActivity.jumpToDelivery",
                  )}
                </Button>
              )}
            </div>
            <DispatchBranches rounds={rounds}>
              <ol
                aria-label={t("projectActivity.title")}
                className="[&>[data-task-event]>article]:ms-2"
              >
                {sections.map((section, index) => {
                  if (included.has(index)) return null;
                  const exchange = grouped.get(index);
                  const dispatch = section.dispatch;
                  const entry = section.dispatch ? null : section.entry;
                  const at = sectionTime(section);
                  const previous = sections[index - 1];
                  const previousAt = previous && sectionTime(previous);
                  const date = at ? day.format(new Date(at)) : null;
                  const newDay = date && (!previousAt || date !== day.format(new Date(previousAt)));
                  const assignee = dispatch && byId.get(dispatch.memberId);
                  const statuses = section.dispatch
                    ? Array.from(section.owners.values(), (member) => member.status)
                    : [];
                  const stageStatus =
                    statuses.find(isOrchestrationV2WorkActive) ??
                    statuses.find((status) => status === "failed") ??
                    statuses.find((status) => status !== "completed") ??
                    statuses.at(-1);
                  const linkedThreads = new Set<string>();
                  const name = assignee ? memberTitle(assignee, t("projectTasks.worker")) : "";
                  const assignmentTitle = assignee?.title.trim();
                  const distinctTitle =
                    !!assignmentTitle &&
                    assignmentTitle !== name &&
                    !assignmentPromptTitle.test(assignmentTitle) &&
                    activity.members.filter((member) => member.title.trim() === assignmentTitle)
                      .length === 1;
                  const sources = sourceNames(dispatch);
                  return (
                    <Fragment key={dispatch ? `round/${dispatch.memberId}` : section.entry?.id}>
                      {newDay && (
                        <li className="mb-1.5 mt-3 pl-1 text-2xs font-medium text-muted-foreground">
                          {date}
                        </li>
                      )}
                      {section.dispatch ? (
                        <ActivityTimelineRow>
                          <details
                            data-round={section.dispatch.memberId}
                            className="group/round min-w-0 rounded-lg border border-border/65 bg-card"
                          >
                            <summary className="flex min-w-0 cursor-pointer list-none items-start gap-2 rounded-lg px-2.5 py-2.5 hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                              <ChevronRightIcon
                                aria-hidden
                                data-task-journal-chevron
                                className="mt-0.5 size-4 shrink-0 text-muted-foreground group-open/round:rotate-90"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="line-clamp-2 text-sm font-semibold break-words">
                                  {assignee?.stageTitle ||
                                    dispatchSummary(
                                      section.dispatch.text,
                                      (distinctTitle ? assignmentTitle : name) ||
                                        t("projectActivity.brief"),
                                      distinctTitle,
                                    )}
                                </span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                                  {stageStatus && (
                                    <span className="inline-flex items-center gap-1">
                                      <WorkerStatusRing
                                        state={stageStatus}
                                        label={t(`projectTasks.${stageStatus}`)}
                                      />
                                      <span aria-hidden>{t(`projectTasks.${stageStatus}`)}</span>
                                    </span>
                                  )}
                                  {statuses.length > 1 && (
                                    <span>
                                      {t("projectActivity.finishedWorkers", {
                                        completed: statuses.filter(
                                          (status) => status === "completed",
                                        ).length,
                                        total: statuses.length,
                                      })}
                                    </span>
                                  )}
                                  {at && <time dateTime={at}>{formatTime(at)}</time>}
                                </span>
                              </span>
                            </summary>
                            <ol className="min-w-0 px-2.5 pb-1">
                              {sources.length > 0 && (
                                <li className="mb-1 text-2xs text-muted-foreground">
                                  {t("projectActivity.branchFrom", {
                                    names: sources.join(locale === "zh-CN" ? "、" : ", "),
                                  })}
                                </li>
                              )}
                              {section.rounds.map((round) => {
                                const member = byId.get(round.dispatch.memberId);
                                const key =
                                  member?.threadId &&
                                  JSON.stringify([member.environmentId, member.threadId]);
                                const showLink = key && !linkedThreads.has(key);
                                if (key) linkedThreads.add(key);
                                return (
                                  <Fragment key={round.dispatch.memberId}>
                                    {renderRoundEntries(
                                      round.entries,
                                      showLink ? member : undefined,
                                    )}
                                  </Fragment>
                                );
                              })}
                            </ol>
                          </details>
                        </ActivityTimelineRow>
                      ) : exchange ? (
                        <ActivityTimelineRow>
                          <details className="group/exchange min-w-0 rounded-lg border border-border/65 bg-card">
                            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-2 text-xs hover:bg-accent/60 [&::-webkit-details-marker]:hidden">
                              <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground group-open/exchange:rotate-90" />
                              <span className="shrink-0 font-medium">
                                {locale === "zh-CN" ? "沟通记录" : "Questions and answers"} ·{" "}
                                {exchange.length}
                              </span>
                              <span className="min-w-0 truncate text-muted-foreground">
                                {exchange[0]?.text}
                              </span>
                            </summary>
                            <ol className="px-2 pb-1">{exchange.map((e) => renderEntry(e))}</ol>
                          </details>
                        </ActivityTimelineRow>
                      ) : entry ? (
                        renderEntry(entry)
                      ) : null}
                    </Fragment>
                  );
                })}
              </ol>
            </DispatchBranches>
            {!sections.length && (
              <p className="p-2 text-xs text-muted-foreground">{t("projectActivity.noHistory")}</p>
            )}
            {(offset > 0 || offset + activity.entries.length < activity.total) && (
              <div className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
                {activity.entries.length > 0 &&
                  t(
                    activity.entries.length === 1
                      ? "projectActivity.singlePosition"
                      : "projectActivity.range",
                    {
                      first: offset + 1,
                      last: offset + activity.entries.length,
                      total: activity.total,
                    },
                  )}
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("projectActivity.earlier")}
                  disabled={!offset}
                  onClick={() => changePage(Math.max(0, offset - CORE_TASK_ACTIVITY_PAGE_SIZE))}
                >
                  <ChevronLeftIcon />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("projectActivity.later")}
                  disabled={offset + activity.entries.length >= activity.total}
                  onClick={() => changePage(offset + CORE_TASK_ACTIVITY_PAGE_SIZE)}
                >
                  <ChevronRightIcon />
                </Button>
              </div>
            )}
          </WorkerLinkTask>
        ) : (
          <p className="p-2 text-sm text-muted-foreground">{t("projectActivity.noTask")}</p>
        )}
      </div>
      {onContinue && (
        <Button size="xs" variant="ghost-muted" onClick={onContinue}>
          {t("projectTasks.continue")}
        </Button>
      )}
    </section>
  );
}
