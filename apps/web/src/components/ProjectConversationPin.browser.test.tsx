import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { readThreadShell } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";
import {
  dispatchedCommands,
  emitShellThreadUpdate,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  PROJECT_ID,
  runningRun,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("keeps the pinned conversation above a later completion without stealing focus or changing the route", async () => {
  await page.viewport(1440, 900);
  const main = { ...threadWithHistory("pin-fixture-main", 1), title: "Project home" };
  const target = { ...threadWithHistory("b-pin-target", 1), title: "Design notes" };
  const other = { ...threadWithHistory("a-running", 1), title: "Ordinary discussion" };
  const running = {
    ...other,
    runs: [runningRun(other.id, "run-in-progress", 1, "synthetic-message")],
  };
  const targetRef = { environmentId: ENVIRONMENT_ID, threadId: target.id };
  const otherRef = { environmentId: ENVIRONMENT_ID, threadId: other.id };
  const keys = [scopedThreadKey(targetRef), scopedThreadKey(otherRef)];
  const orderStorageKey = "core:sidebar-conversation-order:v1";
  const previousOrder = localStorage.getItem(orderStorageKey);
  using _order = {
    [Symbol.dispose]: () => {
      if (previousOrder === null) localStorage.removeItem(orderStorageKey);
      else localStorage.setItem(orderStorageKey, previousOrder);
    },
  };
  localStorage.removeItem(orderStorageKey);
  const previousExpansion = useUiStateStore.getState().projectExpandedById;
  using _expansion = {
    [Symbol.dispose]: () => useUiStateStore.setState({ projectExpandedById: previousExpansion }),
  };
  useUiStateStore.setState({ projectExpandedById: {} });
  using _environment = installFakeEnvironment([main, running, target], {
    acceptCommands: true,
    projectOrganization: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const initialPath = `/${ENVIRONMENT_ID}/${main.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [initialPath] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const folder = screen.getByRole("navigation", { name: "render", exact: true });
  await folder.getByRole("button", { name: "Expand render" }).click();
  const targetLabel = folder.getByText(target.title, { exact: true });
  await expect.element(targetLabel).toBeVisible();
  const pinnedNode = targetLabel.element().closest<HTMLElement>("[data-sidebar-row]")!;
  const visibleOrder = () =>
    [...folder.element().querySelectorAll<HTMLElement>("[data-thread-item] [data-sidebar-row]")]
      .map((row) => row.dataset.sidebarRow)
      .filter((key) => key && keys.includes(key));

  expect(visibleOrder()).toEqual([keys[1], keys[0]]);
  pinnedNode.focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await page.getByRole("menuitem", { name: "Pin thread", exact: true }).click();
  await expect
    .poll(() =>
      dispatchedCommands().some(
        (command) => command.type === "thread.pin" && command.threadId === target.id,
      ),
    )
    .toBe(true);
  const pinnedAt = DateTime.makeUnsafe("2026-03-17T20:00:00Z");
  await act(() =>
    emitShellThreadUpdate(target, { pinnedAt, pinOrderKey: "V", updatedAt: pinnedAt }),
  );
  await expect.poll(visibleOrder).toEqual(keys);
  pinnedNode.focus();

  const later = DateTime.makeUnsafe("2026-03-17T21:00:00Z");
  await act(() => emitShellThreadUpdate(other, { updatedAt: later }));
  await expect.poll(() => readThreadShell(otherRef)?.updatedAt).toBe(DateTime.formatIso(later));
  expect(visibleOrder()).toEqual(keys);
  expect(
    folder.element().querySelectorAll(`[data-sidebar-row="${CSS.escape(keys[0]!)}"]`),
  ).toHaveLength(1);
  expect(document.activeElement).toBe(pinnedNode);
  expect(router.state.location.pathname).toBe(initialPath);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${target.id}`);

  // Manual reordering applies within the pinned group.
  await act(() =>
    emitShellThreadUpdate(other, { pinnedAt: later, pinOrderKey: "W", updatedAt: later }),
  );
  await expect.poll(() => readThreadShell(otherRef)?.pinOrderKey).toBe("W");
  expect(visibleOrder()).toEqual(keys);
  const otherNode = folder
    .getByText(other.title, { exact: true })
    .element()
    .closest<HTMLElement>("[data-sidebar-row]")!;
  const destination = otherNode.getBoundingClientRect();
  const landingY = destination.top + destination.height * 0.75;
  const transfer = new DataTransfer();
  await act(() => {
    for (const [type, node] of [
      ["dragstart", pinnedNode],
      ["dragover", otherNode],
      ["drop", otherNode],
    ] as const) {
      node.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          clientY: landingY,
        }),
      );
    }
  });
  await expect.poll(visibleOrder).toEqual([keys[1], keys[0]]);
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${target.id}`);
});
