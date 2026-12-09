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

// These are widths of the actual workspace after the navigation rail, not screen breakpoints.
export const FILE_SPLIT_MIN = 840;
export const FILE_TRIPLE_MIN = 1280;
export const FILE_DISCUSSION_GROUP_MIN = FILE_SPLIT_MIN + 2; // nested borders
export type FileWorkspaceWidth = "compact" | "split" | "wide";
export type FileWorkspaceFocus =
  | "auto"
  | "main"
  | "discussion"
  | "file"
  | "main-discussion"
  | "main-file"
  | "discussion-file";
export function fileWorkspaceWidth(px: number): FileWorkspaceWidth {
  return px >= FILE_TRIPLE_MIN ? "wide" : px >= FILE_SPLIT_MIN ? "split" : "compact";
}
export function fileWorkspaceVisibility(
  width: FileWorkspaceWidth,
  child: boolean,
  focus: FileWorkspaceFocus,
  owner: "main" | "discussion" = child ? "discussion" : "main",
  discussionFirst = false,
) {
  if (
    !child &&
    (focus === "discussion" || focus === "main-discussion" || focus === "discussion-file")
  )
    focus = "auto";
  if (focus === "auto") {
    if (width === "wide" && child) return { main: true, discussion: true, file: true };
    if (discussionFirst && child) focus = width === "compact" ? "discussion" : "discussion-file";
    else focus = owner === "main" ? "main-file" : "discussion-file";
  }
  return {
    main:
      focus === "main" ||
      (width !== "compact" && (focus === "main-file" || focus === "main-discussion")),
    discussion:
      child &&
      (focus === "discussion" ||
        focus === "main-discussion" ||
        (width !== "compact" && focus === "discussion-file")),
    file: focus === "file" || focus === "main-file" || focus === "discussion-file",
  };
}
type FileLayout = {
  ownerKey: string;
  container: HTMLElement | null;
  owner: "main" | "discussion";
  backToDiscussion: () => void;
  revealFile: () => void;
  preview: boolean;
  width: FileWorkspaceWidth;
  focus: FileWorkspaceFocus;
  setFocus: (focus: FileWorkspaceFocus) => void;
  child: boolean;
  panes: ReturnType<typeof fileWorkspaceVisibility>;
  togglePanel: (fromDiscussion: boolean) => void;
  toggleMaximized: () => void;
};
export const FileWorkspaceContext = createContext<FileLayout | null>(null);

/** One controller owns the parent and nested conversation. Focus never removes an open tab. */
export function useFileWorkspaceLayout(
  ref: ScopedThreadRef | null,
  surface: RightPanelSurface | null,
  pairedDiscussion: Extract<RightPanelSurface, { kind: "side-chat" }> | undefined,
  discussionReveal: number | undefined,
  embedded: boolean,
  width: FileWorkspaceWidth,
  maximized: boolean,
  container: HTMLElement | null,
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
  const workspaceKey = JSON.stringify([ref && scopedThreadKey(ref), childKey, discussionReveal]);
  const requestKey = JSON.stringify([
    ownerKey,
    file?.id,
    file?.kind === "file" && file.revealRequestId,
  ]);
  const [selection, setSelection] = useState<{
    workspaceKey: string;
    requestKey: string;
    focus: FileWorkspaceFocus;
    restore?: { action: "panel" | "maximize"; focus: FileWorkspaceFocus };
  } | null>(null);

  if (embedded) return inherited;
  if (!ownerKey || !isWorkspaceDocument(file)) return null;
  const child = childRef !== null;
  const current =
    selection?.workspaceKey === workspaceKey &&
    (selection.requestKey === requestKey ||
      fileWorkspaceVisibility(width, child, selection.focus, owner, discussionReveal !== undefined)
        .file)
      ? selection
      : null;
  const focus = current?.focus ?? (maximized ? "file" : "auto");
  const setFocus = (focus: FileWorkspaceFocus) => setSelection({ workspaceKey, requestKey, focus });
  const temporarilyFocus = (action: "panel" | "maximize", target: FileWorkspaceFocus) =>
    setSelection({ workspaceKey, requestKey, focus: target, restore: { action, focus } });
  const panes = fileWorkspaceVisibility(width, child, focus, owner, discussionReveal !== undefined);
  const backToDiscussion = () => setFocus(panes.main ? "main-discussion" : "discussion");
  const revealFile = () =>
    setFocus(
      panes.main && panes.discussion ? "auto" : panes.main ? "main-file" : "discussion-file",
    );
  return {
    ownerKey,
    container,
    owner,
    backToDiscussion,
    revealFile,
    preview: file?.kind === "preview",
    width,
    child,
    focus,
    setFocus,
    panes,
    togglePanel: (fromDiscussion) => {
      if (current?.restore?.action === "panel") return setFocus(current.restore.focus);
      if (child && fromDiscussion) {
        if (panes.file) temporarilyFocus("panel", panes.main ? "main-discussion" : "discussion");
        else revealFile();
      } else if (panes.file || panes.discussion) temporarilyFocus("panel", "main");
      else setFocus("auto");
    },
    toggleMaximized: () => {
      if (focus === "file")
        setFocus(current?.restore?.action === "maximize" ? current.restore.focus : "auto");
      else temporarilyFocus("maximize", "file");
    },
  };
}

/** After staging a file comment, reveal and focus the composer that owns the file, never another thread. */
export function useFocusFileReviewComposer(): () => void {
  const layout = use(FileWorkspaceContext);
  return () => {
    if (!layout) {
      requestWorkspaceFocus({ area: "composer" });
      return;
    }
    const owner = layout.owner;
    // Prefer the normal split whenever the owner and the file can fit.
    if (!layout.panes[owner])
      layout.setFocus(
        layout.width === "compact"
          ? owner
          : owner === "discussion"
            ? "discussion-file"
            : "main-file",
      );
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
