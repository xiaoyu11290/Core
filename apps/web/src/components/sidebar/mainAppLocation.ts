import { useNavigate, useRouter, type AnyRouter } from "@tanstack/react-router";

import { GUEST_PAGE_PATH } from "../../guestPage";
import { withoutAssistantCitationHash } from "../../lib/assistantCitationNavigation";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../../threadRoutes";
import { isElectron } from "../../env";

export function isSettingsPage(pathname: string) {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

export function isAppModalPage(pathname: string) {
  return pathname === "/usage";
}

export function isSidebarUtilityPage(pathname: string) {
  return pathname.startsWith("/projects/") || pathname === "/pull-requests";
}

// Pages the root route always renders without the app shell, so they are never
// a page to return to. Other paths seen before auth or on a prompt-link landing
// are still recorded; they are real app URLs, so returning to one is harmless.
const SHELL_LESS_PATHS = new Set(["/pair", "/connect", "/connect-agent", GUEST_PAGE_PATH]);

interface SettingsOrigin {
  href: string;
  index: number | null;
}

function settingsEntryOrigin(key: string, previous: SettingsOrigin | null) {
  const storageKey = "core.settings.origin." + key;
  try {
    const stored = window.sessionStorage.getItem(storageKey);
    if (stored) {
      const value: unknown = JSON.parse(stored);
      if (Array.isArray(value)) {
        const [href, index] = value;
        if (
          typeof href === "string" &&
          /^\/(?![/\\])/u.test(href) &&
          (index === null ||
            (typeof index === "number" && Number.isSafeInteger(index) && index >= 0))
        ) {
          return { href, index };
        }
      }
    }
    if (previous)
      window.sessionStorage.setItem(storageKey, JSON.stringify([previous.href, previous.index]));
  } catch {
    // Private browsing may restrict session storage; navigation still has its in-memory origin.
  }
  return previous;
}

let settingsOrigin: SettingsOrigin | null = null;
let mainAppHref: string | null = null;
let appModalReturnHref: string | null = null;
let appModalReturnHistoryIndex: number | null = null;
let appModalReturnThreadTarget: ThreadRouteTarget | null = null;
let initialHistoryIndex = 0;

/** Remembers where Settings, Usage, and the utility pages lead back to. */
export function startMainAppLocationTracking(router: AnyRouter): () => void {
  initialHistoryIndex = router.state.location.state.__TSR_index;
  const settingsEntries = new Map<string, SettingsOrigin>();
  settingsOrigin = null;
  mainAppHref = null;
  appModalReturnHref = null;
  appModalReturnHistoryIndex = null;
  appModalReturnThreadTarget = null;
  const record = () => {
    const { pathname, state } = router.state.location;
    if (isSettingsPage(pathname)) {
      const key = state.__TSR_key ?? state.key;
      if (key) {
        settingsOrigin = settingsEntries.get(key) ?? settingsEntryOrigin(key, settingsOrigin);
        if (settingsOrigin) settingsEntries.set(key, settingsOrigin);
      }
      return;
    }
    if (isAppModalPage(pathname) || SHELL_LESS_PATHS.has(pathname)) return;
    const href = withoutAssistantCitationHash(router.state.location.href);
    appModalReturnHref = href;
    // Only an entry that is exactly the return location can be stepped back to.
    appModalReturnHistoryIndex =
      href === router.state.location.href ? router.state.location.state.__TSR_index : null;
    appModalReturnThreadTarget = resolveThreadRouteTarget(
      router.state.matches.at(-1)?.params ?? {},
    );
    settingsOrigin = { href, index: appModalReturnHistoryIndex };
    if (!isSidebarUtilityPage(pathname)) mainAppHref = href;
  };
  record();
  const before = router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
    if (
      !fromLocation ||
      !isSettingsPage(fromLocation.pathname) ||
      isSettingsPage(toLocation.pathname)
    )
      return;
    // Commit blur-saved fields even on browser Back, which unmounts without moving focus.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[data-settings-page]")) active.blur();
  });
  const resolved = router.subscribe("onResolved", record);
  return () => {
    before();
    resolved();
  };
}

/** The workspace thread shown behind Usage. */
export function getAppModalReturnThreadTarget() {
  return appModalReturnThreadTarget;
}

export function useNavigateToMainApp() {
  const navigate = useNavigate();
  return () => navigate({ href: mainAppHref ?? "/" });
}

export function useBackFromSettings() {
  const router = useRouter();
  return () => {
    const origin = settingsOrigin;
    const index = router.state.location.state.__TSR_index;
    if (
      !isElectron &&
      origin?.index != null &&
      origin.index >= initialHistoryIndex &&
      origin.index < index
    ) {
      router.history.go(origin.index - index);
      return;
    }
    void router.navigate({ href: origin?.href ?? "/", replace: true });
  };
}

/** Leaves Usage for the page that opened it. */
export function useCloseAppModal() {
  const navigate = useNavigate();
  const router = useRouter();
  return () => {
    const href = appModalReturnHref ?? mainAppHref ?? "/";
    const returnIndex = appModalReturnHistoryIndex ?? 0;
    const steps = router.state.location.state.__TSR_index - returnIndex;
    // Stepping back past this document's first entry reloads the page. Written as a negated
    // comparison so a missing (NaN) history index also falls back to client navigation.
    if (!(returnIndex > initialHistoryIndex && steps > 0)) return navigate({ href, replace: true });
    // Go back to the entry before the return page and push it again: only a push drops the
    // modal's entries from forward history, and reusing the old entry avoids a duplicate stop.
    const unsubscribe = router.history.subscribe(() => {
      unsubscribe();
      void navigate({ href });
    });
    router.history.go(-(steps + 1));
  };
}
