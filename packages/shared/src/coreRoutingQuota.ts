import type { ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";

/** A model-scoped weekly allowance blocks only its own model; an unknown model is not blocked. */
export function windowLimitsModel(
  window: Pick<ServerProviderUsageWindow, "id">,
  model: string | null,
): boolean {
  if (!window.id.startsWith("seven_day_")) return true;
  return (
    model !== null &&
    model
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .includes(window.id.slice("seven_day_".length))
  );
}

export const quotaMaxAgeMs = 15 * 60_000;

export function antigravityGeminiPool(model: string) {
  if (!model.startsWith("gemini-")) return undefined;
  if (model.split("-").includes("argon")) return "gemini-argon";
  if (model === "gemini-pro-orchestrator" || model.split("-").includes("carbon"))
    return "gemini-carbon";
  return "gemini";
}

function applies(driver: string, model: string, window: ServerProviderUsageWindow) {
  if (window.providerIds?.length) return false;
  if (window.modelIds?.length) return window.modelIds.includes(model);
  if (driver === "codex")
    return ["session", "weekly", "primary", "secondary", "individual"].includes(window.id);
  if (driver === "claudeAgent") return windowLimitsModel(window, model);
  if (driver !== "antigravity") return false;
  if (window.id.startsWith("3p-")) return /^(?:claude|gpt)-/.test(model);
  const pool = antigravityGeminiPool(model);
  if (window.id.startsWith("gemini-argon-")) return pool === "gemini-argon";
  if (window.id.startsWith("gemini-carbon-")) return pool === "gemini-carbon";
  if (window.id.startsWith("gemini-")) return pool === "gemini";
  return (
    (window.id.startsWith("claude-") && model.startsWith("claude-")) ||
    (window.id.startsWith("gpt-") && model.startsWith("gpt-"))
  );
}

export function coreRoutingQuotaWindows(
  provider: Pick<ServerProvider, "driver" | "usageLimits">,
  model: string,
  now: number,
) {
  const limits = provider.usageLimits;
  if (!limits || limits.unavailable) return [];
  const age = now - Date.parse(limits.checkedAt);
  if (!Number.isFinite(age) || age < 0 || age > quotaMaxAgeMs) return [];
  const current = limits.windows.filter(
    (w) => applies(provider.driver, model, w) && (!w.resetsAt || Date.parse(w.resetsAt) > now),
  );
  const plan = current.filter((w) => w.id !== "individual");
  return (plan.length ? plan : current).sort((a, b) => b.usedPercent - a.usedPercent);
}

export function coreRoutingQuota(
  provider: Pick<ServerProvider, "driver" | "usageLimits">,
  model: string,
  now: number,
) {
  const window = coreRoutingQuotaWindows(provider, model, now)[0];
  if (!window || !provider.usageLimits) return undefined;
  return {
    remainingPercent: Number((100 - window.usedPercent).toFixed(2)),
    checkedAt: provider.usageLimits.checkedAt,
    ...(window.resetsAt ? { resetsAt: window.resetsAt } : {}),
  };
}
