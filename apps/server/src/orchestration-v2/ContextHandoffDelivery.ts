import type {
  OrchestrationV2ContextHandoff,
  OrchestrationV2ProviderThread,
  TurnItemId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { ContextHandoffBudgetError } from "@t3tools/provider-core/server/failure";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  historyCost,
  renderHistory,
  selectHistory,
} from "@t3tools/provider-core/server/handoffBudget";

/** The provider prompt for a turn that carries inline context ahead of the user's text. */
export const withInlineContext = (context: string, userText: string): string =>
  context === "" ? userText : `${context}\n\nUser message:\n${userText}`;

const quotedId = (id: string) => JSON.stringify(id);

// A retried transfer can contribute the same recovery text more than once. Do not
// merge equal prose across distinct accounts, source ranges, runs or destinations.
function uniqueHandoffRecords(
  records: ReadonlyArray<OrchestrationV2ContextHandoff>,
  render: (record: OrchestrationV2ContextHandoff) => string,
) {
  const seen = new Map<
    string,
    { record: OrchestrationV2ContextHandoff; text: string; recordIds: string[] }
  >();
  for (const record of records) {
    const text = render(record);
    const key = JSON.stringify([
      record.threadId,
      record.targetRunId,
      record.transferId,
      record.fromProviderThreadIds,
      record.toProviderThreadId,
      record.createdByProviderInstanceId,
      record.summaryMessageId,
      record.strategy,
      record.coveredRunOrdinals.from,
      record.coveredRunOrdinals.to,
      text,
    ]);
    const group = seen.get(key);
    if (group) group.recordIds.push(record.id);
    else seen.set(key, { record, text, recordIds: [record.id] });
  }
  return Array.from(seen.values());
}

