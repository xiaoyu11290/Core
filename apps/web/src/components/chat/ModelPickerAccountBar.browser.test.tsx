import {
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ProviderAccountFailoverEvent,
  type ProviderAccountsInstanceSummary,
} from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { fakeTimers, render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { serverEnvironment } from "../../state/server";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage } from "../../i18n/messages";
import {
  ComposerAccountFailoverNotice,
  ModelPickerAccountBar,
  useComposerAccountFailover,
} from "./ModelPickerAccountBar";

const mocks = vi.hoisted(() => ({
  switchAccount: vi.fn(),
  refreshQuota: vi.fn(),
}));

vi.mock("../../state/providerAccounts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/providerAccounts")>();
  return {
    ...actual,
    useProviderAccountActions: () => ({
      canManageProviders: true,
      addAccount: vi.fn(),
      validateAccount: vi.fn(),
      updateAccount: vi.fn(),
      removeAccount: vi.fn(),
      switchAccount: mocks.switchAccount,
      refreshQuota: mocks.refreshQuota,
    }),
  };
});

const ENV_ID = EnvironmentId.make("local-dev");
const NOW = Date.parse("2026-12-09T12:00:00.000Z");

const summary: ProviderAccountsInstanceSummary = {
  instanceId: ProviderInstanceId.make("antigravity"),
  driverKind: ProviderDriverKind.make("antigravity"),
  providerKind: "antigravity",
  capabilities: {
    canAddAccount: true,
    canLoginOAuth: true,
    canLoginDeviceCode: false,
    canImportApiKey: true,
    canImportProfile: true,
    canSwitchActive: true,
    canProbeQuota: true,
    canContinueAcrossAccounts: false,
    isolationMode: "home-dir",
  },
  route: {
    scopeKey: "local-dev:antigravity",
    environmentId: ENV_ID,
    providerInstanceId: ProviderInstanceId.make("antigravity"),
    driverKind: ProviderDriverKind.make("antigravity"),
    activeAccountId: ProviderAccountId.make("agy-work"),
    orderAccountIds: [ProviderAccountId.make("agy-work"), ProviderAccountId.make("agy-backup")],
    pausedAccountIds: [],
    version: 1,
    updatedAt: "2026-12-09T11:58:00.000Z",
  },
  accounts: [
    {
      account: {
        id: ProviderAccountId.make("agy-work"),
        environmentId: ENV_ID,
        driverKind: ProviderDriverKind.make("antigravity"),
        providerKind: "antigravity",
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        label: "Antigravity Work",
        authMethod: "oauth",
        credentialRevision: 1,
        accountIdentity: { emailMasked: "w***k@example.com" },
        status: "active",
        cooldownUntilMs: NOW + 15 * 60_000,
        createdAt: "2026-12-09T08:00:00.000Z",
        updatedAt: "2026-12-09T11:58:00.000Z",
      },
      quota: {
        accountId: ProviderAccountId.make("agy-work"),
        credentialRevision: 1,
        state: "rate-limited",
        windows: [{ id: "5h", kind: "session", label: "5h", usedPercent: 100 }],
        retryAtMs: NOW + 15 * 60_000,
        checkedAt: "2026-12-09T11:58:00.000Z",
      },
      isActive: true,
      isPaused: false,
    },
    {
      account: {
        id: ProviderAccountId.make("agy-backup"),
        environmentId: ENV_ID,
        driverKind: ProviderDriverKind.make("antigravity"),
        providerKind: "antigravity",
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        label: "Antigravity Studio",
        authMethod: "oauth",
        credentialRevision: 1,
        accountIdentity: { emailMasked: "s***o@example.com" },
        status: "active",
        createdAt: "2026-12-09T09:00:00.000Z",
        updatedAt: "2026-12-09T11:58:00.000Z",
      },
      quota: {
        accountId: ProviderAccountId.make("agy-backup"),
        credentialRevision: 1,
        state: "ok",
        windows: [{ id: "5h", kind: "session", label: "5h", usedPercent: 15 }],
        checkedAt: "2026-12-09T11:58:00.000Z",
      },
      isActive: false,
      isPaused: false,
    },
  ],
};

