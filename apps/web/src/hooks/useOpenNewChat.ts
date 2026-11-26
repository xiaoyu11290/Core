import { reportCommandFailure } from "../lib/commandFailure";
import { openCommandPalette } from "../commandPaletteBus";
import { resolveThreadActionProjectRef } from "../lib/chatThreadActions";
import { useHandleNewThread } from "./useHandleNewThread";
import { useScratchProject } from "./useScratchProject";
import { useStableCallback } from "./useStableCallback";

export function useOpenNewChat() {
  const context = useHandleNewThread();
  const scratch = useScratchProject();
  return useStableCallback(async (withoutProject = false) => {
    const project = resolveThreadActionProjectRef({
      ...context,
      activeThread: context.activeThread ?? undefined,
    });
    if (project && !withoutProject) {
      await context.handleNewThread(project).catch(reportCommandFailure);
      return;
    }
    const host = scratch.scratchEnvironmentId(project?.environmentId ?? null);
    if (host) await scratch.startScratchThread(host).catch(reportCommandFailure);
    else openCommandPalette({ open: "add-project" });
  });
}
