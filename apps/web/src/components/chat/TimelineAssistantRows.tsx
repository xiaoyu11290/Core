import {
  ProjectMainContext,
  ProjectTaskHistoryContext,
  ProjectReportTargets,
  ProjectWorkerTargets,
} from "./projectTimelineContext";
import {
  projectReportFooter,
  type ProjectReportTarget,
} from "@t3tools/client-runtime/coreProjectTimeline";
import { resolveDiffPathForWorkspace } from "../../diffFileActions";
import { useRightPanelStore } from "../../rightPanelStore";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/markdownPipeline";
import { MessageId, type RunId, type ScopedThreadRef, type TurnItemId } from "@t3tools/contracts";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import { agentWorkingDirectories } from "@t3tools/client-runtime/workspace-basename-lookup";
import { memo, use, useState } from "react";
import { type ChatMessage, type TurnDiffSummary } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { GitForkIcon, ListChecksIcon, ReplyIcon } from "lucide-react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "~/lib/composerContextRecords";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import { checkpointFileTotals } from "@t3tools/client-runtime/state/thread-checkpoints";
import { ChangedFilesCard } from "./ChangedFilesTree";
import { useFileContextMenuHandler } from "../../fileContextMenu";
import {
  readResponseSubagents,
  useAssistantMessageText,
  useProject,
  useQuietThreadShell,
} from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { resolveAssistantMessageCopyState } from "./MessagesTimeline.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { useUiStateStore } from "~/uiStateStore";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { readThreadTurnItems } from "../../state/entities";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { type ModelVendorAvatar } from "@t3tools/client-runtime/model-vendor-avatars";
import { VendorAvatar } from "./VendorAvatar";
import { ProjectWorkerLink } from "./ProjectWorkerLink";
import { ProjectTaskLink } from "./ProjectTaskLink";
import { linkedTaskIds } from "@t3tools/client-runtime/projectReply";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadLinkRefs } from "@t3tools/shared/threadLinks";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { vcsEnvironment } from "../../state/vcs";

const NO_VCS_STATUS = Atom.make(AsyncResult.initial());

export function AssistantAuthor({
  avatar,
  thought,
}: {
  avatar: ModelVendorAvatar | undefined;
  thought?: string | undefined;
}) {
  if (!avatar) return <MessageAuthorHeading>Core</MessageAuthorHeading>;
  return (
    <h3
      data-assistant-author=""
      className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-foreground"
    >
      <VendorAvatar avatar={avatar} size={32} decorative />
      {avatar.name}
      {thought && <span className="text-xs font-normal text-muted-foreground">{thought}</span>}
    </h3>
  );
}

function ProjectReportThreadLink({
  target,
  host,
  fallbackTitle,
}: {
  target: ProjectReportTarget;
  host: ScopedThreadRef | null;
  fallbackTitle: string;
}) {
  const thread = useQuietThreadShell(target.ref);
  const worker = use(ProjectWorkerTargets).get(scopedThreadKey(target.ref));
  return (
    <ProjectWorkerLink
      {...(host ? { host } : {})}
      target={target.ref}
      assignment={target.assignment}
      title={thread?.title.trim() || target.title || fallbackTitle}
      shell={thread}
      driver={target.driver ?? worker?.driver}
      providerInstanceId={target.providerInstanceId ?? worker?.providerInstanceId}
      model={target.model}
      status={target.status ?? worker?.status ?? "idle"}
      appearance="plain"
      size="compact"
    />
  );
}

