import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  useQuietThreadShell,
  useQuietThreadProjection,
  useThreadUpdatedAt,
  useThreadLastVisitedAt,
} from "../../state/entities";
import { presentThreadShellFromProjection } from "../ChatView.logic";

export function useSideChatThreadShell(ref: ScopedThreadRef | null) {
  const shell = useQuietThreadShell(ref);
  const fallback = shell ? null : ref;
  const detail = useQuietThreadProjection(fallback)?.projection;
  const updatedAt = useThreadUpdatedAt(fallback);
  const lastVisitedAt = useThreadLastVisitedAt(fallback);
  return (
    shell ??
    (detail && fallback && updatedAt
      ? presentThreadShellFromProjection(fallback.environmentId, fallback.threadId, detail, {
          updatedAt,
          lastVisitedAt,
        })
      : null)
  );
}
