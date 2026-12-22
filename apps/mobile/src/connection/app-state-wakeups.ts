import type { Wakeups } from "@t3tools/client-runtime/connection";

// A recovered Wi-Fi path can have a new IP even though the interface type is unchanged.
export function makeNetworkPathTracker() {
  let previous: string | undefined;
  let disconnected = false;
  return (state: { isConnected?: boolean; type?: string }) => {
    if (state.isConnected === false) disconnected = true;
    if (!state.isConnected) return false;
    const changed =
      disconnected ||
      (previous !== undefined && state.type !== undefined && state.type !== previous);
    previous = state.type ?? previous;
    disconnected = false;
    return changed;
  };
}

const MOBILE_LONG_BACKGROUND_AFTER_MS = 10_000;

export type MobileApplicationActiveWakeup = Extract<
  Wakeups.ConnectionWakeup,
  "application-active-probe" | "application-active-long"
>;

export function mobileApplicationActiveWakeup(
  backgroundedAtMs: number | null,
  activeAtMs: number,
): MobileApplicationActiveWakeup {
  return backgroundedAtMs !== null &&
    activeAtMs - backgroundedAtMs >= MOBILE_LONG_BACKGROUND_AFTER_MS
    ? "application-active-long"
    : "application-active-probe";
}
