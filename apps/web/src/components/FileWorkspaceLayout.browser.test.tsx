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
  const main = withFile("layout-main", "main-notes.txt");
  const child = { ...withFile("layout-discussion", "notes.txt"), workerOf: main.id };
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
  const childRef = scopeThreadRef(ENVIRONMENT_ID, child.id);
  const panel = useRightPanelStore.getState();
  panel.openSideChat(mainRef, child.id, main.id);

  await expect
    .element(screen.getByRole("button", { name: "Discussion tools", exact: true }))
    .toBeVisible();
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
  const back = (owner: "main chat" | "discussion") =>
    screen.getByRole("button", { name: "Back to " + owner, exact: true });
  const open = async (role: "main" | "embedded") => {
    const link = column(role)!.querySelector<HTMLAnchorElement>(".chat-markdown-file-link")!;
    await page.elementLocator(link).click();
  };
  await show([true, true, false]);
  await vi.waitFor(() => expect(editor("embedded")).toBeTruthy());
  const mainEditor = editor("main")!,
    childEditor = editor("embedded")!;
  await page.elementLocator(mainEditor).fill("main draft");
  await page.elementLocator(childEditor).fill("side draft");
  await open("embedded");
  await show([true, false, true]);
  panel.openSideChat(mainRef, child.id, main.id);
  await show([true, true, false]);
  await open("embedded");
  await show([true, false, true]);
  const sizes = panes();
  expect(Math.abs(sizes[0]! - sizes[2]!)).toBeLessThan(8);
  await screen.getByRole("button", { name: "Maximize panel", exact: true }).first().click();
  await show([false, false, true]);
  await screen.getByRole("button", { name: "Restore panel size", exact: true }).first().click();
  await show([true, false, true]);
  const host = fileHost()!;
  const filePane = page.elementLocator(host);
  const hideExplorer = filePane.getByRole("button", { name: "Hide file explorer", exact: true });
  await hideExplorer.click();
  await expect
    .element(filePane.getByRole("separator", { name: "Resize file explorer" }))
    .not.toBeInTheDocument();
  await filePane.getByRole("button", { name: "Show file explorer", exact: true }).click();
  await expect
    .element(filePane.getByRole("separator", { name: "Resize file explorer" }))
    .toBeVisible();
  const previousReads = reads.filter((path) => path === "notes.txt").length;
  await filePane.getByRole("button", { name: "Reload file", exact: true }).click();
  await expect
    .poll(() => reads.filter((path) => path === "notes.txt").length)
    .toBeGreaterThan(previousReads);
  expect(childEditor.textContent).toContain("side draft");
  const inner = "Resize workspace panel";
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
  await vi.waitFor(() =>
    expect(document.querySelector<HTMLElement>("[data-resize-guide]")?.style.transform).toContain(
      "13px",
    ),
  );
  expect(panes()[2]).toBe(dragStart);
  handle.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: x + 13 }));
  expect(document.querySelector("[data-resize-guide]")).toBeNull();
  await vi.waitFor(() => expect(panes()[2]).toBeLessThan(dragStart));
  const switcher = screen.getByRole("button", { name: /^Switch view ·/ });
  await switcher.click();
  await page.getByRole("menuitem", { name: /Thread layout-main/ }).click();
  await show([true, false, true]);
  expect(fileHost()).toBe(host);
  await switcher.click();
  await page.getByRole("menuitem", { name: /Thread layout-discussion/ }).click();
  await show([true, true, false]);
  await open("embedded");
  await show([true, false, true]);
  expect(fileHost()).toBe(host);
  const returnToChild = back("discussion");
  (returnToChild.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await show([true, true, false]);
  await vi.waitFor(() => expect(column("embedded")?.contains(document.activeElement)).toBe(true));
  expect(fileHost()).toBe(host);
  expect(editor("main")).toBe(mainEditor);
  expect(editor("embedded")).toBe(childEditor);
  expect(mainEditor.textContent).toContain("main draft");
  expect(childEditor.textContent).toContain("side draft");
  await open("main");
  await show([true, false, true]);
  await vi.waitFor(() => expect(fileHost()?.textContent).toContain("main-notes.txt"));
  const outer = page.getByRole("separator", { name: "Resize workspace panel" });
  (outer.element() as HTMLElement).focus();
  const oldMain = panes()[0]!;
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() => expect(panes()[0]).toBeGreaterThan(oldMain));
  await back("main chat").click();
  await show([true, true, false]);

  // The narrow workspace shows the selected document, with Back returning to the originating chat.
  await page.viewport(360, 800);
  await show([true, false, false]);
  await open("main");
  await show([false, false, true]);
  await back("main chat").click();
  await show([true, false, false]);
  panel.openSideChat(mainRef, child.id, main.id);
  await show([false, true, false]);
  await open("embedded");
  await show([false, false, true]);
  const headerButtonsReachable = () => {
    const bar = document.querySelector<HTMLElement>("[data-right-panel-tabbar]")!;
    for (const button of bar.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")) {
      const box = button.getBoundingClientRect();
      if (!box.width || !box.height || button.closest("[hidden],[inert]")) continue;
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      expect(button.contains(hit), button.getAttribute("aria-label") ?? undefined).toBe(true);
    }
  };
  headerButtonsReachable();
  await page.viewport(320, 680);
  await vi.waitFor(headerButtonsReachable);
  await switcher.click();
  await expect.element(page.getByRole("menuitem", { name: "Files", exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await back("discussion").click();
  await show([false, true, false]);
  await page.viewport(1880, 950);
  await show([true, true, false]);

  // A retained file can be reopened from the conversation; Close is still a tab action, not Back.
  await open("main");
  await show([true, false, true]);
  await screen.getByRole("button", { name: "Close file", exact: true }).click();
  await show([true, true, false]);
  expect(router.state.location.pathname).toBe(path);
  await open("embedded");
  await show([true, false, true]);
  await screen.getByRole("button", { name: "Close file", exact: true }).click();
  await show([true, true, false]);
  panel.openBrowser(childRef, "design-review-tab");
  await show([true, false, true]);
  await back("discussion").click();
  await show([true, true, false]);
});
