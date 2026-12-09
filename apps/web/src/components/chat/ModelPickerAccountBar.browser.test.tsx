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
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WebI18nContext } from "../../i18n/WebI18nContext";
import { translateWebMessage } from "../../i18n/messages";
import { ModelPickerAccountBar } from "./ModelPickerAccountBar";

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
