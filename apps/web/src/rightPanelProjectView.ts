export const PROJECT_WORKSPACE_VIEWS = ["tasks", "threads", "context", "views"] as const;

export const PINNED_PROJECT_VIEWS = ["tasks", "threads", "context"] as const;

export const DEFAULT_PROJECT_VIEW = PINNED_PROJECT_VIEWS[0];

export type ProjectWorkspaceView = (typeof PROJECT_WORKSPACE_VIEWS)[number];

export function projectWorkspaceSurface(view: ProjectWorkspaceView) {
  return { kind: "project", id: `project:${view}`, view } as const;
}

export function isPinnedProjectTab(surface: { id: string }) {
  return PINNED_PROJECT_VIEWS.some((view) => surface.id === `project:${view}`);
}

export function hasValidProjectWorkspaceView(surface: { id: string; view: unknown }): boolean {
  return PROJECT_WORKSPACE_VIEWS.some(
    (view) => surface.view === view && surface.id === `project:${view}`,
  );
}
