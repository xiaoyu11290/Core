import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAdoptedProjectConversation,
  type CoreConversationRef,
  isProjectTaskBranch,
  type OrchestrationV2ThreadShell,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import type { ToolCallDiffTarget } from "../diffPanelStore";
import { useRightPanelStore } from "../rightPanelStore";

/** Whether an event started in the side chat pane (`data-side-chat-pane`), which the main chat ignores. */
export function isInSideChatPane(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-side-chat-pane]") !== null;
}

/**
 * Opens an embedded side chat's tool diffs in its parent's diff panel and runs its shell commands
 * in the parent's terminal drawer, since the embedded view hides its own. Other panel actions reach
 * the parent through `hostRightPanel`; diff selection and the drawer are not panel state.
 */
export interface SideChatParentPanel {
  readonly openToolDiff: (target: ToolCallDiffTarget) => void;
  readonly runShellCommand: (command: string) => void;
}

/**
 * Where opening `threadRef` should route. A side chat shows as a tab of its parent, so this opens
 * that tab and returns the parent; any other thread returns `threadRef`.
 */
export function resolveThreadOpenRoute(
  threadRef: ScopedThreadRef,
  thread: Omit<CoreConversationRef, "id"> | null,
  projectRootId?: ScopedThreadRef["threadId"] | null,
  knownProjectChild = false,
  forkParent?: Pick<OrchestrationV2ThreadShell, "id" | "lineage"> | null,
): ScopedThreadRef {
  const lineage = thread?.lineage;
  const projectChild = lineage
    ? (lineage.relationshipToParent === "subagent" && lineage.parentThreadId === projectRootId) ||
      isProjectTaskBranch(projectRootId, lineage, forkParent) ||
      (thread != null &&
        isAdoptedProjectConversation(projectRootId, { ...thread, id: threadRef.threadId }))
    : knownProjectChild;
  const parentThreadId = lineage?.sideChat
    ? lineage.parentThreadId
    : projectChild
      ? (projectRootId ?? null)
      : null;
  if (parentThreadId === null) return threadRef;
  const parentRef = scopeThreadRef(threadRef.environmentId, parentThreadId);
  useRightPanelStore
    .getState()
    .openSideChat(
      parentRef,
      threadRef.threadId,
      projectChild && !lineage?.sideChat ? (projectRootId ?? undefined) : undefined,
    );
  return parentRef;
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    coreFullWidthThread?: string;
    coreProjectOverview?: string | undefined;
  }
}
