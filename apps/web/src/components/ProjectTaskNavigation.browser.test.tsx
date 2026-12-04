import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  type CoreProjectTask,
  type CoreTaskActivityEntry,
  type CoreTaskBoardInput,
} from "@t3tools/contracts";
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
  dispatchedCommands,
  emitThreadEvent,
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
  const historical = threadWithHistory("historical-chat", 1);
  const workers = ["measure", "calibrate", "archive"].map((name) => {
    const worker = threadWithHistory(name, 1);
    return {
      ...worker,
      workerOf: main.id,
      runs: worker.runs.map((run) => ({
        ...run,
        ...(name === "archive" ? {} : { status: "running" as const, completedAt: null }),
      })),
    };
  });
  const [first, second] = workers;
  using _environment = installFakeEnvironment([main, historical, ...workers], {
    acceptCommands: true,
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
      state: index === 0 ? "active" : "completed",
      executing: index === 0,
      updatedAt: "2026-01-01T10:00:00Z",
      members: [],
      reply: null,
    }),
  );
  using _board = answerRpc("core.taskBoard", (input: CoreTaskBoardInput) => {
    const { activityTaskId, activityOffset = 0 } = input;
    const task = tasks.find((t) => t.id === activityTaskId);
    const members = (task === tasks[0] ? workers : workers.slice(1, 2)).map((worker) => ({
      id: NodeId.make(`node-${worker.id}`),
      threadId: worker.id,
      environmentId: null,
      driver: ProviderDriverKind.make("codex"),
      instanceId: ProviderInstanceId.make("codex"),
      title: worker.title,
      model: null,
      detail: "",
      status:
        task === tasks[1]
          ? "completed"
          : dispatchedCommands().some((c) => c.type === "run.interrupt" && c.threadId === worker.id)
            ? "interrupted"
            : worker.runs[0]!.status,
    }));
    const firstRound = NodeId.make("measure-initial");
    const retry = NodeId.make("measure-retry");
    const at = task?.updatedAt ?? null;
    const entries: CoreTaskActivityEntry[] =
      task === tasks[0]
        ? [
            {
              id: `dispatch/${firstRound}`,
              kind: "dispatch",
              memberId: firstRound,
              at,
              text: "Dispatch: Ask [[worker]] to integrate the modules.\nFull integration brief",
            },
            {
              id: `dispatch/${retry}`,
              kind: "dispatch",
              memberId: retry,
              at,
              text: "派单说明：请 [[worker]] 重新验证移动端。\nFull retry brief",
            },
            {
              id: "initial-failed",
              kind: "failed",
              memberId: firstRound,
              at,
              text: "Connection closed",
            },
            {
              id: "initial-receipt",
              kind: "received",
              memberId: firstRound,
              at,
              text: "",
            },
            {
              id: "user-followup",
              kind: "request",
              memberId: retry,
              at,
              text: "Please restore the missing buildings",
            },
            {
              id: "retry-delivered",
              kind: "delivery",
              memberId: retry,
              at,
              text: "Mobile check passed",
            },
          ]
        : [];
    if (task)
      entries.push({
        id: `summary-${task.id}`,
        kind: "summary",
        memberId: null,
        at,
        text: `Finished: ${task.title}`,
      });
    if (task === tasks[0]) {
      for (let i = entries.length; i < 25; i++) {
        entries.push({
          id: `update-${i}`,
          kind: "managerUpdate",
          memberId: null,
          at,
          text: `Update ${i}`,
        });
      }
    }
    return Effect.succeed({
      open: tasks.slice(0, 1),
      closed: tasks.slice(1),
      closedTotal: 1,
      nextWakeAt: null,
      activity: task
        ? {
            taskId: task.id,
            rootThreadId: historical.id,
            title: task.title,
            number: task.number,
            members:
              task === tasks[0]
                ? [
                    { ...members[0]!, id: firstRound, status: "failed" },
                    { ...members[0]!, id: retry, status: "completed" },
                    { ...members[0]!, id: NodeId.make("measure-comment"), status: "completed" },
                    ...members,
                  ]
                : members,
            dispatches:
              task === tasks[0]
                ? [
                    {
                      memberId: retry,
                      at,
                      text: entries[1]!.text,
                      sources: [
                        { memberId: firstRound, files: [] },
                        { memberId: members[1]!.id, files: ["artifacts/spec.md"] },
                      ],
                    },
                  ]
                : [],
            workers: members,
            comments:
              task === tasks[0]
                ? [
                    {
                      memberId: NodeId.make("measure-comment"),
                      quotedMemberId: firstRound,
                      snippet: "First round passage",
                      text:
                        "Please check this detail. ".repeat(24) + "Keep the last sentence visible.",
                      result: "Comment delivery",
                      notified: true,
                      at,
                      status: "completed",
                    },
                    {
                      memberId: retry,
                      quotedMemberId: retry,
                      snippet: "Earlier building report",
                      text: "Please restore the missing buildings",
                      result: null,
                      notified: true,
                      at,
                      status: "completed",
                    },
                  ]
                : [],
            total: entries.length,
            entries: entries.slice(activityOffset, activityOffset + 24),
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
    if (task === tasks[0]) {
      const initialGoal = activity.getByText(/integrate the modules\./);
      const retryGoal = activity.getByText("重新验证移动端。", { exact: true });
      const firstRound = activity.getByRole("listitem").filter({
        has: page.getByText(/integrate the modules\./),
      });
      const retry = activity.getByRole("listitem").filter({
        has: page.getByText("重新验证移动端。", { exact: true }),
      });
      await expect.element(initialGoal).toBeVisible();
      await expect.element(retryGoal).toBeVisible();
      const comment = activity.getByText("User comment", { exact: true }).first();
      await expect.element(comment).toBeVisible();
      const commentCard = comment.element().closest("[data-user-comment]")!;
      expect(
        commentCard.parentElement?.querySelector("[data-round]")?.getAttribute("data-round"),
      ).toBe("measure-initial");
      expect(commentCard.hasAttribute("data-round")).toBe(false);
      expect(commentCard.closest("details")).toBeNull();
      expect(getComputedStyle(commentCard).borderLeftWidth).toBe("1px");
      await expect.element(activity.getByText(/Keep the last sentence visible/)).toBeVisible();
      await expect.element(activity.getByText("Comment delivery", { exact: true })).toBeVisible();
      await expect
        .element(activity.getByText("Main chat notified", { exact: true }).first())
        .toBeVisible();
      await expect.element(retry.getByText("artifacts/spec.md")).not.toBeInTheDocument();
      const graph = activity.element();
      const edge = () =>
        graph.querySelector<SVGGElement>(
          '[data-branch-from="measure-initial"][data-branch-to="measure-retry"]',
        );
      const sourceDot = () => edge()?.querySelector("circle")?.getBoundingClientRect();
      const center = (rect?: DOMRect) => (rect ? rect.top + rect.height / 2 : -1);
      await expect.poll(() => graph.querySelectorAll("[data-branch-from]").length).toBe(2);
      expect(edge()?.querySelector("path")?.getAttribute("stroke-dasharray")).toBe("3 3");
      expect(
        Math.abs(
          center(sourceDot()) -
            center(
              initialGoal
                .element()
                .closest("summary")!
                .querySelector("svg")!
                .getBoundingClientRect(),
            ),
        ),
      ).toBeLessThan(6);
      await expect.element(firstRound.getByText("Connection closed")).not.toBeVisible();
      await expect.element(retry.getByText("Mobile check passed")).not.toBeVisible();
      await initialGoal.click();
      await expect
        .poll(() =>
          Math.abs(
            center(sourceDot()) -
              center(
                graph
                  .querySelector('[data-task-event-id="initial-receipt"] > span')!
                  .getBoundingClientRect(),
              ),
          ),
        )
        .toBeLessThan(1);
      await expect.element(firstRound.getByText("Connection closed")).toBeVisible();
      await expect.element(firstRound.getByText("Mobile check passed")).not.toBeInTheDocument();
      await expect.element(retry.getByText("Mobile check passed")).not.toBeVisible();
      await expect.element(retry.getByText("Please restore the missing buildings")).toBeVisible();
      const followup = retry.getByText("Please restore the missing buildings").element();
      expect(followup.closest("details")).toBeNull();
      expect(getComputedStyle(followup.closest("[data-user-comment]")!).borderLeftWidth).toBe(
        "1px",
      );
      await retryGoal.click();
      await expect.element(retry.getByText("Please restore the missing buildings")).toBeVisible();
      await expect.element(retry.getByText("Mobile check passed")).toBeVisible();
      await retry.getByRole("button", { name: "Assignment details" }).click();
      await expect.element(retry.getByText(/Full retry brief/)).toBeVisible();
      await retryGoal.click();
      await expect.element(retry.getByText("Mobile check passed")).not.toBeVisible();
      await expect.element(firstRound.getByText("Connection closed")).toBeVisible();
      const agents = activity.getByRole("list", { name: "Execution chats" });
      await expect.poll(() => agents.getByRole("link").elements().length).toBe(3);
      await expect.element(agents.getByRole("link", { name: /archive.*Completed/i })).toBeVisible();
      await activity.getByRole("button", { name: "Later activity" }).click();
      await expect.element(retryGoal).not.toBeInTheDocument();
      await expect.poll(() => agents.getByRole("link").elements().length).toBe(3);
      const pauseFirst = agents.getByRole("button", { name: `Pause ${first!.title}` });
      await pauseFirst.click();
      await expect.element(pauseFirst).toBeDisabled();
      await expect
        .poll(() => dispatchedCommands().filter((c) => c.type === "run.interrupt"))
        .toMatchObject([{ threadId: first!.id, runId: first!.runs[0]!.id, holdQueue: true }]);
      await emitThreadEvent(main.id, {
        type: "run.updated",
        payload: { ...main.runs[0]!, status: "running", completedAt: null },
      });
      await expect
        .element(
          agents.getByRole("link", { name: new RegExp(first!.title + ".*Interrupted", "i") }),
        )
        .toBeVisible();
      await expect.element(pauseFirst).not.toBeInTheDocument();
      await expect
        .element(agents.getByRole("button", { name: `Pause ${second!.title}` }))
        .toBeEnabled();
    } else {
      const agents = activity.getByRole("list", { name: "Execution chats" });
      await expect.poll(() => agents.getByRole("link").elements().length).toBe(1);
      await expect
        .element(agents.getByRole("link", { name: new RegExp(second!.title + ".*Completed", "i") }))
        .toBeVisible();
      await expect.element(agents.getByRole("button")).not.toBeInTheDocument();
    }
    await activity.getByRole("button", { name: "Back to project tasks" }).click();
    await expect.element(taskList).toBeVisible();
  }
  await taskList.getByRole("button", { name: /Check the measurements/ }).click();
  await screen.getByRole("link", { name: "Original chat", exact: true }).click();
  await expect
    .element(screen.getByText(`${historical.id}: question 0`, { exact: true }))
    .toBeVisible();
  await screen
    .getByRole("region", { name: "Workspace panel: Side chat" })
    .getByRole("button", { name: "Project tasks", exact: true })
    .click();
  await expect.element(taskList).toBeVisible();
  await taskList.getByRole("button", { name: /Check the measurements/ }).click();
  await screen
    .getByRole("list", { name: "Execution chats" })
    .getByRole("link", { name: new RegExp(second!.title) })
    .click();
  await expect
    .element(screen.getByText(`${second!.id}: question 0`, { exact: true }))
    .toBeVisible();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
});
