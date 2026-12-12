import { createMemoryHistory } from "@tanstack/react-router";
import {
  CommandId,
  CoreProjectError,
  ORCHESTRATION_V2_WS_METHODS,
  ProviderInstanceId,
  WS_METHODS,
  type CoreDecision,
  type CoreProposal,
  type ThreadId,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import appCss from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

async function chooseDuplicateAccountAt(width: number) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  await using _restoreViewport = {
    async [Symbol.asyncDispose]() {
      style.remove();
      await page.viewport(viewport.width, viewport.height);
    },
  };
  await page.viewport(width, width === 320 ? 568 : 640);
  const first = ProviderInstanceId.make("private-fixture-one");
  const second = ProviderInstanceId.make("private-fixture-two");
  const unique = ProviderInstanceId.make("private-fixture-unique");
  const missing = ProviderInstanceId.make("private-fixture-missing");
  const unnamed = ProviderInstanceId.make("private-fixture-unnamed");
  const makeChoice = (instanceId: ProviderInstanceId) => ({
    instanceId,
    model: "gpt-5.4",
    options: [{ id: "effort", value: "high" }],
  });
  const main = threadWithHistory("dispatch-account-fixture", 1, makeChoice(first));
  using _environment = installFakeEnvironment([main], {
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
    providers: [
      { ...CODEX_PROVIDER, instanceId: second, displayName: "Studio" },
      { ...CODEX_PROVIDER, instanceId: unique, displayName: "Desk" },
      { ...CODEX_PROVIDER, instanceId: first, displayName: "Studio" },
      { ...CODEX_PROVIDER, instanceId: unnamed, displayName: unnamed },
    ],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const recommendation = makeChoice(first);
  const alternate = makeChoice(second);
  const proposal: CoreProposal = {
    id: CommandId.make("dispatch-choice-account"),
    threadId: main.id,
    title: "Plan fixture",
    deadline: 4_102_444_800_000,
    recommendation,
    choices: [
      makeChoice(missing),
      alternate,
      makeChoice(unique),
      recommendation,
      makeChoice(unnamed),
    ],
  };
  const chosen = Deferred.makeUnsafe<void>();
  using _cards = answerRpc(WS_METHODS.coreProposals, ({ threadId }: { threadId: ThreadId }) =>
    threadId === main.id
      ? Stream.concat(
          Stream.succeed([proposal]),
          Stream.fromEffect(Deferred.await(chosen).pipe(Effect.as([]))),
        )
      : Stream.never,
  );
  const decisions: CoreDecision[] = [];
  using _decide = answerRpc(WS_METHODS.coreDecision, (input: CoreDecision) =>
    Effect.gen(function* () {
      decisions.push(input);
      yield* Deferred.succeed(chosen, undefined);
    }),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  const container = document.createElement("div");
  container.id = "root";
  await using screen = await render(<AppRoot router={router} />, { router: false, container });
  const card = screen.getByRole("region", { name: "Confirm the worker model" });
  const trigger = card.getByRole("button", { name: "Choose a model and start" });
  const cancel = card.getByRole("button", { name: "Cancel", exact: true });
  await expect.element(trigger).toBeVisible();
  const horizontallyInside = (element: Element, label: string, parent?: Element) => {
    const bounds = element.getBoundingClientRect();
    const outer = parent?.getBoundingClientRect();
    expect(bounds.width, label).toBeGreaterThan(0);
    expect(bounds.left, label).toBeGreaterThanOrEqual(Math.max(0, outer?.left ?? 0) - 1);
    expect(bounds.right, label).toBeLessThanOrEqual(Math.min(width, outer?.right ?? width) + 1);
  };
  const noHorizontalScroll = (element: Element, label: string) =>
    expect(element.scrollWidth, label).toBeLessThanOrEqual(element.clientWidth + 1);
  const unobstructed = (element: Element, label: string) => {
    const rect = element.getBoundingClientRect();
    const target = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    expect(element.contains(target), label).toBe(true);
  };
  const recommendationBadge = card.getByText(/^#[A-Z0-9]+(?:-\d+)?$/u);
  await expect.element(recommendationBadge).toBeVisible();
  expect(window.innerWidth).toBe(width);
  horizontallyInside(card.element(), "card");
  horizontallyInside(recommendationBadge.element(), "recommended account marker", card.element());
  for (const action of card.getByRole("button").elements()) {
    horizontallyInside(action, action.textContent ?? "card action", card.element());
  }
  noHorizontalScroll(card.element(), "card");
  noHorizontalScroll(document.documentElement, "page");
  const recommendedMarker = recommendationBadge.element().textContent;
  expect(recommendationBadge.element().parentElement?.textContent).toContain("Studio");
  (trigger.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  const picker = page.getByRole("dialog");
  const named = picker.getByRole("button", { name: /GPT-5\.4.*Studio.*#/i });
  await expect.poll(() => named.elements().length).toBe(2);
  const warning = picker.getByText(/^The countdown keeps running\./u);
  await expect.element(warning).toBeVisible();
  await vi.waitFor(() => {
    horizontallyInside(picker.element(), "model picker");
    horizontallyInside(warning.element(), "pre-selection warning", picker.element());
    const warningRect = warning.element().getBoundingClientRect();
    const popupRect = picker.element().getBoundingClientRect();
    expect(warningRect.top, "warning top").toBeGreaterThanOrEqual(Math.max(0, popupRect.top) - 1);
    expect(warningRect.bottom, "warning bottom").toBeLessThanOrEqual(
      Math.min(window.innerHeight, popupRect.bottom) + 1,
    );
    unobstructed(warning.element(), "pre-selection warning is not covered");
    noHorizontalScroll(picker.element(), "model picker");
    noHorizontalScroll(document.documentElement, "page with model picker");
    for (const option of named.all()) {
      const badge = option.getByText(/^#[A-Z0-9]+(?:-\d+)?$/u).element();
      const name = option.getByText("Studio", { exact: true }).element();
      horizontallyInside(option.element(), "account option", picker.element());
      horizontallyInside(badge, "distinct account marker", option.element());
      noHorizontalScroll(name, "visible account name");
      noHorizontalScroll(badge, "visible account marker");
    }
  });
  const tags = named.elements().map((el) => el.textContent?.match(/#[A-Z0-9]+(?:-\d+)?/u)?.[0]);
  expect(tags).toContain(recommendedMarker);
  const intended = tags.find((tag) => tag && tag !== recommendedMarker);
  expect(intended).toBeTruthy();
  const uniqueOption = picker.getByRole("button", { name: /GPT-5\.4.*Desk/i });
  await expect.element(uniqueOption).toBeVisible();
  expect(uniqueOption.element().textContent).not.toContain("#");
  await expect.element(picker.getByRole("button", { name: /GPT-5\.4.*Unknown/i })).toBeVisible();
  await expect.element(picker.getByRole("button", { name: /GPT-5\.4.*Codex/i })).toBeVisible();
  for (const rawId of [first, second, unique, missing, unnamed]) {
    expect(picker.element().textContent).not.toContain(rawId);
    expect(card.element().textContent).not.toContain(rawId);
  }
  await userEvent.keyboard("{Escape}");
  await expect.element(picker).not.toBeInTheDocument();
  await expect.element(trigger).toHaveFocus();
  await userEvent.keyboard("{Tab}");
  await expect.element(cancel).toHaveFocus();
  horizontallyInside(cancel.element(), "focused Cancel", card.element());
  unobstructed(cancel.element(), "focused Cancel is visible and not covered");
  expect(decisions).toEqual([]);
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}{Enter}");
  const search = picker.getByRole("textbox", { name: "Search models or reasoning levels" });
  await search.fill(missing);
  await expect.element(picker.getByText("No matching models or reasoning levels")).toBeVisible();
  await search.fill(intended!);
  await expect.poll(() => picker.getByRole("button").elements().length).toBe(1);
  (search.element() as HTMLInputElement).focus();
  await userEvent.keyboard("{Tab}");
  await expect.element(picker.getByRole("button", { name: new RegExp(intended!) })).toHaveFocus();
  expect(decisions).toEqual([]);
  await userEvent.keyboard("{Enter}");
  await expect.element(card).not.toBeInTheDocument();
  expect(decisions).toEqual([
    { id: proposal.id, threadId: main.id, action: "choose", selection: alternate },
  ]);
}

it.each([320, 360])(
  "fits duplicate dispatch accounts and their warning before an explicit keyboard choice at %ipx",
  chooseDuplicateAccountAt,
);

it("edits a batch locally then starts only the displayed workers in one decision", async () => {
  const main = threadWithHistory("batch-dispatch-root", 1);
  using _environment = installFakeEnvironment([main], {
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
    acceptCommands: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const recommendation = main.runs[0]!.modelSelection;
  const alternate = { instanceId: recommendation.instanceId, model: "audit-fixture" };
  const batchId = CommandId.make("demo-batch");
  const second = CommandId.make("demo-check");
  const first = {
    id: batchId,
    batchId,
    threadId: main.id,
    title: "Produce",
    recommendation,
    choices: [recommendation, alternate],
    deadline: 4_102_444_800_000,
  };
  const sent = Deferred.makeUnsafe<void>();
  using _cards = answerRpc(WS_METHODS.coreProposals, ({ threadId }: { threadId: ThreadId }) =>
    threadId === main.id
      ? Stream.concat(
          Stream.succeed([first, { ...first, id: second, title: "Review" }]),
          Stream.fromEffect(Deferred.await(sent).pipe(Effect.as([]))),
        )
      : Stream.never,
  );
  const decisions: CoreDecision[] = [];
  using _decide = answerRpc(WS_METHODS.coreDecision, (input: CoreDecision) =>
    Effect.gen(function* () {
      decisions.push(input);
      yield* Deferred.succeed(sent, undefined);
    }),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  const container = document.createElement("div");
  container.id = "root";
  await using screen = await render(<AppRoot router={router} />, { router: false, container });
  const batch = screen.getByRole("region", { name: "Confirm assignments" });
  await expect.element(batch).toBeVisible();
  await batch.getByRole("button", { name: /Review/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /audit-fixture/i })
    .click();
  expect(decisions).toEqual([]);
  await batch.getByRole("button", { name: "Start all" }).click();
  await expect.element(batch).not.toBeInTheDocument();
  expect(decisions).toEqual([
    {
      id: batchId,
      threadId: main.id,
      action: "choose",
      batch: [{ id: batchId }, { id: second, selection: alternate }],
    },
  ]);
});

it("a late Cancel sends the clicked proposal ID once and leaves its sibling and running task alone", async () => {
  const main = threadWithHistory("cancel-dispatch-root", 1);
  using _environment = installFakeEnvironment([main], {
    projectOrganization: true,
    coreProjectTasks: true,
    projectRoots: { [PROJECT_ID]: main.id },
    acceptCommands: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    appLocale: "en",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const model = main.runs[0]!.modelSelection;
  const makeCard = (key: string, title: string): CoreProposal => ({
    id: CommandId.make(key),
    threadId: main.id,
    title,
    recommendation: model,
    choices: [model],
    deadline: 4_102_444_800_000, // server deadline in 2100; the socket supplies the authoritative race outcome
  });
  const selected = makeCard("proposal-diagram", "Revise diagram");
  const sibling = makeCard("proposal-checklist", "Review checklist");
  const timerWon = Deferred.makeUnsafe<void>();
  using _cards = answerRpc(WS_METHODS.coreProposals, ({ threadId }: { threadId: ThreadId }) =>
    threadId === main.id
      ? Stream.concat(
          Stream.succeed([selected, sibling]),
          Stream.fromEffect(Deferred.await(timerWon).pipe(Effect.as([sibling]))),
        )
      : Stream.never,
  );
  const decisions: CoreDecision[] = [];
  using _decide = answerRpc(WS_METHODS.coreDecision, (input: CoreDecision) =>
    Effect.gen(function* () {
      decisions.push(input);
      // The timer already confirmed this card. The stream removes it as the error comes back.
      yield* Deferred.succeed(timerWon, undefined);
      return yield* new CoreProjectError({ message: "这张派单已确认，取消未生效。" });
    }),
  );
  const launch = vi.fn(() => Effect.die("Unexpected thread launch"));
  using _noLaunch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, launch);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const cards = screen.getByRole("region", { name: "Confirm the worker model" });
  const first = cards.filter({ hasText: selected.title });
  const other = cards.filter({ hasText: sibling.title });
  await expect.element(first).toBeVisible();
  await expect.element(other).toBeVisible();

  const before = dispatchedCommands().length;
  await first.getByRole("button", { name: "Cancel", exact: true }).click();

  const message = page.getByText("Already confirmed. The cancellation didn’t take effect.", {
    exact: true,
  });
  await expect.element(message).toBeVisible();
  await expect.element(first).not.toBeInTheDocument();
  await expect.element(other.getByRole("button", { name: "Cancel", exact: true })).toBeEnabled();
  expect(message.elements()).toHaveLength(1);
  expect(decisions).toEqual([{ id: selected.id, threadId: main.id, action: "cancel" }]);
  expect(dispatchedCommands().slice(before)).toEqual([]);
  expect(launch).not.toHaveBeenCalled();
});

it.each([
  {
    language: "zh" as const,
    deadline: 4_102_444_800_000,
    action: "选择模型并开始",
    help: "倒计时不会暂停。在结束前选择模型会立即开始任务；否则将使用推荐模型自动开始。",
  },
  {
    language: "en" as const,
    deadline: 1,
    action: "Choose a model and start",
    help: "Time is up. The recommended model is due to start.",
  },
  {
    language: "en" as const,
    deadline: null,
    action: "Choose a model and start",
    help: "Choosing a model starts this task immediately.",
  },
])(
  "explains dispatch before a keyboard choice ($language, deadline $deadline)",
  async ({ language, deadline, action, help }) => {
    const main = threadWithHistory(`choose-dispatch-${deadline ?? "unarmed"}`, 1);
    using _environment = installFakeEnvironment([main], {
      projectOrganization: true,
      coreProjectTasks: true,
      projectRoots: { [PROJECT_ID]: main.id },
    });
    const previous = getClientSettings();
    using _restore = {
      [Symbol.dispose]() {
        __setClientSettingsForTests(previous);
      },
    };
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      language,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    startI18n();
    await whenLocaleReady();
    const model = main.runs[0]!.modelSelection;
    const alternate = { ...model, model: "alternate-worker" };
    const card: CoreProposal = {
      id: CommandId.make(`choose-proposal-${deadline ?? "unarmed"}`),
      threadId: main.id,
      title: "Summarize the fixture",
      recommendation: model,
      choices: [model, alternate],
      deadline,
    };
    const finished = Deferred.makeUnsafe<void>();
    using _cards = answerRpc(WS_METHODS.coreProposals, ({ threadId }: { threadId: ThreadId }) =>
      threadId === main.id
        ? Stream.concat(
            Stream.succeed([card]),
            Stream.fromEffect(Deferred.await(finished).pipe(Effect.as([]))),
          )
        : Stream.never,
    );
    const decisions: CoreDecision[] = [];
    using _decide = answerRpc(WS_METHODS.coreDecision, (input: CoreDecision) =>
      Effect.gen(function* () {
        decisions.push(input);
        if (input.action !== "shown") yield* Deferred.succeed(finished, undefined);
      }),
    );
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${main.id}`] }),
    );
    await router.load();
    await using screen = await render(<AppRoot router={router} />, { router: false });
    const cardRegion = screen.getByRole("region").filter({ hasText: card.title });
    const trigger = cardRegion.getByRole("button", { name: action, exact: true });
    await expect.element(trigger).toBeVisible();
    if (deadline !== null) {
      const timer = cardRegion.getByRole("timer");
      expect(timer.element().textContent).toContain(
        language === "zh" ? "秒后使用推荐模型自动开始" : help,
      );
      await expect.element(timer).toHaveAttribute("aria-live", "off");
    } else {
      await expect
        .element(cardRegion.getByText("Waiting for countdown", { exact: true }))
        .toBeVisible();
    }
    (trigger.element() as HTMLButtonElement).focus();
    await userEvent.keyboard("{Enter}");
    const search = page.getByRole("textbox", {
      name: language === "zh" ? "搜索模型或思考强度" : "Search models or reasoning levels",
    });
    await expect.element(page.getByRole("dialog").getByText(help, { exact: true })).toBeVisible();
    await expect.element(search).toHaveAccessibleDescription(help);
    if (deadline === 1) {
      await userEvent.keyboard("{Escape}");
      await expect.element(trigger).toHaveFocus();
      expect(decisions).toEqual([]);
      return;
    }
    await search.fill(alternate.model);
    (search.element() as HTMLInputElement).focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(page.getByRole("button", { name: /alternate-worker/i })).toHaveFocus();
    expect(decisions.filter((d) => d.action !== "shown")).toEqual([]);
    await userEvent.keyboard("{Enter}");
    await expect.element(trigger).not.toBeInTheDocument();
    expect(decisions.filter((d) => d.action !== "shown")).toEqual([
      { id: card.id, threadId: main.id, action: "choose", selection: alternate },
    ]);
  },
);
