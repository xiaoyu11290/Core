import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";

export function SettingsGroup({
  variant = "grouped",
  divided = true,
  className,
  ...props
}: ComponentProps<"div"> & {
  variant?: "grouped" | "plain";
  divided?: boolean;
}) {
  return (
    <div
      data-slot="settings-group"
      data-group-variant={variant}
      {...props}
      className={cn(
        "relative overflow-visible text-foreground",
        variant === "grouped" ? "border-t border-border/70" : "space-y-1",
        variant === "grouped" &&
          divided &&
          "*:not-first:border-t *:not-first:border-border/55 [&>[data-slot=settings-row]]:rounded-none",
        className,
      )}
    />
  );
}
