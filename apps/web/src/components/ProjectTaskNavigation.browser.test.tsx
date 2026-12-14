import "~/index.css";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  TurnItemId,
  type CoreProjectTask,
  type CoreTaskActivity,
  type CoreTaskActivityEntry,
  type CoreTaskBoardInput,
  type FilesystemGetMetadataInput,
} from "@t3tools/contracts";
import { contextHandoffFailureMessage } from "@t3tools/shared/orchestrationV2ThreadError";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import { startWorkspaceFocus } from "~/lib/workspaceFocus";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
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

it.each(["assignment history", "linked chats"] as const)(
  "opens %s from the task panel with the main chat present",
  async (view) => {
    await page.viewport(1440, 900);
    const main = {
      ...threadWithHistory(
        view === "assignment history" ? "task-history-main" : "task-links-main",
        1,
      ),
      title: "Task list main",
    };
    const historical = threadWithHistory("historical-chat", 1);
    const workers = ["measure", "calibrate", "archive"].map((name) => {
      const worker = threadWithHistory(name, 1);
      return {
        ...worker,
        workerOf: main.id,
        coreTaskRole: "worker" as const,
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
        id: `task:project-task:v2:${index}`,
        revision: `revision-${index}`,
        number: index + 1,
        title,
        state: index === 0 ? "active" : "completed",
        executing: index === 0,
        updatedAt: "2026-01-01T10:00:00.000Z",
        members: [],
        reply: {
          messageId: MessageId.make(`summary-message-${index}`),
          itemId: TurnItemId.make(`summary-item-${index}`),
          text: `Finished: ${title}`,
          isSummary: true,
        },
      }),
    );
    let boardReads = 0;
    using _board = answerRpc("core.taskBoard", (input: CoreTaskBoardInput) => {
      const { activityTaskId, activityOffset = 0 } = input;
      if (!activityTaskId) boardReads++;
      const task = tasks.find((t) => t.id === activityTaskId);
      if (task) {
        expect(input.activityProgressOnly).toBe(true);
        expect(input.includeDiscussions).toBe(true);
      }
      const members = (task === tasks[0] ? workers : workers.slice(1, 2)).map((worker) => ({
        id: NodeId.make(`node-${worker.id}`),
        activeRunId:
          task === tasks[0] && worker.runs[0]?.status === "running" ? worker.runs[0].id : null,
        threadId: worker.id,
        environmentId: null,
        driver: ProviderDriverKind.make("codex"),
        instanceId: ProviderInstanceId.make("codex"),
        title: `Act as the worker for ${worker.title}`,
        threadTitle: worker.title,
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
      const lateComment = NodeId.make("measure-late-comment");
      const revisit = NodeId.make("measure-revisit");
      const nextComment = NodeId.make("measure-next-comment");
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
                at: "2026-01-01T10:00:02.000Z",
                text: "Act as the implementation sub-agent for this task.\n\n派单说明：请 [[worker]] 重新验证移动端。\nFull retry brief",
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
                id: "input/user-followup",
                sourceThreadId: historical.id,
                kind: "request",
                memberId: retry,
                at: "2026-01-01T10:00:02.000Z",
                text: "Please restore the missing buildings",
              },
              {
                id: "instruction/verify-guidance",
                kind: "dispatch",
                memberId: retry,
                actorRole: "boss",
                recipientRole: "worker",
                recipientMemberId: retry,
                at: "2026-01-01T10:00:02.300Z",
                text: "Check keyboard focus before sending the revised result.",
              },
              {
                id: `dispatch/${revisit}`,
                kind: "dispatch",
                memberId: revisit,
                actorRole: "boss",
                recipientRole: "worker",
                recipientMemberId: revisit,
                at: "2026-01-01T10:00:05.300Z",
                text: "",
              },
              {
                id: "retry-progress",
                kind: "workerUpdate",
                memberId: retry,
                at: "2026-01-01T10:00:02.500Z",
                text: "Verified keyboard navigation at 360 pixels",
              },
              {
                id: "retry-delivered",
                kind: "delivery",
                sourceId: "measure-late-comment",
                memberId: retry,
                at: "2026-01-01T10:00:03.000Z",
                text: "Mobile check passed",
              },
              {
                id: "retry-received",
                kind: "received",
                actorRole: "boss",
                memberId: retry,
                at: "2026-01-01T10:00:03.500Z",
                text: "",
              },
              {
                id: "retry-stage-summary",
                kind: "managerUpdate",
                actorRole: "boss",
                memberId: retry,
                at: "2026-01-01T10:00:04.000Z",
                text: "Ready for one more acceptance pass",
              },
              {
                id: "comment-execution-delivered",
                kind: "delivery",
                memberId: NodeId.make("measure-comment"),
                at: "2026-01-01T10:00:01.000Z",
                text: "Follow-up verification passed",
              },
              {
                id: "legacy-request",
                kind: "request",
                memberId: NodeId.make("measure-raw"),
                at: "2026-01-01T10:00:03.000Z",
                text: "Restore the lecture halls",
              },
              {
                id: "legacy-delivery",
                kind: "delivery",
                memberId: NodeId.make("measure-raw"),
                at: "2026-01-01T10:00:04.000Z",
                text: "Lecture halls restored",
              },
            ]
          : [];
      if (task)
        entries.push({
          id: `summary-${task.id}`,
          kind: "summary",
          userFacing: true,
          memberId: task === tasks[0] ? retry : null,
          at: "2026-01-01T10:00:05.000Z",
          text: `Finished: ${task.title}`,
        });
      if (task === tasks[0]) {
        entries.push({
          id: "measure-revisit-progress",
          kind: "workerUpdate",
          memberId: revisit,
          at: "2026-01-01T10:00:06.000Z",
          text: "Verified the revised mobile layout",
        });
        for (let i = entries.length; i < 24; i++) {
          entries.push({
            id: `update-${i}`,
            kind: "managerUpdate",
            memberId: null,
            at: "2026-01-01T10:00:06.000Z",
            text: `Update ${i}`,
          });
        }
        entries.push({
          id: `comment/${lateComment}`,
          kind: "request",
          memberId: lateComment,
          at: "2026-01-01T10:00:07.000Z",
          text: "Review the original integration decision",
        });
        entries.push({
          id: `comment/${nextComment}`,
          kind: "request",
          memberId: nextComment,
          at: "2026-01-01T10:00:08.000Z",
          text: "Check the second paragraph too",
        });
        entries.push({
          id: "later-milestone",
          kind: "managerUpdate",
          memberId: null,
          at: "2026-01-01T10:00:09.000Z",
          text: "Accessibility review complete",
        });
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
                      {
                        ...members[1]!,
                        id: NodeId.make("parallel-check"),
                        status: "failed",
                        stageTitle: "Mobile verification",
                      },
                      {
                        ...members[0]!,
                        id: NodeId.make("replaced-check"),
                        status: "interrupted",
                        stageTitle: "Mobile verification",
                      },
                      { ...members[0]!, id: firstRound, status: "failed" },
                      {
                        ...members[0]!,
                        id: retry,
                        status: "completed",
                        stageTitle: "Mobile verification",
                      },
                      {
                        ...members[0]!,
                        id: revisit,
                        status: "completed",
                        stageTitle: "Mobile verification",
                      },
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
                      { memberId: firstRound, at, text: entries[0]!.text },
                      {
                        memberId: retry,
                        at: "2026-01-01T10:00:02.000Z",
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
                        at: "2026-01-01T10:00:01.000Z",
                        status: "completed",
                      },
                      {
                        memberId: retry,
                        quotedMemberId: retry,
                        snippet: "Earlier building report",
                        text: "Please restore the missing buildings",
                        result: null,
                        notified: true,
                        at: "2026-01-01T10:00:02.000Z",
                        status: "completed",
                      },
                      {
                        memberId: lateComment,
                        quotedMemberId: firstRound,
                        snippet: "Integrate the modules",
                        text: "Review the original integration decision",
                        result: null,
                        notified: false,
                        at: "2026-01-01T10:00:07.000Z",
                        status: "running",
                      },
                      {
                        memberId: nextComment,
                        quotedMemberId: lateComment,
                        snippet: "",
                        text: "Check the second paragraph too",
                        result: null,
                        notified: true,
                        at: "2026-01-01T10:00:08.000Z",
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
    if (!taskList.query()) {
      await screen.getByRole("button", { name: "Project tasks", exact: true }).first().click();
    }
    await expect.element(taskList).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Project review" }))
      .not.toBeInTheDocument();
    if (view === "linked chats") {
      const running = screen.getByRole("region", { name: "Active project tasks" });
      await expect.element(running.getByText("1 task in progress")).toBeVisible();
      await running.getByRole("link", { name: "Check the measurements" }).click();
      const original = screen.getByRole("link", { name: "Original chat" });
      await original.click();
      await expect
        .element(screen.getByText(`${historical.id}: question 0`, { exact: true }))
        .toBeVisible();
      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
      await screen.getByRole("button", { name: "Project tasks", exact: true }).first().click();
      if (taskList.query())
        await taskList.getByRole("button", { name: /Check the measurements/ }).click();
      await screen
        .getByRole("list", { name: "Execution chats" })
        .getByRole("link", { name: new RegExp(second!.title) })
        .click();
      await expect
        .element(screen.getByText(`${second!.id}: question 0`, { exact: true }))
        .toBeVisible();
      await expect
        .element(screen.getByText("Discussing task · Check the measurements"))
        .not.toBeInTheDocument();
      const workerEditor = screen.getByTestId("composer-editor").last();
      await workerEditor.fill("Please check the units");
      await workerEditor.click();
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() =>
        expect(dispatchedCommands()).toContainEqual(
          expect.objectContaining({
            type: "message.dispatch",
            text: "Please check the units",
            threadId: second!.id,
            projectTaskThreadId: "project-task:v2:0",
          }),
        ),
      );

      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
      await screen.getByRole("button", { name: "Project tasks", exact: true }).first().click();
      if (taskList.query()) {
        await taskList.getByRole("button", { name: /Check the measurements/ }).click();
      }
      const round = screen.container.querySelector<HTMLDetailsElement>(
        'details[data-round="measure-retry"]',
      )!;
      await page.elementLocator(round.querySelector("summary")!).click();
      const handoff = page
        .elementLocator(round)
        .getByRole("article", { name: "Task assignment", exact: true })
        .first();
      const link = handoff.getByRole("link", {
        name: `${first!.title} Completed`,
      });
      await expect.element(link).toBeVisible();
      expect(handoff.element().textContent).not.toContain("Act as the implementation");
      expect(handoff.element().textContent).toContain("重新验证移动端");
      expect(
        link.element().querySelector('[data-testid="project-worker-link-icon"]'),
      ).not.toBeNull();
      await link.click();
      const workerMessage = screen.getByText(`${first!.id}: question 0`, { exact: true });
      await expect.element(workerMessage).toBeVisible();
      expect(workerMessage.element().closest("[data-side-chat-pane]")).toHaveAttribute(
        "data-side-chat-pane",
        first!.id,
      );
      await expect
        .element(screen.getByText(`${main.id}: question 0`, { exact: true }))
        .toBeVisible();
      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
      return;
    }
    for (const task of tasks) {
      if (task.state === "completed")
        await page.elementLocator(taskList.element().querySelectorAll("summary")[1]!).click();
      await taskList.getByRole("button", { name: new RegExp(task.title) }).click();
      const activity = screen.getByRole("region", { name: "Task activity" });
      await expect
        .element(activity.getByRole("heading", { name: task.title, exact: true }))
        .toBeVisible();
      await expect
        .element(activity.getByRole("button", { name: "Continue this task" }))
        .toBeVisible();
      expect(activity.getByRole("group", { name: "Timeline view" }).query()).toBeNull();
      expect(activity.getByRole("button", { name: "By round" }).query()).toBeNull();
      await expect.element(activity.getByText(`Finished: ${task.title}`)).toBeVisible();
      await expect
        .element(activity.getByText(`Finished: ${tasks.find((t) => t.id !== task.id)!.title}`))
        .not.toBeInTheDocument();
      await expect.element(mainEditor).toBeVisible();
      if (task === tasks[0]) {
        const list = activity.getByRole("list", { name: "Task activity" });
        await expect.element(activity.getByRole("link", { name: "Original chat" })).toBeVisible();
        const findRound = (id: string) =>
          page.elementLocator(list.element().querySelector(`details[data-round="${id}"]`)!);
        expect(list.element().querySelector('[data-round="measure-comment"]')).toBeNull();
        await expect
          .element(list.getByText("Comment delivery", { exact: true }))
          .not.toBeInTheDocument();
        const summaryCard = list.getByText(`Finished: ${task.title}`, { exact: true });
        expect(summaryCard.element().closest("details")).toBeNull();
        const receipt = (id: string) =>
          page.elementLocator(list.element().querySelector(`[data-task-event-id="${id}"]`)!);
        const initialReceipt = receipt("initial-receipt");
        const retryReceipt = receipt("retry-received");
        expect(initialReceipt.element().closest("details")?.dataset.round).toBe("measure-initial");
        expect(retryReceipt.element().closest("details")?.dataset.round).toBe("measure-retry");
        await expect.element(retryReceipt).not.toBeVisible();
        const flowOrder = Array.from(list.element().children).flatMap((row) => {
          const id =
            row.getAttribute("data-task-event-id") ?? row.querySelector("details")?.dataset.round;
          return id ? [id] : [];
        });
        expect(flowOrder).toEqual(
          expect.arrayContaining([
            "measure-initial",
            "input/user-followup",
            "measure-retry",
            "legacy-request",
            "measure-raw",
            `summary-${task.id}`,
          ]),
        );
        expect(flowOrder.indexOf("measure-initial")).toBeLessThan(
          flowOrder.indexOf("input/user-followup"),
        );
        expect(flowOrder.indexOf("input/user-followup")).toBeLessThan(
          flowOrder.indexOf("measure-retry"),
        );
        expect(flowOrder.indexOf("legacy-request")).toBeLessThan(flowOrder.indexOf("measure-raw"));
        expect(flowOrder.indexOf("measure-raw")).toBeLessThan(
          flowOrder.indexOf(`summary-${task.id}`),
        );
        const initial = findRound("measure-initial");
        const retry = findRound("measure-retry");
        const stageHeader = retry.element().querySelector("summary")!;
        expect(stageHeader.textContent).toContain("Failed");
        expect(stageHeader.textContent).toContain("1 of 2 finished");
        expect(stageHeader.textContent).not.toContain("Interrupted");
        const legacy = findRound("measure-raw");
        const jump = activity.getByRole("button", { name: "Latest delivery on this page" });
        (jump.element() as HTMLButtonElement).focus();
        await userEvent.keyboard("{Enter}");
        const delivered = legacy.getByRole("article", { name: "Delivered" });
        await expect.element(delivered).toHaveFocus();
        await expect.element(delivered.getByText("Lecture halls restored")).toBeVisible();
        expect((retry.element() as HTMLDetailsElement).open).toBe(false);
        const stageSummary = legacy.element().querySelector("summary")!;
        stageSummary.focus();
        await userEvent.keyboard("{Enter}");
        await vi.waitFor(() => expect((legacy.element() as HTMLDetailsElement).open).toBe(false));
        expect(document.activeElement).toBe(stageSummary);
        const reduced = cdp();
        try {
          await reduced.send("Emulation.setEmulatedMedia", {
            features: [{ name: "prefers-reduced-motion", value: "reduce" }],
          });
          const chevron = stageSummary.querySelector("[data-task-journal-chevron]")!;
          await vi.waitFor(() => {
            expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
            expect(Number.parseFloat(getComputedStyle(chevron).transitionDuration)).toBeLessThan(
              0.001,
            );
          });
        } finally {
          await reduced.send("Emulation.setEmulatedMedia", { features: [] });
        }
        const initialHeading = page.elementLocator(initial.element().querySelector("summary")!);
        await initialHeading.click();
        expect(initial.element().textContent).not.toContain("Please check this detail");
        const priorRequest = list.getByText("Restore the lecture halls", { exact: true }).first();
        await expect.element(priorRequest).toBeVisible();
        expect(priorRequest.element().getBoundingClientRect().top).toBeLessThan(
          legacy.element().getBoundingClientRect().top,
        );
        await expect
          .element(retry.getByText("Mobile check passed", { exact: true }))
          .not.toBeVisible();
        await expect.element(initial.getByText("Connection closed", { exact: true })).toBeVisible();
        await vi.waitFor(() => {
          const panel = activity.element();
          const branch = panel.querySelector(
            '[data-branch-from="measure-initial"][data-branch-to="measure-retry"]',
          );
          expect(branch).not.toBeNull();
          expect(branch!.getBoundingClientRect().right).toBeLessThan(
            retry.element().getBoundingClientRect().left,
          );
          expect(
            panel.querySelector(
              '[data-branch-from="measure-initial"][data-branch-to="measure-comment"]',
            ),
          ).toBeNull();
        });
        await initialHeading.click();
        await vi.waitFor(() =>
          expect(activity.element().querySelector('[data-branch-to="measure-comment"]')).toBeNull(),
        );
        await page.elementLocator(retry.element().querySelector("summary")!).click();
        await expect.element(retry.getByText("Mobile verification", { exact: true })).toBeVisible();
        await expect.element(retry.getByText("Mobile check passed", { exact: true })).toBeVisible();
        await expect.element(retry.getByText("Verified the revised mobile layout")).toBeVisible();
        expect(
          list.element().querySelectorAll('details[data-round="measure-revisit"]'),
        ).toHaveLength(0);
        await expect.element(retryReceipt).toBeVisible();
        await expect.element(initialReceipt).not.toBeVisible();
        expect(
          retryReceipt
            .element()
            .closest('[data-task-event="delivery"]')
            ?.getAttribute("data-task-event-id"),
        ).toBe("retry-delivered");
        const event = (id: string) =>
          page.elementLocator(list.element().querySelector(`[data-task-event-id="${id}"]`)!);
        const handoff = event("dispatch/measure-retry").getByRole("article", {
          name: "Task assignment",
        });
        await expect.element(handoff.getByText("Main chat", { exact: true })).toBeVisible();
        await expect
          .element(handoff.getByRole("link", { name: new RegExp(first!.title) }))
          .toBeVisible();
        await expect.element(handoff.getByText(/重新验证移动端/)).toBeVisible();
        await expect.element(handoff.getByText(/Full retry brief/)).not.toBeInTheDocument();
        const instruction = event("instruction/verify-guidance").getByRole("article", {
          name: "Follow-up instruction",
        });
        await expect
          .element(instruction.getByText("Check keyboard focus before sending the revised result."))
          .toBeVisible();
        await expect
          .element(instruction.getByRole("link", { name: new RegExp(first!.title) }))
          .toBeVisible();
        const noBrief = event("dispatch/measure-revisit");
        expect(noBrief.element().querySelector(".chat-markdown")).toBeNull();
        expect(noBrief.getByRole("button", { name: "Assignment details" }).query()).toBeNull();
        const revision = event("retry-delivered").getByRole("article", { name: "Updated result" });
        await expect.element(revision.getByText("Main chat", { exact: true })).toBeVisible();
        await expect.element(revision.getByRole("link", { name: first!.title })).toBeVisible();
        const reply = event(`summary-${task.id}`).getByRole("article", { name: "Final reply" });
        await expect.element(reply.getByText("You", { exact: true })).toBeVisible();
        await retry.getByRole("button", { name: "Assignment details" }).first().click();
        const retryBrief = retry.getByText(/Full retry brief/);
        await expect.element(retryBrief).toBeVisible();
        expect(retryBrief.element().textContent).toContain(`请 ${first!.title} 重新验证移动端`);
        expect(retry.element().textContent).not.toContain("[[worker]]");
        const workerProgress = retry.getByText("Verified keyboard navigation at 360 pixels");
        await expect.element(workerProgress).toBeVisible();
        await expect.element(retry.getByText("Work note", { exact: true })).toBeVisible();
        await expect.element(retry.getByText("Ready for one more acceptance pass")).toBeVisible();
        expect(
          retry.element().querySelector('[data-task-event-id="retry-stage-summary"] header')
            ?.textContent,
        ).not.toContain("→");
        await expect
          .element(initial.getByText("Connection closed", { exact: true }))
          .not.toBeVisible();
        const narrowPanel = activity.element() as HTMLElement;
        const originalMaxWidth = narrowPanel.style.maxWidth;
        try {
          const summary = page.elementLocator(retry.element().querySelector("summary")!);
          for (const width of [320, 360, 400]) {
            narrowPanel.style.maxWidth = `${width}px`;
            for (const open of [true, false]) {
              if ((retry.element() as HTMLDetailsElement).open !== open) await summary.click();
              await vi.waitFor(() => {
                const rail = narrowPanel.querySelector("[data-dispatch-branches]")!;
                const paths = rail.querySelectorAll(
                  '[data-branch-to="measure-retry"] :is(path, circle)',
                );
                const railBounds = rail.getBoundingClientRect();
                const panel = narrowPanel.getBoundingClientRect();
                const card = retry.element().getBoundingClientRect();
                expect(panel.width).toBeLessThanOrEqual(width + 1);
                expect(card.right).toBeLessThanOrEqual(panel.right + 1);
                expect(paths.length).toBeGreaterThan(2);
                for (const path of paths) {
                  const bounds = path.getBoundingClientRect();
                  expect(bounds.left - 0.8).toBeGreaterThanOrEqual(railBounds.left);
                  expect(bounds.right + 0.8).toBeLessThan(card.left);
                }
                expect(rail.scrollWidth).toBeLessThanOrEqual(rail.clientWidth + 1);
              });
              if (open) {
                const article = retry
                  .getByText("Mobile check passed", { exact: true })
                  .element()
                  .closest("article")!;
                const body = article
                  .querySelector(":scope > header + div")!
                  .getBoundingClientRect();
                const bounds = article.getBoundingClientRect();
                const panelLeft = narrowPanel.getBoundingClientRect().left;
                const actorsAndTime = article.querySelectorAll("header :is(a, button, time)");
                expect(actorsAndTime.length).toBeGreaterThan(1);
                for (const item of actorsAndTime) {
                  const rect = item.getBoundingClientRect();
                  expect(rect.right).toBeLessThanOrEqual(bounds.right + 1);
                  expect(rect.left).toBeGreaterThanOrEqual(bounds.left - 1);
                }
                if (width === 320) {
                  // The double timeline used to leave only 160px for the delivery itself.
                  expect(body.width).toBeGreaterThanOrEqual(192);
                  expect(body.left - panelLeft).toBeLessThanOrEqual(100);
                }
              }
            }
          }
        } finally {
          narrowPanel.style.maxWidth = originalMaxWidth;
        }

        const agents = activity.getByRole("list", { name: "Execution chats" });
        await expect.poll(() => agents.getByRole("link").elements().length).toBe(3);
        expect(agents.element().textContent).not.toContain("Act as");
        await expect
          .element(agents.getByRole("link", { name: /archive.*Completed/i }))
          .toBeVisible();
        await activity.getByRole("button", { name: "Later activity" }).click();
        await expect.element(list.getByText(/Full retry brief/)).not.toBeInTheDocument();
        await expect.element(list.getByText("Accessibility review complete")).toBeVisible();
        expect(
          activity.getByRole("button", { name: "Latest delivery on this page" }).query(),
        ).toBeNull();
        await expect
          .element(list.getByText("Review the original integration decision", { exact: true }))
          .not.toBeInTheDocument();
        await expect
          .element(list.getByText("Check the second paragraph too", { exact: true }))
          .not.toBeInTheDocument();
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
          .element(
            agents.getByRole("link", { name: new RegExp(second!.title + ".*Completed", "i") }),
          )
          .toBeVisible();
        await expect.element(agents.getByRole("button")).not.toBeInTheDocument();
      }
      const back = activity.getByRole("button", { name: "Back to project tasks" });
      (back.element() as HTMLButtonElement).focus();
      await userEvent.keyboard("{Enter}");
      await expect
        .element(taskList.getByRole("button", { name: new RegExp(task.title) }))
        .toHaveFocus();
      if (task === tasks[0]) {
        const reads = boardReads;
        (mainEditor.element() as HTMLElement).focus();
        await emitThreadEvent(main.id, { type: "run.updated", payload: main.runs[0]! });
        await expect.poll(() => boardReads).toBeGreaterThan(reads);
        await expect.element(mainEditor).toHaveFocus();
      }
    }
  },
);

it("removes a non-executing task from the board or detail with just a disposition update", async () => {
  await page.viewport(1440, 900);
  const main = { ...threadWithHistory("task-delete-main", 1), title: "Task delete main" };
  const owner = {
    ...threadWithHistory("original-owner", 1),
    workerOf: main.id,
    coreTaskRole: "worker" as const,
    title: "Review team",
  };
  using _environment = installFakeEnvironment([main, owner], {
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
  const deletedRevisions = new Set<string>();
  const settingsPatches: unknown[] = [];
  const removalPatch = (revision: string) => ({
    projectCoordinators: { [PROJECT_ID]: { taskDispositions: { [revision]: "deleted" } } },
  });
  const tasks: CoreProjectTask[] = [
    {
      id: "task-active",
      revision: "rev-active",
      number: 1,
      title: "Running task",
      state: "active",
      executing: true,
      updatedAt: "2026-01-01T10:00:00.000Z",
      members: [],
      reply: null,
    },
    {
      id: "task-done-row",
      revision: "rev-done-row",
      number: 2,
      title: "Finished row task",
      state: "completed",
      executing: false,
      updatedAt: "2026-01-01T10:01:00.000Z",
      members: [],
      reply: null,
    },
    {
      id: "task:task-done-detail",
      latestDelivery: {
        memberId: NodeId.make("primary"),
        at: "2026-01-01T10:01:00.000Z",
        text: "**Results** in `analysis.md` verified.",
        stage: "Methods review",
      },
      discussionCount: 4,
      currentStage: "Methods review",
      latestDiscussion: {
        digest: {
          rounds: 4,
          topic: "Methods review",
          constraint: "Use the verified report",
          outcome: "Figures cross checked",
        },
        memberId: NodeId.make("discussion-one"),
        threadId: main.id,
        environmentId: null,
        title: "Research assistant",
        startedAt: "2026-01-01T10:01:10.000Z",
        at: "2026-01-01T10:02:00.000Z",
        status: "completed",
        question: "Check the numbers",
        reply: "Figures cross checked",
        entryId: "r/test",
        revision: "revision-one",
      },
      revision: "rev-done-detail",
      number: 3,
      title: "Finished detail task",
      state: "completed",
      executing: false,
      updatedAt: "2026-01-01T10:02:00.000Z",
      members: [],
      reply: null,
    },
  ];
  using _update = answerRpc(
    "server.updateSettings",
    (input: {
      patch?: {
        projectCoordinators?: Record<string, { taskDispositions?: Record<string, unknown> }>;
      };
    }) => {
      settingsPatches.push(input.patch);
      const dispositions = input.patch?.projectCoordinators?.[PROJECT_ID]?.taskDispositions ?? {};
      for (const [rev, value] of Object.entries(dispositions)) {
        if (value === "deleted") deletedRevisions.add(rev);
      }
      return Effect.succeed({} as never);
    },
  );
  using _board = answerRpc("core.taskBoard", (input: CoreTaskBoardInput) => {
    const visible = tasks.filter((task) => !deletedRevisions.has(task.revision));
    const open = visible.filter((task) => task.state === "active");
    const closed = visible.filter((task) => task.state === "completed");
    const selected = input.activityTaskId
      ? visible.find((task) => task.id === input.activityTaskId)
      : undefined;
    return Effect.succeed({
      open,
      closed,
      closedTotal: closed.length,
      nextWakeAt: null,
      ...(input.activityTaskId
        ? {
            activity: selected
              ? {
                  taskId: selected.id,
                  rootThreadId: main.id,
                  title: selected.title,
                  number: selected.number,
                  members: selected.latestDiscussion
                    ? [
                        {
                          id: NodeId.make("primary"),
                          title: owner.title,
                          threadId: owner.id,
                          environmentId: null,
                          driver: ProviderDriverKind.make("codex"),
                          instanceId: ProviderInstanceId.make("codex"),
                          status: "completed",
                          detail: "Reviewed",
                          model: "Research",
                          stageTitle: "Methods review",
                        },
                      ]
                    : [],
                  workers: [],
                  usage: [
                    {
                      role: "boss",
                      memberId: null,
                      model: "Analyst",
                      shared: false,
                      inputTokens: 565331,
                      outputTokens: 8817,
                      turns: 3,
                      incomplete: 1,
                    },
                    {
                      role: "worker",
                      memberId: NodeId.make("primary"),
                      model: "Research",
                      shared: false,
                      inputTokens: 690159,
                      outputTokens: 6796,
                      turns: 1,
                      incomplete: 0,
                    },
                  ],
                  entries: selected.latestDiscussion
                    ? [
                        {
                          id: "question/one",
                          kind: "question",
                          at: "2026-01-01T10:01:01.000Z",
                          text: "Which sample?",
                          memberId: null,
                        },
                        {
                          id: "answer/one",
                          kind: "answer",
                          at: "2026-01-01T10:01:10.000Z",
                          text: "Sample A",
                          memberId: null,
                        },
                        {
                          id: "comment/discussion-one",
                          kind: "request",
                          at: selected.updatedAt,
                          memberId: selected.latestDiscussion.memberId,
                          text: "Check the numbers",
                          discussion: selected.latestDiscussion,
                        },
                      ]
                    : [],
                  total: selected.latestDiscussion ? 3 : 0,
                  offset: 0,
                }
              : null,
          }
        : {}),
    });
  });

  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using _screen = await render(<AppRoot router={router} />, { router: false });
  const brandRow = page.elementLocator(document.querySelector("[data-sidebar-brand-row]")!);
  await expect.element(brandRow).toBeVisible();
  const sidebarControl = document.querySelector("[data-sidebar-control]")!.getBoundingClientRect();
  const brandBounds = brandRow.element().getBoundingClientRect();
  expect(brandBounds.top).toBeGreaterThanOrEqual(sidebarControl.bottom - 1);

  const taskList = _screen.getByRole("region", { name: "Project tasks" });
  if (!taskList.query()) {
    await _screen.getByRole("button", { name: "Project tasks", exact: true }).first().click();
  }
  await expect.element(taskList).toBeVisible();

  // Executing task has no delete button; completed tasks do.
  const activeRow = page.elementLocator(
    taskList.element().querySelector('[data-project-task="task-active"]')!,
  );
  await expect
    .element(activeRow.getByRole("button", { name: "Remove from task board", exact: true }))
    .not.toBeInTheDocument();

  const sections = taskList.element().querySelectorAll<HTMLDetailsElement>("details");
  expect([...sections].map((group) => group.open)).toEqual([true, false]);
  expect(sections[1]!.querySelector("[data-project-task]")).toBeNull();
  await page.elementLocator(sections[1]!.querySelector("summary")!).click();
  expect([...sections].map((group) => group.open)).toEqual([false, true]);
  expect(sections[0]!.querySelector("[data-project-task]")).toBeNull();
  const doneRow = page.elementLocator(
    taskList.element().querySelector('[data-project-task="task-done-row"]')!,
  );
  await doneRow.hover();
  await doneRow.getByRole("button", { name: "Remove from task board", exact: true }).click();
  await expect.element(taskList.getByText("Finished row task")).not.toBeInTheDocument();
  expect(deletedRevisions.has("rev-done-row")).toBe(true);
  expect(settingsPatches).toEqual([removalPatch("rev-done-row")]);

  // Open detail view for the remaining completed task and delete from there.
  await taskList.getByRole("button", { name: /Finished detail task/ }).click();
  const activity = page.getByRole("region", { name: "Task activity" });
  await expect.element(activity).toBeVisible();
  await expect
    .element(activity.getByRole("progressbar", { name: "Assignments" }))
    .toHaveAttribute("aria-valuenow", "1");
  await activity.getByText("Questions and answers · 2").click();
  await expect.element(activity.getByText("Sample A")).toBeVisible();
  await activity.getByRole("button", { name: "Reuse chat" }).click();
  await page.getByRole("menuitem", { name: "New task with this chat" }).click();
  await vi.waitFor(() =>
    expect(page.getByTestId("composer-editor").first().element().textContent).toContain(owner.id),
  );
  const discussion = activity.getByRole("article", { name: "Child discussion" });
  await vi.waitFor(() =>
    expect(discussion.element().textContent).toContain("Figures cross checked"),
  );
  await expect.element(discussion.getByText("Check the numbers")).not.toBeInTheDocument();
  await discussion.getByRole("button", { name: "Latest exchange" }).click();
  await expect.element(discussion.getByText("Check the numbers")).toBeVisible();
  await discussion.getByRole("button", { name: "Submit revision" }).click();
  await vi.waitFor(() =>
    expect(settingsPatches).toContainEqual({
      projectCoordinators: { [PROJECT_ID]: { taskSubmissions: { "r/test": "revision-one" } } },
    }),
  );
  await vi.waitFor(() =>
    expect(page.getByTestId("composer-editor").first().element().textContent).toContain("r/test"),
  );
  await activity.getByRole("button", { name: "Edit task brief" }).click();
  await activity.getByRole("textbox", { name: "Next step" }).fill("Review new controls");
  await activity.getByRole("button", { name: "Save brief" }).click();
  await vi.waitFor(() =>
    expect(settingsPatches).toContainEqual(
      expect.objectContaining({
        projectCoordinators: {
          [PROJECT_ID]: {
            taskBriefs: {
              "task:task-done-detail": expect.objectContaining({ next: "Review new controls" }),
            },
          },
        },
      }),
    ),
  );
  await activity.getByRole("button", { name: "Remove from task board", exact: true }).click();
  await expect.element(taskList).toBeVisible();
  await expect.element(taskList.getByText("Finished detail task")).not.toBeInTheDocument();
  expect(deletedRevisions.has("rev-done-detail")).toBe(true);
  expect(settingsPatches.at(-1)).toEqual(removalPatch("rev-done-detail"));
  expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
  await expect.element(taskList).toHaveFocus();

  await taskList.getByRole("button", { name: /Running task/ }).click();
  await expect.element(activity.getByRole("heading", { name: "Running task" })).toBeVisible();
  deletedRevisions.add("rev-active");
  await emitThreadEvent(main.id, {
    type: "run.updated",
    payload: { ...main.runs[0]!, status: "running", completedAt: null },
  });
  await expect.element(activity.getByText("This task is no longer available.")).toBeVisible();
  await activity.getByRole("button", { name: "Back to project tasks" }).click();
  await expect.element(taskList.getByText(/Tasks appear here/)).toBeVisible();
  await expect.element(taskList).toHaveFocus();
});

it.each(["en", "zh-CN"] as const)(
  "opens the failed worker's details without resending or displacing the parent (%s)",
  async (locale) => {
    await page.viewport(1440, 900);
    const zh = locale === "zh-CN";
    const main = threadWithHistory("parent-recovery-" + locale, 1);
    const seed = threadWithHistory("worker-recovery-" + locale, 2);
    const earlier = seed.items[1]!;
    const user = seed.items[2]!;
    const current = seed.items[3]!;
    if (
      earlier.type !== "assistant_message" ||
      user.type !== "user_message" ||
      current.type !== "assistant_message"
    )
      throw new Error("Expected two turns");
    const oldDelivery = "Previously delivered version";
    const code = "core_handoff_summary_unavailable";
    const failure = {
      class: "provider_error" as const,
      message: contextHandoffFailureMessage(code),
      code,
      retryable: null,
    };
    const child = {
      ...seed,
      workerOf: main.id,
      title: "Revision reviewer " + "A".repeat(80),
      runs: seed.runs.map((run, index) =>
        index === 1 ? { ...run, status: "failed" as const } : run,
      ),
      items: [
        seed.items[0]!,
        { ...earlier, text: oldDelivery },
        user,
        {
          id: current.id,
          threadId: current.threadId,
          runId: current.runId,
          nodeId: current.nodeId,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: current.ordinal,
          startedAt: current.startedAt,
          completedAt: current.completedAt,
          updatedAt: current.updatedAt,
          type: "error" as const,
          title: "Provider error",
          status: "failed" as const,
          failure,
        },
      ],
    };
    const peer = threadWithHistory("finished-peer-" + locale, 1);
    const at = "2026-01-01T10:00:00Z",
      later = "2026-01-01T11:00:00Z";
    const delivered = {
      id: NodeId.make("delivered"),
      driver: ProviderDriverKind.make("codex"),
      instanceId: ProviderInstanceId.make("codex"),
      title: child.title,
      threadId: child.id,
      environmentId: null,
      status: "completed" as const,
      detail: "",
      model: null,
    };
    const failed = { ...delivered, id: NodeId.make("revision"), status: "failed" as const };
    const done = { ...delivered, id: NodeId.make("done"), threadId: peer.id, title: peer.title };
    const absent = {
      ...failed,
      id: NodeId.make("absent"),
      threadId: null,
      title: "Unavailable worker",
    };
    const members = [delivered, failed, done, absent];
    const task: CoreProjectTask = {
      id: "task:revision",
      title: "Review the revised work",
      fileReview: { checked: 1, changes: [{ path: "release/keynotes.md", state: "changed" }] },
      number: 1,
      revision: failed.id,
      updatedAt: later,
      state: "attention",
      executing: false,
      members: [failed, done, absent],
      reply: null,
    };
    const activity: CoreTaskActivity = {
      taskId: task.id,
      title: task.title,
      number: 1,
      members,
      total: 25,
      usage: [
        {
          role: "boss",
          memberId: null,
          model: "writer",
          shared: true,
          inputTokens: 220,
          outputTokens: 20,
          turns: 1,
          incomplete: 0,
        },
        {
          role: "worker",
          memberId: failed.id,
          model: "builder",
          shared: false,
          inputTokens: 450,
          outputTokens: 11,
          turns: 1,
          incomplete: 0,
        },
      ],
      destinations: { delivery: 0, failed: 24, stopped: null },
      entries: [
        { id: "old-delivery", kind: "delivery", at, memberId: delivered.id, text: oldDelivery },
        ...Array.from({ length: 23 }, (_, i) => ({
          id: "progress-" + i,
          kind: "workerUpdate" as const,
          at,
          memberId: delivered.id,
          text: "Check " + i,
        })),
        {
          id: "later-refusal",
          kind: "failed",
          at: later,
          memberId: failed.id,
          text: zh ? "连接已中断，请稍后重试。" : "Connection interrupted.",
        },
      ],
    };
    using _environment = installFakeEnvironment([main, child, peer], {
      acceptCommands: true,
      projectOrganization: true,
      coreProjectTasks: true,
      projectRoots: { [PROJECT_ID]: main.id },
    });
    using _board = answerRpc("core.taskBoard", (input: CoreTaskBoardInput) =>
      Effect.succeed({
        open: [task],
        closed: [],
        closedTotal: 0,
        nextWakeAt: null,
        activity:
          input.activityTaskId === task.id
            ? {
                ...activity,
                entries: activity.entries.slice(
                  input.activityOffset ?? 0,
                  (input.activityOffset ?? 0) + 24,
                ),
              }
            : null,
      }),
    );
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      appLocale: locale,
      onboardingCompletedAt: "2026-01-01T00:00:00Z",
    });
    const hostRoute = `/${ENVIRONMENT_ID}/${main.id}`;
    const router = getRouter(createMemoryHistory({ initialEntries: [hostRoute] }));
    await router.load();
    // AppRoot alone does not install the appInit controller that restores panel focus.
    using _focus = { [Symbol.dispose]: startWorkspaceFocus(router) };
    await using screen = await render(<AppRoot router={router} />, { router: false });
    const boardName = zh ? "项目任务" : "Project tasks";
    const tabTo = async (target: Element, backwards = false) => {
      // Use the app's real tab sequence and fail rather than focusing a target directly.
      for (let n = 0; n < 80 && document.activeElement !== target; n++) {
        await userEvent.keyboard(backwards ? "{Shift>}{Tab}{/Shift}" : "{Tab}");
      }
      expect(document.activeElement).toBe(target);
    };
    const board = screen.getByRole("region", { name: boardName });
    const tasksToggle = screen.getByRole("button", { name: boardName, exact: true }).first();
    await expect.element(tasksToggle).toBeVisible();
    if (!board.query()) {
      await tabTo(tasksToggle.element());
      await userEvent.keyboard("{Enter}");
    }
    const row = board.getByRole("button", { name: new RegExp(task.title) });
    await expect.element(row).toBeVisible();
    await tabTo(row.element());
    await userEvent.keyboard("{Enter}");
    const journal = screen.getByRole("region", { name: zh ? "任务时间线" : "Task activity" });
    const removeLabel = zh ? "从任务板移除" : "Remove from task board";
    await expect
      .element(journal.getByRole("button", { name: removeLabel, exact: true }))
      .toHaveAttribute("title", removeLabel);
    const failureJump = journal.getByRole("button", {
      name: zh ? "定位失败记录" : "Show latest failure",
    });
    await tabTo(failureJump.element());
    await userEvent.keyboard("{Enter}");
    const incident = journal.getByRole("article", { name: zh ? "执行失败" : "Failed" });
    await expect.element(incident).toHaveFocus();
    await expect.element(incident).toBeVisible();
    expect(incident.element().closest("details")?.querySelectorAll("a")).toHaveLength(1);
    const jump = journal.getByRole("button", {
      name: zh ? "最近交付" : "Latest delivery",
    });
    await expect.element(jump).toBeVisible();
    await tabTo(jump.element());
    await userEvent.keyboard("{Enter}");
    await expect.element(journal.getByText(oldDelivery, { exact: true })).toBeVisible();
    const workers = journal.getByRole("list", { name: zh ? "执行对话" : "Execution chats" });
    const hint = zh ? "失败详情" : "Failure details";
    const failedLink = workers.getByRole("link", {
      name: new RegExp(hint + ".*Revision reviewer"),
    });
    await expect.element(failedLink).toBeVisible();
    expect(workers.getByRole("link", { name: new RegExp(hint) }).elements()).toHaveLength(1);
    await expect.element(workers.getByRole("link", { name: new RegExp(peer.title) })).toBeVisible();
    await expect.element(workers.getByText(absent.title, { exact: true })).toBeVisible();
    expect(workers.getByRole("link", { name: /Unavailable worker/ }).query()).toBeNull();
    const panel = journal.element() as HTMLElement;
    panel.style.maxWidth = "320px";
    await vi.waitFor(() => {
      const bounds = panel.getBoundingClientRect(),
        link = failedLink.element().getBoundingClientRect();
      expect(bounds.width).toBeLessThanOrEqual(321);
      expect(link.left).toBeGreaterThanOrEqual(bounds.left - 1);
      expect(link.right).toBeLessThanOrEqual(bounds.right + 1);
      expect(workers.element().scrollWidth).toBeLessThanOrEqual(workers.element().clientWidth + 1);
    });
    await tabTo(failedLink.element(), true);
    await userEvent.keyboard("{Enter}");
    const guidance = screen
      .getByText(zh ? /新开一个独立对话/ : /start a separate chat and restate/)
      .last();
    await expect.element(guidance).toBeVisible();
    expect(guidance.element().closest("[data-side-chat-pane]")).toHaveAttribute(
      "data-side-chat-pane",
      child.id,
    );
    await expect.element(screen.getByText(user.text, { exact: true })).toBeVisible();
    await expect.element(screen.getByText(main.id + ": question 0", { exact: true })).toBeVisible();
    expect(router.state.location.pathname).toBe(hostRoute);
    const closeChild = screen.getByRole("button", {
      name: zh ? "收起子对话" : "Close discussion",
      exact: true,
    });
    await expect.element(closeChild).toBeVisible();
    await tabTo(closeChild.element());
    await userEvent.keyboard("{Enter}");
    await expect.element(journal).toBeVisible();
    await expect.element(journal.getByText(task.title, { exact: true })).toBeVisible();
    await expect.element(guidance).not.toBeInTheDocument();
    await expect.element(jump).toBeVisible();
    await vi.waitFor(() => {
      const restored = document.activeElement;
      const taskTab =
        restored?.closest("[data-workspace-area=panel]") &&
        restored.matches('button[aria-current="page"]') &&
        restored.getAttribute("aria-label") === boardName;
      expect(journal.element().contains(restored) || Boolean(taskTab)).toBe(true);
    });
    await tabTo(jump.element());
    await userEvent.keyboard("{Enter}");
    const article = journal.getByText(oldDelivery, { exact: true }).element().closest("article");
    expect(document.activeElement).toBe(article);
    expect(router.state.location.pathname).toBe(hostRoute);
    const usage = journal.getByText("461 tokens", { exact: true });
    await usage.click();
    await expect.element(journal.getByRole("cell", { name: "450", exact: true })).toBeVisible();
    await expect.element(journal.getByText("release/keynotes.md", { exact: true })).toBeVisible();
    const editor = screen.getByRole("textbox");
    await editor.click();
    await userEvent.keyboard("Keep this draft.");
    await journal.getByRole("button", { name: zh ? "起草续办请求" : "Draft continuation" }).click();
    await vi.waitFor(() => {
      const draft = editor.element().textContent ?? "";
      expect(draft).toContain("Keep this draft.");
      expect(draft).toContain('projectTaskThreadId="revision"');
      expect(draft).toContain("release/keynotes.md");
      expect(draft.indexOf("Keep this draft.")).toBeLessThan(draft.indexOf("projectTaskThreadId"));
    });
    expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
  },
);

it("anchors a delivered relative artifact to the known producer checkout, never to a guessed parent", async () => {
  await page.viewport(1440, 900);
  const main = threadWithHistory("artifact-board", 1);
  const child = {
    ...threadWithHistory("artifact-builder", 1),
    workerOf: main.id,
    worktreePath: "/synthetic/worktrees/feature",
  };
  const attachedProject = ProjectId.make("artifact-peer-project");
  const peer = {
    ...threadWithHistory("artifact-peer", 1),
    workerOf: main.id,
    projectId: attachedProject,
  };
  const member = {
    id: NodeId.make("assignment"),
    title: child.title,
    driver: ProviderDriverKind.make("codex"),
    instanceId: ProviderInstanceId.make("codex"),
    environmentId: null,
    threadId: child.id,
    status: "completed" as const,
    detail: "",
    model: null,
  };
  const peerMember = {
    ...member,
    id: NodeId.make("peer-assignment"),
    title: peer.title,
    threadId: peer.id,
  };
  const missing = NodeId.make("unknown-assignment");
  const remote = {
    ...member,
    id: NodeId.make("remote-assignment"),
    environmentId: EnvironmentId.make("not-attached"),
    title: "Unknown remote",
  };
  const rel = "artifacts/report.txt",
    parentPath = "/workspace/render/" + rel,
    childPath = child.worktreePath + "/" + rel;
  const both = new Set([parentPath, childPath]);
  const explicit = "/synthetic/absolute/report-control.txt";
  const at = "2026-01-01T10:00:00Z";
  const task: CoreProjectTask = {
    id: "artifact-revision",
    title: "Worker artifacts",
    revision: member.id,
    number: 1,
    reply: null,
    updatedAt: at,
    state: "completed",
    executing: false,
    members: [member, peerMember, remote],
  };
  const entries: CoreTaskActivityEntry[] = [
    {
      id: "parent-link",
      kind: "managerUpdate",
      actorRole: "boss",
      memberId: null,
      at,
      text: `[parent](${rel})`,
    },
    {
      id: "child-delivery",
      kind: "delivery",
      actorRole: "worker",
      actorMemberId: member.id,
      memberId: member.id,
      at,
      text: `[relative](${rel}) and [absolute](${explicit})`,
    },
    {
      id: "peer-delivery",
      kind: "delivery",
      actorRole: "worker",
      actorMemberId: peerMember.id,
      memberId: peerMember.id,
      at,
      text: `[peer](${rel})`,
    },
    {
      id: "unknown-delivery",
      kind: "delivery",
      actorRole: "worker",
      actorMemberId: missing,
      memberId: null,
      at,
      text: `[unknown](${rel})`,
    },
    {
      id: "remote-delivery",
      kind: "delivery",
      actorRole: "worker",
      actorMemberId: remote.id,
      memberId: remote.id,
      at,
      text: `[remote](${rel})`,
    },
  ];
  using _environment = installFakeEnvironment([main, child, peer], {
    acceptCommands: true,
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
    extraProjects: [{ id: attachedProject, title: "artifact-peer-project", pinnedAt: null }],
  });
  using _board = answerRpc("core.taskBoard", (input: CoreTaskBoardInput) =>
    Effect.succeed({
      open: [],
      closed: [task],
      closedTotal: 1,
      nextWakeAt: null,
      activity:
        input.activityTaskId === task.id
          ? {
              taskId: task.id,
              title: task.title,
              number: 1,
              members: task.members.map((m) => ({ ...m, model: null })),
              entries,
              total: entries.length,
            }
          : null,
    }),
  );
  const reads: string[] = [];
  using _metadata = answerRpc("filesystem.getMetadata", ({ paths }: FilesystemGetMetadataInput) => {
    reads.push(...paths);
    return Effect.succeed({
      entries: paths.map((path) => (both.has(path) ? { kind: "file" as const } : null)),
    });
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    appLocale: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  const path = `/${ENVIRONMENT_ID}/${main.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const board = screen.getByRole("region", { name: "Project tasks" });
  if (!board.query())
    await screen.getByRole("button", { name: "Project tasks", exact: true }).first().click();
  await board.getByRole("button", { name: /Worker artifacts/ }).click();
  const journal = screen.getByRole("region", { name: "Task activity" });
  const card = (id: string) =>
    journal.element().querySelector<HTMLElement>(`[data-task-event-id="${id}"]`)!;
  await expect
    .poll(() =>
      card("child-delivery")?.querySelector("a[data-markdown-copy]")?.getAttribute("href"),
    )
    .toBe(childPath);
  const links = (id: string) =>
    Array.from(card(id).querySelectorAll(".chat-markdown a"), (a) => a.getAttribute("href"));
  expect(links("parent-link")).toContain(parentPath);
  expect(links("child-delivery")).toContain(explicit);
  expect(links("peer-delivery")).toContain("/workspace/artifact-peer-project/" + rel);
  for (const id of ["unknown-delivery", "remote-delivery"]) {
    expect(links(id)).toEqual([rel]); // Not a local file chip in the parent's workspace.
    expect(card(id).querySelector(".chat-markdown [data-slot=context-chip]")).toBeNull();
  }
  // File chips already request metadata for their icons. No unknown/remote delivery
  // may contribute a guessed parent lookup, and nothing opens until the user clicks.
  await vi.waitFor(() =>
    expect(reads.toSorted()).toEqual(
      [parentPath, childPath, explicit, "/workspace/artifact-peer-project/" + rel].toSorted(),
    ),
  );
  const panel = (id: typeof main.id) =>
    useRightPanelStore.getState().byThreadKey[scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, id))];
  expect(panel(child.id)?.activeSurfaceId).not.toBe("file:" + rel);
  const stage = card("child-delivery").closest("details")!;
  await page.elementLocator(stage.querySelector("summary")!).click();
  const literal = card("child-delivery").querySelector<HTMLAnchorElement>(
    `a[href="${childPath}"]`,
  )!;
  const beforeOpen = reads.length;
  await page.elementLocator(literal).click();
  await vi.waitFor(() => expect(panel(child.id)?.activeSurfaceId).toBe("file:" + rel));
  // A cached stat may satisfy the click; any fresh lookup must still target the child.
  expect(reads.slice(beforeOpen).every((path) => path === childPath)).toBe(true);
  expect(panel(main.id)?.activeSurfaceId).toBe("project:tasks");
  expect(router.state.location.pathname).toBe(path);
  expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
});

// Legacy public fixtures cover comments, receipt-linked summaries and causal branch geometry.
async function setupActivity(locale: "en" | "zh-CN" = "en") {
  await using resources = new AsyncDisposableStack();
  await page.viewport(1440, 900);
  const main = { ...threadWithHistory("task-list-main-" + locale, 1), title: "Task list main" };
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
    appLocale: locale,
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
                id: "instruction/focus-order",
                kind: "dispatch",
                actorRole: "boss",
                recipientRole: "worker",
                recipientMemberId: retry,
                memberId: retry,
                at: "2026-01-01T10:00:02.200Z",
                text: "请优先核对焦点顺序。",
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
                id: "input/user-followup",
                sourceThreadId: historical.id,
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
                      {
                        ...members[0]!,
                        id: firstRound,
                        status: "failed",
                        model: JSON.stringify(["local-route", "Local Model 35B"]),
                      },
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
  const boardName = locale === "en" ? "Project tasks" : "项目任务";
  if (!screen.getByRole("region", { name: boardName }).query()) {
    await screen.getByRole("button", { name: boardName, exact: true }).first().click();
  }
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

it("shows task requests and genuine deliveries without reviving discussion comment cards", async () => {
  await using fixture = await setupActivity();
  const { screen, tasks, first, second, main } = fixture;
  const mainEditor = screen.getByRole("textbox");
  const taskList = screen.getByRole("region", { name: "Project tasks" });
  await expect.element(taskList).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Project review" }))
    .not.toBeInTheDocument();
  for (const task of tasks) {
    if (task.state === "completed")
      await page.elementLocator(taskList.element().querySelectorAll("summary")[1]!).click();
    await taskList.getByRole("button", { name: new RegExp(task.title) }).click();
    const activity = screen.getByRole("region", { name: "Task activity" });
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
      const initialGoal = page.elementLocator(
        activity.element().querySelector('[data-round="measure-initial"] > summary')!,
      );
      const retryGoal = page.elementLocator(
        activity.element().querySelector('[data-round="measure-retry"] > summary')!,
      );
      const firstRound = page.elementLocator(initialGoal.element().parentElement!);
      const retry = page.elementLocator(retryGoal.element().parentElement!);
      await expect.element(initialGoal).toBeVisible();
      await expect.element(retryGoal).toBeVisible();
      expect(activity.element().querySelector("[data-user-comment]")).toBeNull();
      expect(activity.element().querySelector('[data-round="measure-comment"]')).toBeNull();
      for (const text of [
        "User comment",
        "Follow-up verification passed",
        "Comment delivery",
        "Main chat notified",
      ]) {
        await expect.element(activity.getByText(text, { exact: true })).not.toBeInTheDocument();
      }
      await expect.element(retry.getByText("artifacts/spec.md")).not.toBeInTheDocument();
      const graph = activity.element().querySelector<HTMLElement>("[data-task-journal-scroll]")!;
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
        for (const event of graph.querySelectorAll(
          "[data-task-event] > article, [data-user-comment]",
        )) {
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
                .closest("details")!
                .parentElement!.querySelector("[data-task-timeline-marker]")!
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
      expect(initialGoal.element().getBoundingClientRect().top).toBeLessThan(
        followup.getBoundingClientRect().top,
      );
      expect(followup.getBoundingClientRect().top).toBeLessThan(
        retryGoal.element().getBoundingClientRect().top,
      );
      expect(followup.closest("details")).toBeNull();
      expect(followup.closest("[data-task-event]")?.getAttribute("data-task-event")).toBe(
        "request",
      );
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
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
  await expect.element(screen.getByText(`${main.id}: question 0`, { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Close discussion", exact: true }).click();
  const journal = screen.getByRole("region", { name: "Task activity" });
  await expect
    .element(journal.getByRole("heading", { name: "Check the measurements" }))
    .toBeVisible();
  await screen
    .getByRole("list", { name: "Execution chats" })
    .getByRole("link", { name: new RegExp(second!.title) })
    .click();
  await expect
    .element(screen.getByText(`${second!.id}: question 0`, { exact: true }))
    .toBeVisible();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
});

it("shows recorded directions in Chinese without turning a main update into a child instruction", async () => {
  await using fixture = await setupActivity("zh-CN");
  const { screen, first } = fixture;
  const board = screen.getByRole("region", { name: "项目任务" });
  await board.getByRole("button", { name: /Check the measurements/ }).click();
  const journal = screen.getByRole("region", { name: "任务时间线" });
  for (const id of ["measure-initial", "measure-retry"]) {
    await page
      .elementLocator(journal.element().querySelector(`[data-round="${id}"] > summary`)!)
      .click();
  }
  const article = (id: string) =>
    page.elementLocator(journal.element().querySelector(`[data-task-event-id="${id}"] > article`)!);
  const participants = (id: string) =>
    ["sender", "recipient"].map(
      (side) => article(id).element().querySelector(`[data-task-${side}]`)?.textContent ?? null,
    );
  const initial = article("dispatch/measure-initial");
  await expect.element(initial).toHaveAccessibleName("分派任务");
  await expect.element(initial.getByRole("link", { name: new RegExp(first!.title) })).toBeVisible();
  await expect.element(initial.getByText("分派状态：失败")).toBeVisible();
  expect(initial.element().textContent).toContain("Local Model 35B");
  expect(initial.element().textContent).not.toContain("local-route");
  expect(initial.element().querySelector("time")?.dateTime).toBe(fixture.tasks[0]!.updatedAt);
  expect(participants("dispatch/measure-initial")).toEqual([
    expect.stringContaining("主对话"),
    expect.stringContaining(first!.title),
  ]);
  await expect.element(article("instruction/focus-order")).toHaveAccessibleName("补充指示");
  await expect
    .element(article("instruction/focus-order").getByText("请优先核对焦点顺序。"))
    .toBeVisible();
  expect(participants("instruction/focus-order")).toEqual([
    expect.stringContaining("主对话"),
    expect.stringContaining(first!.title),
  ]);
  expect(participants("retry-delivered")).toEqual([
    expect.stringContaining(first!.title),
    expect.stringContaining("主对话"),
  ]);
  expect(participants("input/user-followup")).toEqual([
    expect.stringContaining("你"),
    expect.stringContaining("主对话"),
  ]);
  await expect.element(article("initial-stage-update")).toHaveAccessibleName("工作记录");
  expect(participants("initial-stage-update")).toEqual([expect.stringContaining("主对话"), null]);
  expect(journal.getByRole("article", { name: "补充指示" }).elements()).toHaveLength(1);
  expect(journal.element().querySelector("[data-user-comment]")).toBeNull();
});
