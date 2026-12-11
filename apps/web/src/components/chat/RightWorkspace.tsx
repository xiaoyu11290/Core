import { useResizeDrag } from "~/hooks/useResizeDrag";
import { Columns2, Rows2, PanelsTopLeft, ChevronDown, X } from "lucide-react";
import {
  createContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useI18n } from "~/i18n/WebI18nContext";
import { observeResize } from "~/lib/observeResize";
import {
  getActiveRightPanelSurface,
  isWorkspaceDocument,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { oppositeLeaf, type RightWorkspaceSplit, type WorkspaceLeaf } from "~/rightWorkspace";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useSideChatThreadShell } from "./useSideChatThreadShell";

// A child renderer still owns its composer and document callbacks; only its containing pane changes.
export const ExplicitWorkspaceLeaf = createContext<{
  host: ScopedThreadRef;
  pane: WorkspaceLeaf;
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
  const candidate =
    split && (!split.first || !split.second) ? (split.first ? "first" : "second") : null;
  const surface = candidate && split ? tabs.find((t) => t.id === split[candidate]) : undefined;
  const child =
    surface?.kind === "side-chat" && host
      ? scopeThreadRef(surface.environmentId ?? host.environmentId, surface.threadId)
      : null;
  const key = child ? scopedThreadKey(child) : null;
  const childState = useRightPanelStore((s) => (key ? s.byThreadKey[key] : undefined));
  const document = childState?.isOpen ? getActiveRightPanelSurface(childState) : null;
  return candidate &&
    surface?.kind === "side-chat" &&
    child &&
    document &&
    isWorkspaceDocument(document)
    ? {
        source: surface,
        owner: child,
        sourcePane: candidate,
        toolPane: oppositeLeaf(candidate),
        surface: document,
      }
    : null;
}

