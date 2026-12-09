import {
  companionCharacterRows,
  companionPoseCount,
} from "@t3tools/client-runtime/composer-companions";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  ProviderInstanceId,
  ProviderDriverKind,
  ProviderThreadId,
  type ModelSelection,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { createModelCapabilities } from "@t3tools/shared/model";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  runningRun,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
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

function withContextUsage(
  thread: FakeThread,
  provider: typeof CODEX_PROVIDER,
  usedTokens: number,
): FakeThread {
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  return {
    ...thread,
    providerThreads: [
      {
        id: ProviderThreadId.make(thread.id + "-provider"),
        driver: ProviderDriverKind.make(provider.driver),
        providerInstanceId: ProviderInstanceId.make(provider.instanceId),
        providerSessionId: null,
        appThreadId: thread.id,
        ownerNodeId: null,
        nativeThreadRef: null,
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: 1,
        lastRunOrdinal: 1,
        handoffIds: [],
        forkedFrom: null,
        pendingBackgroundTasks: [],
        contextUsage: { usedTokens, maxTokens: 100_000 },
        nativeMetadata: null,
        goal: null,
        createdAt: at,
        updatedAt: at,
      },
    ],
  };
}

it("shows active workers beside the selected model and follows effort, clicks and navigation", async () => {
  await page.viewport(1200, 800);
  const codex = ProviderInstanceId.make("codex");
  const rootModel = {
    instanceId: codex,
    model: "gpt-6.2-sol",
    options: [{ id: "reasoningEffort", value: "low" }],
  };
  const root = withContextUsage(
    threadWithHistory("companion-root", 1, rootModel),
    CODEX_PROVIDER,
    12_000,
  );
  const worker = (title: string, selection: ModelSelection) => {
    const thread = threadWithHistory(title, 0, selection);
    return {
      ...thread,
      title,
      workerOf: root.id,
      runs: [
        {
          ...runningRun(thread.id, `${title}-run`, 1, `${title}-message`),
          modelSelection: selection,
          providerInstanceId: selection.instanceId,
        },
      ],
    };
  };
  const claude = withContextUsage(
    worker("Literature review", {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-4-6",
      options: [{ id: "reasoningEffort", value: "xhigh" }],
    }),
    CLAUDE_PROVIDER,
    80_000,
  );
  const luna = worker("Build figures", { instanceId: codex, model: "gpt-6-luna" });
  const neonModel = "gemini-pro-orchestrator-neon";
  const neon = worker("Check integration", {
    instanceId: codex,
    model: neonModel,
    options: [{ id: "reasoningEffort", value: "high" }],
  });
  const harness = ProviderInstanceId.make("deepseek-harness");
  const buddy = ProviderInstanceId.make("codebuddy");
  const accountModel = '["deepseek-account","deepseek-flash"]';
  const idleAccount = threadWithHistory("account-at-rest", 1, {
    instanceId: harness,
    model: accountModel,
  });
  const account = worker("Account channel", { instanceId: harness, model: accountModel });
  const codeBuddyModels = [
    { slug: "hy4flash-free", name: "Hy4 flash", atlas: "hunyuan-hy" },
    { slug: "deepseek-v4.1-flash", name: "DeepSeek-V4.1-Flash", atlas: "deepseek-flash" },
    { slug: "glm-5.4", name: "GLM-5.4", atlas: "glm" },
  ];
  const buddyWorkers = codeBuddyModels.map(({ slug, name }) =>
    worker(name, { instanceId: buddy, model: slug }),
  );
  const unknown = worker("Unmapped worker", { instanceId: codex, model: "unknown-preview" });
  const finished = { ...threadWithHistory("completed-worker", 1), workerOf: root.id };
  const capabilities = createModelCapabilities({
    optionDescriptors: [
      {
        id: "reasoningEffort",
        label: "Reasoning effort",
        type: "select",
        options: [
          { id: "low", label: "Low" },
          { id: "high", label: "High" },
          { id: "max", label: "Max" },
        ],
      },
    ],
  });
  const providers = [
    {
      ...CODEX_PROVIDER,
      models: [
        ...CODEX_PROVIDER.models,
        { slug: rootModel.model, name: "GPT Sol", isCustom: false, capabilities },
        { slug: "gpt-6-luna", name: "GPT Luna", isCustom: false, capabilities: null },
        { slug: neonModel, name: "Gemini Neon", isCustom: false, capabilities: null },
        { slug: "unknown-preview", name: "Unknown Preview", isCustom: false, capabilities: null },
      ],
    },
    CLAUDE_PROVIDER,
    {
      ...CODEX_PROVIDER,
      instanceId: harness,
      driver: "acpRegistry",
      displayName: "DeepSeek Harness",
      models: [
        {
          slug: accountModel,
          name: "DeepSeek V4.1 Flash · 账号",
          isCustom: true,
          capabilities: null,
        },
      ],
    },
    {
      ...CODEX_PROVIDER,
      instanceId: buddy,
      driver: "acpRegistry",
      displayName: "CodeBuddy",
      models: codeBuddyModels.map(({ slug, name }) => ({
        slug,
        name,
        isCustom: false,
        capabilities: null,
      })),
    },
  ];
  using _environment = installFakeEnvironment(
    [root, claude, luna, neon, idleAccount, account, ...buddyWorkers, unknown, finished],
    {
      acceptCommands: true,
      providers,
      projectRoots: { [PROJECT_ID]: root.id },
    },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${root.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const own = screen.getByRole("button", { name: "Transform GPT Sol companion" });
  const row = page.getByTestId("composer-companions");
  const workerLink = row.getByRole("link", { name: claude.title, exact: true });
  await expect.element(own).toBeVisible();
  await expect.element(workerLink).toBeVisible();
  const meterFor = (companion: Element) =>
    page
      .elementLocator(companion.closest('[data-slot="composer-shell"]')!)
      .getByRole("button", { name: "View context usage" });
  const expectMeterBelowInput = (meter: Element) => {
    const rect = meter.getBoundingClientRect();
    const card = meter
      .closest('[data-slot="composer-shell"]')!
      .querySelector('[data-slot="composer-host"]')!
      .getBoundingClientRect();
    expect(rect.top).toBeGreaterThanOrEqual(card.bottom - 1);
    expect(rect.left).toBeGreaterThan((card.left + card.right) / 2);
    expect(rect.right).toBeLessThanOrEqual(Math.min(card.right, window.innerWidth) + 1);
  };
  const form = own.element().closest("form")!;
  const handle = form.querySelector<HTMLElement>("[data-composer-height-handle]")!;
  const editor = form.querySelector<HTMLElement>('[data-testid="composer-editor"]')!;
  const originalHeight = Math.round(editor.getBoundingClientRect().height);
  await expect.element(page.elementLocator(editor)).toHaveFocus();
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await expect.element(page.elementLocator(handle)).toHaveFocus();
  await userEvent.keyboard("{ArrowUp}");
  await expect
    .element(page.elementLocator(handle))
    .toHaveAttribute("aria-valuenow", String(originalHeight + 16));
  expect(Math.round(editor.getBoundingClientRect().height)).toBe(originalHeight + 16);
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.elementLocator(handle))
    .toHaveAttribute("aria-valuenow", String(originalHeight));
  const parentMeter = meterFor(own.element());
  await expect.element(parentMeter).toHaveTextContent("12%");
  expectMeterBelowInput(parentMeter.element());
  await parentMeter.click();
  await expect.element(page.getByRole("dialog", { name: "Context used" })).toBeVisible();
  await userEvent.keyboard("{Escape}");

  expect(row.getByRole("link").elements()).toHaveLength(7);
  for (const { name, atlas } of [
    ...codeBuddyModels,
    { name: account.title, atlas: "deepseek-flash" },
  ]) {
    const art = row.getByRole("link", { name, exact: true }).getByTestId("composer-companion-art");
    await expect.element(art).toHaveAttribute("data-companion-atlas", atlas);
  }
  const neonArt = row.getByRole("link", { name: neon.title }).getByTestId("composer-companion-art");
  await expect.element(neonArt).toHaveAttribute("data-companion-atlas", "gemini-neon");
  await expect.element(neonArt).toHaveAttribute("data-companion-effort", "deep");
  const ownBounds = own.element().getBoundingClientRect();
  const composerBounds = own
    .element()
    .closest("form")
    ?.querySelector("[data-chat-composer-main-surface]")
    ?.getBoundingClientRect();
  expect(ownBounds.width).toBe(72);
  expect(ownBounds.top).toBeLessThan(composerBounds!.top);
  const workerWidth = workerLink.element().getBoundingClientRect().width;
  expect(workerWidth).toBe(48);
  const originalPose = (element: Element) =>
    getComputedStyle(element.querySelector("[data-companion-layer='character']")!);
  const lunaLink = row.getByRole("link", { name: luna.title });
  const solPose = originalPose(own.element());
  const lunaPose = originalPose(lunaLink.element());
  expect(solPose.backgroundImage).toBe(lunaPose.backgroundImage);
  const claudePose = originalPose(workerLink.element());
  expect([lunaPose.backgroundImage, lunaPose.backgroundPositionY]).not.toEqual([
    claudePose.backgroundImage,
    claudePose.backgroundPositionY,
  ]);
  expect(parseFloat(solPose.backgroundPositionY) / ownBounds.width).toBe(
    parseFloat(lunaPose.backgroundPositionY) / workerWidth,
  );
  const originalRow = solPose.backgroundPositionY;
  const sprite = own.element().querySelector("[data-companion-layer='current']");
  expect(sprite!.getBoundingClientRect().width).toBe(96);
  const transparentAtlasSize = async (background: string) => {
    const png = new Image();
    png.src = background.match(/^url\("(.*)"\)$/)?.[1] ?? "";
    await png.decode();
    const corner = document.createElement("canvas").getContext("2d")!;
    corner.drawImage(png, 0, 0, 1, 1, 0, 0, 1, 1);
    expect(corner.getImageData(0, 0, 1, 1).data[3]).toBe(0);
    return [png.naturalWidth, png.naturalHeight];
  };
  expect(await transparentAtlasSize(getComputedStyle(sprite!).backgroundImage)).toEqual([768, 96]);
  const highDensity = matchMedia("(min-resolution: 1.5dppx)").matches;
  expect(await transparentAtlasSize(solPose.backgroundImage)).toEqual(
    highDensity
      ? [192 * companionPoseCount, 192]
      : [96 * companionPoseCount, 96 * companionCharacterRows],
  );
  await userEvent.hover(own);
  await expect.element(own).toHaveAttribute("data-companion-frame", "hover");
  await own.click();
  await expect.element(own).toHaveAttribute("data-companion-frame", "tap");
  const firstCharm = own.element().querySelector('[data-companion-charm="sun"]');
  expect(firstCharm?.getAttribute("data-flight")).toBe("rise");
  (own.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  const nextCharm = own.element().querySelector('[data-companion-charm="sun"]');
  expect(nextCharm?.getAttribute("data-flight")).toBe("arc");
  expect(nextCharm).not.toBe(firstCharm);

  expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);

  const composer = own.element().closest('[data-slot="composer-shell"]')!;
  const modelPicker = page.elementLocator(
    composer.querySelector<HTMLButtonElement>('[data-composer-shortcut~="composer.effort"]')!,
  );
  await modelPicker.click();
  await expect.element(page.getByRole("slider", { name: "Reasoning effort" })).toHaveFocus();
  await userEvent.keyboard("{End}");
  const evolved = own.getByTestId("composer-companion-art");
  await expect.element(evolved).toHaveAttribute("data-companion-effort", "max");
  await expect.element(evolved).toHaveAttribute("data-companion-evolution", "rise");
  expect(evolved.element().querySelector("[data-companion-layer=motif]")).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.element(evolved).not.toHaveAttribute("data-companion-evolution");

  await expect.element(own).not.toHaveAttribute("data-companion-frame", "tap");
  expect(originalPose(own.element()).backgroundPositionY).toBe(originalRow);

  await workerLink.click();
  const child = screen.getByRole("button", { name: "Transform Claude Opus companion" });
  await expect.element(child).toHaveAttribute("data-companion-frame", "working");
  const childMeter = meterFor(child.element());
  await expect.element(childMeter).toHaveTextContent("80%");
  await page.viewport(390, 844);
  await expect.element(childMeter).toBeVisible();
  expectMeterBelowInput(childMeter.element());
  await page.viewport(1200, 800);
  await expect
    .element(child.getByTestId("composer-companion-art"))
    .toHaveAttribute("data-companion-effort", "expert");
  await expect
    .element(child.getByTestId("composer-companion-art"))
    .toHaveAttribute("data-companion-atlas", "claude-opus");
  expect(
    child.element().closest("[data-composer-companions]")?.querySelector("[data-companion-worker]"),
  ).toBeNull();

  await router.navigate({ href: `/${ENVIRONMENT_ID}/${account.id}` });
  await expect
    .element(screen.getByRole("button", { name: "Transform DeepSeek Flash companion" }))
    .toHaveAttribute("data-companion-frame", "working");
  await router.navigate({ href: `/${ENVIRONMENT_ID}/${buddyWorkers[0]!.id}` });
  await expect
    .element(screen.getByRole("button", { name: "Transform Hunyuan HY4 Flash companion" }))
    .toHaveAttribute("data-companion-frame", "working");
  await router.navigate({ href: `/${ENVIRONMENT_ID}/${idleAccount.id}` });
  await expect
    .element(screen.getByRole("button", { name: "Transform DeepSeek Flash companion" }))
    .toHaveAttribute("data-companion-frame", "idle");
  await router.navigate({ href: `/${ENVIRONMENT_ID}/${unknown.id}` });
  const unknownEditor = screen.getByRole("textbox", { name: `Message ${unknown.title}` });
  await expect.element(unknownEditor).toBeVisible();
  expect(
    unknownEditor.element().closest("form")?.querySelector("[data-companion-family]"),
  ).toBeNull();
});
