import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { TurnItemId, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { contextHandoffFailureMessage } from "@t3tools/shared/orchestrationV2ThreadError";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const cases = [
  {
    code: "core_handoff_context_limit",
    request: "请比较两份样例的差异。",
    label: "上下文空间不足，未发送",
    guidance: "请缩短消息后重发，或选择上下文窗口更大的可用模型。",
  },
  {
    code: "core_handoff_summary_unavailable",
    request: "请保留样例原来的顺序。",
    label: "无法完整带入先前的摘要",
    guidance: "也可以新开一个独立对话，补上需要保留的关键信息。",
  },
] as const;

it("shows both refused handoffs beside their original requests in Chinese without resending them", async () => {
  await page.viewport(1440, 1000);
  const seed = threadWithHistory("guarded-handoffs", cases.length);
  const items: OrchestrationV2TurnItem[] = [];
  for (const [index, scenario] of cases.entries()) {
    const user = seed.items[index * 2]!;
    if (user.type !== "user_message") throw new Error("Expected committed user input");
    items.push(
      { ...user, text: scenario.request },
      {
        type: "error",
        id: TurnItemId.make("guard-error-" + index),
        threadId: user.threadId,
        runId: user.runId,
        nodeId: user.nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: user.ordinal + 1,
        status: "failed",
        title: "Provider error",
        startedAt: user.startedAt,
        completedAt: user.completedAt,
        updatedAt: user.updatedAt,
        failure: {
          class: "provider_error",
          code: scenario.code,
          message: contextHandoffFailureMessage(scenario.code),
          retryable: null,
        },
      },
    );
  }
  const thread = {
    ...seed,
    items,
    runs: seed.runs.map((run) => ({ ...run, status: "failed" as const })),
  };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    appLocale: "zh-CN",
    onboardingCompletedAt: "2026-01-01T00:00:00Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  for (const { code, request, label, guidance } of cases) {
    await expect.element(screen.getByText(request, { exact: true })).toBeVisible();
    await expect.element(screen.getByText(label, { exact: true })).toBeVisible();
    await expect.element(screen.getByText(guidance, { exact: false }).last()).toBeVisible();
    await expect
      .element(screen.getByText(contextHandoffFailureMessage(code), { exact: true }))
      .not.toBeInTheDocument();
  }
  expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
});
