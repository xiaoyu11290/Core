import "~/index.css";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useDiffPanelStore } from "~/diffPanelStore";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  TurnItemId,
  type CoreProjectTask,
  type CoreTaskBoardInput,
  type OrchestrationV2TurnItem,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { openCommandPalette } from "~/commandPaletteBus";
import { getRouter } from "~/router";
import { translateWebMessage } from "~/i18n/messages";
import {
  answerRpc,
  assistantItem,
  dispatchedCommands,
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  projectionOf,
  runningRun,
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

it("opens the main chat without a dashboard and keeps linked discussions and their drafts", async () => {
  await page.viewport(1440, 900);
  const main = { ...threadWithHistory("project-main", 1), title: "Research workspace" };
  const child = {
    ...threadWithHistory("project-review", 1),
    workerOf: main.id,
    title: "Review experiment results",
  };
  const second = { ...threadWithHistory("project-plan", 1), title: "Plan next experiment" };
  const activeThread = threadWithHistory("running-analysis", 0);
  const running = {
    ...activeThread,
    title: "Analyze results",
    runs: [runningRun(activeThread.id, "analysis-run", 1, "analysis-user")],
  };
  const notes = {
    ...threadWithHistory("project-side-notes", 1),
    title: "Working notes",
    sideChatOf: child.id,
  };
  const otherId = ProjectId.make("field-notes");
  const other = {
    ...threadWithHistory("notes-main", 0),
    title: "Field notebook",
    projectId: otherId,
  };
  const scratch = {
    ...threadWithHistory("quick-note", 1, {
      instanceId: ProviderInstanceId.make("codebuddy"),
      model: "hunyuan",
    }),
    projectId: ProjectId.make("scratch"),
    title: "Standalone chat",
  };
  const discard = {
    ...threadWithHistory("discard-note", 1),
    projectId: scratch.projectId,
    title: "Old standalone chat",
  };
  const newMain = {
    ...threadWithHistory("core-main:new-project", 1),
    projectId: ProjectId.make("new-project"),
    title: "New workspace main",
  };
  using _environment = installFakeEnvironment(
    [main, child, second, running, notes, other, scratch, discard, newMain],
    {
      acceptCommands: true,
      projectOrganization: true,
      projectRoots: { [PROJECT_ID]: main.id, [otherId]: other.id },
      newProjectsRoot: "/workspace/projects",
      extraProjects: [
        { id: otherId, title: "Field notes", pinnedAt: "2026-01-01T00:00:00.000Z" },
        { id: scratch.projectId, title: "scratch" },
        { id: newMain.projectId, title: "New workspace" },
      ],
    },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    confirmThreadDelete: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  using _projectFile = answerRpc(
    "projects.readFile",
    ({ relativePath }: { relativePath: string }) =>
      Effect.succeed({
        relativePath,
        contents: "",
        byteLength: 0,
        truncated: false,
        exists: false,
      }),
  );
  const openProject = vi.fn(({ projectId }: { projectId: ProjectId }) => {
    expect(projectId).toBe(newMain.projectId);
    return Effect.succeed(newMain.id);
  });
  using _scratch = answerRpc("projects.ensureScratch", () =>
    Effect.succeed({ projectId: scratch.projectId }),
  );
  using _open = answerRpc("core.openProject", openProject);
  const launch = vi.fn((input: OrchestrationV2ThreadLaunchInput) => {
    const thread = {
      ...threadWithHistory(input.threadId!, 0),
      projectId: input.projectId,
      title: input.title,
    };
    return Effect.succeed({
      threadId: thread.id,
      projection: projectionOf(thread),
      resumed: false,
      sequence: 1,
    });
  });
  using _launch = answerRpc("orchestration.launchThread", launch);
  const path = `/${ENVIRONMENT_ID}/${main.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const discussions = screen.getByRole("region", { name: "Discussions" });
  const left = screen.getByRole("navigation", { name: "render", exact: true });
  const header = left.getByRole("button", { name: "render", exact: true });
  const mainEditor = screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true });
  await expect.element(mainEditor).toBeVisible();
  const newChat = screen.getByRole("button", { name: "New chat", exact: true });
  const newProject = screen.getByRole("button", { name: "New project", exact: true });
  expect(newChat.element().nextElementSibling).toBe(newProject.element());
  await newProject.click();
  const create = page.getByRole("dialog").getByRole("button", { name: /^Create \(/ });
  await expect.element(create).toBeDisabled();
  await page.getByRole("dialog").getByRole("combobox").fill("voxel-town");
  await expect.element(create).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(mainEditor).toBeVisible();
  const busy = left
    .getByRole("button", { name: /Analyze results/ })
    .getByRole("img", { name: /working/i });
  await expect.element(busy).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Explore project files" }))
    .not.toBeInTheDocument();
  await expect.element(header).toHaveAttribute("aria-current", "page");
  await expect.element(left.getByText(main.title, { exact: true })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Discussions", exact: true }).click();
  await expect.element(discussions).toBeVisible();
  await expect
    .element(discussions.getByRole("button", { name: "Filter discussions" }))
    .not.toBeInTheDocument();
  const working = discussions.getByRole("button", { name: /In progress.*0/ });
  await working.click();
  await expect.element(working).toHaveAttribute("aria-expanded", "false");
  expect(
    left
      .getByText(second.title, { exact: true })
      .element()
      .closest("[data-thread-item]")
      ?.querySelector("[data-chat-model]")
      ?.getAttribute("data-chat-model"),
  ).toBe("codex");
  await expect.element(left.getByText(child.title)).not.toBeInTheDocument();
  await expect.element(left.getByText(notes.title)).not.toBeInTheDocument();
  await expect.element(discussions.getByText(second.title)).not.toBeInTheDocument();
  await mainEditor.fill("Keep this draft");
  await discussions.getByRole("link", { name: child.title, exact: true }).click();
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true }))
    .toBeVisible();
  await expect.element(mainEditor).toHaveTextContent("Keep this draft");
  await left.getByText(second.title, { exact: true }).click();
  const planEditor = screen.getByRole("textbox", { name: `Message ${second.title}`, exact: true });
  await expect.element(planEditor).toBeVisible();
  await planEditor.fill("Keep the plan");
  await expect.element(header).not.toHaveAttribute("aria-current");
  const collapse = left.getByRole("button", { name: "Collapse render" });
  await collapse.click();
  await expect.element(planEditor).toBeVisible();
  await header.click();
  await expect.element(left.getByText(second.title)).not.toBeInTheDocument();
  await expect.element(mainEditor).toHaveTextContent("Keep this draft");
  const otherProject = screen.getByRole("navigation", { name: "Field notes" });
  const mutate = vi.fn(() => Effect.never);
  using _unpin = answerRpc("projects.mutate", mutate);
  await left.getByRole("button", { name: "Project actions" }).click();
  await expect
    .element(page.getByRole("menuitem", { name: "Pin project", exact: true }))
    .toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await otherProject.getByRole("button", { name: "Unpin Field notes", exact: true }).click();
  await expect.poll(() => mutate.mock.calls.length).toBe(1);
  expect(mutate).toHaveBeenCalledWith(
    expect.objectContaining({ projectId: otherId, pinned: false }),
  );
  expect(router.state.location.pathname).toBe(path);
  const otherHeader = otherProject.getByRole("button", { name: "Field notes", exact: true });
  otherHeader.element().focus();
  await userEvent.keyboard("{Enter}");
  const emptyEditor = screen.getByRole("textbox", { name: `Message ${other.title}`, exact: true });
  await expect.element(emptyEditor).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Field notes" })).toBeVisible();
  await emptyEditor.fill("My draft.");
  await screen.getByRole("button", { name: "Explore project files" }).click();
  await expect
    .element(emptyEditor)
    .toHaveTextContent(`My draft. ${translateWebMessage("en", "coreWelcome.readPrompt")}`);
  await expect.element(emptyEditor).toHaveFocus();
  const firstMessages = () =>
    dispatchedCommands().filter(
      (command) => command.type === "message.dispatch" && command.threadId === other.id,
    );
  expect(firstMessages()).toHaveLength(0);
  await userEvent.keyboard("{Enter}");
  await expect.poll(firstMessages).toHaveLength(1);
  await expect
    .element(screen.getByRole("heading", { name: "Field notes" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "New chat", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toMatch(/draft/);
  await expect
    .element(page.getByText("What should we build in Field notes?", { exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByText("Add project script", { exact: true }))
    .not.toBeInTheDocument();
  const destination = page.getByRole("combobox", { name: "Choose a project" });
  await expect.element(destination).toHaveTextContent("Field notes");
  const draftEditor = page.getByRole("textbox", { name: /message/i }).last();
  await draftEditor.fill("Keep my question");
  await destination.click();
  await page.getByRole("option", { name: "No project", exact: true }).click();
  await expect.element(destination).toHaveTextContent("No project");
  await expect.element(draftEditor).toHaveTextContent("Keep my question");
  await destination.click();
  await page.getByRole("option", { name: /Field notes/i }).click();
  await expect.element(destination).toHaveTextContent("Field notes");
  await destination.click();
  await page.getByRole("option", { name: "No project", exact: true }).click();
  await expect.element(destination).toHaveTextContent("No project");
  draftEditor.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => launch.mock.calls.map(([input]) => [input.projectId, input.initialMessage?.text]))
    .toContainEqual([scratch.projectId, "Keep my question"]);
  await left.getByRole("button", { name: "Expand render" }).click();
  await left.getByText(second.title, { exact: true }).click();
  await expect.element(planEditor).toHaveTextContent("Keep the plan");
  const standaloneGroup = screen.getByRole("navigation", { name: "Conversations" });
  expect(
    standaloneGroup
      .getByText(scratch.title, { exact: true })
      .element()
      .closest("[data-thread-item]")
      ?.querySelector("[data-chat-model]")
      ?.getAttribute("data-chat-model"),
  ).toBe("codebuddy");
  const actions = standaloneGroup.getByRole("button", {
    name: "Thread actions for Standalone chat",
  });
  actions.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("menuitem", { name: "Archive thread", exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Archive thread", exact: true }).click();
  await expect
    .poll(() =>
      dispatchedCommands().some(
        (command) => command.type === "thread.archive" && command.threadId === scratch.id,
      ),
    )
    .toBe(true);
  await standaloneGroup
    .getByRole("button", { name: "Thread actions for Old standalone chat" })
    .click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect
    .poll(() => dispatchedCommands().map((c) => [c.type, "threadId" in c ? c.threadId : ""]))
    .toContainEqual(["thread.delete", discard.id]);
  await standaloneGroup.getByRole("button", { name: "Collapse Conversations" }).click();
  await expect.element(standaloneGroup.getByText(scratch.title)).not.toBeInTheDocument();
  await expect.element(planEditor).toBeVisible();
  expect(openProject).not.toHaveBeenCalled();
  const unbound = screen.getByRole("navigation", { name: "New workspace" });
  await expect.element(unbound.getByText(newMain.title, { exact: true })).not.toBeInTheDocument();
  await expect
    .element(unbound.getByRole("button", { name: /(?:Expand|Collapse) New workspace/ }))
    .not.toBeInTheDocument();
  await unbound.getByRole("button", { name: "New workspace", exact: true }).click();
  await expect
    .poll(() => router.state.location.pathname)
    .toBe(`/${ENVIRONMENT_ID}/${encodeURIComponent(newMain.id)}`);
  await expect
    .element(unbound.getByRole("button", { name: "New workspace", exact: true }))
    .toHaveAttribute("aria-current", "page");
  expect(openProject).toHaveBeenCalledTimes(1);
  openCommandPalette({});
  await page.getByRole("option", { name: /^New chat/ }).click();
  await expect.element(destination).toHaveTextContent("New workspace");
  await left.getByRole("button", { name: "New thread in render", exact: true }).click();
  await expect.element(destination).toHaveTextContent("render");
  await draftEditor.fill("My separate project conversation");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => launch.mock.calls.map(([input]) => input))
    .toContainEqual(
      expect.objectContaining({
        projectId: PROJECT_ID,
        initialMessage: expect.objectContaining({ text: "My separate project conversation" }),
      }),
    );
  expect(launch.mock.calls.at(-1)![0].threadId).not.toBe(main.id);
  expect(openProject).toHaveBeenCalledTimes(1);
});

it("shows the dispatch and legacy completion as sentences linking to the worker", async () => {
  await page.viewport(1440, 900);
  const worker = threadWithHistory("model-studio", 1);
  const run = worker.runs[0]!;
  const child = {
    ...worker,
    messages: [
      {
        id: MessageId.make("model-studio-assistant-0"),
        threadId: worker.id,
        runId: run.id,
        nodeId: null,
        createdBy: "agent" as const,
        creationSource: "provider" as const,
        role: "assistant" as const,
        text: "The model is ready",
        streaming: false,
        attachments: [],
        createdAt: run.completedAt!,
        updatedAt: run.completedAt!,
      },
    ],
    checkpoints: [
      {
        id: CheckpointId.make("worker-checkpoint"),
        threadId: worker.id,
        scopeId: CheckpointScopeId.make("worker-scope"),
        runId: run.id,
        nodeId: NodeId.make("worker-node"),
        parentCheckpointId: null,
        ordinalWithinScope: 1,
        appRunOrdinal: 1,
        ref: CheckpointRef.make("refs/checkpoints/worker"),
        status: "ready" as const,
        files: [{ path: "rotation.ts", kind: "modified", additions: 2, deletions: 1 }],
        capturedAt: run.completedAt!,
      },
    ],
  };
  const original = threadWithHistory("workspace-main", 2);
  const dispatch = original.runs[0]!.id;
  const wake = original.runs[1]!.id;
  const aside = assistantItem(
    original.id,
    dispatch,
    "routing",
    1,
    "Private model selection and quota",
  );
  const taskId = NodeId.make("make-model");
  const task: OrchestrationV2TurnItem = {
    ...aside,
    id: TurnItemId.make("assignment"),
    ordinal: 2,
    type: "subagent",
    origin: "app_owned",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    subagentId: taskId,
    childThreadId: child.id,
    title: child.title,
    prompt: "Dispatch: The **model** is taking shape in [[worker]].\nPrivate handoff",
    result: "Internal worker report with a list of changed files",
  };
  const notice: OrchestrationV2TurnItem = {
    ...aside,
    id: TurnItemId.make("wake"),
    ordinal: 3,
    runId: wake,
    type: "notification",
    outcome: "completed",
    source: { kind: "delegated_task", taskIds: [taskId], childThreadId: child.id },
    summary: "Internal completion receipt",
  };
  const main = {
    ...original,
    items: [
      original.items[0]!,
      aside,
      task,
      {
        ...task,
        id: TurnItemId.make("legacy-link"),
        subagentId: NodeId.make("legacy"),
        prompt: "",
      },
      notice,
      {
        ...assistantItem(
          original.id,
          wake,
          "done",
          4,
          "The interactive model is ready to rotate.\n\nImplementation and file changes from the old client",
        ),
        completedAt: DateTime.add(original.items[0]!.updatedAt, { minutes: 26, seconds: 59 }),
        updatedAt: DateTime.add(original.items[0]!.updatedAt, { minutes: 26, seconds: 59 }),
      },
    ],
  };
  using _environment = installFakeEnvironment([main, child], {
    projectRoots: { [PROJECT_ID]: main.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  await expect
    .element(screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText("model", { exact: true })).toBeVisible();
  expect(screen.getByText("model", { exact: true }).element().tagName).toBe("STRONG");
  await expect.element(screen.getByText(/The interactive model is ready to rotate/)).toBeVisible();
  const links = screen.getByRole("link", { name: /Thread model-studio.*Completed/i });
  await expect.element(links.nth(1)).toBeVisible();
  expect(links.elements()).toHaveLength(2);
  await expect.element(screen.getByText("Worked for 26m 59s")).toBeVisible();
  for (const hidden of [
    "Private model selection",
    "Internal worker report",
    "Internal completion receipt",
    "Implementation and file changes",
  ]) {
    expect(screen.container.textContent).not.toContain(hidden);
  }
  const mainEditor = screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true });
  await mainEditor.fill("Keep my draft");
  for (const index of [0, 1]) {
    await links.nth(index).click();
    const editor = screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true });
    await expect.element(editor).toBeVisible();
    expect(
      editor.element().closest("[data-side-chat-pane]")?.getAttribute("data-side-chat-pane"),
    ).toBe(child.id);
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
    await expect.element(mainEditor).toHaveTextContent("Keep my draft");
  }
  await expect
    .element(screen.getByRole("button", { name: child.title + " · Completed", exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Worker tools", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "Thread details" }).click();
  const resources = page.getByRole("dialog").getByRole("button", { name: "Project resources" });
  await expect.element(resources).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  const diff = screen.getByRole("button", { name: "Open diff", exact: true });
  await expect.element(diff).toBeVisible();
  expect(diff.element().closest("[data-side-chat-pane]")?.getAttribute("data-side-chat-pane")).toBe(
    child.id,
  );
  await diff.click();
  await expect.element(screen.getByRole("button", { name: /Diff scope/i })).toBeVisible();
  expect(
    useDiffPanelStore.getState().byThreadKey[
      scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: child.id })
    ],
  ).toMatchObject({ kind: "turn", turnId: run.id, filePath: "rotation.ts" });
  await expect.element(mainEditor).toHaveTextContent("Keep my draft");
});
