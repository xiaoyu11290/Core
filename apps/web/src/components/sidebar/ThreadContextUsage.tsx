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
  const fill = Math.min(100, percent ?? 0);
  const color =
    fill >= 85 ? "text-destructive" : fill >= 60 ? "text-warning" : "text-muted-foreground";
  if (!fullWidth) {
    return (
      <svg
        aria-hidden="true"
        className={cn("size-3.5 shrink-0", color)}
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          opacity="0.28"
          strokeDasharray={percent === null ? "2 2" : undefined}
        />
        {fill > 0 && (
          <circle
            cx="8"
            cy="8"
            r="6"
            pathLength="100"
            strokeDasharray={String(fill) + " 100"}
            strokeLinecap="round"
            transform="rotate(-90 8 8)"
          />
        )}
      </svg>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="block h-1.5 w-full overflow-hidden rounded-full bg-foreground/10"
    >
      <span
        className={cn("block h-full rounded-full bg-current", fill >= 60 ? color : "text-primary")}
        style={{ width: String(fill) + "%" }}
      />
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
