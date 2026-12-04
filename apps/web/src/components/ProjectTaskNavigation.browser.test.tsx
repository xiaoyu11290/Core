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

async function setupActivity() {
  await using resources = new AsyncDisposableStack();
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
  resources.use(
    installFakeEnvironment([main, historical, ...workers], {
      acceptCommands: true,
      projectOrganization: true,
      coreProjectTasks: true,
      projectRoots: { [PROJECT_ID]: main.id },
    }),
  );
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
  resources.use(
    answerRpc("core.taskBoard", (input: CoreTaskBoardInput) => {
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
            : dispatchedCommands().some(
                  (c) => c.type === "run.interrupt" && c.threadId === worker.id,
                )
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
                at: "2026-01-01T10:00:02Z",
                text:
                  "派单说明：请 [[gemini-4-hydrogen]] **重新验证移动端。**\nFull retry brief\n无需再询问确认。" +
                  "完整要求。".repeat(40),
              },
              {
                id: "initial-stage-update",
                kind: "managerUpdate",
                actorRole: "boss",
                recipientRole: "user",
                memberId: firstRound,
                at: "2026-01-01T10:00:00.500Z",
                text: "Started the initial integration",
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
                at: "2026-01-01T10:00:02Z",
                text: "Please restore the missing buildings",
              },
              {
                id: "retry-delivered",
                kind: "delivery",
                memberId: retry,
                at: "2026-01-01T10:00:03Z",
                text: "Mobile check passed",
              },
              {
                id: "retry-received",
                kind: "received",
                actorRole: "boss",
                memberId: retry,
                at: "2026-01-01T10:00:03Z",
                text: "",
              },
              {
                id: "comment-execution-delivered",
                kind: "delivery",
                memberId: NodeId.make("measure-comment"),
                at: "2026-01-01T10:00:01Z",
                text: "Follow-up verification passed",
              },
              {
                id: "legacy-request",
                kind: "request",
                memberId: NodeId.make("measure-raw"),
                at: "2026-01-01T10:00:03Z",
                text: "Restore the lecture halls",
              },
              {
                id: "legacy-delivery",
                kind: "delivery",
                memberId: NodeId.make("measure-raw"),
                at: "2026-01-01T10:00:04Z",
                text: "Lecture halls restored",
              },
            ]
          : [];
      if (task)
        entries.push({
          id: `summary-${task.id}`,
          kind: "summary",
          memberId: null,
          at: "2026-01-01T10:00:05Z",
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
                      {
                        ...members[0]!,
                        id: NodeId.make("measure-raw"),
                        title: "Legacy building follow-up",
                        status: "completed",
                      },
                      { ...members[0]!, id: NodeId.make("measure-comment"), status: "completed" },
                      ...members,
                    ]
                  : members,
              dispatches:
                task === tasks[0]
                  ? [
                      {
                        memberId: retry,
                        at: "2026-01-01T10:00:02Z",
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
                          "Please check this detail. ".repeat(24) +
                          "Keep the last sentence visible.",
                        result: "Comment delivery",
                        notified: true,
                        at: "2026-01-01T10:00:01Z",
                        status: "completed",
                      },
                      {
                        memberId: retry,
                        quotedMemberId: retry,
                        snippet: "Earlier building report",
                        text: "Please restore the missing buildings",
                        result: null,
                        notified: true,
                        at: "2026-01-01T10:00:02Z",
                        status: "completed",
                      },
                    ]
                  : [],
              total: entries.length,
              entries: entries.slice(activityOffset, activityOffset + 24),
            }
          : null,
      });
    }),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  const screen = resources.use(await render(<AppRoot router={router} />, { router: false }));
  return Object.assign(resources.move(), {
    screen,
    tasks,
    first,
    second,
    main,
    historical,
    router,
  });
}

