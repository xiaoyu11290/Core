import "../index.css";
import { WebI18nProvider } from "../i18n/WebI18nProvider";
import { useThreadSelectionStore } from "../threadSelectionStore";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { expandedProject } from "../../test/expandedProject";
import * as shelfHooks from "../state/olderSettledShelf";
import { createWorkspaceFocusController, workspaceAreaProps } from "../lib/workspaceFocus";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type LocalApi,
  ProjectId,
  RunId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread, useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useProjects, useServerConfigs, useQuietThreadShells } from "../state/entities";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useUiStateStore } from "../uiStateStore";
import { readLocalApi } from "../localApi";
import type { Project } from "../types";
import Sidebar from "./Sidebar";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SidebarProvider } from "./ui/sidebar";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+3", command: "thread.jump.3" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header add project", () => {
  it.each([
    { mode: "normal", count: 2, shift: false },
    { mode: "boring", count: 2, shift: false },
    { mode: "boring", count: 2, shift: true },
    { mode: "boring", count: 1, shift: false },
  ] as const)(
    "$mode sidebar, $count projects, shift=$shift opens a chat draft directly",
    async (scenario) => {
      using stack = new DisposableStack();
      const previousSettings = getClientSettings();
      stack.defer(() => __setClientSettingsForTests(previousSettings));
      __setClientSettingsForTests({
        ...DEFAULT_CLIENT_SETTINGS,
        boringSidebarEnabled: scenario.mode === "boring",
      });
      const projects = [project("active"), project("idle")].slice(0, scenario.count);
      const currentProjectRef = {
        environmentId: projects[0]!.environmentId,
        projectId: projects[0]!.id,
      };
      const startThread = vi.fn().mockResolvedValue(null);
      vi.mocked(useProjects).mockReturnValue(projects);
      vi.mocked(useHandleNewThread).mockReturnValue({
        activeDraftThread: null,
        activeThread: null,
        defaultProjectRef: currentProjectRef,
        defaultProjectFallbackReady: true,
        handleNewThread: startThread,
        routeDraftId: null,
        routeThreadRef: null,
      });
      vi.mocked(openCommandPalette).mockClear();
      await using screen = await render(
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>,
      );

      await userEvent.click(screen.getByRole("button", { name: "New chat", exact: true }), {
        modifiers: scenario.shift ? ["Shift"] : [],
      });

      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
      expect(openCommandPalette).not.toHaveBeenCalled();
    },
  );
});

function threadShell(projectId: ProjectId, index: number): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(`thread-${index}`),
    projectId,
    title: `Thread ${index}`,
  });
}

it("shows an empty project's main entry and updates its activity without adding a second row", async () => {
  using stack = new DisposableStack();
  const settings = getClientSettings();
  const saved = useUiStateStore.getState();
  const language = document.documentElement.lang;
  stack.defer(() => {
    __setClientSettingsForTests(settings);
    useUiStateStore.setState(saved);
    document.documentElement.lang = language;
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
    vi.mocked(useEnvironmentScope).mockReset();
    vi.mocked(useNewThreadHandler).mockReset();
  });
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, language: "zh" });
  const folder = project("legacy");
  const draft = vi.fn();
  vi.mocked(useNewThreadHandler).mockReturnValue(draft);
  vi.mocked(useProjects).mockReturnValue([folder]);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(useQuietThreadShells).mockReturnValue([]);
  useUiStateStore.setState({ projectExpandedById: {} });
  const sidebar = () => (
    <WebI18nProvider>
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    </WebI18nProvider>
  );
  await using screen = await render(sidebar());
  const left = screen.getByRole("navigation", { name: folder.title });
  const home = left.getByRole("button", { name: "主对话", exact: true });
  const toggle = left.element().querySelector<HTMLButtonElement>("[data-sidebar-disclosure-for]")!;
  await expect.element(home).not.toBeInTheDocument();
  await userEvent.click(toggle);
  await expect.element(home).toBeVisible();
  expect(draft).not.toHaveBeenCalled();
  const main = {
    ...threadShell(folder.id, 1),
    id: ThreadId.make("core-main:legacy"),
    lastVisitedAt: folder.createdAt,
    latestRun: {
      runId: RunId.make("main-run"),
      status: "running" as const,
      startedAt: folder.createdAt,
      requestedAt: folder.createdAt,
      completedAt: null,
      assistantMessageId: null,
    },
  };
  vi.mocked(useQuietThreadShells).mockReturnValue([main]);
  await screen.rerender(sidebar());
  await expect.element(home.getByRole("img", { name: "进行中" })).toBeVisible();
  expect(left.element().querySelectorAll("[data-project-children] > li")).toHaveLength(1);
  const completed = {
    ...main,
    latestRun: {
      ...main.latestRun,
      status: "completed" as const,
      completedAt: "2026-01-02T00:00:00.000Z",
    },
  };
  vi.mocked(useQuietThreadShells).mockReturnValue([completed]);
  await screen.rerender(sidebar());
  await expect.element(home.getByRole("img", { name: "已完成" })).toBeVisible();
  await expect.element(home.getByRole("img", { name: "进行中" })).not.toBeInTheDocument();
  vi.mocked(useQuietThreadShells).mockReturnValue([
    { ...completed, lastVisitedAt: completed.latestRun.completedAt },
  ]);
  await screen.rerender(sidebar());
  await expect.element(home.getByRole("img")).not.toBeInTheDocument();
  vi.mocked(useProjects).mockReturnValue([{ ...folder, archivedAt: folder.createdAt }]);
  await screen.rerender(sidebar());
  await expect.element(left).not.toBeInTheDocument();
});

