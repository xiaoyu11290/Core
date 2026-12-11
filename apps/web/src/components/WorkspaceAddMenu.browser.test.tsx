import "~/index.css";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { DiscussionTools } from "./chat/DiscussionTools";
import { DiscussionAddTarget, DiscussionToolbarTarget } from "./chat/WorkspacePanelNavigation";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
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

it("opens new workspace content from one plus, in the active discussion, and only switches existing tools from the ellipsis", async () => {
  await page.viewport(1210, 790);
  const main = threadWithHistory("workspace-add-main", 1);
  const child = {
    ...threadWithHistory("workspace-add-child", 1),
    workerOf: main.id,
  };
  using _environment = installFakeEnvironment([main, child], {
    acceptCommands: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    appLocale: "en",
    panelAnimationDurationMs: 0,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const mainRef = scopeThreadRef(ENVIRONMENT_ID, main.id);
  const childRef = scopeThreadRef(ENVIRONMENT_ID, child.id);
  const panels = useRightPanelStore.getState();
  const surfaces = (ref: typeof mainRef) =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).surfaces;
  panels.openSideChat(mainRef, child.id, main.id);

  const plus = screen.getByRole("button", { name: "Add discussion tool", exact: true });
  const operations = screen.getByRole("button", { name: "Discussion tools", exact: true });
  const childEditor = screen.getByRole("textbox", { name: `Message ${child.title}`, exact: true });
  await expect.element(plus).toBeVisible();
  expect(screen.getByRole("button", { name: "Add panel surface", exact: true }).query()).toBeNull();
  const baselineMain = surfaces(mainRef);
  await childEditor.fill("Keep the draft in this discussion");

  // The existing New Surface shortcut must open the same menu, not the ellipsis.
  const mod = /Mac/i.test(navigator.platform) ? "Meta" : "Control";
  await userEvent.keyboard(`{${mod}>}t{/${mod}}`);
  const files = () => page.getByRole("menuitem", { name: /^Files(?:\s+F)?$/ });
  await expect.element(files()).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: /^Terminal(?:\s+T)?$/ })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(plus).toHaveFocus();

  await plus.click();
  await files().click();
  await vi.waitFor(() => {
    expect(
      surfaces(childRef).some(
        (surface) =>
          surface.kind === "files" || (surface.kind === "project" && surface.view === "context"),
      ),
    ).toBe(true);
  });
  expect(surfaces(mainRef)).toEqual(baselineMain);
  const back = screen.getByRole("button", { name: "Back to discussion", exact: true });
  await expect.element(back).toBeVisible();
  await back.click();
  await expect.element(childEditor).toHaveTextContent("Keep the draft in this discussion");

  await operations.click();
  const paneOperations = page.elementLocator(
    document.querySelector("[data-discussion-tools-menu]")!,
  );
  expect(paneOperations.getByRole("menuitem", { name: /^Terminal/ }).query()).toBeNull();
  expect(
    paneOperations.getByRole("menuitem", { name: /New browser tab|More tools/ }).query(),
  ).toBeNull();
  // An existing Files pane is still discoverable here; reopening it is not "add".
  await expect
    .element(paneOperations.getByRole("menuitem", { name: "Files", exact: true }))
    .toBeVisible();

  await userEvent.keyboard("{Escape}");
  await page.viewport(360, 780);
  const compactPlus = page
    .getByRole("dialog", { name: "Workspace panel" })
    .getByRole("button", { name: "Add discussion tool", exact: true });
  await expect.element(compactPlus).toBeVisible();
  await compactPlus.click();
  await expect.element(files()).toBeVisible();
  await userEvent.keyboard("{Escape}");
});

it("opens configured browser profiles inside plus without leaking the click event as a profile id", async () => {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    browserProfiles: [{ id: "synthetic-research", name: "Research browser", kind: "persistent" }],
  });
  const toolbar = document.createElement("div");
  const add = document.createElement("div");
  document.body.append(toolbar, add);
  const openBrowser = vi.fn();
  const openProfile = vi.fn();
  const noop = () => {};
  const toolFor = (key: string, browser: () => void) => (
    <DiscussionTools
      threadKey={key}
      active={null}
      surfaces={[]}
      discussionActions={null}
      titleOf={() => ""}
      onActivate={noop}
      onClose={noop}
      onBack={undefined}
      onFiles={undefined}
      onBrowser={browser}
      onAddBrowserInProfile={openProfile}
      onTerminal={undefined}
      onDiff={undefined}
      onPullRequest={undefined}
      onPullRequests={undefined}
      onDevice={undefined}
    />
  );
  const otherBrowser = vi.fn();
  try {
    await using _screen = await render(
      <DiscussionToolbarTarget value={{ element: toolbar, threadKey: "active-discussion" }}>
        <DiscussionAddTarget
          value={{
            element: add,
            threadKey: "active-discussion",
            sharedActions: null,
            onShortcut: () => undefined,
          }}
        >
          {toolFor("active-discussion", openBrowser)}
          {toolFor("other-discussion", otherBrowser)}
        </DiscussionAddTarget>
      </DiscussionToolbarTarget>,
    );
    expect(add.querySelectorAll("[data-discussion-add]")).toHaveLength(1);
    expect(toolbar.querySelectorAll("[data-discussion-tools]")).toHaveLength(1);
    const plus = page.getByRole("button", { name: "Add discussion tool", exact: true });
    await plus.click();
    const browser = page.getByRole("menuitem", { name: /^Browser(?:\s+B)?$/ });
    await expect.element(browser).toBeVisible();
    expect(page.getByRole("menuitem", { name: /^Terminal/ }).query()).toBeNull();
    expect(page.getByRole("menuitem", { name: /^Files/ }).query()).toBeNull();
    browser.element().focus();
    await userEvent.keyboard("{ArrowRight}");
    await page.getByRole("menuitem", { name: "Research browser", exact: true }).click();
    expect(openProfile).toHaveBeenCalledExactlyOnceWith("synthetic-research");
    expect(openBrowser).not.toHaveBeenCalled();

    await plus.click();
    browser.element().focus();
    await userEvent.keyboard("{ArrowRight}");
    await page.getByRole("menuitem", { name: "New browser tab", exact: true }).click();
    expect(openBrowser).toHaveBeenCalledExactlyOnceWith();
    expect(otherBrowser).not.toHaveBeenCalled();
  } finally {
    toolbar.remove();
    add.remove();
  }
});
