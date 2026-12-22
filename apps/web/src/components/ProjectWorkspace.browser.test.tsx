import "~/index.css";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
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
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import { applyThemeCss } from "~/themeCss";
import "~/components/ChatView";
import { __setClientSettingsForTests, persistClientSettingsPatch } from "~/hooks/useSettings";
import { openCommandPalette } from "~/commandPaletteBus";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useUiStateStore } from "~/uiStateStore";
import { getRouter } from "~/router";
import {
  answerRpc,
  assistantItem,
  dispatchedCommands,
  emitThreadEvent,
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

async function openWorkspace() {
  await using stack = new AsyncDisposableStack();
  const previousExpansion = useUiStateStore.getState().projectExpandedById;
  stack.use({
    [Symbol.dispose]: () => useUiStateStore.setState({ projectExpandedById: previousExpansion }),
  });
  useUiStateStore.setState({ projectExpandedById: {} });
  await page.viewport(1440, 900);
  const main = { ...threadWithHistory(`core-main:${PROJECT_ID}`, 1), title: "Research workspace" };
  const child = {
    ...threadWithHistory("project-review", 1),
    workerOf: main.id,
    title: "Review experiment results",
  };
  const second = { ...threadWithHistory("project-plan", 1), title: "Plan next run" };
  const activeThread = threadWithHistory("running-analysis", 0);
  const running = {
    ...activeThread,
    title: "Analyze results from the latest experiment",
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
  stack.use(
    installFakeEnvironment(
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
    ),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    confirmThreadDelete: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  stack.use(
    answerRpc("projects.readFile", ({ relativePath }: { relativePath: string }) =>
      Effect.succeed({
        relativePath,
        contents: "",
        byteLength: 0,
        truncated: false,
        exists: false,
      }),
    ),
  );
  const openProject = vi.fn(({ projectId }: { projectId: ProjectId }) => {
    expect(projectId).toBe(newMain.projectId);
    return Effect.succeed(newMain.id);
  });
  stack.use(
    answerRpc("projects.ensureScratch", () => Effect.succeed({ projectId: scratch.projectId })),
  );
  stack.use(answerRpc("core.openProject", openProject));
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
  stack.use(answerRpc("orchestration.launchThread", launch));
  const path = `/${ENVIRONMENT_ID}/${encodeURIComponent(main.id)}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  // AppRoot mounts its own router.
  const screen = stack.use(await render(<AppRoot router={router} />, { router: false }));
  const environment = stack.move();
  return {
    screen,
    main,
    child,
    second,
    running,
    notes,
    other,
    otherId,
    scratch,
    discard,
    newMain,
    openProject,
    launch,
    path,
    router,
    [Symbol.asyncDispose]: () => environment.disposeAsync(),
  };
}

it("opens the main chat without a dashboard and keeps linked discussions and their drafts", async () => {
  await using workspace = await openWorkspace();
  const { screen, main, child, second, running, notes, router } = workspace;
  const discussions = screen.getByRole("region", { name: "Discussions" });
  const left = screen.getByRole("navigation", { name: "render", exact: true });
  const header = left.getByRole("button", { name: "render", exact: true });
  const mainEditor = screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true });
  await expect.element(mainEditor).toBeVisible();
  await expect.element(header).toHaveAttribute("aria-current", "page");
  const expand = left.getByRole("button", { name: "Expand render" });
  await expect.element(expand).toHaveAttribute("aria-expanded", "false");
  await expand.click();
  await expect.element(mainEditor).toBeVisible();
  const newChat = screen.getByRole("button", { name: "New chat", exact: true });
  const newProject = screen.getByRole("button", { name: "New project", exact: true });
  expect(newChat.element().nextElementSibling).toBe(newProject.element());
  await newProject.click();
  const create = page
    .getByRole("dialog")
    .getByRole("button", { name: "Create project", exact: true });
  const projectName = page.getByRole("textbox", { name: "Project name" });
  await create.click();
  await expect.element(projectName).toBeInvalid();
  await projectName.fill("voxel-town");
  await expect.element(create).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(mainEditor).toBeVisible();
  const busy = left
    .getByRole("button", { name: /Analyze results/ })
    .getByRole("img", { name: /working/i });
  await expect.element(busy).toBeVisible();
  const ring = busy.element();
  await vi.waitFor(() => {
    const style = getComputedStyle(ring);
    expect(style.animationName).toBe("spin");
    expect(style.animationIterationCount).toBe("infinite");
    expect(style.animationPlayState).toBe("running");
  });
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
    await page.screenshot({ path: "node_modules/.cache/task-timeline/sidebar-running.png" });
  await persistClientSettingsPatch({ motionMode: "power-saver" });
  await vi.waitFor(() => expect(getComputedStyle(ring).animationName).toBe("none"));
  expect(ring.getAnimations()).toHaveLength(0);
  await persistClientSettingsPatch({ motionMode: "performance" });
  await vi.waitFor(() => expect(getComputedStyle(ring).animationPlayState).toBe("running"));
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  try {
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(getComputedStyle(ring).animationName).toBe("none"));
    expect(ring.getAnimations()).toHaveLength(0);
  } finally {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  }
  await vi.waitFor(() => expect(ring.getAnimations()[0]?.playState).toBe("running"));

  const idle = left.getByRole("button", { name: new RegExp(`^${second.title},`) });
  const idleTitle = idle.getByText(second.title, { exact: true }).element();
  const archive = idle.getByRole("button", { name: "Archive thread", exact: true }).element();
  const more = idle.getByRole("button", { name: `Thread actions for ${second.title}` }).element();
  const layout = () => {
    const row = idle.element().getBoundingClientRect();
    return [idleTitle, archive, more].map((element) => {
      const rect = element.getBoundingClientRect();
      return [rect.left - row.left, rect.top - row.top, rect.width, rect.height];
    });
  };
  const initial = layout();
  expect(getComputedStyle(idleTitle).maskImage).toBe("none");
  expect(idleTitle.scrollWidth).toBeLessThanOrEqual(idleTitle.clientWidth);
  const archiveBox = archive.getBoundingClientRect();
  const moreBox = more.getBoundingClientRect();
  expect(archiveBox.width).toBe(24);
  expect(moreBox.width).toBe(24);
  expect(more.parentElement!.getBoundingClientRect().width).toBe(48);
  expect(archiveBox.right).toBeCloseTo(moreBox.left, 1);
  expect(archiveBox.left - idleTitle.getBoundingClientRect().right).toBeGreaterThanOrEqual(7);
  await idle.hover();
  expect(layout()).toEqual(initial);
  (idle.element() as HTMLElement).focus();
  for (const button of [archive, more]) {
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(button);
    expect(layout()).toEqual(initial);
  }
  const longRow = left.getByRole("button", { name: new RegExp(`^${running.title},`) });
  const longTitle = longRow.getByText(running.title, { exact: true }).element();
  expect(longTitle.scrollWidth).toBeGreaterThan(longTitle.clientWidth);
  expect(getComputedStyle(longTitle).textOverflow).toBe("ellipsis");
  expect(getComputedStyle(longTitle).maskImage).toBe("none");
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement).toBe(longRow.element());
  await expect
    .poll(
      () => {
        const popup = document.querySelector<HTMLElement>('[data-slot="tooltip-popup"]');
        return Boolean(popup?.checkVisibility() && popup.textContent?.includes(running.title));
      },
      { timeout: 2500 },
    )
    .toBe(true);
  await expect.element(busy).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect
    .element(screen.getByRole("button", { name: "Explore project files" }))
    .not.toBeInTheDocument();
  const home = left.getByRole("button", { name: "Main chat", exact: true });
  await expect.element(home).toHaveAttribute("aria-current", "page");
  await expect.element(header).not.toHaveAttribute("aria-current");
  expect(left.element().querySelector("[data-project-children] > li:first-child button")).toBe(
    home.element(),
  );
  await expect.element(left.getByText(main.title, { exact: true })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Discussions", exact: true }).click();
  await expect.element(discussions).toBeVisible();
  await expect
    .element(discussions.getByRole("button", { name: "Filter discussions" }))
    .not.toBeInTheDocument();
  const working = discussions.getByRole("button", { name: /In progress.*0/ });
  await working.click();
  await expect.element(working).toHaveAttribute("aria-expanded", "false");
  const projectBar = page.getByTestId("workspace-navigation");
  await projectBar.getByRole("button", { name: "Files", exact: true }).click();
  await expect.element(screen.getByRole("region", { name: "Source files" })).toBeVisible();
  await projectBar.getByRole("button", { name: "Discussions", exact: true }).click();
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
  await page.viewport(820, 760);
  const panelToggle = screen
    .getByRole("button", { name: "Toggle right panel", exact: true })
    .first();
  await expect.element(panelToggle).toHaveAttribute("aria-pressed", "false");
  await expect.element(mainEditor).toBeVisible();
  await panelToggle.click();
  await expect.element(page.getByRole("dialog", { name: "Workspace panel" })).toBeVisible();
  await page.viewport(1440, 900);
  await expect.element(discussions).toBeVisible();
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
  const directoryActions = left.getByRole("button", { name: "Project actions" });
  // An existing theme can still target the project glyph without changing its title.
  const glyph = header.element().querySelector('[data-slot="project-monogram"] > svg');
  expect(glyph).toBeInstanceOf(SVGSVGElement);
  expect(glyph?.querySelector("path")).not.toBeNull();
  try {
    applyThemeCss('[data-slot="project-monogram"] > svg { stroke: rgb(13, 47, 83); }');
    expect(getComputedStyle(glyph!).stroke).toBe("rgb(13, 47, 83)");
  } finally {
    applyThemeCss(undefined);
  }
  const headerWidth = header.element().getBoundingClientRect().width;
  await header.hover();
  expect(header.element().getBoundingClientRect().width).toBeCloseTo(headerWidth, 1);
  expect(directoryActions.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(
    header.element().getBoundingClientRect().right - 1,
  );
  const draftIds = () => Object.keys(useComposerDraftStore.getState().draftThreadsByThreadKey);
  const initialDrafts = draftIds();
  const session = cdp();
  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  try {
    const chevron = collapse.element().querySelector("[data-directory-chevron]")!;
    // The global reduced-motion reset retains a 0.01ms transition so end events still fire.
    expect(Number.parseFloat(getComputedStyle(chevron).transitionDuration)).toBeLessThan(0.001);
    // The first real project replaces the old shelf. Keyboard navigation must still be
    // attached to the directory, and expanding a project must not open its main chat.
    const originalThread = router.state.location.pathname;
    const projectButton = header.element() as HTMLElement;
    projectButton.focus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(expand, { timeout: 2500 }).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(collapse).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(home.element());
    expect((document.activeElement as HTMLElement).dataset.sidebarParent).toBe(
      projectButton.dataset.sidebarRow,
    );
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(projectButton);
    expect(router.state.location.pathname).toBe(originalThread);
    await home.click();
    await expect.element(mainEditor).toHaveTextContent("Keep this draft");
    expect(draftIds()).toEqual(initialDrafts);
    expect(workspace.openProject).not.toHaveBeenCalled();
    expect(workspace.launch).not.toHaveBeenCalled();
    await idle.click();
    (collapse.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(expand).toHaveAttribute("aria-expanded", "false");
  } finally {
    await session.send("Emulation.setEmulatedMedia", { features: [] });
  }
  await expect.element(planEditor).toBeVisible();
  await userEvent.click(
    header.element().querySelector<HTMLElement>('[data-slot="project-monogram"]')!,
  );
  await expect.poll(() => router.state.location.pathname).toBe(workspace.path);
  await expect.element(expand).toHaveAttribute("aria-expanded", "false");
  await expect.element(left.getByText(second.title)).not.toBeInTheDocument();
  await expect.element(mainEditor).toHaveTextContent("Keep this draft");
  await expect.element(header).toHaveAttribute("aria-current", "page");
  expect(draftIds()).toEqual(initialDrafts);
  expect(workspace.launch).not.toHaveBeenCalled();
  expect(workspace.openProject).not.toHaveBeenCalled();
});

it("moves the main selection to the first row and keeps the folder open on title clicks", async () => {
  await using workspace = await openWorkspace();
  const { screen, second, router, path } = workspace;
  const left = screen.getByRole("navigation", { name: "render", exact: true });
  const header = left.getByRole("button", { name: "render", exact: true });
  const home = left.getByRole("button", { name: "Main chat", exact: true });
  await expect.element(header).toHaveAttribute("aria-current", "page");
  const heading = header.element().closest("[data-project-heading]")!;
  expect(heading.classList.contains("core-directory-selected")).toBe(true);
  await left.getByRole("button", { name: "Expand render" }).click();
  await expect.element(home).toHaveAttribute("aria-current", "page");
  expect(heading.classList.contains("core-directory-selected")).toBe(false);
  expect(home.element().classList.contains("core-directory-selected")).toBe(true);
  await left.getByText(second.title, { exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`);
  await header.getByText("render", { exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe(path);
  await expect.element(home).toHaveAttribute("aria-current", "page");
  await expect.element(left.getByRole("button", { name: "Collapse render" })).toBeVisible();
  expect(workspace.launch).not.toHaveBeenCalled();
  expect(workspace.openProject).not.toHaveBeenCalled();
});

it("keeps the draft and destination separate across project and standalone chat actions", async () => {
  await using workspace = await openWorkspace();
  const {
    screen,
    main,
    second,
    other,
    otherId,
    scratch,
    discard,
    newMain,
    openProject,
    launch,
    path,
    router,
  } = workspace;
  const left = screen.getByRole("navigation", { name: "render", exact: true });
  await left.getByRole("button", { name: "Expand render" }).click();
  await left.getByText(second.title, { exact: true }).click();
  const planEditor = screen.getByRole("textbox", { name: "Message " + second.title, exact: true });
  await planEditor.fill("Keep the plan");
  await left.getByRole("button", { name: "Collapse render" }).click();
  await left.getByRole("button", { name: "render", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe(path);
  const otherProject = screen.getByRole("navigation", { name: "Field notes" });
  const mutate = vi.fn(() => Effect.never);
  using _unpin = answerRpc("projects.mutate", mutate);
  await left.getByRole("button", { name: "Project actions" }).click();
  await expect.element(page.getByRole("button", { name: "Pin render", exact: true })).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await otherProject.getByRole("button", { name: "Field notes", exact: true }).hover();
  await otherProject.getByRole("button", { name: "Project actions", exact: true }).hover();
  await expect
    .element(page.getByRole("button", { name: "Edit project", exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "Unpin Field notes", exact: true }).click();
  await userEvent.keyboard("{Escape}");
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
  await expect
    .element(screen.getByRole("heading", { name: /^Good (morning|afternoon|evening)$/ }))
    .toBeVisible();
  await emptyEditor.fill("My draft.");
  await expect.element(emptyEditor).toHaveTextContent("My draft.");
  const firstMessages = () =>
    dispatchedCommands().filter(
      (command) => command.type === "message.dispatch" && command.threadId === other.id,
    );
  expect(firstMessages()).toHaveLength(0);
  await userEvent.keyboard("{Enter}");
  await expect.poll(firstMessages).toHaveLength(1);
  await expect
    .element(screen.getByRole("heading", { name: /^Good (morning|afternoon|evening)$/ }))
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
  await expect.element(standaloneGroup.getByText("Main chat")).not.toBeInTheDocument();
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
  const mainEntry = unbound.getByRole("button", { name: "Main chat", exact: true });
  await expect.element(mainEntry).not.toBeInTheDocument();
  await unbound.getByRole("button", { name: "Expand New workspace" }).click();
  expect(openProject).not.toHaveBeenCalled();
  await mainEntry.click();
  await expect
    .poll(() => router.state.location.pathname)
    .toBe(`/${ENVIRONMENT_ID}/${encodeURIComponent(newMain.id)}`);
  await expect.element(mainEntry).toHaveAttribute("aria-current", "page");
  expect(openProject).toHaveBeenCalledTimes(1);
  openCommandPalette({});
  await page.getByRole("option", { name: /^New chat/ }).click();
  await expect.element(destination).toHaveTextContent("New workspace");
  await left.getByRole("button", { name: "Collapse render" }).click();
  await left.getByRole("button", { name: "New thread in render", exact: true }).click();
  await expect.element(left.getByRole("button", { name: "Collapse render" })).toBeVisible();
  await expect.element(destination).toHaveTextContent("render");
  await draftEditor.fill("My separate project conversation");
  expect(left.element().querySelector("[data-project-children] > li:first-child button")).toBe(
    left.getByRole("button", { name: "Main chat", exact: true }).element(),
  );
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

it("updates one dispatch pill in place across replay, retries and live status changes", async () => {
  await page.viewport(1280, 800);
  const main = threadWithHistory("dispatch-main", 1);
  const child = {
    ...threadWithHistory("migration", 1),
    title: "2080Ti 比赛资料迁移至 3090 与校验",
  };
  type Task = Extract<OrchestrationV2TurnItem, { type: "subagent" }>;
  const attempt = (ordinal: number, status: Task["status"]): Task => ({
    ...assistantItem(main.id, main.runs[0]!.id, `attempt-${ordinal}`, ordinal, ""),
    type: "subagent",
    origin: "app_owned",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    subagentId: NodeId.make(`worker-${ordinal}`),
    childThreadId: child.id,
    title: child.title,
    status,
    prompt: ordinal === 1 ? "Dispatch: [[worker]] verify the files." : "",
    result: null,
  });
  const running = attempt(3, "running");
  using _env = installFakeEnvironment(
    [
      {
        ...main,
        items: [main.items[0]!, attempt(1, "failed"), attempt(2, "interrupted"), running],
      },
      child,
    ],
    { projectRoots: { [PROJECT_ID]: main.id } },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    motionMode: "performance",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  await expect.element(screen.getByText("verify the files.")).toBeVisible();
  const pills = () =>
    screen.container.querySelectorAll(".core-project-dispatch .project-chat-thread-link");
  const pill = pills()[0]!;
  const check = async (status: string, label: string, icon: string) => {
    await vi.waitFor(() => {
      expect(pills()).toHaveLength(1);
      expect(pills()[0]).toBe(pill);
      expect(pill).toHaveAccessibleName(`${child.title} ${label}`);
      expect(
        pill.querySelector(`[data-worker-status="${status}"] svg.lucide-circle-${icon}`),
      ).toBeVisible();
    });
    if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
      await page.screenshot({ path: `node_modules/.cache/task-timeline/dispatch-${status}.png` });
    return [
      getComputedStyle(pill.querySelector("[data-worker-status]")!).color,
      getComputedStyle(pill).borderColor,
    ];
  };
  const active = await check("running", "In progress", "dashed");
  const ring = pill.querySelector("[data-worker-status] svg")!;
  await vi.waitFor(() => {
    expect(getComputedStyle(ring).animationName).toBe("spin");
    expect(ring.getAnimations()[0]?.playState).toBe("running");
  });
  await persistClientSettingsPatch({ motionMode: "power-saver" });
  await vi.waitFor(() => expect(ring.getAnimations()).toHaveLength(0));
  await persistClientSettingsPatch({ motionMode: "performance" });
  await vi.waitFor(() => expect(ring.getAnimations()[0]?.playState).toBe("running"));
  const update = (payload: Task) =>
    emitThreadEvent(main.id, { type: "turn-item.updated", payload });
  await update({ ...running, status: "interrupted" });
  const stopped = await check("interrupted", "Interrupted", "minus");
  const retry = {
    ...attempt(4, "failed"),
    continuationOfSubagentId: running.subagentId,
    prompt: "Continue",
  };
  await update(retry);
  const failed = await check("failed", "Failed", "x");
  const resumed = { ...attempt(5, "pending"), continuationOfSubagentId: retry.subagentId };
  await update(resumed);
  await vi.waitFor(() => {
    expect(pills()).toHaveLength(1);
    expect(pills()[0]).toBe(pill);
    expect(pill).toHaveAccessibleName(`${child.title} Queued`);
  });
  const live = (status: OrchestrationV2Subagent["status"]) =>
    emitThreadEvent(main.id, {
      type: "subagent.updated",
      payload: {
        ...resumed,
        id: resumed.subagentId,
        parentNodeId: NodeId.make("parent"),
        nativeTaskRef: null,
        createdBy: "user",
        model: null,
        status,
      } satisfies OrchestrationV2Subagent,
    });
  await live("running");
  await check("running", "In progress", "dashed");
  await live("completed");
  const done = await check("completed", "Completed", "check");
  expect(pill.querySelector("[data-worker-status] svg")!.getAnimations()).toHaveLength(0);
  const colors = [active, stopped, failed, done];
  expect(new Set(colors.map(([icon]) => icon)).size).toBe(4);
  expect(new Set(colors.map(([, border]) => border)).size).toBe(4);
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
  const original = threadWithHistory("workspace-main", 2, {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-sonnet-4-6",
  });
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
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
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
          "key-update",
          3,
          "The input is missing one required file.",
        ),
        phase: "partial_answer" as const,
      },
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
  await expect.element(screen.getByText("The input is missing one required file.")).toBeVisible();
  expect(screen.getByText("model", { exact: true }).element().tagName).toBe("STRONG");
  await expect.element(screen.getByText(/The interactive model is ready to rotate/)).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "Anthropic", level: 3 }).first())
    .toBeVisible();
  expect(screen.container.querySelector("[data-chat-header] [data-vendor-avatar]")).toHaveAttribute(
    "data-vendor-avatar",
    "OpenAI",
  );
  const dispatchRow = screen.container.querySelector(".core-project-dispatch")!;
  const details = screen.container.querySelector("[data-project-report-details]")!;
  const name = /Thread model-studio.*Completed/i;
  const dispatchLink = page.elementLocator(dispatchRow).getByRole("link", { name });
  const reportLink = page.elementLocator(details).getByRole("link", { name });
  for (const link of [dispatchLink, reportLink]) {
    await expect.element(link.getByTestId("project-worker-link-icon")).toBeVisible();
    await expect.element(link).toHaveAttribute("data-size", "compact");
  }
  await expect.element(screen.getByText("Worked for 26m 59s")).toBeVisible();
  await expect
    .element(screen.getByText("Implementation and file changes from the old client"))
    .toBeVisible();
  for (const hidden of [
    "Private model selection",
    "Internal worker report",
    "Internal completion receipt",
  ]) {
    expect(screen.container.textContent).not.toContain(hidden);
  }
  const mainEditor = screen.getByRole("textbox", { name: `Message ${main.title}`, exact: true });
  await mainEditor.fill("Keep my draft");
  for (const link of [dispatchLink, reportLink]) {
    await link.click();
    const editor = screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true });
    await expect.element(editor).toBeVisible();
    const workerPane = editor.element().closest("[data-side-chat-pane]");
    expect(workerPane).toHaveAttribute("data-side-chat-pane", child.id);
    await expect
      .element(page.elementLocator(workerPane!).getByText("Answer 0 for model-studio."))
      .toBeVisible();
    expect(workerPane!.querySelector("[data-vendor-avatar]")).toBeVisible();
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${main.id}`);
    await expect.element(mainEditor).toHaveTextContent("Keep my draft");
  }
  await expect
    .element(screen.getByRole("button", { name: "Switch view · " + child.title, exact: true }))
    .toBeVisible();
  const workerView = page.elementLocator(screen.container.querySelector("[data-side-chat-pane]")!);
  const workerEditor = workerView.getByRole("textbox", {
    name: `Message ${child.title}`,
    exact: true,
  });
  await workerEditor.fill("Keep my child draft");
  await screen.getByRole("button", { name: "Add discussion tool" }).click();
  await page
    .getByRole("menuitem", { name: /^Terminal(?:\s+T)?$/ })
    .first()
    .click();
  const back = screen.getByRole("button", { name: "Back to discussion", exact: true });
  await expect.element(back).toBeVisible();
  await vi.waitFor(() => {
    expect(workerView.element().querySelector('[data-terminal-owner="right-panel"]')).toBeVisible();
  });
  expect(workerEditor.element().closest("[data-chat-column]")).toHaveAttribute("inert");
  expect(
    screen.container.querySelector("[data-chat-workspace=main] > [data-chat-column]"),
  ).not.toHaveAttribute("inert");
  await back.click();
  await expect.element(workerEditor).toHaveTextContent("Keep my child draft");
  const discussionTerminals = () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, {
      environmentId: ENVIRONMENT_ID,
      threadId: child.id,
    }).surfaces.filter((surface) => surface.kind === "terminal");
  const originalTerminals = discussionTerminals();
  expect(originalTerminals).toHaveLength(1);
  await screen.getByRole("button", { name: "Discussion tools" }).click();
  await page
    .getByRole("menuitem", { name: /^Terminal(?: 1)?$/ })
    .first()
    .click();
  await expect.element(back).toBeVisible();
  expect(discussionTerminals()).toEqual(originalTerminals);
  await back.click();
  const diff = screen.getByRole("button", { name: "Open diff", exact: true });
  await expect.element(diff).toBeVisible();
  expect(diff.element().closest("[data-side-chat-pane]")?.getAttribute("data-side-chat-pane")).toBe(
    child.id,
  );
  await diff.click();
  await expect.element(screen.getByRole("button", { name: /Diff scope/i })).toBeVisible();
  await expect.element(back).toBeVisible();
  await back.click();
  await expect.element(workerEditor).toHaveTextContent("Keep my child draft");
  expect(
    useDiffPanelStore.getState().byThreadKey[
      scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: child.id })
    ],
  ).toMatchObject({ kind: "turn", turnId: run.id, filePath: "rotation.ts" });
  await expect.element(mainEditor).toHaveTextContent("Keep my draft");
});
