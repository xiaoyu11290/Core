import type {
  CoreTimelineMode,
  OrchestrationV2ProjectedTurnItem,
  NodeId,
} from "@t3tools/contracts";
import { createContext } from "react";

export const CoreProjectTimeline = createContext<CoreTimelineMode | null>(null);

export function projectBriefItems<T extends Pick<OrchestrationV2ProjectedTurnItem, "item">>(
  rows: ReadonlyArray<T>,
) {
  const reported = new Set<NodeId>();
  for (const { item } of rows) {
    if (
      item.type === "subagent" &&
      item.origin === "app_owned" &&
      item.status === "completed" &&
      item.result?.trim()
    )
      reported.add(item.subagentId);
  }
  return rows.filter(({ item }) => {
    if (item.type === "reasoning")
      return !["running", "pending", "completed"].includes(item.status);
    if (item.status !== "completed") return true;
    switch (item.type) {
      case "notification":
        return !(
          item.outcome === "completed" &&
          item.source.kind === "delegated_task" &&
          item.source.taskIds.length &&
          item.source.taskIds.every((id) => reported.has(id))
        );
      case "file_search":
      case "web_search":
        return false;
      case "command_execution":
        return item.exitCode !== 0 || item.outputIndicatesFailure === true;
      default:
        return true;
    }
  });
}
