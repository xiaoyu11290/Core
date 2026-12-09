import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderAccount,
  type ProviderAccountAuthMethod,
  type ProviderAccountBalanceAmount,
  type ProviderAccountCapabilities,
  type ProviderAccountId,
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
  type ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { isHarnessConfig } from "@t3tools/shared/deepSeekHarness";
import { formatDuration, remainingPercent } from "@t3tools/shared/usageLimits";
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

export function activeCooldownUntilMs(entry: ProviderAccountWithQuota, now: number): number | null {
  const candidates = [entry.account.cooldownUntilMs, entry.quota?.retryAtMs].filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value) && value > now,
  );
  if (candidates.length === 0) return null;
  return Math.max(...candidates);
}

function isAccountExhausted(entry: ProviderAccountWithQuota): boolean {
  const windows = entry.quota?.windows ?? [];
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
    entry.quota?.state === "rate-limited" ||
    activeCooldownUntilMs(entry, now) !== null ||
    isAccountExhausted(entry)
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
  if (health === "rate-limited") {
    if (cooldown) return zh ? `限流 · ${cooldown}` : `Rate limited · ${cooldown}`;
    return zh ? "额度已耗尽 / 限流" : "Exhausted / Rate limited";
  }
  if (entry.quota?.balances && entry.quota.balances.length > 0) {
    const formatted = formatAccountBalanceList(entry.quota.balances, locale);
    if (formatted) return zh ? `余额 ${formatted}` : `Balance ${formatted}`;
  }
  const windows = entry.quota?.windows ?? [];
  if (windows.length > 0) {
    return windows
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
    .filter(([, value]) => value.length > 0)
    .map(([key, value]) => `${key}=${shellQuoteValue(value)}`)
    .join(" ");
  const cmd = [instruction.command, ...instruction.args.map(shellQuoteValue)].join(" ");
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
          includeQuotas: options?.includeQuotas ?? true,
        },
      })
    : null;
  return useEnvironmentQuery(atom);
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
