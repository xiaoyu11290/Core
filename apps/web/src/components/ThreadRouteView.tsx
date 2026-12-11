import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { visibilityParentKey } from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  isProjectWorker,
  isProjectTaskBranch,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { useCoreProject } from "../hooks/useCoreProject";
import { useEnvironmentScope } from "../state/session";
import * as Option from "effect/Option";
import { Navigate, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useSurfaceArrival } from "../panelAnimations";
import { useRightPanelStore } from "../rightPanelStore";
import { environmentServerConfigsAtom } from "../state/server";
import ChatView from "./ChatView";
import { BackgroundThreadContext } from "./chat/backgroundThread";
import { SidebarInset } from "./ui/sidebar";
import { useComposerDraftStore } from "../composerDraftStore";
import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import {
  useEnvironmentThreadRefs,
  useAnyEnvironmentHiding,
  useQuietThreadShell,
  useProjects,
} from "../state/entities";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells, threadFamilies, useEnvironmentThread } from "../state/threads";
import {
  buildThreadRouteParams,
  isThreadRouteSnapshotAuthoritative,
  isThreadRoutePathname,
  resolveThreadRouteRenderState,
  type ThreadRouteTarget,
} from "../threadRoutes";

/**
 * Keeps the family of an open thread the shell leaves out (an older settled thread) in the shell
 * rows until the route leaves it, so every reader of its shell row finds it.
 */
function useOpenThreadFamily(threadRef: ScopedThreadRef | null, missing: boolean) {
  const key = threadRef === null ? null : scopedThreadKey(threadRef);
  // Sticks to the route thread, so the row the family brings in does not release it.
  const [mountedKey, setMountedKey] = useState<string | null>(null);
  const nextKey = missing || mountedKey === key ? key : null;
  if (nextKey !== mountedKey) setMountedKey(nextKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the open thread's family in the thread family registry until the route leaves it
  useEffect(() => {
    const ref = mountedKey === null ? null : parseScopedThreadKey(mountedKey);
    if (ref === null) return;
    return threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId);
  }, [mountedKey]);
}

/**
 * Unkeyed so navigating between server threads reuses one ChatView. Rendered by the `_chat`
 * layout, since an element only survives a route swap when the same parent renders it. Draft
 * promotion runs in the draft store; this only follows the redirect it leaves behind.
 * `background` keeps the thread mounted, inert and in place under Usage.
 */
