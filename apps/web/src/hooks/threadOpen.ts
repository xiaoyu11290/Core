import type { AnyRouter } from "@tanstack/react-router";

type Request = { automatic: boolean; current: () => boolean };
const requests = new WeakMap<AnyRouter, Request>();

// Landing, project opens and draft creation all await different data before navigating.
export function createThreadOpener<Args extends unknown[], Result>(
  router: AnyRouter,
  open: (current: () => boolean, ...args: Args) => Promise<Result | null>,
  automatic = false,
) {
  return async (...args: Args) => {
    const previous = requests.get(router);
    if (automatic && previous && !previous.automatic && previous.current()) return null;
    // Returning to the same URL is a new visit.
    const origin = router.state.location;
    const href = origin.href;
    const current = (): boolean =>
      requests.get(router) === request && router.state.location === origin && origin.href === href;
    const request = { automatic, current };
    requests.set(router, request);
    try {
      return await open(current, ...args);
    } finally {
      if (requests.get(router) === request) requests.delete(router);
    }
  };
}
