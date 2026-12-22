import { useMemo } from "react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useServerConfigs } from "../../state/entities";
import { corePhone } from "./corePhone";
import { directoryConversations } from "./coreWorkspaceModel";

export function useDirectoryConversations(shells: readonly EnvironmentThreadShell[]) {
  const configs = useServerConfigs();
  return useMemo(
    () =>
      corePhone
        ? directoryConversations(shells, (environmentId, projectId) => {
            const coordinator =
              configs.get(environmentId)?.settings.projectCoordinators?.[projectId];
            return coordinator?.enabled ? coordinator.rootThreadId : undefined;
          })
        : shells,
    [configs, shells],
  );
}