describe("ModelPickerAccountBar", () => {
  it("unblocks every Codex model as soon as the selected account changes, before the provider push", async () => {
    using _clock = fakeTimers({ now: NOW });
    const instanceId = ProviderInstanceId.make("codex");
    const driver = ProviderDriverKind.make("codex");
    const first = ProviderAccountId.make("codex-empty");
    const backup = ProviderAccountId.make("codex-c0365f");
    const checkedAt = new Date(NOW - 5000).toISOString();
    const accountList = (active: typeof first): ProviderAccountsInstanceSummary => ({
      ...summary,
      instanceId,
      threadAccountId: first,
      driverKind: driver,
      providerKind: "codex",
      route: {
        ...summary.route,
        providerInstanceId: instanceId,
        driverKind: driver,
        orderAccountIds: [first, backup],
        activeAccountId: active,
        updatedAt: new Date(NOW).toISOString(),
      },
      accounts: [first, backup].map((id) => ({
        ...summary.accounts[0]!,
        account: {
          ...summary.accounts[0]!.account,
          providerKind: "codex",
          providerInstanceId: instanceId,
          driverKind: driver,
          label: id === first ? "Empty account" : "Account c0365f",
          id,
          cooldownUntilMs: id === first ? NOW + 60_000 : null,
        },
        isActive: active === id,
        quota: {
          accountId: id,
          credentialRevision: 1,
          checkedAt,
          state: id === first ? "rate-limited" : "ok",
          windows: [
            {
              id: "primary",
              kind: "session",
              label: "5h",
              windowDurationMins: 300,
              usedPercent: id === first ? 100 : 21,
            },
            {
              id: "secondary",
              kind: "weekly",
              label: "7d",
              windowDurationMins: 10080,
              usedPercent: 7,
            },
          ],
        },
      })),
    });
    const query = (id: typeof first) => AsyncResult.success({ instances: [accountList(id)] });
    const accounts = Atom.make(query(first));
    const registry = AtomRegistry.make();
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    using _list = vi.spyOn(serverEnvironment, "providerAccountsList").mockReturnValue(accounts);
    mocks.switchAccount.mockImplementation(async ({ accountId }) => {
      registry.set(accounts, query(accountId));
      return AsyncResult.success({});
    });
    const models = ["GPT-6.3-Astra", "GPT-6.2-Sol", "GPT-6.1 Terra", "GPT-6-Luna"].map((name) => ({
      slug: name.toLowerCase().replace(" ", "-"),
      name,
      isCustom: false,
      capabilities: {},
    }));
    const pick = vi.fn();
    const resume = vi.fn();
    function FailedTurn() {
      const failover = useComposerAccountFailover({
        environmentId: ENV_ID,
        instanceId,
        threadId: ThreadId.make("limited-thread"),
        runId: RunId.make("limited-run"),
        limited: true,
      });
      return failover && <ComposerAccountFailoverNotice failover={failover} onResume={resume} />;
    }
    const picker = (accountId: typeof first) => (
      <RegistryContext value={registry}>
        <FailedTurn />
        <ProviderModelPicker
          environmentId={ENV_ID}
          activeInstanceId={instanceId}
          model={models[0]!.slug}
          lockedProvider={driver}
          instanceEntries={deriveProviderInstanceEntries([
            {
              driver,
              instanceId,
              enabled: true,
              installed: true,
              status: "ready",
              version: null,
              checkedAt,
              models,
              auth: { status: "authenticated" },
              slashCommands: [],
              skills: [],
              accountBinding: { accountId, credentialRevision: 1 },
              usageLimits: {
                checkedAt: new Date(NOW).toISOString(),
                windows: accountList(first).accounts[0]!.quota!.windows,
              },
            },
          ])}
          modelOptionsByInstance={new Map([[instanceId, models]])}
          triggerAriaLabel="Choose model"
          onInstanceModelChange={pick}
        />
      </RegistryContext>
    );
    await using screen = await render(picker(first));
    const open = screen.getByRole("button", { name: "Choose model" });
    await open.click();
    const rows = () => page.getByRole("option").all();
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
    await expect
      .element(screen.getByTestId("provider-account-failover-notice"))
      .not.toBeInTheDocument();
    for (const row of rows()) await expect.element(row).toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("model-picker-account-trigger").click();
    await page.getByRole("option", { name: /Account c0365f/ }).click();
    await expect
      .element(page.getByTestId("model-picker-account-trigger").getByText("5h 79% · 7d 93%"))
      .toBeVisible();
    await expect.element(page.getByTestId("model-picker-account-dropdown")).not.toBeInTheDocument();
    await expect.element(page.getByText(/重置后可选/)).not.toBeInTheDocument();
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
    for (const row of rows()) {
      await expect.element(row).not.toHaveAttribute("aria-disabled", "true");
      await expect.element(row.getByRole("img", { name: /79%.*93%/ })).toBeVisible();
    }
    await rows()[1]!.click();
    expect(pick).toHaveBeenCalledWith(instanceId, models[1]!.slug);
    expect(resume).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: /Resume from checkpoint|从断点继续/ }).click();
    expect(resume).toHaveBeenCalledOnce();
    await open.click();
    await screen.rerender(picker(backup));
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
    for (const row of rows()) await expect.element(row).toHaveAttribute("aria-disabled", "true");
    await expect
      .element(page.getByTestId("model-picker-account-trigger").getByText(/Exhausted|额度已耗尽/))
      .toBeVisible();
    registry.set(accounts, query(first));
    await expect
      .element(screen.getByTestId("provider-account-failover-notice"))
      .not.toBeInTheDocument();
  });

  it("shows rate-limited active account warning and lets user switch via dropdown or quick button", async () => {
    vi.clearAllMocks();
    mocks.switchAccount.mockResolvedValue(AsyncResult.success({}));
    mocks.refreshQuota.mockResolvedValue(AsyncResult.success({ quotas: [] }));
    await using screen = await render(
      <WebI18nContext
        value={{
          locale: "zh-CN",
          appLocale: "zh-CN",
          setAppLocale: () => undefined,
          t: (key, values) => translateWebMessage("zh-CN", key, values),
        }}
      >
        <div className="w-96 border">
          <ModelPickerAccountBar
            environmentId={ENV_ID}
            instanceId={summary.instanceId}
            initialSummary={summary}
            nowOverride={NOW}
          />
        </div>
      </WebI18nContext>,
    );

    await expect.element(screen.getByText("Antigravity Work")).toBeVisible();
    await expect.element(screen.getByText(/限流 · 冷却中 15m/)).toBeVisible();

    // Open dropdown and select healthy backup account
    await userEvent.click(screen.getByTestId("model-picker-account-trigger"));
    await expect.element(screen.getByTestId("model-picker-account-dropdown")).toBeVisible();
    await expect.element(screen.getByText("Antigravity Studio")).toBeVisible();
    await expect.element(screen.getByText("5h 85%")).toBeVisible();

    await userEvent.click(screen.getByRole("option", { name: /Antigravity Studio/ }));
    expect(mocks.switchAccount).toHaveBeenCalledWith({
      instanceId: "antigravity",
      accountId: "agy-backup",
    });
  });
});

