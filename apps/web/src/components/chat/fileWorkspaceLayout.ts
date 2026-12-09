import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { createContext, use, useState } from "react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  selectActiveRightPanelSurface,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";

// These are widths of the actual workspace after the navigation rail, not screen breakpoints.
export const FILE_SPLIT_MIN = 840;
export const FILE_TRIPLE_MIN = 1280;
export const FILE_DISCUSSION_GROUP_MIN = FILE_SPLIT_MIN + 2; // nested borders
export type FileWorkspaceWidth = "compact" | "split" | "wide";
export type FileWorkspaceFocus = "auto" | "main" | "discussion" | "file";
export function fileWorkspaceWidth(px: number): FileWorkspaceWidth {
  return px >= FILE_TRIPLE_MIN ? "wide" : px >= FILE_SPLIT_MIN ? "split" : "compact";
}
export function fileWorkspaceVisibility(
  width: FileWorkspaceWidth,
  child: boolean,
  focus: FileWorkspaceFocus,
) {
  return {
    main:
      focus === "main" || (focus === "auto" && (child ? width === "wide" : width !== "compact")),
    discussion: child && (focus === "discussion" || (focus === "auto" && width !== "compact")),
    file: focus === "auto" || focus === "file",
  };
}
type FileLayout = {
  ownerKey: string;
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
  embedded: boolean,
  width: FileWorkspaceWidth,
  maximized: boolean,
): FileLayout | null {
  const inherited = use(FileWorkspaceContext);
  const childRef =
    !embedded && ref && surface?.kind === "side-chat"
      ? scopeThreadRef(surface.environmentId ?? ref.environmentId, surface.threadId)
      : null;
  const childSurface = useRightPanelStore((state) =>
    selectActiveRightPanelSurface(state.byThreadKey, childRef),
  );
  const file = childRef ? childSurface : surface;
  const key =
    !embedded && ref && (file?.kind === "file" || file?.kind === "preview")
      ? JSON.stringify([
          scopedThreadKey(childRef ?? ref),
          file.id,
          file.kind === "file" ? file.revealRequestId : null,
        ])
      : null;
  const [override, setOverride] = useState<{
    key: string | null;
    focus: FileWorkspaceFocus | null;
  }>({ key, focus: null });
  if (override.key !== key) setOverride({ key, focus: null });
  if (embedded) return inherited;
  if (!key || !ref) return null;
  const child = childRef !== null;
  const focus = (override.key === key && override.focus) || (maximized ? "file" : "auto");
  const setFocus = (focus: FileWorkspaceFocus) => setOverride({ key, focus });
  const panes = fileWorkspaceVisibility(width, child, focus);
  return {
    ownerKey: scopedThreadKey(childRef ?? ref),
    preview: file?.kind === "preview",
    width,
    child,
    focus,
    setFocus,
    panes,
    togglePanel: (fromDiscussion) => {
      if (child && fromDiscussion) setFocus(panes.file ? "discussion" : "auto");
      else setFocus((child ? panes.file || panes.discussion : panes.file) ? "main" : "auto");
    },
    toggleMaximized: () => setFocus(focus === "file" ? "auto" : "file"),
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
    const owner = layout.child ? "discussion" : "main";
    // Prefer the normal split whenever the owner and the file can fit.
    if (!layout.panes[owner]) layout.setFocus(layout.width === "compact" ? owner : "auto");
    const column = document.querySelector<HTMLElement>(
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