export function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const { locale, t: controlsT } = useI18n();
  const ctx = use(TimelineRowCtx);
  // The timeline holds a streaming message's row while only its text grows.
  const isProjectMain = use(ProjectMainContext);
  const liveText = useAssistantMessageText(
    row.message.streaming ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const text = liveText ?? row.message.text;
  const messageText =
    text ||
    (row.message.streaming || row.suppressEmptyResponse ? "" : controlsT("chatControls.copy79"));
  const item = row.projectedItem?.item;
  const phase = item?.type === "assistant_message" ? item.phase : undefined;
  const interim = phase === "commentary" || phase === "partial_answer";
  const itemId = row.projectedItem?.sourceItemId;
  const threadRef = ctx.threadRef;
  const canBeReviewing = interim || (phase === undefined && row.message.streaming);
  const reviewing =
    canBeReviewing &&
    threadRef !== null &&
    itemId !== undefined &&
    readResponseSubagents(threadRef, itemId).length > 0;
  const { reports } = use(ProjectTaskHistoryContext);
  const report =
    isProjectMain &&
    row.message.runId &&
    (!interim || phase === "partial_answer") &&
    !row.message.streaming
      ? reports.get(row.message.runId)
      : undefined;
  const environmentId = ctx.activeThreadEnvironmentId;
  const footer =
    isProjectMain && !interim && !row.message.streaming
      ? projectReportFooter(messageText, environmentId)
      : null;
  const taskCards = interim ? [] : (report?.taskCards ?? []);
  const body = footer?.body ?? messageText;
  const linkedCards = threadRef && taskCards.length ? linkedTaskIds(body, threadRef) : null;
  const missingTaskLinks = linkedCards ? taskCards.filter((task) => !linkedCards.has(task.id)) : [];
  const reportTargets =
    report?.targets.length || footer
      ? new Map(
          [...(footer?.targets ?? []), ...(report?.targets ?? [])].map((target) => [
            scopedThreadKey(target.ref),
            target,
          ]),
        )
      : null;
  const bodyTargets = reportTargets
    ? new Set(threadLinkRefs(body, environmentId).map(scopedThreadKey))
    : null;
  const remainingTargets =
    reportTargets && !interim
      ? [...reportTargets.values()].filter(
          ({ ref }) =>
            !bodyTargets?.has(scopedThreadKey(ref)) &&
            (taskCards.length === 0 ||
              footer?.targets.some(
                (target) => scopedThreadKey(target.ref) === scopedThreadKey(ref),
              )),
        )
      : [];
  const showStage = interim || reviewing;
  const stage = reviewing
    ? "review"
    : phase === "commentary"
      ? "progress"
      : phase === "partial_answer"
        ? "partial"
        : "reply";
  const stageLabel =
    stage === "review"
      ? "Consolidating agent results"
      : stage === "progress"
        ? "Progress update"
        : "Interim reply";

  return (
    <>
      <div
        data-assistant-stage={stage}
        className={cn(
          "relative min-w-0",
          isProjectMain ? "py-0.5" : "px-1 py-1",
          showStage && "border-s border-border/80 ps-3",
        )}
      >
        {!isProjectMain && !ctx.mainChatAvatars && <AssistantAuthor avatar={undefined} />}
        {row.projectElapsedLabel && (
          <p className="mb-2 text-xs font-normal text-muted-foreground tabular-nums">
            {row.projectElapsedLabel}
          </p>
        )}
        {showStage && messageText && (
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-foreground">
            {reviewing && <ListChecksIcon aria-hidden className="size-3.5" />}
            {translateWebSource(locale, stageLabel)}
          </div>
        )}
        <div data-thread-find-text="true">
          <AssistantCitationSource
            messageId={row.message.id}
            {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
            itemKey={row.id}
            request={ctx.citationRequest}
            listRef={ctx.listRef}
          >
            <ProjectReportTargets value={reportTargets}>
              <ChatMarkdown
                text={body}
                renderDeliverables={!isProjectMain && stage === "reply"}
                assistantReply={stage === "reply" || stage === "partial"}
                className={
                  showStage && !isProjectMain ? "text-muted-foreground" : "leading-chat-reply"
                }
                renderInsights
                cwd={ctx.markdownCwd}
                agentDirectories={() =>
                  ctx.threadRef && row.projectedItem
                    ? agentWorkingDirectories(readThreadTurnItems(ctx.threadRef), row.projectedItem)
                    : []
                }
                threadRef={ctx.threadRef ?? undefined}
                isStreaming={Boolean(row.message.streaming)}
                lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
                skills={ctx.skills}
                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                onUseArtifactTemplate={ctx.onUseArtifactTemplate}
                onRunShellCommand={ctx.onRunShellCommand}
                onImageExpand={ctx.onImageExpand}
              />
            </ProjectReportTargets>
          </AssistantCitationSource>
        </div>
        {threadRef && missingTaskLinks.length > 0 && (
          <p className="project-report-links mt-2 flex flex-wrap gap-1.5">
            {missingTaskLinks.map((task) => (
              <ProjectTaskLink
                key={task.id}
                root={threadRef}
                host={threadRef}
                id={task.id}
                title={task.title || (locale === "zh-CN" ? "项目任务" : "Project task")}
              />
            ))}
          </p>
        )}
        {remainingTargets.length > 0 && (
          <p className="project-report-links mt-3 text-foreground" data-project-report-details>
            <span>{locale === "zh-CN" ? "详情见" : "Details in"}</span>
            {remainingTargets.map((target) => (
              <span key={scopedThreadKey(target.ref)}>
                <ProjectReportThreadLink
                  target={target}
                  host={threadRef}
                  fallbackTitle={locale === "zh-CN" ? "执行对话" : "Execution chat"}
                />
              </span>
            ))}
          </p>
        )}
        {ctx.onOpenTurnDiff ? (
          <AssistantChangedFilesSection
            turnSummary={row.assistantTurnDiffSummary}
            routeThreadKey={ctx.routeThreadKey}
            resolvedTheme={ctx.resolvedTheme}
            onOpenTurnDiff={ctx.onOpenTurnDiff}
          />
        ) : null}
        {!row.showAssistantMeta && row.projectedItem?.item.status === "interrupted" ? (
          <div className="mt-1.5 flex">
            <AssistantStatusBadge status="interrupted" />
          </div>
        ) : null}
        {row.showAssistantMeta ? (
          <AssistantMessageMeta
            className="mt-1.5"
            projectedItem={row.projectedItem}
            message={row.message}
            showCopyButton={row.showAssistantCopyButton}
            copyStreaming={row.assistantCopyStreaming}
          />
        ) : null}
      </div>
    </>
  );
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const isProjectMain = use(ProjectMainContext);

  return (
    <div className={cn("min-w-0 py-0.5", !isProjectMain && "px-1")}>
      {!isProjectMain && !ctx.mainChatAvatars && <AssistantAuthor avatar={undefined} />}
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        <ChatMarkdown
          text={row.text}
          renderDeliverables={!isProjectMain}
          assistantReply
          className="leading-chat-reply"
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onRunShellCommand={ctx.onRunShellCommand}
          onImageExpand={ctx.onImageExpand}
        />
      </AssistantCitationSource>
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const { t: controlsT } = useI18n();
  const ctx = use(TimelineRowCtx);
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (
    !canFork ||
    onForkFromRun === undefined ||
    projectedItem.item.runId === null ||
    (ctx.forkSourceThreadId && ctx.forkSourceThreadId !== projectedItem.sourceThreadId)
  )
    return null;
  const runId = projectedItem.item.runId;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
                () => setBusy(false),
              );
            }}
            aria-label={controlsT("chatControls.copy80")}
          />
        }
      >
        <GitForkIcon className={cn("size-3", busy && "animate-pulse")} />
      </TooltipTrigger>
      <TooltipPopup side="top">{controlsT("chatControls.copy80")}</TooltipPopup>
    </Tooltip>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        alwaysVisible
      />
    </div>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
  alwaysVisible = false,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
  alwaysVisible?: boolean;
}) {
  const { locale } = useI18n();
  const ctx = use(TimelineRowCtx);

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-xs tabular-nums transition-opacity duration-200",
        alwaysVisible
          ? "opacity-100"
          : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100",
        className,
      )}
    >
      {projectedItem && projectedItem.item.status !== "completed" ? (
        <AssistantStatusBadge status={projectedItem.item.status} />
      ) : null}
      <AssistantCopyButton
        message={message}
        showCopyButton={showCopyButton}
        streaming={copyStreaming}
      />
      {projectedItem?.item.type === "assistant_message" ? (
        <AssistantForkButton projectedItem={projectedItem} />
      ) : null}
      {!message.streaming && projectedItem ? (
        <AssistantReplyButton message={message} itemId={projectedItem.sourceItemId} />
      ) : null}
      {!message.streaming && (
        <Tooltip>
          <TooltipTrigger render={<p className="text-muted-foreground text-xs tabular-nums" />}>
            {formatDayAwareTimestamp(
              message.updatedAt,
              ctx.timestampFormat,
              undefined,
              undefined,
              locale,
            )}
          </TooltipTrigger>
          <TooltipPopup>
            {formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat, locale)}
          </TooltipPopup>
        </Tooltip>
      )}
    </div>
  );
}

