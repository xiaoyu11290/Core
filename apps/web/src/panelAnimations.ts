import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createStore } from "zustand";
import { type PanelAnimationDurationMs } from "@t3tools/contracts/settings";

import { useMediaQuery } from "./hooks/useMediaQuery";
import { useClientSettings } from "./hooks/useSettings";

const PanelAnimationSuppressionContext = createContext(false);

export const PanelAnimationSuppressionProvider = PanelAnimationSuppressionContext.Provider;

export function usePanelNavigationSuppression(navigationKey: string): boolean {
  const [paintedNavigationKey, setPaintedNavigationKey] = useState<string | null>(null);
  const suppressed = paintedNavigationKey !== navigationKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Wait two browser frames so the new route paints before panel animations are re-enabled; cancel the frames on change or unmount.
  useEffect(() => {
    if (!suppressed) return;
    let releaseFrame = 0;
    const paintFrame = window.requestAnimationFrame(() => {
      releaseFrame = window.requestAnimationFrame(() => setPaintedNavigationKey(navigationKey));
    });
    return () => {
      window.cancelAnimationFrame(paintFrame);
      window.cancelAnimationFrame(releaseFrame);
    };
  }, [navigationKey, suppressed]);

  return suppressed;
}

export function usePanelAnimationSettings(): {
  active: boolean;
  durationMs: PanelAnimationDurationMs;
} {
  const durationMs = useClientSettings((settings) => settings.panelAnimationDurationMs);
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const suppressed = useContext(PanelAnimationSuppressionContext);
  return { active: durationMs > 0 && !prefersReducedMotion && !suppressed, durationMs };
}

const noSnapshot = () => null;

export function usePanelPresence<T>(
  open: boolean,
  value: T | null,
  animated: boolean,
  scopeKey: string | null,
  durationMs: PanelAnimationDurationMs,
): { present: boolean; value: T | null } {
  // Retain only the last *committed* open value. Payloads often contain freshly
  // constructed objects; setting state every time one changed made opening a
  // document redraw its own parent indefinitely.
  type Snapshot = { scopeKey: string | null; value: T | null };
  const [cache] = useState(() => createStore<Snapshot | null>(() => null));
  // The live surface renders its props directly. Subscribe to the saved payload
  // only when closed; capturing a fresh object never asks the open view to rerender.
  const snapshot = useSyncExternalStore(
    cache.subscribe,
    open ? noSnapshot : cache.getState,
    noSnapshot,
  );
  const closing = !open && animated && snapshot !== null && snapshot.scopeKey === scopeKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the per-surface exit cache with the last committed live DOM before a subsequent close
  useLayoutEffect(() => {
    if (open) cache.setState({ scopeKey, value }, true);
    else if (!closing) cache.setState(null, true);
  }, [cache, open, scopeKey, value, closing]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire the committed exit snapshot, canceling immediately when the panel reopens or changes scope
  useEffect(() => {
    if (!closing) return;
    const timeout = window.setTimeout(() => cache.setState(null, true), durationMs);
    return () => window.clearTimeout(timeout);
  }, [cache, closing, durationMs]);

  return { present: open || closing, value: open ? value : closing ? snapshot.value : null };
}

/** Signal only a committed content change. Shell geometry, scroll, and editors
 * stay in place; no snapshot of the old thread is ever displayed. */
export function useSurfaceArrival(
  scope: string | null,
  frame: React.RefObject<HTMLElement | null>,
  selector?: string,
) {
  const previous = useRef<string | null>(null);
  const duration = useClientSettings((settings) => settings.panelAnimationDurationMs);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animate the committed incoming content element and cancel its browser animation on a subsequent route change
  useLayoutEffect(() => {
    if (scope === null) return;
    const changed = previous.current !== null && previous.current !== scope;
    previous.current = scope;
    if (!changed || !duration || reduced || !frame.current) return;
    const target = selector ? frame.current.querySelector<HTMLElement>(selector) : frame.current;
    const animation = target?.animate([{ opacity: 0.72 }, { opacity: 1 }], {
      duration,
      easing: "ease-out",
    });
    return () => animation?.cancel();
  }, [scope, frame, selector, duration, reduced]);
}
