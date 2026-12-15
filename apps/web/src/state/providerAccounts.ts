import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderAccount,
  type ProviderAccountAuthMethod,
  type ProviderAccountBalanceAmount,
  type ProviderAccountCapabilities,
  type ProviderAccountId,
  type ProviderAccountFailoverEvent,
  type ProviderAccountProviderKind,
  type ProviderAccountsAddInput,
  type ProviderAccountsInstanceSummary,
  type ProviderAccountsLoginInstruction,
  type ProviderAccountsRefreshQuotaInput,
  type ProviderAccountsRemoveInput,
  type ProviderAccountsSwitchInput,
  type ProviderAccountsUpdateInput,
  type ProviderAccountsValidateInput,
  type ProviderAccountWithQuota,
  type ProviderAccountUsage,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { coreRoutingQuotaWindows } from "@t3tools/shared/coreRoutingQuota";
import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
import { formatDuration, remainingPercent } from "@t3tools/shared/usageLimits";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { useEffect, useEffectEvent } from "react";
import * as Cause from "effect/Cause";

import { useEnvironmentQuery } from "./query";
import { serverEnvironment } from "./server";
import { useEnvironmentScope } from "./session";
import { useAtomCommand } from "./use-atom-command";

export type AccountHealthBadgeState =
  | "healthy"
  | "rate-limited"
  | "needs-reauth"
  | "paused"
  | "error"
  | "unknown";

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function isCopilotAcpConfig(config: unknown): boolean {
  const data = asRecord(config);
  const agentId = typeof data.agentId === "string" ? data.agentId.trim().toLowerCase() : "";
  const commandPath = typeof data.commandPath === "string" ? data.commandPath.trim() : "";
  return (
    agentId === "github-copilot-cli" ||
    agentId === "copilot" ||
    /(?:^|[\\/])copilot(?:\.exe|\.cmd)?$/i.test(commandPath)
  );
}

/**
 * Mirrors server `classifyProviderAccountKind` for deciding which instances
 * show the multi-account management UI.
 */
export function classifyMultiAccountProviderKind(
  driverKind: ProviderDriverKind | string,
  config?: unknown,
): ProviderAccountProviderKind | null {
  if (driverKind === "codex") return "codex";
  if (driverKind === "antigravity") return "antigravity";
  if (driverKind === "opencode") return "opencode";
  if (driverKind === "claudeAgent") {
    return asRecord(config).gateway === "deepseek" ? "deepseek" : "claude";
  }
  if (driverKind === "acpRegistry") {
    if (isHarnessConfig(config)) return "deepseek";
    if (isCopilotAcpConfig(config)) return "copilot";
  }
  return null;
}

export function orderProviderAccounts(
  summary: ProviderAccountsInstanceSummary,
): ReadonlyArray<ProviderAccountWithQuota> {
  const byId = new Map<ProviderAccountId, ProviderAccountWithQuota>();
  for (const item of summary.accounts) {
    byId.set(item.account.id, item);
  }
  const ordered: ProviderAccountWithQuota[] = [];
  for (const id of summary.route.orderAccountIds) {
    const found = byId.get(id);
    if (found) {
      ordered.push(found);
      byId.delete(id);
    }
  }
  for (const remaining of byId.values()) {
    ordered.push(remaining);
  }
  return ordered;
}

export function formatMaskedIdentity(account: ProviderAccount): string | null {
  const id = account.accountIdentity;
  if (!id) return null;
  if (id.emailMasked?.trim()) return id.emailMasked.trim();
  if (id.accountLogin?.trim()) {
    const login = id.accountLogin.trim();
    return login.startsWith("@") ? login : `@${login}`;
  }
  if (id.displayName?.trim()) return id.displayName.trim();
  if (id.orgId?.trim()) return id.orgId.trim();
  return null;
}

export function withHarnessBalance(
  entry: ProviderAccountWithQuota,
  usage: ProviderAccountUsage | undefined,
): ProviderAccountWithQuota {
  const { account, quota } = entry;
  if (
    !entry.isActive ||
    !account.isDefaultMigrated ||
    account.authMethod !== "cli-managed" ||
    account.providerKind !== "deepseek" ||
    account.profilePath ||
    account.secretRef ||
    usage?.kind !== "money" ||
    !usage.amounts.length ||
    (quota && quota.checkedAt >= usage.checkedAt) ||
    account.updatedAt > usage.checkedAt
  )
    return entry;
  return {
    ...entry,
    account: { ...account, status: account.status === "paused" ? "paused" : "active" },
    quota: {
      accountId: account.id,
      credentialRevision: account.credentialRevision,
      source: "deepseek-harness",
      checkedAt: usage.checkedAt,
      state: usage.amounts.some(({ amount }) => amount > 0) ? "ok" : "rate-limited",
      balances: usage.amounts,
      windows: [],
    },
  };
}

