import "~/index.css";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import type { ProjectListEntriesInput, ProjectReadFileInput } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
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

async function renderWorkspace(prefix: string) {
  await using stack = new AsyncDisposableStack();
  await page.viewport(1880, 950);
  const withFile = (id: string, path: string) => {
    const thread = threadWithHistory(id, 1);
    return {
      ...thread,
      items: thread.items.map((item) =>
        item.type === "assistant_message"
          ? { ...item, text: `[${path}](/workspace/render/${path})` }
          : item,
      ),
    };
  };
  const main = withFile(prefix + "-main", "main-notes.txt");
  const child = { ...withFile(prefix + "-discussion", "notes.txt"), workerOf: main.id };
  const sibling = { ...withFile(prefix + "-other", "other.txt"), workerOf: main.id };
  stack.use(
    installFakeEnvironment([main, child, sibling], {
      acceptCommands: true,
      projectOrganization: true,
      coreProjectTasks: true,
      projectRoots: { [PROJECT_ID]: main.id },
    }),
  );
  stack.use(
    answerRpc("projects.listEntries", ({ directoryPath }: ProjectListEntriesInput) =>
      Effect.succeed({
        entries:
          directoryPath === "artifacts"
            ? [{ path: "artifacts/summary.md", kind: "file" }]
            : directoryPath
              ? []
              : [
                  { path: "drafts", kind: "directory" },
                  { path: "figures", kind: "directory" },
                  { path: "article.md", kind: "file" },
                  { path: "notes.txt", kind: "file" },
                ],
        truncated: false,
      }),
    ),
  );
  const reads: string[] = [];
  stack.use(
    answerRpc("projects.readFile", ({ relativePath }: ProjectReadFileInput) => {
      reads.push(relativePath);
      return Effect.succeed({
        relativePath,
        contents: relativePath,
        byteLength: relativePath.length,
        truncated: false,
      });
    }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    appLocale: "en",
    panelAnimationDurationMs: 100,
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  const path = `/${ENVIRONMENT_ID}/${main.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const screen = stack.use(await render(<AppRoot router={router} />, { router: false }));
  const mainRef = scopeThreadRef(ENVIRONMENT_ID, main.id);
  const panel = useRightPanelStore.getState();
  panel.openSideChat(mainRef, child.id, main.id);

  await expect
    .element(screen.getByRole("button", { name: "Discussion tools", exact: true }))
    .toBeVisible();
  const mainCol = () =>
    document.querySelector<HTMLElement>('[data-chat-workspace="main"] > [data-chat-column]')!;
  const childCol = () =>
    document.querySelector<HTMLElement>('[data-chat-workspace="embedded"] > [data-chat-column]')!;
  const editable = (el: HTMLElement) => el.querySelector<HTMLElement>('[contenteditable="true"]')!;
  const splitButton = screen.getByRole("button", { name: "Split workspace", exact: true });
  const selectAxis = async (direction: string) => {
    await splitButton.click();
    await page.getByRole("menuitem", { name: direction, exact: true }).click();
  };
  const slot = (name: string) =>
    document.querySelector<HTMLElement>(`[data-right-workspace-pane="${name}"]`)!;
  const shown = (el: HTMLElement) =>
    !!el && !el.closest("[inert], [hidden]") && el.getBoundingClientRect().width > 20;
  const state = () => useRightPanelStore.getState().byThreadKey[scopedThreadKey(mainRef)]!;
  await vi.waitFor(() => expect(editable(childCol())).toBeTruthy());
  await page.elementLocator(editable(mainCol())).fill("Main scratch: keep this");
  await page.elementLocator(editable(childCol())).fill("Discussion scratch: leave untouched");
  await selectAxis("Split side by side");
  await vi.waitFor(() => {
    expect(shown(slot("first"))).toBe(true);
    expect(shown(slot("second"))).toBe(true);
  });
  expect(state().workspaceSplit?.focused).toBe("second");
  expect(slot("first").querySelector("[data-pane-title] [aria-haspopup=menu]")).toBeNull();
  const resources = stack.move();
  return {
    screen,
    main,
    child,
    sibling,
    mainRef,
    panel,
    mainCol,
    childCol,
    editable,
    selectAxis,
    slot,
    shown,
    state,
    reads,
    router,
    path,
    [Symbol.asyncDispose]: () => resources.disposeAsync(),
  };
}

it("splits only the right workspace, retains real views, and restores drafts on wide and compact screens", async () => {
  await using workspace = await renderWorkspace("workspace-split");
  const {
    screen,
    child,
    mainCol,
    childCol,
    editable,
    selectAxis,
    slot,
    shown,
    state,
    reads,
    router,
    path,
  } = workspace;
  await page
    .elementLocator(mainCol().querySelector<HTMLAnchorElement>(".chat-markdown-file-link")!)
    .click();
  await vi.waitFor(() => expect(slot("second")?.textContent).toContain("main-notes.txt"));
  expect(shown(mainCol())).toBe(true);
  expect(slot("first").contains(childCol())).toBe(true);
  const originalChildEditor = editable(childCol());
  expect(originalChildEditor.textContent).toContain("Discussion scratch");
  await expect.poll(() => reads.includes("main-notes.txt")).toBe(true);
  expect(slot("second").getBoundingClientRect().x).toBeGreaterThan(
    slot("first").getBoundingClientRect().x + 30,
  );
  const separator = screen.getByRole("separator", { name: "Resize workspace panes" });
  (separator.element() as HTMLElement).focus();
  const width = slot("first").getBoundingClientRect().width;
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() =>
    expect(slot("first").getBoundingClientRect().width).toBeGreaterThan(width),
  );
  const dragWhileHeld = async (axis: "width" | "height") => {
    const handle = separator.element() as HTMLElement;
    using _capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
    const initial = slot("first").getBoundingClientRect()[axis];
    const coordinate = axis === "width" ? "clientX" : "clientY";
    const pointer = (type: string, delta: number) =>
      handle.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 7,
          button: 0,
          [coordinate]: 200 + delta,
        }),
      );
    pointer("pointerdown", 0);
    pointer("pointermove", 21);
    await vi.waitFor(() =>
      expect(slot("first").getBoundingClientRect()[axis]).toBeCloseTo(initial + 21, 0),
    );
    expect(handle.getAttribute("aria-valuetext")).toBe(handle.getAttribute("aria-valuenow") + "%");
    pointer("pointerup", 21);
    expect(slot("first").getBoundingClientRect()[axis]).toBeCloseTo(initial + 21, 0);
  };
  await dragWhileHeld("width");
  await userEvent.dblClick(separator);
  await expect.element(separator).toHaveAttribute("aria-valuenow", "50");
  expect(slot("first").getBoundingClientRect().width).toBeCloseTo(width, 0);
  await selectAxis("Split top and bottom");
  await vi.waitFor(() =>
    expect(slot("second").getBoundingClientRect().y).toBeGreaterThan(
      slot("first").getBoundingClientRect().y + 30,
    ),
  );
  await dragWhileHeld("height");
  expect(editable(childCol())).toBe(originalChildEditor);
  await screen.getByRole("button", { name: "Maximize panel", exact: true }).first().click();
  await vi.waitFor(() => expect(shown(mainCol())).toBe(false));
  expect(router.state.location.pathname).toBe(path);
  expect(shown(slot("first"))).toBe(true);
  expect(shown(slot("second"))).toBe(true);
  if (import.meta.env.VITE_CAPTURE_RIGHT_WORKSPACE === "1") {
    await page.screenshot({
      path: "node_modules/.cache/core-right-workspace-20261210/02-maximized-rows.png",
    });
  }
  await screen.getByRole("button", { name: "Restore panel size", exact: true }).first().click();
  await vi.waitFor(() => expect(shown(mainCol())).toBe(true));
  await selectAxis("Split side by side");
  if (import.meta.env.VITE_CAPTURE_RIGHT_WORKSPACE === "1") {
    await page.screenshot({
      path: "node_modules/.cache/core-right-workspace-20261210/01-main-right-split.png",
    });
  }
  await page.viewport(360, 760);
  await vi.waitFor(() =>
    expect(document.querySelector('[data-right-workspace-compact="true"]')).not.toBeNull(),
  );
  await page.getByRole("button", { name: "First pane", exact: true }).click();
  await vi.waitFor(() => {
    expect(shown(slot("first"))).toBe(true);
    expect(shown(slot("second"))).toBe(false);
  });
  expect(editable(childCol()).textContent).toContain("Discussion scratch");
  await page.getByRole("button", { name: "Second pane", exact: true }).click();
  await vi.waitFor(() => expect(shown(slot("second"))).toBe(true));
  expect(slot("second").textContent).toContain("main-notes.txt");
  if (import.meta.env.VITE_CAPTURE_RIGHT_WORKSPACE === "1") {
    await page.screenshot({
      path: "node_modules/.cache/core-right-workspace-20261210/03-compact.png",
    });
  }
  await page.viewport(1880, 950);
  await vi.waitFor(() => expect(shown(slot("first"))).toBe(true));
  await screen.getByRole("button", { name: "Close Second pane", exact: true }).click();
  expect(state().workspaceSplit).toBeUndefined();
  expect(state().surfaces.map((t) => t.id)).toContain("file:main-notes.txt");
  expect(editable(mainCol()).textContent).toContain("Main scratch");
  expect(editable(childCol()).textContent).toContain("Discussion scratch");
  // A child-owned document may use the free peer, never the main thread's draft or tab store.
  await selectAxis("Split side by side");
  const childRef = scopeThreadRef(ENVIRONMENT_ID, child.id);
  await page
    .elementLocator(childCol().querySelector<HTMLAnchorElement>(".chat-markdown-file-link")!)
    .click();
  await expect.poll(() => reads.includes("notes.txt")).toBe(true);
  await vi.waitFor(() => {
    expect(slot("second").querySelector("[data-docked-discussion-view]")?.textContent).toContain(
      "notes.txt",
    );
    expect(slot("first").contains(editable(childCol()))).toBe(true);
    expect(shown(childCol())).toBe(true);
    expect(state().workspaceSplit?.focused).toBe("second");
  });
  expect(state().surfaces.map((t) => t.id)).not.toContain("file:notes.txt");
  expect(
    useRightPanelStore.getState().byThreadKey[scopedThreadKey(childRef)]?.activeSurfaceId,
  ).toBe("file:notes.txt");
  expect(editable(mainCol()).textContent).toContain("Main scratch");
  expect(editable(childCol()).textContent).toContain("Discussion scratch");
  await page.viewport(360, 760);
  await page.getByRole("button", { name: "Back to discussion", exact: true }).click();
  await vi.waitFor(() => expect(shown(childCol())).toBe(true));
  await page.getByRole("button", { name: "Second pane", exact: true }).click();
  await page.getByRole("button", { name: "Close file", exact: true }).click();
  await vi.waitFor(() => {
    expect(shown(childCol())).toBe(true);
    expect(
      useRightPanelStore
        .getState()
        .byThreadKey[scopedThreadKey(childRef)]?.surfaces.some((t) => t.id === "file:notes.txt"),
    ).not.toBe(true);
  });
  expect(editable(childCol()).textContent).toContain("Discussion scratch");
  expect(router.state.location.pathname).toBe(path);
});

async function openSecondDiscussion(workspace: Awaited<ReturnType<typeof renderWorkspace>>) {
  const { main, sibling, mainRef, panel, slot } = workspace;
  await page.viewport(1740, 980);
  panel.openSideChat(mainRef, sibling.id, main.id);
  panel.setMaximized(mainRef, true);
  const siblingEditor = () =>
    slot("second")?.querySelector<HTMLElement>('[contenteditable="true"]');
  await vi.waitFor(() => expect(siblingEditor()).toBeTruthy());
  await page.elementLocator(siblingEditor()!).fill("Other draft");
  return siblingEditor;
}

it("returns to the right discussion from the file tree and its documents even after switching panes", async () => {
  await using workspace = await renderWorkspace("return");
  const { childCol, editable, slot, shown } = workspace;
  const siblingEditor = await openSecondDiscussion(workspace);
  const openFiles = async () => {
    await page.getByRole("button", { name: "Add discussion tool", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Files/ }).click();
    await expect.element(page.getByRole("region", { name: "Source files" })).toBeVisible();
  };
  await openFiles();
  await page.elementLocator(editable(childCol())).click();
  const back = slot("second").querySelector<HTMLElement>('[aria-label="Back to discussion"]');
  expect(back).toBeTruthy();
  await page.elementLocator(back!).click();
  await vi.waitFor(() => {
    expect(shown(siblingEditor()!)).toBe(true);
    expect(siblingEditor()!.textContent).toContain("Other draft");
    expect(slot("first").textContent).toContain("Discussion scratch");
    expect(slot("second").contains(document.activeElement)).toBe(true);
  });
  const keptEditor = siblingEditor();
  await openFiles();
  await page.getByRole("button", { name: "article.md", exact: true }).click();
  await expect.poll(() => workspace.reads.includes("article.md")).toBe(true);
  await page.elementLocator(editable(childCol())).click();
  await page
    .elementLocator(slot("second").querySelector<HTMLElement>('[aria-label="Back to discussion"]')!)
    .click();
  await vi.waitFor(() => expect(shown(keptEditor!)).toBe(true));
  await openFiles();
  const directory = page.getByRole("button", { name: "drafts", exact: true });
  await directory.click();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(shown(keptEditor!)).toBe(true));
  expect(keptEditor!.textContent).toContain("Other draft");
});

it("uses vacant panes for documents and retains discussions across grid changes", async () => {
  await using workspace = await renderWorkspace("grid");
  const { screen, mainRef, sibling, panel, childCol, editable, selectAxis, slot, shown, state } =
    workspace;
  const siblingEditor = await openSecondDiscussion(workspace);
  const keptEditor = siblingEditor();
  const siblingRef = scopeThreadRef(ENVIRONMENT_ID, sibling.id);
  panel.openFile(siblingRef, "article.md");
  panel.close(siblingRef);
  await selectAxis("Three panes");
  await vi.waitFor(() => expect(shown(slot("third"))).toBe(true));
  // A document fits in a vacant third pane without obscuring either discussion.
  await page
    .elementLocator(slot("second").querySelector<HTMLAnchorElement>(".chat-markdown-file-link")!)
    .click();
  await vi.waitFor(() => {
    expect(slot("third").querySelector("[data-docked-discussion-view]")?.textContent).toContain(
      "other.txt",
    );
    expect(shown(keptEditor!)).toBe(true);
  });
  await page.getByRole("button", { name: "Close file", exact: true }).click();
  await vi.waitFor(() =>
    expect(slot("third").querySelector("[data-docked-discussion-view]")?.textContent).toContain(
      "article.md",
    ),
  );
  await page.getByRole("button", { name: "Back to discussion", exact: true }).click();
  await vi.waitFor(() => expect(state().workspaceSplit?.focused).toBe("second"));
  expect(shown(keptEditor!)).toBe(true);
  panel.close(siblingRef);
  panel.focusWorkspacePane(mainRef, "third");
  panel.openFile(mainRef, "grid.txt");
  await vi.waitFor(() => expect(slot("third").textContent).toContain("grid.txt"));
  expect(slot("first").clientHeight).toBeGreaterThan(slot("third").clientHeight);
  await selectAxis("Three columns");
  await vi.waitFor(() => {
    expect(slot("first").clientHeight).toBe(slot("third").clientHeight);
    expect(slot("third").getBoundingClientRect().x).toBeGreaterThan(
      slot("second").getBoundingClientRect().x,
    );
  });
  const left = screen.getByRole("separator", { name: "Resize left column" });
  const right = screen.getByRole("separator", { name: "Resize right column" });
  const widths = () => ["first", "second", "third"].map((name) => slot(name).clientWidth);
  const initial = widths();
  (left.element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() => expect(widths()[0]).toBeGreaterThan(initial[0]!));
  (right.element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowLeft}");
  await vi.waitFor(() => expect(widths()[2]).toBeGreaterThan(initial[2]!));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(widths()).toEqual(initial));
  expect(siblingEditor()).toBe(keptEditor);
  await selectAxis("Four panes");
  panel.open(mainRef, "files");
  await vi.waitFor(() =>
    expect(slot("fourth")?.querySelector('[aria-label="Source files"]')).toBeTruthy(),
  );
  expect(siblingEditor()).toBe(keptEditor);
  expect(slot("third").getBoundingClientRect().x).toEqual(slot("first").getBoundingClientRect().x);
  expect(slot("fourth").getBoundingClientRect().y).toEqual(slot("third").getBoundingClientRect().y);
  await page.viewport(360, 760);
  const panes = page.getByRole("group", { name: "Workspace panes" });
  await expect.element(panes).toBeVisible();
  expect(panes.element().scrollWidth).toBeLessThanOrEqual(panes.element().clientWidth);
  await page.getByRole("button", { name: "Second pane", exact: true }).click();
  await vi.waitFor(() => expect(shown(keptEditor!)).toBe(true));
  expect(shown(slot("fourth"))).toBe(false);
  await page.getByRole("button", { name: "Fourth pane", exact: true }).click();
  await expect.element(page.getByRole("region", { name: "Source files" })).toBeVisible();
  await page.viewport(1740, 980);
  await screen.getByRole("button", { name: "Close First pane", exact: true }).click();
  await vi.waitFor(() => expect(slot("first")).toBeNull());
  expect(siblingEditor()).toBe(keptEditor);
  await page.elementLocator(keptEditor!).click();
  await selectAxis("Keep current pane");
  expect(state().workspaceSplit).toBeUndefined();
  expect(state().activeSurfaceId).toBe("side-chat:" + sibling.id);
  expect(editable(childCol()).textContent).toContain("Other draft");
});
