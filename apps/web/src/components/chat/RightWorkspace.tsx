import { useShallow } from "zustand/react/shallow";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import {
  Columns2,
  Rows2,
  PanelsTopLeft,
  PanelsRightBottom,
  Grid2X2,
  ChevronDown,
  X,
  Check,
} from "lucide-react";
import { createContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useI18n } from "~/i18n/WebI18nContext";
import { observeResize } from "~/lib/observeResize";
import {
  selectActiveRightPanelSurface,
  isWorkspaceDocument,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { workspaceLeaves, type RightWorkspaceSplit, type WorkspaceLeaf } from "~/rightWorkspace";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useSideChatThreadShell } from "./useSideChatThreadShell";

// A child renderer still owns its composer and document callbacks; only its containing pane changes.
export const ExplicitWorkspaceLeaf = createContext<{
  host: ScopedThreadRef;
  pane: WorkspaceLeaf;
  backTarget: HTMLElement | null;
} | null>(null);
type Dock = {
  source: Extract<RightPanelSurface, { kind: "side-chat" }>;
  owner: ScopedThreadRef;
  sourcePane: WorkspaceLeaf;
  toolPane: WorkspaceLeaf;
  surface: RightPanelSurface;
};
export const DockedChildTool = createContext<{
  dock: Dock;
  target: HTMLElement;
  host: ScopedThreadRef;
  focused: WorkspaceLeaf;
} | null>(null);
export function useDockableChildTool(
  host: ScopedThreadRef | null,
  split: RightWorkspaceSplit | undefined,
  tabs: readonly RightPanelSurface[],
): Dock | null {
  const leaves = split ? workspaceLeaves(split) : [];
  const free = split && leaves.find((pane) => !split[pane]);
  const match = useRightPanelStore(
    useShallow((state) => {
      if (!host || !free || !split) return null;
      for (const sourcePane of leaves) {
        const source = tabs.find((tab) => tab.id === split[sourcePane]);
        if (source?.kind !== "side-chat") continue;
        const owner = scopeThreadRef(source.environmentId ?? host.environmentId, source.threadId);
        const surface = selectActiveRightPanelSurface(state.byThreadKey, owner);
        if (surface && isWorkspaceDocument(surface)) return { sourcePane, source, surface };
      }
      return null;
    }),
  );
  if (!match || !host || !free) return null;
  const { source } = match;
  return {
    ...match,
    toolPane: free,
    owner: scopeThreadRef(source.environmentId ?? host.environmentId, source.threadId),
  };
}

