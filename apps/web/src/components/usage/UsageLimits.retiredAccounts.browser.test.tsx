import { EnvironmentId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { usageLimitsBannerItem } from "../chat/ComposerUsageLimits";
import { translateWebMessage } from "../../i18n/messages";
import { UsageLimitsSection } from "./UsageLimits";

const { checkedAt, usageLimits, legacyAccountPoolList } = vi.hoisted(() => {
  const checkedAt = "2026-12-10T12:00:00.000Z";
  return {
    checkedAt,
    usageLimits: {
      checkedAt,
      windows: [{ id: "session", kind: "session" as const, label: "Session", usedPercent: 100 }],
    },
    legacyAccountPoolList: vi.fn(),
  };
});

const environmentId = EnvironmentId.make("fixture-desk");
const instanceId = ProviderInstanceId.make("work-connection");
const driver = ProviderDriverKind.make("codex");

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providerAccountsList: ((input) => {
        legacyAccountPoolList(input);
        return actual.serverEnvironment.providerAccountsList(input);
      }) satisfies typeof actual.serverEnvironment.providerAccountsList,
    },
  };
});

vi.mock(import("../../state/presentation"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { EnvironmentId, ProviderDriverKind, ProviderInstanceId } =
    await import("@t3tools/contracts");
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      presentationsWithProvidersAtom: Atom.make(
        new Map([
          [
            EnvironmentId.make("fixture-desk"),
            {
              entry: { target: { label: "Fixture desk" } },
              serverConfig: {
                providers: [
                  {
                    instanceId: ProviderInstanceId.make("work-connection"),
                    driver: ProviderDriverKind.make("codex"),
                    displayName: "Codex Work",
                    enabled: true,
                    installed: true,
                    version: null,
                    status: "ready",
                    auth: { status: "authenticated" },
                    checkedAt,
                    models: [],
                    slashCommands: [],
                    skills: [],
                    usageLimits,
                  },
                ],
              },
            },
          ],
        ]),
      ),
    } as unknown as typeof actual.environmentPresentations,
  };
});

it("shows ordinary usage limits without asking an older server for the backup account pool", async () => {
  legacyAccountPoolList.mockClear();
  await using screen = await render(
    <UsageLimitsSection
      selectedEnvironmentIds={null}
      hiddenProviders={new Set()}
      now={Date.parse(checkedAt)}
    />,
  );

  await expect.element(screen.getByText("Session", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByTestId("usage-provider-accounts-limits"))
    .not.toBeInTheDocument();
  expect(legacyAccountPoolList).not.toHaveBeenCalled();
});

it("shows an exhausted connection in the composer without offering pool rollover", async () => {
  legacyAccountPoolList.mockClear();
  const report = usageLimitsBannerItem(
    "fixture-usage",
    {
      createdAt: checkedAt,
      accounts: [{ id: "work", instanceId, driver, label: "Codex Work", limits: usageLimits }],
      notices: [],
    },
    environmentId,
    () => undefined,
    (key, values) => translateWebMessage("en", key, values),
  );

  await using screen = await render(<>{report.children}</>);
  await expect.element(screen.getByText("Session", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /switch.*backup account/i }))
    .not.toBeInTheDocument();
  expect(legacyAccountPoolList).not.toHaveBeenCalled();
});
