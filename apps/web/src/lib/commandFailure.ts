import { readWebI18n } from "../i18n/readWebI18n";
import { translateWebSource } from "../i18n/messages";
import { stackedThreadToast, toastManager } from "../components/ui/toast";

export function reportCommandFailure(error: unknown) {
  const current = readWebI18n();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: translateWebSource(current.locale, "Unable to run command"),
      description: error instanceof Error ? error.message : current.t("chat.unexpectedError"),
    }),
  );
}
