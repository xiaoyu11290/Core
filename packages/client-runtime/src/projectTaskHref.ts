import {
  coreTaskKeyFromCard,
  EnvironmentId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
export function projectTaskHref(root: ScopedThreadRef, id: string) {
  return `/${encodeURIComponent(root.environmentId)}/${encodeURIComponent(root.threadId)}?projectTask=${encodeURIComponent(id)}`;
}

export function readProjectTaskHref(href: string) {
  const match = /^\/([^/?#]+)\/([^/?#]+)\?projectTask=([^&#]+)$/u.exec(href);
  if (!match) return null;
  try {
    const id = decodeURIComponent(match[3]!);
    if (!coreTaskKeyFromCard(id)) return null;
    return {
      root: {
        environmentId: EnvironmentId.make(decodeURIComponent(match[1]!)),
        threadId: ThreadId.make(decodeURIComponent(match[2]!)),
      },
      id,
    };
  } catch {
    return null;
  }
}