it("keeps ordinary chats within a narrow project group and navigates them in visible order", async () => {
  using stack = new DisposableStack();
  const savedUiState = useUiStateStore.getState();
  stack.defer(() => {
    useUiStateStore.setState(savedUiState);
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(useEnvironmentScope).mockReset();
    vi.mocked(useServerConfigs).mockReset();
  });
  const active = project("navigation");
  const other = project("another");
  const main = threadShell(active.id, 0);
  const worker = {
    ...threadShell(active.id, 1),
    latestRun: {
      runId: RunId.make("review-run"),
      status: "running" as const,
      startedAt: active.createdAt,
      requestedAt: active.createdAt,
      completedAt: null,
      assistantMessageId: null,
    },
    title: "Review the measurements from the experimental control group",
    lineage: {
      rootThreadId: main.id,
      parentThreadId: main.id,
      relationshipToParent: "subagent" as const,
    },
  };
  const older = { ...threadShell(active.id, 2), settledOverride: "settled" as const };
  const mainRef = { environmentId: active.environmentId, threadId: main.id };
  vi.mocked(useProjects).mockReturnValue([active, other]);
  vi.mocked(useQuietThreadShells).mockReturnValue([main, older, worker, threadShell(other.id, 3)]);
  vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: mainRef });
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(useServerConfigs).mockReturnValue(
    new Map([
      [
        active.environmentId,
        {
          availableEditors: [],
          environment: { capabilities: {} },
          settings: {
            projectCoordinators: { [active.id]: { enabled: true, rootThreadId: main.id } },
          },
        } as unknown as EnvironmentServerConfig,
      ],
    ]),
  );
  await using screen = await render(
    <SidebarProvider style={{ width: 216 }}>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const left = screen.getByRole("navigation", { name: active.title });
  const row = left.getByRole("button", { name: `${older.title}, ${active.title}`, exact: true });
  const disclosure = left.getByRole("button", {
    name: new RegExp(`^(Collapse|Expand) ${active.title}$`),
  });
  await expect.element(disclosure).toHaveAttribute("aria-expanded", "false");
  await disclosure.click();
  await expect.element(row).toBeVisible();
  await expect.element(left.getByText(worker.title)).not.toBeInTheDocument();
  const nav = left.element() as HTMLElement;
  // This server does not advertise projectOrganization.
  await expect
    .element(left.getByRole("button", { name: /^Archive project/ }))
    .not.toBeInTheDocument();
  const home = left.getByRole("button", { name: "Main chat", exact: true });
  await expect.element(home).toHaveAttribute("aria-current", "page");
  const bounds = () =>
    [home.element(), row.element()].map((el) => el.getBoundingClientRect().toJSON());
  const beforeHover = bounds();
  await home.hover();
  expect(bounds()).toEqual(beforeHover);
  expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth);
  await userEvent.click(disclosure);
  await expect.element(disclosure).toHaveAttribute("aria-expanded", "false");
  await expect.element(row).not.toBeInTheDocument();
  const progress = left.getByRole("img", { name: "Child task in progress", exact: true });
  await expect.element(progress).toBeVisible();
  await expect
    .element(
      screen
        .getByRole("navigation", { name: other.title })
        .getByRole("img", { name: "Child task in progress" }),
    )
    .not.toBeInTheDocument();
  // Even with its group collapsed, a worker blocked on a guest reply is not just running.
  vi.mocked(useQuietThreadShells).mockReturnValue([
    main,
    older,
    { ...worker, pendingGuestMessageCount: 1 },
    threadShell(other.id, 3),
  ]);
  await screen.rerender(
    <SidebarProvider style={{ width: 216 }}>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const needsInput = left.getByRole("img", { name: "Needs your input", exact: true });
  await expect.element(needsInput).toBeVisible();
  await expect.element(progress).not.toBeInTheDocument();
  vi.mocked(useQuietThreadShells).mockReturnValue([
    main,
    older,
    {
      ...worker,
      latestRun: { ...worker.latestRun, status: "completed", completedAt: active.createdAt },
    },
    threadShell(other.id, 3),
  ]);
  await screen.rerender(
    <SidebarProvider style={{ width: 216 }}>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await expect.element(progress).not.toBeInTheDocument();
  await expect.element(needsInput).not.toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  await expect.element(row).toBeVisible();
  using navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
  const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
  const displayed = [
    ...document.querySelectorAll(
      '[data-project-chat-directory] [data-sidebar-row]:not([data-sidebar-row^="folder:"])',
    ),
  ].map((el) => el.getAttribute("data-sidebar-row"));
  const index = displayed.indexOf(
    scopedThreadKey({ environmentId: older.environmentId, threadId: older.id }),
  );
  expect(index).toBeGreaterThanOrEqual(0);
  await userEvent.keyboard(`{${modifier}>}${index + 1}{/${modifier}}`);
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({ params: { environmentId: older.environmentId, threadId: older.id } }),
  );
});

