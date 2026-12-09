import {
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY,
  type ProviderAccountsInstanceSummary,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage } from "../../i18n/messages";
import { UsageProviderAccountsLimits } from "./UsageProviderAccountsLimits";

const mocks = vi.hoisted(() => ({
  switchAccount: vi.fn(),
  updateAccount: vi.fn(),
  refreshQuota: vi.fn(),
}));

vi.mock("../../state/providerAccounts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/providerAccounts")>();
  return {
    ...actual,
    useProviderAccountActions: () => ({
      canManageProviders: true,
      addAccount: vi.fn(),
      validateAccount: vi.fn(),
      updateAccount: mocks.updateAccount,
      removeAccount: vi.fn(),
      switchAccount: mocks.switchAccount,
      refreshQuota: mocks.refreshQuota,
    }),
  };
});

const ENV_ID = EnvironmentId.make("local-dev");
const NOW = Date.parse("2026-12-09T12:00:00.000Z");

const claudeSummary: ProviderAccountsInstanceSummary = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driverKind: ProviderDriverKind.make("claudeAgent"),
  providerKind: "claude",
  capabilities: {
    canAddAccount: true,
    canLoginOAuth: true,
    canLoginDeviceCode: false,
    canImportApiKey: true,
    canImportProfile: true,
    canSwitchActive: true,
    canProbeQuota: true,
    canContinueAcrossAccounts: true,
    isolationMode: "config-dir",
  },
  route: {
    scopeKey: "local-dev:claudeAgent",
    environmentId: ENV_ID,
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    driverKind: ProviderDriverKind.make("claudeAgent"),
    activeAccountId: ProviderAccountId.make("claude-a"),
    orderAccountIds: [ProviderAccountId.make("claude-a"), ProviderAccountId.make("claude-b")],
    pausedAccountIds: [],
    version: 1,
    updatedAt: "2026-12-09T11:55:00.000Z",
  },
  accounts: [
    {
      account: {
        id: ProviderAccountId.make("claude-a"),
        environmentId: ENV_ID,
        driverKind: ProviderDriverKind.make("claudeAgent"),
        providerKind: "claude",
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        label: "Claude Max #1",
        authMethod: "oauth",
        credentialRevision: 1,
        accountIdentity: { emailMasked: "c***1@example.com" },
        status: "active",
        cooldownUntilMs: NOW + 25 * 60_000,
        createdAt: "2026-12-09T08:00:00.000Z",
        updatedAt: "2026-12-09T11:55:00.000Z",
      },
      quota: {
        accountId: ProviderAccountId.make("claude-a"),
        credentialRevision: 1,
        state: "rate-limited",
        windows: [
          {
            id: "5h",
            kind: "session",
            label: "5-hour session",
            usedPercent: 100,
            resetsAt: "2026-12-09T13:00:00.000Z",
          },
        ],
        retryAtMs: NOW + 25 * 60_000,
        checkedAt: "2026-12-09T11:55:00.000Z",
      },
      isActive: true,
      isPaused: false,
    },
    {
      account: {
        id: ProviderAccountId.make("claude-b"),
        environmentId: ENV_ID,
        driverKind: ProviderDriverKind.make("claudeAgent"),
        providerKind: "claude",
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        label: "Claude Max #2",
        authMethod: "oauth",
        credentialRevision: 1,
        accountIdentity: { emailMasked: "c***2@example.com" },
        status: "active",
        createdAt: "2026-12-09T09:00:00.000Z",
        updatedAt: "2026-12-09T11:55:00.000Z",
      },
      quota: {
        accountId: ProviderAccountId.make("claude-b"),
        credentialRevision: 1,
        state: "ok",
        windows: [
          {
            id: "5h",
            kind: "session",
            label: "5-hour session",
            usedPercent: 18,
            resetsAt: "2026-12-09T16:00:00.000Z",
          },
        ],
        checkedAt: "2026-12-09T11:55:00.000Z",
      },
      isActive: false,
      isPaused: false,
    },
  ],
};

