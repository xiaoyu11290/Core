import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { use } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import { cn } from "~/lib/utils";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";
import type { ResizableWidthHandlers } from "~/hooks/useResizableWidth";
import { FileWorkspaceContext, type WorkspacePane } from "./fileWorkspaceLayout";

function label(pane: WorkspacePane, zh: boolean, preview: boolean) {
  return pane === "main"
    ? zh
      ? "主对话"
      : "main chat"
    : pane === "discussion"
      ? zh
        ? "子对话"
        : "side chat"
      : preview
        ? zh
          ? "预览"
          : "preview"
        : zh
          ? "文件"
          : "file";
}

// Keep the draggable hit target a direct child of its sized panel (useResizableWidth's contract).
export function WorkspacePaneDivider(props: {
  left: WorkspacePane;
  right: WorkspacePane;
  label: string;
  width: number;
  minWidth: number;
  maxWidth: number;
  setWidth: (width: number) => void;
  handlers: ResizableWidthHandlers;
}) {
  const layout = use(FileWorkspaceContext);
  const zh = useI18n().locale === "zh-CN";
  return (
    <>
      <RightPanelResizeHandle
        handlers={props.handlers}
        className="peer/seam w-2 -translate-x-1/2 focus-visible:outline-2 focus-visible:outline-primary/60"
        label={props.label}
        tabIndex={0}
        aria-valuenow={props.width}
        aria-valuemin={props.minWidth}
        aria-valuemax={props.maxWidth}
        onKeyDown={(event) => {
          const next =
            event.key === "ArrowLeft"
              ? props.width + 24
              : event.key === "ArrowRight"
                ? props.width - 24
                : event.key === "Home"
                  ? props.minWidth
                  : event.key === "End"
                    ? props.maxWidth
                    : null;
          if (next === null) return;
          event.preventDefault();
          event.stopPropagation();
          props.setWidth(next);
        }}
      />
      {layout && (
        <div
          data-workspace-divider-actions={props.left + "-" + props.right}
          className="pointer-events-none absolute left-1 top-1/2 z-40 flex -translate-y-1/2 items-center overflow-hidden rounded-r-md border border-border bg-background opacity-0 shadow-sm peer-hover/seam:pointer-events-auto peer-hover/seam:opacity-100 peer-focus-visible/seam:pointer-events-auto peer-focus-visible/seam:opacity-100 hover:pointer-events-auto hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 any-pointer-coarse:pointer-events-auto any-pointer-coarse:opacity-100"
        >
          {([props.left, props.right] as const).map((pane, index) => {
            const title = (zh ? "收起" : "Collapse ") + label(pane, zh, layout.preview);
            const Icon = index === 0 ? ChevronLeftIcon : ChevronRightIcon;
            return (
              <button
                type="button"
                key={pane}
                aria-label={title}
                className="flex size-6 items-center justify-center text-muted-foreground hover:bg-accent focus-visible:bg-accent focus-visible:text-foreground"
                onClick={(event) => {
                  layout.collapsePane(pane);
                  if (event.detail === 0)
                    requestAnimationFrame(() =>
                      layout.container
                        ?.querySelector<HTMLButtonElement>(
                          `[data-restore-workspace-pane="${pane}"]`,
                        )
                        ?.focus({ preventScroll: true }),
                    );
                }}
              >
                <Icon aria-hidden className="size-3.5" />
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Only an open but currently hidden pane gets an edge tab. No global layout mode chooser. */
export function WorkspacePaneEdges() {
  const layout = use(FileWorkspaceContext);
  const zh = useI18n().locale === "zh-CN";
  if (!layout) return null;
  return (
    <>
      {(["left", "right"] as const).map((edge) => {
        const panes: WorkspacePane[] =
          edge === "right" ? ["file"] : ["main", ...(layout.child ? ["discussion" as const] : [])];
        const hidden = panes.filter((p) => !layout.panes[p]);
        if (!hidden.length) return null;
        return (
          <div
            key={edge}
            data-workspace-folded-edge={edge}
            className={cn(
              "pointer-events-none absolute top-1/2 z-40 flex -translate-y-1/2 flex-col gap-2",
              edge === "left" ? "left-0" : "right-0",
            )}
          >
            {hidden.map((pane) => {
              const name = label(pane, zh, layout.preview);
              const title = (zh ? "展开" : "Show ") + name;
              const Icon = edge === "left" ? ChevronRightIcon : ChevronLeftIcon;
              return (
                <button
                  key={pane}
                  type="button"
                  data-restore-workspace-pane={pane}
                  aria-label={title}
                  className={cn(
                    "pointer-events-auto flex items-center gap-1 border border-border bg-background/95 px-0.5 py-2 text-3xs text-muted-foreground shadow-sm hover:bg-accent hover:text-foreground focus-visible:bg-accent [writing-mode:vertical-rl]",
                    edge === "left" ? "rounded-r-md border-l-0" : "rounded-l-md border-r-0",
                  )}
                  onClick={(event) => {
                    layout.restorePane(pane);
                    if (event.detail !== 0) return;
                    requestAnimationFrame(() => {
                      const region = Array.from(
                        layout.container?.querySelectorAll<HTMLElement>(
                          `[data-workspace-motion-pane="${pane}"]`,
                        ) ?? [],
                      ).find(
                        (element) =>
                          !element.closest("[inert], [hidden]") &&
                          element.getBoundingClientRect().width > 1,
                      );
                      if (!region) return;
                      const focusable =
                        pane === "file"
                          ? region.querySelector<HTMLElement>(
                              "button:not([disabled]), [tabindex='0']",
                            )
                          : region.querySelector<HTMLElement>(
                              '[data-workspace-area="composer"] [contenteditable="true"]',
                            );
                      if (focusable && !focusable.closest("[inert], [hidden]"))
                        focusable.focus({ preventScroll: true });
                      else {
                        region.tabIndex = -1;
                        region.focus({ preventScroll: true });
                      }
                    });
                  }}
                >
                  <Icon aria-hidden className="size-3" />
                  {name}
                </button>
              );
            })}
          </div>
        );
      })}
    </>
  );
}
