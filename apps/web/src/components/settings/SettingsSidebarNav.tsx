import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from "react";
import {
  UserRoundIcon,
  BellIcon,
  PawPrintIcon,
  ImportIcon,
  BoxesIcon,
  FolderSearchIcon,
  ArchiveIcon,
  ArrowLeftIcon,
  FlaskConicalIcon,
  BotIcon,
  BookOpenIcon,
  createLucideIcon,
  CalendarClockIcon,
  FileDiffIcon,
  FolderTreeIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  PanelsTopLeftIcon,
  KeyboardIcon,
  KeyRoundIcon,
  MicIcon,
  PaletteIcon,
  SearchIcon,
  ServerIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SmartphoneIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { resolveEventKeys } from "@t3tools/shared/keybindings";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ScrollArea } from "../ui/scroll-area";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarInput,
} from "../ui/sidebar";
import { useI18n } from "../../i18n/WebI18nContext";
import { translateWebSource } from "../../i18n/messages";
import { scrollToSettingsTarget } from "./settingsLayout";
import {
  searchSettings,
  localizeSettingsSection,
  translateSettingsSearchTitle,
  revealSettingsSearchTarget,
  SETTINGS_NAV_GROUPS,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
  type SettingsSearchItem,
} from "./settingsSearch";
import { useAvailableSettingsSearchItems } from "./useAvailableSettingsSearchItems";
import { handleSettingsSectionKeyDown } from "./settingsSectionNavigation";
import { workspaceAreaProps } from "../../lib/workspaceFocus";

const SnapShotIcon = createLucideIcon("snap-shot", [
  [
    "path",
    {
      d: "M8 3H6a3 3 0 0 0-3 3v2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2",
      key: "capture-frame",
    },
  ],
  ["rect", { width: "10", height: "8", x: "7", y: "8", rx: "2", key: "window" }],
  ["circle", { cx: "12", cy: "12", r: "1.5", key: "lens" }],
]);

const T3ConnectSidebarSignIn = lazy(() =>
  import("../clerk/T3ConnectSidebarSignIn").then((module) => ({
    default: module.T3ConnectSidebarSignIn,
  })),
);
const T3ConnectSidebarAvatar = lazy(() =>
  import("../clerk/T3ConnectSidebarSignIn").then((module) => ({
    default: module.T3ConnectSidebarAvatar,
  })),
);

const SETTINGS_SECTION_ICONS: Readonly<
  Record<SettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/profile": UserRoundIcon,
  "/settings/attention": BellIcon,
  "/settings/companions": PawPrintIcon,
  "/settings/import": ImportIcon,
  "/settings/models": BoxesIcon,
  "/settings/memory": BookOpenIcon,
  "/settings/workspace-index": FolderSearchIcon,
  "/settings/code-safety": ShieldCheckIcon,
  "/settings/core": GitBranchIcon,
  "/settings/general": Settings2Icon,
  "/settings/diagnostics": WrenchIcon,
  "/settings/voice": MicIcon,
  "/settings/appearance": PaletteIcon,
  "/settings/chat": MessageSquareTextIcon,
  "/settings/diffs": FileDiffIcon,
  "/settings/projects": PanelsTopLeftIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/snap-shot": SnapShotIcon,
  "/settings/providers": BotIcon,
  "/settings/threads": MessagesSquareIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": SmartphoneIcon,
  "/settings/scheduled-tasks": CalendarClockIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": FolderTreeIcon,
  "/settings/connections": ServerIcon,
  "/settings/access": ShieldCheckIcon,
  "/settings/secrets": KeyRoundIcon,
  "/settings/maintenance": WrenchIcon,
  "/settings/labs": FlaskConicalIcon,
  "/settings/about": InfoIcon,
  "/settings/archived": ArchiveIcon,
};

const COMMON_SETTINGS: readonly SettingsPath[] = [
  "/settings/general",
  "/settings/appearance",
  "/settings/core",
  "/settings/models",
  "/settings/providers",
  "/settings/projects",
  "/settings/memory",
  "/settings/access",
];

// The license detail is reached from About rather than listed alongside settings pages.
const SETTINGS_DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/settings/open-source-licenses": "/settings/about",
};

