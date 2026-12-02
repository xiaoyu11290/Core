import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import type { CoreProjectTask, CoreTaskBoardInput } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  answerRpc,
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("opens each task directly in the project panel and returns to the list with the main chat present", async () => {
  await page.viewport(1440, 900);
  const main = { ...threadWithHistory("task-list-main", 1), title: "Task list main" };
  using _environment = installFakeEnvironment([main], {
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  const tasks: CoreProjectTask[] = ["Check the measurements", "Review the calibration"].map(
    (title, index) => ({
      id: `task-${index}`,
      revision: `revision-${index}`,
      number: index + 1,
      title,
      state: index === 0 ? "open" : "completed",
      executing: false,
      updatedAt: "2026-01-01T10:00:00Z",
      members: [],
      reply: null,
    }),
  );
  using _board = answerRpc("core.taskBoard", ({ activityTaskId }: CoreTaskBoardInput) => {
    const task = tasks.find((t) => t.id === activityTaskId);
    return Effect.succeed({
      open: tasks.slice(0, 1),
      closed: tasks.slice(1),
      closedTotal: 1,
      nextWakeAt: null,
      activity: task
        ? {
            taskId: task.id,
            title: task.title,
            number: task.number,
            members: [],
            total: 1,
            entries: [
              {
                id: `summary-${task.id}`,
                kind: "summary",
                memberId: null,
                at: task.updatedAt,
                text: `Finished: ${task.title}`,
              },
            ],
          }
        : null,
    });
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const mainEditor = screen.getByRole("textbox");
  const taskList = screen.getByRole("region", { name: "Project tasks" });
  await expect.element(taskList).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Project review" }))
    .not.toBeInTheDocument();
  for (const task of tasks) {
    await taskList.getByRole("button", { name: new RegExp(task.title) }).click();
    const activity = screen.getByRole("region", { name: "Activity" });
    await expect.element(activity.getByText(`Finished: ${task.title}`)).toBeVisible();
    await expect
      .element(activity.getByText(`Finished: ${tasks.find((t) => t.id !== task.id)!.title}`))
      .not.toBeInTheDocument();
    await expect.element(mainEditor).toBeVisible();
    await activity.getByRole("button", { name: "Back to project tasks" }).click();
    await expect.element(taskList).toBeVisible();
  }
});
