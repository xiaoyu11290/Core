import { useI18n } from "~/i18n/WebI18nContext";
import { translateChatSource } from "~/i18n/chatSourceMessages";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { fullAccessOverrideExplanation } from "@t3tools/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";
import { useEnvironmentScope } from "../../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { RuntimeApprovalCard } from "./RuntimeApprovalCard";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";

function ChildApproval({ entry }: { entry: ChildThreadApproval }) {
  const { locale } = useI18n();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | { readonly code: "submitFailed" } | null>(null);
  const { approval } = entry;
  return (
    <RuntimeApprovalCard approval={approval} source={entry.title}>
      {approval.responseCapability !== "live" ? (
        <p className="mt-2 text-warning">
          {translateChatSource(
            locale,
            "Provider process is gone. Interrupt or restart the child thread to respond.",
          )}
        </p>
      ) : null}
      {approval.fullAccessOverride ? (
        <p className="mt-2 text-muted-foreground">
          {translateChatSource(locale, fullAccessOverrideExplanation(approval.fullAccessOverride))}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <ComposerPendingApprovalActions
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (!canRespond || responding) return;
            setResponding(true);
            setError(null);
            const result = await respond({
              environmentId: entry.thread.environmentId,
              input: { threadId: entry.thread.threadId, requestId, decision },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const failure = squashAtomCommandFailure(result);
              setError(failure instanceof Error ? failure.message : { code: "submitFailed" });
            }
            setResponding(false);
            return result;
          }}
        />
      </div>
      {error !== null ? (
        <p role="alert" className="mt-2 text-destructive">
          {typeof error === "string"
            ? error
            : translateChatSource(locale, "Failed to submit approval decision.")}
        </p>
      ) : null}
    </RuntimeApprovalCard>
  );
}

export function ChildThreadApprovals({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  if (approvals.length === 0) return null;
  return (
    <div className="mb-2 flex max-h-[clamp(20rem,50dvh,26rem)] min-w-0 flex-col gap-1 overflow-auto overscroll-contain [scrollbar-width:thin]">
      {approvals.map((entry) => (
        <ChildApproval
          key={JSON.stringify([
            entry.thread.environmentId,
            entry.thread.threadId,
            entry.approval.requestId,
          ])}
          entry={entry}
        />
      ))}
    </div>
  );
}
