import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";

export function projectWorkerQuotaRun(
  parent: ScopedThreadRef,
  child: EnvironmentThreadShell,
  visibleWorker: ScopedThreadRef | null,
) {
  if (
    child.environmentId !== parent.environmentId ||
    child.lineage.relationshipToParent !== "subagent" ||
    child.lineage.parentThreadId !== parent.threadId ||
    (visibleWorker?.environmentId === child.environmentId && visibleWorker.threadId === child.id) ||
    child.source.status !== "failed" ||
    child.source.lastErrorClass !== "usage_limit" ||
    child.source.pendingRuntimeRequest ||
    child.archivedAt ||
    child.deletedAt ||
    child.settledOverride === "settled"
  ) {
    return null;
  }
  return child.source.latestRunId;
}
