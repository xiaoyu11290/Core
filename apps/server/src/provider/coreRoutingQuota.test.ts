import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind } from "@t3tools/contracts";
import { coreRoutingQuota } from "@t3tools/shared/coreRoutingQuota";
import { antigravityCliWindows } from "./antigravityUsageLimits.ts";

describe("Core route quota", () => {
  const checkedAt = "2026-11-21T00:00:00.000Z";
  const now = Date.parse(checkedAt);
  const reset = "2026-11-22T00:00:00Z";
  const windows = antigravityCliWindows(
    [
      ["Gemini Models", "Weekly Limit Remaining", "81%", reset],
      ["Claude and GPT models", "Weekly Limit Remaining", "48%", reset],
      ["Claude and GPT models", "Five Hour Limit Remaining", "0%", reset],
      ["Gemini 4 Argon", "Gemini 4 Argon Weekly Limit", "95%", reset],
      ["Gemini Models", "Unknown", "3%", reset],
      ["Gemini Models", "Weekly Limit Remaining", "200%", reset],
    ]
      .map((parts) => parts.join("\t"))
      .join("\n"),
  );
  const route = {
    driver: ProviderDriverKind.make("antigravity"),
    usageLimits: { checkedAt, windows },
  };
  it("uses only the matching account pool, time window and model family", () => {
    expect(windows).toHaveLength(4);
    expect(coreRoutingQuota(route, "gemini-4-neon", now)?.remainingPercent).toBe(81);
    expect(coreRoutingQuota(route, "gemini-4-argon", now)?.remainingPercent).toBe(95);
    expect(coreRoutingQuota(route, "claude-opus-5-5", now)?.remainingPercent).toBe(0);
    expect(coreRoutingQuota(route, "gpt-oss-120b-medium", now)?.remainingPercent).toBe(0);
    expect(coreRoutingQuota(route, "unlisted", now)).toBeUndefined();
    expect(coreRoutingQuota(route, "gemini-4-carbon", now)).toBeUndefined();
    expect(coreRoutingQuota(route, "gemini-pro-orchestrator", now)).toBeUndefined();
  });
  it("uses a reported full CLI allowance when the reset is the Unix epoch sentinel", () => {
    const windows = antigravityCliWindows(
      "Claude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z",
    );
    const observed = { ...route, usageLimits: { checkedAt, windows } };
    expect(windows[0]?.resetsAt).toBeUndefined();
    expect(coreRoutingQuota(observed, "claude-opus-5-5", now)?.remainingPercent).toBe(100);
    expect(coreRoutingQuota(observed, "gemini-4-carbon", now)).toBeUndefined();
  });
  it("keeps old, expired, unsupported or missing observations unknown", () => {
    expect(coreRoutingQuota(route, "gemini-4-neon", now + 16 * 60000)).toBeUndefined();
    expect(
      coreRoutingQuota(
        {
          ...route,
          usageLimits: { checkedAt, windows: windows.map((w) => ({ ...w, resetsAt: checkedAt })) },
        },
        "gemini-4-neon",
        now,
      ),
    ).toBeUndefined();
    expect(
      coreRoutingQuota(
        { ...route, driver: ProviderDriverKind.make("acpRegistry") },
        "deepseek-flash",
        now,
      ),
    ).toBeUndefined();
  });
  it("uses the limiting Codex plan window and keeps individual credits separate", () => {
    const provider = {
      driver: ProviderDriverKind.make("codex"),
      usageLimits: {
        checkedAt,
        windows: [
          { kind: "session" as const, id: "primary", label: "5h", usedPercent: 12 },
          { kind: "weekly" as const, id: "secondary", label: "week", usedPercent: 56 },
          { kind: "other" as const, id: "individual", label: "credits", usedPercent: 100 },
        ],
      },
    };
    expect(coreRoutingQuota(provider, "gpt-6.2-astra", now)?.remainingPercent).toBe(44);
  });
});
