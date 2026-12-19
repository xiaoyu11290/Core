import { useShallow } from "zustand/react/shallow";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import {
  Columns2,
  Columns3,
  Rows2,
  PanelsTopLeft,
  PanelsRightBottom,
  Grid2X2,
  ChevronDown,
  FileDiff,
  FileText,
  FolderOpen,
  Globe,
  MessagesSquare,
  Smartphone,
  TerminalSquare,
  X,
  Check,
} from "lucide-react";
import { createContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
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
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { projectWorkspaceTabs } from "../sidebar/projectWorkspaceTabs";
import "./rightWorkspace.css";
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
    [3, "three-columns", Columns3, "三列并排", "Three columns"],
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
            {size === count && axis === split?.axis && <Check className="ml-auto" aria-hidden />}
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

const viewIcons = {
  "side-chat": MessagesSquare,
  files: FolderOpen,
  file: FileText,
  terminal: TerminalSquare,
  preview: Globe,
  diff: FileDiff,
  device: Smartphone,
  "pull-request": PullRequestGlyph.pullRequest,
  "pull-requests": PullRequestGlyph.link,
};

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
  const Icon = tab.kind === "project" ? projectWorkspaceTabs[tab.view].Icon : viewIcons[tab.kind];
  const title = shell?.title || titleOf(tab);
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon aria-hidden className="size-3.5 shrink-0" data-pane-icon="" />
      <span data-pane-name="" className="truncate">
        {title}
      </span>
    </span>
  );
}