describe("sidebar render isolation", () => {
  // regression: #33100 Cmd+J re-rendered every sidebar row, which took hundreds of ms with many threads
  it("does not re-render thread rows when a quick Mod shortcut opens and focuses the terminal", async () => {
    using stack = new DisposableStack();
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    const activeProject = project("active");
    using _expanded = expandedProject(activeProject);
    const threads = Array.from({ length: 5 }, (_, index) => threadShell(activeProject.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    threads.unshift(threadShell(activeProject.id, 100));
    // A real wall-clock minute tick mid-test re-renders every row and reads as a leak.
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    const terminal = document.createElement("div");
    terminal.dataset.terminalOwner = "drawer";
    const terminalInput = document.createElement("textarea");
    terminal.append(terminalInput);
    document.body.append(terminal);
    stack.defer(() => terminal.remove());
    stack.defer(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, false));
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 4").first()).toBeInTheDocument();
    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;

    using _timers = fakeTimers();
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const beforeShortcut = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, true));
    await act(() => terminalInput.focus());
    await userEvent.keyboard(`{/${modifier}}`);
    await act(() => terminalInput.blur());
    expect(
      rowRenders() - beforeShortcut,
      "thread rows re-rendered while opening the terminal with a quick Mod shortcut",
    ).toBe(0);

    const jumpLabelsSince = (start: number) =>
      vi
        .mocked(SortableThreadRow)
        .mock.calls.slice(start)
        .map(([props]) => props.jumpLabel)
        .filter((label) => label !== null);
    const beforeHold = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => vi.advanceTimersByTime(THREAD_JUMP_HINT_SHOW_DELAY_MS));
    expect(jumpLabelsSince(beforeHold), "holding Mod showed no jump hints").toHaveLength(3);
    const beforeRelease = rowRenders();
    await userEvent.keyboard(`{/${modifier}}`);
    expect(rowRenders()).toBeGreaterThan(beforeRelease);
    expect(jumpLabelsSince(beforeRelease)).toEqual([]);
  });
});