export function RightWorkspaceSplitControl({
  threadRef,
  split,
  maximized,
  onOpenDiscussionAsMain,
}: {
  threadRef: ScopedThreadRef;
  split: RightWorkspaceSplit | undefined;
  maximized: boolean;
  onOpenDiscussionAsMain?: (() => void) | undefined;
}) {
  const zh = useI18n().locale === "zh-CN";
  const label = zh ? "拆分工作区" : "Split workspace";
  const count = split ? workspaceLeaves(split).length : 1;
  const layouts = [
    [2, "columns", Columns2, "左右拆分", "Split side by side"],
    [2, "rows", Rows2, "上下拆分", "Split top and bottom"],
    [3, "columns", PanelsRightBottom, "三窗分屏", "Three panes"],
    [4, "columns", Grid2X2, "四宫格", "Four panes"],
  ] as const;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-sm"
            title={label}
            aria-label={label}
            className="shrink-0 [-webkit-app-region:no-drag]"
          />
        }
      >
        <PanelsTopLeft aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        {layouts.map(([size, axis, Icon, cn, en]) => (
          <MenuItem
            key={en}
            onClick={() =>
              useRightPanelStore.getState().splitWorkspace(threadRef, axis, size, maximized)
            }
          >
            <Icon />
            {zh ? cn : en}
            {size === count && (size > 2 || axis === split?.axis) && (
              <Check className="ml-auto" aria-hidden />
            )}
          </MenuItem>
        ))}
        {onOpenDiscussionAsMain && (
          <MenuItem onClick={onOpenDiscussionAsMain}>
            {zh ? "在主区域打开子对话" : "Open discussion as main"}
          </MenuItem>
        )}
        {split && (
          <MenuItem
            onClick={() =>
              useRightPanelStore.getState().closeWorkspacePane(threadRef, split.focused, true)
            }
          >
            {zh ? "只保留当前面板" : "Keep current pane"}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

function ViewName({
  tab,
  host,
  titleOf,
}: {
  tab: RightPanelSurface;
  host: ScopedThreadRef;
  titleOf: (tab: RightPanelSurface) => string;
}) {
  const shell = useSideChatThreadShell(
    tab.kind === "side-chat"
      ? scopeThreadRef(tab.environmentId ?? host.environmentId, tab.threadId)
      : null,
  );
  return <>{shell?.title || titleOf(tab)}</>;
}

const bounded = (val: number) => Math.min(78, Math.max(22, val));

const splitTracks = (ratio: number) => `minmax(0,${ratio}fr) 5px minmax(0,${100 - ratio}fr)`;

export function RightWorkspace(props: {
  host: ScopedThreadRef;
  tabs: readonly RightPanelSurface[];
  active: RightPanelSurface | null;
  split: RightWorkspaceSplit | undefined;
  single: WorkspaceLeaf;
  dock: Dock | null;
  titleOf: (tab: RightPanelSurface) => string;
  render: (surface: RightPanelSurface | null, visible: boolean, focused: boolean) => ReactNode;
}) {
  const { split, host, dock } = props;
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  const dockRequest = dock
    ? `${scopedThreadKey(dock.owner)}:${dock.surface.id}:${dock.surface.kind === "file" ? dock.surface.revealRequestId : ""}`
    : null;
  const lastDock = useRef(dockRequest);
  const previousSource = useRef<WorkspaceLeaf | null>(null);
  const sourcePane = dock?.sourcePane ?? null;
  const toolPane = dock?.toolPane;
  const focusedPaneEmpty = split !== undefined && !split[split.focused];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize host panel focus with the document opened or closed in the child workspace.
  useLayoutEffect(() => {
    if (dockRequest && lastDock.current !== dockRequest && toolPane)
      useRightPanelStore.getState().focusWorkspacePane(host, toolPane);
    if (!dockRequest && lastDock.current && focusedPaneEmpty && previousSource.current) {
      useRightPanelStore.getState().focusWorkspacePane(host, previousSource.current);
    }
    lastDock.current = dockRequest;
    previousSource.current = sourcePane;
  }, [dockRequest, host, toolPane, sourcePane, focusedPaneEmpty]);
  const zh = useI18n().locale === "zh-CN";
  const frame = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [columnRatio, setColumnRatio] = useState(50);
  const [rowRatio, setRowRatio] = useState(50);
  const axis = split?.axis;
  const leaves = split ? workspaceLeaves(split) : [props.single];
  const tiled = leaves.length > 2;
  const columns = tiled || axis === "columns";
  const rows = tiled || axis === "rows";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe the panel and viewport dimensions while the split is visible.
  useLayoutEffect(() => {
    if (!axis || !frame.current) return;
    const el = frame.current;
    const update = () =>
      setCompact(
        window.innerWidth < 640 ||
          (columns && el.clientWidth < (tiled ? 580 : 400)) ||
          (rows && el.clientHeight < (tiled ? 430 : 310)),
      );
    update();
    const unobserve = observeResize(el, update);
    window.addEventListener("resize", update);
    return () => {
      unobserve();
      window.removeEventListener("resize", update);
    };
  }, [axis, columns, rows, tiled]);
  const select = (pane: WorkspaceLeaf) => {
    if (split?.focused !== pane) useRightPanelStore.getState().focusWorkspacePane(host, pane);
  };
  const tab = (pane: WorkspaceLeaf) =>
    split ? (props.tabs.find((t) => t.id === split[pane]) ?? null) : props.active;
  const label = (pane: WorkspaceLeaf) => {
    const index = leaves.indexOf(pane);
    return zh
      ? "第" + "一二三四"[index] + "面板"
      : ["First", "Second", "Third", "Fourth"][index] + " pane";
  };
  const title = (pane: WorkspaceLeaf) => {
    const value = (dock?.toolPane === pane ? dock.surface : null) ?? tab(pane);
    return value ? (
      <ViewName tab={value} host={host} titleOf={props.titleOf} />
    ) : zh ? (
      "选择视图"
    ) : (
      "Choose a view"
    );
  };
  const picker = (pane: WorkspaceLeaf) => (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="ghost-muted"
            className="min-w-0 max-w-full"
            aria-label={(zh ? "切换" : "Switch view in ") + label(pane)}
          />
        }
      >
        <span className="truncate">{title(pane)}</span>
        <ChevronDown className="size-3 shrink-0" aria-hidden />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-72 max-w-80 overflow-auto">
        {props.tabs.map((view) => (
          <MenuItem
            key={view.id}
            onClick={() => useRightPanelStore.getState().placeWorkspaceSurface(host, pane, view.id)}
          >
            {split?.[pane] === view.id && <Check aria-hidden />}
            <ViewName tab={view} host={host} titleOf={props.titleOf} />
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
  return (
    <div
      ref={frame}
      data-right-workspace={split?.axis}
      data-pane-count={split ? leaves.length : undefined}
      data-right-workspace-compact={split ? compact : undefined}
      className={split ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" : "contents"}
    >
      {split && compact && (
        <div
          role="group"
          aria-label={zh ? "面板导航" : "Workspace panes"}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/60 px-1 py-0.5"
        >
          {leaves.map((pane) => (
            <Button
              key={pane}
              aria-label={label(pane)}
              aria-pressed={pane === split.focused}
              size="xs"
              variant={pane === split.focused ? "secondary" : "ghost-muted"}
              onClick={() => select(pane)}
            >
              <span className="max-w-28 truncate">{tab(pane) ? title(pane) : label(pane)}</span>
            </Button>
          ))}
        </div>
      )}
      <div
        className={split ? "grid min-h-0 min-w-0 flex-1 overflow-hidden" : "contents"}
        style={
          split && !compact
            ? {
                gridTemplateColumns: columns ? splitTracks(columnRatio) : "minmax(0,1fr)",
                gridTemplateRows: rows ? splitTracks(rowRatio) : "minmax(0,1fr)",
              }
            : undefined
        }
      >
        {leaves.map((pane, index) => {
          const surface = tab(pane);
          const visible = !split || !compact || split.focused === pane;
          return (
            <section
              key={pane}
              data-right-workspace-pane={split ? pane : undefined}
              data-focused={split ? split.focused === pane : undefined}
              hidden={!visible}
              inert={!visible}
              onFocusCapture={
                split
                  ? (e) => {
                      if (e.currentTarget.contains(e.target as Node)) select(pane);
                    }
                  : undefined
              }
              onPointerDownCapture={
                split
                  ? (e) => {
                      if (e.currentTarget.contains(e.target as Node)) select(pane);
                    }
                  : undefined
              }
              className={
                !split
                  ? "contents"
                  : !visible
                    ? "hidden"
                    : "group/workspace-pane flex min-h-0 min-w-0 flex-col overflow-hidden"
              }
              style={
                split && !compact
                  ? {
                      gridColumn:
                        columns && (index % 2 === 1 || (index === 2 && leaves.length === 3))
                          ? 3
                          : 1,
                      gridRow:
                        leaves.length === 3 && index === 0
                          ? "1/-1"
                          : rows && index >= (columns ? 2 : 1)
                            ? 3
                            : 1,
                    }
                  : undefined
              }
            >
              <PaneContent
                host={host}
                pane={pane}
                label={label(pane)}
                header={split && picker(pane)}
              >
                {dock?.toolPane === pane && (
                  <div
                    className="flex min-h-0 min-w-0 flex-1 flex-col"
                    ref={setPortal}
                    data-docked-discussion-view
                  />
                )}
                <DockedChildTool
                  value={
                    dock && portal
                      ? { dock, target: portal, host, focused: split?.focused ?? dock.sourcePane }
                      : null
                  }
                >
                  {dock?.toolPane === pane ? null : surface || !split ? (
                    props.render(surface, visible, !split || split.focused === pane)
                  ) : (
                    <div className="m-auto max-w-56 px-4 text-center text-sm text-muted-foreground">
                      {zh
                        ? "选择已打开的视图，或用工作区的 + 打开新内容。"
                        : "Choose an open view, or use + to open something here."}
                    </div>
                  )}
                </DockedChildTool>
              </PaneContent>
            </section>
          );
        })}
        {split && !compact && columns && (
          <WorkspaceDivider
            axis="columns"
            ratio={columnRatio}
            setRatio={setColumnRatio}
            label={
              tiled
                ? zh
                  ? "调整左右宽度"
                  : "Resize columns"
                : zh
                  ? "调整工作区分隔线"
                  : "Resize workspace panes"
            }
          />
        )}
        {split && !compact && rows && (
          <WorkspaceDivider
            axis="rows"
            three={leaves.length === 3}
            ratio={rowRatio}
            setRatio={setRowRatio}
            label={
              tiled
                ? zh
                  ? "调整上下高度"
                  : "Resize rows"
                : zh
                  ? "调整工作区分隔线"
                  : "Resize workspace panes"
            }
          />
        )}
      </div>
    </div>
  );
}

function WorkspaceDivider({
  axis,
  ratio,
  setRatio,
  label,
  three,
}: {
  axis: "columns" | "rows";
  label: string;
  ratio: number;
  setRatio: (next: number) => void;
  three?: boolean;
}) {
  const {
    ref: dividerRef,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
  } = useResizeDrag<HTMLDivElement>((event) => {
    const handle = event.currentTarget;
    const grid = handle.parentElement;
    if (!axis || !grid) return null;
    const vertical = axis === "columns";
    const span = vertical
      ? grid.clientWidth - handle.offsetWidth
      : grid.clientHeight - handle.offsetHeight;
    if (span <= 0) return null;
    const direction = vertical ? "x" : "y";
    const property = vertical ? "gridTemplateColumns" : "gridTemplateRows";
    const applyRatio = (value: number) => {
      grid.style[property] = splitTracks(value);
      handle.setAttribute("aria-valuenow", String(Math.round(value)));
    };
    const start = (ratio / 100) * span;
    return {
      width: start,
      axis: direction,
      edge: "right",
      bounds: { min: span * 0.22, max: span * 0.78 },
      resize(next) {
        applyRatio(bounded((next / span) * 100));
        return next;
      },
      finish(next, moved) {
        if (moved) setRatio(bounded((next / span) * 100));
        else applyRatio(ratio);
      },
      cleanup(committed) {
        if (!committed) applyRatio(ratio);
      },
    };
  });
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={axis === "columns" ? "vertical" : "horizontal"}
      aria-valuemin={22}
      aria-valuemax={78}
      aria-valuenow={Math.round(ratio)}
      tabIndex={0}
      className={
        "z-1 touch-none from-transparent via-border/80 to-transparent hover:bg-ring/40 focus-visible:outline-2 focus-visible:outline-ring " +
        (axis === "columns"
          ? "cursor-col-resize bg-linear-to-r"
          : "cursor-row-resize bg-linear-to-b")
      }
      style={
        axis === "columns"
          ? { gridColumn: 2, gridRow: "1/-1" }
          : { gridRow: 2, gridColumn: three ? "3" : "1/-1" }
      }
      onKeyDown={(e) => {
        const low = axis === "columns" ? "ArrowLeft" : "ArrowUp";
        const high = axis === "columns" ? "ArrowRight" : "ArrowDown";
        const next =
          e.key === low
            ? ratio - 5
            : e.key === high
              ? ratio + 5
              : e.key === "Home"
                ? 22
                : e.key === "End"
                  ? 78
                  : e.key === "Enter"
                    ? 50
                    : null;
        if (next !== null) {
          e.preventDefault();
          e.stopPropagation();
          setRatio(bounded(next));
        }
      }}
      ref={dividerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
    />
  );
}

function PaneContent({
  host,
  pane,
  label,
  header,
  children,
}: {
  host: ScopedThreadRef;
  pane: WorkspaceLeaf;
  label: string;
  header: ReactNode;
  children: ReactNode;
}) {
  const [backTarget, setBackTarget] = useState<HTMLDivElement | null>(null);
  const zh = useI18n().locale === "zh-CN";
  return (
    <>
      {header && (
        <div className="@container/pane flex h-8 [-webkit-app-region:no-drag] shrink-0 items-center gap-1 border-b border-border/60 bg-muted/15 px-1.5 transition-colors group-data-[focused=true]/workspace-pane:border-ring/60 group-data-[focused=true]/workspace-pane:bg-muted/40">
          <div className="contents" ref={setBackTarget} />
          <div className="min-w-0 flex-1">{header}</div>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            title={zh ? "收起此面板（保留标签）" : "Close pane (keep tabs)"}
            aria-label={(zh ? "收起" : "Close ") + label}
            onClick={() => useRightPanelStore.getState().closeWorkspacePane(host, pane)}
          >
            <X aria-hidden />
          </Button>
        </div>
      )}
      <ExplicitWorkspaceLeaf value={header ? { host, pane, backTarget } : null}>
        {children}
      </ExplicitWorkspaceLeaf>
    </>
  );
}