it("opens task activity with user comments and requests in causal order", async () => {
  await using fixture = await setupActivity();
  const { screen, tasks, first, second, main } = fixture;
  const mainEditor = screen.getByRole("textbox");
  const taskList = screen.getByRole("region", { name: "Project tasks" });
  await expect.element(taskList).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Project review" }))
    .not.toBeInTheDocument();
  for (const task of tasks) {
    await taskList.getByRole("button", { name: new RegExp(task.title) }).click();
    const activity = screen.getByRole("region", { name: "Activity" });
    if (task === tasks[0]) {
      await expect.element(activity.getByText(`Finished: ${task.title}`)).not.toBeVisible();
    } else {
      await expect.element(activity.getByText(`Finished: ${task.title}`)).toBeVisible();
    }
    await expect
      .element(activity.getByText(`Finished: ${tasks.find((t) => t.id !== task.id)!.title}`))
      .not.toBeInTheDocument();
    await expect.element(mainEditor).toBeVisible();
    if (task === tasks[0]) {
      const legacyRequest = activity.getByText("Restore the lecture halls");
      await expect.element(legacyRequest).toBeVisible();
      expect(legacyRequest.element().closest("details")).toBeNull();
      const legacyRound = activity
        .element()
        .querySelector<HTMLDetailsElement>("[data-round=measure-raw]")!;
      expect(legacyRound.open).toBe(false);
      expect(legacyRequest.element().getBoundingClientRect().top).toBeLessThan(
        legacyRound.getBoundingClientRect().top,
      );
      const initialGoal = activity.getByText(/integrate the modules\./);
      const retryGoal = activity.getByText("重新验证移动端。", { exact: true }).first();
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
      expect(commentCard.hasAttribute("data-round")).toBe(false);
      expect(commentCard.closest("details")).toBeNull();
      expect(getComputedStyle(commentCard).borderLeftWidth).toBe("1px");
      expect(initialGoal.element().getBoundingClientRect().top).toBeLessThan(
        commentCard.getBoundingClientRect().top,
      );
      const commentRound = activity
        .element()
        .querySelector<HTMLDetailsElement>('[data-round="measure-comment"]')!;
      expect(commentRound.open).toBe(false);
      expect(commentCard.getBoundingClientRect().top).toBeLessThan(
        commentRound.getBoundingClientRect().top,
      );
      await expect.element(activity.getByText("Follow-up verification passed")).not.toBeVisible();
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
      const stage = activity.getByText("Started the initial integration");
      await expect.element(stage).not.toBeVisible();
      expect(stage.element().closest("details")?.dataset.round).toBe("measure-initial");
      const checkGutter = () => {
        const container = graph.getBoundingClientRect();
        const cardLeft = graph.querySelector("details[data-round]")!.getBoundingClientRect().left;
        for (const node of graph.querySelectorAll(
          "[data-branch-from] path, [data-branch-from] circle",
        )) {
          const rect = node.getBoundingClientRect();
          expect(rect.left - 0.8).toBeGreaterThanOrEqual(container.left);
          expect(rect.right + 0.8).toBeLessThan(cardLeft);
        }
        for (const event of graph.querySelectorAll("[data-task-event], [data-user-comment]")) {
          if (event.closest("details")) continue;
          expect(event.getBoundingClientRect().left).toBeGreaterThan(cardLeft);
        }
      };
      graph.style.height = `${graph.getBoundingClientRect().height}px`;
      for (const width of [320, 360, 400]) {
        graph.style.width = `${width}px`;
        graph.style.flex = "none";
        expect(graph.getBoundingClientRect().width).toBe(width);
        await expect.poll(checkGutter).toBeUndefined();
        retryGoal.element().scrollIntoView();
        expect(graph.scrollTop).toBeGreaterThan(0);
        checkGutter();
      }
      graph.style.removeProperty("width");
      graph.style.removeProperty("flex");
      graph.style.removeProperty("height");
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
      await expect.element(stage).toBeVisible();
      checkGutter();
      await expect.element(firstRound.getByText("Mobile check passed")).not.toBeInTheDocument();
      await expect.element(retry.getByText("Mobile check passed")).not.toBeVisible();
      await expect
        .element(activity.getByText("Please restore the missing buildings"))
        .toBeVisible();
      const followup = activity.getByText("Please restore the missing buildings").element();
      expect(commentCard.getBoundingClientRect().top).toBeLessThan(
        followup.getBoundingClientRect().top,
      );
      expect(followup.getBoundingClientRect().top).toBeLessThan(
        retryGoal.element().getBoundingClientRect().top,
      );
      expect(followup.closest("details")).toBeNull();
      expect(
        getComputedStyle(followup.closest("[data-user-comment], [data-task-event]")!)
          .borderLeftWidth,
      ).toBe("1px");
      await retryGoal.click();
      await expect
        .element(activity.getByText("Please restore the missing buildings"))
        .toBeVisible();
      await expect.element(retry.getByText("Mobile check passed")).toBeVisible();
      await expect.element(retry.getByText(`Finished: ${task.title}`)).toBeVisible();
      expect(followup.getBoundingClientRect().top).toBeLessThan(
        retry.getByText("Mobile check passed").element().getBoundingClientRect().top,
      );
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
});

it("opens original and execution chats from task activity without replacing the main chat", async () => {
  await using fixture = await setupActivity();
  const { screen, second, historical, main, router } = fixture;
  const taskList = screen.getByRole("region", { name: "Project tasks" });
  await expect.element(taskList).toBeVisible();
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
