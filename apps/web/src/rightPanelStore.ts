import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  arrangeWorkspace,
  isWorkspaceLeaf,
  workspaceLeaves,
  placeInWorkspace,
  validateWorkspaceSplit,
  type RightWorkspaceSplit,
  type WorkspaceAxis,
  type WorkspaceLeaf,
} from "./rightWorkspace";
import { useClosedViewStore } from "./closedViewStore";
import { resolveStorage } from "./lib/storage";
import { createRightPanelWindowStorage } from "./rightPanelWindowStorage";
import type { ThreadPanelPresentation } from "./rightPanelLayout";
import {
  DEFAULT_PROJECT_VIEW,
  PINNED_PROJECT_VIEWS,
  hasValidProjectWorkspaceView,
  isPinnedProjectTab,
  projectWorkspaceSurface,
  type ProjectWorkspaceView,
} from "./rightPanelProjectView";
import type { ChatFileAttachment } from "./types";

const RIGHT_PANEL_KINDS = [
  "diff",
  "files",
  "file",
  "preview",
  "device",
  "terminal",
  "pull-request",
  "pull-requests",
  "side-chat",
  "project",
] as const;
export type RightPanelKind = (typeof RIGHT_PANEL_KINDS)[number];
type SimpleRightPanelKind = Exclude<
  RightPanelKind,
  "file" | "terminal" | "pull-request" | "side-chat" | "project"
>;

export type PullRequestDetailTab = "summary" | "guide" | "timeline" | "code";

export interface DeviceTabTarget {
  hostId: string;
  deviceId: string;
  platform: "ios" | "android";
  name: string;
}

export type ProjectTaskContext = { id: ThreadId; title: string };

export type RightPanelSurface =
  | ReturnType<typeof projectWorkspaceSurface>
  | { id: `browser:${string}`; kind: "preview"; resourceId: string }
  | { id: "browser:new"; kind: "preview"; resourceId: null }
  | { id: "device" | `device:${string}`; kind: "device"; target?: DeviceTabTarget; title?: string }
  | {
      id: `terminal:${string}`;
      kind: "terminal";
      resourceId: string;
      terminalIds: string[];
      activeTerminalId: string;
      splitDirection?: "horizontal" | "vertical";
    }
  | { id: "diff"; kind: "diff" }
  | {
      id: "files";
      kind: "files";
      /** Set when breadcrumbs moved a folder browser up to the workspace root. */
      folderTrail?: string;
    }
  | {
      id: `file:${string}` | `attachment:${string}`;
      kind: "file";
      relativePath: string;
      revealLine: number | null;
      revealRequestId: number;
      attachment?: ChatFileAttachment;
      /** Deepest workspace path retained for navigating back down after moving up. */
      folderTrail?: string;
    }
  | {
      id: `pull-request:${string}`;
      kind: "pull-request";
      /** Cross-environment lists can repeat project ids; thread panels inherit their ref's environment. */
      environmentId?: string;
      projectId: string;
      host?: string;
      repository: string;
      number: number;
      url?: string;
      /** A clicked link waiting for the panel to show where it points; cleared once shown. */
      revealUrl?: string;
      detailTab?: PullRequestDetailTab;
    }
  | { id: "pull-requests"; kind: "pull-requests" }
  | {
      id: `side-chat:${string}`;
      kind: "side-chat";
      threadId: ThreadId;
      environmentId?: EnvironmentId;
      projectRootId?: ThreadId;
      task?: ProjectTaskContext;
    };

const RIGHT_PANEL_STORAGE_KEY = "t3code:right-panel-state:v2";
const RIGHT_PANEL_STORAGE_VERSION = 16;

export const PULL_REQUESTS_PANEL_REF = scopeThreadRef(
  EnvironmentId.make("pull-requests-panel"),
  ThreadId.make("pull-requests-panel"),
);

const isPullRequestsPanelKey = (threadKey: string) => threadKey.endsWith(":pull-requests-panel");

export function isWorkspaceDocument(surface: RightPanelSurface | null | undefined) {
  return surface?.kind === "file" || surface?.kind === "preview";
}

function keepsDiscussionPair(surface: RightPanelSurface | null | undefined) {
  return (
    isWorkspaceDocument(surface) ||
    surface?.kind === "files" ||
    (surface?.kind === "project" && surface.view === "context")
  );
}

export interface ThreadRightPanelState {
  workspaceSplit?: RightWorkspaceSplit;
  /** Keep the surviving pane mounted when its sibling is dismissed. */
  workspaceSinglePane?: WorkspaceLeaf;
  isOpen: boolean;
  activeSurfaceId: string | null;
  surfaces: RightPanelSurface[];
  pairedDiscussionId?: string;
  /** Explicitly picking a discussion while a document is open brings the discussion into view. */
  pairedDiscussionReveal?: number;
  projectTabsInitialized?: true;
  taskActivity?: { id: string; offset: number; revision?: number } | null;
  dismissedDeviceSurfaceIds?: string[];
  maximized?: true;
  proactiveDiffTurnId?: RunId;
}

export interface ThreadPanelVisibility {
  inlineOpen: boolean;
  popoverOpen: boolean;
}

interface RightPanelStoreState {
  splitWorkspace: (
    ref: ScopedThreadRef,
    axis: WorkspaceAxis,
    count?: 2 | 3 | 4,
    maximized?: boolean,
  ) => void;
  focusWorkspacePane: (ref: ScopedThreadRef, pane: WorkspaceLeaf) => void;
  placeWorkspaceSurface: (ref: ScopedThreadRef, pane: WorkspaceLeaf, id: string) => void;
  closeWorkspacePane: (ref: ScopedThreadRef, pane: WorkspaceLeaf, keepOnly?: boolean) => void;
  byThreadKey: Record<string, ThreadRightPanelState>;
  pendingMaximizeThreadKey: string | null;
  requestMaximize: (ref: ScopedThreadRef) => void;
  consumeMaximizeRequest: (ref: ScopedThreadRef) => boolean;
  threadPanelVisibilityByThreadKey: Record<string, ThreadPanelVisibility>;
  previousActiveSurfaceIdByThreadKey: Record<string, string>;
  userActionRevisionByThreadKey: Record<string, number>;
  closeRevisionByThreadKey: Record<string, number>;
  getUserActionRevision: (ref: ScopedThreadRef) => number;
  markUserAction: (ref: ScopedThreadRef) => number;
  /** Refused if the user chose a panel after expectedUserActionRevision was read. */
  openProactive: (
    ref: ScopedThreadRef,
    request:
      | Extract<RightPanelSurface, { kind: "pull-request" | "pull-requests" }>
      | { kind: "diff"; turnId: RunId },
    expectedUserActionRevision: number,
    activateExisting?: boolean,
  ) => boolean;
  open: (ref: ScopedThreadRef, kind: SimpleRightPanelKind) => void;
  initializeProjectTabs: (ref: ScopedThreadRef, openByDefault: boolean) => void;
  openProjectView: (
    ref: ScopedThreadRef,
    view: ProjectWorkspaceView,
    activity?: ThreadRightPanelState["taskActivity"],
  ) => void;
  openSideChat: (
    ref: ScopedThreadRef,
    threadId: ThreadId,
    projectRootId?: ThreadId,
    environmentId?: EnvironmentId,
    task?: ProjectTaskContext,
  ) => void;
  followProjectConversation: (
    from: ScopedThreadRef,
    to: ScopedThreadRef,
    projectRootId: ThreadId,
    isProjectDiscussion?: (id: ThreadId) => boolean,
  ) => void;
  openDevice: (ref: ScopedThreadRef, target: DeviceTabTarget, automatic?: boolean) => void;
  renameDevice: (ref: ScopedThreadRef, surfaceId: string, title: string) => void;
  openBrowser: (ref: ScopedThreadRef, tabId: string | null) => void;
  openFile: (ref: ScopedThreadRef, relativePath: string, line?: number) => void;
  /** Moves in place; "" opens the root explorer. folderTrail keeps the return path; keepSource opens beside the source. */
  navigateFolder: (
    ref: ScopedThreadRef,
    surfaceId: string,
    relativePath: string,
    folderTrail: string,
    keepSource?: boolean,
  ) => void;
  openAttachment: (ref: ScopedThreadRef, attachment: ChatFileAttachment) => void;
  openPullRequest: (
    ref: ScopedThreadRef,
    target: {
      environmentId?: string;
      projectId: string;
      host?: string;
      repository: string;
      number: number;
      url?: string;
      /** A clicked link to reveal; reopening a surface passes only its `url`. */
      revealUrl?: string;
      detailTab?: PullRequestDetailTab;
    },
  ) => void;
  setPullRequestDetailTab: (
    ref: ScopedThreadRef,
    surfaceId: string,
    detailTab: PullRequestDetailTab,
  ) => void;
  /** Clears the surface's pending link only while it is still `revealUrl`. */
  settlePullRequestReveal: (ref: ScopedThreadRef, surfaceId: string, revealUrl: string) => void;
  openTerminal: (ref: ScopedThreadRef, terminalId: string) => void;
  splitTerminal: (
    ref: ScopedThreadRef,
    surfaceId: string,
    terminalId: string,
    direction?: "horizontal" | "vertical",
  ) => void;
  activateTerminal: (ref: ScopedThreadRef, surfaceId: string, terminalId: string) => void;
  closeTerminal: (ref: ScopedThreadRef, surfaceId: string, terminalId: string) => void;
  activateSurface: (ref: ScopedThreadRef, surfaceId: string) => void;
  /** Agent-driven activation. Not a user action, so it does not move keyboard focus. */
  revealSurface: (ref: ScopedThreadRef, surfaceId: string) => void;
  closeSurface: (ref: ScopedThreadRef, surfaceId: string) => void;
  closeOtherSurfaces: (ref: ScopedThreadRef, surfaceId: string) => void;
  closeSurfacesToRight: (ref: ScopedThreadRef, surfaceId: string) => void;
  closeAllSurfaces: (ref: ScopedThreadRef) => void;
  moveSurface: (ref: ScopedThreadRef, surfaceId: string, toIndex: number) => void;
  reconcileBrowserSurfaces: (
    ref: ScopedThreadRef,
    tabIds: readonly string[],
    hiddenTabIds?: ReadonlySet<string>,
  ) => void;
  reconcileFileSurfaces: (ref: ScopedThreadRef, workspaceAvailable: boolean) => void;
  show: (ref: ScopedThreadRef) => void;
  close: (ref: ScopedThreadRef) => void;
  setMaximized: (ref: ScopedThreadRef, maximized: boolean) => void;
  toggleVisibility: (ref: ScopedThreadRef) => void;
  toggle: (ref: ScopedThreadRef, kind: SimpleRightPanelKind) => void;
  setThreadPanelOpen: (
    ref: ScopedThreadRef,
    presentation: ThreadPanelPresentation,
    open: boolean,
  ) => void;
  toggleThreadPanel: (ref: ScopedThreadRef, presentation: ThreadPanelPresentation) => void;
  removeThread: (ref: ScopedThreadRef) => void;
}

