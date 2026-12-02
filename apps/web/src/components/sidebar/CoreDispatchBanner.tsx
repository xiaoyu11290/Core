import { toServerClock } from "@t3tools/client-runtime/clock";
import { useNowSecond } from "~/hooks/useNowSecond";
import { useGT } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import type { CoreProposal, EnvironmentId, ModelSelection, ThreadId } from "@t3tools/contracts";
import { GitBranchIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { projectModelName } from "../../deepSeekHarness";
import { useI18n } from "../../i18n/WebI18nContext";
import { useEnvironmentProviders } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { AnimatedHeight } from "../AnimatedHeight";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

function ProposalCountdown({
  deadline,
  environmentId,
}: {
  deadline: number;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const now = toServerClock(environmentId, useNowSecond());
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return gt("Using the recommendation in {seconds}s", { seconds });
}

function Proposal({
  environmentId,
  proposal,
}: {
  environmentId: EnvironmentId;
  proposal: CoreProposal & { dispatcherRole?: "boss" | "manager"; dispatcherTitle?: string | null };
}) {
  const gt = useGT();
  const { t } = useI18n();
  const decide = useAtomCommand(serverEnvironment.coreDecision, { reportFailure: true });
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const { id, threadId, deadline } = proposal;
  const providers = useEnvironmentProviders().get(environmentId);
  const providerFor = (model: ModelSelection) =>
    providers?.find((p) => p.instanceId === model.instanceId);
  function label(selection: ModelSelection) {
    const advertised = providerFor(selection)?.models.find((m) => m.slug === selection.model)?.name;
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
    await decide({
      environmentId,
      input: { threadId, id, action, ...(selection ? { selection } : {}) },
    }).finally(() => setPending(false));
  }
  const available = proposal.choices.filter((choice) =>
    [label(choice), choice.model, choice.instanceId, providerFor(choice)?.displayName]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const dispatchTargetLabel =
    proposal.dispatcherRole === "manager"
      ? proposal.dispatcherTitle
        ? t("coreDispatch.managerToWorker", { manager: proposal.dispatcherTitle })
        : t("coreDispatch.managerToWorkerUnnamed")
      : proposal.dispatcherRole === "boss"
        ? t("coreDispatch.bossToManager")
        : gt("New worker chat");
  return (
    <section
      aria-label={gt("Confirm the worker model")}
      data-core-dispatch-role={proposal.dispatcherRole ?? "boss"}
      className="mx-auto mb-2 w-full max-w-(--chat-content-max-width) rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-sm"
    >
      <div className="flex items-center gap-2">
        <GitBranchIcon className="size-4 text-icon-muted" />
        <strong className="truncate font-medium">{proposal.title}</strong>
        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
          {deadline === null ? (
            gt("Waiting for model confirmation")
          ) : (
            <ProposalCountdown deadline={deadline} environmentId={environmentId} />
          )}
        </span>
      </div>
      <div className="mt-1 text-xs text-muted-foreground">
        {dispatchTargetLabel} · {label(proposal.recommendation)}
      </div>
      <div className="mt-2 flex items-center gap-1">
        <Button size="xs" disabled={pending} onClick={() => void answer("accept")}>
          {gt("Start now")}
        </Button>
        <Popover>
          <PopoverTrigger render={<Button size="xs" variant="outline" disabled={pending} />}>
            {gt("Change model")}
          </PopoverTrigger>
          <PopoverPopup className="w-80" padding="compact">
            <input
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
                  {label(c)}
                  <span className="ml-auto truncate text-xs text-muted-foreground">
                    {providerFor(c)?.displayName ?? c.instanceId}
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
