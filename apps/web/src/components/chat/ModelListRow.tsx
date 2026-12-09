import { useI18n } from "~/i18n/WebI18nContext";
import {
  type ProviderAccountUsage,
  type ServerProviderUsageWindow,
  type ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { formatUsageWindowLabel } from "@t3tools/shared/usageLimits";
import { memo } from "react";
import { formatChatTimestampTooltip } from "../../timestampFormat";
import { CheckIcon, StarIcon } from "lucide-react";
import { getDisplayModelName } from "./providerIconUtils";
import { ComboboxItem } from "../ui/combobox";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Kbd } from "../ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { modelPickerModelKey } from "./modelPickerKeys";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { formatCreditMultiplier, formatProviderAccountUsage } from "../usage/providerAccountUsage";

export const ModelListRow = memo(function ModelListRow(props: {
  index: number;
  quotaWindows?: ReadonlyArray<ServerProviderUsageWindow> | undefined;
  accountUsage?: ProviderAccountUsage | undefined;
  creditMultiplier?: number | undefined;
  slug: string;
  name: string;
  aliases?: ReadonlyArray<string> | undefined;
  isDefault?: boolean | undefined;
  subProvider?: string | undefined;
  instanceId: ProviderInstanceId;
  driverKind: ProviderDriverKind;
  providerDisplayName: string;
  accountMarker?: string | undefined;
  providerAccentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  isFavorite: boolean;
  /** In Favorites every row is starred, so the star shows only on hover. */
  favoriteStarOnHover?: boolean;
  isSelected: boolean;
  /** Marks this instance apart from another of the same provider. */
  showInstanceBadge: boolean;
  showNewBadge?: boolean;
  unavailable?: boolean;
  jumpLabel?: string | null;
  disabledReason?: string | null;
  onToggleFavorite: (instanceId: ProviderInstanceId, slug: string) => void;
}) {
  const { locale, t: controlsT } = useI18n();
  const model = {
    slug: props.slug,
    name: props.name,
    aliases: props.aliases,
    isDefault: props.isDefault,
    subProvider: props.subProvider,
  };

  const limitingWindow = props.quotaWindows?.[0];
  const remaining = limitingWindow && 100 - limitingWindow.usedPercent;
  const accountUsage = props.accountUsage;
  const modelMultiplier =
    props.creditMultiplier ??
    (accountUsage?.kind === "credits" && Object.hasOwn(accountUsage.modelMultipliers, props.slug)
      ? accountUsage.modelMultipliers[props.slug]
      : undefined);
  const hasOnlineOnlyBalance =
    accountUsage?.kind === "credits" &&
    accountUsage.balanceUrl &&
    accountUsage.amount === undefined;
  const chinese = locale === "zh-CN";
  const periods =
    props.quotaWindows
      ?.toSorted((a, b) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity))
      .map((window) => {
        const minutes = window.windowDurationMins;
        const label =
          minutes === 300
            ? chinese
              ? "5 小时"
              : "5 h"
            : minutes === 10080
              ? chinese
                ? "每周"
                : "Weekly"
              : formatUsageWindowLabel(window, locale);
        const left = 100 - window.usedPercent;
        const value = label + " " + (left > 0 && left < 1 ? "<1" : Number(left.toFixed(2))) + "%";
        const reset =
          window.resetsAt && formatChatTimestampTooltip(window.resetsAt, "locale", locale);
        return {
          id: window.id,
          remaining: left,
          detail: reset ? value + (chinese ? "，重置于 " : ", resets ") + reset : value,
        };
      }) ?? [];
  const periodDetails = periods.map((period) => period.detail).join(" · ");
  const quotaLabel =
    remaining === undefined
      ? chinese
        ? "暂无该模型的有效额度数据"
        : "No current quota reported for this model"
      : remaining === 0
        ? chinese
          ? "渠道额度已用尽"
          : "Quota exhausted"
        : (chinese ? "渠道剩余额度 " : "Remaining quota ") +
          (remaining < 1 ? "<1" : Number(remaining.toFixed(2))) +
          "%";
  const row = (
    <ComboboxItem
      hideIndicator
      selectedFill={false}
      depleted={remaining === 0}
      index={props.index}
      value={modelPickerModelKey(props.instanceId, props.slug)}
      disabled={Boolean(props.disabledReason)}
      className={cn(
        "group relative w-full !min-w-0 max-w-full cursor-pointer",
        props.disabledReason &&
          "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed",
      )}
    >
      {/* One row shape in every tab: the logo names the provider, so Favorites needs no second line. */}
      <ProviderInstanceIcon
        instanceId={props.instanceId}
        driverKind={props.driverKind}
        displayName={props.providerDisplayName}
        accentColor={props.providerAccentColor}
        acpRegistryAgentId={props.acpRegistryAgentId}
        acpRegistryIconUrl={props.acpRegistryIconUrl}
        showBadge={props.showInstanceBadge}
        className="size-4"
        iconClassName="size-4"
        indicatorBackground="var(--popover)"
        badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
      />
      <div className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <div
          className="min-w-0 truncate text-sm font-normal leading-snug"
          // Names the row in full on hover only when it is cut off.
          onPointerEnter={(event) => {
            const name = event.currentTarget;
            name.title =
              name.scrollWidth > name.clientWidth
                ? getDisplayModelName(model, { driverKind: props.driverKind, locale })
                : "";
          }}
        >
          {getDisplayModelName(model, { driverKind: props.driverKind, locale })}
          {/* The logo is decorative, so name the provider for screen readers. */}
          <span className="sr-only">, {props.providerDisplayName}</span>
        </div>
        {props.accountMarker ? (
          <span
            aria-hidden="true"
            className="shrink-0 font-mono text-2xs text-muted-foreground"
          >
            {props.accountMarker}
          </span>
        ) : null}
        {accountUsage && !hasOnlineOnlyBalance ? (
          <span className="max-w-32 shrink-0 truncate text-2xs tabular-nums text-muted-foreground">
            {formatProviderAccountUsage(accountUsage, locale)}
          </span>
        ) : null}
        {props.isSelected ? <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
        {accountUsage?.kind === "credits" || modelMultiplier !== undefined ? (
          <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
            {modelMultiplier === undefined
              ? chinese
                ? "倍率未提供"
                : "Rate unavailable"
              : formatCreditMultiplier(modelMultiplier, locale)}
          </span>
        ) : null}
        {props.subProvider ? (
          <span className="min-w-0 shrink truncate text-xs text-muted-foreground/70">
            {props.subProvider}
          </span>
        ) : null}
        {props.showNewBadge ? (
          <span
            className="shrink-0 rounded border border-update/35 bg-update/15 px-0.5 py-px text-3xs font-bold uppercase leading-none tracking-wide text-update-foreground"
            aria-label={controlsT("chatControls.copy27")}
          >
            {controlsT("chatControls.copy28")}
          </span>
        ) : null}
        {props.unavailable ? (
          <Badge variant="outline" size="sm">
            {controlsT("chatControls.copy29")}
          </Badge>
        ) : null}
      </div>

      {limitingWindow || !accountUsage ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                role="img"
                aria-label={[quotaLabel, periodDetails].filter(Boolean).join(" · ")}
                className="inline-flex shrink-0 items-center gap-1"
              />
            }
          >
            {(periods.length ? periods.slice(0, 2) : [undefined]).map((period, index) => (
              <svg
                key={period?.id ?? "unavailable"}
                data-model-quota-ring=""
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
                className={cn(
                  "size-3.5",
                  !period
                    ? "text-muted-foreground"
                    : period.remaining < 20
                      ? "text-warning"
                      : index === 0
                        ? "text-primary"
                        : "text-info-foreground",
                )}
              >
                <circle
                  cx="8"
                  cy="8"
                  r="6"
                  opacity={period ? 0.25 : 0.6}
                  strokeDasharray={period ? undefined : "2 2"}
                />
                {period && period.remaining > 0 && (
                  <circle
                    cx="8"
                    cy="8"
                    r="6"
                    pathLength="100"
                    transform="rotate(-90 8 8)"
                    strokeDasharray={`${period.remaining} 100`}
                  />
                )}
              </svg>
            ))}
          </TooltipTrigger>
          <TooltipPopup>{periodDetails || quotaLabel}</TooltipPopup>
        </Tooltip>
      ) : null}
      <div className="flex shrink-0 items-center gap-1.5">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                onClick={(event) => {
                  event.stopPropagation();
                  props.onToggleFavorite(props.instanceId, props.slug);
                }}
                onKeyDown={(event) => {
                  event.stopPropagation();
                }}
                disabled={Boolean(props.disabledReason)}
                aria-label={
                  props.isFavorite
                    ? controlsT("chatControls.copy30")
                    : controlsT("chatControls.copy31")
                }
              >
                <StarIcon
                  className={cn(
                    "size-3.5 sm:size-3",
                    props.isFavorite && "fill-current text-warning",
                    (!props.isFavorite || props.favoriteStarOnHover) &&
                      "opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 in-focus-visible:opacity-100 pointer-coarse:opacity-100",
                  )}
                />
              </Button>
            }
          />
          <TooltipPopup side="top" align="center">
            {props.isFavorite ? controlsT("chatControls.copy30") : controlsT("chatControls.copy31")}
          </TooltipPopup>
        </Tooltip>
        {props.jumpLabel ? <Kbd>{props.jumpLabel}</Kbd> : null}
      </div>
    </ComboboxItem>
  );

  if (!props.disabledReason) {
    return row;
  }

  return (
    <Tooltip>
      <TooltipTrigger render={row} />
      <TooltipPopup side="left" align="center">
        {props.disabledReason}
      </TooltipPopup>
    </Tooltip>
  );
});