const EMPTY_THREAD_STATE: ThreadRightPanelState = {
  isOpen: false,
  activeSurfaceId: null,
  surfaces: [],
};

const DEFAULT_THREAD_PANEL_VISIBILITY: ThreadPanelVisibility = {
  inlineOpen: true,
  popoverOpen: false,
};

const singletonSurface = (kind: Exclude<SimpleRightPanelKind, "preview">): RightPanelSurface => {
  switch (kind) {
    case "diff":
      return { id: "diff", kind };
    case "files":
      return { id: "files", kind };
    case "pull-requests":
      return { id: "pull-requests", kind };
    case "device":
      return { id: "device", kind };
  }
};

const browserSurface = (tabId: string | null): RightPanelSurface =>
  tabId
    ? { id: `browser:${tabId}`, kind: "preview", resourceId: tabId }
    : { id: "browser:new", kind: "preview", resourceId: null };

const fileSurface = (
  relativePath: string,
  revealLine: number | null,
  revealRequestId: number,
): RightPanelSurface => ({
  id: `file:${relativePath}`,
  kind: "file",
  relativePath,
  revealLine,
  revealRequestId,
});

const attachmentSurface = (attachment: ChatFileAttachment): RightPanelSurface => ({
  id: `attachment:${attachment.id}`,
  kind: "file",
  relativePath: attachment.name,
  revealLine: null,
  revealRequestId: 0,
  attachment,
});

const terminalSurface = (terminalId: string): RightPanelSurface => ({
  id: `terminal:${terminalId}`,
  kind: "terminal",
  resourceId: terminalId,
  terminalIds: [terminalId],
  activeTerminalId: terminalId,
});

export type PullRequestSurface = Extract<RightPanelSurface, { kind: "pull-request" }>;

export function pullRequestSurfaceId(target: {
  environmentId?: string;
  projectId: string;
  host?: string;
  repository: string;
  number: number;
}): PullRequestSurface["id"] {
  const scope =
    target.environmentId === undefined ? "" : `${encodeURIComponent(target.environmentId)}:`;
  const host = target.host === undefined ? "" : `${encodeURIComponent(target.host.toLowerCase())}:`;
  return `pull-request:${scope}${encodeURIComponent(target.projectId)}:${host}${encodeURIComponent(target.repository)}:${target.number}`;
}

export function pullRequestSurface(target: {
  environmentId?: string;
  projectId: string;
  host?: string;
  repository: string;
  number: number;
  url?: string;
  detailTab?: PullRequestDetailTab;
}): PullRequestSurface {
  return {
    id: pullRequestSurfaceId(target),
    kind: "pull-request",
    ...(target.environmentId === undefined ? {} : { environmentId: target.environmentId }),
    projectId: target.projectId,
    ...(typeof target.host === "string" ? { host: target.host.toLowerCase() } : {}),
    repository: target.repository,
    number: target.number,
    ...(typeof target.url === "string" ? { url: target.url } : {}),
    ...(target.detailTab === undefined ? {} : { detailTab: target.detailTab }),
  };
}

/** A pending link belongs to the click that made it, not to a reload or a reopen. */
const withoutReveal = (surface: RightPanelSurface): RightPanelSurface => {
  if (surface.kind !== "pull-request" || surface.revealUrl === undefined) return surface;
  const { revealUrl: _pending, ...rest } = surface;
  return rest;
};

const upsertSurface = (
  current: ThreadRightPanelState,
  surface: RightPanelSurface,
  activate = true,
): ThreadRightPanelState => ({
  ...current,
  isOpen: true,
  surfaces: current.surfaces.some((entry) => entry.id === surface.id)
    ? current.surfaces
    : [...current.surfaces, surface],
  activeSurfaceId: activate ? surface.id : current.activeSurfaceId,
});

const DEFAULT_PROJECT_SURFACE_ID = projectWorkspaceSurface(DEFAULT_PROJECT_VIEW).id;

const pinnedProjectTabs = (current: ThreadRightPanelState): ThreadRightPanelState => ({
  ...current,
  projectTabsInitialized: true,
  surfaces: [
    ...PINNED_PROJECT_VIEWS.map(projectWorkspaceSurface),
    ...current.surfaces.filter(
      (surface) => !isPinnedProjectTab(surface) && surface.kind !== "files",
    ),
  ],
  activeSurfaceId:
    current.activeSurfaceId === "files"
      ? "project:context"
      : (current.activeSurfaceId ?? DEFAULT_PROJECT_SURFACE_ID),
});

const filesSurface = (current: ThreadRightPanelState) =>
  current.projectTabsInitialized ? projectWorkspaceSurface("context") : singletonSurface("files");

const explorerInAnotherPane = ({ workspaceSplit: split }: ThreadRightPanelState) =>
  split && workspaceLeaves(split).some((pane) => pane !== split.focused && split[pane] === "files");

