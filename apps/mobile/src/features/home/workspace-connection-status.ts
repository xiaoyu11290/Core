import { formatMobileMessage } from "../../i18n/mobileDisplayStrings";
import { localizeMobileString, MOBILE_LOCALE, type MobileLocale } from "../../i18n/mobileStrings";
import type { WorkspaceState } from "../../state/workspaceModel";

export interface WorkspaceConnectionStatusPresentation {
  readonly label: string;
  readonly showsProgress: boolean;
}

function shouldShowWorkspaceConnectionStatus(state: WorkspaceState): boolean {
  if (state.networkStatus === "offline") return true;
  if (state.hasReadyEnvironment) return state.hasSyncingConnectedEnvironment;
  return (
    state.connectionError !== null ||
    state.hasConnectingEnvironment ||
    state.hasPendingShellSnapshot ||
    (state.hasLoadedShellSnapshot && !state.hasReadyEnvironment)
  );
}

function workspaceConnectionStatusLabel(state: WorkspaceState, locale: MobileLocale): string {
  if (state.networkStatus === "offline") return localizeMobileString("You are offline", locale);
  const syncLabel = state.hasLoadedShellSnapshot ? "Syncing threads..." : "Loading threads...";
  if (state.hasReadyEnvironment && state.hasSyncingConnectedEnvironment) {
    return localizeMobileString(syncLabel, locale);
  }
  if (state.connectingEnvironments.length === 1) {
    return formatMobileMessage(
      "Reconnecting to {0}",
      [state.connectingEnvironments[0]!.environmentLabel],
      locale,
    );
  }
  if (state.connectingEnvironments.length > 1) {
    return formatMobileMessage(
      "Reconnecting {0} environments",
      [state.connectingEnvironments.length],
      locale,
    );
  }
  if (state.connectionError !== null) return localizeMobileString(state.connectionError, locale);
  return localizeMobileString(state.hasPendingShellSnapshot ? syncLabel : "Not connected", locale);
}

export function workspaceConnectionStatusPresentation(
  state: WorkspaceState,
  locale: MobileLocale = MOBILE_LOCALE,
): WorkspaceConnectionStatusPresentation | null {
  if (!shouldShowWorkspaceConnectionStatus(state)) return null;
  return {
    label: workspaceConnectionStatusLabel(state, locale),
    showsProgress:
      state.networkStatus !== "offline" &&
      (state.hasReadyEnvironment || state.connectionError === null) &&
      (state.connectingEnvironments.length > 0 || state.hasPendingShellSnapshot),
  };
}
