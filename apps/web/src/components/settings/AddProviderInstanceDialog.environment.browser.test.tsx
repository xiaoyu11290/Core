import "~/index.css";
import * as Cause from "effect/Cause";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage, translateWebSource } from "../../i18n/messages";
import { EnvironmentId, ProviderDriverKind, type AcpRegistrySearchAgent } from "@t3tools/contracts";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";

const actions = vi.hoisted(() => ({
  toast: vi.fn(),
  onOpenChange: vi.fn(),
  canManageProviders: true,
  onCreated: vi.fn(),
  locale: null as "en" | "zh-CN" | null,
}));
const settingsHooks = vi.hoisted(() => ({
  read: vi.fn(() => ({ providerInstances: {} })),
  mutate: vi.fn(),
  useMutation: vi.fn(),
}));
const preparedAgent = vi.hoisted((): AcpRegistrySearchAgent => ({
  id: "kilo",
  name: "Kilo Code",
  version: "4.2.0",
  description: "Kilo ACP agent",
  authors: ["Kilo"],
  license: "Apache-2.0",
  website: null,
  repository: null,
  icon: "https://cdn.agentclientprotocol.com/registry/v1/latest/kilo.svg",
  distribution: "binary",
  integrity: "sha256",
}));

vi.mock("../../i18n/readWebI18n", async (original) => {
  const actual = await original<typeof import("../../i18n/readWebI18n")>();
  return {
    ...actual,
    readWebI18n: () => {
      const locale = actions.locale;
      return locale === null
        ? actual.readWebI18n()
        : {
            locale,
            t: (
              key: Parameters<typeof translateWebMessage>[1],
              values: Parameters<typeof translateWebMessage>[2],
            ) => translateWebMessage(locale, key, values),
          };
    },
  };
});
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: settingsHooks.read as never,
  usePersistEnvironmentProviderInstanceMutation: settingsHooks.useMutation as never,
}));
vi.mock(import("../../state/session"), async (original) => {
  const hasScope = (environmentId: EnvironmentId, scope: string) =>
    environmentId === "remote-device" && scope === "providers:manage" && actions.canManageProviders;
  return {
    ...(await original()),
    useEnvironmentScope: hasScope as never,
    readEnvironmentScope: hasScope as never,
  };
});
vi.mock(import("../ui/toast"), async (original) => {
  const actual = await original();
  return { ...actual, toastManager: { ...actual.toastManager, add: actions.toast } };
});
vi.mock(import("./AcpRegistrySearchStep"), async (original) => ({
  ...(await original()),
  AcpRegistrySearchStep: ((props: {
    onPrepared: (agent: AcpRegistrySearchAgent) => void;
    onManualConfiguration: () => void;
    onLocalConfiguration: () => void;
  }) => (
    <div>
      <button type="button" onClick={() => props.onPrepared(preparedAgent)}>
        Use Kilo Code
      </button>
      <button type="button" onClick={props.onManualConfiguration}>
        Enter registry agent
      </button>
      <button type="button" onClick={props.onLocalConfiguration}>
        Use local command
      </button>
    </div>
  )) as never,
}));
vi.mock(import("./ProviderWizardAuthenticationStep"), async (original) => ({
  ...(await original()),
  ProviderWizardAuthenticationStep: (props: {
    environmentId: string;
    instanceId: string;
    onFinish: () => void;
  }) => (
    <section aria-label="Sign-in step">
      {props.environmentId}/{props.instanceId}
      <button type="button" onClick={props.onFinish}>
        Finish sign-in
      </button>
    </section>
  ),
}));

import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";

const remoteEnvironmentId = EnvironmentId.make("remote-device");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const dialog = (guided = false) => (
  <AddProviderInstanceDialog
    guided={guided}
    open
    environmentId={remoteEnvironmentId}
    environmentLabel="Remote device"
    onOpenChange={actions.onOpenChange}
  />
);
function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  expect(found, `button ${label}`).toBeDefined();
  return found!;
}
const click = (label: string) => act(async () => button(label).click());
const radio = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (element) => element.getAttribute("aria-label") === label,
  );