export function ThreadRouteView({
  target,
  background = false,
}: {
  target: ThreadRouteTarget;
  background?: boolean;
}) {
  const navigate = useNavigate();
  const draftId = target.kind === "draft" ? target.draftId : null;
  const draftSession = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const draftRedirect = useComposerDraftStore((store) =>
    draftId === null ? null : store.getPromotedDraftRedirect(draftId),
  );
  const serverThreadRef = target.kind === "server" ? target.threadRef : null;
  const serverThreadShell = useQuietThreadShell(serverThreadRef);
  const shellStatus = useEnvironmentShellStatus(serverThreadRef?.environmentId ?? null);
  const environmentThreadRefs = useEnvironmentThreadRefs(serverThreadRef?.environmentId ?? null);
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(shellStatus);
  const draftThread = useComposerDraftStore((store) =>
    serverThreadRef ? store.getDraftThreadByRef(serverThreadRef) : null,
  );
  // Reached from the sidebar before finalize, the thread still has its draft.
  const serverThreadDraftId = useComposerDraftStore((store) =>
    serverThreadRef ? store.getDraftIdByRef(serverThreadRef) : null,
  );
  // The ChatView that carried a draft keeps its key through the redirect to its thread, and only
  // until the route leaves that thread, so later visits reuse the shared unkeyed ChatView.
  const [handoffKey, setHandoffKey] = useState<{ threadKey: string; key: string } | null>(null);
  const nextHandoffKey =
    draftId !== null && draftSession === null && draftRedirect
      ? handoffKey?.key === draftId
        ? handoffKey
        : { threadKey: scopedThreadKey(draftRedirect), key: draftId }
      : serverThreadRef && handoffKey?.threadKey === scopedThreadKey(serverThreadRef)
        ? handoffKey
        : serverThreadRef && serverThreadDraftId
          ? { threadKey: scopedThreadKey(serverThreadRef), key: serverThreadDraftId }
          : null;
  if (nextHandoffKey !== handoffKey) {
    setHandoffKey(nextHandoffKey);
  }
  const environmentHasDraftThreads = useComposerDraftStore((store) =>
    serverThreadRef ? store.hasDraftThreadsInEnvironment(serverThreadRef.environmentId) : false,
  );
  // Until the shell lists the thread, its own load (HTTP, then the socket)
  // decides whether it exists. Read only then: once listed, ChatView keeps
  // this stream open and its updates need not re-render the route.
  const unlistedThreadRef =
    target.kind === "server" && serverThreadShell === null && draftThread === null
      ? target.threadRef
      : null;
  const unlistedThreadDetail = useEnvironmentThread(
    unlistedThreadRef?.environmentId ?? null,
    unlistedThreadRef?.threadId ?? null,
  );
  useOpenThreadFamily(serverThreadRef, bootstrapComplete && unlistedThreadRef !== null);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const unlistedThread = Option.getOrNull(Option.map(unlistedThreadDetail.data, (p) => p.thread));
  const unlistedParentKey =
    unlistedThreadRef === null || unlistedThread === null
      ? null
      : visibilityParentKey(unlistedThreadRef.environmentId, unlistedThread);
  const unlistedParentShell = useQuietThreadShell(
    unlistedParentKey === null ? null : parseThreadKey(unlistedParentKey),
  );
  const routeShell = serverThreadShell ?? unlistedThread;
  const servers = useAtomValue(environmentServerConfigsAtom);
  const coordinator =
    serverThreadRef && routeShell
      ? servers.get(serverThreadRef.environmentId)?.settings.projectCoordinators?.[
          routeShell.projectId
        ]
      : null;
  const openInSidePane = useLocation({
    select: (location) =>
      serverThreadRef !== null &&
      isThreadRoutePathname(location.pathname, serverThreadRef) &&
      location.state.coreFullWidthThread !== scopedThreadKey(serverThreadRef),
  });
  const hasLinkedPrompt = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).has("prompt"),
  });
  const forkParent = useQuietThreadShell(
    serverThreadRef &&
      routeShell?.lineage.relationshipToParent === "fork" &&
      routeShell.lineage.parentThreadId
      ? {
          environmentId: serverThreadRef.environmentId,
          threadId: routeShell.lineage.parentThreadId,
        }
      : null,
  );
  const splitHost =
    serverThreadRef &&
    openInSidePane &&
    !background &&
    !hasLinkedPrompt &&
    coordinator?.enabled &&
    routeShell?.id === serverThreadRef.threadId &&
    (isProjectWorker(coordinator.rootThreadId, routeShell) ||
      isProjectTaskBranch(coordinator.rootThreadId, routeShell.lineage, forkParent) ||
      (routeShell.lineage.sideChat &&
        routeShell.lineage.parentThreadId === coordinator.rootThreadId))
      ? (coordinator.rootThreadId ?? null)
      : null;
  const canOpenProject = useEnvironmentScope(
    serverThreadRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const projects = useProjects();
  const unboundProject =
    !background &&
    !hasLinkedPrompt &&
    !coordinator &&
    canOpenProject &&
    serverThreadRef &&
    routeShell &&
    (routeShell.lineage.relationshipToParent === "subagent" ||
      routeShell.historyOrigin === "v1_import") &&
    servers.has(serverThreadRef.environmentId)
      ? projects.find(
          (p) =>
            p.environmentId === serverThreadRef.environmentId &&
            p.id === routeShell.projectId &&
            !p.archivedAt &&
            !isScratchProject(p, servers.get(p.environmentId)?.scratchWorkspaceRoot),
        )
      : null;
  const hidingAnywhere = useAnyEnvironmentHiding();
  const draftRedirectShell = useQuietThreadShell(draftRedirect ?? null);
  const hiddenByTagFilter = serverThreadRef !== null && hiddenKeys.has(threadKey(serverThreadRef));
  // Cached detail can predate a tag or an archive, so while hiding an off-shell thread opens only
  // as the child of a loaded, visible parent (lineage never changes); anything else stays closed.
  const offShellBlocked =
    hidingAnywhere &&
    unlistedThreadRef !== null &&
    !(
      unlistedParentKey !== null &&
      unlistedParentShell !== null &&
      !hiddenKeys.has(unlistedParentKey)
    );
  const renderState = resolveThreadRouteRenderState({
    bootstrapComplete,
    serverThreadExists: serverThreadShell !== null,
    serverThreadDeleted: serverThreadShell?.deletedAt != null,
    unlistedThreadDetail,
    draftThreadExists: draftThread !== null,
  });
  const environmentHasAnyThreads = environmentThreadRefs.length > 0 || environmentHasDraftThreads;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending file drops and navigates the router home once a server thread is confirmed missing
  useEffect(() => {
    if (target.kind !== "server" || !bootstrapComplete) {
      return;
    }
    if (renderState === "missing") {
      const { clearPendingFileDropsForThread } = useSidebarPendingFileDropStore.getState();
      clearPendingFileDropsForThread(target.threadRef);
      if (environmentHasAnyThreads && !background) {
        void navigate({ to: "/", replace: true });
      }
    }
  }, [background, bootstrapComplete, environmentHasAnyThreads, navigate, renderState, target]);

  let view: React.ReactNode = null;
  let redirect: React.ReactNode = null;
  if (target.kind === "draft") {
    if (
      draftSession &&
      hiddenKeys.has(
        threadKey({ environmentId: draftSession.environmentId, threadId: draftSession.threadId }),
      )
    ) {
      // A draft whose thread is already live and hidden (mid-promotion): never mount it.
      redirect = <Navigate to="/" replace />;
    } else if (draftSession) {
      view = (
        <ChatView
          key={target.draftId}
          draftId={target.draftId}
          environmentId={draftSession.environmentId}
          threadId={draftSession.threadId}
          routeKind="draft"
          forceExpandedMobileComposer
        />
      );
    } else if (draftRedirect && hiddenKeys.has(threadKey(draftRedirect))) {
      // Back to a promoted draft whose thread is now hidden: never mount it.
      redirect = <Navigate to="/" replace />;
    } else if (draftRedirect && hidingAnywhere && draftRedirectShell === null) {
      // While hiding, a thread outside the live list is judged by the server route, unmounted here.
      redirect = (
        <Navigate
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(draftRedirect)}
          replace
        />
      );
    } else if (draftRedirect) {
      // Same slot and key as the server route renders, so the swap keeps this instance.
      view = (
        <ChatView
          key={target.draftId}
          environmentId={draftRedirect.environmentId}
          threadId={draftRedirect.threadId}
          routeKind="server"
        />
      );
      redirect = (
        <Navigate
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(draftRedirect)}
          replace
        />
      );
    } else {
      redirect = <Navigate to="/" replace />;
    }
  } else if (hiddenByTagFilter) {
    redirect = <Navigate to="/" replace />;
  } else if (offShellBlocked) {
    // Before the shell bootstraps, a listed visible thread can still look off-shell.
    if (bootstrapComplete && unlistedThread !== null) redirect = <Navigate to="/" replace />;
  } else if (unboundProject && renderState === "ready") {
    view = (
      <OpenHistoricalProject
        key={scopedThreadKey(target.threadRef)}
        child={target.threadRef}
        projectId={unboundProject.id}
        isSideChat={routeShell?.lineage.sideChat === true}
      />
    );
  } else if (splitHost && renderState === "ready") {
    view = (
      <OpenProjectSplit
        child={target.threadRef}
        parentId={splitHost}
        isSideChat={routeShell?.lineage.sideChat === true}
      />
    );
  } else if (renderState === "ready" || (renderState === "loading" && serverThreadShell !== null)) {
    view = (
      <ChatView
        key={nextHandoffKey?.key}
        environmentId={target.threadRef.environmentId}
        threadId={target.threadRef.threadId}
        routeKind="server"
      />
    );
  }

  // A draft keeps the same underlying thread ID through promotion. The route
  // can briefly render a redirect/loading shell; do not animate an empty shell.
  const frame = useRef<HTMLElement>(null);
  const visibleRef = serverThreadRef ?? draftSession ?? draftRedirect;
  useSurfaceArrival(
    !background && view && !redirect && !splitHost && !unboundProject && visibleRef
      ? scopedThreadKey(visibleRef)
      : null,
    frame,
    "[data-chat-pane-body]",
  );

  return (
    <SidebarInset
      ref={frame}
      data-chat-frame=""
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={background}
    >
      <BackgroundThreadContext value={background}>{view}</BackgroundThreadContext>
      {background ? null : redirect}
    </SidebarInset>
  );
}

