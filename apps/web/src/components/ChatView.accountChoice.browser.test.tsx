import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ProviderDriverKind, ProviderInstanceId, ProviderThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { useComposerDraftStore } from "~/composerDraftStore";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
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

// The real composer, keyboard and picker run against a local in-memory server.
it("requires an explicit account choice before sending an existing or saved draft", async () => {
  const work = ProviderInstanceId.make("codex_work");
  const personal = ProviderInstanceId.make("codex");
  const removed = ProviderInstanceId.make("codex_removed");
  const locked = threadWithHistory("work-account-disabled", 1, {
    instanceId: work,
    model: "gpt-5.4",
  });
  const removedDraft = threadWithHistory("draft-account-removed", 0, {
    instanceId: personal,
    model: "gpt-5.4",
  });
  const disabledThread = threadWithHistory("work-account-with-handoff", 1, {
    instanceId: work,
    model: "gpt-5.4",
  });
  const at = disabledThread.runs[0]!.requestedAt;
  const driver = ProviderDriverKind.make("codex");
  const handoff = {
    ...disabledThread,
    providerThreads: [
      {
        id: ProviderThreadId.make("synthetic-work-provider-thread"),
        driver,
        providerInstanceId: work,
        providerSessionId: null,
        appThreadId: disabledThread.id,
        ownerNodeId: null,
        nativeThreadRef: null,
        nativeConversationHeadRef: null,
        status: "idle" as const,
        firstRunOrdinal: 1,
        lastRunOrdinal: 1,
        handoffIds: [],
        forkedFrom: null,
        pendingBackgroundTasks: [],
        contextUsage: null,
        nativeMetadata: null,
        goal: null,
        createdAt: at,
        updatedAt: at,
      },
    ],
  };
  const providers = [
    { ...CODEX_PROVIDER, instanceId: work, displayName: "Work", enabled: false },
    { ...CODEX_PROVIDER, instanceId: personal, displayName: "Personal" },
  ].map((provider) => ({ ...provider, continuation: { groupKey: "shared-native-home" } }));
  using _environment = installFakeEnvironment([handoff, removedDraft, locked], {
    acceptCommands: true,
    providers,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  useComposerDraftStore
    .getState()
    .setModelSelection(
      scopeThreadRef(ENVIRONMENT_ID, removedDraft.id),
      { instanceId: removed, model: "gpt-5.4" },
      { explicit: true },
    );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${disabledThread.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const sends = () => dispatchedCommands().filter((command) => command.type === "message.dispatch");
  for (const [index, thread] of [handoff, removedDraft].entries()) {
    if (index > 0) await router.navigate({ href: `/${ENVIRONMENT_ID}/${thread.id}` });
    const editor = screen.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
    const choose = page.getByRole("button", { name: "Choose account", exact: true });
    await expect.element(choose, { timeout: 5_000 }).toBeVisible();
    const text = `Draft ${index}`;
    await userEvent.click(editor);
    await userEvent.keyboard(text);
    await expect.element(page.getByRole("button", { name: /Can.t send with/ })).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    await expect.element(editor).toHaveTextContent(text);
    await userEvent.keyboard(" kept");
    await expect.element(editor).toHaveTextContent(`${text} kept`);
    expect(sends()).toHaveLength(index);

    await choose.click();
    await page.getByRole("option", { name: /GPT-5\.4/ }).click({ timeout: 5_000 });
    await expect.element(choose, { timeout: 5_000 }).not.toBeInTheDocument();
    await expect.element(editor).toHaveTextContent(`${text} kept`);
    expect(sends()).toHaveLength(index); // Choosing an account does not auto-submit.
    await userEvent.click(editor);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(sends().slice(index)).toEqual([
        expect.objectContaining({
          threadId: thread.id,
          modelSelection: expect.objectContaining({ instanceId: personal, model: "gpt-5.4" }),
          text: `${text} kept`,
        }),
      ]),
    );
  }

  await router.navigate({ href: `/${ENVIRONMENT_ID}/${locked.id}` });
  const lockedEditor = screen.getByRole("textbox", {
    name: `Message ${locked.title}`,
    exact: true,
  });
  await expect.element(page.getByText(/To continue this chat, restore Work/)).toBeVisible();
  await userEvent.click(lockedEditor);
  await userEvent.keyboard("Keep in the original thread{Enter}");
  await expect.element(lockedEditor).toHaveTextContent("Keep in the original thread");
  expect(sends()).toHaveLength(2);
  await page.getByRole("button", { name: "Open provider settings", exact: true }).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/settings/providers");
    expect(router.state.location.search).toMatchObject({
      machine: ENVIRONMENT_ID,
      instanceId: work,
    });
  });
  expect(sends()).toHaveLength(2);
}, 30_000);
