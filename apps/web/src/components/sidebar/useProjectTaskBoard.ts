import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { threadFamilies } from "../../state/threads";
import { useQuietThreadProjection, useTaskBoardProjectShells } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useDebouncedValue } from "../../state/queries";
import { serverEnvironment } from "../../state/server";

function subscribeVisibility(change: () => void) {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}
const visible = () => document.visibilityState === "visible";
const useDocumentVisible = () => useSyncExternalStore(subscribeVisibility, visible, () => false);
export function useProjectTaskBoard(
  root: ScopedThreadRef,
  projectId: ProjectId,
  offset = 0,
  selected?: { id: string; offset: number; revision?: number } | null,
  timeline = false,
  active = true,
) {
  const visible = useDocumentVisible();
  const { environmentId } = root;
  const enabled = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.coreProjectTasks,
  );
  const query = useEnvironmentQuery(
    enabled && visible && active
      ? serverEnvironment.coreTaskBoard({
          environmentId,
          input: {
            projectId,
            rootThreadId: root.threadId,
            ...(timeline ? { timeline: true, taskOffset: offset } : {}),
            closedOffset: offset,
            includeDiscussions: true,
            ...(selected
              ? {
                  ...(timeline ? { revisionNum: selected.revision ?? 0 } : {}),
                  activityTaskId: selected.id,
                  activityOffset: selected.offset,
                  activityProgressOnly: true,
                }
              : {}),
          },
        })
      : null,
  );
  const observeLegacy =
    enabled && visible && active && (!timeline || (!!query.data && !query.data.tasks));
  const projection = useQuietThreadProjection(observeLegacy ? root : null)?.projection;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the family shells available while the task board is visible.
  useEffect(
    () =>
      observeLegacy
        ? threadFamilies.mount(appAtomRegistry, environmentId, root.threadId)
        : undefined,
    [observeLegacy, environmentId, root.threadId],
  );
  const projectThreads = useTaskBoardProjectShells(
    observeLegacy ? scopeProjectRef(environmentId, projectId) : null,
  );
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
      projectThreads
        .filter((thread) => thread.id.startsWith("core-step-"))
        .map((thread) => [
          thread.id,
          thread.latestRun?.status,
          thread.hasPendingApprovals,
          thread.hasPendingUserInput,
        ]),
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
    if (observeLegacy && previous.current !== signature) {
      previous.current = signature;
      refresh();
    }
  }, [signature, refresh, observeLegacy]);
  const tracksFiles = Boolean(
    query.data?.activityTask?.fileReview ||
    query.data?.open.some((task) => task.fileReview) ||
    query.data?.closed.some((task) => task.fileReview),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a user can replace a reviewed file in another app while Core is unfocused.
  useEffect(() => {
    if (!tracksFiles) return;
    const check = () => refresh();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [tracksFiles, refresh]);
  const nextWake = query.data?.nextWakeAt;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh once when the earliest snooze expires while the board stays open.
  useEffect(() => {
    if (nextWake == null) return;
    const timer = window.setTimeout(refresh, Math.max(0, nextWake - Date.now()) + 100);
    return () => window.clearTimeout(timer);
  }, [nextWake, refresh]);
  return { enabled, query };
}
