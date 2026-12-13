import {
  DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY,
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAccountsInstanceSummary,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage } from "../../i18n/messages";
import { ProviderAccountsSection } from "./ProviderAccountsSection";

const mocks = vi.hoisted(() => ({
  beginSignIn: vi.fn(),
  getSignInSession: vi.fn(),
  addAccount: vi.fn(),
  validateAccount: vi.fn(),
  updateAccount: vi.fn(),
  removeAccount: vi.fn(),
  switchAccount: vi.fn(),
  refreshQuota: vi.fn(),
}));

vi.mock("../../state/use-atom-command", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/use-atom-command")>();
  return {
    ...actual,
    useAtomCommand: ((command, options) => {
      if (command.label.endsWith("accounts-beginSignIn")) return mocks.beginSignIn;
      if (command.label.endsWith("accounts-getSignInSession")) return mocks.getSignInSession;
      return actual.useAtomCommand(command, options);
    }) as typeof actual.useAtomCommand,
  };
});

vi.mock("../../state/providerAccounts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/providerAccounts")>();
  return {
    ...actual,
    useProviderAccountActions: () => ({
      canManageProviders: true,
      addAccount: mocks.addAccount,
      validateAccount: mocks.validateAccount,
      updateAccount: mocks.updateAccount,
      removeAccount: mocks.removeAccount,
      switchAccount: mocks.switchAccount,
      refreshQuota: mocks.refreshQuota,
    }),
  };
});

const ENV_ID = EnvironmentId.make("local-dev");
const NOW = Date.parse("2026-12-09T12:00:00.000Z");

function wrapI18n(locale: "zh-CN" | "en", children: React.ReactNode) {
  return (
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => undefined,
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      {children}
    </WebI18nContext>
  );
}

function makeCodexSummary(): ProviderAccountsInstanceSummary {
  const instanceId = ProviderInstanceId.make("codex");
  const driverKind = ProviderDriverKind.make("codex");
  const acct1 = ProviderAccountId.make("codex-work");
  const acct2 = ProviderAccountId.make("codex-backup");
  const acct3 = ProviderAccountId.make("codex-paused");
  return {
    instanceId,
    driverKind,
    providerKind: "codex",
    capabilities: {
      canAddAccount: true,
      canLoginOAuth: true,
      canLoginDeviceCode: true,
      canImportApiKey: true,
      canImportProfile: true,
      canSwitchActive: true,
      canProbeQuota: true,
      canContinueAcrossAccounts: true,
      isolationMode: "home-dir",
    },
    route: {
      scopeKey: "local-dev:codex",
      environmentId: ENV_ID,
      providerInstanceId: instanceId,
      driverKind,
      activeAccountId: acct1,
      orderAccountIds: [acct1, acct2, acct3],
      pausedAccountIds: [acct3],
      version: 3,
      updatedAt: "2026-12-09T11:58:00.000Z",
    },
    accounts: [
      {
        account: {
          id: acct1,
          environmentId: ENV_ID,
          driverKind,
          providerKind: "codex",
          providerInstanceId: instanceId,
          label: "Work Pro",
          authMethod: "oauth",
          credentialRevision: 1,
          accountIdentity: { emailMasked: "w***k@example.com", plan: "Pro" },
          status: "active",
          cooldownUntilMs: NOW + 18 * 60_000,
          createdAt: "2026-12-08T10:00:00.000Z",
          updatedAt: "2026-12-09T11:58:00.000Z",
        },
        quota: {
          accountId: acct1,
          credentialRevision: 1,
          state: "rate-limited",
          windows: [
            {
              id: "5h",
              kind: "session",
              label: "5-hour window",
              usedPercent: 100,
              resetsAt: "2026-12-09T14:00:00.000Z",
            },
          ],
          checkedAt: "2026-12-09T11:58:00.000Z",
          retryAtMs: NOW + 18 * 60_000,
        },
        isActive: true,
        isPaused: false,
      },
      {
        account: {
          id: acct2,
          environmentId: ENV_ID,
          driverKind,
          providerKind: "codex",
          providerInstanceId: instanceId,
          label: "Personal Plus",
          authMethod: "device-code",
          credentialRevision: 1,
          accountIdentity: { emailMasked: "p***l@example.com", plan: "Plus" },
          status: "active",
          createdAt: "2026-12-08T11:00:00.000Z",
          updatedAt: "2026-12-09T11:55:00.000Z",
        },
        quota: {
          accountId: acct2,
          credentialRevision: 1,
          state: "ok",
          windows: [
            {
              id: "5h",
              kind: "session",
              label: "5-hour window",
              usedPercent: 22,
              resetsAt: "2026-12-09T16:30:00.000Z",
            },
          ],
          checkedAt: "2026-12-09T11:55:00.000Z",
        },
        isActive: false,
        isPaused: false,
      },
      {
        account: {
          id: acct3,
          environmentId: ENV_ID,
          driverKind,
          providerKind: "codex",
          providerInstanceId: instanceId,
          label: "Team Reserve",
          authMethod: "api-key",
          credentialRevision: 1,
          accountIdentity: { emailMasked: "t***m@example.com" },
          status: "paused",
          createdAt: "2026-12-08T12:00:00.000Z",
          updatedAt: "2026-12-09T10:00:00.000Z",
        },
        quota: null,
        isActive: false,
        isPaused: true,
      },
    ],
  };
}

