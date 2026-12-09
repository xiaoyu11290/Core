import type { CSSProperties, ReactNode } from "react";
import { usePreviewPanelInlineSize } from "~/hooks/usePreviewPanelInlineSize";
import { RESIZABLE_WIDTH_PROPERTY } from "~/hooks/useResizableWidth";
import { useI18n } from "~/i18n/WebI18nContext";
import { cn } from "~/lib/utils";
import { WorkspacePaneDivider } from "./WorkspacePaneEdges";

/** Keep tool contents alive while either the document or the discussion owns the stage. */
export function DiscussionFilePane(props: {
  visible: boolean;
  split: boolean;
  storageKey: string;
  container: HTMLElement | null;
  children: ReactNode;
}) {
  const { locale } = useI18n();
  const size = usePreviewPanelInlineSize({
    widthStorageKey: props.storageKey,
    container: props.container,
    minWidth: 420,
    defaultWidth: 480,
  });
  const { width, observeRow } = size;
  const label = locale === "zh-CN" ? "调整文件面板宽度" : "Resize file panel";
  return (
    <div
      data-right-panel-surface-content
      data-workspace-motion-pane="file"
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
        <WorkspacePaneDivider {...size} left="discussion" right="file" label={label} />
      )}
      {props.children}
    </div>
  );
}
