import { ArrowLeftIcon } from "lucide-react";
import { use } from "react";
import { useI18n } from "~/i18n/WebI18nContext";
import type { ResizableWidthHandlers } from "~/hooks/useResizableWidth";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";
import { Button } from "../ui/button";
import { FileWorkspaceContext } from "./fileWorkspaceLayout";

// Keep the draggable hit target a direct child of its sized panel (useResizableWidth's contract).
export function WorkspacePaneDivider(props: {
  label: string;
  width: number;
  minWidth: number;
  maxWidth: number;
  setWidth: (width: number) => void;
  handlers: ResizableWidthHandlers;
}) {
  return (
    <RightPanelResizeHandle
      handlers={props.handlers}
      className="w-2 -translate-x-1/2 focus-visible:outline-2 focus-visible:outline-primary/60"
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
  );
}

export function WorkspaceDocumentBack() {
  const layout = use(FileWorkspaceContext);
  const zh = useI18n().locale === "zh-CN";
  if (!layout?.panes.file) return null;
  const label =
    layout.owner === "main"
      ? zh
        ? "返回主对话"
        : "Back to main chat"
      : zh
        ? "返回子对话"
        : "Back to discussion";
  return (
    <Button
      size="icon-sm"
      variant="ghost-muted"
      className="shrink-0 [-webkit-app-region:no-drag]"
      title={label}
      aria-label={label}
      onClick={layout.backToChat}
    >
      <ArrowLeftIcon aria-hidden />
    </Button>
  );
}