const input = (selector: string) => {
  const found = document.querySelector<HTMLInputElement>(selector);
  expect(found, selector).not.toBeNull();
  return found!;
};
async function type(selector: string, value: string) {
  await userEvent.fill(input(selector), value);
  await act(async () => input(selector).blur());
}
const signInStep = () => document.querySelector('[aria-label="Sign-in step"]');

async function prepareCodexInstance() {
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(await render(dialog()));
  await click("Configure manually");
  await type("#add-provider-label", "Work");
  await click("Next");
  stack.move();
  return screen;
}

function setup() {
  actions.canManageProviders = true;
  actions.toast.mockReset();
  actions.onOpenChange.mockReset();
  settingsHooks.read.mockReset().mockReturnValue({ providerInstances: {} });
  settingsHooks.mutate.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  settingsHooks.useMutation.mockReset().mockReturnValue(settingsHooks.mutate);
}

describe("AddProviderInstanceDialog environment routing", () => {
  it("waits for a choice and keeps optional fields folded when adding a second account", async () => {
    setup();
    await using screen = await render(dialog(true));
    await expect
      .element(screen.getByRole("radio", { name: "Codex", exact: true }))
      .not.toBeChecked();
    await expect
      .element(screen.getByRole("button", { name: "Configure manually" }))
      .not.toBeInTheDocument();
    const registry = screen.getByRole("button", { name: "Download an ACP adapter" });
    await expect.element(registry).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Show more", exact: true }).click();
    await expect.element(registry).toHaveAttribute("aria-expanded", "false");
    await screen.getByRole("radio", { name: "Codex", exact: true }).click();
    await click("Configure manually");
    await expect.element(screen.getByRole("button", { name: "Add instance" })).toBeVisible();
    await expect.element(screen.getByText("Instance ID", { exact: true })).not.toBeVisible();
    await screen.getByText("Optional configuration", { exact: true }).click();
    await type("#add-provider-label", "Second account");
    await click("Add instance");
    await vi.waitFor(() => expect(settingsHooks.mutate).toHaveBeenCalledOnce());
  });
  it("opens the ACP registry directly when browsing from first-run setup", async () => {
    setup();
    await using screen = await render(
      <AddProviderInstanceDialog
        registryFirst
        open
        environmentId={remoteEnvironmentId}
        environmentLabel="Remote device"
        onOpenChange={actions.onOpenChange}
      />,
    );
    await expect.element(screen.getByRole("button", { name: "Use Kilo Code" })).toBeVisible();
    expect(radio("Codex")).toBeUndefined();
    await expect
      .element(screen.getByRole("button", { name: "Configure manually" }))
      .not.toBeInTheDocument();
    await click("Show more");
    expect(radio("Codex")).toBeDefined();
    expect(settingsHooks.mutate).not.toHaveBeenCalled();
  });
  it("adds local DeepSeek Harness with its native account and API model routes", async () => {
    setup();
    await using _screen = await render(dialog());
    await click("Show more");
    await act(async () => radio("DeepSeek Harness")!.click());
    expect(settingsHooks.mutate).not.toHaveBeenCalled();
    await click("Next");
    await click("Continue to sign-in");
    await expect.element(page.getByRole("region", { name: "Sign-in step" })).toBeVisible();

    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "deepseek-harness",
      instance: {
        driver: "acpRegistry",
        enabled: true,
        displayName: "DeepSeek Harness",
        config: {
          source: "local",
          commandPath: "dsh",
          commandArgs: ["--profile", "acp"],
        },
      },
    });
  });

  it("connects the separate DeepSeek API route after entering its key", async () => {
    setup();
    await using screen = await render(dialog());
    await click("Show more");
    await screen.getByRole("radio", { name: "DeepSeek API" }).click();
    await click("Next");
    await click("Next");
    await expect.element(screen.getByLabelText("DeepSeek API Key")).toBeVisible();
    expect(button("Add instance").disabled).toBe(true);
    await type("#gateway-agent-key", "fixture-api-key");
    await click("Add instance");
    expect(settingsHooks.mutate.mock.calls[0]?.[0]).toMatchObject({
      operation: "create",
      instanceId: "deepseek",
      instance: {
        driver: "claudeAgent",
        config: { gateway: "deepseek" },
        environment: [{ name: "ANTHROPIC_AUTH_TOKEN", value: "fixture-api-key", sensitive: true }],
      },
    });
  });

  it.each([
    [
      "CodeBuddy CLI",
      "codebuddy",
      "acpRegistry",
      { source: "local", commandPath: "codebuddy", commandArgs: ["--acp"] },
    ],
    [
      "MiMo Code",
      "mimo-code",
      "acpRegistry",
      { source: "local", commandPath: "mimo", commandArgs: ["acp"] },
    ],
    [
      "ZCode",
      "zcode",
      "acpRegistry",
      { source: "local", commandPath: "zcode-acp-server", commandArgs: [] },
    ],
  ] as const)(
    "configures %s in the selected environment before adding it",
    async (label, id, driver, config) => {
      setup();
      await using screen = await render(dialog());
      await click("Show more");
      await screen.getByRole("radio", { name: label, exact: true }).click();
      expect(settingsHooks.mutate).not.toHaveBeenCalled();
      await click("Next");
      await click("Continue to sign-in");
      await expect.element(page.getByRole("region", { name: "Sign-in step" })).toBeVisible();
      expect(settingsHooks.mutate).toHaveBeenCalledTimes(1);
      expect(settingsHooks.mutate.mock.calls[0]![0]).toMatchObject({
        operation: "create",
        instanceId: id,
        instance: { driver, enabled: true, ...(config ? { config } : {}) },
      });
    },
  );
  it("adds a separate Ark Coding Plan instance only after the user supplies its key", async () => {
    setup();
    await using screen = await render(dialog());
    await click("Show more");
    await screen.getByRole("radio", { name: "Doubao · Ark Coding Plan" }).click();
    await click("Next");
    await click("Next");
    await expect.element(screen.getByLabelText("Ark Coding Plan API Key")).toBeVisible();
    expect(button("Add instance").disabled).toBe(true);
    await type("#gateway-agent-key", "fixture-ark-key");
    await click("Add instance");
    expect(settingsHooks.mutate.mock.calls[0]?.[0]).toMatchObject({
      operation: "create",
      instanceId: "doubao",
      instance: {
        driver: "claudeAgent",
        config: { gateway: "doubao" },
        environment: [{ name: "ANTHROPIC_AUTH_TOKEN", value: "fixture-ark-key", sensitive: true }],
      },
    });
  });

  it("chooses an unused identity for another account without replacing configured instances", async () => {
    setup();
    settingsHooks.read.mockReturnValue({
      providerInstances: { codex_2: { driver: "codex", enabled: false } },
    });
    await using _screen = await render(dialog());
    await click("Configure manually");
    await click("Next");
    await click("Add instance");
    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "codex_3",
      instance: {
        driver: "codex",
        enabled: true,
        displayName: "Codex",
        config: { setupMode: "existing" },
      },
    });
  });

  it("includes the explicitly added default accent color when creating a provider", async () => {
    setup();
    await using _screen = await render(dialog());
    await click("Show more");
    await click("Use Kilo Code");
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('button[aria-label="Add accent color for Kilo Code"]')!
        .click(),
    );
    await click("Add color");
    await click("Continue to sign-in");

    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "acpRegistry_kilo_code",
      instance: expect.objectContaining({ accentColor: "#2563eb" }),
    });
  });

  it("shows the ACP catalog immediately and keeps additional built-in choices under Show more", async () => {
    setup();
    await page.viewport(820, 600);
    await using _screen = await render(dialog());
    expect(radio("Codex")).toBeDefined();
    expect(radio("fx")).toBeUndefined();
    await expect.element(page.getByRole("button", { name: "Use Kilo Code" })).toBeVisible();

    await click("Show more");
    button("Use Kilo Code");
    await act(async () => radio("fx")!.click());
    const next = button("Next");
    await vi.waitFor(() => {
      const { x, y, width, height } = next.getBoundingClientRect();
      expect(next.contains(document.elementFromPoint(x + width / 2, y + height / 2))).toBe(true);
    });
    await click("Next");
    await click("Next");
    await click("Add instance");
    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "fx",
      instance: { driver: "fx", enabled: true, displayName: "fx" },
    });
  });

  it("awaits an atomic create before closing and retains prepared ACP metadata", async () => {
    setup();
    const mutation = deferred<{ readonly _tag: "Success"; readonly value: unknown }>();
    settingsHooks.mutate.mockReturnValueOnce(mutation.promise);
    await using _screen = await render(dialog());
    await click("Show more");
    await click("Use Kilo Code");

    expect(document.body.textContent).toContain("v4.2.0 · binary");
    await click("Continue to sign-in");
    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "acpRegistry_kilo_code",
      instance: {
        driver: ProviderDriverKind.make("acpRegistry"),
        enabled: true,
        displayName: "Kilo Code",
        config: {
          agentId: "kilo",
          distribution: "auto",
          registryIconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/kilo.svg",
        },
      },
    });
    expect(signInStep()).toBeNull();

    await act(async () => mutation.resolve({ _tag: "Success", value: {} }));
    expect(actions.onOpenChange).not.toHaveBeenCalled();
    expect(signInStep()?.textContent).toContain("remote-device/acpRegistry_kilo_code");
    expect(settingsHooks.mutate).toHaveBeenCalledTimes(1);
    await click("Finish sign-in");
    expect(actions.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("creates a local command in the selected environment and opens its sign-in step", async () => {
    setup();
    await using _screen = await render(dialog());
    await click("Show more");
    await click("Use local command");
    await click("Next");
    expect(document.body.textContent).toContain("Executable is required.");
    expect(settingsHooks.mutate).not.toHaveBeenCalled();

    await type("#add-provider-acpRegistry-manual-commandPath", "dsh");
    const commandArgs = ["--profile", "acp", " literal $(value) ; ", ""];
    for (const [index, argument] of commandArgs.entries()) {
      await click("Add argument");
      if (argument) await type(`input[aria-label="Argument ${index + 1}"]`, argument);
    }
    await click("Add variable");
    await type('input[aria-label="Environment variable name 1"]', "DSH_PROFILE");
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Mark environment variable DSH_PROFILE as sensitive"]',
        )!
        .click(),
    );
    await type('input[aria-label="Environment variable value 1"]', "work");
    await click("Next");
    await type("#add-provider-label", "Deepseek Harness");
    await click("Continue to sign-in");

    expect(settingsHooks.useMutation).toHaveBeenCalledWith(remoteEnvironmentId);
    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "acpRegistry_deepseek_harness",
      instance: {
        driver: "acpRegistry",
        enabled: true,
        displayName: "Deepseek Harness",
        config: { source: "local", commandPath: "dsh", commandArgs },
        environment: [
          expect.objectContaining({ name: "DSH_PROFILE", value: "work", sensitive: false }),
        ],
      },
    });
    expect(signInStep()?.textContent).toContain("remote-device/acpRegistry_deepseek_harness");
    await click("Finish sign-in");
    expect(actions.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("can keep Antigravity's other ACP arguments when switching to the default agent", async () => {
    setup();
    await using _screen = await render(dialog());
    await click("Show more");
    await click("Use local command");
    await type("#add-provider-acpRegistry-manual-commandPath", "agy");
    for (const [index, arg] of ["acp", "--agent=reviewer", "--sandbox"].entries()) {
      await click("Add argument");
      await type(`input[aria-label="Argument ${index + 1}"]`, arg);
    }
    await page.getByRole("button", { name: "Use default agent" }).click();
    expect(input('input[aria-label="Argument 2"]').value).toBe("--sandbox");
    await click("Next");
    await type("#add-provider-label", "Gemini");
    await click("Continue to sign-in");
    await expect.element(page.getByRole("region", { name: "Sign-in step" })).toBeVisible();
    expect(settingsHooks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        instance: expect.objectContaining({
          config: { source: "local", commandPath: "agy", commandArgs: ["acp", "--sandbox"] },
        }),
      }),
    );
  });

  it("rejects a queued save after the provider grant is revoked", async () => {
    setup();
    await using screen = await prepareCodexInstance();
    const save = button("Add instance");
    actions.canManageProviders = false;
    // Click before React renders the revoked grant.
    await act(async () => save.click());

    expect(settingsHooks.mutate).not.toHaveBeenCalled();
    expect(actions.toast).not.toHaveBeenCalled();
    expect(actions.onOpenChange).not.toHaveBeenCalled();
    await screen.rerender(dialog());
    expect(button("Add instance").disabled).toBe(true);
  });
});

