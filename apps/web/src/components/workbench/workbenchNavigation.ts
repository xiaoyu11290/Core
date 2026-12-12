import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { WorkbenchSection } from "./workbenchTypes";

export const workbenchSections = [
  "inbox",
  "versions",
  "impact",
  "workflows",
  "exchange",
  "models",
  "history",
] as const satisfies readonly WorkbenchSection[];

export interface WorkbenchSearch {
  section?: WorkbenchSection | undefined;
  environmentId?: EnvironmentId;
  projectId?: ProjectId;
  item?: string | undefined;
  path?: string | undefined;
}

const validEnvironment = Schema.is(EnvironmentId);
const validProject = Schema.is(ProjectId);
export function workbenchSearch(input: Record<string, unknown>): WorkbenchSearch {
  const section = workbenchSections.find((name) => name === input.section) ?? "inbox";
  const read = (value: unknown, limit: number) =>
    typeof value === "string" && value.length > 0 && value.length <= limit ? value : undefined;
  const environmentId = read(input.environmentId, 512),
    projectId = read(input.projectId, 512);
  return {
    section,
    ...(environmentId && validEnvironment(environmentId) ? { environmentId } : {}),
    ...(projectId && validProject(projectId) ? { projectId } : {}),
    item: read(input.item, 1024),
    path: read(input.path, 1024),
  };
}

export function useWorkbenchHome() {
  return useLocalStorage("core.workbench.home", false, Schema.Boolean);
}
