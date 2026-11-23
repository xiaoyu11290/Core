import { useI18n } from "~/i18n/WebI18nContext";
import {
  type ProviderAccountUsage,
  type ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { memo } from "react";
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
  remainingPercent?: number | undefined;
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

  const remaining = props.remainingPercent;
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
  const quotaLabel =
    remaining === undefined
      ? "渠道额度未知"
      : remaining === 0
        ? "渠道额度已用尽"
        : "渠道剩余额度 " + remaining + "%";
  const amount =
    remaining === undefined
      ? "?"
      : remaining > 0 && remaining < 1
        ? "<1%"
        : Math.floor(remaining) + "%";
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
      {hasOnlineOnlyBalance ? null : accountUsage ? (
        <span className="max-w-32 shrink-0 truncate text-2xs tabular-nums text-muted-foreground">
          {formatProviderAccountUsage(accountUsage, locale)}
        </span>
      ) : (
        <span
          role="img"
          aria-label={quotaLabel}
          className={cn(
            "inline-flex shrink-0 items-center gap-1 text-2xs tabular-nums",
            remaining === undefined || remaining === 0
              ? "text-muted-foreground"
              : remaining < 20
                ? "text-warning"
                : "text-primary",
          )}
        >
          <svg
            viewBox="0 0 16 16"
            className="size-3.5 text-current"
            aria-hidden="true"
            fill="none"
            strokeWidth="2"
          >
            <circle
              cx="8"
              cy="8"
              r="6"
              stroke="currentColor"
              opacity={remaining === undefined ? 0.6 : 0.25}
              strokeDasharray={remaining === undefined ? "2 2" : undefined}
            />
            {remaining !== undefined && remaining > 0 && (
              <circle
                cx="8"
                cy="8"
                r="6"
                pathLength="100"
                transform="rotate(-90 8 8)"
                stroke="currentColor"
                strokeDasharray={`${remaining} 100`}
                className="motion-safe:transition-[stroke-dasharray] motion-safe:duration-300"
              />
            )}
          </svg>
          <span aria-hidden="true">{amount}</span>
        </span>
      )}
      <ProviderInstanceIcon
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
