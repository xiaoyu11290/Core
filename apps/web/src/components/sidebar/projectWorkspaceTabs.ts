import { FolderOpen, MessagesSquare, PanelsTopLeft } from "lucide-react";
import type { ProjectWorkspaceView } from "../../rightPanelProjectView";

export const projectWorkspaceTabs = {
  threads: { label: "Discussions", Icon: MessagesSquare },
  context: { label: "Context", Icon: FolderOpen },
  views: { label: "Custom views", Icon: PanelsTopLeft },
} as const satisfies Record<ProjectWorkspaceView, { label: string; Icon: typeof FolderOpen }>;
