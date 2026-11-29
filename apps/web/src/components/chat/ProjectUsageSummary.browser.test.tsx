import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { ProjectUsageSummary } from "./ProjectUsageSummary";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn(async () => {}) }));
vi.mock(import("../../state/usage"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useUsage: (_input, _selected, _hidden, id) => {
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