const deepSeekSummary: ProviderAccountsInstanceSummary = {
  instanceId: ProviderInstanceId.make("deepseek-harness"),
  driverKind: ProviderDriverKind.make("acpRegistry"),
  providerKind: "deepseek",
  capabilities: {
    canAddAccount: true,
    canLoginOAuth: false,
    canLoginDeviceCode: false,
    canImportApiKey: true,
    canImportProfile: true,
    canSwitchActive: true,
    canProbeQuota: true,
    canContinueAcrossAccounts: false,
    isolationMode: "hybrid",
  },
  route: {
    scopeKey: "local-dev:deepseek-harness",
    environmentId: ENV_ID,
    providerInstanceId: ProviderInstanceId.make("deepseek-harness"),
    driverKind: ProviderDriverKind.make("acpRegistry"),
    activeAccountId: ProviderAccountId.make("ds-main"),
    orderAccountIds: [ProviderAccountId.make("ds-main")],
    pausedAccountIds: [],
    version: 1,
    updatedAt: "2026-12-09T11:55:00.000Z",
  },
  accounts: [
    {
      account: {
        id: ProviderAccountId.make("ds-main"),
        environmentId: ENV_ID,
        driverKind: ProviderDriverKind.make("acpRegistry"),
        providerKind: "deepseek",
        providerInstanceId: ProviderInstanceId.make("deepseek-harness"),
        label: "DeepSeek API Primary",
        authMethod: "api-key",
        credentialRevision: 1,
        status: "active",
        createdAt: "2026-12-09T09:00:00.000Z",
        updatedAt: "2026-12-09T11:55:00.000Z",
      },
      quota: {
        accountId: ProviderAccountId.make("ds-main"),
        credentialRevision: 1,
        state: "ok",
        windows: [],
        balances: [
          { currency: "USD", amount: 24.8 },
          { currency: "CNY", amount: 88.5 },
        ],
        checkedAt: "2026-12-09T11:55:00.000Z",
      },
      isActive: true,
      isPaused: false,
    },
  ],
};

describe("UsageProviderAccountsLimits", () => {
  it("displays per-account quotas, DeepSeek balance, and switches rate-limited active account to backup", async () => {
    vi.clearAllMocks();
    mocks.updateAccount.mockResolvedValue(AsyncResult.success({}));
    mocks.switchAccount.mockResolvedValue(AsyncResult.success({}));
    mocks.refreshQuota.mockResolvedValue(AsyncResult.success({ quotas: [] }));
    await using screen = await render(
      <WebI18nContext
        value={{
          locale: "zh-CN",
          appLocale: "zh-CN",
          setAppLocale: () => undefined,
          t: (key, values) => translateWebMessage("zh-CN", key, values),
        }}
      >
        <UsageProviderAccountsLimits
          environments={[]}
          hiddenDrivers={new Set()}
          now={NOW}
          injectedSummaries={[
            {
              environmentId: ENV_ID,
              summary: {
                ...claudeSummary,
                route: {
                  ...claudeSummary.route,
                  failoverPolicy: {
                    ...DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY,
                    autoSwitchOnExhausted: true,
                  },
                },
                recentFailovers: [
                  {
                    idempotencyKey: "fixture-event",
                    threadId: ThreadId.make("fixture-thread"),
                    runId: RunId.make("fixture-run"),
                    rootRunId: RunId.make("fixture-run"),
                    fromAccountId: ProviderAccountId.make("claude-a"),
                    fromLabel: "Claude Max #1",
                    toAccountId: ProviderAccountId.make("claude-b"),
                    toLabel: "Claude Max #2",
                    reason: "rate-limited",
                    blockedBy: null,
                    resumedMode: "automatic",
                    cooldownUntilMs: NOW + 22 * 60_000,
                    nextRetryAtMs: null,
                    createdAt: "2026-12-09T12:00:00.000Z",
                  },
                ],
              },
            },
            { environmentId: ENV_ID, summary: deepSeekSummary },
          ]}
        />
      </WebI18nContext>,
    );

    await expect.element(screen.getByText("Claude Max #1")).toBeVisible();
    await expect.element(screen.getByText("Claude Max #2")).toBeVisible();
    await expect.element(screen.getByText("DeepSeek API Primary")).toBeVisible();
    await expect.element(screen.getByText(/24\.80/)).toBeVisible();
    await expect.element(screen.getByText("自动接替已开启")).toBeVisible();
    await expect.element(screen.getByText("最近接替记录")).toBeVisible();
    await expect
      .element(screen.getByText(/已从 Claude Max #1 自动切至 Claude Max #2/))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "清除冷却" }));
    expect(mocks.updateAccount).toHaveBeenCalledWith({
      instanceId: "claudeAgent",
      accountId: "claude-a",
      clearCooldown: true,
    });

    await userEvent.click(screen.getByRole("button", { name: "切换到备用账号 (Claude Max #2)" }));
    expect(mocks.switchAccount).toHaveBeenCalledWith({
      instanceId: "claudeAgent",
      accountId: "claude-b",
    });
  });
});
