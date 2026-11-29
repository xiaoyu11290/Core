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

function applies(driver: string, model: string, window: ServerProviderUsageWindow) {
  if (window.providerIds?.length) return false;
  if (window.modelIds?.length) return window.modelIds.includes(model);
  if (driver === "codex")
    return ["session", "weekly", "primary", "secondary", "individual"].includes(window.id);
  if (driver === "claudeAgent") return windowLimitsModel(window, model);
  if (driver !== "antigravity") return false;
  if (window.id.startsWith("3p-")) return /^(?:claude|gpt)-/.test(model);
  if (/^gemini-(?:argon|carbon)-/.test(window.id)) return model.includes(window.id.split("-")[1]!);
  if (window.id.startsWith("gemini-"))
    return model.startsWith("gemini-") && !/argon|carbon/.test(model);
  return (
    (window.id.startsWith("claude-") && model.startsWith("claude-")) ||
    (window.id.startsWith("gpt-") && model.startsWith("gpt-"))
  );
}

export function coreRoutingQuota(
  provider: Pick<ServerProvider, "driver" | "usageLimits">,
  model: string,
  now: number,
) {
  const limits = provider.usageLimits;
  if (!limits || limits.unavailable) return undefined;
  const age = now - Date.parse(limits.checkedAt);
  if (!Number.isFinite(age) || age < 0 || age > quotaMaxAgeMs) return undefined;
  const current = limits.windows.filter(
    (w) => applies(provider.driver, model, w) && (!w.resetsAt || Date.parse(w.resetsAt) > now),
  );
  const plan = current.filter((w) => w.id !== "individual");
  const window = (plan.length ? plan : current).sort((a, b) => b.usedPercent - a.usedPercent)[0];
  if (!window) return undefined;
  return {
    remainingPercent: Number((100 - window.usedPercent).toFixed(2)),
    checkedAt: limits.checkedAt,
    ...(window.resetsAt ? { resetsAt: window.resetsAt } : {}),
  };
}
