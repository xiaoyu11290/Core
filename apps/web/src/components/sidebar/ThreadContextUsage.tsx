import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

type ContextUsage =
  | { readonly usedTokens: number; readonly maxTokens?: number | null | undefined }
  | null
  | undefined;

function contextTone(percent: number | null) {
  if (percent === null) return "text-muted-foreground/60";
  if (percent >= 85) return "text-destructive";
  if (percent >= 60) return "text-warning";
  return "text-primary";
}

/**
 * A small progress ring showing how full a conversation's context window is.
 * Unknown limits render a dashed outline so "not reported" never reads as empty.
 */
export function ContextRing({
  percent,
  size = 14,
  strokeWidth = 2,
  className,
}: {
  percent: number | null;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const fill = percent === null ? 0 : Math.max(percent, percent > 0 ? 4 : 0);
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn("shrink-0 -rotate-90", contextTone(percent), className)}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeOpacity={percent === null ? 0.7 : 0.18}
        strokeWidth={strokeWidth}
        strokeDasharray={percent === null ? "2 2.2" : undefined}
      />
      {percent !== null && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - fill / 100)}
          className="transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none"
        />
      )}
    </svg>
  );
}

export function contextUsagePercent(usage: ContextUsage) {
  const limit = usage?.maxTokens;
  return usage && limit && limit > 0
    ? Math.min(100, Math.round((usage.usedTokens / limit) * 100))
    : null;
}

export function ThreadContextUsage({
  usage,
  compact = false,
  className,
}: {
  usage?: ContextUsage;
  compact?: boolean;
  className?: string;
}) {
  const limit = usage?.maxTokens;
  const percent = contextUsagePercent(usage);
  const amount = usage ? formatContextWindowTokens(usage.usedTokens) : null;
  const label = !usage
    ? compact
      ? null
      : "上下文待上报"
    : compact
      ? percent !== null
        ? `${percent}%`
        : amount
      : limit && limit > 0
        ? `${amount} / ${formatContextWindowTokens(limit)}`
        : `${amount} tokens`;
  const detail = usage
    ? `上下文已用 ${usage.usedTokens.toLocaleString()} tokens${limit && limit > 0 ? ` / 上限 ${limit.toLocaleString()}（${percent}%）` : "，模型尚未上报窗口上限"}`
    : "等待模型上报上下文用量";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            aria-label={detail}
            role="img"
            data-context-percent={percent ?? undefined}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs tabular-nums text-muted-foreground",
              className,
            )}
          />
        }
      >
        <ContextRing percent={percent} size={13} />
        {label && <span aria-hidden>{label}</span>}
        {!compact && percent !== null && (
          <span aria-hidden className={cn("font-medium", contextTone(percent))}>
            {percent}%
          </span>
        )}
      </TooltipTrigger>
      <TooltipPopup>{detail}</TooltipPopup>
    </Tooltip>
  );
}
