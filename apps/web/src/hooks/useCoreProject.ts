import {
  reportAtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useRouter } from "@tanstack/react-router";
import { buildThreadRouteParams } from "../threadRoutes";

import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  CoreProjectError,
  type EnvironmentId,
  type ProjectId,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom, serverEnvironment } from "../state/server";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useUiStateStore } from "../uiStateStore";

import * as Schema from "effect/Schema";
import { readProject, waitForProjectRemoval } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { environmentThreadShells } from "../state/threads";

const isCoreProjectError = Schema.is(CoreProjectError);
const openProjectLabel = "打开项目主会话";
let latestProjectOpen = 0;

// The sidebar, palette and landing page compete for the same navigation.
function beginProjectOpen() {
  const request = ++latestProjectOpen;
  return () => request === latestProjectOpen;
}

export function useCoreProject(
  navigate: (ref: ScopedThreadRef) => Promise<unknown>,
  onError?: (message: string) => void,
) {
  const open = useOrchestrationCommand(serverEnvironment.coreOpenProject, {
    reportFailure: false,
    label: openProjectLabel,
  });
  return async (environmentId: EnvironmentId, projectId: ProjectId, groupKey?: string) => {
    const isCurrent = beginProjectOpen();
    const host = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    const saved = host?.settings.projectCoordinators?.[projectId];

    const root = saved?.enabled && saved.rootThreadId;
    const shell = root
      ? appAtomRegistry.get(
          environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, root)),
        )
      : null;
    // A missing shell can be an older settled thread. Let the owner verify its binding.
    // Read-only clients can still navigate an established binding without an operate RPC.
    const useSaved =
      root &&
      ((shell?.projectId === projectId && !shell.archivedAt && !shell.deletedAt) ||
        (!shell && !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)));
    const fallback =
      !useSaved &&
      host &&
      resolveProjectDefaultProviderModelSelection(host.providers, host.settings, projectId);
    const project = scopeProjectRef(environmentId, projectId);
    // A newly created project can be opened before its first shell update reaches this client.
    const hadProject = !useSaved && readProject(project) !== null;
    const result = useSaved
      ? null
      : await open({ environmentId, input: { projectId, ...(fallback ? { fallback } : {}) } });
    if (!isCurrent()) return null;
    if (hadProject) {
      const current = readProject(project);
      if (!current || current.archivedAt != null) return null;
    }
    if (result?._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      // The deletion reply can arrive before the shell removes the project from this environment.
      if (hadProject && isCoreProjectError(failure) && failure.reason === "project-not-found") {
        if ((await waitForProjectRemoval(project)) || !isCurrent()) return null;
      }
      reportAtomCommandResult(result, { label: openProjectLabel, reportDefect: false });
      onError?.(failure instanceof Error ? failure.message : "无法打开项目主会话。");
      return null;
    }
    const threadId = result?.value ?? root;
    if (threadId) {
      if (groupKey) useUiStateStore.getState().setSidebarProjectScopeKeys([groupKey]);
      await navigate(scopeThreadRef(environmentId, threadId));
      return threadId;
    }
    return null;
  };
}

export function useOpenProjectMain(replace = false) {
  const router = useRouter();
  const open = useCoreProject((ref) =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
      replace,
    }),
  );
  return async (projectRef: ScopedProjectRef) => {
    const threadId = await open(projectRef.environmentId, projectRef.projectId);
    return threadId ? { threadId } : null;
  };
}
