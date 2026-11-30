import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useState } from "react";

import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";

export function FinishWorkerPlanButton({ threadRef }: { threadRef: ScopedThreadRef }) {
  const { locale } = useI18n();
  const writable = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const changeMode = useOrchestrationCommand(threadEnvironment.setInteractionMode);
  const [pending, setPending] = useState(false);
  if (!writable) return null;
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      className="relative z-10 shrink-0"
      disabled={pending}
      title={translateWebSource(
        locale,
        "Keep the proposal and end Plan mode without starting work",
      )}
      onClick={async () => {
        if (pending) return;
        setPending(true);
        await changeMode({
          environmentId: threadRef.environmentId,
          input: {
            threadId: threadRef.threadId,
            interactionMode: "default",
            dismissProposedPlans: true,
            createdAt: new Date().toISOString(),
          },
        }).finally(() => setPending(false));
      }}
    >
      {translateWebSource(locale, "Keep plan only")}
    </Button>
  );
}
