import { lazyRouteComponent } from "@tanstack/react-router";

// The router's prefetch and the persistent draft/server view must share one import and identity.
export const LazyThreadRouteView = lazyRouteComponent(
  () => import("./ThreadRouteView"),
  "ThreadRouteView",
);
