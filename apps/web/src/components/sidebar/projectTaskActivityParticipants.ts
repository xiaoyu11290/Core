import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts";
import type {
  CoreTaskActivity,
  CoreTaskActivityEntry,
  CoreTaskActorRole,
  EnvironmentId,
  ScopedThreadRef,
} from "@t3tools/contracts";

export function activityParticipants(entry: CoreTaskActivityEntry) {
  const handoff = entry.kind === "dispatch" || entry.kind === "received";
  const legacyMemberIsAuthor = !handoff && entry.kind !== "request" && entry.kind !== "answer";
  // Legacy requests are projected exclusively from user-authored messages.
  // Legacy answers have no provenance; their memberId is the thread that asked.
  let legacyRole: CoreTaskActorRole | undefined;
  if (entry.kind === "request") legacyRole = "user";
  if (
    handoff ||
    (!entry.memberId &&
      (entry.kind === "managerUpdate" || entry.kind === "summary" || entry.kind === "question"))
  )
    legacyRole = "boss";
  return {
    actorRole: entry.actorRole ?? legacyRole,
    actorId:
      entry.actorMemberId ?? (!entry.actorRole && legacyMemberIsAuthor ? entry.memberId : null),
    recipientRole: entry.recipientRole,
    recipientId:
      entry.recipientMemberId ?? (!entry.recipientRole && handoff ? entry.memberId : null),
  };
}

export function taskWorkerThreads(
  members: CoreTaskActivity["members"],
  environmentId: EnvironmentId,
) {
  // Members are all assignments of the selected task in dispatch order, regardless of activity page.
  const threads = new Map<string, CoreTaskActivity["members"][number]>();
  for (const member of members) {
    if (member.role === "manager") continue;
    const key = member.threadId
      ? scopedThreadKey(scopeThreadRef(member.environmentId ?? environmentId, member.threadId))
      : member.id;
    const previous = threads.get(key);
    if (
      previous?.activeRunId &&
      isOrchestrationV2WorkActive(previous.status) &&
      !member.activeRunId
    )
      continue;
    threads.set(key, member);
  }
  return threads;
}

export function managerActivityAuthorRef(
  entry: CoreTaskActivityEntry | undefined,
  member: CoreTaskActivity["members"][number],
  target: ScopedThreadRef | null,
) {
  return target &&
    entry?.actorRole === "manager" &&
    entry.actorMemberId === member.id &&
    member.role === "manager" &&
    member.threadId === target.threadId &&
    (!member.environmentId || member.environmentId === target.environmentId)
    ? target
    : undefined;
}
