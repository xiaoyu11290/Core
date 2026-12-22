import { CommandId, ProviderInstanceId, ThreadId, type CoreProposal } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { dispatchDecision, proposalGroups, proposalChoiceLabels } from "./coreDispatchModel";

const threadId = ThreadId.make("project");
const a = { model: "gpt-5.4", instanceId: ProviderInstanceId.make("opaque-routing-id-1") };
const b = {
  ...a,
  instanceId: ProviderInstanceId.make("opaque-routing-id-2"),
  options: [{ id: "reasoningEffort", value: "medium" }],
};
const single: CoreProposal = {
  id: CommandId.make("one"),
  title: "校对",
  threadId,
  recommendation: a,
  choices: [a, b],
  deadline: 50,
};
const lead = { ...single, id: CommandId.make("lead"), batchId: CommandId.make("lead") };
const second = { ...lead, id: CommandId.make("second") };

it("preserves ordered batch members when only one executor was changed, and drops all options on cancellation", () => {
  const groups = proposalGroups(threadId, [
    lead,
    single,
    second,
    { ...single, threadId: ThreadId.make("another") },
  ]);
  expect(groups).toEqual([[lead, second], [single]]);
  const picks = new Map([
    [second.id, b],
    [single.id, b],
  ]);
  expect(dispatchDecision(groups[0]!, picks, false, 49)).toEqual({
    id: lead.id,
    threadId,
    action: "choose",
    batch: [{ id: lead.id }, { id: second.id, selection: b }],
  });
  expect(dispatchDecision(groups[0]!, picks, true, 49)).toEqual({
    id: lead.id,
    threadId,
    action: "cancel",
    batch: [{ id: lead.id }, { id: second.id }],
  });
  expect(dispatchDecision([single], picks, false, 49)).toEqual({
    id: single.id,
    threadId,
    action: "choose",
    selection: b,
  });
  expect(dispatchDecision([single], new Map(), false, 49)).toEqual({
    id: single.id,
    threadId,
    action: "accept",
  });
});
it("rejects stale recommendations or races without falling back to a different executor", () => {
  expect(dispatchDecision([single], new Map(), false, 50)).toBeNull();
  expect(dispatchDecision([second, lead], new Map(), false, 10)).toBeNull();
  expect(dispatchDecision([lead, lead], new Map(), false, 10)).toBeNull();
  expect(
    dispatchDecision(
      [single],
      new Map([[single.id, { ...b, options: [{ id: "reasoningEffort", value: "high" }] }]]),
      false,
      10,
    ),
  ).toBeNull();
  expect(dispatchDecision([{ ...single, deadline: null }], new Map(), true, 80)?.action).toBe(
    "cancel",
  );
});
it("distinguishes unlabelled accounts without exposing their opaque routing keys", () => {
  const label = proposalChoiceLabels(single, []);
  expect(label(a).detail).not.toBe(label(b).detail.split(" · ")[0]);
  expect(label(b).detail).toContain("medium");
  expect(JSON.stringify([label(a), label(b)])).not.toContain("opaque-routing-id");
});
