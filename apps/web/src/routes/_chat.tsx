import { Outlet, createFileRoute, redirect, useLocation } from "@tanstack/react-router";
import { Suspense, useEffect, useRef } from "react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { LazyThreadRouteView, preloadThreadRouteView } from "../components/lazyThreadRouteView";
import { isAppModalPage, isSettingsPage } from "../components/sidebar/mainAppLocation";
import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { retainThreadFindForRoute } from "../components/chat/threadFindStore";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";

function ChatRouteLayout() {
  // Render both routes here so draft promotion keeps the same ChatView mounted.
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const task = useLocation({
    select: ({ search }) =>
      typeof search.projectTask === "string" && search.projectTask.startsWith("task:")
        ? search.projectTask
        : null,
  });
  const environmentId = shownTarget?.kind === "server" ? shownTarget.threadRef.environmentId : null;
  const threadId = shownTarget?.kind === "server" ? shownTarget.threadRef.threadId : null;
  const consumedTaskRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveal the task once when opening a shared task URL, without hijacking after closing modals.
  useEffect(() => {
    if (!task) {
      consumedTaskRef.current = null;
      return;
    }
    if (!environmentId || !threadId || modalOpen) return;
    const key = `${environmentId}:${threadId}:${task}`;
    if (consumedTaskRef.current === key) return;
    consumedTaskRef.current = key;
    useRightPanelStore
      .getState()
      .openProjectView(
        { environmentId: EnvironmentId.make(environmentId), threadId: ThreadId.make(threadId) },
        "tasks",
        { id: task, offset: 0 },
      );
  }, [task, environmentId, threadId, modalOpen]);
  return (
    <>
      {shownTarget?.kind === "server" && !modalOpen ? (
        <ThreadLinkPrompt threadRef={shownTarget.threadRef} />
      ) : null}
      {shownTarget ? (
        <Suspense
          fallback={
            <SidebarInset className="h-svh items-center justify-center md:h-dvh" inert={modalOpen}>
              <Spinner size="md" tone="muted" />
            </SidebarInset>
          }
        >
          <LazyThreadRouteView target={shownTarget} background={modalOpen} />
        </Suspense>
      ) : modalOpen ? (
        <SidebarInset className="h-dvh" />
      ) : (
        <Outlet />
      )}
      {modalOpen ? <Outlet /> : null}
    </>
  );
}

export const Route = createFileRoute("/_chat")({
  beforeLoad: async ({ context, location, params, preload }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
    // Direct thread links can fetch the editor alongside the shell; home and settings never need it.
    if (!preload && resolveThreadRouteTarget(params)) preloadThreadRouteView();
    return {
      retainThreadFind: isAppModalPage(location.pathname) || isSettingsPage(location.pathname),
    };
  },
  component: ChatRouteLayout,
  // Every match carries the whole location's params, so this layout sees the thread route's too.
  onEnter: ({ context, params }) => retainThreadFindForRouteMatch(context.retainThreadFind, params),
  onStay: ({ context, params }) => retainThreadFindForRouteMatch(context.retainThreadFind, params),
  onLeave: () => retainThreadFindForRoute({ modalPage: false, threadRef: null }),
});

function retainThreadFindForRouteMatch(
  modalPage: boolean,
  params: Partial<Record<"environmentId" | "threadId", string>>,
) {
  const target = resolveThreadRouteTarget(params);
  const root = target?.kind === "server" ? target.threadRef : null;
  const side = selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, root);
  retainThreadFindForRoute({
    ...(root && side?.kind === "side-chat"
      ? {
          sideRef: {
            environmentId: side.environmentId ?? root.environmentId,
            threadId: side.threadId,
          },
        }
      : {}),
    modalPage,
    threadRef: target?.kind === "server" ? target.threadRef : null,
  });
}
