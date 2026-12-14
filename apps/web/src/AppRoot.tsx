import { useLayoutEffect } from "react";
import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { getDocumentActivity, subscribeDocumentActivity } from "./lib/documentActivity";
import { RouterProvider } from "@tanstack/react-router";

import { ElectronBrowserHost } from "./browser/ElectronBrowserHost";
import { TooltipProvider } from "./components/ui/tooltip";
import { QuitHoldOverlay } from "./components/QuitHoldOverlay";
import { WebI18nProvider } from "./i18n/WebI18nProvider";
import { I18nProvider } from "./i18n/I18nProvider";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";
import type { AppRouter } from "./router";

// Update CSS once per window. Individual indicators need no settings subscriptions.
function syncMotionPreferences() {
  const root = document.documentElement;
  const applyMode = () => {
    const mode = getClientSettings().motionMode;
    if (root.dataset.motionMode !== mode) root.dataset.motionMode = mode;
  };
  const applyVisibility = () => {
    root.toggleAttribute("data-motion-paused", !getDocumentActivity().visible);
  };
  const stopSettings = subscribeClientSettings(applyMode);
  const stopActivity = subscribeDocumentActivity(applyVisibility);
  applyMode();
  applyVisibility();
  return () => {
    stopSettings();
    stopActivity();
    delete root.dataset.motionMode;
    root.removeAttribute("data-motion-paused");
  };
}

// Keep webviews outside the router but inside its atom registry so route changes preserve them.
export function AppRoot({ router }: { readonly router: AppRouter }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the document motion attributes with settings and page visibility until this window unmounts.
  useLayoutEffect(syncMotionPreferences, []);
  return (
    <I18nProvider>
      <AppAtomRegistryProvider>
        <WebI18nProvider>
          <TooltipProvider>
            <RouterProvider router={router} />
          </TooltipProvider>
          <ElectronBrowserHost />
          <QuitHoldOverlay />
        </WebI18nProvider>
      </AppAtomRegistryProvider>
    </I18nProvider>
  );
}