const updateThreadStateMap = (
  byThreadKey: Record<string, ThreadRightPanelState>,
  threadKey: string,
  updater: (current: ThreadRightPanelState) => ThreadRightPanelState,
): Record<string, ThreadRightPanelState> => {
  const current = byThreadKey[threadKey] ?? EMPTY_THREAD_STATE;
  let next = updater(current);
  if (next === current) return byThreadKey;
  if (
    next.workspaceSplit &&
    next.workspaceSplit === current.workspaceSplit &&
    (current.activeSurfaceId !== next.activeSurfaceId || current.surfaces !== next.surfaces)
  ) {
    const valid = validateWorkspaceSplit(next.workspaceSplit, next.surfaces);
    if (!valid) {
      next = { ...next };
      delete next.workspaceSplit;
    } else {
      const lost = !!current.workspaceSplit?.[valid.focused] && !valid[valid.focused];
      const activeChanged =
        current.activeSurfaceId !== next.activeSurfaceId && next.activeSurfaceId;
      next = {
        ...next,
        workspaceSplit:
          activeChanged && !lost ? placeInWorkspace(valid, valid.focused, activeChanged) : valid,
      };
      if (lost)
        next.activeSurfaceId =
          workspaceLeaves(valid)
            .map((p) => valid[p])
            .find(Boolean) ?? null;
    }
  }
  if (current.activeSurfaceId !== next.activeSurfaceId || current.surfaces !== next.surfaces) {
    const previous = getActiveRightPanelSurface(current);
    const candidate =
      next.pairedDiscussionId ?? (previous?.kind === "side-chat" ? previous.id : undefined);
    const pair =
      candidate &&
      keepsDiscussionPair(getActiveRightPanelSurface(next)) &&
      next.surfaces.some((tab) => tab.id === candidate && tab.kind === "side-chat")
        ? candidate
        : undefined;
    if (pair !== next.pairedDiscussionId) {
      next = { ...next };
      if (pair) next.pairedDiscussionId = pair;
      else {
        delete next.pairedDiscussionId;
        delete next.pairedDiscussionReveal;
      }
    }
  }
  if (
    !next.isOpen &&
    next.activeSurfaceId === null &&
    next.surfaces.length === 0 &&
    !next.projectTabsInitialized &&
    !next.dismissedDeviceSurfaceIds?.length &&
    next.proactiveDiffTurnId === undefined
  ) {
    if (!(threadKey in byThreadKey)) return byThreadKey;
    const { [threadKey]: _removed, ...rest } = byThreadKey;
    return rest;
  }
  return { ...byThreadKey, [threadKey]: next };
};

const updateThreadPanelVisibilityMap = (
  byThreadKey: Record<string, ThreadPanelVisibility>,
  threadKey: string,
  updater: (current: ThreadPanelVisibility) => ThreadPanelVisibility,
): Record<string, ThreadPanelVisibility> => {
  const current = byThreadKey[threadKey] ?? DEFAULT_THREAD_PANEL_VISIBILITY;
  const next = updater(current);
  if (next.inlineOpen && !next.popoverOpen) {
    if (!(threadKey in byThreadKey)) return byThreadKey;
    const { [threadKey]: _removed, ...rest } = byThreadKey;
    return rest;
  }
  if (next === current) return byThreadKey;
  return { ...byThreadKey, [threadKey]: next };
};

type RightPanelStoreData = Pick<
  RightPanelStoreState,
  "byThreadKey" | "threadPanelVisibilityByThreadKey" | "previousActiveSurfaceIdByThreadKey"
>;

const updateThread = (
  state: RightPanelStoreData,
  threadKey: string,
  updater: (current: ThreadRightPanelState) => ThreadRightPanelState,
): RightPanelStoreData => {
  const current = state.byThreadKey[threadKey] ?? EMPTY_THREAD_STATE;
  const byThreadKey = updateThreadStateMap(state.byThreadKey, threadKey, updater);
  const next = byThreadKey[threadKey] ?? EMPTY_THREAD_STATE;
  let threadPanelVisibilityByThreadKey = state.threadPanelVisibilityByThreadKey;
  let previousActiveSurfaceIdByThreadKey = state.previousActiveSurfaceIdByThreadKey;

  if (
    current.activeSurfaceId &&
    next.activeSurfaceId &&
    current.activeSurfaceId !== next.activeSurfaceId
  ) {
    if (next.surfaces.some((surface) => surface.id === current.activeSurfaceId)) {
      previousActiveSurfaceIdByThreadKey = {
        ...previousActiveSurfaceIdByThreadKey,
        [threadKey]: current.activeSurfaceId,
      };
    } else if (threadKey in previousActiveSurfaceIdByThreadKey) {
      const { [threadKey]: _removed, ...rest } = previousActiveSurfaceIdByThreadKey;
      previousActiveSurfaceIdByThreadKey = rest;
    }
  }

  if (!current.isOpen && next.isOpen) {
    threadPanelVisibilityByThreadKey = updateThreadPanelVisibilityMap(
      threadPanelVisibilityByThreadKey,
      threadKey,
      (visibility) => (visibility.popoverOpen ? { ...visibility, popoverOpen: false } : visibility),
    );
  } else if (current.isOpen && !next.isOpen) {
    threadPanelVisibilityByThreadKey = updateThreadPanelVisibilityMap(
      threadPanelVisibilityByThreadKey,
      threadKey,
      (visibility) =>
        visibility.popoverOpen && !visibility.inlineOpen
          ? { ...visibility, inlineOpen: true }
          : visibility,
    );
  }

  return {
    byThreadKey,
    threadPanelVisibilityByThreadKey,
    previousActiveSurfaceIdByThreadKey,
  };
};

const automaticUpdate = (
  state: RightPanelStoreState,
  threadKey: string,
  updater: (current: ThreadRightPanelState) => ThreadRightPanelState,
): Partial<RightPanelStoreState> => ({
  ...updateThread(state, threadKey, updater),
});

const userAction = (
  state: RightPanelStoreState,
  threadKey: string,
  updater: (current: ThreadRightPanelState) => ThreadRightPanelState,
  closesView = false,
) => ({
  ...updateThread(state, threadKey, (current) => {
    const next = updater(current);
    if (next === current) return current;
    const removedDevices = current.surfaces.filter(
      (surface) =>
        surface.kind === "device" && !next.surfaces.some((entry) => entry.id === surface.id),
    );
    if (removedDevices.length === 0) return next;
    return {
      ...next,
      dismissedDeviceSurfaceIds: [
        ...new Set([
          ...(next.dismissedDeviceSurfaceIds ?? []),
          ...removedDevices.map((surface) => surface.id),
        ]),
      ],
    };
  }),
  userActionRevisionByThreadKey: {
    ...state.userActionRevisionByThreadKey,
    [threadKey]: (state.userActionRevisionByThreadKey[threadKey] ?? 0) + 1,
  },
  ...(closesView
    ? {
        closeRevisionByThreadKey: {
          ...state.closeRevisionByThreadKey,
          [threadKey]: (state.closeRevisionByThreadKey[threadKey] ?? 0) + 1,
        },
      }
    : {}),
});

const activated = (current: ThreadRightPanelState, surfaceId: string): ThreadRightPanelState =>
  current.surfaces.some((surface) => surface.id === surfaceId)
    ? { ...current, isOpen: true, activeSurfaceId: surfaceId }
    : current;

// A child tool replaces the host document in the shared pane, including opens before React mounts.
const selectTool = (
  state: RightPanelStoreState,
  threadKey: string,
  updater: (current: ThreadRightPanelState) => ThreadRightPanelState,
) => {
  const next = userAction(state, threadKey, (current) => {
    let updated = updater(current);
    const { workspaceSplit: split, activeSurfaceId: id } = updated;
    if (split && id && split[split.focused] !== id) {
      // A file can replace its explorer in one action. Place it before pruning the old tab.
      const placed = placeInWorkspace(split, split.focused, id);
      const workspaceSplit = validateWorkspaceSplit(placed, updated.surfaces);
      if (workspaceSplit) updated = { ...updated, workspaceSplit };
    }
    if (updated === current || updated.pairedDiscussionReveal === undefined) return updated;
    const { pairedDiscussionReveal: _reveal, ...rest } = updated;
    return rest;
  });
  const panels = next.byThreadKey;
  const selected = panels[threadKey];
  if (panels === state.byThreadKey || !selected?.isOpen || !selected.activeSurfaceId) return next;
  for (const [hostKey, host] of Object.entries(panels)) {
    const discussionId =
      host.pairedDiscussionId ??
      (host.pairedDiscussionReveal !== undefined ? host.activeSurfaceId : null);
    if (!host.isOpen || host.workspaceSplit || !discussionId) continue;
    const ref = parseScopedThreadKey(hostKey);
    const discussion = host.surfaces.find((tab) => tab.id === discussionId);
    if (!ref || discussion?.kind !== "side-chat") continue;
    if (
      scopedThreadKey(
        scopeThreadRef(discussion.environmentId ?? ref.environmentId, discussion.threadId),
      ) !== threadKey
    )
      continue;
    Object.assign(
      next,
      updateThread(
        { ...state, ...next },
        hostKey,
        ({ pairedDiscussionReveal: _reveal, ...current }) => activated(current, discussion.id),
      ),
    );
  }
  return next;
};

const closeAction = (
  state: RightPanelStoreState,
  threadKey: string,
  updater: (current: ThreadRightPanelState) => ThreadRightPanelState,
): Partial<RightPanelStoreState> => userAction(state, threadKey, updater, true);

function normalizeRevealLine(line: number | undefined): number | null {
  if (line === undefined || !Number.isFinite(line)) return null;
  return Math.max(1, Math.trunc(line));
}

