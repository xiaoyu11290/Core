import type { CSSProperties, ReactNode } from "react";
import { usePreviewPanelInlineSize } from "~/hooks/usePreviewPanelInlineSize";
import { RESIZABLE_WIDTH_PROPERTY } from "~/hooks/useResizableWidth";
import { useI18n } from "~/i18n/WebI18nContext";
import { cn } from "~/lib/utils";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";

/** Keep tool contents alive while either the document or the discussion owns the stage. */
type DiscussionFilePaneProps = {
  visible: boolean;
  split: boolean;
  storageKey: string;
  container: HTMLElement | null;
  children: ReactNode;
};

export function FileWorkspacePanelHost(props: DiscussionFilePaneProps & { nested: boolean }) {
  if (props.nested) return <DiscussionFilePane {...props} />;
  return (
    <div
      hidden={!props.visible}
      inert={!props.visible}
      className={props.visible ? "contents" : "hidden"}
    >
      {props.children}
    </div>
  );
}

export function DiscussionFilePane(props: DiscussionFilePaneProps) {
  const { locale } = useI18n();
  const { width, minWidth, maxWidth, setWidth, handlers, observeRow } = usePreviewPanelInlineSize({
    widthStorageKey: props.storageKey,
    container: props.container,
    minWidth: 420,
    defaultWidth: 480,
  });
  const label = locale === "zh-CN" ? "调整文件面板宽度" : "Resize file panel";
  return (
    <div
      data-right-panel-surface-content
      inert={!props.visible}
      hidden={!props.visible}
      ref={(host) => (host && props.split ? observeRow(host) : undefined)}
      className={cn(
        "relative min-h-0 min-w-0 flex-col",
        props.visible ? "flex" : "hidden",
        props.split ? "shrink-0 border-l border-border" : "flex-1",
      )}
      style={
        props.split
          ? ({
              [RESIZABLE_WIDTH_PROPERTY]: `${width}px`,
              width: `var(${RESIZABLE_WIDTH_PROPERTY})`,
            } as CSSProperties)
          : undefined
      }
    >
      {props.split && (
        <RightPanelResizeHandle
          handlers={handlers}
          label={label}
          tabIndex={0}
          aria-valuenow={width}
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          onKeyDown={(event) => {
            const next =
              event.key === "ArrowLeft"
                ? width + 24
                : event.key === "ArrowRight"
                  ? width - 24
                  : event.key === "Home"
                    ? minWidth
                    : event.key === "End"
                      ? maxWidth
                      : null;
            if (next !== null) {
              event.preventDefault();
              setWidth(next);
            }
          }}
        />
      )}
      {props.children}
    </div>
  );
}
