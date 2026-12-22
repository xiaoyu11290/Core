import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS, DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import {
  WS_METHODS,
  MessageId,
  ProviderInstanceId,
  SharedPluginId,
  isOAuthPlugin,
  type SharedPluginAuthorizeInput,
  type SharedPluginConfigureInput,
  type SharedPluginEntry,
  type SharedPluginSearchInput,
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
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "~/components/ChatView";
import { AppRoot } from "~/AppRoot";
import { openCommandPalette } from "~/commandPaletteBus";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { setAppearanceMode, setTheme } from "~/hooks/useTheme";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { getRouter } from "~/router";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  dispatchedCommands,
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
  const normal = screen.getByRole("radio", { name: "按需并行", exact: true });
  await expect.element(normal).toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "分阶段", exact: true })).toBeVisible();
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
  await screen.getByRole("link", { name: "模型与分工", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe("/settings/models");
  expect(router.state.location.search).toMatchObject({
    machine: ENVIRONMENT_ID,
    instanceId: "codex",
  });
  await expect.element(screen.getByRole("heading", { name: "Codex", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Cursor" })).not.toBeInTheDocument();
  await screen.getByRole("link", { name: "全部模型", exact: true }).click();
  await expect.element(screen.getByRole("heading", { name: "Cursor" })).toBeVisible();
  await screen.getByRole("link", { name: "Codex 账号与连接", exact: true }).click();
  await expect.poll(() => router.state.location.pathname).toBe("/settings/providers");
  expect(router.state.location.search).toMatchObject({
    machine: ENVIRONMENT_ID,
    instanceId: "codex",
  });
  await expect.element(screen.getByRole("switch", { name: "启用 Codex" })).toBeVisible();
  const search = screen.getByRole("combobox", { name: "搜索设置" });
  await search.fill("Codex 分工");
  await screen.getByRole("option", { name: /Codex 模型与分工/ }).click();
  await expect.element(screen.getByRole("heading", { name: "Codex", exact: true })).toBeVisible();
  expect(router.state.location.search).toMatchObject({
    machine: ENVIRONMENT_ID,
    instanceId: "codex",
  });
  openCommandPalette({ query: "Cursor 模型" });
  await page.getByRole("option", { name: /Cursor 模型与分工/ }).click();
  await expect.element(screen.getByRole("heading", { name: "Cursor", exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "Codex", exact: true }))
    .not.toBeInTheDocument();
  await search.fill("codex 账号");
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("heading", { name: "多账号管理" })).toBeVisible();
  expect(router.state.location.search).toMatchObject({
    machine: ENVIRONMENT_ID,
    instanceId: "codex",
  });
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

it("shares a plugin with a Claude draft without a native plugin picker or an automatic send", async () => {
  const thread = threadWithHistory("plugin-use", 1, {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus-4-6",
  });
  using _environment = installFakeEnvironment([thread], {
    providers: [CLAUDE_PROVIDER],
    acceptCommands: true,
  });
  let plugins: readonly SharedPluginEntry[] = SharedPluginId.literals.map((id) => ({
    id,
    revision: null,
    hasToken: false,
    source: { kind: isOAuthPlugin(id) && id !== "github" ? "oauth" : "mcp" },
    access: "off",
  }));
  using _list = answerRpc(WS_METHODS.sharedPluginsList, () => Effect.succeed({ plugins }));
  let finishLogin: ((allowed: boolean) => void) | undefined;
  const actions: SharedPluginAuthorizeInput[] = [];
  using _auth = answerRpc(
    WS_METHODS.sharedPluginsAuthorize,
    (input: SharedPluginAuthorizeInput) => {
      actions.push(input);
      if (input.action === "begin") {
        return Effect.succeed({
          status: "pending",
          requestId: "auth01",
          url: "https://mcp.notion.com/authorize?client_id=core-test",
        });
      }
      if (input.action === "cancel") {
        finishLogin?.(false);
        return Effect.succeed({ status: "cancelled" });
      }
      return Effect.promise(async () => {
        const granted = await new Promise<boolean>((resolve) => {
          finishLogin = resolve;
        });
        if (!granted) return { status: "cancelled" };
        plugins = plugins.map((p) =>
          p.id === "notion"
            ? {
                ...p,
                access: "full",
                hasToken: true,
                workspaceName: "项目空间",
                revision: "oauth-v1",
              }
            : p,
        );
        return { status: "connected" };
      });
    },
  );
  using _configure = answerRpc(
    WS_METHODS.sharedPluginsConfigure,
    (input: SharedPluginConfigureInput) =>
      Effect.sync(() => {
        plugins = plugins.map((p) => {
          if (p.id !== input.id) return p;
          if (input.action === "forget")
            return { ...p, access: "off", hasToken: false, revision: null };
          return {
            ...p,
            source: input.source,
            access: input.access,
            hasToken: p.hasToken || input.token !== undefined,
            revision: "v1",
          };
        });
        return { plugins };
      }),
  );
  const inspections: unknown[] = [];
  using _inspect = answerRpc(WS_METHODS.sharedPluginsInspect, (input: unknown) =>
    Effect.sync(() => {
      inspections.push(input);
      return {
        total: 3,
        tools: [
          { name: "notion-search", description: "Search" },
          { name: "notion-fetch", description: "Read" },
          { name: "notion-update-page", description: "Update" },
        ],
      };
    }),
  );
  const searches: SharedPluginSearchInput[] = [];
  using _search = answerRpc(WS_METHODS.sharedPluginsSearch, (input: SharedPluginSearchInput) =>
    Effect.sync(() => {
      searches.push(input);
      if (input.id === "notion") return [{ title: "演示页面", url: "https://www.notion.so/demo" }];
      return [
        {
          title: "microsoft/TypeScript",
          detail:
            "TypeScript is a superset of JavaScript that compiles to clean JavaScript output.",
          url: "https://github.com/microsoft/TypeScript",
        },
        {
          title: "microsoft/TypeScript-Website",
          detail: "The website and documentation for TypeScript.",
          url: "https://github.com/microsoft/TypeScript-Website",
        },
      ];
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
  await page.viewport(1350, 1000);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/settings/plugins?machine=${ENVIRONMENT_ID}`] }),
  );
  await router.load();
  // AppRoot owns the settings and thread router.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const github = screen.getByRole("switch", { name: "启用 GitHub" });
  const notion = screen.getByRole("switch", { name: "启用 Notion" });
  await expect.element(notion).toBeVisible();
  await expect.element(github).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("switch", { name: "启用 高德地图" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("switch", { name: "启用 Gmail" })).not.toBeInTheDocument();
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  await screen.getByRole("button", { name: "Notion", exact: true }).click();
  const connect = page.getByRole("button", { name: "连接 Notion", exact: true });
  await expect.element(connect).toBeEnabled();
  await expect.element(page.getByRole("radio", { name: "全部权限" })).toBeChecked();
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1")
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/notion-auth.png" });
  await connect.click();
  await expect
    .element(page.getByRole("link", { name: "重新打开授权页" }))
    .toHaveAttribute("href", "https://mcp.notion.com/authorize?client_id=core-test");
  await vi.waitFor(() => expect(actions[1]).toMatchObject({ action: "wait" }));
  expect(open).toHaveBeenCalled();
  await page.getByRole("button", { name: "取消授权" }).click();
  await vi.waitFor(() =>
    expect(actions[2]).toMatchObject({ action: "cancel", requestId: "auth01" }),
  );
  await expect.element(notion).not.toBeChecked();
  await notion.click();
  await page.getByRole("button", { name: "连接 Notion", exact: true }).click();
  await vi.waitFor(() => expect(actions[4]).toMatchObject({ action: "wait" }));
  expect(actions[3]).toMatchObject({
    action: "begin",
    id: "notion",
    revision: null,
    access: "full",
  });
  expect(finishLogin).toBeDefined();
  finishLogin!(true);
  await expect.element(page.getByText("项目空间", { exact: true })).toBeVisible();
  await expect.element(page.getByText("试用插件")).toBeVisible();
  await page.getByRole("button", { name: "查看可用操作" }).click();
  await expect.element(page.getByText("修改页面", { exact: true })).toBeVisible();
  expect(inspections).toEqual([{ id: "notion", revision: "oauth-v1" }]);
  expect(searches).toEqual([]);
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/access.png" });
    await page.viewport(390, 760);
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/access-narrow.png" });
    await page.viewport(1350, 1000);
  }
  await page.getByRole("textbox", { name: "搜索 Notion" }).fill("演示");
  await page.getByRole("button", { name: "查询", exact: true }).click();
  await expect.element(page.getByText("演示页面", { exact: true })).toBeVisible();
  expect(searches.shift()).toEqual({ id: "notion", revision: "oauth-v1", query: "演示" });
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(notion).toBeChecked();
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/catalog.png" });
    setAppearanceMode("dark");
    await vi.waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true));
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/dark.png" });
    setAppearanceMode("light");
    await vi.waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(false));
    await page.viewport(440, 850);
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/narrow.png" });
    await page.viewport(1350, 1000);
  }
  await screen.getByRole("button", { name: "添加", exact: true }).click();
  await expect.element(page.getByRole("menuitem", { name: "Gmail" })).not.toBeInTheDocument();
  await page.getByRole("menuitem", { name: "飞书云文档" }).click();
  await expect
    .element(page.getByRole("button", { name: "连接 飞书云文档", exact: true }))
    .toBeEnabled();
  await expect.element(page.getByLabelText("访问令牌")).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "改用平台令牌" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await screen.getByRole("button", { name: "Notion", exact: true }).click();
  await page.getByRole("button", { name: "移除连接" }).click();
  await page.getByRole("button", { name: "确认移除" }).click();
  await expect.element(notion).not.toBeChecked();

  const filter = screen.getByRole("searchbox", { name: "搜索插件" });
  await filter.fill("gmail");
  await screen.getByRole("button", { name: /高级选项/ }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByRole("button", { name: /GitHub/ })).not.toBeInTheDocument();
  await dialog.getByRole("button", { name: /Gmail/ }).click();
  const connectGoogle = page.getByRole("button", { name: "连接 Gmail", exact: true });
  await expect.element(connectGoogle).toBeDisabled();
  await page.getByRole("textbox", { name: "Client ID" }).fill("test.apps.googleusercontent.com");
  await page.getByLabelText("Client Secret").fill("test-client-only");
  await expect.element(connectGoogle).toBeEnabled();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await filter.fill("");
  await expect.element(screen.getByRole("switch", { name: "启用 Gmail" })).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "添加", exact: true }).click();
  await page.getByRole("menuitem", { name: /高级选项/ }).click();
  await expect.element(dialog.getByRole("button", { name: /GitHub/ })).toBeVisible();
  await expect.element(dialog.getByRole("button", { name: /Notion/ })).not.toBeInTheDocument();
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/advanced.png" });
    await page.viewport(440, 850);
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/advanced-narrow.png" });
    await page.viewport(1350, 1000);
  }
  await dialog.getByRole("button", { name: /GitHub/ }).click();
  await page.getByRole("radio", { name: "仅手动" }).click();
  await page.getByLabelText("访问令牌").fill("Bearer test");
  const enable = page.getByRole("button", { name: "启用", exact: true });
  await expect.element(enable).toBeDisabled();
  await page.getByLabelText("访问令牌").fill("plugin-test-only");
  await enable.click();
  await expect.element(github).toBeChecked();
  await github.click();
  await expect.element(github).not.toBeChecked();
  await github.click();
  await expect.element(github).toBeChecked();
  await expect.element(screen.getByRole("group", { name: "插件分类" })).not.toBeInTheDocument();
  await expect.element(screen.getByText("仅手动", { exact: true })).toBeVisible();
  await filter.fill("github");
  await expect.element(notion).not.toBeInTheDocument();
  await expect.element(github).toBeVisible();
  await filter.fill("");
  await screen.getByRole("button", { name: "浏览目录" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/directory.png" });
  }
  await expect
    .element(page.getByRole("dialog").getByRole("button", { name: /Gmail/ }))
    .not.toBeInTheDocument();
  await dialog.getByRole("button", { name: /高级选项/ }).click();
  await expect.element(dialog.getByRole("button", { name: /Gmail/ })).toBeVisible();
  await expect.element(dialog.getByRole("button", { name: /GitHub/ })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "科研学习" }).click();
  await expect
    .element(page.getByRole("dialog").getByRole("button", { name: /arXiv/ }))
    .toBeVisible();
  await expect
    .element(page.getByRole("dialog").getByRole("button", { name: /Notion/ }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "可直接使用", exact: true }).click();
  await page.getByRole("searchbox", { name: "搜索目录" }).fill("GitHub");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /GitHub/ })
    .click();
  await page.getByRole("radio", { name: "全部权限" }).click();
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/details.png" });
  }
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(plugins.find((p) => p.id === "github")?.access).toBe("full");
  await screen.getByRole("button", { name: "GitHub", exact: true }).click();
  const allowAgents = page.getByRole("radio", { name: "全部权限" });
  await expect.element(allowAgents).toBeChecked();
  await page.getByLabelText("访问令牌").fill("replacement-test-token");
  await expect.element(allowAgents).not.toBeChecked();
  await page.getByRole("radio", { name: "仅搜索" }).click();
  await page.getByLabelText("访问令牌").fill("replacement-test-token-more");
  await expect.element(page.getByRole("radio", { name: "仅搜索" })).toBeChecked();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  const publicPlugin = screen.getByRole("switch", { name: "启用 城市天气" });
  await publicPlugin.click();
  await expect.element(publicPlugin).toBeChecked();
  await publicPlugin.click();
  await expect.element(publicPlugin).not.toBeChecked();
  await screen.getByRole("button", { name: "城市天气", exact: true }).click();
  await page.getByRole("button", { name: "移除连接", exact: true }).click();
  await page.getByRole("button", { name: "确认移除", exact: true }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(publicPlugin).not.toBeChecked();
  expect(plugins.find((p) => p.id === "weather")?.revision).toBeNull();
  await router.navigate({ href: `/${ENVIRONMENT_ID}/${thread.id}` });
  await screen.getByRole("button", { name: "工具与指令" }).click();
  await page.getByRole("menuitem", { name: /^共享插件/ }).click();
  await page.getByRole("textbox", { name: "关键词或 owner/repo" }).fill("TypeScript");
  await page.getByRole("button", { name: "查询", exact: true }).click();
  await page.getByRole("checkbox", { name: "microsoft/TypeScript", exact: true }).click();
  expect(searches).toEqual([{ id: "github", revision: "v1", query: "TypeScript" }]);
  if (import.meta.env.VITE_CAPTURE_CAUSAL === "1") {
    await page.screenshot({ path: "node_modules/.cache/shared-plugins/preview.png" });
  }
  await page.getByRole("button", { name: /^插入所选内容/ }).click();
  const editor = page.getByTestId("composer-editor");
  await vi.waitFor(() =>
    expect(editor.element().textContent).toContain("https://github.com/microsoft/TypeScript"),
  );
  expect(editor.element().textContent).not.toContain("TypeScript-Website");
  const sent = () => dispatchedCommands().filter((c) => c.type === "message.dispatch");
  expect(sent()).toHaveLength(0);
  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]?.text).toContain("https://github.com/microsoft/TypeScript");
  expect(sent()[0]?.text).not.toContain("TypeScript-Website");

  await router.navigate({ href: "/settings/plugins?machine=" + ENVIRONMENT_ID });
  await screen.getByRole("button", { name: "GitHub", exact: true }).click();
  await page.getByRole("button", { name: "移除连接" }).click();
  await page.getByRole("button", { name: "确认移除" }).click();
  await expect.element(github).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "浏览目录" }).click();
  await dialog.getByRole("button", { name: /高级选项/ }).click();
  await expect.element(dialog.getByRole("button", { name: /GitHub/ })).toBeVisible();
});