export function migratePersistedRightPanelState(
  persistedState: unknown,
  version = RIGHT_PANEL_STORAGE_VERSION,
): {
  byThreadKey: Record<string, ThreadRightPanelState>;
  threadPanelVisibilityByThreadKey: Record<string, ThreadPanelVisibility>;
} {
  if (!persistedState || typeof persistedState !== "object") {
    return { byThreadKey: {}, threadPanelVisibilityByThreadKey: {} };
  }
  const byThreadKey =
    "byThreadKey" in persistedState &&
    persistedState.byThreadKey &&
    typeof persistedState.byThreadKey === "object"
      ? Object.fromEntries(
          Object.entries(persistedState.byThreadKey as Record<string, ThreadRightPanelState>)
            .filter(([threadKey]) => !isPullRequestsPanelKey(threadKey))
            .map(([threadKey, threadState]) => {
              const validThreadState =
                threadState && typeof threadState === "object" ? threadState : null;
              const projectViews = new Set<ProjectWorkspaceView>();
              const surfaces = Array.isArray(validThreadState?.surfaces)
                ? validThreadState.surfaces.flatMap<RightPanelSurface>((surface) => {
                    if (!surface || typeof surface !== "object") return [];
                    if (
                      surface.kind === "side-chat" &&
                      !surface.environmentId &&
                      surface.threadId === parseScopedThreadKey(threadKey)?.threadId
                    )
                      return [];
                    const kind = (surface as { kind?: string }).kind;
                    if (kind === "plan" || kind === "agents") return [];
                    if (surface.kind === "project") {
                      if (!hasValidProjectWorkspaceView(surface) || projectViews.has(surface.view))
                        return [];
                      projectViews.add(surface.view);
                      return [projectWorkspaceSurface(surface.view)];
                    }
                    if (
                      (surface.kind === "file" || surface.kind === "files") &&
                      "folderTrail" in surface &&
                      typeof surface.folderTrail !== "string"
                    ) {
                      const { folderTrail: _invalid, ...rest } = surface;
                      surface = rest;
                    }
                    if (surface.kind === "file") {
                      const revealLine =
                        typeof surface.revealLine === "number" &&
                        Number.isFinite(surface.revealLine)
                          ? Math.max(1, Math.trunc(surface.revealLine))
                          : null;
                      const revealRequestId =
                        typeof surface.revealRequestId === "number" &&
                        Number.isSafeInteger(surface.revealRequestId) &&
                        surface.revealRequestId >= 0
                          ? surface.revealRequestId
                          : 0;
                      return [{ ...surface, revealLine, revealRequestId }];
                    }
                    if (surface.kind === "pull-request") {
                      if (
                        typeof surface.projectId !== "string" ||
                        typeof surface.repository !== "string" ||
                        typeof surface.number !== "number" ||
                        !Number.isSafeInteger(surface.number) ||
                        surface.number < 1
                      ) {
                        return [];
                      }
                      const { environmentId, ...rest } = surface;
                      return [
                        pullRequestSurface({
                          ...rest,
                          ...(typeof environmentId === "string" ? { environmentId } : {}),
                        }),
                      ];
                    }
                    if (surface.kind !== "terminal") return [surface];
                    if (
                      !("resourceId" in surface) ||
                      typeof surface.resourceId !== "string" ||
                      surface.id !== `terminal:${surface.resourceId}`
                    ) {
                      return [];
                    }
                    const terminalIds =
                      "terminalIds" in surface && Array.isArray(surface.terminalIds)
                        ? [
                            ...new Set(
                              surface.terminalIds.filter(
                                (terminalId): terminalId is string =>
                                  typeof terminalId === "string",
                              ),
                            ),
                          ]
                        : [surface.resourceId];
                    const activeTerminalId =
                      "activeTerminalId" in surface &&
                      typeof surface.activeTerminalId === "string" &&
                      terminalIds.includes(surface.activeTerminalId)
                        ? surface.activeTerminalId
                        : (terminalIds[0] ?? surface.resourceId);
                    return [
                      {
                        ...surface,
                        terminalIds: terminalIds.length > 0 ? terminalIds : [surface.resourceId],
                        activeTerminalId,
                      },
                    ];
                  })
                : [];
              const rawActiveSurfaceId = validThreadState?.activeSurfaceId;
              const previousDefault =
                version < 16 &&
                projectViews.has("threads") &&
                rawActiveSurfaceId === "project:threads";
              const persistedActiveSurfaceId = previousDefault
                ? DEFAULT_PROJECT_SURFACE_ID
                : surfaces.some((surface) => surface.id === rawActiveSurfaceId)
                  ? (rawActiveSurfaceId ?? null)
                  : rawActiveSurfaceId === "pull-request"
                    ? (surfaces.find((surface) => surface.kind === "pull-request")?.id ?? null)
                    : null;
              const isOpen =
                (surfaces.length > 0 || validThreadState?.surfaces?.length === 0) &&
                (typeof validThreadState?.isOpen === "boolean"
                  ? validThreadState.isOpen
                  : persistedActiveSurfaceId !== null);
              const activeSurfaceId =
                persistedActiveSurfaceId ??
                (isOpen || rawActiveSurfaceId === "agents" ? (surfaces[0]?.id ?? null) : null);
              const workspaceSplit = validateWorkspaceSplit(
                validThreadState?.workspaceSplit,
                surfaces,
              );
              const restored: ThreadRightPanelState = {
                ...(workspaceSplit ? { workspaceSplit } : {}),
                ...(isWorkspaceLeaf(validThreadState?.workspaceSinglePane)
                  ? { workspaceSinglePane: validThreadState.workspaceSinglePane }
                  : {}),
                isOpen,
                surfaces,
                activeSurfaceId,
                ...(keepsDiscussionPair(surfaces.find((tab) => tab.id === activeSurfaceId)) &&
                surfaces.some(
                  (tab) =>
                    tab.kind === "side-chat" && tab.id === validThreadState?.pairedDiscussionId,
                )
                  ? {
                      pairedDiscussionId: validThreadState!.pairedDiscussionId!,
                    }
                  : {}),
                ...(Number.isSafeInteger(validThreadState?.pairedDiscussionReveal) &&
                (validThreadState?.pairedDiscussionReveal ?? 0) > 0 &&
                surfaces.some(
                  (tab) =>
                    tab.kind === "side-chat" &&
                    (tab.id === activeSurfaceId || tab.id === validThreadState?.pairedDiscussionId),
                )
                  ? { pairedDiscussionReveal: validThreadState!.pairedDiscussionReveal! }
                  : {}),
                ...(projectViews.size > 0 || validThreadState?.projectTabsInitialized === true
                  ? { projectTabsInitialized: true as const }
                  : {}),
                ...(typeof validThreadState?.proactiveDiffTurnId === "string"
                  ? { proactiveDiffTurnId: RunId.make(validThreadState.proactiveDiffTurnId) }
                  : {}),
                ...(Array.isArray(validThreadState?.dismissedDeviceSurfaceIds)
                  ? {
                      dismissedDeviceSurfaceIds: validThreadState.dismissedDeviceSurfaceIds.filter(
                        (id): id is string => typeof id === "string",
                      ),
                    }
                  : {}),
                ...(validThreadState?.maximized === true ? { maximized: true as const } : {}),
              };
              return [
                threadKey,
                restored.projectTabsInitialized ? pinnedProjectTabs(restored) : restored,
              ];
            }),
        )
      : {};
  const threadPanelVisibilityByThreadKey =
    "threadPanelVisibilityByThreadKey" in persistedState &&
    persistedState.threadPanelVisibilityByThreadKey &&
    typeof persistedState.threadPanelVisibilityByThreadKey === "object"
      ? Object.fromEntries(
          Object.entries(
            persistedState.threadPanelVisibilityByThreadKey as Record<string, unknown>,
          ).flatMap(([threadKey, value]) => {
            if (!value || typeof value !== "object" || !("inlineOpen" in value)) return [];
            return value.inlineOpen === false
              ? [[threadKey, { inlineOpen: false, popoverOpen: false }]]
              : [];
          }),
        )
      : {};
  return { byThreadKey, threadPanelVisibilityByThreadKey };
}

// Avoid serializing every conversation on a focus change in an unrelated window.
const persistedThread = (thread: ThreadRightPanelState) =>
  thread.surfaces.some((s) => s.kind === "pull-request" && s.revealUrl !== undefined)
    ? { ...thread, surfaces: thread.surfaces.map(withoutReveal) }
    : thread;
