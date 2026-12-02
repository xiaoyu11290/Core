import type { CoreTaskActivityEntry } from "@t3tools/contracts";

export type ActorRole = "user" | "boss" | "manager" | "worker" | "agent" | "unknown";

// Older servers return only memberId; newer entries carry explicit message attribution.
export type AttributedEntry = CoreTaskActivityEntry & {
  actorRole?: ActorRole;
  actorMemberId?: NonNullable<CoreTaskActivityEntry["memberId"]>;
  recipientRole?: ActorRole;
  recipientMemberId?: NonNullable<CoreTaskActivityEntry["memberId"]>;
};

export function activityParticipants(entry: AttributedEntry) {
  const handoff = entry.kind === "dispatch" || entry.kind === "received";
  const legacyMemberIsAuthor = !handoff && entry.kind !== "request" && entry.kind !== "answer";
  // Legacy requests are projected exclusively from user-authored messages.
  // Legacy answers have no provenance; their memberId is the thread that asked.
  let legacyRole: ActorRole | undefined;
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
