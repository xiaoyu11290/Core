import type {
  EnvironmentId,
  ProviderAccountsInstanceSummary,
  ProviderAccountWithQuota,
  ProviderInstanceId,
  ProviderAccountFailoverEvent,
  RunId,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { coreRoutingQuotaWindows } from "@t3tools/shared/coreRoutingQuota";
import {
  AlertTriangleIcon,
  ArrowRightLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  RefreshCwIcon,
  UserIcon,
} from "lucide-react";
import { useState } from "react";

import { useNowAfter } from "../../hooks/useDeadline";
import { useI18n } from "../../i18n/WebI18nContext";
import { cn } from "../../lib/utils";
import {
  activeCooldownUntilMs,
  classifyAccountHealth,
  extractAccountCommandError,
  formatAccountHealthLabel,
  formatAccountFailover,
  formatAccountQuotaSummary,
  formatMaskedIdentity,
  isAccountRateLimitedOrExhausted,
  orderProviderAccounts,
  selectHealthyBackupAccount,
  useEnvironmentProviderAccounts,
  useProviderAccountActions,
} from "../../state/providerAccounts";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

function accountOptionBadgeVariant(
  entry: ProviderAccountWithQuota,
  now: number,
): "success" | "warning" | "error" | "secondary" | "outline" {
  const health = classifyAccountHealth(entry, now);
  switch (health) {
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

function AccountFailoverNotice({
  event,
  onResume,
  switchedTo,
}: {
  readonly event: ProviderAccountFailoverEvent | undefined;
  readonly onResume?: (() => void) | undefined;
  readonly switchedTo?: string | undefined;
}) {
  const { locale } = useI18n();
  if (!event && !switchedTo) return null;
  const needsCheckpoint =
    switchedTo !== undefined ||
    event?.requiresConfirmation ||
    event?.resumedMode === "checkpoint" ||
    event?.resumedMode === "refreshed" ||
    event?.blockedBy === "historyCannotMove";
  return (
    <div
      role="status"
      data-testid="provider-account-failover-notice"
      className={cn(
        "flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs",
        event?.toAccountId || switchedTo
          ? "border-border bg-accent/50"
          : "border-warning/30 bg-warning/10 text-warning-foreground",
      )}
    >
      {event?.toAccountId || switchedTo ? (
        <ArrowRightLeftIcon className="size-3.5 shrink-0" />
      ) : (
        <AlertTriangleIcon className="size-3.5 shrink-0" />
      )}
      <span className="min-w-0 flex-1">
        {switchedTo
          ? locale === "zh-CN"
            ? `已切换至 ${switchedTo}。`
            : `Switched to ${switchedTo}.`
          : event && formatAccountFailover(event, locale)}
      </span>
      {needsCheckpoint && onResume ? (
        <Button type="button" size="xs" variant="outline" onClick={onResume}>
          {locale === "zh-CN" ? "从断点继续" : "Resume from checkpoint"}
        </Button>
      ) : null}
    </div>
  );
}

export function useComposerAccountFailover({
  environmentId,
  instanceId,
  threadId,
  runId,
  limited,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId | null;
  readonly threadId: ThreadId;
  readonly runId: RunId | undefined;
  readonly limited: boolean;
}) {
  const query = useEnvironmentProviderAccounts(environmentId, {
    ...(instanceId ? { instanceId } : {}),
    ...(limited ? { threadId } : {}),
    includeQuotas: true,
    enabled: instanceId !== null && runId !== undefined,
  });
  const summary = query.data?.instances.find((item) => item.instanceId === instanceId);
  const event = summary?.recentFailovers?.find(
    (item) => item.threadId === threadId && item.runId === runId,
  );
  const active = summary?.accounts.find(
    (item) => item.account.id === summary.route.activeAccountId,
  );
  const now = useNowAfter(limited && active ? activeCooldownUntilMs(active, 0) : null);
  if (!active) return null;
  const failedId = event?.fromAccountId ?? summary?.threadAccountId;
  const health = classifyAccountHealth(active, now);
  const switchedTo =
    limited &&
    failedId &&
    failedId !== active.account.id &&
    (health === "healthy" || health === "unknown") &&
    event?.toAccountId !== active.account.id
      ? active.account.label
      : undefined;
  if (!switchedTo && (!event || (event.toAccountId ?? event.fromAccountId) !== active.account.id))
    return null;
  return { event, switchedTo, activeAccountId: active.account.id };
}

export function ComposerAccountFailoverNotice({
  failover,
  onResume,
}: {
  readonly failover: NonNullable<ReturnType<typeof useComposerAccountFailover>>;
  readonly onResume?: (() => void) | undefined;
}) {
  const { event, switchedTo, activeAccountId } = failover;
  return (
    <AccountFailoverNotice
      event={event}
      switchedTo={switchedTo}
      onResume={
        event?.blockedBy === "historyCannotMove" && activeAccountId === event.fromAccountId
          ? undefined
          : onResume
      }
    />
  );
}

export function ModelPickerAccountBar({
  environmentId,
  instanceId,
  initialSummary,
  usageLimits,
  defaultOpen = false,
  nowOverride,
  onSwitched,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly instanceId: ProviderInstanceId | null;
  /** The picker shares its account query and identity-checked model limits with the header. */
  readonly initialSummary?: ProviderAccountsInstanceSummary | null | undefined;
  readonly usageLimits?: ServerProvider["usageLimits"];
  readonly defaultOpen?: boolean;
  readonly nowOverride?: number | undefined;
  readonly onSwitched?: (account: ProviderAccountWithQuota) => void;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [expanded, setExpanded] = useState(defaultOpen);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [mountNow] = useState(() => Date.now());

  const query = useEnvironmentProviderAccounts(environmentId, {
    ...(instanceId !== null ? { instanceId } : {}),
    includeQuotas: true,
    enabled: initialSummary === undefined && environmentId !== null && instanceId !== null,
  });
  const actions = useProviderAccountActions(environmentId);

  if (environmentId === null || instanceId === null) return null;

  const summary =
    initialSummary !== undefined
      ? initialSummary
      : (query.data?.instances.find((item) => item.instanceId === instanceId) ?? null);

  if (!summary || summary.accounts.length === 0) return null;

  const now = nowOverride ?? mountNow;
  const ordered = orderProviderAccounts(summary).map((entry): ProviderAccountWithQuota => {
    if (
      !entry.isActive ||
      summary.driverKind !== "codex" ||
      !usageLimits ||
      entry.quota?.state === "stale-token" ||
      entry.quota?.windows === usageLimits.windows ||
      activeCooldownUntilMs(entry, now) !== null
    )
      return entry;
    // A later, account-wide Codex probe can supersede the saved quota in either direction.
    const windows = coreRoutingQuotaWindows({ driver: summary.driverKind, usageLimits }, "", now);
    if (!windows.length) return entry;
    return {
      ...entry,
      quota: {
        accountId: entry.account.id,
        credentialRevision: entry.account.credentialRevision,
        checkedAt: usageLimits.checkedAt,
        state: "ok",
        windows: usageLimits.windows.filter((window) => windows.includes(window)),
      },
    };
  });
  const activeEntry = ordered.find((entry) => entry.isActive) ?? ordered[0] ?? null;
  if (!activeEntry) return null;

  const activeHealth = classifyAccountHealth(activeEntry, now);
  const activeAlert = isAccountRateLimitedOrExhausted(activeEntry, now);
  const healthyBackup = selectHealthyBackupAccount(summary, now);
  const canSwitch =
    actions.canManageProviders && summary.capabilities.canSwitchActive && ordered.length > 1;
  const activeSummaryText = formatAccountQuotaSummary(
    activeEntry,
    summary.capabilities,
    now,
    locale,
  );
  const activeMasked = formatMaskedIdentity(activeEntry.account);

  const latest = summary.recentFailovers?.[0];
  const handleSelectAccount = async (target: ProviderAccountWithQuota) => {
    if (target.isActive || switchingId !== null) {
      setExpanded(false);
      return;
    }
    setSwitchingId(target.account.id);
    const result = await actions.switchAccount({
      instanceId,
      accountId: target.account.id,
      ...(target.isPaused ? { unpauseIfPaused: true } : {}),
    });
    setSwitchingId(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "切换账号失败" : "Failed to switch account",
        description: extractAccountCommandError(
          result.cause,
          zh ? "请检查账号状态后重试。" : "Check account status and try again.",
        ),
      });
      return;
    }
    setExpanded(false);
    onSwitched?.(target);
    toastManager.add({
      type: "success",
      title: zh ? "已切换账号" : "Switched active account",
      description: target.account.label,
    });
  };

  const handleRefresh = async () => {
    if (refreshing || !summary.capabilities.canProbeQuota) return;
    setRefreshing(true);
    await actions.refreshQuota({ instanceId });
    setRefreshing(false);
  };

  return (
    <div
      data-testid="model-picker-account-bar"
      className={cn(
        "shrink-0 border-b border-border/70 px-2.5 py-1.5 text-xs",
        activeAlert ? "bg-warning/10" : "bg-background/60",
      )}
    >
      {latest && (latest.toAccountId ?? latest.fromAccountId) === activeEntry.account.id ? (
        <div className="pb-1.5">
          <AccountFailoverNotice event={latest} />
        </div>
      ) : null}
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          data-testid="model-picker-account-trigger"
          aria-expanded={canSwitch ? expanded : undefined}
          disabled={!canSwitch}
          onClick={() => {
            if (canSwitch) setExpanded((prev) => !prev);
          }}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors",
            canSwitch && "cursor-pointer hover:bg-accent/60",
          )}
        >
          {activeAlert ? (
            <AlertTriangleIcon className="size-3.5 shrink-0 text-warning-foreground" />
          ) : (
            <UserIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 truncate font-medium text-foreground">
            {activeEntry.account.label}
          </span>
          {activeMasked ? (
            <span className="hidden truncate text-2xs text-muted-foreground sm:inline">
              {activeMasked}
            </span>
          ) : null}
          <Badge
            variant={accountOptionBadgeVariant(activeEntry, now)}
            size="sm"
            className="ms-auto shrink-0"
          >
            {activeSummaryText}
          </Badge>
          {canSwitch ? (
            expanded ? (
              <ChevronUpIcon className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )
          ) : null}
        </button>

        {activeAlert && healthyBackup && canSwitch ? (
          <Button
            type="button"
            size="micro"
            variant="default"
            className="shrink-0"
            disabled={switchingId !== null}
            onClick={() => void handleSelectAccount(healthyBackup)}
          >
            {switchingId === healthyBackup.account.id ? (
              <Spinner />
            ) : (
              <ArrowRightLeftIcon className="size-3" />
            )}
            {zh ? "切至备用" : "Switch backup"}
          </Button>
        ) : null}
      </div>

      {activeAlert && !expanded ? (
        <p className="mt-1 px-1 text-2xs leading-snug text-warning-foreground">
          {healthyBackup
            ? zh
              ? `当前账号「${activeEntry.account.label}」${formatAccountHealthLabel(activeHealth, locale)}，可一键切换至「${healthyBackup.account.label}」。`
              : `"${activeEntry.account.label}" is ${formatAccountHealthLabel(activeHealth, locale).toLowerCase()}. Switch to "${healthyBackup.account.label}" to continue.`
            : zh
              ? `当前账号「${activeEntry.account.label}」${formatAccountHealthLabel(activeHealth, locale)}。`
              : `"${activeEntry.account.label}" is ${formatAccountHealthLabel(activeHealth, locale).toLowerCase()}.`}
        </p>
      ) : null}

      {expanded && canSwitch ? (
        <div
          data-testid="model-picker-account-dropdown"
          className="mt-1.5 space-y-1 rounded-lg border border-border/70 bg-popover p-1.5 shadow-sm"
        >
          <div className="flex items-center justify-between px-1.5 py-0.5 text-2xs text-muted-foreground">
            <span>
              {zh ? `选择账号（共 ${ordered.length} 个）` : `Select account (${ordered.length})`}
            </span>
            {summary.capabilities.canProbeQuota ? (
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                <RefreshCwIcon className={cn("size-3", refreshing && "animate-spin")} />
                {zh ? "刷新" : "Refresh"}
              </button>
            ) : null}
          </div>
          <div className="max-h-40 space-y-0.5 overflow-y-auto" role="listbox">
            {ordered.map((entry) => {
              const masked = formatMaskedIdentity(entry.account);
              const quotaText = formatAccountQuotaSummary(entry, summary.capabilities, now, locale);
              const isBusy = switchingId === entry.account.id;
              return (
                <button
                  key={entry.account.id}
                  type="button"
                  role="option"
                  aria-selected={entry.isActive}
                  disabled={switchingId !== null}
                  onClick={() => void handleSelectAccount(entry)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                    entry.isActive
                      ? "bg-primary/10 text-foreground"
                      : "hover:bg-accent/70 text-foreground",
                  )}
                >
                  <span className="flex size-3.5 shrink-0 items-center justify-center">
                    {isBusy ? (
                      <Spinner />
                    ) : entry.isActive ? (
                      <CheckIcon className="size-3.5 text-primary" />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{entry.account.label}</span>
                    {masked ? (
                      <span className="block truncate text-2xs text-muted-foreground">
                        {masked}
                      </span>
                    ) : null}
                  </span>
                  <Badge
                    variant={accountOptionBadgeVariant(entry, now)}
                    size="sm"
                    className="shrink-0"
                  >
                    {quotaText}
                  </Badge>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Compact active-account alert indicator for the composer model picker trigger button.
 */
export function ModelPickerTriggerAccountIndicator({
  environmentId,
  instanceId,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly instanceId: ProviderInstanceId;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [now] = useState(() => Date.now());
  const query = useEnvironmentProviderAccounts(environmentId, {
    instanceId,
    includeQuotas: true,
    enabled: environmentId !== null,
  });

  const summary = query.data?.instances.find((item) => item.instanceId === instanceId);
  if (!summary || summary.accounts.length === 0) return null;

  const ordered = orderProviderAccounts(summary);
  const activeEntry = ordered.find((entry) => entry.isActive) ?? ordered[0];
  if (!activeEntry) return null;

  const alert = isAccountRateLimitedOrExhausted(activeEntry, now);
  if (!alert && ordered.length <= 1) return null;

  return (
    <Badge
      variant={alert ? "warning" : "secondary"}
      size="sm"
      className="max-w-28 shrink-0 overflow-hidden"
      title={`${activeEntry.account.label} · ${formatAccountQuotaSummary(activeEntry, summary.capabilities, now, locale)}`}
    >
      {alert ? <AlertTriangleIcon className="size-2.5" /> : null}
      <span className="truncate">
        {alert
          ? zh
            ? `${activeEntry.account.label} · 限流`
            : `${activeEntry.account.label} · Limit`
          : activeEntry.account.label}
      </span>
    </Badge>
  );
}

/**
 * Compact quick-switch action for ComposerUsageLimits banner rows.
 */
export function ComposerAccountQuickSwitch({
  environmentId,
  instanceId,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [switching, setSwitching] = useState(false);
  const [now] = useState(() => Date.now());
  const query = useEnvironmentProviderAccounts(environmentId, {
    instanceId,
    includeQuotas: true,
  });
  const actions = useProviderAccountActions(environmentId);

  const summary = query.data?.instances.find((item) => item.instanceId === instanceId);
  if (!summary || summary.accounts.length <= 1 || !summary.capabilities.canSwitchActive) {
    return null;
  }

  const ordered = orderProviderAccounts(summary);
  const activeEntry = ordered.find((entry) => entry.isActive);
  const backup = selectHealthyBackupAccount(summary, now);
  if (!activeEntry || !backup || !actions.canManageProviders) return null;

  const handleSwitchBackup = async () => {
    setSwitching(true);
    const result = await actions.switchAccount({
      instanceId,
      accountId: backup.account.id,
    });
    setSwitching(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "切换备用账号失败" : "Failed to switch backup account",
        description: extractAccountCommandError(
          result.cause,
          zh ? "请检查账号状态。" : "Check account status.",
        ),
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: zh ? "已切换至备用账号" : "Switched to backup account",
      description: backup.account.label,
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-2xs text-muted-foreground">
      <span>
        {zh
          ? `当前账号：${activeEntry.account.label}`
          : `Active account: ${activeEntry.account.label}`}
      </span>
      <Button
        type="button"
        size="micro"
        variant="outline"
        disabled={switching}
        onClick={() => void handleSwitchBackup()}
      >
        {switching ? <Spinner /> : <ArrowRightLeftIcon className="size-3" />}
        {zh ? `切至 ${backup.account.label}` : `Switch to ${backup.account.label}`}
      </Button>
    </div>
  );
}
