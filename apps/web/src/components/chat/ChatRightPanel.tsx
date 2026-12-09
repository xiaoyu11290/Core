import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";

type ChatRightPanelProps = Omit<RightPanelTabsProps, "mode" | "widthOptions" | "maximized"> & {
  readonly groupMinWidth?: number | undefined;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
};

export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    sheet,
    groupMinWidth,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs,
    onCloseSheet,
    maximized,
    layoutControls,
    ...tabs
  } = props;
  if (!sheet) {
    return (
      <RightPanelTabs
        {...tabs}
        mode="inline"
        maximized={maximized}
        widthOptions={{
          container: workspaceLayoutElement,
          widthStorageKey,
          minWidth: groupMinWidth,
        }}
      />
    );
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={tabs.open === true}
      onClose={onCloseSheet}
    >
      <RightPanelTabs {...tabs} mode="sheet" layoutControls={layoutControls} />
    </RightPanelSheet>
  );
}
