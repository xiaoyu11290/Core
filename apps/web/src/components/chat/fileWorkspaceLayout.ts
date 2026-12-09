import { useWorkspacePaneMotion } from "~/workspacePaneMotion";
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
export type WorkspacePane = "main" | "discussion" | "file";
type Panes = Record<WorkspacePane, boolean>;
type Preference = { hidden: readonly WorkspacePane[]; priority: readonly WorkspacePane[] };
const unchanged: Preference = { hidden: [], priority: [] };
const all: readonly WorkspacePane[] = ["main", "discussion", "file"];

export function fileWorkspaceWidth(px: number): FileWorkspaceWidth {
  return px >= FILE_TRIPLE_MIN ? "wide" : px >= FILE_SPLIT_MIN ? "split" : "compact";
}

/** Viewport pressure is not a user collapse: widening restores all eligible panes. */
export function visibleWorkspacePanes(
  width: FileWorkspaceWidth,
  child: boolean,
  owner: "main" | "discussion",
  discussionFirst: boolean,
  preference: Preference = unchanged,
): Panes {
  const priority = [
    ...new Set<WorkspacePane>([
      ...preference.priority,
      ...(discussionFirst ? ["discussion" as const] : []),
      "file",
      owner,
      ...all,
    ]),
  ];
  const available = priority.filter((pane) => pane !== "discussion" || child);
  const eligible = available.filter((pane) => !preference.hidden.includes(pane));
  const visible = (eligible.length ? eligible : available).slice(
    0,
    width === "wide" ? 3 : width === "split" ? 2 : 1,
  );
  return {
    main: visible.includes("main"),
    discussion: visible.includes("discussion"),
    file: visible.includes("file"),
  };
}

function reveal(preference: Preference, pane: WorkspacePane): Preference {
  return {
    hidden: preference.hidden.filter((id) => id !== pane),
    priority: [pane, ...preference.priority.filter((id) => id !== pane)],
  };
}

type FileLayout = {
  ownerKey: string;
  container: HTMLElement | null;
  owner: "main" | "discussion";
  revealFile: () => void;
  preview: boolean;
  child: boolean;
  panes: Panes;
  restorePane: (pane: WorkspacePane) => void;
  collapsePane: (pane: WorkspacePane) => void;
  togglePanel: (fromDiscussion: boolean) => void;
  toggleMaximized: () => void;
};
type Selection = {
  requestKey: string;
  preference: Preference;
  restore?: { action: "panel" | "maximize"; preference: Preference };
};
export const FileWorkspaceContext = createContext<FileLayout | null>(null);

/** One controller per main/child pair. Keep recent choices in this renderer, never another window. */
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
  const workspaceKey = JSON.stringify([ref && scopedThreadKey(ref), childKey]);
  const requestKey = JSON.stringify([
    ownerKey,
    file?.id,
    file?.kind === "file" && file.revealRequestId,
    discussionReveal,
  ]);
  const prepareMotion = useWorkspacePaneMotion(embedded ? null : container, workspaceKey);
  const [selections, setSelections] = useState<ReadonlyMap<string, Selection>>(() => new Map());

  if (embedded) return inherited;
  if (!ownerKey || !isWorkspaceDocument(file)) return null;
  const child = childRef !== null;
  const requested = discussionReveal === undefined ? "file" : "discussion";
  const visible = (value: Preference) =>
    visibleWorkspacePanes(width, child, owner, requested === "discussion", value);
  const saved = selections.get(workspaceKey);
  const current = saved?.requestKey === requestKey ? saved : null;
  // Opening an item explicitly reveals it again. Preserve an existing split when it already shows that item.
  let preference =
    saved?.preference ??
    (maximized ? { hidden: ["main", "discussion"] as const, priority: [] } : unchanged);
  if (saved && !current && (requested === "discussion" || !visible(preference)[requested])) {
    preference = reveal(preference, requested);
  }
  // Consume changes once. A later resize must not replay an old document selection.
  if (saved && !current) {
    const next = new Map(selections);
    next.set(workspaceKey, { requestKey, preference });
    setSelections(next);
  }
  const set = (p: Preference, action?: "panel" | "maximize") => {
    setSelections((previous) => {
      const next = new Map(previous);
      next.delete(workspaceKey);
      if (next.size >= 32) next.delete(next.keys().next().value!);
      next.set(workspaceKey, {
        requestKey,
        preference: p,
        ...(action && { restore: { action, preference } }),
      });
      return next;
    });
  };
  const panes = visible(preference);
  const restorePane = (pane: WorkspacePane) => {
    if (!panes[pane]) prepareMotion("restore", pane);
    set(reveal(preference, pane));
  };
  const collapsePane = (pane: WorkspacePane) => {
    if (!panes[pane] || !all.some((other) => other !== pane && panes[other])) return;
    prepareMotion("collapse", pane);
    set({ priority: preference.priority, hidden: [...new Set([...preference.hidden, pane])] });
  };
  return {
    ownerKey,
    container,
    owner,
    child,
    panes,
    preview: file?.kind === "preview",
    restorePane,
    collapsePane,
    revealFile: () => restorePane("file"),
    togglePanel: (fromDiscussion) => {
      if (current?.restore?.action === "panel") return set(current.restore.preference);
      if (child && fromDiscussion) {
        if (panes.file) set({ hidden: ["file"], priority: ["discussion"] }, "panel");
        else restorePane("file");
      } else if (panes.file || panes.discussion)
        set({ hidden: ["file", "discussion"], priority: ["main"] }, "panel");
      else set(unchanged);
    },
    toggleMaximized: () => {
      if (current?.restore?.action === "maximize") return set(current.restore.preference);
      if (panes.file && !panes.main && !panes.discussion) return set(unchanged);
      set({ hidden: ["main", "discussion"], priority: ["file"] }, "maximize");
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