const hiddenInline = { inlineOpen: false, popoverOpen: false };
const browserStorage = (key: "localStorage" | "sessionStorage") => {
  try {
    return typeof window === "undefined" ? undefined : window[key];
  } catch {
    return undefined;
  }
};
const local = browserStorage("localStorage");
const session = browserStorage("sessionStorage");
const persistedPanels =
  local || session
    ? createRightPanelWindowStorage(
        local,
        session,
        RIGHT_PANEL_STORAGE_VERSION,
        migratePersistedRightPanelState,
      )
    : createJSONStorage<ReturnType<typeof migratePersistedRightPanelState>>(() =>
        resolveStorage(undefined),
      );
export const useRightPanelStore = create<RightPanelStoreState>()(
  persist(
    (set, get) => ({
      byThreadKey: {},
      splitWorkspace: (ref, axis, count = 2, maximized) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => {
            if (!current.activeSurfaceId) return current;
            const split = arrangeWorkspace(
              current.workspaceSplit,
              current.workspaceSinglePane ?? "first",
              current.activeSurfaceId,
              axis,
              count,
            );
            // A file can be maximized by its own layout controller before it joins the split.
            const { maximized: storedMaximized, ...rest } = current;
            return {
              ...rest,
              ...((maximized ?? storedMaximized) && { maximized: true as const }),
              isOpen: true,
              activeSurfaceId: split[split.focused] ?? current.activeSurfaceId,
              workspaceSplit: split,
            };
          }),
        ),
      focusWorkspacePane: (ref, pane) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => {
            const split = current.workspaceSplit;
            if (!split || split[pane] === undefined || split.focused === pane) return current;
            return {
              ...current,
              activeSurfaceId: split[pane] ?? current.activeSurfaceId,
              workspaceSplit: { ...split, focused: pane },
            };
          }),
        ),
      placeWorkspaceSurface: (ref, pane, id) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => {
            if (
              current.workspaceSplit?.[pane] === undefined ||
              !current.surfaces.some((tab) => tab.id === id)
            )
              return current;
            return {
              ...current,
              isOpen: true,
              activeSurfaceId: id,
              workspaceSplit: placeInWorkspace(current.workspaceSplit, pane, id),
            };
          }),
        ),
      closeWorkspacePane: (ref, pane, keepOnly = false) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => {
            const split = current.workspaceSplit;
            if (!split || split[pane] === undefined) return current;
            const remaining = workspaceLeaves(split).filter((p) =>
              keepOnly ? p === pane : p !== pane,
            );
            const focused =
              remaining.includes(split.focused) && split[split.focused]
                ? split.focused
                : (remaining.find((p) => split[p]) ?? pane);
            const activeSurfaceId = split[focused] ?? current.activeSurfaceId;
            if (remaining.length > 1 && focused !== pane) {
              const next = { ...split, focused };
              delete next[pane];
              if (next.axis === "three-columns") next.axis = "columns";
              return { ...current, activeSurfaceId, workspaceSplit: next };
            }
            const { workspaceSplit: _split, ...rest } = current;
            return { ...rest, activeSurfaceId, workspaceSinglePane: focused };
          }),
        ),
      pendingMaximizeThreadKey: null,
      requestMaximize: (ref) => set({ pendingMaximizeThreadKey: scopedThreadKey(ref) }),
      consumeMaximizeRequest: (ref) => {
        if (get().pendingMaximizeThreadKey !== scopedThreadKey(ref)) return false;
        set({ pendingMaximizeThreadKey: null });
        return true;
      },
      threadPanelVisibilityByThreadKey: {},
      previousActiveSurfaceIdByThreadKey: {},
      userActionRevisionByThreadKey: {},
      closeRevisionByThreadKey: {},
      getUserActionRevision: (ref) =>
        get().userActionRevisionByThreadKey[scopedThreadKey(ref)] ?? 0,
      markUserAction: (ref) => {
        const revision = get().getUserActionRevision(ref) + 1;
        set((state) => ({
          userActionRevisionByThreadKey: {
            ...state.userActionRevisionByThreadKey,
            [scopedThreadKey(ref)]: revision,
          },
        }));
        return revision;
      },
      openProactive: (ref, request, expectedUserActionRevision, activateExisting = false) => {
        let opened = false;
        set((state) => {
          const threadKey = scopedThreadKey(ref);
          const activePanel = selectActiveRightPanel(state.byThreadKey, ref);
          if (request.kind === "diff") {
            const current = selectThreadRightPanelState(state.byThreadKey, ref);
            if (current.proactiveDiffTurnId === request.turnId) return state;
            opened =
              (state.userActionRevisionByThreadKey[threadKey] ?? 0) ===
                expectedUserActionRevision &&
              activePanel !== "diff" &&
              activePanel !== "pull-request" &&
              activePanel !== "pull-requests" &&
              activePanel !== "project";
            // Record the offer even when refused, so a revisit does not retry this turn.
            return automaticUpdate(state, threadKey, (thread) => ({
              ...(opened ? upsertSurface(thread, singletonSurface("diff")) : thread),
              proactiveDiffTurnId: request.turnId,
            }));
          }
          if (
            activePanel === "project" ||
            (state.userActionRevisionByThreadKey[threadKey] ?? 0) !== expectedUserActionRevision
          ) {
            return state;
          }
          // Keep an existing PR tab where the user left it when revisiting a thread.
          if (
            !activateExisting &&
            selectThreadRightPanelState(state.byThreadKey, ref).surfaces.some(
              (entry) => entry.id === request.id,
            )
          ) {
            return state;
          }
          opened = true;
          return automaticUpdate(state, threadKey, (current) => upsertSurface(current, request));
        });
        return opened;
      },
      open: (ref, kind) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) => {
            if (kind === "preview") {
              const existing = current.surfaces.find((surface) => surface.kind === "preview");
              return upsertSurface(current, existing ?? browserSurface(null));
            }
            return upsertSurface(
              current,
              kind === "files" ? filesSurface(current) : singletonSurface(kind),
            );
          }),
        ),
      initializeProjectTabs: (ref, openByDefault) => {
        const key = scopedThreadKey(ref);
        set((state) =>
          state.byThreadKey[key]?.projectTabsInitialized
            ? state
            : automaticUpdate(state, key, (current) =>
                pinnedProjectTabs({ ...current, isOpen: current.isOpen || openByDefault }),
              ),
        );
      },
      openProjectView: (ref, view, activity) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) => ({
            ...upsertSurface(
              current.projectTabsInitialized ? current : pinnedProjectTabs(current),
              projectWorkspaceSurface(view),
            ),
            ...(view === "tasks" && activity !== undefined ? { taskActivity: activity } : {}),
          })),
        ),
      openDevice: (ref, target, automatic = false) =>
        set((state) =>
          (automatic ? automaticUpdate : selectTool)(state, scopedThreadKey(ref), (current) => {
            const id =
              `device:${encodeURIComponent(target.hostId)}:${encodeURIComponent(target.deviceId)}` as const;
            if (automatic && current.dismissedDeviceSurfaceIds?.includes(id)) return current;
            const surface: RightPanelSurface = { id, kind: "device", target };
            const existing = current.surfaces.find((entry) => entry.id === id);
            const surfaces = existing
              ? current.surfaces.filter((entry) => entry.id !== "device")
              : current.surfaces.map((entry) => (entry.id === "device" ? surface : entry));
            return upsertSurface(
              {
                ...current,
                surfaces,
                dismissedDeviceSurfaceIds: (current.dismissedDeviceSurfaceIds ?? []).filter(
                  (entry) => entry !== id,
                ),
              },
              existing ?? surface,
            );
          }),
        ),
      openSideChat: (ref, threadId, projectRootId, environmentId = ref.environmentId, task) => {
        const remote = ref.environmentId !== environmentId;
        if (!remote && ref.threadId === threadId) return;
        const surface = {
          id: `side-chat:${remote ? scopedThreadKey({ environmentId, threadId }) : threadId}` as const,
          kind: "side-chat" as const,
          threadId,
          ...(projectRootId ? { projectRootId } : {}),
          ...(remote ? { environmentId } : {}),
          ...(!remote && task ? { task } : {}),
        };
        set((state) =>
          userAction(
            state,
            scopedThreadKey(ref),
            (current) => {
              const base =
                projectRootId && !current.projectTabsInitialized
                  ? pinnedProjectTabs(current)
                  : current;
              const next = upsertSurface(base, surface);
              if (projectRootId && !current.workspaceSplit) delete next.maximized;
              if (
                !current.workspaceSplit &&
                isWorkspaceDocument(getActiveRightPanelSurface(current))
              ) {
                next.activeSurfaceId = current.activeSurfaceId;
                next.pairedDiscussionId = surface.id;
              }
              if (
                next.pairedDiscussionId === surface.id ||
                isWorkspaceDocument(
                  selectActiveRightPanelSurface(state.byThreadKey, { environmentId, threadId }),
                )
              ) {
                next.pairedDiscussionReveal = (current.pairedDiscussionReveal ?? 0) + 1;
              }
              if (next.surfaces !== base.surfaces) return next;
              return {
                ...next,
                surfaces: next.surfaces.map((tab) =>
                  tab.kind === "side-chat" &&
                  tab.id === surface.id &&
                  (tab.task?.id !== surface.task?.id ||
                    tab.task?.title !== surface.task?.title ||
                    (projectRootId && !tab.projectRootId))
                    ? {
                        ...surface,
                        ...(tab.projectRootId && !projectRootId
                          ? { projectRootId: tab.projectRootId }
                          : {}),
                      }
                    : tab,
                ),
              };
            },
            false,
          ),
        );
      },
      followProjectConversation: (from, to, projectRootId, isProjectDiscussion) => {
        if (from.environmentId !== to.environmentId || from.threadId === to.threadId) return;
        set((state) => {
          const source = selectThreadRightPanelState(state.byThreadKey, from);
          const belongsToProject = (tab: RightPanelSurface) =>
            tab.kind === "project" ||
            (tab.kind === "side-chat" &&
              (tab.projectRootId === projectRootId ||
                (!tab.projectRootId && isProjectDiscussion?.(tab.threadId) === true)));
          if (!source.projectTabsInitialized && !source.surfaces.some(belongsToProject))
            return state;
          const projectTabs = source.surfaces
            .filter(
              (tab) =>
                belongsToProject(tab) &&
                !(tab.kind === "side-chat" && !tab.environmentId && tab.threadId === to.threadId),
            )
            .map((tab) =>
              tab.kind === "side-chat" && !tab.projectRootId ? { ...tab, projectRootId } : tab,
            );
          return userAction(
            state,
            scopedThreadKey(to),
            (current) => {
              const privateTabs = current.surfaces.filter(
                (tab) =>
                  !belongsToProject(tab) &&
                  !projectTabs.some((shared) => shared.id === tab.id) &&
                  !(tab.kind === "side-chat" && !tab.environmentId && tab.threadId === to.threadId),
              );
              const surfaces = [...projectTabs, ...privateTabs];
              const active =
                projectTabs.find((tab) => tab.id === source.activeSurfaceId) ??
                privateTabs.find((tab) => tab.id === current.activeSurfaceId) ??
                projectTabs.find(
                  (tab) => tab.kind === "project" && tab.view === DEFAULT_PROJECT_VIEW,
                ) ??
                surfaces[0];
              const { maximized: _maximized, ...rest } = current;
              return pinnedProjectTabs({
                ...rest,
                surfaces,
                activeSurfaceId: active?.id ?? null,
                isOpen: source.isOpen,
              });
            },
            false,
          );
        });
      },
      renameDevice: (ref, surfaceId, title) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => ({
            ...current,
            surfaces: current.surfaces.map((surface) =>
              surface.id === surfaceId && surface.kind === "device"
                ? { ...surface, title: title.trim() || surface.target?.name || "Device" }
                : surface,
            ),
          })),
        ),
      openBrowser: (ref, tabId) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) => {
            const surface = browserSurface(tabId);
            const withoutPlaceholder = tabId
              ? current.surfaces.filter((entry) => entry.id !== "browser:new")
              : current.surfaces;
            return upsertSurface({ ...current, surfaces: withoutPlaceholder }, surface);
          }),
        ),
      openPullRequest: (ref, target) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) => {
            const surface = pullRequestSurface(target);
            const next = upsertSurface(current, surface);
            const { url, revealUrl } = target;
            if (!url && !revealUrl) return next;
            return {
              ...next,
              surfaces: next.surfaces.map((entry) => {
                if (entry.id !== surface.id || entry.kind !== "pull-request") return entry;
                // A later link replaces one not yet shown.
                const { revealUrl: _previous, ...rest } = entry;
                return { ...rest, ...surface, ...(revealUrl ? { revealUrl } : {}) };
              }),
            };
          }),
        ),
      setPullRequestDetailTab: (ref, surfaceId, detailTab) =>
        set((state) => {
          const threadKey = scopedThreadKey(ref);
          const existing = state.byThreadKey[threadKey]?.surfaces.find(
            (surface) => surface.id === surfaceId,
          );
          if (existing?.kind !== "pull-request" || (existing.detailTab ?? "summary") === detailTab)
            return state;
          return automaticUpdate(state, threadKey, (current) => ({
            ...current,
            surfaces: current.surfaces.map((surface) =>
              surface.id === surfaceId && surface.kind === "pull-request"
                ? { ...surface, detailTab }
                : surface,
            ),
          }));
        }),
      settlePullRequestReveal: (ref, surfaceId, revealUrl) =>
        set((state) => {
          const threadKey = scopedThreadKey(ref);
          const existing = state.byThreadKey[threadKey]?.surfaces.find(
            (surface) => surface.id === surfaceId,
          );
          if (existing?.kind !== "pull-request" || existing.revealUrl !== revealUrl) return state;
          return automaticUpdate(state, threadKey, (current) => ({
            ...current,
            surfaces: current.surfaces.map((surface) =>
              surface.id === surfaceId ? withoutReveal(surface) : surface,
            ),
          }));
        }),
      openFile: (ref, requestedPath, line) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) => {
            if (requestedPath === ".") {
              return upsertSurface(current, filesSurface(current));
            }
            // Workspace entry paths use '/', including on Windows.
            const relativePath = /^[A-Za-z]:\/+$/.test(requestedPath)
              ? requestedPath
              : requestedPath.replace(/\/+$/, "") || requestedPath;
            const remainingSurfaces = current.surfaces.filter(
              (surface) => surface.kind !== "files" || explorerInAnotherPane(current),
            );
            const surfaceId = `file:${relativePath}` as const;
            const existing = remainingSurfaces.find(
              (surface): surface is Extract<RightPanelSurface, { kind: "file" }> =>
                surface.id === surfaceId && surface.kind === "file",
            );
            const surface = fileSurface(
              relativePath,
              normalizeRevealLine(line),
              (existing?.revealRequestId ?? 0) + 1,
            );
            return {
              ...current,
              isOpen: true,
              activeSurfaceId: surface.id,
              surfaces: existing
                ? remainingSurfaces.map((entry) => (entry.id === surface.id ? surface : entry))
                : [...remainingSurfaces, surface],
            };
          }),
        ),
      navigateFolder: (ref, surfaceId, relativePath, folderTrail, keepSource = false) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) => {
            const index = current.surfaces.findIndex((surface) => surface.id === surfaceId);
            if (index < 0) return current;
            const trail = folderTrail === relativePath ? {} : { folderTrail };
            const target: RightPanelSurface =
              relativePath === ""
                ? { ...filesSurface(current), ...trail }
                : { ...fileSurface(relativePath, null, 1), ...trail };
            const source = current.surfaces[index]!;
            const existing = current.surfaces.some(
              (surface, i) => i !== index && surface.id === target.id,
            );
            const surfaces = current.surfaces.flatMap((surface, i) => {
              if (i === index) {
                const kept = keepSource ? [source] : [];
                return existing ? kept : [...kept, target];
              }
              return !existing &&
                target.kind === "file" &&
                surface.kind === "files" &&
                !explorerInAnotherPane(current)
                ? []
                : [surface];
            });
            return { ...current, isOpen: true, activeSurfaceId: target.id, surfaces };
          }),
        ),
      openAttachment: (ref, attachment) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) => {
            const remainingSurfaces = current.surfaces.filter(
              (surface) => surface.kind !== "files" || explorerInAnotherPane(current),
            );
            return upsertSurface(
              { ...current, surfaces: remainingSurfaces },
              attachmentSurface(attachment),
            );
          }),
        ),
      openTerminal: (ref, terminalId) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) =>
            upsertSurface(current, terminalSurface(terminalId)),
          ),
        ),
      splitTerminal: (ref, surfaceId, terminalId, direction = "horizontal") =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => ({
            ...current,
            isOpen: true,
            activeSurfaceId: surfaceId,
            surfaces: current.surfaces.map((surface) => {
              if (surface.id !== surfaceId || surface.kind !== "terminal") return surface;
              const { splitDirection: _splitDirection, ...baseSurface } = surface;
              return {
                ...baseSurface,
                terminalIds: surface.terminalIds.includes(terminalId)
                  ? surface.terminalIds
                  : [...surface.terminalIds, terminalId],
                activeTerminalId: terminalId,
                ...(direction === "vertical" ? { splitDirection: "vertical" as const } : {}),
              };
            }),
          })),
        ),
      activateTerminal: (ref, surfaceId, terminalId) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => ({
            ...current,
            activeSurfaceId: surfaceId,
            surfaces: current.surfaces.map((surface) =>
              surface.id === surfaceId &&
              surface.kind === "terminal" &&
              surface.terminalIds.includes(terminalId)
                ? { ...surface, activeTerminalId: terminalId }
                : surface,
            ),
          })),
        ),
      closeTerminal: (ref, surfaceId, terminalId) =>
        set((state) =>
          closeAction(state, scopedThreadKey(ref), (current) => {
            const surface = current.surfaces.find(
              (entry) => entry.id === surfaceId && entry.kind === "terminal",
            );
            if (!surface || surface.kind !== "terminal") return current;
            const terminalIds = surface.terminalIds.filter((id) => id !== terminalId);
            if (terminalIds.length === 0) {
              const index = current.surfaces.findIndex((entry) => entry.id === surfaceId);
              const surfaces = current.surfaces.filter((entry) => entry.id !== surfaceId);
              const fallback = surfaces[Math.min(index, surfaces.length - 1)] ?? null;
              return {
                ...current,
                isOpen: surfaces.length > 0 && current.isOpen,
                surfaces,
                activeSurfaceId:
                  current.activeSurfaceId === surfaceId
                    ? (fallback?.id ?? null)
                    : current.activeSurfaceId,
              };
            }
            return {
              ...current,
              surfaces: current.surfaces.map((entry) =>
                entry.id === surfaceId && entry.kind === "terminal"
                  ? {
                      ...entry,
                      terminalIds,
                      activeTerminalId:
                        entry.activeTerminalId === terminalId
                          ? (terminalIds.at(-1) ?? terminalIds[0]!)
                          : entry.activeTerminalId,
                    }
                  : entry,
              ),
            };
          }),
        ),
      activateSurface: (ref, surfaceId) =>
        set((state) =>
          selectTool(state, scopedThreadKey(ref), (current) => {
            const next = activated(current, surfaceId);
            if (
              surfaceId === DEFAULT_PROJECT_SURFACE_ID &&
              current.activeSurfaceId === surfaceId &&
              current.isOpen &&
              current.taskActivity != null
            ) {
              return { ...next, taskActivity: null };
            }
            return next;
          }),
        ),
      revealSurface: (ref, surfaceId) =>
        set((state) =>
          automaticUpdate(state, scopedThreadKey(ref), (current) => activated(current, surfaceId)),
        ),
      closeSurface: (ref, surfaceId) =>
        set((state) => {
          const threadKey = scopedThreadKey(ref);
          const previousId = state.previousActiveSurfaceIdByThreadKey[threadKey];
          return closeAction(state, threadKey, (current) => {
            const index = current.surfaces.findIndex((surface) => surface.id === surfaceId);
            if (index < 0 || isPinnedProjectTab(current.surfaces[index]!)) return current;
            const surfaces = current.surfaces.filter((surface) => surface.id !== surfaceId);
            const next = {
              ...current,
              isOpen: surfaces.length > 0 && current.isOpen,
              surfaces,
            };
            if (current.activeSurfaceId !== surfaceId) {
              return next;
            }
            const previous =
              previousId &&
              previousId !== surfaceId &&
              surfaces.some((surface) => surface.id === previousId)
                ? previousId
                : null;
            const neighbor = surfaces[Math.min(index, surfaces.length - 1)] ?? null;
            const paired =
              isWorkspaceDocument(current.surfaces[index]) &&
              surfaces.some((tab) => tab.id === current.pairedDiscussionId)
                ? current.pairedDiscussionId
                : undefined;
            const fallbackId =
              (isWorkspaceDocument(surfaces.find((tab) => tab.id === previous))
                ? previous
                : paired) ??
              previous ??
              (current.projectTabsInitialized &&
              neighbor &&
              isPinnedProjectTab(neighbor) &&
              surfaces.some((surface) => surface.id === DEFAULT_PROJECT_SURFACE_ID)
                ? DEFAULT_PROJECT_SURFACE_ID
                : (neighbor?.id ?? null));
            next.activeSurfaceId = fallbackId;
            if (
              isWorkspaceDocument(current.surfaces[index]) &&
              surfaces.some((tab) => tab.id === fallbackId && tab.kind === "side-chat")
            ) {
              // Returning to a discussion must not reopen a different document retained by the child.
              delete next.pairedDiscussionId;
              next.pairedDiscussionReveal = (current.pairedDiscussionReveal ?? 0) + 1;
            }
            return next;
          });
        }),
      closeOtherSurfaces: (ref, surfaceId) =>
        set((state) =>
          closeAction(state, scopedThreadKey(ref), (current) => {
            const surface = current.surfaces.find((entry) => entry.id === surfaceId);
            if (!surface || current.surfaces.length === 1) return current;
            return {
              ...current,
              isOpen: true,
              surfaces: current.surfaces.filter(
                (tab) => tab === surface || isPinnedProjectTab(tab),
              ),
              activeSurfaceId: surface.id,
            };
          }),
        ),
      closeSurfacesToRight: (ref, surfaceId) =>
        set((state) =>
          closeAction(state, scopedThreadKey(ref), (current) => {
            const index = current.surfaces.findIndex((surface) => surface.id === surfaceId);
            if (index < 0 || index === current.surfaces.length - 1) return current;
            const surfaces = current.surfaces.filter(
              (tab, i) => i <= index || isPinnedProjectTab(tab),
            );
            const activeStillExists = surfaces.some(
              (surface) => surface.id === current.activeSurfaceId,
            );
            return {
              ...current,
              surfaces,
              activeSurfaceId: activeStillExists ? current.activeSurfaceId : surfaceId,
            };
          }),
        ),
      closeAllSurfaces: (ref) =>
        set((state) =>
          closeAction(state, scopedThreadKey(ref), (current) =>
            current.surfaces.length === 0
              ? current
              : current.projectTabsInitialized
                ? (() => {
                    const surfaces = current.surfaces.filter(isPinnedProjectTab);
                    const activePinned = surfaces.some(
                      (surface) => surface.id === current.activeSurfaceId,
                    );
                    return {
                      ...current,
                      surfaces,
                      activeSurfaceId: activePinned
                        ? current.activeSurfaceId
                        : DEFAULT_PROJECT_SURFACE_ID,
                    };
                  })()
                : { ...current, isOpen: false, surfaces: [], activeSurfaceId: null },
          ),
        ),
      moveSurface: (ref, surfaceId, toIndex) =>
        set((state) =>
          updateThread(state, scopedThreadKey(ref), (current) => {
            const fromIndex = current.surfaces.findIndex((surface) => surface.id === surfaceId);
            const target = current.projectTabsInitialized
              ? Math.max(PINNED_PROJECT_VIEWS.length, toIndex)
              : toIndex;
            if (
              fromIndex < 0 ||
              fromIndex === target ||
              isPinnedProjectTab(current.surfaces[fromIndex]!)
            )
              return current;
            const surfaces = [...current.surfaces];
            surfaces.splice(target, 0, ...surfaces.splice(fromIndex, 1));
            return { ...current, surfaces };
          }),
        ),
      reconcileBrowserSurfaces: (ref, tabIds, hiddenTabIds) =>
        set((state) =>
          automaticUpdate(state, scopedThreadKey(ref), (current) => {
            const validIds = new Set(tabIds.map((tabId) => `browser:${tabId}`));
            const kept = current.surfaces.filter(
              (surface) =>
                surface.kind !== "preview" ||
                (surface.id !== "browser:new" && validIds.has(surface.id)),
            );
            const knownIds = new Set(kept.map((surface) => surface.id));
            const added = tabIds
              .filter((tabId) => !knownIds.has(`browser:${tabId}`) && !hiddenTabIds?.has(tabId))
              .map((tabId) => browserSurface(tabId));
            const surfaces = [...kept, ...added];
            const activeStillExists = surfaces.some(
              (surface) => surface.id === current.activeSurfaceId,
            );
            const fallbackBrowser = surfaces.find((surface) => surface.kind === "preview");
            // A closed session tab was the last surface: hide the panel rather than leave it on
            // the empty picker, as a user close would. A dropped `browser:new` placeholder does not count.
            const closedLastSessionTab =
              surfaces.length === 0 &&
              current.surfaces.some((surface) => surface.kind === "preview" && surface.resourceId);
            return {
              ...current,
              isOpen: closedLastSessionTab ? false : current.isOpen,
              surfaces,
              activeSurfaceId: activeStillExists
                ? current.activeSurfaceId
                : (fallbackBrowser?.id ?? surfaces[0]?.id ?? null),
            };
          }),
        ),
      reconcileFileSurfaces: (ref, workspaceAvailable) =>
        set((state) =>
          automaticUpdate(state, scopedThreadKey(ref), (current) => {
            if (workspaceAvailable) return current;
            const surfaces = current.surfaces.filter(
              (surface) =>
                surface.kind !== "files" &&
                (surface.kind !== "file" || surface.attachment !== undefined),
            );
            if (surfaces.length === current.surfaces.length) return current;
            const activeStillExists = surfaces.some(
              (surface) => surface.id === current.activeSurfaceId,
            );
            return {
              ...current,
              isOpen: surfaces.length > 0 ? current.isOpen : false,
              surfaces,
              activeSurfaceId: activeStillExists
                ? current.activeSurfaceId
                : (surfaces.at(-1)?.id ?? null),
            };
          }),
        ),
      show: (ref) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) =>
            current.isOpen ? current : { ...current, isOpen: true },
          ),
        ),
      close: (ref) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) =>
            current.isOpen ? { ...current, isOpen: false } : current,
          ),
        ),
      setMaximized: (ref, maximized) =>
        set((state) =>
          automaticUpdate(state, scopedThreadKey(ref), (current) => {
            if ((current.maximized ?? false) === maximized) return current;
            const { maximized: _maximized, ...rest } = current;
            return maximized ? { ...rest, maximized: true } : rest;
          }),
        ),
      toggleVisibility: (ref) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => ({
            ...current,
            isOpen: !current.isOpen,
          })),
        ),
      toggle: (ref, kind) =>
        set((state) =>
          userAction(state, scopedThreadKey(ref), (current) => {
            const active = current.surfaces.find(
              (surface) => surface.id === current.activeSurfaceId,
            );
            if (current.isOpen && active?.kind === kind) {
              return { ...current, isOpen: false };
            }
            if (kind === "preview") {
              const existing = current.surfaces.find((surface) => surface.kind === "preview");
              return upsertSurface(current, existing ?? browserSurface(null));
            }
            return upsertSurface(current, singletonSurface(kind));
          }),
        ),
      setThreadPanelOpen: (ref, presentation, open) =>
        set((state) => ({
          threadPanelVisibilityByThreadKey: updateThreadPanelVisibilityMap(
            state.threadPanelVisibilityByThreadKey,
            scopedThreadKey(ref),
            (visibility) => {
              const key = presentation === "inline" ? "inlineOpen" : "popoverOpen";
              return visibility[key] === open ? visibility : { ...visibility, [key]: open };
            },
          ),
        })),
      toggleThreadPanel: (ref, presentation) =>
        set((state) => ({
          threadPanelVisibilityByThreadKey: updateThreadPanelVisibilityMap(
            state.threadPanelVisibilityByThreadKey,
            scopedThreadKey(ref),
            (visibility) =>
              presentation === "inline"
                ? { ...visibility, inlineOpen: !visibility.inlineOpen }
                : { ...visibility, popoverOpen: !visibility.popoverOpen },
          ),
        })),
      removeThread: (ref) =>
        set((state) => {
          const threadKey = scopedThreadKey(ref);
          if (
            !(threadKey in state.byThreadKey) &&
            !(threadKey in state.threadPanelVisibilityByThreadKey) &&
            !(threadKey in state.userActionRevisionByThreadKey) &&
            !(threadKey in state.closeRevisionByThreadKey)
          ) {
            return state;
          }
          const { [threadKey]: _removed, ...byThreadKey } = state.byThreadKey;
          const { [threadKey]: _visibility, ...threadPanelVisibilityByThreadKey } =
            state.threadPanelVisibilityByThreadKey;
          const { [threadKey]: _revision, ...userActionRevisionByThreadKey } =
            state.userActionRevisionByThreadKey;
          const { [threadKey]: _closeRevision, ...closeRevisionByThreadKey } =
            state.closeRevisionByThreadKey;
          return {
            byThreadKey,
            threadPanelVisibilityByThreadKey,
            userActionRevisionByThreadKey,
            closeRevisionByThreadKey,
          };
        }),
    }),
    {
      name: RIGHT_PANEL_STORAGE_KEY,
      version: RIGHT_PANEL_STORAGE_VERSION,
      storage: persistedPanels,
      partialize: (state) => ({
        byThreadKey: Object.fromEntries(
          Object.entries(state.byThreadKey).flatMap(([threadKey, threadState]) =>
            isPullRequestsPanelKey(threadKey) ? [] : [[threadKey, persistedThread(threadState)]],
          ),
        ),
        threadPanelVisibilityByThreadKey: Object.fromEntries(
          Object.entries(state.threadPanelVisibilityByThreadKey).flatMap(
            ([threadKey, visibility]) => (visibility.inlineOpen ? [] : [[threadKey, hiddenInline]]),
          ),
        ),
      }),
      migrate: migratePersistedRightPanelState,
      merge: (persisted, current) =>
        persisted ? { ...current, ...migratePersistedRightPanelState(persisted) } : current,
    },
  ),
);

