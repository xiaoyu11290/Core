import type {
  EnvironmentId,
  ProviderAccountId,
  ProviderAccountsInstanceSummary,
  ProviderAccountWithQuota,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProvider,
} from "@t3tools/contracts";
import {
  ArrowRightLeftIcon,
  CheckIcon,
  ClockIcon,
  InfoIcon,
  RefreshCwIcon,
  WalletIcon,
} from "lucide-react";
import { useState } from "react";

import { useI18n } from "../../i18n/WebI18nContext";
import { cn } from "../../lib/utils";
import {
  type AccountHealthBadgeState,
  activeCooldownUntilMs,
  accountUsageLimits,
  withAccountUsage,
  currentAccountWindows,
  classifyAccountHealth,
  autoSwitchOnExhausted,
  formatAccountFailover,
  extractAccountCommandError,
  formatAccountBalanceList,
  formatAccountCooldown,
  formatAccountHealthLabel,
  formatMaskedIdentity,
  isAccountRateLimitedOrExhausted,
  orderProviderAccounts,
  selectHealthyBackupAccount,
  useEnvironmentProviderAccounts,
  useProviderAccountActions,
} from "../../state/providerAccounts";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { LimitWindows } from "./UsageLimits";

function healthVariant(
  state: AccountHealthBadgeState,
): "success" | "warning" | "error" | "secondary" | "outline" {
  switch (state) {
    case "healthy":
      return "success";
    case "rate-limited":
      return "warning";
    case "needs-reauth":
    case "error":
      return "error";
    case "paused":
      return "secondary";
    case "unknown":
      return "outline";
  }
}

