import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { setTheme } from "~/hooks/useTheme";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("opens merged settings, follows old bookmarks and keeps the selected environment", async () => {
  using _environment = installFakeEnvironment([threadWithHistory("settings", 0)]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "zh",
    appLocale: "zh-CN",
    panelAnimationDurationMs: 0,
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  startI18n();
  await whenLocaleReady();
  setTheme("light");
  await page.viewport(1440, 960);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/settings?machine=${ENVIRONMENT_ID}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  await expect.poll(() => router.state.location.pathname).toBe("/settings/general");
  await expect
    .element(screen.getByRole("heading", { name: "通用与通知", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "更多设置" })).not.toBeInTheDocument();
  expect(router.state.location.search).toMatchObject({ machine: ENVIRONMENT_ID });
  await vi.waitFor(() => {
    expect(screen.container.querySelector("#display")).not.toBeNull();
    expect(screen.container.querySelector("#in-app-notifications")).not.toBeNull();
  });
  await screen.getByRole("link", { name: "语音", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe("/settings/voice");
  await expect.element(screen.getByRole("link", { name: "通用与通知" })).toBeVisible();
  await router.navigate({ to: "/settings/companions", search: { machine: ENVIRONMENT_ID } });
  await expect.poll(() => router.state.location.pathname).toBe("/settings/appearance");
  await vi.waitFor(() => {
    expect(document.activeElement?.id).toBe("composer-companions");
    const content = screen.container.querySelector("[data-settings-page-scroll]");
    expect(content?.querySelector("#theme")).toBeTruthy();
    expect(content?.querySelector("#composer-rich-text")).toBeTruthy();
    expect(content?.querySelector("#composer-companions")).toBeTruthy();
    expect(screen.container.querySelectorAll("[data-settings-page-scroll]")).toHaveLength(1);
  });
  expect(router.state.location.search).toMatchObject({ machine: ENVIRONMENT_ID });
  await screen.getByRole("button", { name: "记忆库", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe("/settings/memory");

  const reports = screen.getByRole("link", { name: "任务成果" });
  await expect.element(reports, { timeout: 3000 }).toBeVisible();
  await reports.click();
  await expect.element(reports).toHaveAttribute("aria-current", "page");
  expect(router.state.location.search).toMatchObject({ machine: ENVIRONMENT_ID, view: "reports" });

  const decisions = screen.getByRole("link", { name: "项目决定" });
  await expect.element(decisions, { timeout: 3000 }).toBeVisible();
  await decisions.click();
  await expect.element(decisions).toHaveAttribute("aria-current", "page");
  expect(router.state.location.search).not.toHaveProperty("view");

  // At compact widths the sidebar shows icons but retains labeled direct routes.
  await page.viewport(720, 880);
  await screen.getByRole("button", { name: "通用与通知", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe("/settings/general");
  await screen.getByRole("button", { name: "模型与分工" }).click();
  await expect.poll(() => router.state.location.pathname).toBe("/settings/models");

  await router.navigate({ to: "/settings/diffs", search: { machine: "offline-fixture" } });
  await expect.poll(() => router.state.location.pathname).toBe("/settings/source-control");
  await vi.waitFor(() => {
    expect(screen.container.querySelector("#hide-whitespace-changes")).not.toBeNull();
    expect(screen.container.querySelector("#source-control-defaults")).toBeNull();
  });
});
