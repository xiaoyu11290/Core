import { NodeId, ProviderThreadId, ProviderTurnId, TurnItemId } from "@t3tools/contracts";
import { DateTime } from "effect";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { render } from "../../../test/render";
import { ContextUsagePanel } from "./ContextUsagePanel";

it("keeps capacity, billed tokens and overlapping tool times separate", async () => {
  const fixture = makeThreadProjectionFixture();
  const turn = {
    id: ProviderTurnId.make("turn"),
    providerThreadId: ProviderThreadId.make("provider"),
    nodeId: NodeId.make("node"),
    runAttemptId: null,
    nativeTurnRef: null,
    ordinal: 1,
    status: "completed" as const,
    startedAt: DateTime.makeUnsafe(0),
    completedAt: DateTime.makeUnsafe(10_000),
    turnTokenUsage: {
      usageStatus: "complete" as const,
      usageScope: "main_agent" as const,
      hasSubagents: false,
      inputTokens: 10_000,
      cachedInputTokens: 8000,
      outputTokens: 500,
    },
  };
  const tool = (id: string, start: number, end: number) => ({
    id: TurnItemId.make(id),
    threadId: fixture.thread.id,
    runId: null,
    nodeId: turn.nodeId,
    providerThreadId: turn.providerThreadId,
    providerTurnId: turn.id,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed" as const,
    title: null,
    startedAt: DateTime.makeUnsafe(start),
    completedAt: DateTime.makeUnsafe(end),
    updatedAt: DateTime.makeUnsafe(end),
    type: "command_execution" as const,
    input: "fixture",
  });
  const projection = {
    ...fixture,
    providerTurns: [turn],
    turnItems: [tool("a", 1000, 4000), tool("b", 2000, 5000)],
  };
  await using screen = await render(
    <ContextUsagePanel usage={{ usedTokens: 750, maxTokens: 3000 }} projection={projection} />,
    { router: false },
  );
  const trigger = screen.getByRole("button", { name: "View context usage" });
  await expect.element(trigger).toHaveTextContent("25%");
  await trigger.click();
  const popup = page.getByRole("dialog", { name: "Context used" });
  const value = (name: string) =>
    popup.getByText(name, { exact: true }).element().nextElementSibling?.textContent;
  expect(value("Completed turn time")).toBe("10s");
  expect(value("Tool activity time")).toBe("4s");
  expect(value("Uncached input")).toBe("2,000");
  expect(value("Cache hit rate")).toBe("80%");
  expect(value("Output")).toBe("500");
  expect(value("Output rate (est.)")).toBe("–");
});
