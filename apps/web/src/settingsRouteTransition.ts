import type { AnyRouter } from "@tanstack/react-router";
import { isSettingsPage } from "./components/sidebar/mainAppLocation";
import { getClientSettings } from "./hooks/useSettings";

/** Let the router own the commit (including history Back/Forward). On older
 * engines an untyped router transition would snapshot every URL, so opt out. */
export function settingsRouteTransition(): NonNullable<
  AnyRouter["options"]["defaultViewTransition"]
> {
  if (
    typeof document === "undefined" ||
    typeof document.startViewTransition !== "function" ||
    !globalThis.CSS?.supports("selector(:active-view-transition-type(core-settings-open))")
  )
    return false;
  return {
    types: ({ fromLocation, toLocation, pathChanged }) => {
      if (!fromLocation || !pathChanged) return false;
      const opening = isSettingsPage(toLocation.pathname);
      if (opening === isSettingsPage(fromLocation.pathname)) return false;
      const durationMs = getClientSettings().panelAnimationDurationMs;
      if (!durationMs || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
        return false;
      document.documentElement.style.setProperty(
        "--settings-transition-duration",
        `${durationMs}ms`,
      );
      // A quick Back can replace the opening snapshot before Chromium marks it ready.
      // The router owns the transition but doesn't observe this expected cancellation.
      const prior = document.activeViewTransition;
      if (prior?.types.has("core-settings-open") || prior?.types.has("core-settings-close")) {
        void prior.ready.catch((error: unknown) => {
          if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
        });
      }
      return [opening ? "core-settings-open" : "core-settings-close"];
    },
  };
}
