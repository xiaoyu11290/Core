import { workspaceAreaProps } from "../lib/workspaceFocus";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { useAtomValue } from "@effect/atom-react";
import { useEnvironmentSessionState } from "../state/session";
import { environmentServerConfigsAtom } from "../state/server";
import { buildThreadRouteParams } from "../threadRoutes";
import { createFileRoute, useRouter, Navigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useWorkbenchHome } from "../components/workbench/workbenchNavigation";
import { isElectron } from "../env";
import { NoProjectsHero } from "../components/NoProjectsHero";
import { sortScopedProjectsForSidebar } from "../components/Sidebar.logic";
import { Button } from "../components/ui/button";
import { HostedEmptyState } from "../components/HostedEmptyState";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { readLastUsedProjectKey } from "../hooks/useHandleNewThread";
import { useCoreProject } from "../hooks/useCoreProject";
import { useI18n } from "../i18n/WebI18nContext";
import { useProjects, useVisibleThreadShells } from "../state/entities";
import { allReachableShellsLiveAtom } from "../state/shell";
import { useEnvironments } from "../state/environments";

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <ProjectLanding />;
}

function ProjectLanding() {
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const bootstrapped = useAtomValue(allReachableShellsLiveAtom);
  const hosts = useAtomValue(environmentServerConfigsAtom);
  const last = readLastUsedProjectKey();
  const [workbenchHome] = useWorkbenchHome();
  const eligible = projects.filter(
    (p) =>
      p.archivedAt == null &&
      hosts.has(p.environmentId) &&
      !isScratchProject(p, hosts.get(p.environmentId)?.scratchWorkspaceRoot),
  );
  const mostRecentProject =
    eligible.find(
      (p) => scopedProjectKey({ environmentId: p.environmentId, projectId: p.id }) === last,
    ) ??
    sortScopedProjectsForSidebar(eligible, threads, "updated_at")[0] ??
    null;
  const session = useEnvironmentSessionState(mostRecentProject?.environmentId ?? null);
  const config =
    mostRecentProject &&
    hosts.get(mostRecentProject.environmentId)?.settings.projectCoordinators?.[
      mostRecentProject.id
    ];
  const ready =
    Boolean(config?.enabled && config.rootThreadId) || session.data !== null || session.hasError;
  if (
    workbenchHome &&
    mostRecentProject &&
    config?.enabled &&
    config.rootThreadId &&
    hosts.get(mostRecentProject.environmentId)?.environment.capabilities.coreWorkbench
  )
    return (
      <Navigate
        to="/workbench"
        search={{
          environmentId: mostRecentProject.environmentId,
          projectId: mostRecentProject.id,
          section: "inbox",
        }}
        replace
      />
    );
  if (mostRecentProject) {
    const project = {
      environmentId: mostRecentProject.environmentId,
      projectId: mostRecentProject.id,
    };
    return (
      <OpenLandingProject
        key={scopedProjectKey(project)}
        project={project}
        ready={bootstrapped && ready}
      />
    );
  }
  if (!bootstrapped) return null;
  if (projects.some((p) => p.archivedAt == null && !hosts.has(p.environmentId))) {
    return (
      <ProjectStartError error="项目所在环境尚未连接。" onRetry={() => window.location.reload()} />
    );
  }
  return <NoProjectsHero />;
}

function OpenLandingProject({ project, ready }: { project: ScopedProjectRef; ready: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const open = useCoreProject(
    async (ref) => {
      if (router.state.location.pathname !== "/") return;
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(ref),
        replace: true,
      });
    },
    setError,
    true,
  );
  const [attempt, setAttempt] = useState(0);
  const started = useRef<number | null>(null);
  const enter = useEffectEvent(async (currentAttempt: number) => {
    if (router.state.location.pathname !== "/" || started.current === currentAttempt) return;
    started.current = currentAttempt;
    try {
      await open(project.environmentId, project.projectId);
    } catch (cause) {
      if (started.current === currentAttempt)
        setError(cause instanceof Error ? cause.message : "请重新打开项目。");
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- open the bound thread once the server and its settings are ready
  useEffect(() => {
    if (ready) void enter(attempt);
  }, [ready, attempt]);

  return error ? (
    <ProjectStartError
      error={error}
      onRetry={() => {
        setError("");
        setAttempt((value) => value + 1);
      }}
    />
  ) : null;
}

function ProjectStartError({
  error,
  onRetry,
}: {
  readonly error: string;
  readonly onRetry: () => void;
}) {
  const { t } = useI18n();

  const contentArea = workspaceAreaProps("home", 1, t("common.home"));
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>无法打开项目主会话</EmptyTitle>
          <EmptyDescription>{error}</EmptyDescription>
          <div className="mt-5 flex justify-center">
            <Button size="sm" onClick={onRetry}>
              <RefreshIcon size="md" />
              {t("common.retry")}{" "}
            </Button>
          </div>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});