useRightPanelStore.subscribe((next, previous) => {
  if (next.closeRevisionByThreadKey === previous.closeRevisionByThreadKey) return;
  for (const [threadKey, revision] of Object.entries(next.closeRevisionByThreadKey)) {
    if (revision === previous.closeRevisionByThreadKey[threadKey]) continue;
    const threadRef = parseScopedThreadKey(threadKey);
    if (!threadRef) continue;
    const before = previous.byThreadKey[threadKey] ?? EMPTY_THREAD_STATE;
    const after = next.byThreadKey[threadKey] ?? EMPTY_THREAD_STATE;
    const removed = before.surfaces.filter(
      (surface) => !after.surfaces.some((entry) => entry.id === surface.id),
    );
    const closedInOrder = [
      ...removed.filter((surface) => surface.id !== before.activeSurfaceId),
      ...removed.filter((surface) => surface.id === before.activeSurfaceId),
    ];
    for (const surface of closedInOrder.map(withoutReveal)) {
      if (
        surface.kind === "terminal" ||
        (surface.kind === "preview" && surface.resourceId !== null)
      )
        continue;
      useClosedViewStore.getState().remember({ kind: "panel-tab", threadRef, surface });
    }
  }
});

export function selectThreadRightPanelState(
  byThreadKey: Record<string, ThreadRightPanelState>,
  ref: ScopedThreadRef | null | undefined,
): ThreadRightPanelState {
  if (!ref) return EMPTY_THREAD_STATE;
  return byThreadKey[scopedThreadKey(ref)] ?? EMPTY_THREAD_STATE;
}