/** The account query and the debounced provider subscription can arrive in either order. */
export function accountUsageLimits(
  provider: Pick<ServerProvider, "instanceId" | "accountBinding" | "usageLimits">,
  summary: ProviderAccountsInstanceSummary | undefined,
): ServerProvider["usageLimits"] {
  if (!summary || summary.instanceId !== provider.instanceId) return provider.usageLimits;
  const active = summary.accounts.find(
    (entry) => entry.account.id === summary.route.activeAccountId,
  );
  if (!active) return undefined;
  const { account, quota } = active;
  const binding = provider.accountBinding;
  const sameAccount = binding
    ? binding.accountId === account.id && binding.credentialRevision === account.credentialRevision
    : account.isDefaultMigrated && !account.profilePath && !account.secretRef;
  const live = sameAccount ? provider.usageLimits : undefined;
  if (
    !quota ||
    quota.accountId !== account.id ||
    quota.credentialRevision !== account.credentialRevision
  )
    return live;
  if (quota.state === "stale-token") return undefined;
  if (
    live &&
    !live.unavailable &&
    live.windows.length &&
    Date.parse(live.checkedAt) > Date.parse(quota.checkedAt)
  )
    return live;
  if ((quota.state !== "ok" && quota.state !== "rate-limited") || !quota.windows.length)
    return account.isDefaultMigrated && !account.profilePath ? live : undefined;
  return { ...live, unavailable: undefined, checkedAt: quota.checkedAt, windows: quota.windows };
}

export function currentAccountWindows(entry: ProviderAccountWithQuota, now: number) {
  const { account, quota } = entry;
  if (
    !quota ||
    ((account.cooldownUntilMs ?? 0) > now &&
      quota.state === "ok" &&
      account.updatedAt > quota.checkedAt)
  )
    return [];
  return quota.windows.filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > now);
}

export function withAccountUsage(
  entry: ProviderAccountWithQuota,
  limits: ServerProvider["usageLimits"],
  now: number,
): ProviderAccountWithQuota {
  if (
    !entry.isActive ||
    (entry.account.providerKind !== "codex" && entry.account.providerKind !== "claude") ||
    !limits ||
    limits.unavailable ||
    entry.quota?.state === "stale-token" ||
    (entry.quota && entry.quota.checkedAt >= limits.checkedAt)
  )
    return entry;
  // The UI clock may be rounded down to the start of the minute.
  const applicable = coreRoutingQuotaWindows(
    { driver: entry.account.driverKind, usageLimits: limits },
    "",
    Math.max(now, Date.parse(limits.checkedAt)),
  );
  const windows = limits.windows.filter((w) => applicable.includes(w));
  if (!windows.length) return entry;
  return {
    ...entry,
    quota: {
      accountId: entry.account.id,
      credentialRevision: entry.account.credentialRevision,
      checkedAt: limits.checkedAt,
      state: "ok",
      windows,
    },
  };
}

export function activeCooldownUntilMs(entry: ProviderAccountWithQuota, now: number): number | null {
  const quota = entry.quota;
  const quotaUntil =
    quota?.state !== "rate-limited"
      ? undefined
      : (quota.retryAtMs ??
        (quota.resetAt ? Date.parse(quota.resetAt) : Date.parse(quota.checkedAt) + 30 * 60_000));
  const candidates = [entry.account.cooldownUntilMs, quotaUntil].filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value) && value > now,
  );
  if (candidates.length === 0) return null;
  return Math.max(...candidates);
}

function isAccountExhausted(entry: ProviderAccountWithQuota, now: number): boolean {
  const windows = currentAccountWindows(entry, now);
  return windows.some((window) => remainingPercent(window) <= 0);
}

export function classifyAccountHealth(
  entry: ProviderAccountWithQuota,
  now: number,
): AccountHealthBadgeState {
  if (entry.isPaused || entry.account.status === "paused") return "paused";
  if (entry.account.status === "needs-reauth" || entry.quota?.state === "stale-token") {
    return "needs-reauth";
  }
  if (
    activeCooldownUntilMs(entry, now) !== null ||
    (entry.quota?.state === "ok" && isAccountExhausted(entry, now))
  ) {
    return "rate-limited";
  }
  if (entry.account.status === "error") return "error";
  if (entry.quota?.state === "ok") return "healthy";
  if (
    entry.quota?.state === "unknown" ||
    entry.quota?.state === "usage-unavailable" ||
    entry.account.status === "unknown"
  ) {
    return "unknown";
  }
  return entry.account.status === "active" ? "healthy" : "unknown";
}

