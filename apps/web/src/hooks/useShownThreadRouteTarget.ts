import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useMatches } from "@tanstack/react-router";
import { useState } from "react";

import {
  getAppModalReturnThreadTarget,
  isAppModalPage,
  isSettingsPage,
} from "../components/sidebar/mainAppLocation";
import type { ThreadRouteTarget } from "../threadRoutes";
import { useThreadRouteTarget } from "./useThreadRouteTarget";

function threadRouteTargetKey(target: ThreadRouteTarget | null) {
  if (!target) return null;
  return target.kind === "server" ? scopedThreadKey(target.threadRef) : target.draftId;
}

/** Only Usage keeps a workspace thread mounted underneath it. */
export function useShownThreadRouteTarget() {
  const routeTarget = useThreadRouteTarget();
  // Read matches, not location, so this agrees with the params useThreadRouteTarget reads.
  const surface = useMatches({
    select: (matches) => {
      const path = matches.at(-1)?.pathname ?? "";
      return isAppModalPage(path) ? "modal" : isSettingsPage(path) ? "settings" : "workspace";
    },
  });
  const modalOpen = surface === "modal";
  const [backgroundTarget, setBackgroundTarget] = useState(() =>
    surface !== "workspace" ? getAppModalReturnThreadTarget() : routeTarget,
  );
  if (
    surface === "workspace" &&
    threadRouteTargetKey(backgroundTarget) !== threadRouteTargetKey(routeTarget)
  ) {
    setBackgroundTarget(routeTarget);
  }
  return { shownTarget: modalOpen ? backgroundTarget : routeTarget, modalOpen };
}