// Attached only to the highlighted result, so it runs whenever the highlight lands on a row.
function scrollResultIntoView(row: HTMLElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

export function SettingsSectionIcon({ to }: { to: string }) {
  const Icon = SETTINGS_SECTION_ICONS[to as SettingsPath] ?? Settings2Icon;
  return <Icon className="size-4 shrink-0 text-(--sidebar-icon-color)" />;
}

export function SettingsSidebarNav({ pathname, onBack }: { pathname: string; onBack: () => void }) {
  const { locale, t } = useI18n();
  const gt = useGT();
  const upstreamMessages = useMessages();
  const m = (message: Parameters<typeof upstreamMessages>[0]) => {
    const text = upstreamMessages(message);
    return text == null
      ? text
      : text === "Agents"
        ? t("settings.group.agents")
        : translateWebSource(locale, text);
  };
  const navArea = workspaceAreaProps(
    "settings-nav",
    0,
    translateWebSource(locale, gt("Settings sections")),
  );
  const navigate = useNavigate();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = SETTINGS_DETAIL_PAGE_PARENTS[pathname] ?? pathname;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const compactSearchTriggerRef = useRef<HTMLButtonElement>(null);
  const returnToSearchTrigger = useRef(false);
  const isCompact = useMediaQuery("max-md");
  const [query, setQuery] = useState("");
  const [allSections, setAllSections] = useState(false);
  const extraActivePath = SETTINGS_NAV_GROUPS.flatMap((group) => group.paths).find(
    (path) => path === activePath && !COMMON_SETTINGS.includes(path),
  );
  const visibleGroups = allSections
    ? SETTINGS_NAV_GROUPS
    : [
        {
          heading: "Frequently used",
          zh: "常用",
          paths: extraActivePath ? [...COMMON_SETTINGS, extraActivePath] : COMMON_SETTINGS,
        },
      ];
  const toggleLabel =
    locale === "zh-CN"
      ? allSections
        ? "收起更多设置"
        : "更多设置"
      : allSections
        ? "Show fewer settings"
        : "More settings";
  // Below md the nav is an icon rail; searching expands it over the page.
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const searchableItems = useAvailableSettingsSearchItems();
  const isSearching = query.trim().length > 0;
  const results = isSearching
    ? searchSettings(
        query,
        searchableItems.map((item) => ({
          ...item,
          title: translateSettingsSearchTitle(locale, item),
          searchTerms: [
            ...(item.searchTerms ?? []),
            item.title,
            SETTINGS_SECTION_LABELS[item.to],
            localizeSettingsSection(locale, item.to),
          ],
        })),
        (message) => m(message) ?? message,
      )
    : [];
  const hasResults = results.length > 0;
  const maxResultIndex = Math.max(results.length - 1, 0);
  // Persist the clamp so a shrink-then-recover of results keeps the clamped highlight.
  if (activeResultIndex > maxResultIndex) {
    setActiveResultIndex(maxResultIndex);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the find and slash search shortcuts
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const eventKeys = resolveEventKeys(event);
      const isFindShortcut =
        eventKeys.has("f") && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      // Shift is allowed only when the layout types "/" with it (German Shift+7); Shift on
      // the physical Slash key types "?" or "," instead.
      const isSlashShortcut =
        eventKeys.has("/") &&
        (event.key === "/" || !event.shiftKey) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      if (!isFindShortcut && !isSlashShortcut) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        ((isSlashShortcut &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)) ||
          target.closest(
            '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal]), [data-keybinding-capture]',
          ) !== null)
      ) {
        return;
      }

      event.preventDefault();
      setCompactSearchOpen(true);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input DOM node after the compact search opens
  useEffect(() => {
    if (compactSearchOpen) searchInputRef.current?.focus();
    else if (returnToSearchTrigger.current) {
      returnToSearchTrigger.current = false;
      compactSearchTriggerRef.current?.focus();
    }
  }, [compactSearchOpen]);

  const handleSectionClick = (to: SettingsPath) => {
    setCompactSearchOpen(false);
    void navigate({
      to,
      hash: "",
      replace: pathname === to,
      hashScrollIntoView: false,
    });
  };

  const clearSearch = () => {
    setQuery("");
    setActiveResultIndex(0);
  };
  const closeCompactSearch = () => {
    clearSearch();
    returnToSearchTrigger.current = true;
    setCompactSearchOpen(false);
  };
  const handleSearchResultClick = (item: SettingsSearchItem) => {
    clearSearch();
    setCompactSearchOpen(false);
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      to: item.to,
      hash: targetId,
      replace: pathname === item.to,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && (isSearching || (isCompact && compactSearchOpen))) {
      event.preventDefault();
      event.stopPropagation();
      if (isSearching) clearSearch();
      else closeCompactSearch();
      return;
    }
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveResultIndex((activeResultIndex + 1) % results.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveResultIndex((activeResultIndex - 1 + results.length) % results.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[activeResultIndex];
      if (result) handleSearchResultClick(result);
    }
  };

  return (
    <nav
      {...navArea}
      role="navigation"
      className={cn(
        "flex h-full min-h-0 w-56 flex-col text-sidebar-foreground max-md:w-14 xl:w-63",
        compactSearchOpen &&
          "max-md:fixed max-md:inset-0 max-md:z-10 max-md:w-full max-md:bg-sidebar max-md:pt-(--settings-native-inset)",
      )}
    >
      <div
        className={cn(
          "flex shrink-0 flex-col gap-1 px-3 pb-3",
          !compactSearchOpen && "max-md:items-center max-md:gap-2 max-md:px-2",
        )}
      >
        <div className="flex items-center gap-2 md:mt-[var(--workspace-topbar-height)] md:mb-1">
          <Button
            aria-label={t("settings.backToApp")}
            title={t("settings.backToApp")}
            size="icon-sm"
            variant="ghost-muted"
            onClick={onBack}
          >
            <ArrowLeftIcon />
          </Button>
          <span className="flex items-center gap-1.5 text-base font-semibold tracking-tight text-foreground max-md:hidden">
            <img src="/favicon-32x32.png" className="size-5" alt="" /> Core
          </span>
        </div>
        <div
          className={cn(
            "flex min-h-8 items-center gap-2 rounded-lg border border-sidebar-border bg-background px-2.5 text-sm text-sidebar-muted-foreground focus-within:border-ring focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/30",
            !compactSearchOpen && "max-md:hidden",
          )}
        >
          <SearchIcon className="size-4 shrink-0 text-sidebar-muted-foreground/80" />
          {/* Native search inputs clear on Escape even during IME composition. */}
          <SidebarInput
            ref={searchInputRef}
            nativeInput
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setActiveResultIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            onFocus={() => setCompactSearchOpen(true)}
            onBlur={() => {
              if (!isCompact && !isSearching) setCompactSearchOpen(false);
            }}
            placeholder={t("settings.search.placeholder")}
            aria-label={t("settings.search.label")}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isSearching && hasResults}
            aria-controls={isSearching && hasResults ? "settings-search-results" : undefined}
            aria-activedescendant={
              isSearching && results[activeResultIndex]
                ? `settings-search-result-${results[activeResultIndex].id}`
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
              aria-label={t("settings.search.clear")}
              onClick={() => {
                clearSearch();
                searchInputRef.current?.focus();
              }}
            >
              <XIcon className="size-3" />
            </Button>
          ) : (
            <span className="max-md:hidden">
              <Kbd>/</Kbd>
            </span>
          )}
          {isCompact && compactSearchOpen && (
            <Button
              size="xs"
              variant="ghost"
              aria-label={t("settings.search.close")}
              onClick={closeCompactSearch}
            >
              {t("common.close")}
            </Button>
          )}
        </div>
        {!compactSearchOpen && (
          <div className="md:hidden">
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("settings.search.label")}
              ref={compactSearchTriggerRef}
              onClick={() => setCompactSearchOpen(true)}
            >
              <SearchIcon />
            </Button>
          </div>
        )}
      </div>
      <ScrollArea
        className="h-auto min-h-0 flex-1"
        scrollFade
        scrollFadePadding={false}
        viewportTabIndex={-1}
      >
        <div className="px-2 pb-3">
          {isSearching && results.length === 0 ? (
            <p
              role="status"
              className="px-2 py-6 text-center text-xs text-sidebar-muted-foreground"
            >
              {t("settings.search.empty")}
            </p>
          ) : null}
          {isSearching ? (
            <SidebarMenu
              id={hasResults ? "settings-search-results" : undefined}
              role={hasResults ? "listbox" : undefined}
              aria-label={hasResults ? t("settings.search.results") : undefined}
            >
              {results.map((item, index) => (
                <SidebarMenuItem
                  key={item.id}
                  role="presentation"
                  ref={index === activeResultIndex ? scrollResultIntoView : undefined}
                >
                  <SidebarMenuButton
                    id={`settings-search-result-${item.id}`}
                    role="option"
                    aria-selected={index === activeResultIndex}
                    tabIndex={-1}
                    size="sm"
                    isActive={index === activeResultIndex}
                    className="h-auto min-h-10 items-start"
                    onMouseMove={() => setActiveResultIndex(index)}
                    onClick={() => handleSearchResultClick(item)}
                  >
                    <SettingsSectionIcon to={item.to} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-sidebar-foreground">
                        {m(item.title)}
                      </span>
                      <span className="block truncate text-2xs text-sidebar-muted-foreground/75">
                        {localizeSettingsSection(
                          locale,
                          item.to,
                          m(SETTINGS_SECTION_LABELS[item.to]) ?? undefined,
                        )}
                      </span>
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          ) : (
            <div className="flex flex-col gap-4">
              <div onKeyDown={handleSettingsSectionKeyDown} className="flex flex-col gap-3">
                {visibleGroups.map((group, index) => (
                  <div
                    key={group.heading}
                    className={cn(
                      "flex flex-col gap-1",
                      !compactSearchOpen &&
                        "max-md:border-t max-md:border-sidebar-border/70 max-md:pt-2 max-md:first:border-t-0 max-md:first:pt-0",
                    )}
                  >
                    <h3
                      id={`settings-nav-group-${index}`}
                      className={cn(
                        "px-2 py-0.5 text-2xs font-semibold text-sidebar-muted-foreground/85",
                        !compactSearchOpen && "max-md:sr-only",
                      )}
                    >
                      {locale === "zh-CN" ? group.zh : (m(group.heading) ?? group.heading)}
                    </h3>
                    {/* The heading stays outside the group it names so NVDA does not read the name twice. */}
                    <div role="group" aria-labelledby={`settings-nav-group-${index}`}>
                      <ul className="grid gap-0.5">
                        {group.paths.map((to) => {
                          const Icon = SETTINGS_SECTION_ICONS[to];
                          const isActive = activePath === to || activePath.startsWith(`${to}/`);
                          const label = localizeSettingsSection(
                            locale,
                            to,
                            m(SETTINGS_SECTION_LABELS[to]) ?? undefined,
                          );
                          const button = (
                            <button
                              type="button"
                              data-settings-section={to}
                              aria-current={pathname === to ? "page" : undefined}
                              className={cn(
                                "flex h-7.5 w-full items-center gap-2.5 rounded-md px-2 text-start text-sm text-sidebar-foreground/75 transition-colors hover:bg-sidebar-foreground/5 hover:text-sidebar-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                                isActive &&
                                  "bg-sidebar-foreground/10 font-medium text-sidebar-foreground hover:bg-sidebar-foreground/10",
                                !compactSearchOpen &&
                                  "max-md:h-9 max-md:justify-center max-md:px-0",
                              )}
                              onClick={() => handleSectionClick(to)}
                            >
                              <Icon aria-hidden className="size-3.5 shrink-0" />
                              <span
                                className={cn("truncate", !compactSearchOpen && "max-md:sr-only")}
                              >
                                {label}
                              </span>
                            </button>
                          );
                          return (
                            <li key={to}>
                              {isCompact && !compactSearchOpen ? (
                                <Tooltip>
                                  <TooltipTrigger render={button} />
                                  <TooltipPopup side="right">{label}</TooltipPopup>
                                </Tooltip>
                              ) : (
                                button
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                aria-expanded={allSections}
                aria-label={toggleLabel}
                onClick={() => setAllSections((expanded) => !expanded)}
                className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-start text-sm text-sidebar-muted-foreground hover:bg-sidebar-foreground/5 focus-visible:outline-ring"
              >
                <Settings2Icon className="size-4 shrink-0" />
                <span className={!compactSearchOpen ? "max-md:sr-only" : undefined}>
                  {toggleLabel}
                </span>
              </button>
            </div>
          )}
        </div>
      </ScrollArea>
      <SidebarFooter className="max-md:hidden">
        <Suspense fallback={null}>
          <T3ConnectSidebarSignIn />
        </Suspense>
        <Suspense fallback={null}>
          <T3ConnectSidebarAvatar />
        </Suspense>
      </SidebarFooter>
    </nav>
  );
}
