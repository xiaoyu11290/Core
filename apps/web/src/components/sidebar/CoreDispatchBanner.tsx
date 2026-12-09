import { toServerClock } from "@t3tools/client-runtime/clock";
import { useNowSecond } from "~/hooks/useNowSecond";
import { useGT } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import {
  CoreProjectError,
  PROVIDER_DISPLAY_NAMES,
  type CoreDecision,
  type CoreProposal,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { GitBranchIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { projectModelName } from "../../deepSeekHarness";
import { useI18n } from "../../i18n/WebI18nContext";
import { useEnvironmentProviders } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { AnimatedHeight } from "../AnimatedHeight";
import { duplicateAccountMarkers } from "../chat/ProviderModelPicker.logic";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

const isCoreProjectError = Schema.is(CoreProjectError);
const proposalFeedbackMessages = {
  queued: "这个任务有新的用户消息正在排队，旧派单未执行。请先处理新消息，再重新分派。",
  changed: "派单等待期间收到更新的要求，旧派单未执行。请依据最新消息重新分派。",
  cancelConfirmed: "这张派单已确认，取消未生效。",
  cancelFailed: "这张派单已标记为失败，无需取消。",
} as const;

// The RPC exposes ordinary CoreProjectError messages. Never echo arbitrary server error text.
export function reportCoreDecisionFeedback(
  action: CoreDecision["action"],
  result: AtomCommandResult<unknown, unknown>,
  notify: (reason: keyof typeof proposalFeedbackMessages) => void,
) {
  if (result._tag !== "Failure") return;
  const error = squashAtomCommandFailure(result);
  if (!isCoreProjectError(error)) return;
  if (action === "cancel") {
    if (error.message === proposalFeedbackMessages.cancelConfirmed) notify("cancelConfirmed");
    if (error.message === proposalFeedbackMessages.cancelFailed) notify("cancelFailed");
    return;
  }
  if (action !== "accept" && action !== "choose") return;
  if (error.message === proposalFeedbackMessages.queued) notify("queued");
  if (error.message === proposalFeedbackMessages.changed) notify("changed");
}

function ProposalCountdown({
  deadline,
  environmentId,
  picker = false,
}: {
  deadline: number;
  environmentId: EnvironmentId;
  picker?: boolean;
}) {
  const gt = useGT();
  const now = toServerClock(environmentId, useNowSecond());
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  if (seconds === 0) return gt("Time is up. The recommended model is due to start.");
  return picker
    ? gt(
        "The countdown keeps running. Choose a model before it ends to start now; otherwise the recommended model starts automatically.",
      )
    : gt("The recommended model starts automatically in {seconds}s", { seconds });
}

function Proposal({
  environmentId,
  proposal,
}: {
  environmentId: EnvironmentId;
  proposal: CoreProposal;
}) {
  const gt = useGT();
  const { t, locale } = useI18n();
  const decide = useAtomCommand(serverEnvironment.coreDecision, { reportFailure: true });
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const pickerHelpId = useId();
  const { id, threadId, deadline } = proposal;
  const providers = useEnvironmentProviders().get(environmentId);
  const localProviders = new Map(providers?.map((p) => [p.instanceId, p] as const));
  const unknown = t("diagnostics.state.unknown");
  const accountNames = new Map<ProviderInstanceId, string>();
  // Only describe accounts already present in this proposal. A missing snapshot must not
  // turn its opaque routing ID into a user-facing label or a searchable account identifier.
  for (const { instanceId } of [proposal.recommendation, ...proposal.choices]) {
    if (accountNames.has(instanceId)) continue;
    const provider = localProviders.get(instanceId);
    const name = provider?.displayName?.trim();
    const driverName =
      provider && Object.hasOwn(PROVIDER_DISPLAY_NAMES, provider.driver)
        ? PROVIDER_DISPLAY_NAMES[provider.driver]
        : undefined;
    accountNames.set(instanceId, name && name !== instanceId ? name : (driverName ?? unknown));
  }
  const markers = duplicateAccountMarkers(
    [...accountNames].map(([instanceId, displayName]) => ({ instanceId, displayName })),
  );
  const recommendedMarker = markers.get(proposal.recommendation.instanceId);
  function label(selection: ModelSelection) {
    const advertised = localProviders
      .get(selection.instanceId)
      ?.models.find((m) => m.slug === selection.model)?.name;
    const name = projectModelName(selection.model, advertised);
    return [name, ...(selection.options ?? []).map((o) => String(o.value))].join(" · ");
  }
  const notifyShown = useEffectEvent(
    (env: EnvironmentId, proposalId: CoreProposal["id"], parent: ThreadId) =>
      void decide({
        environmentId: env,
        input: { id: proposalId, threadId: parent, action: "shown" },
      }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- document visibility tells the server when to start a proposal countdown
  useEffect(() => {
    const shown = () => {
      if (deadline === null && !document.hidden) notifyShown(environmentId, id, threadId);
    };
    shown();
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, [id, threadId, deadline, environmentId]);
  async function answer(action: "accept" | "cancel" | "choose", selection?: ModelSelection) {
    setPending(true);
    const result = await decide({
      environmentId,
      input: { threadId, id, action, ...(selection ? { selection } : {}) },
    }).finally(() => setPending(false));
    reportCoreDecisionFeedback(action, result, (reason) => {
      if (reason === "cancelConfirmed" || reason === "cancelFailed") {
        toastManager.add({
          type: "info",
          title:
            locale === "zh-CN"
              ? proposalFeedbackMessages[reason]
              : reason === "cancelConfirmed"
                ? gt("Already confirmed. The cancellation didn’t take effect.")
                : gt("This dispatch was marked as failed; there’s nothing to cancel."),
        });
        return;
      }
      toastManager.add({
        type: "info",
        title: locale === "zh-CN" ? "旧派单未执行" : gt("Worker task not started"),
        description:
          locale === "zh-CN"
            ? proposalFeedbackMessages[reason]
            : reason === "queued"
              ? gt(
                  "A new message for this task is queued. Review it before proposing the worker again.",
                )
              : gt(
                  "The instructions changed while this proposal was waiting. Make a new proposal with the updated instructions.",
                ),
      });
    });
  }
  const available = proposal.choices.filter((choice) =>
    [
      label(choice),
      choice.model,
      accountNames.get(choice.instanceId),
      markers.get(choice.instanceId),
    ]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const dispatchTargetLabel =
    proposal.dispatcherRole === "manager"
      ? proposal.dispatcherTitle
        ? t("coreDispatch.managerToWorker", { manager: proposal.dispatcherTitle })
        : t("coreDispatch.managerToWorkerUnnamed")
      : gt("New worker chat");
  return (
    <section
      aria-label={gt("Confirm the worker model")}
      data-core-dispatch-role={proposal.dispatcherRole ?? "boss"}
      className="mx-auto mb-2 w-full max-w-(--chat-content-max-width) rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <GitBranchIcon className="size-4 shrink-0 text-icon-muted" />
          <strong className="truncate font-medium">{proposal.title}</strong>
        </div>
        <span className="text-xs tabular-nums text-muted-foreground sm:ml-auto">
          {deadline === null ? (
            gt("Waiting for countdown")
          ) : (
            <span role="timer" aria-live="off">
              <ProposalCountdown deadline={deadline} environmentId={environmentId} />
            </span>
          )}
        </span>
      </div>
      <div className="mt-1 text-xs text-muted-foreground">
        {dispatchTargetLabel} · {label(proposal.recommendation)}
        {recommendedMarker && (
          <>
            {" "}
            · {accountNames.get(proposal.recommendation.instanceId)}{" "}
            <span className="font-mono">{recommendedMarker}</span>
          </>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Button size="xs" disabled={pending} onClick={() => void answer("accept")}>
          {gt("Start now")}
        </Button>
        <Popover>
          <PopoverTrigger render={<Button size="xs" variant="outline" disabled={pending} />}>
            {gt("Choose a model and start")}
          </PopoverTrigger>
          <PopoverPopup width="md" padding="compact">
            <p id={pickerHelpId} className="mb-2 text-xs text-muted-foreground">
              {deadline === null ? (
                gt("Choosing a model starts this task immediately.")
              ) : (
                <ProposalCountdown picker deadline={deadline} environmentId={environmentId} />
              )}
            </p>
            <input
              aria-describedby={pickerHelpId}
              aria-label={gt("Search models or reasoning levels")}
              placeholder={gt("Search models or reasoning levels")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="mb-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm"
            />
            <div className="max-h-64 overflow-y-auto">
              {available.length === 0 && (
                <p role="status" className="px-2 py-3 text-sm text-muted-foreground">
                  {gt("No matching models or reasoning levels")}
                </p>
              )}
              {available.map((c) => (
                <Button
                  key={JSON.stringify([c.instanceId, c.model, c.options])}
                  variant="ghost"
                  size="sm"
                  className="flex w-full justify-start"
                  disabled={pending}
                  onClick={() => void answer("choose", c)}
                >
                  <span className="min-w-0 truncate">{label(c)}</span>
                  <span className="ml-auto flex min-w-0 items-baseline gap-1 text-xs text-muted-foreground">
                    <span className="truncate">{accountNames.get(c.instanceId)}</span>
                    {markers.has(c.instanceId) && (
                      <span className="shrink-0 font-mono">{markers.get(c.instanceId)}</span>
                    )}
                  </span>
                </Button>
              ))}
            </div>
          </PopoverPopup>
        </Popover>
        <Button size="xs" variant="ghost" disabled={pending} onClick={() => void answer("cancel")}>
          {gt("Cancel")}
        </Button>
      </div>
    </section>
  );
}
export function CoreDispatchBanner({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const result = useAtomValue(
    serverEnvironment.coreProposals({ environmentId, input: { threadId } }),
  );
  return (
    <AnimatedHeight>
      {result._tag === "Success" &&
        result.value?.map((p) => (
          <Proposal key={p.id} environmentId={environmentId} proposal={p} />
        ))}
    </AnimatedHeight>
  );
}
