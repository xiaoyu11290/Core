import Constants from "expo-constants";

// Importing Expo Observe initializes Android metrics before configure() can disable them.
const observe = Constants.expoConfig?.extra?.eas?.projectId
  ? (require("expo-observe") as typeof import("expo-observe")).Observe
  : null;

export const crashReportingAvailable = false;

export async function setCrashReportsEnabled(_enabled: boolean) {
  observe?.configure({ dispatchingEnabled: false });
}

export function reportRenderError(error: unknown) {
  observe?.reportError(error);
}

void setCrashReportsEnabled(false);