function resetAccountMocks() {
  vi.clearAllMocks();
  mocks.switchAccount.mockResolvedValue(AsyncResult.success({}));
  mocks.updateAccount.mockResolvedValue(AsyncResult.success({}));
  mocks.validateAccount.mockResolvedValue(
    AsyncResult.success({ valid: true, account: { label: "Personal Plus" } }),
  );
  mocks.refreshQuota.mockResolvedValue(AsyncResult.success({ quotas: [] }));
  mocks.removeAccount.mockResolvedValue(AsyncResult.success({}));
}

describe("ProviderAccountsSection", () => {
  it("can add a separate Harness login without supplying an API key and switch back to key entry", async () => {
    resetAccountMocks();
    const fixture = makeCodexSummary();
    const instanceId = ProviderInstanceId.make("deepseek-harness");
    const driverKind = ProviderDriverKind.make("acpRegistry");
    const summary: ProviderAccountsInstanceSummary = {
      ...fixture,
      instanceId,
      driverKind,
      providerKind: "deepseek",
      route: {
        ...fixture.route,
        providerInstanceId: instanceId,
        driverKind,
        activeAccountId: null,
        orderAccountIds: [],
        pausedAccountIds: [],
      },
      capabilities: {
        ...fixture.capabilities,
        canLoginOAuth: false,
        canLoginDeviceCode: false,
        isolationMode: "hybrid",
      },
      accounts: [],
    };
    mocks.addAccount.mockResolvedValue(AsyncResult.success({}));
    await using screen = await render(
      wrapI18n(
        "zh-CN",
        <ProviderAccountsSection
          environmentId={ENV_ID}
          instanceId={instanceId}
          driverKind={driverKind}
          providerKind="deepseek"
          instanceDisplayName="DeepSeek Harness"
          readOnly={false}
          initialSummary={summary}
          nowOverride={NOW}
        />,
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: "添加账号", exact: true }));
    const dialog = screen.getByRole("dialog");
    const profile = dialog.getByRole("textbox", { name: /DSH_HOME/ });
    await expect.element(profile).toBeVisible();
    await dialog.getByRole("radio", { name: "API Key / Token" }).click();
    await expect.element(dialog.getByLabelText("API Key / 访问令牌")).toBeVisible();
    await dialog.getByRole("radio", { name: "已有 Harness 账号" }).click();
    await dialog.getByRole("textbox", { name: "账号名称" }).fill("Team");
    await profile.fill("/opt/team");
    await dialog.getByRole("button", { name: "添加账号", exact: true }).click();
    await vi.waitFor(() =>
      expect(mocks.addAccount).toHaveBeenCalledWith({
        instanceId,
        label: "Team",
        authMethod: "profile-dir",
        sourceProfilePath: "/opt/team",
      }),
    );
    expect(mocks.beginSignIn).not.toHaveBeenCalled();
  });

  it("renders accounts, switches active & paused accounts, reorders, and pauses", async () => {
    resetAccountMocks();
    const fixture = makeCodexSummary();
    const summary = {
      ...fixture,
      route: {
        ...fixture.route,
        failoverPolicy: {
          ...DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY,
          autoSwitchOnExhausted: true,
        },
      },
    };
    await using screen = await render(
      wrapI18n(
        "zh-CN",
        <ProviderAccountsSection
          environmentId={ENV_ID}
          instanceId={summary.instanceId}
          driverKind={summary.driverKind}
          providerKind="codex"
          instanceDisplayName="Codex"
          readOnly={false}
          initialSummary={summary}
          nowOverride={NOW}
        />,
      ),
    );

    await expect.element(screen.getByText("Work Pro")).toBeVisible();
    await expect.element(screen.getByText("Personal Plus")).toBeVisible();
    await expect.element(screen.getByText("Team Reserve")).toBeVisible();
    await expect.element(screen.getByText("当前生效")).toBeVisible();
    await expect.element(screen.getByText("限流")).toBeVisible();
    await expect.element(screen.getByText("冷却中 18m")).toBeVisible();
    await userEvent.click(screen.getByRole("switch", { name: "额度耗尽自动接替" }));
    expect(mocks.updateAccount).toHaveBeenCalledWith({
      instanceId: "codex",
      failoverPolicy: expect.objectContaining({ autoSwitchOnExhausted: false }),
    });
    await userEvent.click(screen.getByRole("button", { name: "清除冷却" }));
    expect(mocks.updateAccount).toHaveBeenCalledWith({
      instanceId: "codex",
      accountId: "codex-work",
      clearCooldown: true,
    });

    // Switch to healthy backup directly
    const backupRow = screen.getByTestId("provider-account-row-codex-backup");
    await userEvent.click(backupRow.getByRole("button", { name: "切换启用" }));
    expect(mocks.switchAccount).toHaveBeenCalledWith({
      instanceId: "codex",
      accountId: "codex-backup",
    });

    // Switch to paused account prompts resume-and-switch confirmation
    const pausedRow = screen.getByTestId("provider-account-row-codex-paused");
    await userEvent.click(pausedRow.getByRole("button", { name: "恢复并切换" }));
    await expect.element(screen.getByText("恢复并切换到已暂停账号？")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "一键恢复并切换" }));
    expect(mocks.switchAccount).toHaveBeenLastCalledWith({
      instanceId: "codex",
      accountId: "codex-paused",
      unpauseIfPaused: true,
    });

    // Move Personal Plus up in backup order
    await userEvent.click(screen.getByRole("button", { name: "上移 Personal Plus" }));
    expect(mocks.updateAccount).toHaveBeenCalledWith({
      instanceId: "codex",
      orderAccountIds: ["codex-backup", "codex-work", "codex-paused"],
    });

    // Pause Personal Plus
    await userEvent.click(screen.getByRole("button", { name: "暂停 Personal Plus" }));
    expect(mocks.updateAccount).toHaveBeenCalledWith({
      instanceId: "codex",
      accountId: "codex-backup",
      paused: true,
    });
  });

  it("starts browser sign-in inline and displays the verified account", async () => {
    const summary = makeCodexSummary();
    const sessionId = "codex-test";
    const authUrl = "https://auth.openai.com/oauth/authorize?state=mock";
    mocks.beginSignIn.mockResolvedValue(AsyncResult.success({ sessionId, status: "starting" }));
    mocks.getSignInSession.mockResolvedValue(
      AsyncResult.success({
        sessionId,
        status: "awaiting_browser",
        authUrl,
        acceptsCodeInput: true,
      }),
    );
    const view = (value: ProviderAccountsInstanceSummary) =>
      wrapI18n(
        "zh-CN",
        <ProviderAccountsSection
          environmentId={ENV_ID}
          instanceId={summary.instanceId}
          driverKind={summary.driverKind}
          providerKind="codex"
          instanceDisplayName="Codex"
          readOnly={false}
          initialSummary={value}
          nowOverride={NOW}
        />,
      );
    await using screen = await render(view(summary));
    const add = screen.getByRole("button", { name: "添加账号", exact: true });
    await userEvent.click(add);
    expect(mocks.beginSignIn).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: { instanceId: summary.instanceId },
    });
    await expect.element(add).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "取消", exact: true })).toBeVisible();
    await expect.element(screen.getByText(authUrl)).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "复制链接" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "打开", exact: true })).toBeVisible();

    const added = {
      ...summary.accounts[0]!,
      account: {
        ...summary.accounts[0]!.account,
        id: ProviderAccountId.make("verified"),
        label: "Codex Lab",
      },
    };
    mocks.getSignInSession.mockResolvedValue(
      AsyncResult.success({
        sessionId,
        status: "completed",
        account: added.account,
        route: summary.route,
      }),
    );
    await expect.element(add).toBeEnabled();
    await screen.rerender(view({ ...summary, accounts: [...summary.accounts, added] }));
    await expect.element(screen.getByText("Codex Lab", { exact: true })).toBeVisible();
    await expect.element(screen.getByText(authUrl)).not.toBeInTheDocument();
  });

  it("reconnects the expired Codex row without adding another account", async () => {
    resetAccountMocks();
    const summary = makeCodexSummary();
    const entry = summary.accounts[0]!;
    const original = {
      ...entry,
      account: { ...entry.account, profilePath: "/fixture/managed/codex/work" },
    };
    const stale = {
      ...original,
      account: { ...original.account, status: "needs-reauth" as const, cooldownUntilMs: null },
      quota: { ...original.quota!, state: "stale-token" as const, windows: [], retryAtMs: null },
    };
    const sessionId = "reconnect-codex-test";
    mocks.beginSignIn.mockResolvedValue(AsyncResult.success({ sessionId, status: "starting" }));
    mocks.getSignInSession.mockResolvedValue(
      AsyncResult.success({
        sessionId,
        status: "awaiting_browser",
        authUrl: "https://example.test/login",
      }),
    );
    const view = (entry: ProviderAccountsInstanceSummary["accounts"][number]) =>
      wrapI18n(
        "zh-CN",
        <ProviderAccountsSection
          environmentId={ENV_ID}
          instanceId={summary.instanceId}
          driverKind={summary.driverKind}
          providerKind="codex"
          instanceDisplayName="Codex"
          readOnly={false}
          initialSummary={{ ...summary, accounts: [entry, ...summary.accounts.slice(1)] }}
          nowOverride={NOW}
        />,
      );
    await using screen = await render(view(stale));
    const row = screen.getByTestId(`provider-account-row-${original.account.id}`);
    await expect.element(row.getByText("Work Pro", { exact: true })).toBeVisible();
    await expect.element(row.getByText("当前选用", { exact: true })).toBeVisible();
    await expect.element(row.getByText("当前生效", { exact: true })).not.toBeInTheDocument();
    await userEvent.click(row.getByRole("button", { name: /重新登录/ }));
    expect(mocks.beginSignIn).toHaveBeenCalledTimes(1);
    expect(mocks.beginSignIn).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: expect.objectContaining({
        instanceId: summary.instanceId,
        reconnectAccountId: original.account.id,
      }),
    });
    expect(mocks.addAccount).not.toHaveBeenCalled();
    const recovered = {
      ...original,
      account: {
        ...original.account,
        credentialRevision: original.account.credentialRevision + 1,
        cooldownUntilMs: null,
      },
      quota: { ...original.quota!, state: "ok" as const, windows: [], retryAtMs: null },
    };
    mocks.getSignInSession.mockResolvedValue(
      AsyncResult.success({
        sessionId,
        status: "completed",
        account: recovered.account,
        route: summary.route,
      }),
    );
    await expect
      .element(screen.getByRole("button", { name: "添加账号", exact: true }))
      .toBeEnabled();
    await screen.rerender(view(recovered));
    await expect.element(row.getByText("当前生效", { exact: true })).toBeVisible();
    await expect.element(row.getByText("Work Pro", { exact: true })).toBeVisible();
    await expect.element(row.getByRole("button", { name: /重新登录/ })).not.toBeInTheDocument();
  });

  it("supports renaming and removing an account with confirmation", async () => {
    resetAccountMocks();
    const summary = makeCodexSummary();
    await using screen = await render(
      wrapI18n(
        "zh-CN",
        <ProviderAccountsSection
          environmentId={ENV_ID}
          instanceId={summary.instanceId}
          driverKind={summary.driverKind}
          providerKind="codex"
          instanceDisplayName="Codex"
          readOnly={false}
          initialSummary={summary}
          nowOverride={NOW}
        />,
      ),
    );

    await userEvent.click(screen.getByRole("button", { name: "重命名 Personal Plus" }));
    const labelInput = screen.getByLabelText("账号名称");
    await userEvent.clear(labelInput);
    await userEvent.fill(labelInput, "Personal Ultra");
    await userEvent.click(screen.getByRole("button", { name: "保存名称" }));
    expect(mocks.updateAccount).toHaveBeenCalledWith({
      instanceId: "codex",
      accountId: "codex-backup",
      label: "Personal Ultra",
    });

    await userEvent.click(screen.getByRole("button", { name: "删除 Team Reserve" }));
    await expect.element(screen.getByText("删除账号？")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "确认删除" }));
    expect(mocks.removeAccount).toHaveBeenCalledWith({
      instanceId: "codex",
      accountId: "codex-paused",
    });
  });

  it("shows explicit Copilot unknown quota note and external OpenCode pass-through boundary", async () => {
    resetAccountMocks();
    const copilotSummary: ProviderAccountsInstanceSummary = {
      instanceId: ProviderInstanceId.make("copilot"),
      driverKind: ProviderDriverKind.make("acpRegistry"),
      providerKind: "copilot",
      capabilities: {
        canAddAccount: true,
        canLoginOAuth: false,
        canLoginDeviceCode: false,
        canImportApiKey: true,
        canImportProfile: true,
        canSwitchActive: true,
        canProbeQuota: false,
        canContinueAcrossAccounts: false,
        isolationMode: "hybrid",
      },
      route: {
        scopeKey: "local-dev:copilot",
        environmentId: ENV_ID,
        providerInstanceId: ProviderInstanceId.make("copilot"),
        driverKind: ProviderDriverKind.make("acpRegistry"),
        activeAccountId: ProviderAccountId.make("copilot-main"),
        orderAccountIds: [ProviderAccountId.make("copilot-main")],
        pausedAccountIds: [],
        version: 1,
        updatedAt: "2026-12-09T11:55:00.000Z",
      },
      accounts: [
        {
          account: {
            id: ProviderAccountId.make("copilot-main"),
            environmentId: ENV_ID,
            driverKind: ProviderDriverKind.make("acpRegistry"),
            providerKind: "copilot",
            providerInstanceId: ProviderInstanceId.make("copilot"),
            label: "GitHub Work",
            authMethod: "api-key",
            credentialRevision: 1,
            accountIdentity: { accountLogin: "octo-work" },
            status: "active",
            createdAt: "2026-12-09T10:00:00.000Z",
            updatedAt: "2026-12-09T11:55:00.000Z",
          },
          quota: {
            accountId: ProviderAccountId.make("copilot-main"),
            credentialRevision: 1,
            state: "unknown",
            windows: [],
            checkedAt: "2026-12-09T11:55:00.000Z",
          },
          isActive: true,
          isPaused: false,
        },
      ],
    };

    await using screen = await render(
      wrapI18n(
        "zh-CN",
        <ProviderAccountsSection
          environmentId={ENV_ID}
          instanceId={copilotSummary.instanceId}
          driverKind={copilotSummary.driverKind}
          providerKind="copilot"
          instanceDisplayName="GitHub Copilot"
          readOnly={false}
          initialSummary={copilotSummary}
          nowOverride={NOW}
        />,
      ),
    );

    await expect.element(screen.getByText("未知")).toBeVisible();
    await expect
      .element(screen.getByText(/GitHub Copilot CLI 未提供稳定的订阅额度探测接口/))
      .toBeVisible();

    const externalOpenCodeSummary: ProviderAccountsInstanceSummary = {
      instanceId: ProviderInstanceId.make("opencode-remote"),
      driverKind: ProviderDriverKind.make("opencode"),
      providerKind: "opencode",
      capabilities: {
        canAddAccount: false,
        canLoginOAuth: false,
        canLoginDeviceCode: false,
        canImportApiKey: false,
        canImportProfile: false,
        canSwitchActive: false,
        canProbeQuota: false,
        canContinueAcrossAccounts: false,
        isolationMode: "external-opaque",
      },
      route: {
        scopeKey: "local-dev:opencode-remote",
        environmentId: ENV_ID,
        providerInstanceId: ProviderInstanceId.make("opencode-remote"),
        driverKind: ProviderDriverKind.make("opencode"),
        activeAccountId: null,
        orderAccountIds: [],
        pausedAccountIds: [],
        version: 1,
        updatedAt: "2026-12-09T11:55:00.000Z",
      },
      accounts: [],
    };

    await screen.rerender(
      wrapI18n(
        "zh-CN",
        <ProviderAccountsSection
          environmentId={ENV_ID}
          instanceId={externalOpenCodeSummary.instanceId}
          driverKind={externalOpenCodeSummary.driverKind}
          providerKind="opencode"
          instanceDisplayName="OpenCode Remote"
          readOnly={false}
          initialSummary={externalOpenCodeSummary}
          nowOverride={NOW}
        />,
      ),
    );

    await expect.element(screen.getByText("外部 OpenCode 服务（仅透传）")).toBeVisible();
    expect(screen.getByRole("button", { name: "添加账号" }).elements()).toHaveLength(0);
  });
});
