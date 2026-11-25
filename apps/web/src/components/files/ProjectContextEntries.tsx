import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

export type ContextLayout = "grid" | "icons" | "list";

const listStyles = {
  grid: "grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2",
  icons: "grid-cols-[repeat(auto-fill,minmax(min(100%,4.75rem),1fr))] gap-1",
  list: "grid-cols-1 divide-y divide-border/50",
};

const buttonStyles = {
  grid: "min-h-22 flex-col items-start justify-between gap-2 p-2.5 text-sm",
  icons: "min-h-16 flex-col items-center justify-center gap-1.5 px-1 py-2 text-xs",
  list: "min-h-9 items-center gap-1.5 px-1.5 py-1 text-sm pointer-coarse:min-h-11",
};

export function ContextEntryList({
  layout,
  children,
}: {
  layout: ContextLayout;
  children: ReactNode;
}) {
  return (
    <ul role="list" data-layout={layout} className={cn("grid min-w-0", listStyles[layout])}>
      {children}
    </ul>
  );
}

interface ContextEntryItemProps {
  layout: ContextLayout;
  name: string;
  path: string;
  kind: "file" | "directory";
  expanded?: boolean | undefined;
  onOpen: () => void;
  aside?: ReactNode;
  children?: ReactNode;
  detail?: string | undefined;
  icon: ReactNode;
}

export function ContextEntryItem({
  layout,
  name,
  path,
  kind,
  expanded = false,
  onOpen,
  aside,
  children,
  detail,
  icon,
}: ContextEntryItemProps) {
  const directory = kind === "directory";
  const open = directory && expanded;
  const appearance = open ? "list" : layout;
  const row = appearance === "list";
  const card = appearance === "grid";
  const disclosure = directory && (
    <ChevronRightIcon
      aria-hidden="true"
      className={cn("size-3 shrink-0 text-icon-muted", open ? "rotate-90" : "rtl:rotate-180")}
    />
  );

  return (
    <li className={cn("@container/entry min-w-0", open && "col-span-full")}>
      <div
        className={cn(
          "group/entry relative flex min-w-0 overflow-hidden hover:bg-accent/45",
          card
            ? "h-full rounded-xl border border-border/70 bg-card hover:border-border"
            : "rounded-md",
          row && "items-center",
        )}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={name}
                aria-description={path !== name ? path : undefined}
                aria-expanded={directory ? expanded : undefined}
                onClick={onOpen}
                className={cn(
                  "flex min-w-0 flex-1 cursor-pointer rounded-[inherit] text-start text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  buttonStyles[appearance],
                )}
              />
            }
          >
            {row && disclosure}
            <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center">
              {icon}
            </span>
            <span
              className={cn(
                "flex min-w-0",
                row ? "flex-1 items-baseline gap-2" : "w-full flex-col gap-0.5",
              )}
            >
              <span
                className={cn(
                  "flex min-w-0 items-center gap-1",
                  row && "flex-1",
                  appearance === "icons" && "justify-center",
                )}
              >
                {!row && disclosure}
                <span dir="auto" className={cn("truncate", (card || open) && "font-medium")}>
                  {name}
                </span>
              </span>
              {detail && layout !== "icons" && (
                <span
                  dir="auto"
                  className={cn(
                    "truncate text-xs text-muted-foreground",
                    row && "hidden max-w-[45%] @min-[15rem]/entry:block",
                  )}
                >
                  {detail}
                </span>
              )}
            </span>
          </TooltipTrigger>
          <TooltipPopup role="tooltip">
            <bdi>{path}</bdi>
          </TooltipPopup>
        </Tooltip>
        {aside && (
          <div
            className={cn(
              "flex shrink-0 opacity-0 group-focus-within/entry:opacity-100 group-hover/entry:opacity-100 any-pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100",
              row ? "me-0.5" : "absolute end-0.5 top-0.5",
            )}
          >
            {aside}
          </div>
        )}
      </div>
      {open && (
        <div className="min-w-0 py-1 @min-[11rem]/entry:border-s @min-[11rem]/entry:border-border/70 @min-[11rem]/entry:ps-2">
          {children}
        </div>
      )}
    </li>
  );
}
