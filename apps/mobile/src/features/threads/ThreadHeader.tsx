import { corePhone } from "../core/corePhone";
import { useState } from "react";
import { Keyboard } from "react-native";
import { CoreThreadTools, type CorePanelProps } from "../core/CoreThreadTools";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";

export function ThreadHeader(props: {
  readonly corePanel?: CorePanelProps | undefined;
  readonly requestedTask?: { card: string; dismiss: () => void } | undefined;
  readonly title: string;
  readonly subtitle: string;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
}) {
  const [open, setOpen] = useState(false);
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane, startNewTask } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls);
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = props.hasThreadCwd
    ? [
        {
          accessibilityLabel: filesVisible ? "Close files" : "Open files",
          icon: "folder",
          selected: filesVisible,
          disabled: !props.gitControls.canOpenFiles,
          separateBackground: false,
          onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
        },
      ]
    : [];
  const menus = [gitMenu, terminalMenu].filter((menu): menu is AppBarMenu => menu !== null);

  return (
    <>
      <AppBar
        title={props.title}
        subtitle={props.subtitle}
        onBackToList={goBack}
        showListButton={corePhone}
        onCompose={props.draft ? undefined : startNewTask}
        backInSplitView={
          props.onReturnToThread
            ? {
                accessibilityLabel: "Return to chat",
                icon: "chevron.left",
                onPress: props.onReturnToThread,
              }
            : undefined
        }
        actions={
          props.corePanel
            ? [
                {
                  accessibilityLabel: "打开项目面板",
                  icon: "ellipsis",
                  onPress: () => {
                    Keyboard.dismiss();
                    setOpen(true);
                  },
                },
              ]
            : actions
        }
        menus={props.corePanel ? [] : menus}
        hideBottomBorder
      />
      {props.corePanel && (open || props.requestedTask) ? (
        <CoreThreadTools
          key={JSON.stringify([props.corePanel.thread.environmentId, props.corePanel.thread.id])}
          {...props.corePanel}
          menus={menus}
          initialCard={props.requestedTask?.card}
          dismiss={() => {
            setOpen(false);
            props.requestedTask?.dismiss();
          }}
        />
      ) : null}
    </>
  );
}
