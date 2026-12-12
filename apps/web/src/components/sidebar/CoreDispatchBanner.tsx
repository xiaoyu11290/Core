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
  group,
}: {
  environmentId: EnvironmentId;
  proposal: CoreProposal;
  group?: {
    selected?: ModelSelection | undefined;
    disabled: boolean;
    onSelect: (selection: ModelSelection) => void;
  };
}) {
  const gt = useGT();
  const { t, locale } = useI18n();
  const canDecide = useAtomValue(serverEnvironment.coreDecision.permissionAtom(environmentId));
  const decide = useAtomCommand(serverEnvironment.coreDecision, { reportFailure: true });
  const [open, setOpen] = useState(false);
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
      if (canDecide && deadline === null && !document.hidden)
        notifyShown(environmentId, id, threadId);
    };
    shown();
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, [id, threadId, deadline, environmentId, canDecide]);
  async function answer(action: "accept" | "cancel" | "choose", selection?: ModelSelection) {
    if (!canDecide) return;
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
  function history(selection: ModelSelection) {
    const h = proposal.history?.find(
      (v) => v.instanceId === selection.instanceId && v.model === selection.model,
    );
    if (!h) return null;
    const count = h.completedCount + h.failedCount;
    const seconds =
      h.sampleCount >= 3 && h.medianDurationMs !== null
        ? Math.round(h.medianDurationMs / 1000)
        : null;
    const elapsed =
      seconds !== null
        ? seconds < 60
          ? `${seconds}s`
          : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
        : null;
    return locale === "zh-CN"
      ? [
          `本项目完成 ${h.completedCount}/${count}`,
          h.acceptedCount + h.returnedCount
            ? `验收 ${h.acceptedCount} · 退回 ${h.returnedCount}`
            : null,
          elapsed ? `中位用时 ${elapsed}` : "耗时样本不足",
        ]
          .filter(Boolean)
          .join(" · ")
      : [
          `Completed ${h.completedCount}/${count} in this project`,
          h.acceptedCount + h.returnedCount
            ? `${h.acceptedCount} accepted · ${h.returnedCount} returned`
            : null,
          elapsed ? `Median ${elapsed}` : "Limited timing data",
        ]
          .filter(Boolean)
          .join(" · ");
  }
  const record = history(group?.selected ?? proposal.recommendation);
  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            disabled={pending || group?.disabled || !canDecide}
            aria-label={
              group
                ? `${proposal.title} · ${label(group.selected ?? proposal.recommendation)}`
                : undefined
            }
          />
        }
      >
        {group ? (
          <span className="max-w-60 truncate">
            {label(group.selected ?? proposal.recommendation)}{" "}
            {markers.get((group.selected ?? proposal.recommendation).instanceId)} ▾
          </span>
        ) : (
          gt("Choose a model and start")
        )}
      </PopoverTrigger>
      <PopoverPopup width="md" padding="compact">
        <p id={pickerHelpId} className="mb-2 text-xs text-muted-foreground">
          {group ? (
            locale === "zh-CN" ? (
              "更改后请在倒计时结束前点「全部开始」。"
            ) : (
              "Select Start all to confirm changes before the countdown ends."
            )
          ) : deadline === null ? (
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
          {available.map((c, index) => (
            <div key={JSON.stringify([c.instanceId, c.model, c.options])}>
              <Button
                variant="ghost"
                size="sm"
                className="flex w-full justify-start"
                disabled={pending || !canDecide}
                onClick={() => {
                  if (group) {
                    group.onSelect(c);
                    setOpen(false);
                    setQuery("");
                  } else void answer("choose", c);
                }}
              >
                <span className="min-w-0 truncate">{label(c)}</span>
                <span className="ml-auto flex min-w-0 items-baseline gap-1 text-xs text-muted-foreground">
                  <span className="truncate">{accountNames.get(c.instanceId)}</span>
                  {markers.has(c.instanceId) && (
                    <span className="shrink-0 font-mono">{markers.get(c.instanceId)}</span>
                  )}
                </span>
              </Button>
              {(available[index + 1]?.model !== c.model ||
                available[index + 1]?.instanceId !== c.instanceId) &&
                history(c) && (
                  <div className="mb-1 px-2 pb-1 text-xs leading-snug text-muted-foreground">
                    {history(c)}
                  </div>
                )}
            </div>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
  if (group)
    return (
      <div className="flex flex-wrap items-start justify-between gap-2 py-2">
        <details className="min-w-0 flex-1 basis-40">
          <summary className="cursor-pointer text-sm font-medium wrap-anywhere">
            {proposal.title}
          </summary>
          <div className="mt-1 text-xs leading-relaxed whitespace-pre-line text-muted-foreground wrap-anywhere">
            {proposal.brief}
          </div>
        </details>
        {picker}
        {record && <div className="w-full text-xs text-muted-foreground">{record}</div>}
      </div>
    );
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
      {record && <div className="mt-1 text-xs text-muted-foreground">{record}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Button size="xs" disabled={pending || !canDecide} onClick={() => void answer("accept")}>
          {gt("Start now")}
        </Button>
        {picker}
        <Button
          size="xs"
          variant="ghost"
          disabled={pending || !canDecide}
          onClick={() => void answer("cancel")}
        >
          {gt("Cancel")}
        </Button>
      </div>
    </section>
  );
}
function ProposalGroup({
  environmentId,
  proposals,
}: {
  environmentId: EnvironmentId;
  proposals: CoreProposal[];
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const first = proposals[0]!;
  const canDecide = useAtomValue(serverEnvironment.coreDecision.permissionAtom(environmentId));
  const decide = useAtomCommand(serverEnvironment.coreDecision, { reportFailure: true });
  const [picks, setPicks] = useState<ReadonlyMap<string, ModelSelection>>(new Map());
  const [pending, setPending] = useState(false);
  async function submit(cancel: boolean) {
    if (pending || !canDecide) return;
    setPending(true);
    const batch = proposals.map(({ id }) => {
      const selection = cancel ? undefined : picks.get(id);
      return { id, ...(selection ? { selection } : {}) };
    });
    await decide({
      environmentId,
      input: {
        threadId: first.threadId,
        id: first.id,
        action: cancel ? "cancel" : picks.size ? "choose" : "accept",
        batch,
      },
    }).finally(() => setPending(false));
  }
  return (
    <section
      aria-label={zh ? "确认整组分工" : "Confirm assignments"}
      className="mx-auto mb-2 w-full max-w-(--chat-content-max-width) rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="flex items-center gap-1.5 font-medium">
          <GitBranchIcon className="size-4 text-icon-muted" />
          {zh ? `并行分工 · ${proposals.length} 项` : `${proposals.length} parallel assignments`}
        </strong>
        {first.deadline !== null && (
          <span role="timer" className="text-xs tabular-nums text-muted-foreground">
            <ProposalCountdown deadline={first.deadline} environmentId={environmentId} />
          </span>
        )}
      </div>
      <div className="my-1 max-h-[min(32dvh,20rem)] divide-y divide-border/60 overflow-y-auto">
        {proposals.map((proposal) => (
          <Proposal
            key={proposal.id}
            environmentId={environmentId}
            proposal={proposal}
            group={{
              selected: picks.get(proposal.id),
              disabled: pending,
              onSelect: (selection) =>
                setPicks((prev) => new Map(prev).set(proposal.id, selection)),
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" disabled={pending || !canDecide} onClick={() => void submit(false)}>
          {zh ? "全部开始" : "Start all"}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={pending || !canDecide}
          onClick={() => void submit(true)}
        >
          {zh ? "取消整组" : "Cancel all"}
        </Button>
        {picks.size > 0 && (
          <span className="text-xs text-muted-foreground">
            {zh
              ? "请在倒计时结束前确认修改，超时按原推荐执行。"
              : "Confirm changes before the timer ends or the original recommendations apply."}
          </span>
        )}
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
  const groups = new Map<CoreProposal["id"], CoreProposal[]>();
  if (result._tag === "Success") {
    for (const proposal of result.value ?? []) {
      const key = proposal.batchId ?? proposal.id;
      const existing = groups.get(key);
      if (existing) existing.push(proposal);
      else groups.set(key, [proposal]);
    }
  }
  return (
    <AnimatedHeight>
      {Array.from(groups, ([id, items]) =>
        items[0]?.batchId ? (
          <ProposalGroup key={id} environmentId={environmentId} proposals={items} />
        ) : (
          <Proposal key={id} environmentId={environmentId} proposal={items[0]!} />
        ),
      )}
    </AnimatedHeight>
  );
}
