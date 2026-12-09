import { cn } from "../../lib/utils";

type ContextUsage =
  | { readonly usedTokens: number; readonly maxTokens?: number | null | undefined }
  | null
  | undefined;

export function ContextUsageTrack({
  percent,
  fullWidth = false,
}: {
  percent: number | null;
  fullWidth?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative block h-1.5 shrink-0 overflow-hidden rounded-xs border border-foreground/20 text-muted-foreground/35",
        fullWidth ? "w-full" : "w-12",
        percent === null && "border-dashed",
      )}
      style={
        percent !== null
          ? {
              backgroundImage:
                "repeating-linear-gradient(120deg, transparent 0 3px, currentColor 3px 4px)",
            }
          : undefined
      }
    >
      {percent !== null && (
        <span
          className={cn(
            "absolute inset-y-0 start-0",
            percent >= 85 ? "bg-destructive" : percent >= 60 ? "bg-warning" : "bg-success",
          )}
          style={{ width: Math.min(100, percent) + "%" }}
        />
      )}
    </span>
  );
}

export function contextUsagePercent(usage: ContextUsage) {
  if (
    !usage ||
    !Number.isFinite(usage.usedTokens) ||
    usage.usedTokens < 0 ||
    !usage.maxTokens ||
    !Number.isFinite(usage.maxTokens) ||
    usage.maxTokens <= 0
  )
    return null;
  return (usage.usedTokens / usage.maxTokens) * 100;
}
