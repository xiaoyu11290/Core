import type { CoreTaskMember, NodeId, ScopedThreadRef } from "@t3tools/contracts";

export interface ActivityAuthor {
  entry: { actorRole?: string; actorMemberId?: NodeId; memberId: NodeId | null };
  member: Pick<CoreTaskMember, "id" | "threadId" | "environmentId"> & { role?: string };
}

export function managerActivityAuthorRef(
  author: ActivityAuthor | undefined,
  target: ScopedThreadRef | null,
) {
  if (
    target &&
    author?.entry.actorRole === "manager" &&
    author.member.role === "manager" &&
    author.entry.actorMemberId === author.member.id &&
    target.threadId === author.member.threadId &&
    (!author.member.environmentId || target.environmentId === author.member.environmentId)
  )
    return target;
  return null;
}
