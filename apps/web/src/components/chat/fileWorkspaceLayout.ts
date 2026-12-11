import { useWorkspacePaneMotion } from "~/workspacePaneMotion";
import { DockedChildTool, ExplicitWorkspaceLeaf } from "./RightWorkspace";
import type { DraftId } from "~/composerDraftStore";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { createContext, use, useState } from "react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  isWorkspaceDocument,
  selectActiveRightPanelSurface,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";

export type WorkspacePane = "main" | "discussion" | "file";
export type WorkspacePair = "chats" | "main-file" | "discussion-file";
type Focus = { pair: WorkspacePair; active: WorkspacePane; solo?: true };

export function fileWorkspaceWidth(px: number) {
  return px >= 840 ? "split" : "compact";
}

export function visibleWorkspacePanes(width: ReturnType<typeof fileWorkspaceWidth>, focus: Focus) {
  const single = focus.solo || width === "compact";
  // A document replaces the right-hand view. Only an explicit workspace split adds a pane.
  const reading = focus.pair !== "chats" && focus.active !== "discussion";
  return {
    main: single ? focus.active === "main" : true,
    discussion: single ? focus.active === "discussion" : !reading,
    file: single ? focus.active === "file" : reading,
  };
}

type FileLayout = {
  ownerKey: string;
  container: HTMLElement | null;
  owner: "main" | "discussion";
  revealFile: () => void;
  child: boolean;
  compact: boolean;
  discussionId: string | undefined;
  focus: Focus;
  panes: ReturnType<typeof visibleWorkspacePanes>;
  backToChat: () => void;
  restorePane: (pane: WorkspacePane) => void;
  togglePanel: (fromDiscussion: boolean) => void;
  toggleMaximized: () => void;
};
export const FileWorkspaceContext = createContext<FileLayout | null>(null);

/** One controller per main/child pair. Keep recent choices in this renderer, never another window. */
export function useFileWorkspaceLayout(
  ref: ScopedThreadRef | null,
  surface: RightPanelSurface | null,
  pairedDiscussion: Extract<RightPanelSurface, { kind: "side-chat" }> | undefined,
  discussionReveal: number | undefined,
  embedded: boolean,
  width: ReturnType<typeof fileWorkspaceWidth>,
  maximized: boolean,
  container: HTMLElement | null,
  explicitSplit = false,
): FileLayout | null {
  const inherited = use(FileWorkspaceContext);
  const discussion = surface?.kind === "side-chat" ? surface : pairedDiscussion;
  const childRef =
    !embedded && ref && discussion
      ? scopeThreadRef(discussion.environmentId ?? ref.environmentId, discussion.threadId)
      : null;
  const childSurface = useRightPanelStore((state) =>
    selectActiveRightPanelSurface(state.byThreadKey, childRef),
  );
  const owner = isWorkspaceDocument(surface) ? "main" : "discussion";
  const file = owner === "main" ? surface : childSurface;
  const ownerRef = owner === "main" ? ref : childRef;
  const ownerKey = ownerRef ? scopedThreadKey(ownerRef) : null;
  const childKey = childRef ? scopedThreadKey(childRef) : null;
  const workspaceKey = JSON.stringify([ref && scopedThreadKey(ref), childKey]);
  const requestKey = JSON.stringify([
    ownerKey,
    file?.id,
    file?.kind === "file" && file.revealRequestId,
    discussionReveal,
  ]);
  const prepareMotion = useWorkspacePaneMotion(embedded ? null : container, workspaceKey);
  const [selection, setSelection] = useState<{
    workspaceKey: string;
    requestKey: string;
    focus: Focus;
    previous?: Focus;
  } | null>(null);

  const documentOpen = ownerKey !== null && isWorkspaceDocument(file);
  const saved =
    selection?.workspaceKey === workspaceKey && selection.requestKey === requestKey && documentOpen
      ? selection
      : null;
  if (selection && !saved) setSelection(null);
  if (explicitSplit) return null;
  if (embedded) return inherited;
  if (!documentOpen) return null;
  const child = childRef !== null;
  const ownerPair = owner === "main" ? "main-file" : "discussion-file";
  const focus: Focus =
    saved?.focus ??
    (discussionReveal !== undefined && child
      ? { pair: "chats", active: "discussion" }
      : { pair: ownerPair, active: "file", ...(maximized && { solo: true as const }) });
  const panes = visibleWorkspacePanes(width, focus);
  const set = (next: Focus, previous?: Focus) => {
    prepareMotion("restore", next.active);
    setSelection({ workspaceKey, requestKey, focus: next, ...(previous && { previous }) });
  };
  const select = (pair: WorkspacePair, active: WorkspacePane) => set({ pair, active });
  const restorePane = (pane: WorkspacePane) =>
    select(pane === "file" ? ownerPair : pane === "main" ? "main-file" : "discussion-file", pane);
  const toggleSolo = (pane: WorkspacePane) => {
    if (focus.solo && focus.active === pane)
      set(saved?.previous ?? { pair: ownerPair, active: "file" });
    else set({ pair: focus.pair, active: pane, solo: true }, focus);
  };
  return {
    ownerKey,
    container,
    owner,
    child,
    compact: width === "compact",
    discussionId: discussion?.id,
    focus,
    panes,
    backToChat: () => {
      set({
        pair: child ? "chats" : ownerPair,
        active: owner,
        ...(!child && { solo: true as const }),
      });
      // Returning from reading should not summon the software keyboard.
      requestAnimationFrame(() => {
        const column = container?.querySelector<HTMLElement>(
          `[data-chat-column-thread-key="${CSS.escape(ownerKey)}"]`,
        );
        column
          ?.querySelector<HTMLElement>('[data-workspace-area="conversation"]')
          ?.focus({ preventScroll: true });
      });
    },
    restorePane,
    revealFile: () => restorePane("file"),
    togglePanel: (fromDiscussion) => {
      if (!panes.discussion && !panes.file && !focus.solo) {
        select(focus.pair, focus.pair === "chats" ? "discussion" : "file");
      } else {
        toggleSolo(fromDiscussion ? "discussion" : "main");
      }
    },
    toggleMaximized: () => toggleSolo("file"),
  };
}

