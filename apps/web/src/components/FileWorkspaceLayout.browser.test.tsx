import "~/index.css";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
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

it("keeps both conversations and their active file mounted across focus, restore and width changes", async () => {
  await page.viewport(1880, 950);
  const main = threadWithHistory("layout-main", 1);
  const child = { ...threadWithHistory("layout-discussion", 1), workerOf: main.id };
  using _env = installFakeEnvironment([main, child], {
    acceptCommands: true,
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  using _read = answerRpc("projects.readFile", ({ relativePath }: ProjectReadFileInput) =>
    Effect.succeed({
      relativePath,
      contents: relativePath,
      byteLength: relativePath.length,
      truncated: false,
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
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const mainRef = scopeThreadRef(ENVIRONMENT_ID, main.id);
  const childRef = scopeThreadRef(ENVIRONMENT_ID, child.id);
  const panel = useRightPanelStore.getState();
  panel.openSideChat(mainRef, child.id, main.id);
  panel.openFile(childRef, "notes.txt");
  const layout = screen.getByRole("button", { name: "Panel layout", exact: true });
  await expect.element(page.getByRole("separator", { name: "Resize file panel" })).toBeVisible();
  expect(layout.query()).toBeNull();
  const workspace = document.querySelector<HTMLElement>('[data-chat-workspace="main"]')!;
  const column = (role: string) =>
    document.querySelector<HTMLElement>(`[data-chat-workspace="${role}"] > [data-chat-column]`);
  const editor = (role: string) =>
    column(role)?.querySelector<HTMLElement>(
      '[data-workspace-area="composer"] [contenteditable="true"]',
    );
  const fileHost = () =>
    document.querySelector<HTMLElement>(
      "[data-workspace-discussion-group] > [data-right-panel-surface-content]",
    ) ??
    document.querySelector<HTMLElement>(
      '[data-chat-workspace="embedded"] > [data-right-panel-surface-content]',
    ) ??
    document.querySelector<HTMLElement>("[data-workspace-motion-pane=file]");
  const panes = () =>
    [column("main"), column("embedded"), fileHost()].map((el) =>
      !el || el.closest("[inert]") ? 0 : Math.round(el.getBoundingClientRect().width),
    );
  const show = (flags: boolean[]) => {
    const where = new Error("Workspace transition").stack;
    return vi.waitFor(() =>
      expect(
        panes().map((w) => w > 20),
        where,
      ).toEqual(flags),
    );
  };
  const collapse = async (pane: string, divider: string) => {
    const handle = page.getByRole("separator", { name: divider, exact: true });
    await handle.hover();
    const actions = handle.element().nextElementSibling!;
    const button = page
      .elementLocator(actions)
      .getByRole("button", { name: "Collapse " + pane, exact: true });
    await button.click({ timeout: 4000 });
  };
  const restore = (pane: string) =>
    page.getByRole("button", { name: "Show " + pane, exact: true }).click({ timeout: 4000 });
  const outer = "Resize workspace panel",
    inner = "Resize file panel";
  await show([true, true, true]);
  expect(Math.min(...panes())).toBeGreaterThanOrEqual(350);
  await vi.waitFor(() => expect(editor("embedded")).toBeTruthy());
  const mainEditor = editor("main")!,
    childEditor = editor("embedded")!,
    host = fileHost()!;
  await page.elementLocator(mainEditor).fill("main draft");
  await page.elementLocator(childEditor).fill("side draft");
  using motions = vi.spyOn(Element.prototype, "animate");
  const paneMotions = () =>
    motions.mock.contexts.filter(
      (el) => el instanceof HTMLElement && el.hasAttribute("data-workspace-motion-pane"),
    ).length;
  const separator = page.getByRole("separator", { name: inner });
  const before = panes()[2]!;
  (separator.element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() => expect(panes()[2]).toBeLessThan(before));
  const handle = separator.element() as HTMLElement;
  const dragStart = panes()[2]!;
  // Synthetic events cannot capture a native pointer in headless Chromium.
  using _capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
  const pointer = { bubbles: true, cancelable: true, pointerId: 17, button: 0 };
  const x = handle.getBoundingClientRect().left + 1;
  handle.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: x }));
  handle.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX: x + 13 }));
  handle.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: x + 13 }));
  await vi.waitFor(() => expect(panes()[2]).toBeLessThan(dragStart));
  expect(paneMotions()).toBe(0);
  const outerSeam = page.getByRole("separator", { name: outer });
  (outerSeam.element() as HTMLElement).focus();
  await userEvent.keyboard("{End}");
  const beforeOuter = panes()[0]!;
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() => expect(panes()[0]).toBeGreaterThan(beforeOuter));
  expect(
    screen.getByRole("button", { name: "Back to discussion", exact: true }).query(),
  ).toBeNull();

  await collapse("main chat", outer);
  await show([false, true, true]);
  const collapsedMain = page.getByRole("button", { name: "Show main chat", exact: true });
  (collapsedMain.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(document.activeElement).toBe(mainEditor));
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    await vi.waitFor(() => expect(paneMotions()).toBeGreaterThan(0));
  await show([true, true, true]);
  await collapse("side chat", inner);
  await show([true, false, true]);
  // The ordinary right panel shortcut restores the previous pair without losing the document.
  const togglePanel = () =>
    page
      .elementLocator(
        workspace.querySelector<HTMLElement>(
          ":scope > [data-workspace-titlebar-controls] [data-right-panel-toggle]",
        )!,
      )
      .click({ timeout: 4000 });
  await togglePanel();
  await show([true, false, false]);
  await togglePanel();
  await show([true, false, true]);
  panel.openFile(childRef, "another-note.txt");
  await show([true, false, true]);
  await restore("side chat");
  await show([true, true, true]);
  await collapse("file", inner);
  await show([true, true, false]);
  const beforePressure = paneMotions();
  workspace.style.setProperty("max-width", "700px");
  await show([false, true, false]);
  workspace.style.removeProperty("max-width");
  await show([true, true, false]);
  expect(paneMotions()).toBe(beforePressure);
  await restore("file");
  await show([true, true, true]);
  expect(editor("main")).toBe(mainEditor);
  expect(editor("embedded")).toBe(childEditor);
  expect(fileHost()).toBe(host);
  expect(mainEditor.textContent).toContain("main draft");
  expect(childEditor.textContent).toContain("side draft");
  panel.openFile(mainRef, "main-notes.txt");
  await show([true, true, true]);
  await vi.waitFor(() => expect(fileHost()?.textContent).toContain("main-notes.txt"));
  expect(editor("embedded")).toBe(childEditor);
  // Shrinking and growing without folding restores the three panes.
  workspace.style.setProperty("max-width", "700px");
  await show([false, false, true]);
  await restore("side chat");
  await show([false, true, false]);
  workspace.style.removeProperty("max-width");
  await show([true, true, true]);
  await collapse("side chat", inner);
  await show([true, false, true]);
  workspace.style.setProperty("max-width", "1050px");
  await show([true, false, true]);
  panel.openSideChat(mainRef, child.id, main.id);
  await show([false, true, true]);
  await vi.waitFor(() => expect(fileHost()?.textContent).toContain("main-notes.txt"));
  panel.closeSurface(mainRef, `side-chat:${child.id}`);
  await vi.waitFor(() => expect(column("embedded")).toBeNull());
  expect(page.getByRole("button", { name: "Show side chat", exact: true }).query()).toBeNull();
  workspace.style.setProperty("max-width", "600px");
  await show([false, false, true]);
  await restore("main chat");
  await show([true, false, false]);
  expect(editor("main")).toBe(mainEditor);
  expect(router.state.location.pathname).toBe(path);
  // Interactive designs use an existing browser tab, not a new editor or a new thread.
  workspace.style.removeProperty("max-width");
  panel.openSideChat(mainRef, child.id, main.id);
  panel.openBrowser(childRef, "design-review-tab");
  await show([true, true, true]);
  await collapse("main chat", outer);
  await show([false, true, true]);
  await restore("main chat");
  await show([true, true, true]);
});
