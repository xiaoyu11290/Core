import { DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY } from "@t3tools/contracts";
import type {
  EnvironmentId,
  ProviderAccountId,
  ProviderAccountsBeginSignInInput,
  ProviderAccountsSignInSession,
  ProviderAccountProviderKind,
  ProviderAccountsInstanceSummary,
  ProviderAccountWithQuota,
  ProviderAccountUsage,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProvider,
} from "@t3tools/contracts";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  ClockIcon,
  InfoIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
  WalletIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { readLocalApi } from "../../localApi";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useNowMinute } from "../../hooks/useNowMinute";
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
  formatAuthMethodLabel,
  formatMaskedIdentity,
  orderProviderAccounts,
  withHarnessBalance,
  useEnvironmentProviderAccounts,
  useProviderAccountActions,
} from "../../state/providerAccounts";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { LimitWindows } from "../usage/UsageLimits";
import { AddProviderAccountDialog } from "./AddProviderAccountDialog";
import { SettingsSection } from "./settingsLayout";

function healthBadgeVariant(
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

function ProviderAccountRow({
  entry,
  index,
  total,
  summary,
  driverKind,
  accentColor,
  now,
  readOnly,
  busyKey,
  onSwitch,
  onReconnect,
  onValidate,
  onRefreshQuota,
  onClearCooldown,
  onTogglePause,
  onMove,
  onRename,
  onRequestRemove,
}: {
  readonly entry: ProviderAccountWithQuota;
  readonly index: number;
  readonly total: number;
  readonly summary: ProviderAccountsInstanceSummary;
  readonly driverKind: ProviderDriverKind;
  readonly accentColor?: string | undefined;
  readonly now: number;
  readonly readOnly: boolean;
  readonly busyKey: string | null;
  readonly onSwitch: (entry: ProviderAccountWithQuota) => void;
  readonly onValidate: (accountId: ProviderAccountId) => void;
  readonly onReconnect: ((accountId: ProviderAccountId) => void) | null;
  readonly onClearCooldown: (accountId: ProviderAccountId) => void;
  readonly onRefreshQuota: (accountId: ProviderAccountId) => void;
  readonly onTogglePause: (entry: ProviderAccountWithQuota) => void;
  readonly onMove: (accountId: ProviderAccountId, direction: -1 | 1) => void;
  readonly onRename: (accountId: ProviderAccountId, nextLabel: string) => Promise<boolean>;
  readonly onRequestRemove: (entry: ProviderAccountWithQuota) => void;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [editing, setEditing] = useState(false);
  const [draftLabel, setDraftLabel] = useState(entry.account.label);

  const health = classifyAccountHealth(entry, now);
  const maskedIdentity = formatMaskedIdentity(entry.account);
  const cooldownText = formatAccountCooldown(activeCooldownUntilMs(entry, now), now, locale);
  const checkedAt = formatCheckedAt(entry.quota?.checkedAt, locale);
  const balanceText = formatAccountBalanceList(entry.quota?.balances, locale);
  const windows = currentAccountWindows(entry, now);
  const isCopilot = summary.providerKind === "copilot";
  const isExternalOpaque = summary.capabilities.isolationMode === "external-opaque";
  const isRowBusy = busyKey !== null && busyKey.endsWith(`:${entry.account.id}`);

  const commitRename = async () => {
    const trimmed = draftLabel.trim();
    if (!trimmed || trimmed === entry.account.label) {
      setEditing(false);
      setDraftLabel(entry.account.label);
      return;
    }
    const ok = await onRename(entry.account.id, trimmed);
    if (ok) {
      setEditing(false);
    }
  };

  return (
    <div
      data-testid={`provider-account-row-${entry.account.id}`}
      className={cn(
        "flex flex-col gap-2.5 px-3 py-3 transition-colors sm:px-4",
        entry.isActive && "bg-primary/[0.035]",
        entry.isPaused && "opacity-80",
      )}
    >
      {/* Top row: identity + badges + primary actions */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-40 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {editing ? (
              <div className="flex w-full max-w-xs items-center gap-1.5">
                <Input
                  size="sm"
                  className="h-7 min-w-0 flex-1"
                  value={draftLabel}
                  aria-label={zh ? "账号名称" : "Account label"}
                  onChange={(event) => setDraftLabel(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void commitRename();
                    } else if (event.key === "Escape") {
                      setEditing(false);
                      setDraftLabel(entry.account.label);
                    }
                  }}
                />
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label={zh ? "保存名称" : "Save name"}
                  disabled={isRowBusy}
                  onClick={() => void commitRename()}
                >
                  <CheckIcon className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={zh ? "取消重命名" : "Cancel rename"}
                  onClick={() => {
                    setEditing(false);
                    setDraftLabel(entry.account.label);
                  }}
                >
                  <XIcon className="size-3.5" />
                </Button>
              </div>
            ) : (
              <span className="text-sm font-medium text-foreground">{entry.account.label}</span>
            )}

            {maskedIdentity ? (
              <span className="truncate text-xs text-muted-foreground">({maskedIdentity})</span>
            ) : null}

            {entry.isActive ? (
              <Badge variant={health === "needs-reauth" ? "outline" : "success"} size="sm">
                {health === "needs-reauth" ? (
                  zh ? (
                    "当前选用"
                  ) : (
                    "Selected"
                  )
                ) : (
                  <>
                    <CheckIcon className="size-3" />
                    {zh ? "当前生效" : "Active"}
                  </>
                )}
              </Badge>
            ) : (
              <Badge variant="outline" size="sm">
                {zh ? `备用 #${index + 1}` : `Priority #${index + 1}`}
              </Badge>
            )}

            <Badge variant={healthBadgeVariant(health)} size="sm">
              {formatAccountHealthLabel(health, locale)}
            </Badge>

            {entry.account.accountIdentity?.plan ? (
              <Badge variant="secondary" size="sm">
                {entry.account.accountIdentity.plan}
              </Badge>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-muted-foreground">
            <span>
              {summary.providerKind === "codex" &&
              entry.account.isDefaultMigrated &&
              !entry.account.profilePath &&
              !entry.account.secretRef
                ? zh
                  ? "使用此接入的默认 Codex 登录"
                  : "Uses this connection’s default Codex login"
                : formatAuthMethodLabel(entry.account.authMethod, locale)}
            </span>
            {cooldownText ? (
              <span className="inline-flex items-center gap-1 font-medium text-warning-foreground">
                <ClockIcon className="size-3" />
                {cooldownText}
              </span>
            ) : null}
            {cooldownText && !readOnly ? (
              <Button
                type="button"
                size="micro"
                variant="outline"
                disabled={busyKey !== null}
                onClick={() => onClearCooldown(entry.account.id)}
              >
                {zh ? "清除冷却" : "Clear cooldown"}
              </Button>
            ) : null}
            {checkedAt ? (
              <span className="tabular-nums">
                {zh ? `最近检查 ${checkedAt}` : `Checked ${checkedAt}`}
              </span>
            ) : null}
          </div>
        </div>

        {/* Action controls */}
        {!readOnly && !isExternalOpaque && !editing ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {onReconnect &&
            health === "needs-reauth" &&
            !entry.account.isDefaultMigrated &&
            !entry.account.secretRef &&
            entry.account.profilePath &&
            (entry.account.authMethod === "oauth" || entry.account.authMethod === "device-code") ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busyKey !== null}
                onClick={() => onReconnect(entry.account.id)}
              >
                {zh ? "重新登录" : "Sign in again"}
              </Button>
            ) : null}
            {!entry.isActive && summary.capabilities.canSwitchActive ? (
              <Button
                type="button"
                size="xs"
                variant={entry.isPaused ? "outline" : "default"}
                disabled={busyKey !== null}
                onClick={() => onSwitch(entry)}
              >
                {busyKey === `switch:${entry.account.id}` ? <Spinner /> : null}
                {entry.isPaused
                  ? zh
                    ? "恢复并切换"
                    : "Resume & Switch"
                  : zh
                    ? "切换启用"
                    : "Switch"}
              </Button>
            ) : null}

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busyKey !== null}
                    onClick={() => onValidate(entry.account.id)}
                  >
                    {busyKey === `validate:${entry.account.id}` ? (
                      <Spinner />
                    ) : (
                      <ShieldCheckIcon className="size-3.5" />
                    )}
                    {zh ? "校验" : "Validate"}
                  </Button>
                }
              />
              <TooltipPopup side="top">
                {zh ? "校验凭据有效性与账号身份" : "Validate credentials and account identity"}
              </TooltipPopup>
            </Tooltip>

            {summary.capabilities.canProbeQuota ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={
                        zh
                          ? `刷新 ${entry.account.label} 额度`
                          : `Refresh quota for ${entry.account.label}`
                      }
                      disabled={busyKey !== null}
                      onClick={() => onRefreshQuota(entry.account.id)}
                    >
                      {busyKey === `refresh:${entry.account.id}` ? (
                        <Spinner />
                      ) : (
                        <RefreshCwIcon className="size-3.5" />
                      )}
                    </Button>
                  }
                />
                <TooltipPopup side="top">{zh ? "刷新额度" : "Refresh quota"}</TooltipPopup>
              </Tooltip>
            ) : null}

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={
                      entry.isPaused
                        ? zh
                          ? `恢复 ${entry.account.label}`
                          : `Resume ${entry.account.label}`
                        : zh
                          ? `暂停 ${entry.account.label}`
                          : `Pause ${entry.account.label}`
                    }
                    disabled={busyKey !== null}
                    onClick={() => onTogglePause(entry)}
                  >
                    {entry.isPaused ? (
                      <PlayIcon className="size-3.5" />
                    ) : (
                      <PauseIcon className="size-3.5" />
                    )}
                  </Button>
                }
              />
              <TooltipPopup side="top">
                {entry.isPaused
                  ? zh
                    ? "恢复账号"
                    : "Resume account"
                  : zh
                    ? "暂停账号"
                    : "Pause account"}
              </TooltipPopup>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={
                      zh ? `上移 ${entry.account.label}` : `Move ${entry.account.label} up`
                    }
                    disabled={busyKey !== null || index === 0}
                    onClick={() => onMove(entry.account.id, -1)}
                  >
                    <ArrowUpIcon className="size-3.5" />
                  </Button>
                }
              />
              <TooltipPopup side="top">{zh ? "提高备用顺序" : "Move priority up"}</TooltipPopup>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={
                      zh ? `下移 ${entry.account.label}` : `Move ${entry.account.label} down`
                    }
                    disabled={busyKey !== null || index >= total - 1}
                    onClick={() => onMove(entry.account.id, 1)}
                  >
                    <ArrowDownIcon className="size-3.5" />
                  </Button>
                }
              />
              <TooltipPopup side="top">{zh ? "降低备用顺序" : "Move priority down"}</TooltipPopup>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={
                      zh ? `重命名 ${entry.account.label}` : `Rename ${entry.account.label}`
                    }
                    disabled={busyKey !== null}
                    onClick={() => {
                      setDraftLabel(entry.account.label);
                      setEditing(true);
                    }}
                  >
                    <PencilIcon className="size-3.5" />
                  </Button>
                }
              />
              <TooltipPopup side="top">{zh ? "重命名" : "Rename"}</TooltipPopup>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-destructive"
                    aria-label={
                      zh ? `删除 ${entry.account.label}` : `Remove ${entry.account.label}`
                    }
                    disabled={busyKey !== null}
                    onClick={() => onRequestRemove(entry)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                }
              />
              <TooltipPopup side="top">{zh ? "删除账号" : "Remove account"}</TooltipPopup>
            </Tooltip>
          </div>
        ) : null}
      </div>

      {/* Quota / Balance / Boundary details */}
      <div className="space-y-1.5">
        {windows.length > 0 ? (
          <LimitWindows
            compact
            driver={driverKind}
            accentColor={accentColor}
            windows={windows}
            now={now}
          />
        ) : null}

        {balanceText ? (
          <div className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/25 px-2.5 py-1.5 text-xs">
            <WalletIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-muted-foreground">{zh ? "账户余额" : "Account balance"}</span>
            <span className="ms-auto font-medium text-foreground tabular-nums">{balanceText}</span>
          </div>
        ) : null}

        {isCopilot || (!summary.capabilities.canProbeQuota && !isExternalOpaque) ? (
          <div className="flex items-start gap-1.5 rounded-md border border-border/60 bg-muted/20 px-2.5 py-1.5 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {entry.quota?.errorMessage ??
                (zh
                  ? "额度状态：未知（GitHub Copilot CLI 未提供稳定的订阅额度探测接口，仅支持账号隔离与切换）。"
                  : "Quota status: Unknown (GitHub Copilot CLI does not expose a reliable subscription quota API; account isolation and switching remain supported).")}
            </span>
          </div>
        ) : entry.quota?.errorMessage && !balanceText ? (
          <p className="text-xs text-muted-foreground">
            {zh &&
            entry.quota.source === "deepseek-harness" &&
            entry.quota.state === "usage-unavailable"
              ? "暂时无法查询余额。请在 DeepSeek Harness 中确认登录后刷新。"
              : zh && entry.quota.errorMessage === "Codex account session expired or signed out."
                ? "Codex 登录已过期或已退出；已保存的账号记录仍然保留。"
                : entry.quota.errorMessage}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function ProviderAccountsSection({
  environmentId,
  instanceId,
  driverKind,
  providerKind,
  instanceDisplayName,
  accentColor,
  readOnly,
  initialSummary,
  harnessUsage,
  liveProvider,
  nowOverride,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly providerKind: ProviderAccountProviderKind;
  readonly instanceDisplayName: string;
  readonly accentColor?: string | undefined;
  readonly readOnly: boolean;
  /** Optional injected summary for isolated previews/tests without live RPC. */
  readonly initialSummary?: ProviderAccountsInstanceSummary | undefined;
  readonly liveProvider?: ServerProvider | undefined;
  readonly harnessUsage?: ProviderAccountUsage | undefined;
  readonly nowOverride?: number | undefined;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [addOpen, setAddOpen] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pendingPausedSwitch, setPendingPausedSwitch] = useState<ProviderAccountWithQuota | null>(
    null,
  );
  const [pendingRemove, setPendingRemove] = useState<ProviderAccountWithQuota | null>(null);

  const query = useEnvironmentProviderAccounts(environmentId, {
    instanceId,
    includeQuotas: true,
    enabled: initialSummary === undefined,
  });
  const actions = useProviderAccountActions(environmentId);

  const summary =
    initialSummary ?? query.data?.instances.find((item) => item.instanceId === instanceId) ?? null;

  const nowTick = useNowMinute();
  const now = nowOverride ?? Date.parse(`${nowTick}:00.000Z`);
  const limits = liveProvider && summary ? accountUsageLimits(liveProvider, summary) : undefined;
  const orderedAccounts = summary
    ? orderProviderAccounts(summary).map((entry) =>
        withHarnessBalance(
          withAccountUsage(entry, limits, now),
          harnessUsage?.kind === "money" && harnessUsage.checkedAt >= summary.route.updatedAt
            ? harnessUsage
            : undefined,
        ),
      )
    : [];
  const effectiveReadOnly = readOnly || !actions.canManageProviders;
  const isExternalOpaque = summary?.capabilities.isolationMode === "external-opaque";
  const canAdd = !effectiveReadOnly && summary?.capabilities.canAddAccount === true;
  const canRefreshAll =
    !effectiveReadOnly &&
    summary !== null &&
    summary.capabilities.canProbeQuota &&
    orderedAccounts.length > 0;

  const latestFailover =
    summary?.recentFailovers?.find((event) => event.toAccountId !== null) ??
    summary?.recentFailovers?.[0];
  const updateFailoverSettings = async (update: Parameters<typeof actions.updateAccount>[0]) => {
    setBusyKey("failover");
    const result = await actions.updateAccount(update);
    setBusyKey(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "接替设置保存失败" : "Could not save failover settings",
        description: extractAccountCommandError(result.cause, zh ? "请重试。" : "Try again."),
      });
    }
  };

  const runSwitch = async (entry: ProviderAccountWithQuota, unpauseIfPaused: boolean) => {
    setBusyKey(`switch:${entry.account.id}`);
    const result = await actions.switchAccount({
      instanceId,
      accountId: entry.account.id,
      ...(unpauseIfPaused ? { unpauseIfPaused: true } : {}),
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "切换账号失败" : "Failed to switch account",
        description: extractAccountCommandError(
          result.cause,
          zh ? "请检查账号状态后重试。" : "Check the account state and try again.",
        ),
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: zh ? "已切换当前生效账号" : "Active account switched",
      description: entry.account.label,
    });
  };

  const handleSwitchClick = (entry: ProviderAccountWithQuota) => {
    if (entry.isPaused) {
      setPendingPausedSwitch(entry);
      return;
    }
    void runSwitch(entry, false);
  };

  const handleValidate = async (accountId: ProviderAccountId) => {
    setBusyKey(`validate:${accountId}`);
    const result = await actions
      .validateAccount({ instanceId, accountId })
      .finally(() => setBusyKey(null));
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "账号校验失败" : "Account validation failed",
        description: extractAccountCommandError(
          result.cause,
          zh ? "无法完成校验请求。" : "Could not validate this account.",
        ),
      });
      return;
    }
    toastManager.add({
      type: result.value.valid ? "success" : "warning",
      title: result.value.valid
        ? zh
          ? "账号校验通过"
          : "Account validated"
        : zh
          ? "尚未确认账号凭据"
          : "Account needs attention",
      description: result.value.reason ?? result.value.account.label,
    });
  };

  const handleRefreshQuota = async (accountId?: ProviderAccountId) => {
    setBusyKey(accountId ? `refresh:${accountId}` : "refresh:all");
    const result = await actions
      .refreshQuota({
        instanceId,
        ...(accountId !== undefined ? { accountId } : {}),
      })
      .finally(() => setBusyKey(null));
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "刷新额度失败" : "Quota refresh failed",
        description: extractAccountCommandError(
          result.cause,
          zh ? "未能获取最新额度。" : "Could not refresh quota.",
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
    });
  };

  const handleTogglePause = async (entry: ProviderAccountWithQuota) => {
    setBusyKey(`pause:${entry.account.id}`);
    const result = await actions.updateAccount({
      instanceId,
      accountId: entry.account.id,
      paused: !entry.isPaused,
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: entry.isPaused
          ? zh
            ? "恢复账号失败"
            : "Failed to resume account"
          : zh
            ? "暂停账号失败"
            : "Failed to pause account",
        description: extractAccountCommandError(
          result.cause,
          zh ? "更新账号状态失败。" : "Could not update account status.",
        ),
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: entry.isPaused
        ? zh
          ? "已恢复账号"
          : "Account resumed"
        : zh
          ? "已暂停账号"
          : "Account paused",
      description: entry.account.label,
    });
  };

  const handleMove = async (accountId: ProviderAccountId, direction: -1 | 1) => {
    const ids = orderedAccounts.map((item) => item.account.id);
    const currentIndex = ids.indexOf(accountId);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= ids.length) return;
    const nextOrder = [...ids];
    const [moved] = nextOrder.splice(currentIndex, 1);
    if (!moved) return;
    nextOrder.splice(targetIndex, 0, moved);

    setBusyKey(`move:${accountId}`);
    const result = await actions.updateAccount({
      instanceId,
      orderAccountIds: nextOrder,
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "调整顺序失败" : "Failed to reorder accounts",
        description: extractAccountCommandError(
          result.cause,
          zh ? "无法保存新的备用顺序。" : "Could not save backup priority order.",
        ),
      });
    }
  };

  const handleRename = async (accountId: ProviderAccountId, nextLabel: string) => {
    setBusyKey(`rename:${accountId}`);
    const result = await actions.updateAccount({
      instanceId,
      accountId,
      label: nextLabel,
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "重命名失败" : "Failed to rename account",
        description: extractAccountCommandError(
          result.cause,
          zh ? "无法更新账号名称。" : "Could not update account label.",
        ),
      });
      return false;
    }
    toastManager.add({
      type: "success",
      title: zh ? "已更新账号名称" : "Account renamed",
      description: nextLabel,
    });
    return true;
  };

  const handleConfirmRemove = async () => {
    if (!pendingRemove) return;
    const target = pendingRemove;
    setPendingRemove(null);
    setBusyKey(`remove:${target.account.id}`);
    const result = await actions.removeAccount({
      instanceId,
      accountId: target.account.id,
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: zh ? "删除账号失败" : "Failed to remove account",
        description: extractAccountCommandError(
          result.cause,
          zh ? "无法删除该账号。" : "Could not remove this account.",
        ),
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: zh ? "已删除账号" : "Account removed",
      description: target.account.label,
    });
  };

  const [starting, setStarting] = useState(false);
  const cancelStarting = useRef(false);
  const [signIn, setSignIn] = useState<ProviderAccountsSignInSession | null>(null);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [signInCode, setSignInCode] = useState("");
  const [submittingCode, setSubmittingCode] = useState(false);
  const beginSignIn = useAtomCommand(serverEnvironment.beginSignIn, { reportFailure: false });
  const getSignIn = useAtomCommand(serverEnvironment.getSignInSession, { reportFailure: false });
  const cancelSignIn = useAtomCommand(serverEnvironment.cancelSignIn, { reportFailure: false });
  const submitSignIn = useAtomCommand(serverEnvironment.submitSignInCode, { reportFailure: false });
  const { copyToClipboard } = useCopyToClipboard<undefined>({
    onError: () => setSignInError(zh ? "复制失败。" : "Could not copy."),
  });
  const signInId = signIn?.sessionId;
  const signInBusy = starting || signInId !== undefined;
  const hasBrowserSignIn =
    summary?.capabilities.canLoginOAuth || summary?.capabilities.canLoginDeviceCode;
  const acceptSnapshot = (snapshot: ProviderAccountsSignInSession) => {
    if (snapshot.status === "completed") {
      setSignIn(null);
      setSignInCode("");
      toastManager.add({
        type: "success",
        title: snapshot.reconnected
          ? zh
            ? "账号已恢复"
            : "Account restored"
          : zh
            ? "已添加账号"
            : "Account added",
        description: snapshot.account?.label,
      });
    } else if (snapshot.status === "failed" || snapshot.status === "cancelled") {
      setSignIn(null);
      setSignInCode("");
      setSignInError(snapshot.error ?? null);
    } else {
      setSignIn(snapshot);
    }
  };
  const poll = useEffectEvent(async (sessionId: string, signal: AbortSignal) => {
    const result = await getSignIn({ environmentId, input: { sessionId } });
    if (signal.aborted) return;
    if (result._tag === "Success") {
      acceptSnapshot(result.value);
    } else {
      setSignIn(null);
      setSignInError(
        extractAccountCommandError(
          result.cause,
          zh ? "无法查询登录状态。" : "Could not check sign-in status.",
        ),
      );
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the sign-in RPC poll timer alive while a session is mounted.
  useEffect(() => {
    if (!signInId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await poll(signInId, controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), 500);
    };
    timer = setTimeout(() => void tick(), 500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [signInId]);

  const startSignIn = async (input: ProviderAccountsBeginSignInInput) => {
    cancelStarting.current = false;
    setStarting(true);
    setSignInError(null);
    const result = await beginSignIn({ environmentId, input });
    setStarting(false);
    if (result._tag === "Success") {
      if (cancelStarting.current) {
        await stopSignIn(result.value.sessionId);
      } else {
        acceptSnapshot(result.value);
      }
      return true;
    }
    setSignInError(
      extractAccountCommandError(result.cause, zh ? "无法启动登录。" : "Could not start sign-in."),
    );
    return false;
  };

  const stopSignIn = async (sessionId: string) => {
    const result = await cancelSignIn({ environmentId, input: { sessionId } });
    if (result._tag === "Success") acceptSnapshot(result.value);
    else setSignInError(zh ? "无法取消登录。" : "Could not cancel sign-in.");
  };

  const headerAction = (
    <div className="flex shrink-0 items-center gap-1.5">
      {canRefreshAll ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busyKey !== null}
          onClick={() => void handleRefreshQuota()}
        >
          {busyKey === "refresh:all" ? <Spinner /> : <RefreshCwIcon className="size-3.5" />}
          {zh ? "刷新额度" : "Refresh quotas"}
        </Button>
      ) : null}
      {canAdd ? (
        <Button
          type="button"
          size="xs"
          variant="default"
          aria-label={zh ? "添加账号" : "Add account"}
          disabled={busyKey !== null || signInBusy}
          onClick={() => (hasBrowserSignIn ? void startSignIn({ instanceId }) : setAddOpen(true))}
        >
          {signInBusy ? <Spinner /> : <PlusIcon className="size-3.5" />}
          {zh ? "添加账号" : "Add account"}
        </Button>
      ) : null}
      {signInBusy && !effectiveReadOnly && signIn?.status !== "verifying" ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            if (signIn) void stopSignIn(signIn.sessionId);
            else cancelStarting.current = true;
          }}
        >
          <XIcon className="size-3.5" />
          {zh ? "取消" : "Cancel"}
        </Button>
      ) : canAdd && hasBrowserSignIn && !signInBusy ? (
        <Button type="button" size="xs" variant="outline" onClick={() => setAddOpen(true)}>
          {zh ? "其他方式" : "Other methods"}
        </Button>
      ) : null}
    </div>
  );

  return (
    <>
      <SettingsSection
        id="provider-accounts"
        title={zh ? "多账号管理" : "Accounts"}
        localizeTitle={false}
        headerAction={headerAction}
      >
        {signIn || signInError ? (
          <div
            className="space-y-2 border-b border-border px-3 py-3 text-xs sm:px-4"
            aria-live="polite"
          >
            {signIn ? (
              <p>
                {signIn.status === "verifying"
                  ? zh
                    ? "正在校验账号…"
                    : "Verifying account…"
                  : signIn.authUrl
                    ? zh
                      ? "打开链接并在浏览器中完成验证。"
                      : "Open the link to finish verification in your browser."
                    : signIn.status === "awaiting_code"
                      ? zh
                        ? "请输入 API Key 或 Token。"
                        : "Enter an API key or token."
                      : zh
                        ? "正在启动登录…"
                        : "Starting sign-in…"}
              </p>
            ) : null}
            {signIn?.authUrl?.startsWith("https://") ? (
              <div className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-muted/40 p-2">
                <code className="min-w-0 flex-1 truncate">{signIn.authUrl}</code>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => copyToClipboard(signIn.authUrl!, undefined)}
                >
                  <CopyIcon /> {zh ? "复制链接" : "Copy link"}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  onClick={() => {
                    void readLocalApi()
                      ?.shell.openExternal(signIn.authUrl!)
                      .catch(() => setSignInError(zh ? "无法打开链接。" : "Could not open link."));
                  }}
                >
                  <ExternalLinkIcon /> {zh ? "打开" : "Open"}
                </Button>
              </div>
            ) : null}
            {signIn?.userCode ? (
              <div className="flex items-center gap-2">
                <code>{signIn.userCode}</code>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => copyToClipboard(signIn.userCode!, undefined)}
                >
                  <CopyIcon /> {zh ? "复制验证码" : "Copy code"}
                </Button>
              </div>
            ) : null}
            {signIn?.acceptsCodeInput ? (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!signInCode.trim() || submittingCode) return;
                  setSubmittingCode(true);
                  setSignInError(null);
                  void submitSignIn({
                    environmentId,
                    input: { sessionId: signIn.sessionId, code: signInCode.trim() },
                  }).then((result) => {
                    setSubmittingCode(false);
                    if (result._tag === "Success") setSignInCode("");
                    else
                      setSignInError(
                        zh
                          ? "提交失败，请检查输入。"
                          : "The submitted value could not be accepted.",
                      );
                  });
                }}
              >
                <Input
                  type="password"
                  autoComplete="off"
                  value={signInCode}
                  placeholder={
                    signIn.status === "awaiting_code"
                      ? zh
                        ? "API Key 或 Token"
                        : "API key or token"
                      : zh
                        ? "粘贴授权码或回调网址"
                        : "Paste an authorization code or redirect URL"
                  }
                  onChange={(event) => setSignInCode(event.target.value)}
                />
                <Button type="submit" size="xs" disabled={submittingCode || !signInCode.trim()}>
                  {zh ? "提交" : "Submit"}
                </Button>
              </form>
            ) : null}
            {signInError ? (
              <p role="alert" className="text-destructive">
                {signInError}
              </p>
            ) : null}
          </div>
        ) : null}
        {isExternalOpaque ? (
          <div className="px-3 py-3 sm:px-4">
            <Alert variant="info">
              <InfoIcon />
              <AlertTitle>
                {zh
                  ? "外部 OpenCode 服务（仅透传）"
                  : "External OpenCode Server (Pass-through only)"}
              </AlertTitle>
              <AlertDescription>
                {zh
                  ? "当前实例配置了外部 serverUrl，凭据与账号由远端 OpenCode 服务管理。Core 仅保持透传兼容，不提供本地多账号切换或本地额度探测。"
                  : "This instance targets an external OpenCode serverUrl. Upstream credentials are managed remotely; Core preserves transparent pass-through without local account switching."}
              </AlertDescription>
            </Alert>
          </div>
        ) : null}

        {summary?.capabilities.canSwitchActive ? (
          <div className="space-y-2 px-3 py-3 sm:px-4">
            <label className="flex items-center justify-between gap-3 text-xs font-medium">
              {zh ? "额度耗尽自动接替" : "Auto-switch when quota is exhausted"}
              <Switch
                size="sm"
                checked={autoSwitchOnExhausted(summary)}
                disabled={effectiveReadOnly || busyKey !== null}
                onCheckedChange={(checked) =>
                  void updateFailoverSettings({
                    instanceId,
                    failoverPolicy: {
                      ...(summary.route.failoverPolicy ?? DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY),
                      mode: checked ? "auto" : "manual",
                      autoSwitchOnExhausted: checked,
                    },
                  })
                }
              />
            </label>
            {latestFailover ? (
              <p className="text-xs text-muted-foreground">
                {formatAccountFailover(latestFailover, locale)}
              </p>
            ) : null}
          </div>
        ) : null}
        {query.isPending && summary === null ? (
          <div className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground sm:px-4">
            <Spinner />
            <span>{zh ? "正在加载多账号信息…" : "Loading provider accounts…"}</span>
          </div>
        ) : query.error && summary === null ? (
          <div className="px-3 py-3 sm:px-4">
            <Alert variant="warning">
              <AlertTitle>{zh ? "无法加载多账号列表" : "Could not load accounts"}</AlertTitle>
              <AlertDescription>{query.error}</AlertDescription>
            </Alert>
          </div>
        ) : summary !== null && orderedAccounts.length > 0 ? (
          orderedAccounts.map((entry, index) => (
            <ProviderAccountRow
              key={entry.account.id}
              entry={entry}
              index={index}
              total={orderedAccounts.length}
              summary={summary}
              driverKind={driverKind}
              accentColor={accentColor}
              now={now}
              readOnly={effectiveReadOnly}
              busyKey={busyKey}
              onSwitch={handleSwitchClick}
              onReconnect={
                summary.providerKind === "codex" && hasBrowserSignIn && !signInBusy
                  ? (accountId) => void startSignIn({ instanceId, reconnectAccountId: accountId })
                  : null
              }
              onValidate={(accountId) => void handleValidate(accountId)}
              onRefreshQuota={(accountId) => void handleRefreshQuota(accountId)}
              onTogglePause={(item) => void handleTogglePause(item)}
              onMove={(accountId, direction) => void handleMove(accountId, direction)}
              onClearCooldown={(accountId) =>
                void updateFailoverSettings({
                  instanceId,
                  accountId,
                  clearCooldown: true,
                })
              }
              onRename={handleRename}
              onRequestRemove={setPendingRemove}
            />
          ))
        ) : !isExternalOpaque ? (
          <div className="px-3 py-4 text-xs text-muted-foreground sm:px-4">
            {zh
              ? "尚未配置多账号。点击右上角「添加账号」即可新增主备账号并在额度耗尽或限流时一键切换。"
              : "No managed accounts yet. Click Add account to configure backup accounts and switch with one click when rate-limited."}
          </div>
        ) : null}
      </SettingsSection>

      {summary && canAdd ? (
        <AddProviderAccountDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          environmentId={environmentId}
          instanceId={instanceId}
          instanceDisplayName={instanceDisplayName}
          providerKind={providerKind}
          capabilities={summary.capabilities}
          onSignIn={startSignIn}
        />
      ) : null}

      <AlertDialog
        open={pendingPausedSwitch !== null}
        onOpenChange={(open) => {
          if (!open) setPendingPausedSwitch(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {zh ? "恢复并切换到已暂停账号？" : "Resume and switch to paused account?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingPausedSwitch
                ? zh
                  ? `账号「${pendingPausedSwitch.account.label}」当前处于已暂停状态。确认后将一键恢复该账号并设为当前生效账号。`
                  : `Account "${pendingPausedSwitch.account.label}" is currently paused. Confirm to resume it and set it as the active account.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {zh ? "取消" : "Cancel"}
            </AlertDialogClose>
            <Button
              onClick={() => {
                if (!pendingPausedSwitch) return;
                const target = pendingPausedSwitch;
                setPendingPausedSwitch(null);
                void runSwitch(target, true);
              }}
            >
              {zh ? "一键恢复并切换" : "Resume & Switch"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      <AlertDialog
        open={pendingRemove !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRemove(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{zh ? "删除账号？" : "Remove account?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingRemove
                ? zh
                  ? `确认从「${instanceDisplayName}」移除账号「${pendingRemove.account.label}」？该槽位保存的加密凭据将被清除，不会修改本机全局配置。`
                  : `Remove "${pendingRemove.account.label}" from ${instanceDisplayName}? Encrypted secrets in this managed slot will be deleted without touching global config.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {zh ? "取消" : "Cancel"}
            </AlertDialogClose>
            <Button variant="destructive" onClick={() => void handleConfirmRemove()}>
              {zh ? "确认删除" : "Remove"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
