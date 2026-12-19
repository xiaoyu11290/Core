import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

export type WorkbenchSection = "inbox" | "models";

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
  readonly openThread: (threadId: ThreadId, taskId?: string) => void;
  readonly draft: (text: string, projectId?: ProjectId) => void;
}
