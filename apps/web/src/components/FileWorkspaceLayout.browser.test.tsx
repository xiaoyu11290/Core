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
  await expect.element(layout).toBeVisible();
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
    );
  const panes = () =>
    [column("main"), column("embedded"), fileHost()].map((el) =>
      !el || el.closest("[inert]") ? 0 : Math.round(el.getBoundingClientRect().width),
    );
  const show = (flags: boolean[]) =>
    vi.waitFor(() => {
      expect(panes().map((w) => w > 20)).toEqual(flags);
    });
  const choose = async (name: string) => {
    await layout.click({ timeout: 4000 });
    await page.getByRole("menuitemradio", { name, exact: true }).click({ timeout: 3000 });
  };
  await show([true, true, true]);
  expect(Math.min(...panes())).toBeGreaterThanOrEqual(350);
  await vi.waitFor(() => expect(editor("embedded")).toBeTruthy());
  const mainEditor = editor("main")!,
    childEditor = editor("embedded")!,
    host = fileHost()!;
  await page.elementLocator(mainEditor).fill("main draft");
  await page.elementLocator(childEditor).fill("side draft");
  await layout.click({ timeout: 4000 });
  await userEvent.keyboard("{Escape}");
  await expect.element(layout).toHaveFocus();
  const separator = page.getByRole("separator", { name: "Resize file panel" });
  const before = panes()[2]!;
  (separator.element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() => expect(panes()[2]).toBeLessThan(before));
  await screen.getByRole("button", { name: "Back to discussion", exact: true }).click();
  await show([true, true, false]);
  await choose("Main chat + side chat");
  await show([true, true, false]);
  await choose("Main chat + file");
  await show([true, false, true]);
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
  await choose("Side chat + file");
  await show([false, true, true]);
  await choose("Main chat + side chat");
  workspace.style.setProperty("max-width", "700px");
  await show([false, true, false]);
  workspace.style.removeProperty("max-width");
  await show([true, true, false]);
  await choose("Focus file");
  await show([false, false, true]);
  await choose("Focus main chat");
  await show([true, false, false]);
  await choose("Focus side chat");
  await show([false, true, false]);
  await choose("Automatic split");
  // Resize the actual workspace, not the viewport: mirrors opening a project rail.
  workspace.style.setProperty("max-width", "1050px");
  await show([false, true, true]);
  expect(panes()[1]).toBeGreaterThan(350);
  workspace.style.setProperty("max-width", "700px");
  await show([false, false, true]);
  await choose("Focus side chat");
  await show([false, true, false]);
  await choose("Automatic split");
  workspace.style.removeProperty("max-width");
  await show([true, true, true]);
  expect(editor("main")).toBe(mainEditor);
  expect(editor("embedded")).toBe(childEditor);
  expect(fileHost()).toBe(host);
  expect(mainEditor.textContent).toContain("main draft");
  expect(childEditor.textContent).toContain("side draft");
  // Opening a document from the main chat preserves the open discussion and its draft.
  panel.openFile(mainRef, "main-notes.txt");
  await show([true, true, true]);
  expect(editor("embedded")).toBe(childEditor);
  expect(childEditor.textContent).toContain("side draft");
  workspace.style.setProperty("max-width", "1050px");
  await show([true, false, true]);
  await choose("Side chat + file");
  await show([false, true, true]);
  panel.openFile(childRef, "child-notes.txt");
  await show([false, true, true]);
  await vi.waitFor(() => expect(fileHost()?.textContent).toContain("child-notes.txt"));
  workspace.style.removeProperty("max-width");
  await choose("Automatic split");
  await show([true, true, true]);
  panel.openFile(mainRef, "main-notes.txt");
  await vi.waitFor(() => expect(fileHost()?.textContent).toContain("main-notes.txt"));
  panel.closeSurface(mainRef, `side-chat:${child.id}`);
  await vi.waitFor(() => expect(column("embedded")).toBeNull());
  await layout.click();
  expect(page.getByRole("menuitemradio", { name: "Focus side chat" }).query()).toBeNull();
  await userEvent.keyboard("{Escape}");
  workspace.style.setProperty("max-width", "600px");
  await choose("Focus main chat");
  await show([true, false, false]);
  expect(editor("main")).toBe(mainEditor);
  expect(router.state.location.pathname).toBe(path);

  // An explicit request for a discussion wins even when a main-owned document was focused.
  panel.openSideChat(mainRef, child.id, main.id);
  await show([false, true, false]);
  workspace.style.setProperty("max-width", "1050px");
  await show([false, true, true]);
  await vi.waitFor(() => expect(fileHost()?.textContent).toContain("main-notes.txt"));
  await choose("Focus file");
  await show([false, false, true]);
  panel.openSideChat(mainRef, child.id, main.id);
  await show([false, true, true]);
  panel.openFile(mainRef, "main-notes.txt");
  await show([true, false, true]);

  // Interactive designs use an existing browser tab, not a new editor or a new thread.
  workspace.style.removeProperty("max-width");
  panel.openSideChat(mainRef, child.id, main.id);
  panel.openBrowser(childRef, "design-review-tab");
  await show([true, true, true]);
  await choose("Focus preview");
  await show([false, false, true]);
  await choose("Automatic split");
  await show([true, true, true]);
});
