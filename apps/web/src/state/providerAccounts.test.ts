import {
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAccountsInstanceSummary,
  type ProviderAccountWithQuota,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  accountUsageLimits,
  currentAccountWindows,
  classifyAccountHealth,
  classifyMultiAccountProviderKind,
  formatAccountBalanceList,
  formatAccountCooldown,
  formatAccountQuotaSummary,
  formatLoginInstructionCommand,
  orderProviderAccounts,
  selectHealthyBackupAccount,
  supportedAuthMethodsForCapabilities,
  withHarnessBalance,
} from "./providerAccounts";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const ENV_ID = EnvironmentId.make("local-dev");
const INSTANCE_ID = ProviderInstanceId.make("codex");

function makeEntry(
  id: string,
  overrides?: Partial<ProviderAccountWithQuota> & {
    readonly status?: ProviderAccountWithQuota["account"]["status"];
    readonly cooldownUntilMs?: number | null;
  },
): ProviderAccountWithQuota {
  return {
    account: {
      id: ProviderAccountId.make(id),
      environmentId: ENV_ID,
      driverKind: ProviderDriverKind.make("codex"),
      providerKind: "codex",
      providerInstanceId: INSTANCE_ID,
      label: `Account ${id}`,
      authMethod: "oauth",
      credentialRevision: 1,
      accountIdentity: { emailMasked: `${id[0]}***@example.com`, plan: "Plus" },
      status: overrides?.status ?? "active",
      cooldownUntilMs: overrides?.cooldownUntilMs ?? null,
      createdAt: "2026-12-09T09:00:00.000Z",
      updatedAt: "2026-12-09T11:30:00.000Z",
    },
    quota:
      overrides?.quota !== undefined
        ? overrides.quota
        : {
            accountId: ProviderAccountId.make(id),
            credentialRevision: 1,
            state: "ok",
            windows: [
              {
                id: "5h",
                kind: "session",
                label: "5-hour session",
                usedPercent: 30,
                resetsAt: "2026-12-09T15:00:00.000Z",
              },
            ],
            checkedAt: "2026-12-09T11:55:00.000Z",
          },
    isActive: overrides?.isActive ?? false,
    isPaused: overrides?.isPaused ?? false,
  };
}

function makeSummary(
  accounts: ReadonlyArray<ProviderAccountWithQuota>,
  orderIds: ReadonlyArray<string>,
): ProviderAccountsInstanceSummary {
  return {
    instanceId: INSTANCE_ID,
    driverKind: ProviderDriverKind.make("codex"),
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
      providerInstanceId: INSTANCE_ID,
      driverKind: ProviderDriverKind.make("codex"),
      activeAccountId: accounts.find((entry) => entry.isActive)?.account.id ?? null,
      orderAccountIds: orderIds.map((id) => ProviderAccountId.make(id)),
      pausedAccountIds: accounts.filter((entry) => entry.isPaused).map((entry) => entry.account.id),
      version: 1,
      updatedAt: "2026-12-09T11:55:00.000Z",
    },
    accounts,
  };
}

