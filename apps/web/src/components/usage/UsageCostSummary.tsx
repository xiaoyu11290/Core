import type { ResolvedAppLocale } from "@t3tools/shared/appLocale";
import { formatCount, formatUsd } from "@t3tools/shared/usageFormat";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { translateWebMessage } from "../../i18n/messages";
import { cn } from "../../lib/utils";

export function UsageCostSummary({
  merged,
  locale,
  loading,
}: {
  readonly merged: Pick<MergedUsage, "records" | "sessions" | "costUsd" | "costQuality">;
  readonly locale: ResolvedAppLocale;
  readonly loading: boolean;
}) {
  const unpriced = merged.costQuality.unpricedShare;
  const status =
    merged.records === 0
      ? translateWebMessage(
          locale,
          loading ? "usage.costHeadline.loading" : "usage.costHeadline.empty",
        )
      : unpriced >= 1
        ? translateWebMessage(locale, "usage.costHeadline.unknown")
        : null;
  const figure =
    status ??
    (merged.costUsd > 0 && merged.costUsd < 0.01
      ? `<${formatUsd(0.01)}`
      : formatUsd(merged.costUsd));
  const qualifier =
    merged.records === 0
      ? null
      : unpriced >= 1
        ? translateWebMessage(locale, "usage.costHeadline.noPrices")
        : unpriced > 0
          ? translateWebMessage(locale, "usage.costHeadline.partial", {
              missing: formatCount(Math.round(unpriced * merged.records)),
              total: formatCount(merged.records),
            })
          : null;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p
        className={cn(
          "font-semibold text-foreground tabular-nums transition-opacity",
          status ? "text-xl" : "text-4xl",
          loading && "opacity-40 delay-150",
        )}
      >
        {figure}
      </p>
      <p className="text-xs text-muted-foreground">
        {translateWebMessage(
          locale,
          merged.sessions === 1 ? "usage.sessionEstimate" : "usage.sessionsEstimate",
          { count: formatCount(merged.sessions) },
        )}
      </p>
      {qualifier && <p className="text-xs text-muted-foreground">{qualifier}</p>}
    </div>
  );
}
