import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  dispatchedCommands,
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

it("lets the project owner wait for the worker model or continue its failed run on a chosen model", async () => {
  await page.viewport(1280, 800);
  const main = threadWithHistory("quota-main", 1);
  const resetAt = "2099-01-01T00:00:00.000Z";
  const child = {
    ...threadWithHistory("quota-child", 1),
    quotaStop: { parentThreadId: main.id, resetAt },
  };
  const sibling = {
    ...threadWithHistory("quota-second-child", 1),
    quotaStop: { parentThreadId: main.id, resetAt },
  };
  using _env = installFakeEnvironment([main, child, sibling], {
    acceptCommands: true,
    projectRoots: { [PROJECT_ID]: main.id },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const workerNotice = screen.getByText(`${child.title} · Usage limit reached`, { exact: true });
  await expect.element(workerNotice).toBeInTheDocument();
  await expect
    .element(screen.getByText(`${sibling.title} · Usage limit reached`, { exact: true }))
    .toBeInTheDocument();
  const card = page.elementLocator(
    workerNotice.element().closest<HTMLElement>("[data-quota-card]")!,
  );
  expect(workerNotice.element().closest("[data-composer-banner-stack]")).toBeNull();
  const wait = card.getByRole("button", { name: "Wait for original model" });
  await expect.element(wait).toBeVisible();
  expect(dispatchedCommands().some((c) => c.type === "message.dispatch")).toBe(false);
  await wait.click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "thread.metadata.update",
        threadId: child.id,
        limitRecovery: expect.objectContaining({
          runId: child.runs[0]!.id,
          resetAt,
          autoResume: true,
        }),
      }),
    ),
  );
  await card.getByText("Continue with another model", { exact: true }).click();
  await page.getByRole("option", { name: /GPT-5.5/i }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        threadId: child.id,
        manualContinuationOfRunId: child.runs[0]!.id,
        modelSelection: expect.objectContaining({ model: "gpt-5.5" }),
      }),
    ),
  );
});