it.each(["owned", "raw", "empty", "interrupted"] as const)(
  "uses settlement locale for provider creation failure: %s",
  async (kind) => {
    setup();
    actions.onCreated.mockReset();
    actions.locale = "en";
    using _restore = {
      [Symbol.dispose]() {
        actions.locale = null;
      },
    };
    const cause =
      kind === "interrupted"
        ? Cause.interrupt()
        : Cause.fail(
            kind === "owned"
              ? null
              : new Error(kind === "empty" ? "" : "Literal $& {provider error}"),
          );
    const result = { _tag: "Failure" as const, cause };
    const pending = deferred<typeof result>();
    settingsHooks.mutate.mockReturnValueOnce(pending.promise);
    const surface = (locale: "en" | "zh-CN") => (
      <WebI18nContext
        value={{
          locale,
          appLocale: locale,
          setAppLocale: () => undefined,
          t: (key, values) => translateWebMessage(locale, key, values),
        }}
      >
        <AddProviderInstanceDialog
          open
          environmentId={remoteEnvironmentId}
          environmentLabel="Remote device"
          onOpenChange={actions.onOpenChange}
          onCreated={actions.onCreated}
        />
      </WebI18nContext>
    );
    await using screen = await render(surface("en"));
    await using _drain = {
      async [Symbol.asyncDispose]() {
        await act(async () => {
          pending.resolve(result);
          await pending.promise;
        });
      },
    };
    await click("Configure manually");
    const draft = "  Literal $& {provider}  ";
    await type("#add-provider-label", draft);
    // Read the derived identity while the user is on its step.
    const instanceId = input("#add-provider-instance-id").value;
    await click("Next");
    await click("Add instance");
    expect(settingsHooks.useMutation).toHaveBeenCalledWith(remoteEnvironmentId);
    expect(settingsHooks.mutate).toHaveBeenCalledExactlyOnceWith({
      operation: "create",
      instanceId,
      instance: {
        driver: "codex",
        enabled: true,
        displayName: draft.trim(),
        config: { setupMode: "existing" },
      },
    });
    expect(button("Adding...").disabled).toBe(true);
    await act(async () => button("Adding...").click());
    expect(settingsHooks.mutate).toHaveBeenCalledTimes(1);
    expect(actions.toast).not.toHaveBeenCalled();
    actions.locale = "zh-CN";
    await screen.rerender(surface("zh-CN"));
    await act(async () => {
      pending.resolve(result);
      await pending.promise;
    });
    expect(actions.toast).toHaveBeenCalledExactlyOnceWith({
      type: "error",
      title: "无法接入 Agent",
      description:
        kind === "owned"
          ? "更新失败。"
          : kind === "raw"
            ? "Literal $& {provider error}"
            : kind === "empty"
              ? ""
              : "All fibers interrupted without error",
    });
    expect(button("添加实例").disabled).toBe(false);
    await click(translateWebSource("zh-CN", "Back"));
    expect(input("#add-provider-label").value).toBe(draft);
    expect(actions.onCreated).not.toHaveBeenCalled();
    expect(actions.onOpenChange).not.toHaveBeenCalled();
    actions.locale = "en";
    await screen.rerender(surface("en"));
    expect(actions.toast).toHaveBeenCalledTimes(1);
  },
);

