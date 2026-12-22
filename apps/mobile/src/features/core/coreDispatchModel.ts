import type {
  CommandId,
  CoreDecision,
  CoreProposal,
  ModelSelection,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";

export function proposalGroups(threadId: ThreadId, proposals: readonly CoreProposal[]) {
  const groups = new Map<CommandId, CoreProposal[]>();
  for (const proposal of proposals) {
    if (proposal.threadId !== threadId) continue;
    const key = proposal.batchId ?? proposal.id;
    const group = groups.get(key);
    if (group) group.push(proposal);
    else groups.set(key, [proposal]);
  }
  return Array.from(groups.values());
}
export function sameChoice(a: ModelSelection, b: ModelSelection) {
  return (
    a.model === b.model &&
    a.instanceId === b.instanceId &&
    (a.options?.length ?? 0) === (b.options?.length ?? 0) &&
    (a.options ?? []).every((v) => b.options?.some((o) => v.id === o.id && v.value === o.value))
  );
}

export function dispatchDecision(
  items: readonly CoreProposal[],
  picks: ReadonlyMap<string, ModelSelection>,
  cancel: boolean,
  now: number,
): CoreDecision | null {
  const first = items[0];
  if (
    !first ||
    (first.batchId ? first.batchId !== first.id || items.length > 6 : items.length !== 1)
  )
    return null;
  const batch: Array<{ id: CommandId; selection?: ModelSelection }> = [];
  for (const item of items) {
    if (
      item.threadId !== first.threadId ||
      item.batchId !== first.batchId ||
      (item.deadline !== null && item.deadline <= now) ||
      batch.some((b) => b.id === item.id)
    )
      return null;
    const picked = cancel ? undefined : picks.get(item.id);
    if (picked && !item.choices.some((choice) => sameChoice(choice, picked))) return null;
    batch.push(
      picked && !sameChoice(item.recommendation, picked)
        ? { id: item.id, selection: picked }
        : { id: item.id },
    );
  }
  const action = cancel ? "cancel" : batch.some((b) => b.selection) ? "choose" : "accept";
  return {
    id: first.id,
    threadId: first.threadId,
    action,
    ...(first.batchId ? { batch } : batch[0]?.selection ? { selection: batch[0].selection } : {}),
  };
}

export function proposalChoiceLabels(item: CoreProposal, providers: readonly ServerProvider[]) {
  const accounts = new Map<string, string>();
  const known = new Map(providers.map((p) => [p.instanceId, p]));
  for (const s of [item.recommendation, ...item.choices]) {
    if (accounts.has(s.instanceId)) continue;
    const provider = known.get(s.instanceId);
    const name = provider?.displayName?.trim();
    accounts.set(s.instanceId, name && name !== s.instanceId ? name : "账号");
  }
  const labels = new Map<string, string>();
  for (const [id, name] of accounts) {
    const same = Array.from(accounts).filter(([, value]) => name === value);
    labels.set(
      id,
      same.length > 1 ? name + " " + (1 + same.findIndex(([other]) => other === id)) : name,
    );
  }
  return (s: ModelSelection) => {
    const advertised = known.get(s.instanceId)?.models.find((m) => m.slug === s.model)?.name;
    return {
      model: advertised && advertised !== s.model ? advertised : formatModelSlugName(s.model),
      detail: [labels.get(s.instanceId), ...(s.options ?? []).map((o) => String(o.value))]
        .filter(Boolean)
        .join(" · "),
    };
  };
}
