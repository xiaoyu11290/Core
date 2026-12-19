import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS, DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import {
  WS_METHODS,
  MessageId,
  type CoreMemoryLookup,
  type CoreMemorySearch,
  type ProjectCoordinator,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import {
  projectMemoryEntries,
  projectDecisionDetails,
  searchProjectMemoryPage,
} from "@t3tools/shared/coreProjectMemory";
import * as Effect from "effect/Effect";
import { useThreadFindStore } from "../chat/threadFindStore";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { setAppearanceMode, setTheme } from "~/hooks/useTheme";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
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
  const motion = screen.container.querySelector("#motion-mode")!;
  expect(motion).toBeTruthy();
  const sakuga = screen.getByRole("button", { name: "Sakuga", exact: true });
  const classic = screen.getByRole("button", { name: "Core", exact: true });
  await expect.element(classic).toHaveAttribute("aria-pressed", "true");
  expect(document.documentElement.hasAttribute("data-sakuga-workspace")).toBe(false);
  await sakuga.click();
  await vi.waitFor(() => expect(document.documentElement.dataset.interactionStyle).toBe("sakuga"));
  expect(getClientSettings().interactionStyle).toBe("sakuga");
  const full = screen.getByRole("button", { name: "完整界面", exact: true });
  const controlsOnly = screen.getByRole("button", { name: "仅控件", exact: true });
  await expect.element(full).toHaveAttribute("aria-pressed", "true");
  await controlsOnly.click();
  await vi.waitFor(() =>
    expect(document.documentElement.hasAttribute("data-sakuga-workspace")).toBe(false),
  );
  expect(getClientSettings().interactionStyle).toBe("sakuga");
  await full.click();
  await vi.waitFor(() =>
    expect(document.documentElement.hasAttribute("data-sakuga-workspace")).toBe(true),
  );
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
    document
      .querySelector("[data-settings-page-scroll]")
      ?.scrollTo({ top: 0, behavior: "instant" });
    await page.screenshot({ path: "node_modules/.cache/task-timeline/sakuga-settings.png" });
    await page.viewport(780, 830);
    await page.screenshot({ path: "node_modules/.cache/task-timeline/sakuga-narrow.png" });
    await page.viewport(1440, 960);
    setAppearanceMode("dark");
    await vi.waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true));
    await page.screenshot({ path: "node_modules/.cache/task-timeline/sakuga-dark.png" });
    setAppearanceMode("light");
  }
  motion.scrollIntoView({ block: "center" });
  const performanceMode = screen.getByRole("button", { name: "性能", exact: true });
  const saver = screen.getByRole("button", { name: "节能", exact: true });
  await expect.element(performanceMode).toHaveAttribute("aria-pressed", "true");
  await saver.click();
  await expect.element(saver).toHaveAttribute("aria-pressed", "true");
  await vi.waitFor(() => expect(document.documentElement.dataset.motionMode).toBe("power-saver"));
  expect(getClientSettings().motionMode).toBe("power-saver");
  expect(document.documentElement.hasAttribute("data-sakuga-workspace")).toBe(true);
  expect(getClientSettings().interactionStyle).toBe("sakuga");
  await sakuga.click();
  expect(document.querySelector(".sakuga-hit")).toBeNull();
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
    await page.screenshot({ path: "node_modules/.cache/task-timeline/motion-settings.png" });
  await performanceMode.click();
  await vi.waitFor(() => expect(document.documentElement.dataset.motionMode).toBe("performance"));
  expect(getClientSettings().motionMode).toBe("performance");
  await classic.click();
  await vi.waitFor(() => expect(document.documentElement.dataset.interactionStyle).toBe("classic"));
  expect(document.documentElement.hasAttribute("data-sakuga-workspace")).toBe(false);
  await expect.element(controlsOnly).not.toBeInTheDocument();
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

it("resolves a conflict across filters, restores the paused choice, and locates a quoted decision in its original message", async () => {
  const main = threadWithHistory("decision-review", 1);
  using _environment = installFakeEnvironment([main], {
    projectOrganization: true,
    coreProjectMemory: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  const sourceMessageId = MessageId.make("decision-source");
  const initial: ProjectCoordinator = {
    enabled: true,
    rootThreadId: main.id,
    decisions: {
      a: { text: "导出格式 = PDF", sourceThreadId: main.id, sourceMessageId },
      b: { text: "导出格式 = DOCX", sourceThreadId: main.id, manual: true },
      c: { text: "复核后交付", sourceThreadId: main.id, manual: true },
    },
  };
  let settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    projectCoordinators: { [PROJECT_ID]: initial },
  });
  const entries = () =>
    projectMemoryEntries(settings.projectCoordinators[PROJECT_ID]!, [], {
      includeInactiveDecisions: true,
    });
  using _page = answerRpc(WS_METHODS.coreMemorySearch, (input: CoreMemorySearch) =>
    Effect.succeed(
      searchProjectMemoryPage(
        entries(),
        input.query,
        input.filter,
        input.offset,
        input.decisionFilter,
      ),
    ),
  );
  using _lookup = answerRpc(WS_METHODS.coreMemoryLookup, (input: CoreMemoryLookup) =>
    Effect.sync(() => {
      const item = entries().find((e) => e.id === input.id)!;
      return {
        text: item.text,
        files: [],
        decision: projectDecisionDetails(item, entries()),
        decisionKey: item.decisionKey,
        sourceAvailable: true,
        worktreePath: null,
        ...(item.sourceMessageId
          ? { sourceKind: "quote", sourceMessageId }
          : { sourceKind: "manual" }),
      };
    }),
  );
  using _patch = answerRpc(
    WS_METHODS.serverUpdateSettings,
    ({ patch }: { patch: ServerSettingsPatch }) =>
      Effect.sync(() => {
        settings = applyServerSettingsPatch(settings, patch);
        return settings;
      }),
  );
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
  await page.viewport(960, 820);
  const search = new URLSearchParams({
    machine: ENVIRONMENT_ID,
    project: ENVIRONMENT_ID + ":/workspace/render",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: ["/settings/memory?" + search.toString()] }),
  );
  await router.load();
  // AppRoot provides the real settings router.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const button = (name: RegExp) => screen.getByRole("button", { name });
  await expect.element(button(/^待核对 · 2/)).toBeVisible();
  await button(/^待核对 · 2/).click();
  await expect.element(button(/复核后交付/)).not.toBeInTheDocument();
  await button(/导出格式 = PDF/).click();
  await button(/^只用当前决定$/).click();
  await vi.waitFor(() =>
    expect(entries().find((item) => item.decisionKey === "b")?.decision?.state).toBe("paused"),
  );
  await button(/^刷新项目记忆$/).click();
  await button(/^已停用 · 1/).click();
  await button(/导出格式 = DOCX/).click();
  await button(/^重新启用$/).click();
  await vi.waitFor(() =>
    expect(entries().find((item) => item.decisionKey === "a")?.decision?.state).toBe("conflict"),
  );
  await button(/^刷新项目记忆$/).click();
  await button(/^待核对 · 2/).click();
  await button(/导出格式 = PDF/).click();
  await button(/^定位原消息$/).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/" + ENVIRONMENT_ID + "/" + main.id);
    expect(useThreadFindStore.getState().start?.entryId).toBe(sourceMessageId);
  });
});