export function RightWorkspaceSplitControl({
  threadRef,
  split,
  onOpenDiscussionAsMain,
}: {
  threadRef: ScopedThreadRef;
  split: RightWorkspaceSplit | undefined;
  onOpenDiscussionAsMain?: (() => void) | undefined;
}) {
  const zh = useI18n().locale === "zh-CN";
  const label = zh ? "拆分工作区" : "Split workspace";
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
        <MenuItem
          onClick={() => useRightPanelStore.getState().splitWorkspace(threadRef, "columns")}
        >
          <Columns2 />
          {zh ? "左右拆分" : "Split side by side"}
        </MenuItem>
        <MenuItem onClick={() => useRightPanelStore.getState().splitWorkspace(threadRef, "rows")}>
          <Rows2 />
          {zh ? "上下拆分" : "Split top and bottom"}
        </MenuItem>
        {onOpenDiscussionAsMain && (
          <MenuItem onClick={onOpenDiscussionAsMain}>
            {zh ? "在主区域打开子对话" : "Open discussion as main"}
          </MenuItem>
        )}
        {split && (
          <MenuItem
            onClick={() =>
              useRightPanelStore
                .getState()
                .closeWorkspacePane(threadRef, oppositeLeaf(split.focused))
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
  const [ratio, setRatio] = useState(50);
  const axis = split?.axis;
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe the panel and viewport dimensions while the split is visible.
  useLayoutEffect(() => {
    if (!axis || !frame.current) return;
    const el = frame.current;
    const update = () =>
      setCompact(
        window.innerWidth < 640 ||
          (axis === "columns" ? el.clientWidth < 400 : el.clientHeight < 310),
      );
    update();
    const unobserve = observeResize(el, update);
    window.addEventListener("resize", update);
    return () => {
      unobserve();
      window.removeEventListener("resize", update);
    };
  }, [axis]);
  const select = (pane: WorkspaceLeaf) => {
    if (split?.focused !== pane) useRightPanelStore.getState().focusWorkspacePane(host, pane);
  };
  const leaves: WorkspaceLeaf[] = split ? ["first", "second"] : [props.single];
  const tab = (pane: WorkspaceLeaf) =>
    split ? (props.tabs.find((t) => t.id === split[pane]) ?? null) : props.active;
  const label = (pane: WorkspaceLeaf) =>
    zh
      ? pane === "first"
        ? "第一面板"
        : "第二面板"
      : pane === "first"
        ? "First pane"
        : "Second pane";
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
      data-right-workspace-compact={split ? compact : undefined}
      className={split ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" : "contents"}
    >
      {split && compact && (
        <div
          role="group"
          aria-label={zh ? "面板导航" : "Workspace panes"}
          className="flex shrink-0 gap-1 border-b border-border/60 px-1 py-0.5"
        >
          {leaves.map((pane) => (
            <Button
              key={pane}
              aria-pressed={pane === split.focused}
              size="xs"
              variant={pane === split.focused ? "secondary" : "ghost-muted"}
              onClick={() => select(pane)}
            >
              {label(pane)}
            </Button>
          ))}
        </div>
      )}
      <div
        className={split ? "grid min-h-0 min-w-0 flex-1 overflow-hidden" : "contents"}
        style={
          split && !compact
            ? ({
                [split.axis === "columns" ? "gridTemplateColumns" : "gridTemplateRows"]:
                  splitTracks(ratio),
              } as CSSProperties)
            : undefined
        }
      >
        {leaves.map((pane) => {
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
                    : "flex min-h-0 min-w-0 flex-col overflow-hidden"
              }
              style={
                split && !compact
                  ? split.axis === "columns"
                    ? { gridColumn: pane === "first" ? 1 : 3, gridRow: 1 }
                    : { gridRow: pane === "first" ? 1 : 3, gridColumn: 1 }
                  : undefined
              }
            >
              {split && (
                <div className="flex h-7 shrink-0 items-center justify-between gap-1 border-b border-border/55 px-1.5">
                  {picker(pane)}
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    title={zh ? "收起此面板（保留标签）" : "Close pane (keep tabs)"}
                    aria-label={(zh ? "收起" : "Close ") + label(pane)}
                    onClick={() => useRightPanelStore.getState().closeWorkspacePane(host, pane)}
                  >
                    <X aria-hidden />
                  </Button>
                </div>
              )}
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
                <ExplicitWorkspaceLeaf value={split ? { host, pane } : null}>
                  {dock?.toolPane === pane ? null : surface || !split ? (
                    props.render(surface, visible, !split || split.focused === pane)
                  ) : (
                    <div className="m-auto max-w-56 px-4 text-center text-sm text-muted-foreground">
                      {zh
                        ? "选择已打开的视图，或用工作区的 + 打开新内容。"
                        : "Choose an open view, or use + to open something here."}
                    </div>
                  )}
                </ExplicitWorkspaceLeaf>
              </DockedChildTool>
            </section>
          );
        })}
        {split && !compact && (
          <div
            role="separator"
            aria-label={zh ? "调整工作区分隔线" : "Resize workspace panes"}
            aria-orientation={split.axis === "columns" ? "vertical" : "horizontal"}
            aria-valuemin={22}
            aria-valuemax={78}
            aria-valuenow={Math.round(ratio)}
            tabIndex={0}
            className={
              "z-1 touch-none bg-border/50 hover:bg-ring/50 focus-visible:outline-2 focus-visible:outline-ring " +
              (split.axis === "columns" ? "cursor-col-resize" : "cursor-row-resize")
            }
            style={
              split.axis === "columns"
                ? { gridColumn: 2, gridRow: 1 }
                : { gridRow: 2, gridColumn: 1 }
            }
            onKeyDown={(e) => {
              const low = split.axis === "columns" ? "ArrowLeft" : "ArrowUp";
              const high = split.axis === "columns" ? "ArrowRight" : "ArrowDown";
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
        )}
      </div>
    </div>
  );
}
