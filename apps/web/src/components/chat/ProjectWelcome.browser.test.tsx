import {
  UsageDay,
  USAGE_CONTRACT_VERSION,
  type UsageSummary,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { enumerateDays, formatTokens, makeWindow } from "@t3tools/shared/usageFormat";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { ProjectWelcome } from "./ProjectWelcome";

const { refresh, data } = vi.hoisted(() => ({
  refresh: vi.fn(async () => {}),
  data: { read: (): UsageSummary | null => null },
}));
vi.mock(import("../../state/usage"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useUsage: (_input, _selected, _hidden, id) => {
      const environments = [
        {
          environmentId: id!,
          label: "local",
          canReadDiagnostics: true,
          isConnected: true,
          isPending: false,
          error: null,
          summary: data.read(),
        },
      ];
      return {
        merged: actual.mergeAnsweredUsage(environments),
        shown: null,
        showingKept: false,
        isPartial: false,
        isPending: false,
        environments,
        selectedEnvironments: environments,
        refresh,
      };
    },
  };
});

it("rereads the visible project after five minutes and stops after it closes", async () => {
  using _timers = fakeTimers({ now: new Date("2026-11-20T20:00:00Z") });
  const project = {
    environmentId: EnvironmentId.make("usage-local"),
    id: ProjectId.make("usage-first"),
    title: "First",
  };
  await using screen = await render(<ProjectWelcome project={project} />);
  await expect
    .element(screen.getByRole("heading", { name: /^Good (morning|afternoon|evening)$/ }))
    .toBeVisible();
  await act(() => vi.advanceTimersByTime(299_999));
  expect(refresh).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTime(1));
  expect(refresh).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      ...makeWindow(30),
      attributedProjectsOnly: true,
      pricingMode: "cached",
    }),
    false,
  );
  await screen.unmount();
  await act(() => vi.advanceTimersByTime(600_000));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("switches between seven and thirty days from the same recent usage read", async () => {
  const window = makeWindow(30);
  const days = enumerateDays(window.sinceDay, window.untilDay);
  const before = days[0]!;
  const yesterday = days[28]!;
  using _data = vi.spyOn(data, "read").mockReturnValue({
    ...window,
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: window.untilDay + "T01:00:00Z",
    sources: [
      {
        fingerprint: {
          hostId: "local",
          provider: "codex",
          resolvedHomePath: "/fixture",
          volumeId: "local",
        },
        status: "ok",
        scannedFiles: 3,
        skippedFiles: 0,
        malformedRecords: 0,
        distinctSessions: 3,
        message: null,
      },
    ],
    pricing: { status: "unavailable", source: "fixture", fetchedAt: null, knownModels: 0 },
    scanDurationMs: 0,
    buckets: (
      [
        [before, 300],
        [yesterday, 1200],
        ["2020-01-01", 7500],
      ] as const
    ).map(([day, tokens]) => ({
      day: UsageDay.make(day),
      provider: "codex",
      model: "fixture",
      totals: {
        uncachedInputTokens: tokens,
        cachedInputTokens: 0,
        cacheCreationTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
      },
      costUsd: 0,
      cacheSavingsUsd: 0,
      costSource: "unpriced",
      records: 1,
      unpricedRecords: 1,
      sessions: 1,
    })),
  });
  await using screen = await render(
    <ProjectWelcome
      project={{
        environmentId: EnvironmentId.make("local"),
        id: ProjectId.make("project"),
        title: "Studio",
      }}
    />,
  );
  await expect.element(screen.getByText(formatTokens(1500), { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "7 days" }).click();
  await expect
    .element(screen.getByRole("button", { name: "7 days" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText(formatTokens(1200), { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText(formatTokens(1500), { exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "30 days" }).click();
  await expect.element(screen.getByText(formatTokens(1500), { exact: true })).toBeVisible();
  expect(refresh).not.toHaveBeenCalled();
});
