import { ListFilterIcon, SearchIcon, XIcon } from "lucide-react";
import { use, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Menu,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { ProjectContextToolbarTarget } from "./projectContextToolbarTarget";

const categories = [
  ["images", "Images"],
  ["documents", "Documents"],
  ["artifacts", "Artifacts"],
  ["links", "Links"],
] as const;

type Category = (typeof categories)[number][0];
type Filter = "all" | Category;
type Layout = "grid" | "icons" | "list";
type Sort = "name" | "modified";

interface ProjectContextToolbarProps {
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly layout: Layout;
  readonly onLayoutChange: (layout: Layout) => void;
  readonly filter: Filter;
  readonly onFilterChange: (filter: Filter) => void;
  readonly sort: Sort;
  readonly onSortChange: (sort: Sort) => void;
  readonly counts: Readonly<Record<Category, number>> | null;
  readonly truncated?: boolean | undefined;
  readonly onInventoryRequest: (open: boolean) => void;
}

function MenuChoice(props: {
  readonly value: string;
  readonly label: string;
  readonly count?: string;
  readonly disabled?: boolean;
}) {
  const { locale } = useI18n();
  const countId = useId();
  const label = translateWebSource(locale, props.label);
  return (
    <MenuRadioItem
      value={props.value}
      label={label}
      aria-label={label}
      aria-describedby={props.count !== undefined ? countId : undefined}
      disabled={props.disabled}
      closeOnClick
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex w-3.5 shrink-0 justify-center">
          <MenuRadioItemIndicator />
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {props.count !== undefined ? (
          <span id={countId} className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {props.count}
          </span>
        ) : null}
      </span>
    </MenuRadioItem>
  );
}

function ProjectContextControls(props: ProjectContextToolbarProps) {
  const { locale } = useI18n();
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const searchExpanded = searchOpen || props.query.length > 0;
  const searchLabel = translateWebSource(locale, "Search context");
  const menuLabel = translateWebSource(locale, "View options");
  const activeCategory = categories.find(([value]) => value === props.filter);
  const filterLabel = activeCategory && translateWebSource(locale, activeCategory[1]);
  const requestInventory = useEffectEvent(props.onInventoryRequest);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the scoped inventory on menu close or when switching away from its panel
  useEffect(() => {
    if (!menuOpen) return;
    requestInventory(true);
    return () => requestInventory(false);
  }, [menuOpen]);

  return (
    <div className="ms-auto flex w-max max-w-[68%] min-w-0 items-center gap-1 [-webkit-app-region:no-drag]">
      <div
        className={cn(
          "flex min-w-0 items-center",
          searchExpanded &&
            "rounded-md bg-muted/60 pe-1 ring-1 ring-inset ring-border focus-within:ring-ring",
        )}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing || !searchExpanded) return;
          event.preventDefault();
          event.stopPropagation();
          props.onQueryChange("");
          setSearchOpen(false);
          searchButton.current?.focus();
        }}
        onBlur={(event) => {
          if (!props.query && !event.currentTarget.contains(event.relatedTarget))
            setSearchOpen(false);
        }}
      >
        <Tooltip disableHoverablePopup>
          <TooltipTrigger
            render={
              <Button
                ref={searchButton}
                variant="ghost"
                size="icon-sm"
                aria-label={searchLabel}
                aria-expanded={searchExpanded}
                aria-controls={searchExpanded ? searchId : undefined}
                onClick={() => {
                  setSearchOpen(true);
                  searchInput.current?.focus();
                }}
              />
            }
          >
            <SearchIcon aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{searchLabel}</TooltipPopup>
        </Tooltip>
        {searchExpanded ? (
          <Input
            ref={searchInput}
            id={searchId}
            type="search"
            size="compact"
            nativeInput
            unstyled
            autoFocus={searchOpen}
            value={props.query}
            placeholder={searchLabel}
            aria-label={searchLabel}
            onChange={(event) => props.onQueryChange(event.currentTarget.value)}
            className="w-[clamp(4rem,20cqi,8rem)] min-w-0"
          />
        ) : null}
        {props.query.length > 0 ? (
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={translateWebSource(locale, "Clear search")}
            onClick={() => {
              setSearchOpen(true);
              props.onQueryChange("");
              searchInput.current?.focus();
            }}
          >
            <XIcon aria-hidden />
          </Button>
        ) : null}
      </div>
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <Tooltip disableHoverablePopup>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size={filterLabel ? "compact" : "icon-sm"}
                    aria-label={menuLabel}
                    aria-description={filterLabel}
                  >
                    <ListFilterIcon aria-hidden className="size-4" />
                    {filterLabel && (
                      <span className="hidden max-w-16 truncate text-xs @min-[28rem]/panelbar:inline">
                        {filterLabel}
                      </span>
                    )}
                  </Button>
                }
              />
            }
          />
          <TooltipPopup side="bottom">
            {filterLabel ? menuLabel + " · " + filterLabel : menuLabel}
          </TooltipPopup>
        </Tooltip>
        <MenuPopup align="end" className="w-44" aria-label={menuLabel}>
          <MenuRadioGroup value={props.filter} onValueChange={props.onFilterChange}>
            <MenuGroupLabel>{translateWebSource(locale, "Type")}</MenuGroupLabel>
            <MenuChoice value="all" label="All types" />
            {categories.map(([value, label]) => {
              const count = props.counts?.[value];
              return (
                <MenuChoice
                  key={value}
                  value={value}
                  label={label}
                  count={
                    count === undefined
                      ? "…"
                      : count.toLocaleString(locale) + (props.truncated ? "+" : "")
                  }
                  disabled={count === 0 && !props.truncated}
                />
              );
            })}
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuRadioGroup value={props.layout} onValueChange={props.onLayoutChange}>
            <MenuGroupLabel>{translateWebSource(locale, "Layout")}</MenuGroupLabel>
            <MenuChoice value="grid" label="Grid" />
            <MenuChoice value="icons" label="Small icons" />
            <MenuChoice value="list" label="List" />
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuRadioGroup value={props.sort} onValueChange={props.onSortChange}>
            <MenuGroupLabel>{translateWebSource(locale, "Sort by")}</MenuGroupLabel>
            <MenuChoice value="name" label="Name" />
            <MenuChoice value="modified" label="Date modified" />
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

export function ProjectContextToolbar(props: ProjectContextToolbarProps) {
  const target = use(ProjectContextToolbarTarget);
  if (target === null) return null;
  const controls = <ProjectContextControls {...props} />;
  return target ? createPortal(controls, target) : controls;
}
