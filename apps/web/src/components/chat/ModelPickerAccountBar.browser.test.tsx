import {
  EnvironmentId,
  ProviderAccountId,
  ProviderDriverKind,
  ProviderInstanceId,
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
