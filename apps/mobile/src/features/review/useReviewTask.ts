import { useNavigationState } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useCurrentTaskLink } from "../core/coreQueries";
import { corePhone } from "../core/corePhone";

export function useReviewTask(environmentId: EnvironmentId, threadId: ThreadId) {
  const link = useNavigationState((state) => {
    if (!corePhone) return undefined;
    const thread = state.routes
      .slice(0, state.index + 1)
      .findLast((route) => route.name === "Thread");
    const params = thread?.params as ReactNavigation.RootParamList["Thread"] | undefined;
    const task = params?.coreTask;
    return task?.threadId === threadId && task.environmentId === environmentId ? task : undefined;
  });
  return useCurrentTaskLink(link)?.taskKey;
}
