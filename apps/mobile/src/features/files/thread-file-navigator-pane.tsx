import { localizeMobileString } from "../../i18n/mobileStrings";
import { localizedFilesystemReadAccess } from "./filePreviewDisplay";
import { environmentSession } from "../../state/session";
import type { EnvironmentId } from "@t3tools/contracts";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useState, type ReactNode } from "react";
import { SheetPane } from "../../components/ui/SheetPane";

import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FileTreeBrowser } from "./FileTreeBrowser";
import { useFileTreeEntries } from "./useFileTreeEntries";
import { preloadWorkspaceFileContents } from "./preload-workspace-file";

export type FilePaneSearch = { readonly workspaceKey: string; readonly query: string };
export function ThreadFileNavigatorPane(props: {
  readonly resumeSearch?: FilePaneSearch | null;
  readonly renderToolbar?: (input: {
    value: string;
    onChange: (value: string) => void;
    refresh: () => void;
  }) => ReactNode;
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly projectName: string;
  readonly selectedPath: string | null;
  readonly onSelectFile: (path: string, search: FilePaneSearch) => void;
}) {
  const workspaceKey = JSON.stringify([props.environmentId, props.cwd]);
  // The pane stays mounted across thread switches; a query only filters the workspace it was typed in.
  const [search, setSearch] = useState(props.resumeSearch ?? { workspaceKey, query: "" });
  const searchQuery = search.workspaceKey === workspaceKey ? search.query : "";
  const setSearchQuery = (query: string) => setSearch({ workspaceKey, query });
  const { themeAppearance: highlightTheme } = useAppearancePreferences();
  const fileAccessSession = useEnvironmentQuery(
    environmentSession.sessionStateAtom(props.environmentId),
  );
  const fileEnvironment = useEnvironmentPresentation(props.environmentId);
  const fileAccess = localizedFilesystemReadAccess({
    isCatalogReady: fileEnvironment.isReady,
    connection: fileEnvironment.presentation?.connection ?? null,
    session: fileAccessSession.data,
    sessionError: fileAccessSession.error,
  });
  const { canReadFiles } = fileAccess;
  const entriesQuery = useFileTreeEntries({
    environmentId: props.environmentId,
    cwd: canReadFiles ? props.cwd : null,
    searchQuery,
  });
  const handlePreviewFile = (relativePath: string) => {
    preloadWorkspaceFileContents({
      cwd: props.cwd,
      environmentId: props.environmentId,
      relativePath,
      theme: highlightTheme,
    });
  };
  const fileTree = (
    <FileTreeBrowser
      embedded={!!props.renderToolbar}
      key={workspaceKey}
      revealSelection={entriesQuery.revealSelection}
      expandedPaths={entriesQuery.expandedPaths}
      setExpandedPaths={entriesQuery.setExpandedPaths}
      entries={entriesQuery.entries}
      loadingDirectories={entriesQuery.loadingDirectories}
      onLoadDirectory={entriesQuery.loadDirectory}
      error={
        canReadFiles
          ? entriesQuery.error
          : fileAccess.isPending
            ? null
            : (fileAccess.error ?? localizeMobileString("This connection cannot read host files."))
      }
      isPending={fileAccess.isPending || entriesQuery.isPending}
      isRefreshing={entriesQuery.isRefreshing}
      searchQuery={searchQuery}
      searchResultPaths={entriesQuery.searchResultPaths}
      searchTruncated={entriesQuery.searchTruncated}
      selectedPath={props.selectedPath ?? entriesQuery.selectedPath}
      onPreviewFile={handlePreviewFile}
      onRefresh={entriesQuery.refresh}
      onSelectFile={(path) => {
        entriesQuery.selectPath(path);
        props.onSelectFile(path, { workspaceKey, query: searchQuery });
      }}
    />
  );

  if (props.renderToolbar)
    return (
      <>
        {props.renderToolbar({
          value: searchQuery,
          onChange: setSearchQuery,
          refresh: entriesQuery.refresh,
        })}
        {fileTree}
      </>
    );
  return (
    <SheetPane>
      <AppBar
        title="Files"
        subtitle={props.projectName}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          placeholder: "Search files",
        }}
        refresh={{ accessibilityLabel: "Refresh files", onPress: entriesQuery.refresh }}
      />
      <ScreenContent insetHorizontal>{fileTree}</ScreenContent>
    </SheetPane>
  );
}
