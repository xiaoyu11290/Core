import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { ProjectWelcome } from "./ProjectWelcome";
import { ProjectUsageSummary } from "./ProjectUsageSummary";

const { refresh, readProject } = vi.hoisted(() => ({
  refresh: vi.fn(async () => {}),
  readProject: vi.fn(),
}));
vi.mock(import("../../state/usage"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useUsage: (input, _selected, _hidden, id) => {
      if (input.projectId) readProject(id, input.projectId);
      const environments = [
        {
          environmentId: id!,
          label: "local",
          canReadDiagnostics: true,
          isConnected: true,
          isPending: false,
          error: null,
          summary: null,
        },
      ];
      return {
        merged: actual.mergeAnsweredUsage([]),
        shown: null,
        showingKept: false,
        isPartial: false,
        isPending: false,
        environments,
        selectedEnvironments: environments,
        refresh,
      };
    },
  };
});

it("rereads the visible project after 30 seconds and stops after it closes", async () => {
  using _timers = fakeTimers({ now: new Date("2026-11-20T20:00:00Z") });
  const project = {
    environmentId: EnvironmentId.make("usage-local"),
    id: ProjectId.make("usage-first"),
    title: "First",
  };
  await using screen = await render(<ProjectUsageSummary project={project} />, { router: false });
  await act(() => vi.advanceTimersByTime(29_999));
  expect(refresh).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTime(1));
  expect(refresh).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ projectId: project.id }),
    false,
  );
  await screen.unmount();
  await act(() => vi.advanceTimersByTime(60_000));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("reads separately scoped project details only when requested and closes them on project switch", async () => {
  readProject.mockClear();
  const environmentId = EnvironmentId.make("project-scope-check");
  const first = { environmentId, id: ProjectId.make("project-a"), title: "First" };
  const second = { environmentId, id: ProjectId.make("project-b"), title: "Second" };
  await using screen = await render(<ProjectWelcome project={first} />);
  expect(readProject).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Usage for this project only" }).click();
  await expect
    .element(screen.getByRole("heading", { name: "Project usage · First" }))
    .toBeVisible();
  expect(readProject).toHaveBeenCalledWith(environmentId, first.id);
  await screen.rerender(<ProjectWelcome project={second} />);
  await expect
    .element(screen.getByRole("button", { name: "Usage for this project only" }))
    .toHaveAttribute("aria-expanded", "false");
  expect(readProject).not.toHaveBeenCalledWith(environmentId, second.id);
});
