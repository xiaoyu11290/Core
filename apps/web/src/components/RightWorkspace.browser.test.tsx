import "~/index.css";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import type { ProjectReadFileInput } from "@t3tools/contracts";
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

it("splits only the right workspace, retains real views, and restores drafts on wide and compact screens", async () => {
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
  const main = withFile("workspace-split-main", "main-notes.txt");
  const child = { ...withFile("workspace-split-discussion", "notes.txt"), workerOf: main.id };
  using _env = installFakeEnvironment([main, child], {
    acceptCommands: true,
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  const reads: string[] = [];
  using _read = answerRpc("projects.readFile", ({ relativePath }: ProjectReadFileInput) => {
    reads.push(relativePath);
    return Effect.succeed({
      relativePath,
      contents: relativePath,
      byteLength: relativePath.length,
      truncated: false,
    });
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    appLocale: "en",
    panelAnimationDurationMs: 100,
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  const path = `/${ENVIRONMENT_ID}/${main.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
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
    pointer("pointerup", 21);
    expect(slot("first").getBoundingClientRect()[axis]).toBeCloseTo(initial + 21, 0);
  };
  await dragWhileHeld("width");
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
