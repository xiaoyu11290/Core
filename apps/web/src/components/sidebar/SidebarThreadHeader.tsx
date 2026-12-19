import { useGT } from "gt-react";
import { PanelsTopLeftIcon, FolderPlusIcon, SearchIcon, PlusIcon, XIcon } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";

import { useI18n } from "~/i18n/WebI18nContext";
import { Button } from "../ui/button";
import { SidebarInput } from "../ui/sidebar";

const actionClassName =
  "flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm font-normal text-sidebar-foreground/85 hover:bg-sidebar-row-hover focus-visible:outline-ring motion-safe:transition-colors";

export interface SidebarThreadHeaderProps {
  onNewChat: () => void;
  onWorkbench?: (() => void) | undefined;
  inWorkbench?: boolean;
  onNewProject: () => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  isSearching: boolean;
  searchResultCount: number;
  activeSearchResultIndex: number;
  onClearSearch: () => void;
}

export function SidebarThreadHeader({
  onNewChat,
  onWorkbench,
  inWorkbench,
  onNewProject,
  searchInputRef,
  searchQuery,
  onSearchQueryChange,
  onSearchKeyDown,
  isSearching,
  searchResultCount,
  activeSearchResultIndex,
  onClearSearch,
}: SidebarThreadHeaderProps) {
  const gt = useGT();
  const { locale } = useI18n();
  const resultsVisible = isSearching && searchResultCount > 0;
  // Shrinking results can remove the active option; never leave aria-activedescendant pointing at it.
  const activeResultExists = resultsVisible && activeSearchResultIndex < searchResultCount;
  return (
    <div data-sidebar-actions="" className="flex flex-col gap-0.5">
      <button type="button" data-new-chat="" className={actionClassName} onClick={onNewChat}>
        <PlusIcon className="size-4 shrink-0" />
        {gt("New chat")}
      </button>
      <button type="button" className={actionClassName} onClick={onNewProject}>
        <FolderPlusIcon className="size-4 shrink-0" />
        {gt("New project")}
      </button>
      {onWorkbench && (
        <button
          type="button"
          className={
            actionClassName +
            " aria-[current=page]:bg-sidebar-row-hover aria-[current=page]:text-primary"
          }
          onClick={onWorkbench}
          aria-current={inWorkbench ? "page" : undefined}
        >
          <PanelsTopLeftIcon className="size-4 shrink-0" />
          {locale === "zh-CN" ? "工作中心" : "Work center"}
        </button>
      )}
      <div className="flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-normal text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
        <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <SidebarInput
          ref={searchInputRef}
          nativeInput
          type="search"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.currentTarget.value)}
          onKeyDown={onSearchKeyDown}
          placeholder={gt("Search")}
          aria-label={gt("Search threads")}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={resultsVisible}
          aria-controls={resultsVisible ? "sidebar-thread-search-results" : undefined}
          aria-activedescendant={
            activeResultExists
              ? `sidebar-thread-search-result-${activeSearchResultIndex}`
              : undefined
          }
          className="min-w-0 flex-1"
        />
        {isSearching ? (
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            className="shrink-0"
            aria-label={gt("Clear thread search")}
            onClick={() => {
              onClearSearch();
              searchInputRef.current?.focus();
            }}
          >
            <XIcon className="size-3" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
