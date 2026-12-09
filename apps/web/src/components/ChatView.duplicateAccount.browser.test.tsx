import { createMemoryHistory } from "@tanstack/react-router";
import { ProviderInstanceId, ProviderDriverKind, type ServerConfig } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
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

const first = ProviderInstanceId.make("codex");
const second = ProviderInstanceId.make("synthetic_private_b");
const configForBoth = (config: ServerConfig): ServerConfig => {
  const instance = {
    driver: ProviderDriverKind.make("codex"),
    displayName: "Studio",
    enabled: true,
    accentColor: "#224466",
  };
  return {
    ...config,
    settings: {
      ...config.settings,
      providerInstances: {
        ...config.settings.providerInstances,
        [first]: instance,
        [second]: instance,
      },
    },
  };
};
// Only the in-memory transport changes: present both synthetic accounts as configured.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  const driver: FakeDriver = {
    ...fakeDriver,
    connect: (entry) =>
      fakeDriver.connect(entry).pipe(
        Effect.map((lease) => ({
          ...lease,
          session: {
            ...lease.session,
            initialConfig: lease.session.initialConfig.pipe(Effect.map(configForBoth)),
            subscribeServerConfig: () =>
              lease.session
                .subscribeServerConfig()
                .pipe(
                  Stream.map((event) =>
                    event.type === "snapshot"
                      ? { ...event, config: configForBoth(event.config) }
                      : event,
                  ),
                ),
          },
        })),
      ),
  };
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, driver) };
});
vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it("distinguishes equal model and account names before an explicit send", async () => {
  const thread = threadWithHistory("duplicate-route", 0, { instanceId: first, model: "gpt-5.4" });
  const snapshots = [first, second].map((instanceId) => ({
    ...CODEX_PROVIDER,
    instanceId,
    displayName: "Studio",
    accentColor: "#224466",
  }));
  using _environment = installFakeEnvironment([thread], {
    providers: snapshots,
    acceptCommands: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    appLocale: "en",
  });
  const history = createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] });
  const router = getRouter(history);
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const trigger = page.getByRole("button", { name: /GPT-5\.4.*Studio.*#[A-Z0-9]+/ });
  await expect.element(trigger, { timeout: 6_000 }).toBeVisible();
  const markerOf = (label: string | null | undefined) => {
    const tag = label?.match(/#[A-Z0-9]+(?:-\d+)?/u)?.[0];
    expect(tag).toBeTruthy();
    return tag!;
  };
  const initial = markerOf(trigger.element().getAttribute("aria-label"));
  await expect
    .element(trigger.getByText(initial, { exact: true }), { timeout: 3_000 })
    .toBeVisible();
  await trigger.click();
  const search = page.getByPlaceholder("Search models...");
  await userEvent.type(search, "GPT-5.4");
  const rows = page.getByRole("option", { name: /GPT-5\.4.*Studio.*#/ });
  await expect.poll(() => rows.all().length).toBe(2);
  const options = rows.all();
  const alternate = options.find((option) => markerOf(option.element().textContent) !== initial)!;
  const chosen = markerOf(alternate.element().textContent);
  await expect
    .element(alternate.getByText(chosen, { exact: true }), { timeout: 3_000 })
    .toBeVisible();
  // Keyboard highlight follows the real combobox; confirm what it announces before Enter.
  for (let i = 0; i <= options.length; i++) {
    const id = search.element().getAttribute("aria-activedescendant");
    if (id && document.getElementById(id)?.textContent?.includes(chosen)) break;
    await userEvent.keyboard("{ArrowDown}");
  }
  const active = search.element().getAttribute("aria-activedescendant");
  expect(active && document.getElementById(active)?.textContent).toContain(chosen);
  await userEvent.keyboard("{Enter}");
  await expect
    .element(trigger.getByText(chosen, { exact: true }), { timeout: 3_000 })
    .toBeVisible();
  expect(trigger.element().getAttribute("aria-label")).toContain(chosen);
  const sends = () => dispatchedCommands().filter((c) => c.type === "message.dispatch");
  expect(sends()).toHaveLength(0);
  const editor = screen.getByRole("textbox", { name: /Message/ });
  await userEvent.click(editor);
  await userEvent.keyboard("Synthetic choice{Enter}");
  await vi.waitFor(() =>
    expect(sends()).toEqual([
      expect.objectContaining({
        threadId: thread.id,
        text: "Synthetic choice",
        modelSelection: expect.objectContaining({ instanceId: second, model: "gpt-5.4" }),
      }),
    ]),
  );
  await router.navigate({ to: "/settings/providers", search: { machine: ENVIRONMENT_ID } });
  for (const marker of [chosen, initial]) {
    const group = page.getByRole("group", { name: `Studio ${marker}`, exact: true });
    await expect.element(group.getByText(marker, { exact: true })).toBeVisible();
  }
});