describe("sidebar thread rename", () => {
  // regression: #35151 an untouched rename wrote back the title it opened with over a newer one
  it.each(["{Enter}", "{Tab}"])(
    "ending an untouched rename with %s keeps a title that arrived while it was open",
    async (finish) => {
      const activeProject = project("active");
      using _expanded = expandedProject(activeProject);
      const routeThreadRef: ScopedThreadRef = {
        environmentId: activeProject.environmentId,
        threadId: ThreadId.make("thread-0"),
      };
      const shellTitled = (title: string) => ({ ...threadShell(activeProject.id, 0), title });
      const updateMetadata = vi.fn().mockResolvedValue({ _tag: "Success" });
      vi.mocked(useOrchestrationCommand).mockReturnValue(updateMetadata);
      vi.mocked(readEnvironmentScope).mockReturnValue(true);
      vi.mocked(useEnvironmentScope).mockReturnValue(true);
      vi.mocked(useProjects).mockReturnValue([activeProject]);
      vi.mocked(useQuietThreadShells).mockReturnValue([shellTitled("Fix the login redirect")]);
      vi.mocked(useThreadRouteTarget).mockReturnValue({
        kind: "server",
        threadRef: routeThreadRef,
      });
      vi.mocked(useHandleNewThread).mockReturnValue({
        activeDraftThread: null,
        activeThread: null,
        defaultProjectRef: {
          environmentId: activeProject.environmentId,
          projectId: activeProject.id,
        },
        defaultProjectFallbackReady: true,
        handleNewThread: vi.fn().mockResolvedValue(null),
        routeDraftId: null,
        routeThreadRef,
      });
      const tree = () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      );
      await using screen = await render(tree());
      await userEvent.dblClick(screen.getByText("Fix the login redirect").first());
      const input = screen.getByRole("textbox", { name: "Thread title" });
      await expect.element(input).toHaveValue("Fix the login redirect");

      vi.mocked(useQuietThreadShells).mockReturnValue([shellTitled("Generated title")]);
      await screen.rerender(tree());
      await userEvent.keyboard(finish);

      await expect.element(input).not.toBeInTheDocument();
      expect(updateMetadata).not.toHaveBeenCalled();
    },
  );
});

describe("sidebar thread menu", () => {
  it("tells the menu whether the keyboard opened it", async () => {
    const activeProject = project("active");
    using _expanded = expandedProject(activeProject);
    const thread = threadShell(activeProject.id, 0);
    const threadRef = { environmentId: activeProject.environmentId, threadId: thread.id };
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    const show = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const row = screen.getByText("Thread 0").first();
    await expect.element(row).toBeInTheDocument();
    row.element().closest<HTMLElement>("[data-sidebar-row]")!.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    expect(show.mock.lastCall?.[2]).toBe("keyboard");
    await userEvent.click(row, { button: "right" });
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
    expect(show.mock.lastCall?.[2]).toBe("mouse");
  });
});

describe("sidebar settled pagination", () => {
  it("reveals another page of conversations within its project", async () => {
    using stack = new DisposableStack();
    const focusController = createWorkspaceFocusController(document);
    stack.defer(() => focusController.dispose());
    let loading = false;
    stack.defer(() => vi.mocked(useServerConfigs).mockReset());
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
      ...originalShelf(input),
      loading,
      retry: () => {
        loading = true;
      },
    }));
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    const activeProject = project("active");
    using _expanded = expandedProject(activeProject);
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${index}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    threads.unshift(threadShell(activeProject.id, 100));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
    });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
    });
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          activeProject.environmentId,
          {
            availableEditors: [],
            scratchWorkspaceRoot: null,
            shellThreadFamilies: false,
            settings: {},
            environment: { capabilities: {} },
          } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    await using screen = await render(
      <SidebarProvider
        {...workspaceAreaProps("sidebar", 0, "Threads")}
        style={{ height: 400, minHeight: 400 }}
      >
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const group = screen.getByRole("navigation", { name: activeProject.title });
    const more = group.getByRole("button", { name: /Show \d+ more/ });
    await expect.element(more).toBeVisible();
    const nav = group.element();
    const before = nav.querySelectorAll("[data-sidebar-row]").length;
    await more.click();
    expect(nav.querySelectorAll("[data-sidebar-row]").length).toBeGreaterThan(before);
  });
});

