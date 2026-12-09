import { NodeId, ProviderThreadId, ProviderTurnId, TurnItemId } from "@t3tools/contracts";
import { DateTime } from "effect";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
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
  await userEvent.hover(trigger);
  const hint = page.getByText("Context used 25% · 750 / 3,000 tokens", { exact: true });
  await expect.element(hint).toBeVisible();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await trigger.click();
  const popup = page.getByRole("dialog", { name: "Context used" });
  await expect.element(hint).not.toBeInTheDocument();
  const value = (name: string) =>
    popup.getByText(name, { exact: true }).element().nextElementSibling?.textContent;
  expect(value("Used tokens")).toBe("750");
  expect(value("Window capacity")).toBe("3,000");
  expect(value("Remaining tokens")).toBe("2,250");
  expect(value("Completed turn time")).toBe("10s");
  expect(value("Tool activity time")).toBe("4s");
  expect(value("Uncached input")).toBe("2,000");
  expect(value("Cache hit rate")).toBe("80%");
  expect(value("Output")).toBe("500");
  expect(value("Output rate (est.)")).toBe("–");
  await screen.rerender(
    <ContextUsagePanel
      usage={null}
      projection={{
        ...projection,
        providerTurns: [{ ...turn, startedAt: turn.completedAt, turnTokenUsage: undefined }],
        turnItems: [],
      }}
    />,
  );
  expect(value("Completed turn time")).toBe("0s");
  expect(popup.getByRole("heading", { name: "Token usage" }).query()).toBeNull();
});

it("keeps missing capacity distinct from zero or a small reported usage", async () => {
  await using screen = await render(
    <ContextUsagePanel usage={{ usedTokens: 1042 }} projection={null} />,
  );
  const trigger = screen.getByRole("button", { name: "View context usage" });
  await expect.element(trigger).toHaveTextContent("–");
  await trigger.click();
  const popup = page.getByRole("dialog", { name: "Context used" });
  const value = (name: string) =>
    popup.getByText(name, { exact: true }).element().nextElementSibling?.textContent;
  expect(value("Used tokens")).toBe("1,042");
  expect(value("Window capacity")).toBe("–");
  await screen.rerender(<ContextUsagePanel usage={undefined} projection={null} />);
  expect(value("Used tokens")).toBe("–");
  await screen.rerender(
    <ContextUsagePanel usage={{ usedTokens: 0, maxTokens: 1000 }} projection={null} />,
  );
  await expect.element(trigger).toHaveTextContent("0%");
  expect(value("Remaining tokens")).toBe("1,000");
  expect(popup.getByRole("heading", { level: 3 }).elements()).toHaveLength(0);
  await screen.rerender(
    <ContextUsagePanel
      usage={{ usedTokens: 1, maxTokens: 1000 }}
      projection={null}
      cost={{ amount: 0, currency: "USD" }}
    />,
  );
  await expect.element(trigger).toHaveTextContent("<1%");
  expect(popup.getByRole("heading", { name: "Conversation" }).query()).toBeNull();
  expect(value("Provider session cost")).toBe("USD 0");
});