it("shows the switch and explains when every backup is cooling down", async () => {
  const event: ProviderAccountFailoverEvent = {
    idempotencyKey: "fixture-event",
    threadId: ThreadId.make("fixture-thread"),
    runId: RunId.make("fixture-run"),
    rootRunId: RunId.make("fixture-run"),
    fromAccountId: ProviderAccountId.make("agy-work"),
    fromLabel: "Antigravity Work",
    toAccountId: ProviderAccountId.make("agy-backup"),
    toLabel: "Antigravity Studio",
    reason: "rate-limited",
    blockedBy: null,
    cooldownUntilMs: NOW + 15 * 60_000,
    nextRetryAtMs: null,
    resumedMode: "automatic",
    createdAt: "2026-12-09T12:00:00.000Z",
  };
  await using screen = await render(
    <WebI18nContext
      value={{
        locale: "zh-CN",
        appLocale: "zh-CN",
        setAppLocale: () => undefined,
        t: (key, values) => translateWebMessage("zh-CN", key, values),
      }}
    >
      <div className="w-full max-w-lg space-y-4 p-4">
        <ModelPickerAccountBar
          environmentId={ENV_ID}
          instanceId={summary.instanceId}
          initialSummary={{
            ...summary,
            recentFailovers: [event],
            accounts: summary.accounts.map((item) => ({
              ...item,
              isActive: item.account.id === event.toAccountId,
            })),
          }}
          nowOverride={NOW}
        />
        <ModelPickerAccountBar
          environmentId={ENV_ID}
          instanceId={summary.instanceId}
          initialSummary={{
            ...summary,
            accounts: summary.accounts.map((item) => ({
              ...item,
              account: { ...item.account, cooldownUntilMs: NOW + 12 * 60_000 },
            })),
            recentFailovers: [
              {
                ...event,
                idempotencyKey: "waiting-event",
                toAccountId: null,
                toLabel: null,
                blockedBy: "allCoolingDown",
                nextRetryAtMs: NOW + 12 * 60_000,
                resumedMode: "waiting",
              },
            ],
          }}
          nowOverride={NOW}
        />
      </div>
    </WebI18nContext>,
  );
  await expect
    .element(screen.getByText(/已从 Antigravity Work 自动切至 Antigravity Studio/))
    .toBeVisible();
  await expect.element(screen.getByText(/可用账号仍在冷却 · 最快恢复/)).toBeVisible();
});
