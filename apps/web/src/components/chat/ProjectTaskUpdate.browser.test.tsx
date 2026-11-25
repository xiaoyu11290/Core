import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { DateTime } from "effect";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { ProjectTaskUpdate } from "./ProjectTaskUpdate";

it("shows a factual update after two minutes and revises the same line five minutes later", async () => {
  using _timers = fakeTimers({ now: 1_000_000 });
  const at = DateTime.makeUnsafe(1_000_000);
  const open = vi.fn();
  const task = {
    status: "running" as const,
    startedAt: at,
    updatedAt: at,
    title: "Review sources",
    childThreadId: ThreadId.make("review-child"),
  };
  await using screen = await render(
    <ProjectTaskUpdate
      environmentId={EnvironmentId.make("local")}
      task={task}
      onOpenThread={open}
    />,
    { router: false },
  );
  expect(screen.container.textContent).toBe("");
  await act(() => vi.advanceTimersByTime(120_000));
  expect(screen.container.textContent).toMatch(/Review sources.*2/);
  await screen.getByRole("button", { name: "Review sources" }).click();
  expect(open).toHaveBeenCalledExactlyOnceWith(task.childThreadId);
  await act(() => vi.advanceTimersByTime(300_000));
  expect(screen.container.textContent).toMatch(/Review sources.*7/);
  expect(screen.container.querySelectorAll('[role="status"]')).toHaveLength(1);
});