it("uses settlement locale for provider creation success", async () => {
  setup();
  actions.onCreated.mockReset();
  actions.locale = "en";
  using _restore = {
    [Symbol.dispose]() {
      actions.locale = null;
    },
  };
  const result = { _tag: "Success" as const, value: {} };
  const pending = deferred<typeof result>();
  settingsHooks.mutate.mockReturnValueOnce(pending.promise);
  const surface = (locale: "en" | "zh-CN") => (
    <WebI18nContext
      value={{
        locale,
        appLocale: locale,
        setAppLocale: () => undefined,
        t: (key, values) => translateWebMessage(locale, key, values),
      }}
    >
      <AddProviderInstanceDialog
        open
        environmentId={remoteEnvironmentId}
        environmentLabel="Remote device"
        onOpenChange={actions.onOpenChange}
        onCreated={actions.onCreated}
      />
    </WebI18nContext>
  );

  await using screen = await render(surface("en"));
  await using _drain = {
    async [Symbol.asyncDispose]() {
      await act(async () => {
        pending.resolve(result);
        await pending.promise;
      });
    },
  };
  await click("Configure manually");
  const draft = "  Literal $& {provider}  ";
  await type("#add-provider-label", draft);
  const instanceId = input("#add-provider-instance-id").value;
  await click("Next");
  await click("Add instance");
  expect(settingsHooks.useMutation).toHaveBeenCalledWith(remoteEnvironmentId);
  expect(settingsHooks.mutate).toHaveBeenCalledExactlyOnceWith({
    operation: "create",
    instanceId,
    instance: {
      driver: "codex",
      enabled: true,
      displayName: draft.trim(),
      config: { setupMode: "existing" },
    },
  });
  expect(button("Adding...").disabled).toBe(true);
  await act(async () => button("Adding...").click());
  expect(settingsHooks.mutate).toHaveBeenCalledTimes(1);
  expect(actions.onCreated).not.toHaveBeenCalled();
  expect(actions.onOpenChange).not.toHaveBeenCalled();
  expect(actions.toast).not.toHaveBeenCalled();
  actions.locale = "zh-CN";
  await screen.rerender(surface("zh-CN"));
  await act(async () => {
    pending.resolve(result);
    await pending.promise;
  });
  expect(actions.onCreated).toHaveBeenCalledExactlyOnceWith(instanceId, "codex");
  expect(actions.toast).toHaveBeenCalledExactlyOnceWith({
    type: "success",
    title: "已接入 Agent",
    description: `已添加 Codex 实例“${instanceId}”。`,
  });
  expect(actions.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(actions.onCreated.mock.invocationCallOrder[0]).toBeLessThan(
    actions.toast.mock.invocationCallOrder[0]!,
  );
  expect(actions.toast.mock.invocationCallOrder[0]).toBeLessThan(
    actions.onOpenChange.mock.invocationCallOrder[0]!,
  );
  actions.locale = "en";
  await screen.rerender(surface("en"));
  expect(actions.toast).toHaveBeenCalledTimes(1);
  expect(actions.onCreated).toHaveBeenCalledTimes(1);
  expect(actions.onOpenChange).toHaveBeenCalledTimes(1);
});