function OpenProjectSplit({
  child,
  parentId,
  isSideChat,
}: {
  child: ScopedThreadRef;
  parentId: ScopedThreadRef["threadId"];
  isSideChat: boolean;
}) {
  const router = useRouter();
  const { environmentId, threadId } = child;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- incoming thread links activate the worker tab before switching to its host route
  useEffect(() => {
    const location = router.latestLocation;
    if (
      !isThreadRoutePathname(location.pathname, { environmentId, threadId }) ||
      location.state.coreFullWidthThread === scopedThreadKey({ environmentId, threadId })
    )
      return;
    const parent = { environmentId, threadId: parentId };
    useRightPanelStore.getState().openSideChat(parent, threadId, isSideChat ? undefined : parentId);
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(parent),
      replace: true,
      resetScroll: false,
      hash: true,
      state: (state) => ({ ...state }),
    });
  }, [environmentId, threadId, parentId, isSideChat, router]);
  return null;
}

function OpenHistoricalProject({
  child,
  projectId,
  isSideChat,
}: {
  child: ScopedThreadRef;
  projectId: ProjectId;
  isSideChat: boolean;
}) {
  const router = useRouter();
  const [failure, setFailure] = useState("");
  const started = useRef(false);
  const open = useCoreProject(
    async (root) => {
      if (!isThreadRoutePathname(router.state.location.pathname, child)) return;
      if (root.threadId !== child.threadId)
        useRightPanelStore
          .getState()
          .openSideChat(root, child.threadId, isSideChat ? undefined : root.threadId);
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(root),
        replace: true,
        hash: true,
      });
    },
    setFailure,
    true,
  );
  const enter = useEffectEvent(() => {
    if (started.current) return;
    started.current = true;
    void open(child.environmentId, projectId).catch((cause) => setFailure(String(cause)));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a bookmark for an old project needs its persistent main before the history can open in a panel
  useEffect(() => {
    enter();
  }, []);
  return failure ? (
    <div className="m-auto grid gap-2 text-center">
      <p role="alert">{failure}</p>
      <button
        type="button"
        onClick={() => {
          started.current = false;
          setFailure("");
          void open(child.environmentId, projectId).catch((cause) => setFailure(String(cause)));
        }}
      >
        重新打开项目
      </button>
    </div>
  ) : null;
}
