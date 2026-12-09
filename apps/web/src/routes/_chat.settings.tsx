import { translateWebSource } from "~/i18n/messages";
import { useI18n } from "../i18n/WebI18nContext";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { Outlet, createFileRoute, redirect, useLocation, useSearch } from "@tanstack/react-router";
import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { RotateCcwIcon } from "lucide-react";
import { Button } from "../components/ui/button";
import { useSurfaceArrival } from "../panelAnimations";
import { useSettingsRestore } from "../components/settings/SettingsPanels";

import { useBackFromSettings } from "../components/sidebar/mainAppLocation";
import { useNativeTitlebarHeight } from "../lib/windowControlsOverlay";
import { SettingsBreadcrumb } from "../components/settings/SettingsBreadcrumb";
import { SettingsSectionTabs } from "../components/settings/SettingsSectionTabs";
import { SettingsPageHeading } from "../components/settings/SettingsPageHeading";
import { SettingsSidebarNav } from "../components/settings/SettingsSidebarNav";
import {
  SettingsScopeProvider,
  useSettingsScope,
} from "../components/settings/SettingsScopeContext";
import { useEnvironments } from "../state/environments";
import { SettingsScopeNotice } from "../components/settings/SettingsScopeNotice";
import {
  SETTINGS_DEVICE_ONLY_PATHS,
  SettingsScopeSentence,
} from "../components/settings/SettingsScopeSentence";
import { SettingsPageContainer } from "../components/settings/settingsLayout";
import {
  retainSettingsScope,
  validateSettingsRouteSearch,
} from "../components/settings/settingsScopeNavigation";
import {
  getSettingsSearchTargetScope,
  getThreadAutoSettlementSearchAvailability,
  isSettingsSearchScopeAvailable,
  movedSettingsPath,
  SETTINGS_RESOURCE_PATHS,
} from "../components/settings/settingsSearch";

function RestoreDeviceDefaultsButton({ onRestored }: { onRestored: () => void }) {
  const { locale: uiLocale } = useI18n();
  const { changedSettingLabels, restoreDefaults } = useSettingsRestore(onRestored);
  return (
    <Button
      size="xs"
      variant="ghost"
      disabled={changedSettingLabels.length === 0}
      onClick={() => void restoreDefaults()}
    >
      <RotateCcwIcon className="mx-1 size-3.5" />
      <span className="max-sm:sr-only">
        {translateWebSource(uiLocale, "Restore device defaults")}
      </span>
    </Button>
  );
}

function SettingsScopeBoundary({ pathname, children }: { pathname: string; children: ReactNode }) {
  const { locale: uiLocale, t } = useI18n();
  const { scope, connectedEnvironments } = useSettingsScope();
  const { environments } = useEnvironments();
  const hash = useLocation({ select: (location) => location.hash });
  const searchTarget = getSettingsSearchTargetScope(hash);
  const autoSettlementAvailability = searchTarget?.requiresThreadAutoSettlement
    ? getThreadAutoSettlementSearchAvailability(environments, scope)
    : null;
  if (
    scope.kind !== "unavailable" &&
    searchTarget &&
    autoSettlementAvailability &&
    !autoSettlementAvailability.isTargetAvailable
  ) {
    return (
      <SettingsScopeNotice
        target="environment"
        targetId={hash}
        eligibleEnvironmentIds={autoSettlementAvailability.eligibleEnvironmentIds}
      >
        {autoSettlementAvailability.eligibleEnvironmentIds.length > 0
          ? t("settings.scope.chooseSupported", {
              setting: translateWebSource(uiLocale, searchTarget.title),
            })
          : t("settings.scope.connectSupported", {
              setting: translateWebSource(uiLocale, searchTarget.title),
            })}
      </SettingsScopeNotice>
    );
  }
  if (
    scope.kind !== "unavailable" &&
    searchTarget &&
    !isSettingsSearchScopeAvailable(searchTarget.scope, scope.kind)
  ) {
    const target =
      searchTarget.scope === "environment" ||
      searchTarget.scope === "project" ||
      searchTarget.scope === "checkout"
        ? searchTarget.scope
        : "all";
    return (
      <SettingsScopeNotice target={target} targetId={hash}>
        {t("settings.scope.chooseOwner", {
          setting: translateWebSource(uiLocale, searchTarget.title),
        })}
      </SettingsScopeNotice>
    );
  }
  if (
    SETTINGS_DEVICE_ONLY_PATHS.has(pathname) ||
    pathname === "/settings/projects" ||
    SETTINGS_RESOURCE_PATHS.has(pathname)
  ) {
    return children;
  }
  if (scope.kind === "unavailable")
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">{scope.message}</p>
      </SettingsPageContainer>
    );
  if (scope.kind === "environment" && connectedEnvironments.length === 0) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          {translateWebSource(uiLocale, "Reconnect")} {scope.label}{" "}
          {translateWebSource(uiLocale, "to change its settings.")}
        </p>
      </SettingsPageContainer>
    );
  }
  return children;
}

