import {
  DEFAULT_CLIENT_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
} from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { fakeTimers, render } from "../../../test/render";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage } from "../../i18n/messages";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";

it("keeps model quotas scoped to each channel and disables only a confirmed empty model", async () => {
  const checkedAt = "2026-11-21T04:00:00.000Z";
  using _clock = fakeTimers({ now: Date.parse(checkedAt) });
  const instanceId = ProviderInstanceId.make("codex-test");
  const models = ["Empty", "Available", "Unknown"].map((name) => ({
    slug: name.toLowerCase(),
    name,
    isCustom: false,
    capabilities: {},
  }));
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt,
      models,
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt,
        windows: [
          { id: "pool-a", kind: "weekly", label: "A", modelIds: ["empty"], usedPercent: 100 },
          {
            id: "pool-b",
            kind: "weekly",
            label: "Weekly",
            labelDescriptor: { code: "weekly" },
            modelIds: ["available"],
            usedPercent: 64,
          },
          {
            id: "session",
            kind: "session",
            label: "Session",
            labelDescriptor: { code: "session" },
            windowDurationMins: 300,
            modelIds: ["available"],
            usedPercent: 20,
          },
        ],
      },
    },
  ]);
  const pick = vi.fn();
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={instanceId}
      model="available"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map([[instanceId, models]])}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={pick}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const empty = page.getByRole("option", { name: /Empty/ });
  await expect.element(empty).toHaveAttribute("aria-disabled", "true");
  await expect
    .element(empty.getByRole("img", { name: /Quota exhausted|渠道额度已用尽/ }))
    .toBeVisible();
  const quota = page.getByRole("option", { name: /Available/ }).getByRole("img", { name: /36%/ });
  await expect.element(quota).toHaveAccessibleName(/5 h 80% · Weekly 36%/);
  expect(quota.element().querySelectorAll("[data-model-quota-ring]")).toHaveLength(2);
  expect(quota.element().textContent).toBe("");
  await page
    .getByRole("option", { name: /Unknown/ })
    .getByRole("img", { name: /No current quota reported|暂无该模型的有效额度数据/ })
    .click();
  expect(pick).toHaveBeenCalledWith(instanceId, "unknown");
});

it("keeps each registry image when adding a model from another ACP agent", async () => {
  const icons = [
    "https://cdn.agentclientprotocol.com/registry/icons/picker-explicit.svg",
    "https://cdn.agentclientprotocol.com/registry/v1/latest/picker-by-id.svg",
  ];
  const cache = await caches.open("t3-acp-registry-icons-v1");
  await using _cachedIcons = {
    async [Symbol.asyncDispose]() {
      await Promise.all(icons.map((url) => cache.delete(url)));
    },
  };
  for (const [index, url] of icons.entries()) {
    await cache.put(
      url,
      new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${11 + index * 6}" height="10"><path d="M0 0h10v10H0z"/></svg>`,
        { headers: { "content-type": "image/svg+xml" } },
      ),
    );
  }
  const entries = deriveProviderInstanceEntries(
    ["First", "Second"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: `${name} agent`,
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        {
          slug: name.toLowerCase(),
          name: `${name} model`,
          isCustom: false,
          capabilities: {},
        },
      ],
      slashCommands: [],
      skills: [],
    })),
  ).map((entry, index) => ({
    ...entry,
    ...(index === 0 ? { acpRegistryIconUrl: icons[0] } : { acpRegistryAgentId: "picker-by-id" }),
  }));
  const first = { instanceId: entries[0]!.instanceId, model: "first" };
  const options = new Map(entries.map((entry) => [entry.instanceId, entry.models]));

  function Picker() {
    const [selection, setSelection] = useState<ReadonlyArray<ModelSelection>>([first]);
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={first.instanceId}
        model={first.model}
        {...(selection.length > 1 ? { selectedModels: selection } : {})}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        onToggleModel={(instanceId, model) => setSelection([...selection, { instanceId, model }])}
        onInstanceModelChange={(instanceId, model) => setSelection([{ instanceId, model }])}
      />
    );
  }

  await using screen = await render(<Picker />);
  const imageWidths = () =>
    Array.from(
      screen.container.querySelectorAll<HTMLImageElement>("[data-chat-provider-model-picker] img"),
      (image) => image.naturalWidth,
    );
  await vi.waitFor(() => expect(imageWidths()).toEqual([11]));
  await screen.getByRole("button", { name: "First model", exact: true }).click();
  await page.getByRole("button", { name: "Second agent", exact: true }).click();
  await userEvent.keyboard("{Shift>}");
  try {
    await page.getByRole("option", { name: /Second model/ }).click();
  } finally {
    await userEvent.keyboard("{/Shift}");
  }
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(imageWidths()).toEqual([11, 17]));
});