/** Persist around injection; ambiguous delivery requires a fresh native thread. Call unsent if refused before prompt consumption. */
export const deliverContextHandoffs = Effect.fn("orchestrationV2.deliverContextHandoffs")(
  function* <InjectError = never, PersistError = never, BudgetError = never>(input: {
    readonly handoffs: ReadonlyArray<OrchestrationV2ContextHandoff>;
    readonly providerThread: OrchestrationV2ProviderThread;
    readonly budget: number | Effect.Effect<number, BudgetError>;
    readonly deferInline?: boolean;
    /** Exact, readable summary in the recipient's own app thread; absence is never a usable reference. */
    readonly resolveLegacyItem?: (
      record: OrchestrationV2ContextHandoff,
    ) => Effect.Effect<TurnItemId | undefined>;
    readonly alreadyDeliveredItemIds: ReadonlySet<string>;
    readonly inject?: (
      history: ProviderAdapter.ProviderAdapterV2HistoricalContext,
    ) => Effect.Effect<boolean, InjectError>;
    readonly persist: (handoff: OrchestrationV2ContextHandoff) => Effect.Effect<void, PersistError>;
  }) {
    const nativeThreadId = input.providerThread.nativeThreadRef?.nativeId ?? undefined;
    const pending = input.handoffs.filter(
      (handoff) =>
        nativeThreadId === undefined ||
        handoff.delivery?.nativeThreadId !== nativeThreadId ||
        handoff.delivery.status === "pending",
    );
    if (pending.length === 0 || (input.deferInline && input.inject === undefined))
      return { context: "", delivered: Effect.void, unsent: Effect.void };
    const budget = typeof input.budget === "number" ? input.budget : yield* input.budget;
    let coverage = uniqueHandoffRecords(
      pending,
      (handoff) =>
        `Context handoff (${handoff.strategy === "fork_delta_summary" ? "merge_back / fork_delta_summary" : handoff.strategy}):\n${
          handoff.history?.coverage ??
          `From thread ${handoff.threadId}, runs ${handoff.coveredRunOrdinals.from}-${handoff.coveredRunOrdinals.to}. Recover history with t3_thread_read, view=activity, afterPosition=-1; paginate with afterPosition=nextPosition, and use itemId/textOffset for long items.`
        }`,
    )
      .map(({ text }) => text)
      .join("\n");
    if (historyCost([], coverage) > Math.min(4_000, budget / 2)) {
      const strategies = Array.from(new Set(pending.map((handoff) => handoff.strategy)));
      coverage = `Context handoff (${strategies.join(", ")}). ${pending.length} handoff records; detailed coverage references omitted. Recover an omitted item only when the request needs it, with t3_thread_read({threadId:"${input.providerThread.appThreadId ?? pending[0]!.threadId}",view:"activity",itemId:"<omitted item ID>",maxCharsPerItem:4000}); continue long text with textOffset=nextTextOffset until null. Follow fork/handoff source references in activity. Items included below need no read.`;
    }
    const seen = new Set(input.alreadyDeliveredItemIds);
    const messages = pending
      .flatMap((handoff) => handoff.history?.messages ?? [])
      .filter((message) => {
        if (seen.has(message.itemId)) return false;
        seen.add(message.itemId);
        return true;
      });
    const legacy = uniqueHandoffRecords(
      pending.filter((record) => record.history === undefined && record.summaryText !== ""),
      (record) => record.summaryText,
    );
    const select = (coverage: string) =>
      selectHistory({
        messages,
        coverage,
        omittedItems: pending.reduce(
          (sum, handoff) => sum + (handoff.history?.omittedItems ?? 0),
          0,
        ),
        omittedItemIds: pending.flatMap((handoff) => handoff.history?.omittedItemIds ?? []),
        budget,
      });
    const noRoom = (reason?: "unreadable_summary") =>
      input.deferInline
        ? Effect.succeed({ context: "", delivered: Effect.void, unsent: Effect.void })
        : Effect.fail(new ContextHandoffBudgetError(reason ? { reason } : {}));
    const omittedLegacyItem = new Map<string, TurnItemId>();
    let selected = select(coverage);
    if (historyCost(selected.messages, selected.context) > budget) return yield* noRoom();
    if (legacy.length > 0) {
      const full =
        legacy.reduce((length, record) => length + record.text.length, 0) <= budget
          ? select(coverage + "\n" + legacy.map(({ text }) => text).join("\n\n"))
          : undefined;
      if (full && historyCost(full.messages, full.context) <= budget) {
        selected = full;
      } else {
        // Unlike structured omissions, a legacy summary might be the only surviving copy.
        // Link every omitted summary to a checked local timeline item, or send nothing.
        const threadId = input.providerThread.appThreadId;
        if (!threadId || !input.resolveLegacyItem) return yield* noRoom("unreadable_summary");
        let marker = `\n${legacy.length} legacy ${legacy.length === 1 ? "summary" : "summaries"} omitted; read these activity items for the full text before relying on their contents. t3_thread_read({threadId:${quotedId(threadId)},view:"activity",itemId:<ID>}); continue with textOffset=nextTextOffset until null. Item IDs:`;
        for (const { record, recordIds } of legacy) {
          if (record.threadId !== threadId || record.toProviderThreadId !== input.providerThread.id)
            return yield* noRoom("unreadable_summary");
          const id = yield* input.resolveLegacyItem(record);
          if (!id) return yield* noRoom("unreadable_summary");
          for (const recordId of recordIds) omittedLegacyItem.set(recordId, id);
          marker += " " + quotedId(id);
          if (historyCost([], coverage + marker) > budget) return yield* noRoom();
        }
        selected = select(coverage + marker + "\nThe counts below are for structured items only.");
        if (historyCost(selected.messages, selected.context) > budget) return yield* noRoom();
      }
    }
    const omittedItemIds = new Set(selected.omittedItemIds);
    const persist = (status: "pending" | "injected" | "inline") =>
      Effect.forEach(
        pending,
        (handoff) =>
          input.persist({
            ...handoff,
            ...(nativeThreadId === undefined
              ? {}
              : {
                  delivery: {
                    nativeThreadId,
                    status,
                    omittedItemIds: [
                      ...(handoff.history?.omittedItemIds ?? []),
                      ...(omittedLegacyItem.has(handoff.id)
                        ? [omittedLegacyItem.get(handoff.id)!]
                        : []),
                      ...(handoff.history?.messages ?? [])
                        .filter((message) => omittedItemIds.has(message.itemId))
                        .map((message) => message.itemId),
                    ],
                    itemIds: selected.messages
                      .filter((message) =>
                        handoff.history?.messages.some(
                          (candidate) => candidate.itemId === message.itemId,
                        ),
                      )
                      .map((message) => message.itemId),
                  },
                }),
          }),
        { discard: true },
      );
    if (input.inject !== undefined && nativeThreadId !== undefined) {
      if (
        pending.some(
          (handoff) =>
            handoff.delivery?.nativeThreadId === nativeThreadId &&
            handoff.delivery.status === "pending",
        )
      ) {
        return yield* new ContextHandoffDeliveryUncertainError();
      }
      yield* persist("pending");
      const injected = yield* input.inject({
        messages: selected.messages,
        context: selected.context,
      });
      if (injected) {
        yield* persist("injected");
        return { context: "", delivered: Effect.void, unsent: Effect.void };
      }
    } else {
      yield* persist("pending");
    }
    if (input.deferInline) {
      // Compaction cannot carry inline transcripts; retain for the next turn if native injection is unsupported.
      yield* Effect.forEach(pending, input.persist, { discard: true });
      return { context: "", delivered: Effect.void, unsent: Effect.void };
    }
    return {
      context: renderHistory(selected.messages, selected.context),
      delivered: persist("inline"),
      unsent: Effect.forEach(pending, input.persist, { discard: true }),
    };
  },
);

export class ContextHandoffDeliveryUncertainError extends Schema.TaggedError<ContextHandoffDeliveryUncertainError>()(
  "ContextHandoffDeliveryUncertainError",
  {},
) {
  override get message() {
    return "Historical context delivery is uncertain; replace the native thread before retrying.";
  }
}
