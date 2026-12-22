import { createContext } from "react";
import type {
  MessageId,
  NodeId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import {
  emptyProjectTaskHistory,
  type ProjectReportTarget,
} from "@t3tools/client-runtime/coreProjectTimeline";

export type CardBoundary = Pick<
  NonNullable<OrchestrationV2Run["projectDispatch"]>,
  "previousTitle" | "title" | "reuseReason"
> & {
  historyMode: "fresh" | "continued" | "unknown";
};
export const WorkerCardBoundaries = createContext<ReadonlyMap<MessageId, CardBoundary>>(new Map());

export function workerCardBoundaries(
  runs: readonly OrchestrationV2Run[] | undefined,
  assignments: readonly OrchestrationV2Subagent[] | undefined,
  history?: OrchestrationV2ThreadProjection["historyCardRuns"],
) {
  const boundaries = new Map<MessageId, CardBoundary>();
  if (!runs?.length && !history?.length) return boundaries;
  const titles = new Map<string, string>();
  const keys = new Map<NodeId, string>();
  for (const task of assignments ?? []) {
    if (task.childThreadId !== runs?.[0]?.threadId) continue;
    const key = task.projectTaskThreadId ?? task.childThreadId;
    if (!key) continue;
    keys.set(task.id, key);
    if (task.projectTaskTitle) titles.set(key, task.projectTaskTitle);
    else if (task.title && key === task.childThreadId) titles.set(key, task.title);
  }
  const live = new Set(runs?.map((run) => run.id));
  const archived = history?.filter((run) => {
    if (run.title) titles.set(run.projectTaskThreadId, run.title);
    return !live.has(run.id);
  });
  const ordered = archived?.length
    ? [...archived, ...(runs ?? [])].sort((a, b) => a.ordinal - b.ordinal)
    : (runs ?? []);
  let previous: string | undefined;
  for (const run of ordered) {
    if (
      "status" in run &&
      (run.status === "queued" ||
        run.status === "rolled_back" ||
        (run.status === "cancelled" && !run.startedAt))
    )
      continue;
    const key =
      run.projectTaskThreadId ??
      ("delegatedTaskId" in run && run.delegatedTaskId && keys.get(run.delegatedTaskId));
    if (!key) continue;
    const dispatch = "projectDispatch" in run ? run.projectDispatch : undefined;
    if (dispatch?.title) titles.set(key, dispatch.title);
    const from = dispatch ? dispatch.previousTaskId : previous;
    if (from && key !== from && run.userMessageId)
      boundaries.set(run.userMessageId, {
        previousTitle: dispatch?.previousTitle ?? titles.get(from),
        title: dispatch?.title ?? titles.get(key),
        reuseReason: dispatch?.reuseReason,
        historyMode: dispatch?.historyMode ?? "unknown",
      });
    previous = key;
  }
  return boundaries;
}

export const ProjectMainContext = createContext(false);
type Task = Extract<OrchestrationV2ProjectedTurnItem["item"], { type: "subagent" }>;
export const ProjectWorkerTargets = createContext<ReadonlyMap<string, Task>>(new Map());
export const ProjectReportTargets = createContext<ReadonlyMap<string, ProjectReportTarget> | null>(
  null,
);
export const ProjectTaskHistoryContext = createContext(emptyProjectTaskHistory);