function AssistantReplyButton({ message, itemId }: { message: ChatMessage; itemId: TurnItemId }) {
  const ctx = use(TimelineRowCtx);
  const { t } = useI18n();
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = () => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].find(
      (element) =>
        element.dataset.assistantCitationSource === message.id &&
        element.dataset.assistantCitationThread === threadRef.threadId &&
        element.dataset.assistantCitationEnvironment === threadRef.environmentId,
    );
    const opening = captureAssistantMessageOpening(source ?? null, message.text);
    if (!opening) return;
    onReplyToResponse(
      responseContextRecord({
        citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
        itemId,
        subagents: readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            onClick={reply}
            aria-label={t("projectActivity.quoteComment")}
          />
        }
      >
        <ReplyIcon className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">{t("projectActivity.quoteComment")}</TooltipPopup>
    </Tooltip>
  );
}

function AssistantStatusBadge({ status }: { status: string }) {
  return (
    <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {status}
    </span>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" />;
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <ProposedPlanCard
        planMarkdown={row.proposedPlan.planMarkdown}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef ?? undefined}
        cwd={ctx.markdownCwd}
        workspaceRoot={ctx.workspaceRoot}
        findActive={ctx.findActive}
      />
    </div>
  );
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);

  if (ctx.renderHtmlRender) {
    return <div className="min-w-0 px-1">{ctx.renderHtmlRender(row)}</div>;
  }
  return (
    <div className="min-w-0 px-1">
      <HtmlRenderFrame
        key={row.htmlRender.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        htmlRender={row.htmlRender}
        threadRef={ctx.threadRef ?? undefined}
        onFullscreenChange={onFullscreenChange}
      />
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);

  return (
    <div className="min-w-0 px-1">
      <McpAppFrame
        key={row.mcpApp.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={row.sourceThreadId}
        conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
        itemId={row.itemId}
        revision={row.revision}
        app={row.mcpApp}
        onSendMessage={ctx.onSendAppMessage}
        awaitingUser={awaitingUser}
        onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
      />
    </div>
  );
}

/** Subscribes directly to the UI state store for expand/collapse state,
 *  so toggling re-renders only this component — not the entire list. */
const AssistantChangedFilesSection = memo(function AssistantChangedFilesSection({
  turnSummary,
  routeThreadKey,
  resolvedTheme,
  onOpenTurnDiff,
}: {
  turnSummary: TurnDiffSummary | undefined;
  routeThreadKey: string;
  resolvedTheme: "light" | "dark";
  displayThreadKey?: string;
  onOpenTurnDiff: (runId: RunId, filePath?: string) => void;
}) {
  if (!turnSummary) return null;
  const checkpointFiles = turnSummary.files;
  if (checkpointFiles.length === 0) return null;

  return (
    <AssistantChangedFilesSectionInner
      turnSummary={turnSummary}
      checkpointFiles={checkpointFiles}
      routeThreadKey={routeThreadKey}
      resolvedTheme={resolvedTheme}
      onOpenTurnDiff={onOpenTurnDiff}
    />
  );
});

function AssistantChangedFilesSectionInner({
  turnSummary,
  checkpointFiles,
  routeThreadKey,
  resolvedTheme,
  onOpenTurnDiff,
}: {
  turnSummary: TurnDiffSummary;
  checkpointFiles: TurnDiffSummary["files"];
  routeThreadKey: string;
  resolvedTheme: "light" | "dark";
  displayThreadKey?: string;
  onOpenTurnDiff: (runId: RunId, filePath?: string) => void;
}) {
  const ctx = use(TimelineRowCtx);
  const persistedExpanded = useUiStateStore(
    (store) => store.threadChangedFilesExpandedById[routeThreadKey]?.[turnSummary.runId],
  );
  const setExpanded = useUiStateStore((store) => store.setThreadChangedFilesExpanded);
  const allDirectoriesExpanded = persistedExpanded ?? false;

  const thread = useQuietThreadShell(ctx.threadRef);
  const activeProject = useProject(
    thread && thread.projectId
      ? { environmentId: thread.environmentId, projectId: thread.projectId }
      : null,
  );
  const onFileContextMenu = useFileContextMenuHandler(ctx.activeThreadEnvironmentId);
  const repositoryRoot = useAtomValue(
    ctx.workspaceRoot
      ? vcsEnvironment.status({
          environmentId: ctx.activeThreadEnvironmentId,
          input: { cwd: ctx.workspaceRoot },
        })
      : NO_VCS_STATUS,
    (status) => AsyncResult.getOrElse(status, () => null)?.workingTree.rootPath,
  );

  return (
    <ChangedFilesCard
      runId={turnSummary.runId}
      files={checkpointFiles}
      resolvePreviewPath={(filePath) =>
        ctx.threadRef && ctx.workspaceRoot
          ? resolveDiffPathForWorkspace({
              filePath,
              workspaceRoot: ctx.workspaceRoot,
              repositoryRoot:
                repositoryRoot ??
                (thread?.worktreePath == null
                  ? activeProject?.repositoryIdentity?.rootPath
                  : undefined),
            })
          : null
      }
      onOpenFile={(path) => {
        if (ctx.threadRef) useRightPanelStore.getState().openFile(ctx.threadRef, path);
      }}
      totals={checkpointFileTotals(turnSummary)}
      allDirectoriesExpanded={allDirectoriesExpanded}
      resolvedTheme={resolvedTheme}
      onToggleAllDirectories={() =>
        setExpanded(routeThreadKey, turnSummary.runId, !allDirectoriesExpanded)
      }
      onOpenTurnDiff={onOpenTurnDiff}
      onFileContextMenu={(filePath, event) =>
        onFileContextMenu(
          {
            environmentId: ctx.activeThreadEnvironmentId,
            filePath,
            workspaceRoot: ctx.workspaceRoot,
            repositoryRoot:
              repositoryRoot ??
              (thread?.worktreePath == null
                ? activeProject?.repositoryIdentity?.rootPath
                : undefined),
          },
          event,
        )
      }
    />
  );
}
