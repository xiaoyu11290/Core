import { createRouter, RouterHistory } from "@tanstack/react-router";

import { settingsRouteTransition } from "./settingsRouteTransition";
import { routeTree } from "./routeTree.gen";

export function getRouter(history: RouterHistory) {
  return createRouter({
    routeTree,
    history,
    context: {},
    defaultViewTransition: settingsRouteTransition(),
    defaultPreload: "intent",
  });
}

export type AppRouter = ReturnType<typeof getRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
