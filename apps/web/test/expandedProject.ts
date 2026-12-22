import { derivePhysicalProjectKey } from "@t3tools/client-runtime/state/project-grouping";
import { useUiStateStore } from "~/uiStateStore";
import { ENVIRONMENT_ID } from "./fakeEnvironment";

// Row interactions require a visible thread. Restore the preference when the test ends.
export function expandedProject(
  project: Parameters<typeof derivePhysicalProjectKey>[0] = {
    environmentId: ENVIRONMENT_ID,
    workspaceRoot: "/workspace/render",
  },
) {
  const { projectExpandedById, setProjectExpanded } = useUiStateStore.getState();
  setProjectExpanded(derivePhysicalProjectKey(project), true);
  return { [Symbol.dispose]: () => useUiStateStore.setState({ projectExpandedById }) };
}