describe("providerAccounts state helpers", () => {
  it("only accepts model quota from the active credential revision and keeps other providers independent", () => {
    const entry = makeEntry("backup", { isActive: true });
    const summary = makeSummary([entry], ["backup"]);
    const old = {
      accountBinding: { accountId: entry.account.id, credentialRevision: 2 },
      instanceId: INSTANCE_ID,
      usageLimits: {
        checkedAt: new Date(NOW).toISOString(),
        windows: [{ id: "primary", label: "5h", kind: "session" as const, usedPercent: 100 }],
      },
    };
    expect(accountUsageLimits(old, summary)?.windows[0]?.usedPercent).toBe(30);
    expect(
      accountUsageLimits(old, makeSummary([{ ...entry, quota: null }], ["backup"])),
    ).toBeUndefined();
    expect(
      accountUsageLimits({ ...old, instanceId: ProviderInstanceId.make("other") }, summary),
    ).toBe(old.usageLimits);
    expect(
      accountUsageLimits(
        { ...old, accountBinding: { ...old.accountBinding, credentialRevision: 1 } },
        summary,
      ),
    ).toBe(old.usageLimits);
  });
  it("hides a reset window and never revives a stale allowance after a 429 or unavailable read", () => {
    const entry = makeEntry("work", { isActive: true });
    const old = entry.quota!;
    const provider = {
      instanceId: INSTANCE_ID,
      accountBinding: { accountId: entry.account.id, credentialRevision: 1 },
      usageLimits: { checkedAt: old.checkedAt, windows: old.windows },
    };
    expect(currentAccountWindows(entry, Date.parse(old.windows[0]!.resetsAt!))).toEqual([]);
    for (const state of ["rate-limited", "usage-unavailable"] as const) {
      const newer = {
        ...entry,
        quota: { ...old, state, windows: [], checkedAt: new Date(NOW).toISOString() },
      };
      expect(accountUsageLimits(provider, makeSummary([newer], ["work"]))).toBeUndefined();
    }
  });

  it("only trusts unbound usage for a migrated account with no managed credentials", () => {
    const entry = makeEntry("default", { isActive: true, quota: null });
    const usageLimits = {
      checkedAt: new Date(NOW).toISOString(),
      windows: [{ id: "primary", label: "5h", kind: "session" as const, usedPercent: 100 }],
    };
    const provider = { instanceId: INSTANCE_ID, usageLimits };
    const account = { ...entry.account, isDefaultMigrated: true };
    expect(accountUsageLimits(provider, makeSummary([{ ...entry, account }], ["default"]))).toBe(
      usageLimits,
    );
    expect(
      accountUsageLimits(
        provider,
        makeSummary(
          [{ ...entry, account: { ...account, profilePath: "/profiles/other" } }],
          ["default"],
        ),
      ),
    ).toBeUndefined();
  });

  it("classifies all 6 supported multi-account provider kinds", () => {
    expect(classifyMultiAccountProviderKind("antigravity")).toBe("antigravity");
    expect(classifyMultiAccountProviderKind("codex")).toBe("codex");
    expect(classifyMultiAccountProviderKind("claudeAgent")).toBe("claude");
    expect(classifyMultiAccountProviderKind("claudeAgent", { gateway: "deepseek" })).toBe(
      "deepseek",
    );
    expect(classifyMultiAccountProviderKind("opencode")).toBe("opencode");
    expect(
      classifyMultiAccountProviderKind("acpRegistry", {
        source: "local",
        commandPath: "/usr/local/bin/dsh",
        commandArgs: ["acp"],
      }),
    ).toBe("deepseek");
    expect(classifyMultiAccountProviderKind("acpRegistry", { agentId: "github-copilot-cli" })).toBe(
      "copilot",
    );
    expect(classifyMultiAccountProviderKind("cursor")).toBeNull();
  });

  it("orders accounts according to route.orderAccountIds and selects first healthy backup", () => {
    const primary = makeEntry("acct-1", {
      isActive: true,
      quota: {
        accountId: ProviderAccountId.make("acct-1"),
        credentialRevision: 1,
        state: "rate-limited",
        windows: [{ id: "5h", kind: "session", label: "5-hour", usedPercent: 100 }],
        retryAtMs: NOW + 15 * 60_000,
        checkedAt: "2026-12-09T11:58:00.000Z",
      },
    });
    const paused = makeEntry("acct-2", { isPaused: true, status: "paused" });
    const backup = makeEntry("acct-3");

    const summary = makeSummary([backup, primary, paused], ["acct-1", "acct-2", "acct-3"]);
    const ordered = orderProviderAccounts(summary);
    expect(ordered.map((entry) => entry.account.id)).toEqual(["acct-1", "acct-2", "acct-3"]);

    expect(classifyAccountHealth(primary, NOW)).toBe("rate-limited");
    expect(classifyAccountHealth(paused, NOW)).toBe("paused");
    expect(classifyAccountHealth(backup, NOW)).toBe("healthy");

    const selected = selectHealthyBackupAccount(summary, NOW);
    expect(selected?.account.id).toBe("acct-3");
  });

  it("formats DeepSeek balances, cooldowns, Copilot unknown state, and CLI login commands", () => {
    expect(
      formatAccountBalanceList(
        [
          { currency: "USD", amount: 18.42 },
          { currency: "CNY", amount: 64.5 },
        ],
        "en",
      ),
    ).toContain("18.42");

    expect(formatAccountCooldown(NOW + 12 * 60_000, NOW, "zh-CN")).toBe("冷却中 12m");

    const copilotEntry = makeEntry("copilot-1", {
      quota: {
        accountId: ProviderAccountId.make("copilot-1"),
        credentialRevision: 1,
        state: "unknown",
        windows: [],
        checkedAt: "2026-12-09T11:55:00.000Z",
      },
    });
    const copilotSummary = formatAccountQuotaSummary(
      copilotEntry,
      {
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
      NOW,
      "zh-CN",
    );
    expect(copilotSummary).toBe("额度未知");

    expect(
      formatLoginInstructionCommand({
        command: "codex",
        args: ["login", "--device-auth"],
        environmentOverrides: {
          CODEX_HOME: "/tmp/core slots/codex-1",
          CODEX_DISABLE_DAEMON: "1",
        },
      }),
    ).toBe('CODEX_HOME="/tmp/core slots/codex-1" CODEX_DISABLE_DAEMON=1 codex login --device-auth');

    expect(
      formatLoginInstructionCommand({
        command: "/A spaced path/opencode",
        args: ["auth", "login"],
        environmentOverrides: { OPENCODE_AUTH_CONTENT: "" },
      }),
    ).toBe('OPENCODE_AUTH_CONTENT="" "/A spaced path/opencode" auth login');

    const cli = makeEntry("dsh", { status: "needs-reauth", isActive: true, quota: null });
    const entry = {
      ...cli,
      account: {
        ...cli.account,
        providerKind: "deepseek" as const,
        authMethod: "cli-managed" as const,
        isDefaultMigrated: true,
      },
    };
    const live = {
      kind: "money" as const,
      checkedAt: "2026-12-09T11:57:00.000Z",
      amounts: [{ currency: "CNY", amount: 9.29 }],
    };
    const updated = withHarnessBalance(entry, live);
    expect(classifyAccountHealth(updated, NOW)).toBe("healthy");
    expect(updated.quota?.balances).toEqual(live.amounts);
    expect(withHarnessBalance({ ...entry, isActive: false }, live).quota).toBeNull();
    expect(
      withHarnessBalance({ ...entry, account: { ...entry.account, authMethod: "api-key" } }, live)
        .quota,
    ).toBeNull();
    expect(
      withHarnessBalance(updated, { ...live, checkedAt: "2026-12-09T11:50:00.000Z", amounts: [] }),
    ).toBe(updated);
    const harness = {
      canAddAccount: true,
      canLoginOAuth: false,
      canLoginDeviceCode: false,
      canImportApiKey: true,
      canImportProfile: true,
      canSwitchActive: true,
      canProbeQuota: true,
      canContinueAcrossAccounts: false,
      isolationMode: "hybrid" as const,
    };
    expect(supportedAuthMethodsForCapabilities("deepseek", harness)).toEqual([
      "profile-dir",
      "api-key",
    ]);
    expect(
      supportedAuthMethodsForCapabilities("deepseek", {
        ...harness,
        canImportProfile: false,
        isolationMode: "secret-envelope",
      }),
    ).toEqual(["api-key"]);
    expect(
      supportedAuthMethodsForCapabilities("codex", {
        canAddAccount: true,
        canLoginOAuth: true,
        canLoginDeviceCode: true,
        canImportApiKey: true,
        canImportProfile: true,
        canSwitchActive: true,
        canProbeQuota: true,
        canContinueAcrossAccounts: true,
        isolationMode: "home-dir",
      }),
    ).toEqual(["api-key", "oauth", "device-code", "token-snapshot", "profile-dir"]);
  });
});
