import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useAppActive } from "../../lib/appState";
import { useVisibleThreadShells } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useEnvironmentScope } from "../../state/session";
import { useSettingsEnvironmentFilter } from "../settings/settings-environment-filter";
import { CoreMemory } from "./CoreMemory";
import { CoreProjectSettings } from "./CoreProjectSettings";
import { useProjectChats } from "./CoreWorkspace";

export type CoreSettingsPage = "rules" | "models" | "memory";

export function useCoreSettingsProject() {
  const { selectedTargets, selectableProjectGroups, selectedProjectKey } =
    useSettingsEnvironmentFilter();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const last = preferences._tag === "Success" ? preferences.value.lastThreadProject : undefined;
  const projects = selectableProjectGroups
    .filter((group) => selectedProjectKey === null || group.key === selectedProjectKey)
    .flatMap((group) => group.members.map((member) => member.project))
    .filter((p) => selectedTargets.some((t) => t.environmentId === p.environmentId));
  return (
    projects.find((p) => p.environmentId === last?.environmentId && p.id === last.projectId) ??
    projects[0]
  );
}

export function CoreSettingsSheet({
  project,
  page,
  close,
}: {
  project: EnvironmentProject;
  page: CoreSettingsPage;
  close: () => void;
}) {
  if (page === "memory") return <ProjectMemory project={project} close={close} />;
  return <CoreProjectSettings project={project} initialSection={page} close={close} />;
}

function ProjectMemory({ project, close }: { project: EnvironmentProject; close: () => void }) {
  const active = useAppActive();
  const threads = useVisibleThreadShells(active);
  const writable = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const { root, openMain, openThread } = useProjectChats(project, threads, active, writable);
  return (
    <CoreMemory
      active={active}
      project={project}
      root={root}
      close={close}
      actions={{
        openMain: (task) => {
          close();
          openMain(task);
        },
        openThread: (id, task) => {
          close();
          openThread(id, task);
        },
      }}
    />
  );
}