/** After staging a file comment, reveal and focus the composer that owns the file, never another thread. */
export function useFocusFileReviewComposer(target?: ScopedThreadRef | DraftId): () => void {
  const layout = use(FileWorkspaceContext);
  const explicit = use(ExplicitWorkspaceLeaf);
  const docking = use(DockedChildTool);
  return () => {
    if (explicit && typeof target === "object") {
      const store = useRightPanelStore.getState();
      const ownerKey = scopedThreadKey(target);
      if (docking && scopedThreadKey(docking.dock.owner) === ownerKey) {
        store.focusWorkspacePane(explicit.host, docking.dock.sourcePane);
      } else if (scopedThreadKey(explicit.host) === ownerKey) {
        if (store.byThreadKey[ownerKey]?.maximized) store.setMaximized(explicit.host, false);
        if (window.innerWidth < 840) store.close(explicit.host);
      } else {
        // Hides the local document, retaining its tab, to reveal its own discussion.
        store.close(target);
      }
      const focus = (retry: boolean) => {
        const editor = Array.from(
          document.querySelectorAll<HTMLElement>(
            `[data-chat-column-thread-key="${CSS.escape(ownerKey)}"] [data-workspace-area="composer"] [contenteditable="true"]`,
          ),
        ).find((el) => !el.closest("[inert],[hidden]"));
        if (editor) editor.focus({ preventScroll: true });
        else if (retry) requestAnimationFrame(() => focus(false));
      };
      requestAnimationFrame(() => focus(true));
      return;
    }
    if (!layout) {
      requestWorkspaceFocus({ area: "composer" });
      return;
    }
    const owner = layout.owner;
    // Prefer the normal split whenever the owner and the file can fit.
    if (!layout.panes[owner]) layout.restorePane(owner);
    const column = layout.container?.querySelector<HTMLElement>(
      `[data-chat-column-thread-key="${CSS.escape(layout.ownerKey)}"]`,
    );
    if (!column) return;
    const focusOwner = (retry: boolean) => {
      if (!column.isConnected) return;
      const editor = column.querySelector<HTMLElement>(
        '[data-workspace-area="composer"] [contenteditable="true"]',
      );
      if (editor && !editor.closest("[inert], [hidden]")) editor.focus({ preventScroll: true });
      else if (retry) requestAnimationFrame(() => focusOwner(false));
    };
    requestAnimationFrame(() => focusOwner(true));
  };
}