export function selectThreadPanelVisibility(
  byThreadKey: Record<string, ThreadPanelVisibility>,
  ref: ScopedThreadRef | null | undefined,
): ThreadPanelVisibility {
  if (!ref) return DEFAULT_THREAD_PANEL_VISIBILITY;
  return byThreadKey[scopedThreadKey(ref)] ?? DEFAULT_THREAD_PANEL_VISIBILITY;
}

export function selectThreadPanelOpen(
  byThreadKey: Record<string, ThreadPanelVisibility>,
  ref: ScopedThreadRef | null | undefined,
  presentation: ThreadPanelPresentation,
): boolean {
  const visibility = selectThreadPanelVisibility(byThreadKey, ref);
  return presentation === "inline" ? visibility.inlineOpen : visibility.popoverOpen;
}

export function selectActiveRightPanel(
  byThreadKey: Record<string, ThreadRightPanelState>,
  ref: ScopedThreadRef | null | undefined,
): RightPanelKind | null {
  return selectActiveRightPanelSurface(byThreadKey, ref)?.kind ?? null;
}

export function getActiveRightPanelSurface(state: ThreadRightPanelState): RightPanelSurface | null {
  if (!state.isOpen) return null;
  return state.surfaces.find((surface) => surface.id === state.activeSurfaceId) ?? null;
}

export function selectActiveRightPanelSurface(
  byThreadKey: Record<string, ThreadRightPanelState>,
  ref: ScopedThreadRef | null | undefined,
): RightPanelSurface | null {
  return getActiveRightPanelSurface(selectThreadRightPanelState(byThreadKey, ref));
}

export function selectSelectedRightPanelSurface(
  byThreadKey: Record<string, ThreadRightPanelState>,
  ref: ScopedThreadRef | null | undefined,
): RightPanelSurface | null {
  const state = selectThreadRightPanelState(byThreadKey, ref);
  return state.surfaces.find((surface) => surface.id === state.activeSurfaceId) ?? null;
}
