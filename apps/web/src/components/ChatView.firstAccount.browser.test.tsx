import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// An empty catalog is a valid server response, distinct from a catalog that hasn't arrived.
it("lets a new unsent chat reach agent setup without choosing or sending on an account", async () => {
  using _environment = installFakeEnvironment([], { providers: [], acceptCommands: true });
  const launch = vi.fn(() => {
    throw new Error("Unexpected launch without an account");
  });
  using _noLaunch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, launch);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    appLocale: "en",
  });
  const drafts = useComposerDraftStore.getState();
  const draftId = DraftId.make("first-account-new-chat");
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
  using _draft = { [Symbol.dispose]: () => drafts.clearDraftThread(draftId) };
  const history = createMemoryHistory({ initialEntries: [`/draft/${draftId}`] });
  const router = getRouter(history);
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });

  const setup = page.getByRole("button", { name: "Open provider settings", exact: true });
  await expect.element(setup, { timeout: 6_000 }).toBeEnabled();
  const editor = screen.getByRole("textbox", { name: /Message/ });
  await userEvent.click(editor);
  await userEvent.keyboard("Keep my first question{Enter}");
  await expect.element(editor).toHaveTextContent("Keep my first question");
  expect(
    dispatchedCommands().filter((command) => command.type === "message.dispatch"),
  ).toHaveLength(0);
  expect(launch).not.toHaveBeenCalled();

  await setup.click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/settings/providers");
    expect(router.state.location.search).toMatchObject({ machine: ENVIRONMENT_ID });
    expect(router.state.location.search).not.toHaveProperty("instanceId");
  });
  await expect
    .element(page.getByText("Connect your first agent to start a chat in a project."))
    .toBeVisible();
  history.back();
  await expect.element(editor).toHaveTextContent("Keep my first question");
  // A keyboard user can resume the draft after Back without reaching for a mouse.
  await userEvent.keyboard(" privately");
  await expect.element(editor).toHaveTextContent("Keep my first question privately");
  expect(
    dispatchedCommands().filter((command) => command.type === "message.dispatch"),
  ).toHaveLength(0);
  expect(launch).not.toHaveBeenCalled();
});
