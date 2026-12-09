import { FolderOpen, ListChecks, MessagesSquare, PanelsTopLeft } from "lucide-react";
import type { ProjectWorkspaceView } from "../../rightPanelProjectView";

export const projectWorkspaceTabs = {
  tasks: { label: "Project tasks", Icon: ListChecks },
  threads: { label: "Discussions", Icon: MessagesSquare },
  context: { label: "Files", Icon: FolderOpen },
  views: { label: "Custom views", Icon: PanelsTopLeft },
} as const satisfies Record<ProjectWorkspaceView, { label: string; Icon: typeof FolderOpen }>;
