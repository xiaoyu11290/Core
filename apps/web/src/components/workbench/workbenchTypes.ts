import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

export type WorkbenchSection =
  | "inbox"
  | "versions"
  | "impact"
  | "workflows"
  | "exchange"
  | "models"
  | "history";

export interface WorkbenchProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly rootThreadId: ThreadId;
}

export interface WorkbenchProps {
  readonly environmentId: EnvironmentId;
  readonly project: WorkbenchProject;
  readonly projects: readonly WorkbenchProject[];
  readonly rootThreadId: ThreadId;
  readonly section: WorkbenchSection;
  readonly item?: string | undefined;
  readonly path?: string | undefined;
  readonly navigate: (
    section: WorkbenchSection,
    options?: {
      projectId?: ProjectId | undefined;
      item?: string | undefined;
      path?: string | undefined;
    },
  ) => void;
  readonly openThread: (threadId: ThreadId, taskId?: string) => void;
  readonly draft: (text: string, projectId?: ProjectId) => void;
}
