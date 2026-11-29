import { readWebI18n } from "../i18n/readWebI18n";
import { useI18n } from "../i18n/WebI18nContext";
import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { ArrowRightIcon } from "lucide-react";

import {
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateReleaseUrl,
} from "./desktopUpdate.logic";
import { toastManager } from "./ui/toast";

type DesktopUpdateShell = Pick<DesktopBridge, "openExternal">;

export async function openDesktopUpdateReleaseNotes(
  shell: DesktopUpdateShell | undefined,
  releaseUrl: string,
): Promise<void> {
  try {
    if (shell && (await shell.openExternal(releaseUrl))) return;
  } catch {}
  const { t } = readWebI18n();
  toastManager.add({ type: "error", title: t("desktopUpdate.openNotesError") });
}

function ReleaseNotesLink({
  shell,
  releaseUrl,
}: {
  shell: DesktopUpdateShell;
  releaseUrl: string;
}) {
  const { t } = useI18n();
  return (
    <button
      className="ml-2 inline cursor-pointer text-muted-foreground underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground"
      onClick={() => {
        void openDesktopUpdateReleaseNotes(shell, releaseUrl);
      }}
      type="button"
    >
      {t("desktopUpdate.readMore")}
      <ArrowRightIcon
        aria-hidden
        className="ml-1 inline size-3 -rotate-45 align-[-0.125em]"
        strokeWidth={2.25}
      />
    </button>
  );
}

export function announceDesktopUpdate(channel: string, version: string) {
  const key = "core:desktop-update-notice:" + channel;
  if (readLocalStorageValue(key, "", Schema.String) === version) return;
  writeLocalStorageValue(key, version, "", Schema.String);
  const { t } = readWebI18n();
  const releaseUrl = getDesktopUpdateReleaseUrl(version);
  const shell = window.desktopBridge;
  toastManager.add({
    type: "info",
    title: t("desktopUpdate.readyDownload", { version }),
    description:
      shell && releaseUrl ? <ReleaseNotesLink shell={shell} releaseUrl={releaseUrl} /> : undefined,
  });
}

export function showDesktopUpdateDownloadedToast(
  shell: DesktopUpdateShell,
  state: DesktopUpdateState,
): void {
  const { t } = readWebI18n();
  const releaseUrl = getDesktopUpdateReleaseUrl(getDesktopUpdateDownloadedVersion(state));
  toastManager.add({
    type: "success",
    title: t("desktopUpdate.downloadedTitle"),
    description: (
      <>
        {t("desktopUpdate.installFromButton")}
        {releaseUrl ? <ReleaseNotesLink releaseUrl={releaseUrl} shell={shell} /> : null}
      </>
    ),
  });
}
