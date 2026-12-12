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
  CODEX_PROVIDER,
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

it("edits conversations and notifications directly and retains the environment across settings", async () => {
  using _environment = installFakeEnvironment([threadWithHistory("settings", 0)], {
    providers: [
      CODEX_PROVIDER,
      {
        ...CODEX_PROVIDER,
        instanceId: "cursor",
        driver: "cursor",
        displayName: "Cursor",
        auth: { status: "authenticated", label: "Local test account" },
      },
    ],
  });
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
  await expect.element(screen.getByRole("heading", { name: "常规", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "更多设置" })).not.toBeInTheDocument();
  expect(router.state.location.search).toMatchObject({ machine: ENVIRONMENT_ID });
  await vi.waitFor(() => {
    expect(screen.container.querySelector("#send-shortcut")).not.toBeNull();
    expect(screen.container.querySelector("#follow-up-behavior")).not.toBeNull();
    expect(screen.container.querySelector("#in-app-notifications")).toBeNull();
    expect(screen.container.querySelector("main header a")).toBeNull();
  });
  await screen.getByRole("button", { name: "主对话与任务", exact: true }).click();
  const normal = screen.getByRole("radio", { name: "正常", exact: true });
  await expect.element(normal).toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "仔细", exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "发送账号", exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "执行权限", exact: true }))
    .not.toBeInTheDocument();
  await vi.waitFor(() =>
    expect(screen.container.querySelector("#default-permissions [role=combobox]")).not.toBeNull(),
  );
  await screen.getByRole("button", { name: "模型与分工", exact: true }).click();
  await expect.element(screen.getByRole("switch", { name: "显示分工备注" })).toBeVisible();
  await router.navigate({ to: "/settings/code-safety", search: { machine: ENVIRONMENT_ID } });
  await expect.poll(() => router.state.location.pathname).toBe("/settings/core");
  await router.navigate({
    to: "/settings/profile",
    search: { machine: ENVIRONMENT_ID, instanceId: "codex" },
  });
  await expect.poll(() => router.state.location.pathname).toBe("/settings/providers");
  expect(router.state.location.search).toMatchObject({
    machine: ENVIRONMENT_ID,
    instanceId: "codex",
  });
  await expect.element(screen.getByRole("heading", { name: "多账号管理" })).toBeVisible();
  await screen.getByRole("button", { name: "通知", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe("/settings/attention");
  const alertSwitch = screen.getByRole("switch", { name: "应用内通知" });
  await expect.element(alertSwitch).toBeVisible();
  const oldValue = alertSwitch.element().getAttribute("aria-checked");
  await alertSwitch.click();
  await expect
    .element(alertSwitch)
    .toHaveAttribute("aria-checked", oldValue === "true" ? "false" : "true");
  await screen.getByRole("button", { name: "语音输入", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe("/settings/voice");
  await router.navigate({ to: "/settings/general", hash: "in-app-notifications" });
  await expect.poll(() => router.state.location.pathname).toBe("/settings/attention");
  await expect
    .element(alertSwitch)
    .toHaveAttribute("aria-checked", oldValue === "true" ? "false" : "true");
  await router.navigate({ to: "/settings/companions", search: { machine: ENVIRONMENT_ID } });
  await expect.poll(() => router.state.location.pathname).toBe("/settings/appearance");
  await vi.waitFor(() => {
    expect(document.activeElement?.id).toBe("composer-companions");
    const content = screen.container.querySelector("[data-settings-page-scroll]");
    expect(content?.querySelector("#theme")).toBeTruthy();
    expect(content?.querySelector("#send-shortcut")).toBeNull();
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
  expect(
    screen.container.querySelectorAll('nav[aria-label="记忆库分类"] [aria-current="page"]'),
  ).toHaveLength(1);

  const decisions = screen.getByRole("link", { name: "项目决定" });
  await expect.element(decisions, { timeout: 3000 }).toBeVisible();
  await decisions.click();
  await expect.element(decisions).toHaveAttribute("aria-current", "page");
  expect(router.state.location.search).not.toHaveProperty("view");

  // At compact widths the sidebar shows icons but retains labeled direct routes.
  await page.viewport(720, 880);
  await screen.getByRole("button", { name: "常规", exact: true }).click();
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
