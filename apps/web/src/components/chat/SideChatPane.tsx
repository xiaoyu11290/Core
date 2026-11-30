import { FinishWorkerPlanButton } from "./FinishWorkerPlanButton";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import { translateWebSource } from "~/i18n/messages";
import { useI18n } from "~/i18n/WebI18nContext";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { resolveLatestMergeBackRun } from "@t3tools/client-runtime/state/thread-workflows";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { Trash2Icon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { ComposerHandleContext } from "../../composerHandleContext";
import { useClientSettings } from "../../hooks/useSettings";
import { releaseComposerDraftUploads } from "../../lib/composerDraftUploads";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { readLocalApi } from "../../localApi";
import { hostRightPanel, useRightPanelStore } from "../../rightPanelStore";
import {
  useQuietThreadProjection,
  useQuietThreadShell,
  useThreadStatus,
} from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatView from "../ChatView";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { BackgroundThreadContext } from "./backgroundThread";

/** A side chat tab: its title, Bring back, Delete and Close, over the side chat's own chat. */
export default function SideChatPane(props: {
  readonly parentRef: ScopedThreadRef;
  readonly environmentId?: ScopedThreadRef["environmentId"];
  readonly threadId: ThreadId;
  readonly projectDiscussion?: boolean;
  readonly parentPanel: SideChatParentPanel;
  readonly onClose: () => void;
}) {
  const { locale: incrementalLocale, t } = useI18n();
  const { parentRef, threadId } = props;
  const environmentId = props.environmentId ?? parentRef.environmentId;
  const threadRef = scopeThreadRef(environmentId, threadId);
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const threadShell = useQuietThreadShell(threadRef);
  const shell = threadShell ?? projection?.thread ?? null;
  const status = useThreadStatus(threadRef);
  const parent = useQuietThreadShell(parentRef);
  const host = useAtomValue(serverEnvironment.configValueAtom(parentRef.environmentId));
  const config = shell && host?.settings.projectCoordinators?.[shell.projectId];
  const projectPane =
    props.projectDiscussion ||
    !!(
      config?.enabled &&
      config.rootThreadId === parentRef.threadId &&
      parent?.projectId === shell?.projectId
    );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ordinary side chats borrow the host panel while project workers own their workspace
  useEffect(
    () =>
      projectPane ? undefined : hostRightPanel(scopeThreadRef(environmentId, threadId), parentRef),
    [projectPane, environmentId, threadId, parentRef],
  );
  const canOperate = useEnvironmentScope(parentRef.environmentId, AuthOrchestrationOperateScope);
  const mergeBack = useAtomCommand(threadEnvironment.mergeBack, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const [bringingBack, setBringingBack] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const mergeRun = projection ? resolveLatestMergeBackRun(projection) : null;
  // A pending merge-back would fail the main thread's queued message, so the server refuses it.
  const bringBackBlockedReason = !canOperate
    ? translateWebSource(incrementalLocale, "This connection cannot change threads.")
    : threadRuntimeIsActive(parent?.runtime)
      ? translateWebSource(incrementalLocale, "Available when the main thread is idle.")
      : mergeRun === null
        ? translateWebSource(incrementalLocale, "Available after a finished reply.")
        : null;

  const bringBack = async () => {
    if (bringBackBlockedReason !== null || mergeRun === null || bringingBack) return;
    setBringingBack(true);
    const result = await mergeBack({
      environmentId: parentRef.environmentId,
      input: { sourceThreadId: threadId, targetThreadId: parentRef.threadId, runId: mergeRun.id },
    });
    setBringingBack(false);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: translateWebSource(incrementalLocale, "Brought back"),
        description: translateWebSource(
          incrementalLocale,
          "The main thread gets this side chat with your next message there.",
        ),
      });
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: translateWebSource(incrementalLocale, "Could not bring back the side chat"),
        ...(error instanceof Error ? { description: error.message } : {}),
      });
    }
  };

  const deleteSideChat = async () => {
    if (!canOperate || shell === null || deleting) return;
    if (confirmThreadDelete) {
      const api = readLocalApi();
      if (!api) return;
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(
          [
            t("sideChat.deleteConfirmation", { title: shell.title }),
            translateWebSource(
              incrementalLocale,
              "This permanently clears its conversation history.",
            ),
          ].join("\n"),
          { variant: "destructive" },
        ),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    setDeleting(true);
    const result = await deleteThread({
      environmentId: parentRef.environmentId,
      input: { threadId },
    });
    setDeleting(false);
    if (result._tag === "Success") {
      releaseComposerDraftUploads(threadRef);
      useComposerDraftStore.getState().clearDraftThread(threadRef);
      useRightPanelStore.getState().closeSurface(parentRef, `side-chat:${threadId}`);
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: translateWebSource(incrementalLocale, "Could not delete the side chat"),
        ...(error instanceof Error ? { description: error.message } : {}),
      });
    }
  };

  return (
    <div data-side-chat-pane={threadId} className="flex h-full min-h-0 flex-col">
      {projectPane &&
        shell?.interactionMode === "plan" &&
        (threadShell?.hasActionableProposedPlan ??
          projection?.plans.some(
            (plan) => plan.kind === "proposed_plan" && plan.status === "active",
          )) &&
        !threadRuntimeIsActive(threadShell?.runtime) &&
        !shell.archivedAt && (
          <div className="flex justify-end border-b border-border px-2 py-1">
            <FinishWorkerPlanButton threadRef={threadRef} />
          </div>
        )}
      {!projectPane && (
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-3">
          <span className="min-w-0 flex-1 truncate text-xs font-medium">
            {shell?.title ?? translateWebSource(incrementalLocale, "Side chat")}
          </span>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  aria-disabled={bringBackBlockedReason !== null || bringingBack || undefined}
                  onClick={() => void bringBack()}
                >
                  {translateWebSource(incrementalLocale, "Bring back")}
                </Button>
              }
            />
            <TooltipPopup side="bottom">
              {bringBackBlockedReason ??
                translateWebSource(
                  incrementalLocale,
                  "Adds this side chat to the main thread's next message.",
                )}
            </TooltipPopup>
          </Tooltip>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={translateWebSource(incrementalLocale, "Delete side chat")}
            disabled={!canOperate || shell === null || deleting}
            onClick={() => void deleteSideChat()}
          >
            <Trash2Icon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={translateWebSource(incrementalLocale, "Close side chat")}
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
        </div>
      )}
      {status === "deleted" || shell === null ? (
        status === "deleted" ? (
          <p className="p-3 text-xs text-muted-foreground">
            {translateWebSource(incrementalLocale, "This side chat was deleted.")}
          </p>
        ) : null
      ) : (
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <ChatView
              environmentId={environmentId}
              threadId={threadId}
              routeKind="server"
              embedded={projectPane ? "project" : props.parentPanel}
            />
          </ComposerHandleContext>
        </BackgroundThreadContext>
      )}
    </div>
  );
}
