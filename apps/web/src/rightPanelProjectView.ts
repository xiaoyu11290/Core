export const PROJECT_WORKSPACE_VIEWS = ["tasks", "threads", "context", "views"] as const;

export type ProjectWorkspaceView = (typeof PROJECT_WORKSPACE_VIEWS)[number];

export function projectWorkspaceSurface(view: ProjectWorkspaceView) {
  return { kind: "project", id: `project:${view}`, view } as const;
}

export function isPinnedProjectTab(surface: { id: string }) {
  return surface.id === "project:threads" || surface.id === "project:context";
}

export function hasValidProjectWorkspaceView(surface: { id: string; view: unknown }): boolean {
  return PROJECT_WORKSPACE_VIEWS.some(
    (view) => surface.view === view && surface.id === `project:${view}`,
  );
}
