import {
  QuotaRecoveryCard,
  useProjectQuotaItems,
  type ProjectQuotaScope,
} from "./WorkerQuotaRecovery";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import {
  CoreProjectTimeline,
  workerCardBoundaries,
  WorkerCardBoundaries,
  ProjectWorkerTargets,
  ProjectTaskHistoryContext,
  emptyProjectTaskHistory,
  projectTaskHistory,
  indexProjectAssignments,
  projectBriefItems,
  projectRunActivity,
  workerTarget,
} from "./coreProjectTimeline";
import { useI18n } from "~/i18n/WebI18nContext";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  CoreTimelineMode,
  OrchestrationV2ThreadProjection,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { type ComponentProps, useLayoutEffect } from "react";
import { useIncrementalTimelineEntries } from "../../hooks/useIncrementalTimelineEntries";
import type { TimelineEntriesInput, TimelineEntry } from "../../session-logic";
import { useQuietThreadProjection, useTimelineVisibleTurnItems } from "../../state/entities";
import {
  peekRememberedThreadTimeline,
  rememberReadyThreadTimeline,
  resolveThreadSwitchTimeline,
  timelineHasEphemeralPreviewUrls,
} from "../ChatView.logic";
import { MessagesTimeline } from "./MessagesTimeline";

/**
 * The timeline with the streamed text. ChatView reads the thread through its quiet
 * atoms, which hold through text deltas; this reads the live turn items, so a
 * reasoning delta re-renders the timeline without re-rendering ChatView. Streamed
 * assistant text reaches only its own row, through useAssistantMessageText.
 */
export function ThreadTimeline({
  workerRuns,
  historyCardRuns,
  workerParent,
  projectMode = null,
  projectProjection = null,
  quotaScope = null,
  ownQuota = null,
  threadDetailRef,
  entriesInput,
  draftEntries,
  activeThreadKey,
  syncing,
  detailLoading,
  ...timelineProps
}: Omit<ComponentProps<typeof MessagesTimeline>, "timelineEntries"> & {
  historyCardRuns?: OrchestrationV2ThreadProjection["historyCardRuns"];
  workerRuns?: OrchestrationV2ThreadProjection["runs"] | undefined;
  workerParent?: ScopedThreadRef | null;
  projectMode?: CoreTimelineMode | null;
  projectProjection?: Pick<
    OrchestrationV2ThreadProjection,
    "messages" | "subagents" | "runs"
  > | null;
  quotaScope?: ProjectQuotaScope | null;
  ownQuota?: ComposerBannerStackItem | null;
  /** Null until the thread's detail may load; see resolveThreadDetailRef. */
  threadDetailRef: ScopedThreadRef | null;
  entriesInput: Omit<TimelineEntriesInput, "visibleTurnItems">;
  /** A local draft's optimistic rows; null for a server thread. */
  draftEntries: ReadonlyArray<TimelineEntry> | null;
  activeThreadKey: string | null;
  syncing: boolean;
  detailLoading: boolean;
}) {
  const legacy = workerRuns?.some(
    (run, index) =>
      !run.projectDispatch &&
      ((run.delegatedTaskId && !run.projectTaskThreadId) || (index > 0 && run.projectTaskThreadId)),
  );
  const parent = useQuietThreadProjection(legacy ? (workerParent ?? null) : null);
  const boundaries = workerCardBoundaries(
    workerRuns,
    parent?.projection.subagents,
    historyCardRuns,
  );
  const quotaItems = useProjectQuotaItems(quotaScope);
  const cards = ownQuota ? [ownQuota, ...quotaItems] : quotaItems;
  const visibleTurnItems = useTimelineVisibleTurnItems(threadDetailRef);
  const { locale } = useI18n();
  const environmentId = timelineProps.activeThreadEnvironmentId;
  const projectedAgents = projectProjection?.subagents;
  const projectedMessages = projectProjection?.messages;
  const index = indexProjectAssignments(projectedAgents);
  const history =
    projectMode === "brief"
      ? projectTaskHistory(
          visibleTurnItems,
          projectedMessages,
          index,
          environmentId,
          projectProjection?.runs,
        )
      : emptyProjectTaskHistory;
  const { reports } = history;
  const thoughtRuns =
    projectMode === "brief"
      ? new Set(
          visibleTurnItems.flatMap(({ item }) =>
            item.type === "reasoning" && item.runId ? [item.runId] : [],
          ),
        )
      : undefined;
  const displayItems =
    projectMode === "brief"
      ? projectBriefItems(
          visibleTurnItems,
          timelineProps.runningRunId,
          environmentId,
          locale,
          reports,
          index.discussions,
          index.agents,
        )
      : visibleTurnItems;
  const workers = new Map(
    projectMode !== "brief"
      ? []
      : visibleTurnItems.flatMap(({ item }) => {
          if (item.type !== "subagent" || item.origin !== "app_owned") return [];
          const ref = workerTarget(item, environmentId);
          const live = index.agents.get(item.subagentId);
          return ref
            ? [
                [
                  scopedThreadKey(ref),
                  live && live.status !== item.status ? { ...item, status: live.status } : item,
                ] as const,
              ]
            : [];
        }),
  );
  const serverEntries = useIncrementalTimelineEntries(activeThreadKey, {
    ...entriesInput,
    visibleTurnItems: displayItems,
  });
  const entries = draftEntries ?? serverEntries;
  const cacheKey =
    activeThreadKey && projectMode ? `${activeThreadKey}\0${projectMode}` : activeThreadKey;
  const displayedEntries = resolveThreadSwitchTimeline({
    loading: entries.length === 0 && syncing,
    activeThreadKey: cacheKey,
    nextEntries: entries,
    rememberedForActive: peekRememberedThreadTimeline<typeof entries>(cacheKey),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores the committed ready timeline in the module-level cache used during thread switches
  useLayoutEffect(() => {
    if (detailLoading || entries.length === 0 || timelineHasEphemeralPreviewUrls(entries)) {
      return;
    }
    rememberReadyThreadTimeline({ threadKey: cacheKey, entries });
  }, [cacheKey, detailLoading, entries]);
  return (
    <WorkerCardBoundaries value={boundaries}>
      <CoreProjectTimeline value={projectMode}>
        <ProjectTaskHistoryContext value={history}>
          <ProjectWorkerTargets value={workers}>
            <MessagesTimeline
              {...timelineProps}
              projectThoughtRuns={thoughtRuns}
              footer={
                cards.length ? (
                  <>
                    {timelineProps.footer}
                    <div className="chat-content-lane">
                      {cards.map((item) => (
                        <QuotaRecoveryCard key={item.id} item={item} />
                      ))}
                    </div>
                  </>
                ) : (
                  timelineProps.footer
                )
              }
              projectActivityLabel={
                projectMode === "brief"
                  ? projectRunActivity(visibleTurnItems, timelineProps.runningRunId, locale)
                  : undefined
              }
              timelineEntries={displayedEntries}
            />
          </ProjectWorkerTargets>
        </ProjectTaskHistoryContext>
      </CoreProjectTimeline>
    </WorkerCardBoundaries>
  );
}