function formatCheckedAt(iso: string | undefined, locale: string): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleTimeString(locale === "zh-CN" ? "zh-CN" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fallbackProviderDisplayName(
  summary: ProviderAccountsInstanceSummary,
  locale: string,
): string {
  switch (summary.providerKind) {
    case "deepseek":
      return summary.driverKind === "acpRegistry" ? "DeepSeek Harness" : "DeepSeek";
    case "copilot":
      return "GitHub Copilot";
    case "opencode":
      if (summary.capabilities.isolationMode === "external-opaque") {
        return locale === "zh-CN" ? "OpenCode（外部服务）" : "OpenCode (External)";
      }
      return "OpenCode";
    default:
      return providerClients.get(summary.driverKind)?.label || String(summary.instanceId);
  }
}

function InstanceAccountsLimitCard({
  environmentId,
  environmentLabel,
  summary,
  providerMeta,
  now,
  onSwitched,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | undefined;
  readonly summary: ProviderAccountsInstanceSummary;
  readonly providerMeta?: ServerProvider | undefined;
  readonly now: number;
  readonly onSwitched?:
    | ((instanceId: ProviderInstanceId, accountId: ProviderAccountId) => void)
    | undefined;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const actions = useProviderAccountActions(environmentId);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const limits = providerMeta ? accountUsageLimits(providerMeta, summary) : undefined;
  const ordered = orderProviderAccounts(summary).map((entry) =>
    withAccountUsage(entry, limits, now),
  );
  const healthyBackup = selectHealthyBackupAccount(summary, now);
  const displayName =
    providerMeta?.displayName?.trim() || fallbackProviderDisplayName(summary, locale);
  const isExternalOpaque = summary.capabilities.isolationMode === "external-opaque";
  const isCopilot = summary.providerKind === "copilot";

  const handleRefresh = async (accountId?: ProviderAccountId) => {
    if (!summary.capabilities.canProbeQuota || !actions.canManageProviders) return;
    setBusyKey(accountId ? `refresh:${accountId}` : "refresh:all");
    const result = await actions
      .refreshQuota({
        instanceId: summary.instanceId,
        ...(accountId !== undefined ? { accountId } : {}),
      })
      .finally(() => setBusyKey(null));
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "刷新额度失败" : "Quota refresh failed",
        description: extractAccountCommandError(
          result.cause,
          zh ? "无法获取最新额度。" : "Could not refresh quota.",
        ),
      });
      return;
    }
    if (
      result.value.quotas.some(
        (q) => q.state === "usage-unavailable" || q.state === "stale-token" || q.errorMessage,
      )
    ) {
      toastManager.add({
        type: "warning",
        title: zh ? "部分账号额度暂不可用" : "Some quotas are unavailable",
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: zh ? "已刷新账号额度" : "Account quota refreshed",
      description: displayName,
    });
  };

  const clearCooldown = async (accountId: ProviderAccountId) => {
    setBusyKey(`cooldown:${accountId}`);
    const result = await actions.updateAccount({
      instanceId: summary.instanceId,
      accountId,
      clearCooldown: true,
    });
    setBusyKey(null);
    if (result._tag === "Failure")
      toastManager.add({
        type: "error",
        title: zh ? "清除冷却失败" : "Could not clear cooldown",
        description: extractAccountCommandError(result.cause, zh ? "请重试。" : "Try again."),
      });
  };

  const handleSwitch = async (target: ProviderAccountWithQuota) => {
    if (!summary.capabilities.canSwitchActive || !actions.canManageProviders) return;
    setBusyKey(`switch:${target.account.id}`);
    const result = await actions.switchAccount({
      instanceId: summary.instanceId,
      accountId: target.account.id,
      ...(target.isPaused ? { unpauseIfPaused: true } : {}),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "切换账号失败" : "Failed to switch account",
        description: extractAccountCommandError(
          result.cause,
          zh ? "无法切换至目标账号。" : "Could not switch account.",
        ),
      });
      return;
    }
    onSwitched?.(summary.instanceId, target.account.id);
    toastManager.add({
      type: "success",
      title: zh ? "已切换生效账号" : "Switched active account",
      description: `${displayName} · ${target.account.label}`,
    });
  };

  return (
    <section
      data-testid={`usage-instance-accounts-${summary.instanceId}`}
      className="overflow-hidden rounded-xl border border-border/70 bg-card/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <ProviderInstanceIcon
            driverKind={summary.driverKind}
            instanceId={summary.instanceId}
            displayName={displayName}
            accentColor={providerMeta?.accentColor}
            className="size-5 shrink-0"
            iconClassName="size-4 text-foreground/80"
          />
          <h3 className="truncate text-sm font-medium text-foreground">{displayName}</h3>
          {environmentLabel ? (
            <span className="truncate text-xs text-muted-foreground">· {environmentLabel}</span>
          ) : null}
          <Badge variant="outline" size="sm">
            {zh ? `${ordered.length} 个账号` : `${ordered.length} accounts`}
          </Badge>
          {summary.capabilities.canSwitchActive && autoSwitchOnExhausted(summary) ? (
            <Badge variant="success" size="sm">
              {zh ? "自动接替已开启" : "Automatic failover on"}
            </Badge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {summary.capabilities.canProbeQuota && actions.canManageProviders ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busyKey !== null}
              onClick={() => void handleRefresh()}
            >
              {busyKey === "refresh:all" ? <Spinner /> : <RefreshCwIcon className="size-3.5" />}
              {zh ? "刷新" : "Refresh"}
            </Button>
          ) : null}
        </div>
      </div>

      {isExternalOpaque ? (
        <div className="flex items-start gap-2 px-4 py-3 text-xs text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {zh
              ? "外部 OpenCode 服务仅透传：额度与凭据由远端服务器自行管理。"
              : "External OpenCode server (pass-through only): credentials and quotas are managed remotely."}
          </span>
        </div>
      ) : (
        <div className="divide-y divide-border/60">
          {ordered.map((entry) => {
            const health = classifyAccountHealth(entry, now);
            const masked = formatMaskedIdentity(entry.account);
            const cooldownText = formatAccountCooldown(
              activeCooldownUntilMs(entry, now),
              now,
              locale,
            );
            const checkedAt = formatCheckedAt(entry.quota?.checkedAt, locale);
            const balanceText = formatAccountBalanceList(entry.quota?.balances, locale);
            const windows = currentAccountWindows(entry, now);
            const needsFailoverAction =
              entry.isActive && isAccountRateLimitedOrExhausted(entry, now);

            return (
              <div
                key={entry.account.id}
                data-testid={`usage-account-row-${entry.account.id}`}
                className={cn(
                  "flex flex-col gap-2 px-4 py-3",
                  entry.isActive && "bg-primary/[0.03]",
                  needsFailoverAction && "bg-warning/[0.06]",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium text-foreground">
                      {entry.account.label}
                    </span>
                    {masked ? (
                      <span className="truncate text-xs text-muted-foreground">({masked})</span>
                    ) : null}
                    {entry.isActive ? (
                      <Badge variant="success" size="sm">
                        <CheckIcon className="size-3" />
                        {zh ? "当前生效" : "Active"}
                      </Badge>
                    ) : null}
                    <Badge variant={healthVariant(health)} size="sm">
                      {formatAccountHealthLabel(health, locale)}
                    </Badge>
                    {cooldownText ? (
                      <span className="inline-flex items-center gap-1 text-2xs font-medium text-warning-foreground">
                        <ClockIcon className="size-3" />
                        {cooldownText}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex max-w-full flex-wrap items-center gap-1.5">
                    {checkedAt ? (
                      <span className="text-2xs text-muted-foreground tabular-nums">
                        {zh ? `更新于 ${checkedAt}` : `Updated ${checkedAt}`}
                      </span>
                    ) : null}

                    {cooldownText && actions.canManageProviders ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={busyKey !== null}
                        onClick={() => void clearCooldown(entry.account.id)}
                      >
                        {zh ? "清除冷却" : "Clear cooldown"}
                      </Button>
                    ) : null}
                    {needsFailoverAction &&
                    summary.capabilities.canProbeQuota &&
                    actions.canManageProviders ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={busyKey !== null}
                        onClick={() => void handleRefresh(entry.account.id)}
                      >
                        {busyKey === `refresh:${entry.account.id}` ? (
                          <Spinner />
                        ) : (
                          <RefreshCwIcon className="size-3" />
                        )}
                        {zh ? "刷新" : "Refresh"}
                      </Button>
                    ) : null}

                    {needsFailoverAction && healthyBackup && actions.canManageProviders ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="default"
                        disabled={busyKey !== null}
                        onClick={() => void handleSwitch(healthyBackup)}
                      >
                        {busyKey === `switch:${healthyBackup.account.id}` ? (
                          <Spinner />
                        ) : (
                          <ArrowRightLeftIcon className="size-3" />
                        )}
                        {zh
                          ? `切换到备用账号 (${healthyBackup.account.label})`
                          : `Switch to backup (${healthyBackup.account.label})`}
                      </Button>
                    ) : null}

                    {!entry.isActive &&
                    summary.capabilities.canSwitchActive &&
                    actions.canManageProviders ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={busyKey !== null}
                        onClick={() => void handleSwitch(entry)}
                      >
                        {busyKey === `switch:${entry.account.id}` ? <Spinner /> : null}
                        {entry.isPaused
                          ? zh
                            ? "恢复并启用"
                            : "Resume & Use"
                          : zh
                            ? "切换启用"
                            : "Use account"}
                      </Button>
                    ) : null}
                  </div>
                </div>

                {windows.length > 0 ? (
                  <LimitWindows
                    compact
                    driver={summary.driverKind}
                    accentColor={providerMeta?.accentColor}
                    windows={windows}
                    now={now}
                  />
                ) : null}

                {balanceText ? (
                  <div className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/25 px-2.5 py-1.5 text-xs">
                    <WalletIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="text-muted-foreground">
                      {zh ? "当前余额" : "Available balance"}
                    </span>
                    <span className="ms-auto font-medium text-foreground tabular-nums">
                      {balanceText}
                    </span>
                  </div>
                ) : null}

                {isCopilot || !summary.capabilities.canProbeQuota ? (
                  <p className="text-xs text-muted-foreground">
                    {entry.quota?.errorMessage ??
                      (zh
                        ? "额度未知：Copilot CLI 暂不提供订阅剩余额度探测接口。"
                        : "Quota unknown: Copilot CLI does not expose a reliable subscription quota API.")}
                  </p>
                ) : entry.quota?.errorMessage && !balanceText ? (
                  <p className="text-xs text-muted-foreground">{entry.quota.errorMessage}</p>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {summary.recentFailovers?.length ? (
        <div className="space-y-1 border-t border-border/60 px-4 py-3 text-xs">
          <h4 className="font-medium">{zh ? "最近接替记录" : "Recent account failovers"}</h4>
          <ul className="space-y-1 text-muted-foreground">
            {summary.recentFailovers.slice(0, 3).map((event) => (
              <li key={event.idempotencyKey}>
                {formatCheckedAt(event.createdAt, locale)} · {formatAccountFailover(event, locale)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function EnvironmentAccountsLimitsBlock({
  environmentId,
  environmentLabel,
  providers,
  hiddenDrivers,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly hiddenDrivers: ReadonlySet<ProviderDriverKind>;
  readonly now: number;
}) {
  const query = useEnvironmentProviderAccounts(environmentId, { includeQuotas: true });
  const providerByInstance = new Map(providers.map((provider) => [provider.instanceId, provider]));

  const visibleInstances = (query.data?.instances ?? []).filter(
    (summary) =>
      !hiddenDrivers.has(summary.driverKind) &&
      (summary.accounts.length > 0 || summary.capabilities.isolationMode === "external-opaque"),
  );

  if (visibleInstances.length === 0) return null;

  return (
    <>
      {visibleInstances.map((summary) => (
        <InstanceAccountsLimitCard
          key={`${environmentId}:${summary.instanceId}`}
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          summary={summary}
          providerMeta={providerByInstance.get(summary.instanceId)}
          now={now}
        />
      ))}
    </>
  );
}

export function UsageProviderAccountsLimits({
  environments,
  hiddenDrivers,
  now,
  injectedSummaries,
  onSwitched,
}: {
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label?: string | undefined;
    readonly providers: ReadonlyArray<ServerProvider>;
  }>;
  readonly hiddenDrivers: ReadonlySet<ProviderDriverKind>;
  readonly now: number;
  /** Optional injected summaries for isolated previews/tests without live RPC. */
  readonly injectedSummaries?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel?: string | undefined;
    readonly summary: ProviderAccountsInstanceSummary;
    readonly providerMeta?: ServerProvider | undefined;
  }>;
  readonly onSwitched?: (instanceId: ProviderInstanceId, accountId: ProviderAccountId) => void;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";

  if (injectedSummaries !== undefined) {
    const visible = injectedSummaries.filter((item) => !hiddenDrivers.has(item.summary.driverKind));
    if (visible.length === 0) return null;
    return (
      <div className="mb-6 flex flex-col gap-3" data-testid="usage-provider-accounts-limits">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-foreground">
            {zh ? "分账号额度与状态" : "Per-Account Quotas & Status"}
          </h2>
          <span className="text-xs text-muted-foreground">
            {zh
              ? "额度耗尽或限流时可一键切换至同实例备用账号"
              : "Switch to a healthy backup account with one click when rate-limited"}
          </span>
        </div>
        <div className="grid gap-3">
          {visible.map((item) => (
            <InstanceAccountsLimitCard
              key={`${item.environmentId}:${item.summary.instanceId}`}
              environmentId={item.environmentId}
              environmentLabel={item.environmentLabel}
              summary={item.summary}
              providerMeta={item.providerMeta}
              now={now}
              onSwitched={onSwitched}
            />
          ))}
        </div>
      </div>
    );
  }

  if (environments.length === 0) return null;

  return (
    <div
      className="mb-6 flex flex-col gap-3 empty:hidden"
      data-testid="usage-provider-accounts-limits"
    >
      {environments.map((environment) => (
        <EnvironmentAccountsLimitsBlock
          key={environment.environmentId}
          environmentId={environment.environmentId}
          environmentLabel={environments.length > 1 ? environment.label : undefined}
          providers={environment.providers}
          hiddenDrivers={hiddenDrivers}
          now={now}
        />
      ))}
    </div>
  );
}
