import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useState } from "react";

import { useI18n } from "~/i18n/WebI18nContext";
import { translateWebSource } from "~/i18n/messages";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { MenuItem } from "../ui/menu";
import { Button } from "../ui/button";

export function FinishWorkerPlanButton({
  threadRef,
  menuItem = false,
}: {
  threadRef: ScopedThreadRef;
  menuItem?: boolean;
}) {
  const { locale } = useI18n();
  const writable = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const changeMode = useOrchestrationCommand(threadEnvironment.setInteractionMode);
  const [pending, setPending] = useState(false);
  if (!writable) return null;
  const finishPlan = async () => {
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
  };
  const title = translateWebSource(
    locale,
    "Keep the proposal and end Plan mode without starting work",
  );
  const label = translateWebSource(locale, "Keep plan only");
  if (menuItem)
    return (
      <MenuItem disabled={pending} title={title} onClick={finishPlan}>
        {label}
      </MenuItem>
    );
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      className="relative z-10 shrink-0"
      disabled={pending}
      title={title}
      onClick={finishPlan}
    >
      {label}
    </Button>
  );
}