export function isAccountRateLimitedOrExhausted(
  entry: ProviderAccountWithQuota,
  now: number,
): boolean {
  const state = classifyAccountHealth(entry, now);
  return state === "rate-limited" || state === "needs-reauth" || state === "error";
}

/**
 * Picks the highest-priority backup account (following `orderAccountIds`) that is
 * not active, not paused, not expired, and not rate-limited/exhausted.
 */
export function selectHealthyBackupAccount(
  summary: ProviderAccountsInstanceSummary,
  now: number,
): ProviderAccountWithQuota | null {
  if (!summary.capabilities.canSwitchActive) return null;
  const ordered = orderProviderAccounts(summary);
  for (const candidate of ordered) {
    if (candidate.isActive || candidate.isPaused) continue;
    const health = classifyAccountHealth(candidate, now);
    if (health === "healthy" || health === "unknown") {
      return candidate;
    }
  }
  return null;
}

export function autoSwitchOnExhausted(summary: ProviderAccountsInstanceSummary): boolean {
  const policy = summary.route.failoverPolicy;
  return policy?.autoSwitchOnExhausted ?? policy?.mode === "auto";
}

export function formatAccountFailover(event: ProviderAccountFailoverEvent, locale: string): string {
  const zh = locale === "zh-CN";
  const reasons = {
    "rate-limited": zh ? "限流" : "rate limit",
    "quota-exhausted": zh ? "额度耗尽" : "quota exhausted",
    "insufficient-balance": zh ? "余额不足" : "insufficient balance",
    "stale-token": zh ? "凭据过期" : "sign-in expired",
  };
  const blocks = {
    noOtherAccount: zh ? "没有备用账号" : "No backup account",
    allCoolingDown: zh ? "可用账号仍在冷却" : "Accounts are cooling down",
    allPaused: zh ? "备用账号均已暂停" : "All backup accounts are paused",
    notSignedIn: zh ? "备用账号需要登录" : "Backup accounts need sign-in",
    couldNotCheck: zh ? "无法确认备用账号可用" : "Could not verify backup accounts",
    historyCannotMove: zh
      ? "当前会话无法跨账号续接，请手动切换后从摘要续跑"
      : "This conversation cannot resume natively on a backup. Switch accounts and resume with a summary.",
    policyDisabled: zh ? "自动接替已关闭" : "Automatic failover is off",
    manualPriority: zh ? "已保留手动选择" : "Manual account selection was kept",
    turnLimit: zh ? "已达本轮自动切换上限" : "This turn reached the automatic switch limit",
  };
  if (event.toLabel !== null) {
    const switched = zh
      ? `已从 ${event.fromLabel} 自动切至 ${event.toLabel}（原因：${reasons[event.reason]}）`
      : `Automatically switched from ${event.fromLabel} to ${event.toLabel} (${reasons[event.reason]}).`;
    return event.resumedMode === "checkpoint"
      ? `${switched} ${zh ? "请确认后从断点继续。" : "Review the previous turn before resuming."}`
      : switched;
  }
  if (event.resumedMode === "refreshed")
    return zh ? `${event.fromLabel} 的凭据已刷新` : `Refreshed credentials for ${event.fromLabel}.`;
  const blocked = event.blockedBy === null ? reasons[event.reason] : blocks[event.blockedBy];
  const retry =
    event.nextRetryAtMs === null
      ? null
      : new Date(event.nextRetryAtMs).toLocaleString(locale, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
  return retry === null
    ? blocked
    : `${blocked} · ${zh ? "最快恢复" : "Earliest recovery"} ${retry}`;
}

export function formatAccountCooldown(
  untilMs: number | null,
  now: number,
  locale: string,
): string | null {
  if (untilMs === null || untilMs <= now) return null;
  const remaining = formatDuration(untilMs - now);
  return locale === "zh-CN" ? `冷却中 ${remaining}` : `Cooldown ${remaining}`;
}

export function formatAccountBalanceList(
  balances: ReadonlyArray<ProviderAccountBalanceAmount> | undefined,
  locale: string,
): string | null {
  if (!balances || balances.length === 0) return null;
  return balances
    .map((entry) => {
      const currency = entry.currency.toUpperCase();
      try {
        return new Intl.NumberFormat(locale === "zh-CN" ? "zh-CN" : "en-US", {
          style: "currency",
          currency,
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(entry.amount);
      } catch {
        return `${entry.amount.toFixed(2)} ${currency}`;
      }
    })
    .join(" / ");
}

export function formatAccountQuotaSummary(
  entry: ProviderAccountWithQuota,
  capabilities: ProviderAccountCapabilities,
  now: number,
  locale: string,
): string {
  const zh = locale === "zh-CN";
  const health = classifyAccountHealth(entry, now);
  const cooldown = formatAccountCooldown(activeCooldownUntilMs(entry, now), now, locale);
  if (health === "paused") return zh ? "已暂停" : "Paused";
  if (health === "needs-reauth") return zh ? "凭据过期" : "Needs re-auth";
  const windows = currentAccountWindows(entry, now);
  if (health === "rate-limited" && !windows.length) {
    if (cooldown) return zh ? `限流 · ${cooldown}` : `Rate limited · ${cooldown}`;
    return zh ? "额度已耗尽 / 限流" : "Exhausted / Rate limited";
  }
  if (entry.quota?.balances && entry.quota.balances.length > 0) {
    const formatted = formatAccountBalanceList(entry.quota.balances, locale);
    if (formatted) return zh ? `余额 ${formatted}` : `Balance ${formatted}`;
  }
  if (windows.length > 0) {
    const text = windows
      .slice(0, 2)
      .map((window) => {
        const pct = remainingPercent(window);
        const tag =
          window.kind === "session"
            ? "5h"
            : window.kind === "weekly"
              ? "7d"
              : window.label.slice(0, 8);
        return `${tag} ${pct}%`;
      })
      .join(" · ");
    if (health === "rate-limited") {
      const status = cooldown
        ? zh
          ? `限流 · ${cooldown}`
          : `Rate limited · ${cooldown}`
        : zh
          ? "额度已耗尽"
          : "Exhausted";
      return `${status} · ${text}`;
    }
    return text;
  }
  if (!capabilities.canProbeQuota || entry.quota?.state === "unknown") {
    return zh ? "额度未知" : "Quota unknown";
  }
  if (entry.quota?.state === "usage-unavailable") {
    return zh ? "额度暂不可用" : "Quota unavailable";
  }
  return zh ? "正常" : "Healthy";
}

export function formatAccountHealthLabel(state: AccountHealthBadgeState, locale: string): string {
  const zh = locale === "zh-CN";
  switch (state) {
    case "healthy":
      return zh ? "正常" : "Healthy";
    case "rate-limited":
      return zh ? "限流" : "Rate limited";
    case "needs-reauth":
      return zh ? "凭据过期" : "Needs re-auth";
    case "paused":
      return zh ? "已暂停" : "Paused";
    case "error":
      return zh ? "异常" : "Error";
    case "unknown":
      return zh ? "未知" : "Unknown";
  }
}

export function formatAuthMethodLabel(method: ProviderAccountAuthMethod, locale: string): string {
  const zh = locale === "zh-CN";
  switch (method) {
    case "api-key":
      return zh ? "API Key / Token" : "API Key / Token";
    case "oauth":
      return zh ? "OAuth 托管登录" : "Managed OAuth";
    case "device-code":
      return zh ? "设备码登录 (Device Auth)" : "Device Code Login";
    case "token-snapshot":
      return zh ? "Token 快照 JSON" : "Token Snapshot JSON";
    case "profile-dir":
      return zh ? "受管目录绑定" : "Managed Profile Dir";
    case "cli-managed":
      return zh ? "CLI 托管登录" : "CLI Managed Login";
  }
}

export function supportedAuthMethodsForCapabilities(
  providerKind: ProviderAccountProviderKind,
  capabilities: ProviderAccountCapabilities,
): ReadonlyArray<ProviderAccountAuthMethod> {
  if (providerKind === "deepseek" && capabilities.canImportProfile) {
    return capabilities.canImportApiKey ? ["profile-dir", "api-key"] : ["profile-dir"];
  }
  const methods: ProviderAccountAuthMethod[] = [];
  if (capabilities.canImportApiKey) {
    methods.push("api-key");
  }
  if (capabilities.canLoginOAuth) {
    methods.push("oauth");
  }
  if (capabilities.canLoginDeviceCode) {
    methods.push("device-code");
  }
  if (
    providerKind === "codex" ||
    providerKind === "claude" ||
    providerKind === "antigravity" ||
    providerKind === "opencode"
  ) {
    if (capabilities.canAddAccount) {
      methods.push("token-snapshot");
    }
  }
  if (capabilities.canImportProfile) {
    methods.push("profile-dir");
  }
  if (methods.length === 0 && capabilities.canAddAccount) {
    methods.push("cli-managed");
  }
  return methods;
}

function shellQuoteValue(value: string): string {
  if (/^[a-zA-Z0-9_./:-]+$/.test(value)) return value;
  return `"${value.replace(/["\\$`]/g, "\\$&")}"`;
}

