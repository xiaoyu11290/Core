import { ProjectChildrenPanel } from "../sidebar/ProjectCoordinator";
import { ProjectWorkspaceFiles } from "../files/ProjectWorkspaceFiles";
import { projectWorkspaceSurface, type ProjectWorkspaceView } from "../../rightPanelProjectView";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";

import type {
  EditorId,
  EnvironmentId,
  PreviewAnnotationPayload,
  ProjectId,
  ResolvedKeybindingsConfig,
  ResponseContextRecord,
  ScopedThreadRef,
  ThreadId,
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { fileBasename, isHostPath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Activity, lazy, Suspense, useState } from "react";
import SideChatPane from "./SideChatPane";
import { RightWorkspace, type useDockableChildTool } from "./RightWorkspace";
import type { RightWorkspaceSplit, WorkspaceLeaf } from "~/rightWorkspace";
import { DiscussionFilePane } from "./DiscussionFilePane";
import type { ComposerImageAttachment, DraftId } from "../../composerDraftStore";
import type { ShortcutMatchContext } from "../../keybindings";
import { type RightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import {
  PersistentThreadTerminalPanel,
  type PersistentThreadTerminalPanelProps,
} from "../PersistentThreadTerminals";
import { pullRequestPanelContext } from "../pullRequest/pullRequestDetail.logic";
import { PullRequestDetailPanel } from "../pullRequest/PullRequestDetailPanel";
import { PullRequestDetailGhost } from "../pullRequest/PullRequestGhosts";
import { PullRequestsUnavailableState } from "../pullRequest/PullRequestsUnavailableState";
import { ThreadPullRequestsPanel } from "../pullRequest/ThreadPullRequestsPanel";

const PreviewPanel = lazy(() =>
  import("../preview/PreviewPanel").then((module) => ({ default: module.PreviewPanel })),
);
const DiffPanel = lazy(() => import("../DiffPanel"));
const DevicePanel = lazy(() =>
  import("../device/DevicePanel").then((module) => ({ default: module.DevicePanel })),
);
const FilePreviewPanel = lazy(() => import("../files/FilePreviewPanel"));
type RightPanelTerminalProps = Omit<
  PersistentThreadTerminalPanelProps,
  "visible" | "threadRef" | "surface"
>;

interface RightPanelPullRequestProps {
  readonly capabilityKnown: boolean;
  readonly supported: boolean;
  readonly projectId: ProjectId | null;
  readonly pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly linkedPullRequest: ThreadLinkedPullRequest | null;
  readonly branchPullRequest: ThreadLinkedPullRequest | null | undefined;
  readonly onBack: (() => void) | undefined;
}

interface RightPanelFileProps {
  readonly projectId?: ProjectId | undefined;
  readonly projectName: string | null;
  readonly workspaceRoot: string | undefined;
  readonly projectRoot: string | undefined;
  readonly additionalFolders: ReadonlyArray<string> | undefined;
  readonly availableEditors: ReadonlyArray<EditorId>;
  readonly pendingSurfaceIds: ReadonlySet<string>;
  readonly onOpenFile: (relativePath: string) => void;
  readonly onPendingChange: (relativePath: string, pending: boolean) => void;
}

interface RightPanelSurfaceContentProps {
  readonly workspace?:
    | {
        tabs: readonly RightPanelSurface[];
        split: RightWorkspaceSplit | undefined;
        single: WorkspaceLeaf;
        dock: ReturnType<typeof useDockableChildTool>;
        titleOf: (surface: RightPanelSurface) => string;
      }
    | undefined;
  readonly companion?:
    | {
        discussion: Extract<RightPanelSurface, { kind: "side-chat" }>;
        panes: { discussion: boolean; file: boolean };
      }
    | undefined;
  readonly surface: RightPanelSurface | null;
  readonly activeSurfaceId: string | null;
  readonly threadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly visible: boolean;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly configuredPreviewUrls: ReadonlyArray<string>;
  readonly workspaceMutationId: string | null;
  readonly getShortcutContext: () => ShortcutMatchContext;
  readonly onSendAnnotation: (
    annotation: PreviewAnnotationPayload,
    image: ComposerImageAttachment | null,
  ) => void;
  readonly onCloseSurface: (surface: RightPanelSurface) => void;
  readonly terminal: RightPanelTerminalProps;
  readonly pullRequest: RightPanelPullRequestProps;
  readonly files: RightPanelFileProps;
  readonly projectWorkspace: {
    readonly rootId: ThreadId;
    readonly onOpenBrowser: (() => void) | undefined;
    readonly onManageFolders: (() => void) | undefined;
    readonly onDraftTask?: ((prompt: string) => void) | undefined;
    readonly onReplyToTask?: ((record: ResponseContextRecord) => boolean) | undefined;
  } | null;
}

const ProjectTaskBoard = lazy(() => import("../sidebar/ProjectTaskBoard"));

export function RightPanelSurfaceContent(props: RightPanelSurfaceContentProps) {
  const { workspace, ...body } = props;
  if (!workspace) return <WorkspacePaneBody {...body} />;
  return (
    <RightWorkspace
      host={props.threadRef}
      active={props.surface}
      {...workspace}
      render={(surface, visible, focused) => (
        <WorkspacePaneBody
          {...body}
          surface={surface}
          companion={workspace.split ? undefined : props.companion}
          activeSurfaceId={focused ? body.activeSurfaceId : null}
          visible={body.visible && visible}
        />
      )}
    />
  );
}

function WorkspacePaneBody(props: RightPanelSurfaceContentProps) {
  const surface =
    props.surface?.kind === "files" && props.projectWorkspace
      ? projectWorkspaceSurface("context")
      : props.surface;
  const pinned = surface?.kind === "project" && surface.view !== "views" ? surface.view : null;
  const [visited, setVisited] = useState<ReadonlyArray<Exclude<ProjectWorkspaceView, "views">>>([]);
  if (pinned && !visited.includes(pinned)) setVisited([...visited, pinned]);

  const discussion = surface?.kind === "side-chat" ? surface : props.companion?.discussion;
  const discussionVisible = props.companion?.panes.discussion ?? true;
  return (
    <>
      {visited.map((view) => (
        <Activity key={view} mode={pinned === view && props.visible ? "visible" : "hidden"}>
          <div data-project-panel={view} className="flex min-h-0 flex-1 flex-col">
            <ProjectPanel {...props} view={view} visible={props.visible && pinned === view} />
          </div>
        </Activity>
      ))}
      {surface?.kind === "project" && surface.view === "views" && (
        <ProjectPanel {...props} view="views" />
      )}
      {discussion ? (
        <div className="flex min-h-0 min-w-0 flex-1" data-workspace-discussion-group>
          <div
            className={discussionVisible ? "min-h-0 min-w-0 flex-1" : "hidden"}
            hidden={!discussionVisible}
            inert={!discussionVisible}
          >
            <ToolPanel {...props} surface={discussion} />
          </div>
          {props.companion &&
            surface &&
            (surface.kind === "file" || surface.kind === "preview") && (
              <DiscussionFilePane
                visible={props.companion.panes.file}
                split={discussionVisible && props.companion.panes.file}
                container={null}
                storageKey={`t3code:discussion-file-width:${scopedThreadKey(props.threadRef)}`}
              >
                <ToolPanel
                  {...props}
                  surface={surface}
                  visible={props.visible && props.companion.panes.file}
                />
              </DiscussionFilePane>
            )}
        </div>
      ) : surface && surface.kind !== "project" ? (
        <ToolPanel {...props} surface={surface} />
      ) : null}
    </>
  );
}

function ProjectPanel(props: RightPanelSurfaceContentProps & { view: ProjectWorkspaceView }) {
  const { locale } = useI18n();
  const { projectWorkspace, files, threadRef } = props;
  if (!projectWorkspace || !files.projectId) {
    return (
      <p className="m-auto p-4 text-sm text-muted-foreground">
        {translateWebSource(locale, "Project workspace unavailable")}
      </p>
    );
  }
  if (props.view === "tasks") {
    return (
      <Suspense fallback={null}>
        <ProjectTaskBoard
          active={props.visible && props.activeSurfaceId === "project:tasks"}
          key={projectWorkspace.rootId}
          root={scopeThreadRef(props.environmentId, projectWorkspace.rootId)}
          host={threadRef}
          projectId={files.projectId}
          onReply={projectWorkspace.onReplyToTask}
          onDraft={projectWorkspace.onDraftTask}
        />
      </Suspense>
    );
  }
  if (props.view === "threads") {
    return (
      <ProjectChildrenPanel
        project={{ environmentId: props.environmentId, id: files.projectId }}
        rootId={projectWorkspace.rootId}
        centralThreadId={threadRef.threadId}
      />
    );
  }
  if (!files.workspaceRoot) return null;
  return (
    <ProjectWorkspaceFiles
      view={props.view}
      threadRef={threadRef}
      projectId={files.projectId}
      projectName={files.projectName ?? ""}
      workspaceRoot={files.workspaceRoot}
      projectRoot={files.projectRoot}
      visible={props.visible}
      workspaceMutationId={props.workspaceMutationId}
      additionalFolders={[
        ...(files.projectRoot && files.projectRoot !== files.workspaceRoot
          ? [files.projectRoot]
          : []),
        ...(files.additionalFolders ?? []),
      ]}
      onOpenFile={files.onOpenFile}
      onOpenBrowser={projectWorkspace.onOpenBrowser}
      onManageFolders={projectWorkspace.onManageFolders}
    />
  );
}

function ToolPanel(
  props: RightPanelSurfaceContentProps & {
    surface: Exclude<RightPanelSurface, { kind: "project" }>;
  },
) {
  const { locale } = useI18n();
  const { threadRef, visible, surface } = props;
  switch (surface.kind) {
    case "preview":
      return (
        <Suspense fallback={null}>
          <PreviewPanel
            mode="embedded"
            threadRef={threadRef}
            tabId={surface.resourceId}
            configuredUrls={props.configuredPreviewUrls}
            visible={visible}
            onSendAnnotation={props.onSendAnnotation}
          />
        </Suspense>
      );
    case "terminal":
      return (
        <PersistentThreadTerminalPanel
          {...props.terminal}
          visible={visible}
          threadRef={threadRef}
          surface={surface}
        />
      );
    case "diff":
      return (
        <Suspense fallback={null}>
          <DiffPanel
            key={scopedThreadKey(threadRef)}
            mode="embedded"
            threadRef={threadRef}
            composerDraftTarget={props.composerDraftTarget}
            workspaceMutationId={props.workspaceMutationId}
            visible={visible}
          />
        </Suspense>
      );
    case "pull-request": {
      const pullRequest = props.pullRequest;
      if (!pullRequest.capabilityKnown) return <PullRequestDetailGhost />;
      if (!pullRequest.supported) {
        return (
          <PullRequestsUnavailableState
            title={translateWebSource(locale, "Pull requests unavailable")}
            error={translateWebSource(
              locale,
              "Update this environment's Core server to browse pull requests.",
            )}
          />
        );
      }
      return (
        <PullRequestDetailPanel
          getShortcutContext={props.getShortcutContext}
          shortcutsEnabled={visible && props.activeSurfaceId === surface.id}
          key={`${scopedThreadKey(threadRef)}:${surface.id}`}
          environmentId={props.environmentId}
          onSelectPullRequest={(reference) => {
            useRightPanelStore.getState().openPullRequest(threadRef, {
              projectId: reference.projectId,
              repository: reference.repository,
              number: reference.number,
              ...(reference.host ? { host: reference.host } : {}),
            });
          }}
          threadRef={threadRef}
          reference={{
            projectId: surface.projectId as ProjectId,
            ...(surface.host ? { host: surface.host } : {}),
            repository: surface.repository,
            number: surface.number,
          }}
          initialTab={surface.detailTab ?? "summary"}
          revealUrl={surface.revealUrl}
          onRevealSettled={(revealUrl) => {
            useRightPanelStore.getState().settlePullRequestReveal(threadRef, surface.id, revealUrl);
          }}
          onTabChange={(tab) => {
            useRightPanelStore.getState().setPullRequestDetailTab(threadRef, surface.id, tab);
          }}
          context={pullRequestPanelContext(
            {
              projectId: pullRequest.projectId,
              pullRequests: pullRequest.pullRequests,
              linkedPullRequest: pullRequest.linkedPullRequest,
              branchPullRequest: pullRequest.branchPullRequest,
            },
            surface,
          )}
          composerDraftTarget={props.composerDraftTarget}
          onBack={pullRequest.onBack}
        />
      );
    }
    case "pull-requests":
      return <ThreadPullRequestsPanel threadRef={threadRef} />;
    case "side-chat":
      if (!surface.environmentId && surface.threadId === threadRef.threadId) return null;
      // Not lazy: revealing a suspended tiptap editor tears down its view and crashes the composer.
      return (
        <SideChatPane
          key={surface.id}
          parentRef={threadRef}
          environmentId={surface.environmentId ?? threadRef.environmentId}
          threadId={surface.threadId}
          projectDiscussion={surface.projectRootId !== undefined}
          task={surface.task}
        />
      );
    case "device":
      return (
        <Suspense fallback={null}>
          <DevicePanel
            mode="embedded"
            threadRef={threadRef}
            key={surface.id}
            surface={surface}
            visible={visible}
            onDismissSetup={() => {
              props.onCloseSurface(surface);
              useRightPanelStore.getState().show(threadRef);
            }}
          />
        </Suspense>
      );
    case "files":
    case "file": {
      const files = props.files;
      const attachment = surface.kind === "file" ? surface.attachment : undefined;
      if (!attachment && (files.projectName === null || !files.workspaceRoot)) return null;
      const paths =
        !attachment && files.workspaceRoot && files.additionalFolders?.length
          ? [
              ...new Set([
                files.workspaceRoot,
                files.projectRoot ?? files.workspaceRoot,
                ...files.additionalFolders,
              ]),
            ]
          : [];
      const activePath =
        surface.kind === "file" && isHostPath(surface.relativePath)
          ? paths
              .filter((root) => workspaceRelativeFilePath(surface.relativePath, root) !== null)
              .reduce<string | undefined>(
                (longest, root) => (!longest || root.length > longest.length ? root : longest),
                undefined,
              )
          : files.workspaceRoot;
      return (
        <Suspense fallback={null}>
          {paths.length > 1 && (
            <div className="shrink-0 border-b border-border/65 px-2 py-1.5">
              <Select
                value={activePath ?? null}
                onValueChange={(path) => {
                  if (path) files.onOpenFile(path === files.workspaceRoot ? "." : path);
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={translateWebSource(locale, "Source folders")}
                  className="w-full"
                >
                  <SelectValue>
                    {activePath
                      ? fileBasename(activePath)
                      : translateWebSource(locale, "Source folders")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {paths.map((path) => (
                    <SelectItem key={path} value={path} title={path}>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{fileBasename(path)}</span>
                        <span className="truncate text-xs text-muted-foreground">{path}</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          )}
          <FilePreviewPanel
            key={`${props.environmentId}:${
              attachment ? `attachment:${attachment.id}` : files.workspaceRoot
            }`}
            environmentId={props.environmentId}
            cwd={files.workspaceRoot ?? ""}
            projectName={files.projectName ?? ""}
            projectId={files.projectId}
            threadRef={threadRef}
            composerDraftTarget={props.composerDraftTarget}
            keybindings={props.keybindings}
            availableEditors={files.availableEditors}
            openInShortcutEnabled={visible}
            relativePath={surface.kind === "file" ? surface.relativePath : null}
            {...(attachment ? { attachment } : {})}
            revealLine={surface.kind === "file" ? (surface.revealLine ?? null) : null}
            revealRequestId={surface.kind === "file" ? surface.revealRequestId : 0}
            onOpenFile={files.onOpenFile}
            onNavigateFolder={(relativePath, folderTrail, keepSource) =>
              useRightPanelStore
                .getState()
                .navigateFolder(threadRef, surface.id, relativePath, folderTrail, keepSource)
            }
            folderTrail={surface.folderTrail}
            onPendingChange={files.onPendingChange}
            selectedFilePending={surface.kind === "file" && files.pendingSurfaceIds.has(surface.id)}
            workspaceMutationId={props.workspaceMutationId}
          />
        </Suspense>
      );
    }
  }
}
