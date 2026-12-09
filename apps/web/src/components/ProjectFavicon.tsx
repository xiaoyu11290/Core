import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { FolderIcon } from "lucide-react";
import { cn } from "~/lib/utils";

export type ProjectFaviconProject = Pick<
  EnvironmentProject,
  "environmentId" | "workspaceRoot" | "title" | "faviconPath" | "projectIcon"
>;

// Stored artwork belongs to the project record; desktop and web always use the standard folder.
export function ProjectFavicon({
  className,
}: {
  project: ProjectFaviconProject;
  className?: string | undefined;
}) {
  return (
    <FolderIcon
      aria-hidden="true"
      className={cn("project-favicon size-3.5 shrink-0 text-icon-muted", className)}
    />
  );
}