const equalColumns = [100 / 3, 200 / 3] as const;
const threeTracks = (first: number, second: number) =>
  [first, second - first, 100 - second].map((width) => `minmax(0,${width}fr)`).join(" 5px ");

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
  const paneLabelId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [columnRatio, setColumnRatio] = useState(50);
  const [rowRatio, setRowRatio] = useState(50);
  const axis = split?.axis;
  const leaves = split ? workspaceLeaves(split) : [props.single];
  const [divisions, setDivisions] = useState<readonly [number, number]>(equalColumns);
  const threeColumns = axis === "three-columns" && leaves.length === 3;
  const tiled = leaves.length > 2 && !threeColumns;
  const columns = tiled || threeColumns || axis === "columns";
  const rows = tiled || axis === "rows";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe the panel and viewport dimensions while the split is visible.
  useLayoutEffect(() => {
    if (!axis || !frame.current) return;
    const el = frame.current;
    const update = () =>
      setCompact(
        window.innerWidth < 640 ||
          (columns && el.clientWidth < (threeColumns ? 600 : tiled ? 580 : 400)) ||
          (rows && el.clientHeight < (tiled ? 430 : 310)),
      );
    update();
    const unobserve = observeResize(el, update);
    window.addEventListener("resize", update);
    return () => {
      unobserve();
      window.removeEventListener("resize", update);
    };
  }, [axis, columns, rows, tiled, threeColumns]);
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
  const displayedTab = (pane: WorkspaceLeaf) =>
    dock?.toolPane === pane ? dock.surface : tab(pane);
  const title = (pane: WorkspaceLeaf) => {
    const value = displayedTab(pane);
    return value ? (
      <ViewName tab={value} host={host} titleOf={props.titleOf} />
    ) : zh ? (
      "选择视图"
    ) : (
      "Choose a view"
    );
  };
  const picker = (pane: WorkspaceLeaf) =>
    displayedTab(pane) ? (
      <span className="flex h-7 min-w-0 items-center px-1.5 text-xs font-medium text-muted-foreground">
        {title(pane)}
      </span>
    ) : (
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
          {title(pane)}
          <ChevronDown className="size-3 shrink-0" aria-hidden />
        </MenuTrigger>
        <MenuPopup align="start" className="max-h-72 max-w-80 overflow-auto">
          {props.tabs.map((view) => (
            <MenuItem
              key={view.id}
              onClick={() =>
                useRightPanelStore.getState().placeWorkspaceSurface(host, pane, view.id)
              }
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
          data-pane-heading=""
          className="flex h-10 shrink-0 items-center gap-1 border-b border-border/70 bg-muted/20 px-2 [-webkit-app-region:no-drag]"
        >
          <div
            role="group"
            aria-label={zh ? "面板导航" : "Workspace panes"}
            data-pane-navigation=""
            className="isolate grid shrink-0 rounded-lg bg-foreground/5 p-0.5"
            style={{ gridTemplateColumns: `repeat(${leaves.length}, minmax(0, 2.375rem))` }}
          >
            <span
              aria-hidden
              data-pane-selection=""
              className="pointer-events-none col-start-1 row-start-1 rounded-md border border-border/60 bg-background shadow-xs"
              style={{ translate: `${leaves.indexOf(split.focused) * 100}% 0` }}
            />
            {leaves.map((pane, index) => (
              <button
                type="button"
                key={pane}
                aria-label={label(pane)}
                aria-describedby={paneLabelId + pane}
                aria-pressed={pane === split.focused}
                className="relative row-start-1 flex h-7 min-w-0 gap-1 items-center justify-center rounded-md px-1.5 text-xs font-medium tabular-nums text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-foreground"
                style={{ gridColumnStart: index + 1 }}
                onClick={() => select(pane)}
              >
                <span aria-hidden>{index + 1}</span>
                <span id={paneLabelId + pane} className="min-w-0 has-[.sr-only]:absolute">
                  {displayedTab(pane) ? (
                    title(pane)
                  ) : (
                    <span className="sr-only">{zh ? "空面板" : "Empty pane"}</span>
                  )}
                </span>
              </button>
            ))}
          </div>
          <div className="flex min-w-0 flex-1">
            {displayedTab(split.focused) ? title(split.focused) : picker(split.focused)}
          </div>
          <ClosePane host={host} pane={split.focused} label={label(split.focused)} />
        </div>
      )}
      <div
        className={split ? "grid min-h-0 min-w-0 flex-1 overflow-hidden" : "contents"}
        style={
          split && !compact
            ? {
                gridTemplateColumns: threeColumns
                  ? threeTracks(...divisions)
                  : columns
                    ? splitTracks(columnRatio)
                    : "minmax(0,1fr)",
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
                      gridColumn: threeColumns
                        ? index * 2 + 1
                        : columns && (index % 2 === 1 || (index === 2 && leaves.length === 3))
                          ? 3
                          : 1,
                      gridRow:
                        !threeColumns && leaves.length === 3 && index === 0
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
                compact={compact}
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
        {split &&
          !compact &&
          threeColumns &&
          ([0, 1] as const).map((i) => (
            <WorkspaceDivider
              key={i}
              axis="columns"
              label={
                i === 0
                  ? zh
                    ? "调整左列宽度"
                    : "Resize left column"
                  : zh
                    ? "调整右列宽度"
                    : "Resize right column"
              }
              ratio={divisions[i]}
              min={i === 0 ? 18 : divisions[0] + 18}
              max={i === 0 ? divisions[1] - 18 : 82}
              column={i === 0 ? 2 : 4}
              tracks={(value) =>
                i === 0 ? threeTracks(value, divisions[1]) : threeTracks(divisions[0], value)
              }
              setRatio={(value) =>
                setDivisions(i === 0 ? [value, divisions[1]] : [divisions[0], value])
              }
              reset={() => setDivisions(equalColumns)}
            />
          ))}
        {split && !compact && columns && !threeColumns && (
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
  min = 22,
  max = 78,
  column,
  tracks = splitTracks,
  reset,
}: {
  axis: "columns" | "rows";
  label: string;
  ratio: number;
  setRatio: (next: number) => void;
  three?: boolean;
  min?: number;
  max?: number;
  column?: 2 | 4;
  tracks?: (ratio: number) => string;
  reset?: () => void;
}) {
  const resetRatio = reset ?? (() => setRatio(50));
  const bounded = (value: number) => Math.min(max, Math.max(min, value));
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
      ? grid.clientWidth - handle.offsetWidth * (column ? 2 : 1)
      : grid.clientHeight - handle.offsetHeight;
    if (span <= 0) return null;
    const direction = vertical ? "x" : "y";
    const property = vertical ? "gridTemplateColumns" : "gridTemplateRows";
    const applyRatio = (value: number) => {
      grid.style[property] = tracks(value);
      const percent = String(Math.round(value));
      handle.setAttribute("aria-valuenow", percent);
      handle.setAttribute("aria-valuetext", percent + "%");
    };
    const start = (ratio / 100) * span;
    return {
      width: start,
      axis: direction,
      edge: "right",
      bounds: { min: (span * min) / 100, max: (span * max) / 100 },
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
  const resetHint =
    useI18n().locale === "zh-CN"
      ? "双击或按回车均分面板"
      : "Double-click or press Enter to split evenly";
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={axis === "columns" ? "vertical" : "horizontal"}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(ratio)}
      aria-valuetext={Math.round(ratio) + "%"}
      aria-description={resetHint}
      onDoubleClick={resetRatio}
      tabIndex={0}
      data-workspace-divider={axis}
      className={
        "relative z-1 touch-none focus-visible:outline-2 focus-visible:outline-ring " +
        (axis === "columns" ? "cursor-col-resize" : "cursor-row-resize")
      }
      style={
        axis === "columns"
          ? { gridColumn: column ?? 2, gridRow: "1/-1" }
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
                ? min
                : e.key === "End"
                  ? max
                  : e.key === "Enter"
                    ? 50
                    : null;
        if (next !== null) {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Enter") resetRatio();
          else setRatio(bounded(next));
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
  compact,
  header,
  children,
}: {
  host: ScopedThreadRef;
  pane: WorkspaceLeaf;
  label: string;
  compact: boolean;
  header: ReactNode;
  children: ReactNode;
}) {
  const [backTarget, setBackTarget] = useState<HTMLDivElement | null>(null);
  return (
    <>
      {header &&
        (compact ? (
          <div
            ref={setBackTarget}
            data-pane-return=""
            className="@container/pane flex shrink-0 items-center px-2 py-1 empty:hidden"
          />
        ) : (
          <div
            data-pane-heading=""
            className="@container/pane relative flex h-9 [-webkit-app-region:no-drag] shrink-0 items-center gap-1 border-b border-border/70 bg-muted/20 px-2 group-data-[focused=true]/workspace-pane:bg-muted/50"
          >
            <div className="contents" ref={setBackTarget} />
            <div data-pane-title="" className="relative flex min-w-0 flex-1 items-center">
              {header}
            </div>
            <ClosePane host={host} pane={pane} label={label} />
          </div>
        ))}
      <ExplicitWorkspaceLeaf value={header ? { host, pane, backTarget } : null}>
        {children}
      </ExplicitWorkspaceLeaf>
    </>
  );
}

function ClosePane({
  host,
  pane,
  label,
}: {
  host: ScopedThreadRef;
  pane: WorkspaceLeaf;
  label: string;
}) {
  const zh = useI18n().locale === "zh-CN";
  return (
    <Button
      variant="ghost-muted"
      size="icon-xs"
      title={zh ? "收起此面板（保留标签）" : "Close pane (keep tabs)"}
      aria-label={(zh ? "收起" : "Close ") + label}
      onClick={() => useRightPanelStore.getState().closeWorkspacePane(host, pane)}
    >
      <X aria-hidden />
    </Button>
  );
}