function SettingsContentLayout() {
  const { locale } = useI18n();
  const contentArea = workspaceAreaProps(
    "settings",
    1,
    translateWebSource(locale, "Settings content"),
  );
  const location = useLocation();
  const { search, environment } = useSettingsScope();
  const contentScopeKey =
    location.pathname === "/settings/diagnostics" || location.pathname === "/settings/providers"
      ? environment?.environmentId
      : JSON.stringify(search);
  const [restoreSignal, setRestoreSignal] = useState(0);

  const contentFrame = useRef<HTMLDivElement>(null);
  useSurfaceArrival(location.pathname, contentFrame);
  const back = useBackFromSettings();
  const titlebarHeight = useNativeTitlebarHeight();
  return (
    <section
      data-settings-page=""
      style={{ "--settings-native-inset": titlebarHeight + "px" } as CSSProperties}
      aria-label={translateWebSource(locale, "Settings")}
      className="relative flex h-dvh min-h-0 w-full min-w-0 overflow-hidden bg-sidebar"
    >
      {titlebarHeight > 0 && (
        <div
          aria-hidden="true"
          style={{ height: titlebarHeight }}
          className="pointer-events-none absolute inset-x-0 top-0 [-webkit-app-region:drag]"
        />
      )}
      <div className="relative z-10 flex min-h-0 shrink-0 flex-col [-webkit-app-region:no-drag] max-md:pt-(--settings-native-inset)">
        <SettingsSidebarNav pathname={location.pathname} onBack={back} />
      </div>
      <main
        {...contentArea}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background md:my-1 md:me-1 md:rounded-2xl md:border md:border-border/75"
      >
        <header className="settings-page-frame relative shrink-0 pt-2 max-md:mt-(--settings-native-inset) md:pt-6">
          <div className="text-xs text-muted-foreground">
            <SettingsBreadcrumb pathname={location.pathname} />
          </div>
          <div className="flex min-h-[var(--workspace-topbar-height)] flex-wrap items-center gap-x-3 gap-y-1 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]">
            <SettingsPageHeading pathname={location.pathname} />
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SettingsScopeSentence />
              {location.pathname === "/settings/general" ? (
                <RestoreDeviceDefaultsButton
                  onRestored={() => setRestoreSignal((value) => value + 1)}
                />
              ) : null}
            </div>
          </div>
          <SettingsSectionTabs pathname={location.pathname} />
        </header>
        <div
          ref={contentFrame}
          key={`${contentScopeKey}:${restoreSignal}`}
          className="flex min-h-0 flex-1 flex-col"
        >
          <SettingsScopeBoundary pathname={location.pathname}>
            <Outlet />
          </SettingsScopeBoundary>
        </div>
      </main>
    </section>
  );
}

function SettingsRouteLayout() {
  const rawSearch = Route.useSearch();
  const navigate = Route.useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { view } = useSearch({ strict: false });
  const viewingMemoryFiles = pathname === "/settings/memory" && view === "documents";
  const environmentWide =
    viewingMemoryFiles ||
    (pathname === "/settings/core" && view === "defaults") ||
    pathname === "/settings/models" ||
    pathname === "/settings/providers";
  return (
    <SettingsScopeProvider
      search={rawSearch}
      environmentWide={environmentWide}
      singleEnvironment={
        viewingMemoryFiles ||
        pathname === "/settings/core" ||
        pathname === "/settings/models" ||
        pathname === "/settings/providers" ||
        pathname === "/settings/secrets" ||
        SETTINGS_RESOURCE_PATHS.has(pathname)
      }
      deviceOnly={SETTINGS_DEVICE_ONLY_PATHS.has(pathname)}
      onChange={(next) => {
        // Send every axis so retain middleware recognizes "all" as an explicit target.
        void navigate({
          to: pathname,
          search: () => ({
            ...(view ? { view } : {}),
            project:
              environmentWide && next.machine === rawSearch.machine
                ? rawSearch.project
                : next.project,
            machine: next.machine,
            checkout: next.checkout,
          }),
          hash: "",
          resetScroll: false,
        });
      }}
    >
      <SettingsContentLayout />
    </SettingsScopeProvider>
  );
}

export const Route = createFileRoute("/_chat/settings")({
  validateSearch: validateSettingsRouteSearch,
  search: { middlewares: [retainSettingsScope] },
  beforeLoad: async ({ location }) => {
    if (location.pathname === "/settings") {
      throw redirect({ to: "/settings/general", replace: true });
    }
    const moved = movedSettingsPath(location.pathname, location.hash);
    if (moved) throw redirect({ to: moved, search: true, hash: true, replace: true });
  },
  component: SettingsRouteLayout,
});