export function formatLoginInstructionCommand(
  instruction: ProviderAccountsLoginInstruction,
): string {
  const envPrefix = Object.entries(instruction.environmentOverrides)
    .map(([key, value]) => `${key}=${shellQuoteValue(value)}`)
    .join(" ");
  const cmd = [instruction.command, ...instruction.args].map(shellQuoteValue).join(" ");
  return envPrefix ? `${envPrefix} ${cmd}` : cmd;
}

export function extractAccountCommandError(cause: Cause.Cause<unknown>, fallback: string): string {
  const squashed = Cause.squash(cause);
  if (squashed instanceof Error && squashed.message.trim().length > 0) {
    return squashed.message;
  }
  return fallback;
}

export function useEnvironmentProviderAccounts(
  environmentId: EnvironmentId | null,
  options?: {
    readonly instanceId?: ProviderInstanceId;
    readonly threadId?: ThreadId;
    readonly includeQuotas?: boolean;
    readonly enabled?: boolean;
  },
) {
  const enabled =
    (options?.enabled ?? true) &&
    environmentId !== null &&
    typeof serverEnvironment?.providerAccountsList === "function";
  const atom = enabled
    ? serverEnvironment.providerAccountsList({
        environmentId,
        input: {
          ...(options?.instanceId !== undefined ? { instanceId: options.instanceId } : {}),
          ...(options?.threadId !== undefined ? { threadId: options.threadId } : {}),
          includeQuotas: options?.includeQuotas ?? true,
        },
      })
    : null;
  const query = useEnvironmentQuery(atom);
  const recheckCached = useEffectEvent(() => {
    if (!environmentId || !query.data || query.isPending) return;
    const now = toServerClock(environmentId, Date.now());
    if (
      query.data.instances.some((summary) =>
        summary.accounts.some(
          ({ quota, isPaused }) =>
            !isPaused &&
            quota &&
            ((quota.resetAt && Date.parse(quota.resetAt) <= now) ||
              quota.windows.some((w) => w.resetsAt && Date.parse(w.resetsAt) <= now)),
        ),
      )
    )
      query.refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a mounted query may have crossed a reset while another view kept the same atom alive
  useEffect(() => {
    if (atom) recheckCached();
  }, [atom]);
  return query;
}

export function useProviderAccountActions(environmentId: EnvironmentId | null) {
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const addCommand = useAtomCommand(serverEnvironment.addProviderAccount, {
    reportFailure: false,
  });
  const validateCommand = useAtomCommand(serverEnvironment.validateProviderAccount, {
    reportFailure: false,
  });
  const updateCommand = useAtomCommand(serverEnvironment.updateProviderAccount, {
    reportFailure: false,
  });
  const removeCommand = useAtomCommand(serverEnvironment.removeProviderAccount, {
    reportFailure: false,
  });
  const switchCommand = useAtomCommand(serverEnvironment.switchProviderAccount, {
    reportFailure: false,
  });
  const refreshQuotaCommand = useAtomCommand(serverEnvironment.refreshProviderAccountQuota, {
    reportFailure: false,
  });

  const requireEnv = () => {
    if (environmentId === null) {
      throw new Error("No environment selected.");
    }
    return environmentId;
  };

  return {
    canManageProviders,
    addAccount: (input: ProviderAccountsAddInput) =>
      addCommand({ environmentId: requireEnv(), input }),
    validateAccount: (input: ProviderAccountsValidateInput) =>
      validateCommand({ environmentId: requireEnv(), input }),
    updateAccount: (input: ProviderAccountsUpdateInput) =>
      updateCommand({ environmentId: requireEnv(), input }),
    removeAccount: (input: ProviderAccountsRemoveInput) =>
      removeCommand({ environmentId: requireEnv(), input }),
    switchAccount: (input: ProviderAccountsSwitchInput) =>
      switchCommand({ environmentId: requireEnv(), input }),
    refreshQuota: (input: ProviderAccountsRefreshQuotaInput) =>
      refreshQuotaCommand({ environmentId: requireEnv(), input }),
  };
}
