import { lazy } from "react";

const loadView = () =>
  import("./ThreadRouteView").then(({ ThreadRouteView }) => ({ default: ThreadRouteView }));
let pending: ReturnType<typeof loadView> | undefined;

// Both draft and persisted views share the same Suspense resource, even on a cold direct link.
function loadThreadView() {
  return (pending ??= loadView());
}

export function preloadThreadRouteView() {
  // Render reports import failures to the error boundary. Prefetch alone must not reject unhandled.
  void loadThreadView().catch(() => {
    pending = undefined;
  });
}

export const LazyThreadRouteView = lazy(loadThreadView);