it("reorders conversations within a project without opening the dropped conversation", async () => {
  const folder = project("drag-order");
  using _expanded = expandedProject(folder);
  const targetFolder = project("drop-target");
  const originalOrder = useUiStateStore.getState().projectOrder;
  const first = threadShell(folder.id, 1);
  const second = threadShell(folder.id, 2);
  using stack = new DisposableStack();
  stack.defer(() => {
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
    vi.mocked(useEnvironmentScope).mockReset();
    useUiStateStore.setState({ projectOrder: originalOrder });
    localStorage.removeItem("core:sidebar-conversation-order:v1");
  });
  vi.mocked(useProjects).mockReturnValue([folder, targetFolder]);
  vi.mocked(useQuietThreadShells).mockReturnValue([first, second]);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const nav = screen.getByRole("navigation", { name: folder.title }).element();
  const rows = () => [...nav.querySelectorAll("[data-thread-item] [data-sidebar-row]")];
  const home = nav.querySelector("[data-project-children] > li:first-child button");
  expect(home?.textContent).toBe("Main chat");
  expect(rows()).toHaveLength(2);
  const [from, to] = rows();
  const item = (row: Element) => row.closest("[data-thread-item]")!.getBoundingClientRect();
  const start = item(from!);
  const destination = item(to!);
  const landingY = destination.top + destination.height * 0.75;
  const transfer = new DataTransfer();
  using image = vi.spyOn(transfer, "setDragImage");
  const path = screen.router!.state.location.pathname;
  await act(() => {
    for (const [type, el, clientY] of [
      ["dragstart", from, start.top + start.height / 2],
      ["dragover", to, landingY],
      ["drop", to, landingY],
    ] as const) {
      el!.dispatchEvent(
        new DragEvent(type, {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
          clientY,
        }),
      );
    }
  });
  expect(image).toHaveBeenCalledTimes(1);
  const preview = image.mock.calls[0]![0];
  expect([first.title, second.title]).toContain(preview.textContent);
  expect(from!.textContent).toContain(preview.textContent);
  expect(preview.querySelector("button")).toBeNull();
  expect(rows()).toEqual([to, from]);
  expect(screen.router!.state.location.pathname).toBe(path);
  const heading = nav.querySelector<HTMLElement>("[data-project-heading]")!;
  const target = screen
    .getByRole("navigation", { name: targetFolder.title })
    .element()
    .querySelector<HTMLElement>("[data-project-heading]")!;
  const grip = target.querySelector<HTMLElement>('[data-slot="project-monogram"]')!;
  const point = (type: string, clientY: number, buttons: number, source: Element = grip) =>
    act(() => {
      source.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 7,
          pointerType: "mouse",
          button: 0,
          buttons,
          clientY,
          clientX: source.getBoundingClientRect().left + 4,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  const startY = target.getBoundingClientRect().top + 10;
  const endY = heading.getBoundingClientRect().top + 5;
  await point("pointerdown", startY, 1);
  await point("pointermove", endY, 1);
  await point("pointercancel", endY, 0);
  expect(heading.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // macOS can report a zero-button move before releasing a drag on a different row.
  await point("pointerdown", startY, 1);
  await point("pointermove", startY, 0);
  await point("pointerup", endY, 0);
  await vi.waitFor(() =>
    expect(target.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(),
  );
  expect(screen.router!.state.location.pathname).toBe(path);
  await point("pointerdown", target.getBoundingClientRect().top + 10, 1);
  const bottom = heading.getBoundingClientRect().bottom - 1;
  await point("pointermove", bottom, 1);
  await point("pointerup", bottom, 0);
  await vi.waitFor(() =>
    expect(heading.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(),
  );
  const title = target.querySelector("[data-sidebar-row]")!;
  await point("pointerdown", startY, 1, title);
  const interrupted = new DataTransfer();
  for (const type of ["dragstart", "dragend"]) {
    await act(() => {
      target.dispatchEvent(
        new DragEvent(type, { dataTransfer: interrupted, bubbles: true, cancelable: true }),
      );
    });
  }
  await point("pointerup", endY, 0, heading);
  await vi.waitFor(() =>
    expect(target.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(),
  );
  await point("pointerdown", target.getBoundingClientRect().top + 8, 1, title);
  await point("pointerup", heading.getBoundingClientRect().bottom - 2, 0, heading);
  await vi.waitFor(() =>
    expect(heading.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(),
  );
  await point("pointerdown", item(from!).top + 6, 1, from);
  await point("pointerup", item(to!).top + 5, 0, to);
  await vi.waitFor(() => expect(rows()).toEqual([from, to]));
  await point("pointerdown", item(from!).top + 6, 1, from);
  await point("pointerup", item(to!).bottom - 4, 0, to);
  await vi.waitFor(() => expect(rows()).toEqual([to, from]));
  expect(screen.router!.state.location.pathname).toBe(path);
  const projectTransfer = new DataTransfer();
  using projectImage = vi.spyOn(projectTransfer, "setDragImage");
  const drag = (el: Element, type: string, clientY: number) =>
    act(() => {
      el.dispatchEvent(
        new DragEvent(type, {
          dataTransfer: projectTransfer,
          bubbles: true,
          cancelable: true,
          clientY,
        }),
      );
    });
  await drag(heading, "dragstart", heading.getBoundingClientRect().top);
  expect(projectImage.mock.calls[0]![0].textContent).toBe(folder.title);
  const bounds = target.getBoundingClientRect();
  const orderBeforeDrop = useUiStateStore.getState().projectOrder;
  await drag(target, "dragover", bounds.top + 1);
  await drag(target, "drop", bounds.top + 1);
  await drag(heading, "dragend", bounds.top + 1);
  expect(useUiStateStore.getState().projectOrder).toBe(orderBeforeDrop);
  await drag(heading, "dragstart", heading.getBoundingClientRect().top);
  await drag(target, "dragover", bounds.top + 1);
  expect(nav.style.getPropertyValue("--reorder-y")).toBe("");
  await drag(target, "dragover", bounds.bottom - 1);
  expect(parseFloat(nav.style.getPropertyValue("--reorder-y"))).toBeGreaterThan(0);
  expect(nav.hasAttribute("data-reordering")).toBe(true);
  expect(target.closest("nav")!.style.getPropertyValue("--reorder-y")).not.toBe("");
  await drag(heading, "dragend", bounds.bottom - 1);
  expect(nav.hasAttribute("data-reordering")).toBe(false);
  expect(target.closest("nav")!.style.getPropertyValue("--reorder-y")).toBe("");
  await drag(heading, "dragstart", heading.getBoundingClientRect().top);
  await drag(target, "dragover", bounds.bottom - 1);
  await drag(target, "drop", bounds.bottom - 1);
  await drag(heading, "dragend", bounds.bottom - 1);
  expect(nav.style.getPropertyValue("--reorder-y")).toBe("");
  expect(target.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const primary = heading.querySelector<HTMLElement>("button[data-sidebar-row]")!;
  primary.focus();
  await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
  await vi.waitFor(() =>
    expect(heading.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(),
  );
  const expanded = heading.getBoundingClientRect();
  await drag(target, "dragstart", target.getBoundingClientRect().top);
  await drag(heading, "dragover", expanded.bottom - 1);
  expect(nav.style.getPropertyValue("--reorder-y")).toBe("");
  await drag(heading, "dragover", expanded.top + 1);
  expect(nav.style.getPropertyValue("--reorder-y")).not.toBe("");
  window.dispatchEvent(new Event("blur"));
  expect(nav.style.getPropertyValue("--reorder-y")).toBe("");
  await drag(heading, "drop", expanded.top + 1);
  await drag(target, "dragend", expanded.top + 1);
  expect(heading.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  await drag(heading, "dragstart", expanded.top);
  await drag(target, "dragover", bounds.bottom - 1);
  // A native drag can lose its dragend if the source was detached.
  await drag(document.body, "dragstart", 0);
  expect(nav.hasAttribute("data-reordering")).toBe(false);
  await drag(document.body, "dragend", 0);

  await drag(heading, "dragstart", expanded.top);
  await drag(target, "dragover", bounds.bottom - 1);
  vi.mocked(useQuietThreadShells).mockReturnValue([first, second, threadShell(folder.id, 3)]);
  await screen.rerender(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  expect(rows()).toHaveLength(3);
  await drag(target, "drop", bounds.bottom - 1);
  expect(heading.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  const selected = useThreadSelectionStore.getState();
  stack.defer(() => useThreadSelectionStore.setState(selected));
  const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
  const selectRange = async () => {
    const visible = rows();
    await userEvent.keyboard(`{${modifier}>}`);
    await userEvent.click(page.elementLocator(visible[0]!));
    await userEvent.keyboard(`{/${modifier}}{Shift>}`);
    await userEvent.click(page.elementLocator(visible[2]!));
    await userEvent.keyboard("{/Shift}");
    expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(3);
    await act(() => selected.clearSelection());
  };
  await selectRange();
  const firstVisible = rows()[0] as HTMLElement;
  firstVisible.focus();
  await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
  expect(rows()[1]).toBe(firstVisible);
  await selectRange();

  const pinned = from!.textContent!.includes(first.title) ? first : second;
  vi.mocked(useQuietThreadShells).mockReturnValue(
    [first, second].map((thread) =>
      thread === pinned ? { ...thread, pinnedAt: folder.createdAt } : thread,
    ),
  );
  await screen.rerender(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  expect(rows()).toEqual([from, to]);
  (from as HTMLElement).focus();
  await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
  expect(rows()).toEqual([from, to]);
  expect(nav.querySelector("[data-project-children] > li:first-child button")).toBe(home);
  expect(screen.router!.state.location.pathname).toBe(path);
});
