import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  settlePromise,
  squashAtomCommandFailure,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import { readWebI18n } from "../i18n/readWebI18n";
import { readLocalApi } from "../localApi";
import { toastManager, stackedThreadToast } from "../components/ui/toast";
import { useClientSettings } from "./useSettings";
import { formatThreadActionError, type useThreadActions } from "./useThreadActions";
import { useStableCallback } from "./useStableCallback";

export function useArchiveThreadWithConfirmation(
  archiveThread: ReturnType<typeof useThreadActions>["archiveThread"],
) {
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  return useStableCallback(
    async (threadRef: ScopedThreadRef, title: string, onArchived?: () => void) => {
      const { t } = readWebI18n();
      const api = readLocalApi();
      if (!api) return;
      if (confirmThreadArchive) {
        const confirmed = await settlePromise(() =>
          api.dialogs.confirm(t("sidebar.confirmArchiveThread", { title })),
        );
        if (confirmed._tag === "Failure" || !confirmed.value) return;
      }
      let didArchive = false;
      const result = await archiveThread(threadRef, {
        keepProjectOpen: Boolean(onArchived),
        onArchived: () => {
          didArchive = true;
          onArchived?.();
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        const { locale, t } = readWebI18n();
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: didArchive ? t("sidebar.archiveNavigationFailed") : t("sidebar.archiveFailed"),
            description: formatThreadActionError(error, locale, t("common.error")),
          }),
        );
        return;
      }
    },
  );
}
