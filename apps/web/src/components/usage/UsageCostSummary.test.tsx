import {
  EnvironmentId,
  UsageDay,
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
} from "@t3tools/contracts";
import { mergeUsage } from "@t3tools/shared/usageMerge";
import type { ResolvedAppLocale } from "@t3tools/shared/appLocale";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { UsageCostSummary } from "./UsageCostSummary";

type Sample = readonly [UsageBucket["costSource"], number];
const day = UsageDay.make("2026-08-01");

function renderSummary(locale: ResolvedAppLocale, samples: readonly Sample[], loading = false) {
  const merged = mergeUsage(
    [
      {
        environmentId: EnvironmentId.make("synthetic"),
        label: "Fixture",
        summary: {
          contractVersion: USAGE_CONTRACT_VERSION,
          readAt: "2026-08-01T12:00:00.000Z",
          timeZone: "UTC",
          sinceDay: day,
          untilDay: day,
          buckets: samples.map(([costSource, costUsd], i) => ({
            day,
            provider: "codex",
            model: `fixture-${i}`,
            costSource,
            costUsd,
            totals: {
              uncachedInputTokens: 100,
              cachedInputTokens: 0,
              cacheCreationTokens: 0,
              outputTokens: 20,
              reasoningTokens: 0,
            },
            records: 1,
            unpricedRecords: costSource === "unpriced" ? 1 : 0,
            cacheSavingsUsd: 0,
            sessions: 1,
          })),
          sources: [
            {
              fingerprint: {
                provider: "codex",
                hostId: "fixture",
                resolvedHomePath: "/fixture",
                volumeId: "fixture",
              },
              status: "ok",
              scannedFiles: 1,
              skippedFiles: 0,
              malformedRecords: 0,
              distinctSessions: samples.length ? 1 : 0,
              message: null,
            },
          ],
          pricing: { status: "fresh", source: "litellm", fetchedAt: null, knownModels: 1 },
          scanDurationMs: 1,
        },
      },
    ],
    USAGE_CONTRACT_VERSION,
  );
  return renderToStaticMarkup(
    <UsageCostSummary merged={merged} locale={locale} loading={loading} />,
  );
}

describe.each(["en", "zh-CN"] as const)("%s cost headline", (locale) => {
  const zh = locale === "zh-CN";
  const estimate = zh ? "API 估算" : "API estimate";
  const partial = zh ? "仅含已定价记录" : "Priced records only";
  it("shows the lack of records without claiming usage was free", () => {
    const html = renderSummary(locale, []);
    expect(html).toContain(zh ? "暂无用量记录" : "No usage records");
    expect(html).not.toContain("$0.00");
  });
  it("does not declare an empty range while still loading", () => {
    const html = renderSummary(locale, [], true);
    expect(html).toContain(zh ? "正在读取用量" : "Loading usage");
    expect(html).not.toContain("$0.00");
  });
  it("never gives a dollar figure when no record has a known cost", () => {
    const html = renderSummary(locale, [["unpriced", 0]]);
    expect(html).toContain(zh ? "费用未知" : "Cost unavailable");
    expect(html).toContain(estimate);
    expect(html).not.toContain("$");
  });
  it("labels a partial subtotal without requiring a tooltip", () => {
    const html = renderSummary(locale, [
      ["providerReported", 0.15],
      ["unpriced", 0],
    ]);
    expect(html).toContain("$0.15");
    expect(html).toContain(estimate);
    expect(html).toContain(partial);
    expect(html).toContain(zh ? "2 条中有 1 条缺少价格" : "1 of 2 records unpriced");
    expect(html).not.toContain("<button");
  });
  it("preserves an explicitly reported zero without labeling it unavailable", () => {
    const html = renderSummary(locale, [["providerReported", 0]]);
    expect(html).toContain("$0.00");
    expect(html).toContain(estimate);
    expect(html).not.toContain(partial);
  });
  it("distinguishes a small positive estimate from a known zero", () => {
    const html = renderSummary(locale, [["modelPriced", 0.001]]);
    expect(html).toContain("&lt;$0.01");
    expect(html).toContain(estimate);
  });
});