it("chooses a model, edits its options and opens its settings from one composer picker", async () => {
  const instanceId = ProviderInstanceId.make("codex");
  const otherId = ProviderInstanceId.make("second-provider");
  const entries = deriveProviderInstanceEntries(
    [instanceId, otherId].map(
      (id) =>
        ({
          instanceId: id,
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          installed: true,
          version: null,
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-01-01T00:00:00.000Z",
          models: [],
          slashCommands: [],
          skills: [],
        }) as const,
    ),
  );
  const options = new Map([
    [
      instanceId,
      [
        { slug: "original", name: "Original model" },
        { slug: "second", name: "Second model" },
        { slug: "plain", name: "Plain model" },
      ],
    ],
    [otherId, [{ slug: "other", name: "Another provider model" }]],
  ]);
  // The last level is the selected one; "plain" has no effort to pick.
  const levels: Record<string, ReadonlyArray<string>> = {
    original: ["Low", "High"],
    second: ["Medium"],
    plain: [],
  };

  const manageModels = vi.fn();
  function Picker() {
    const [model, setModel] = useState("original");
    return (
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        triggerAriaLabel="Choose model"
        onOpenProviderSetup={manageModels}
        onInstanceModelChange={(_, selected) => setModel(selected)}
        renderEffortColumn={(modelButton) => (
          <>
            {modelButton}
            {(levels[model] ?? []).map((level, index, all) => (
              <button
                key={level}
                type="button"
                role="radio"
                aria-checked={index === all.length - 1}
                data-effort-row
                data-effort-level
              >
                {level}
              </button>
            ))}
          </>
        )}
      />
    );
  }

  await using screen = await render(
    <div style={{ position: "fixed", bottom: 16, insetInlineStart: "50%" }}>
      <Picker />
    </div>,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(page.getByRole("radio", { name: "High" })).toHaveFocus();
  await page.getByRole("button", { name: /Models.*Original model/i }).click();
  await expect.element(search).toHaveFocus();
  await expect.element(page.getByRole("option", { name: /Another provider model/ })).toBeVisible();
  await search.fill("Another provider");
  await expect.element(page.getByRole("option", { name: /Another provider model/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /Second model/ })).not.toBeInTheDocument();
  await search.fill("");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("radio", { name: "High" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(search).toHaveFocus();

  await page.getByRole("option", { name: /Second model/ }).click();
  await expect.element(search).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(search).toHaveFocus();
  await page.getByRole("button", { name: "Manage models" }).click();
  expect(manageModels).toHaveBeenCalledWith(instanceId, "models");
  await expect.element(search).not.toBeInTheDocument();

  const trigger = screen.getByRole("button", { name: "Choose model" });
  (trigger.element() as HTMLElement).dataset.openToEffort = "true";
  await trigger.click();
  await expect.element(page.getByRole("radio", { name: "Medium" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger).toHaveAttribute("aria-expanded", "false");
});

it("selects a model from a separate Codex connection by its instance ID", async () => {
  const ids = [ProviderInstanceId.make("codex_work"), ProviderInstanceId.make("codex_personal")];
  const checkedAt = "2026-12-10T12:00:00.000Z";
  const entries = deriveProviderInstanceEntries(
    ids.map((instanceId, index) => ({
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      displayName: index === 0 ? "Work" : "Personal",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt,
      models: [
        {
          slug: "shared-model",
          name: index === 0 ? "Shared work model" : "Shared personal model",
          isCustom: false,
          capabilities: null,
        },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const onSelect = vi.fn();
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={ids[0]!}
      model="shared-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={onSelect}
    />,
  );

  await screen.getByRole("button", { name: "Choose model" }).click();
  await page.getByPlaceholder("Search models...").fill("Shared personal model");
  await page.getByRole("option", { name: /Shared personal model/ }).click();
  expect(onSelect.mock.calls).toEqual([[ids[1], "shared-model"]]);
});

it.each([
  ["cursor", "auto"],
  ["kiro", "default"],
] as const)(
  "keeps the reserved %s model ID when selecting localized automatic mode and switching locale",
  async (driver, modelId) => {
    const instanceId = ProviderInstanceId.make(driver);
    const entries = deriveProviderInstanceEntries([
      {
        instanceId,
        driver: ProviderDriverKind.make(driver),
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: "2026-01-01T00:00:00.000Z",
        models: [
          {
            slug: modelId,
            name: "Auto",
            isDefault: true,
            aliases: ["auto"],
            isCustom: false,
            capabilities: {},
          },
        ],
        slashCommands: [],
        skills: [],
      },
    ]);
    const onSelect = vi.fn();
    const picker = (locale: "en" | "zh-CN") => (
      <WebI18nContext
        value={{
          locale,
          appLocale: locale,
          setAppLocale: () => undefined,
          t: (key, values) => translateWebMessage(locale, key, values),
        }}
      >
        <ProviderModelPicker
          environmentId={null}
          activeInstanceId={instanceId}
          model={modelId}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={new Map([[instanceId, entries[0]!.models]])}
          onInstanceModelChange={onSelect}
        />
      </WebI18nContext>
    );
    await using screen = await render(picker("zh-CN"));
    await userEvent.click(screen.getByRole("button", { name: "自动", exact: true }));
    await userEvent.click(page.getByRole("option", { name: /自动/ }));
    expect(onSelect).toHaveBeenCalledWith(instanceId, modelId);
    await userEvent.keyboard("{Escape}");
    await screen.rerender(picker("en"));
    await expect.element(screen.getByRole("button", { name: "Auto", exact: true })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Auto", exact: true }));
    await expect.element(page.getByRole("option", { name: /Auto/ })).toBeVisible();
    await userEvent.keyboard("{Escape}");
  },
);
it("opens on the active provider when every favorite belongs to a disabled provider", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: name === "Codex",
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        {
          slug: name.toLowerCase(),
          name: `${name} model`,
          isCustom: false,
          capabilities: {},
        },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex, claude] = entries;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [{ provider: claude!.instanceId, model: "claude" }],
  });
  using _settings = {
    [Symbol.dispose]: () => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS),
  };

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(page.getByRole("option", { name: /Codex model/ })).toBeVisible();
});

it("keeps the touch keyboard down while choosing a provider", async () => {
  const entries = deriveProviderInstanceEntries(
    ["Codex", "Claude"].map((name) => ({
      instanceId: ProviderInstanceId.make(name.toLowerCase()),
      driver: ProviderDriverKind.make(name.toLowerCase()),
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        {
          slug: name.toLowerCase(),
          name: `${name} model`,
          isCustom: false,
          capabilities: {},
        },
      ],
      slashCommands: [],
      skills: [],
    })),
  );
  const [codex] = entries;
  const matchMedia = window.matchMedia.bind(window);
  using _touch = vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query === "(pointer: coarse)"
      ? ({
          matches: true,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as MediaQueryList)
      : matchMedia(query),
  );

  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={codex!.instanceId}
      model="codex"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={new Map(entries.map((entry) => [entry.instanceId, entry.models]))}
      triggerAriaLabel="Choose model"
      onInstanceModelChange={() => {}}
    />,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  const popup = search.element().closest('[data-slot="popover-popup"]');
  await vi.waitFor(() => expect(document.activeElement).toBe(popup));

  await page.getByRole("button", { name: /^Claude/ }).click();
  await expect.element(page.getByRole("option", { name: /Claude model/ })).toBeVisible();
  await expect.element(search).not.toHaveFocus();
});
