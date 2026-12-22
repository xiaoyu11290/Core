import { useAtomSet } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useFocusEffect } from "@react-navigation/native";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AsyncResult } from "effect/reactivity";
import { useCallback } from "react";

import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig } from "../../state/entities";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";

export function useRememberThreadProject(
  project: EnvironmentProject | null,
  thread?: EnvironmentThreadShell | null,
) {
  const savePreferences = useAtomSet(updateMobilePreferencesAtom);
  const serverConfig = useEnvironmentServerConfig(project?.environmentId ?? null);
  const environmentId = project?.environmentId;
  const coordinator = project && serverConfig?.settings.projectCoordinators?.[project.id];
  const threadId =
    thread &&
    (thread.lineage.relationshipToParent === "subagent" ||
      thread.lineage.sideChat ||
      thread.delegatedFrom ||
      (thread.historyOrigin === "v1_import" && coordinator?.enabled))
      ? coordinator?.enabled
        ? coordinator.rootThreadId
        : undefined
      : thread?.id;
  const projectId = project?.id;
  const remember =
    project !== null &&
    serverConfig !== null &&
    !isScratchProject(project, serverConfig.scratchWorkspaceRoot);

  useFocusEffect(
    useCallback(() => {
      if (!remember || !environmentId || !projectId) return;
      const preferences = appAtomRegistry.get(mobilePreferencesAtom);
      if (!AsyncResult.isSuccess(preferences)) return;
      const last = preferences.value.lastThreadProject;
      if (
        last?.environmentId === environmentId &&
        last.projectId === projectId &&
        (!threadId || last.threadId === threadId)
      )
        return;
      savePreferences({
        lastThreadProject: { environmentId, projectId, ...(threadId ? { threadId } : {}) },
      });
    }, [environmentId, projectId, remember, savePreferences, threadId]),
  );
}
