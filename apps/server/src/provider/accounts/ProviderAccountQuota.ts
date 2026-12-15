import type {
  ProviderAccount,
  ProviderAccountQuotaSnapshot,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export function needsQuotaRead(
  quota: ProviderAccountQuotaSnapshot | undefined,
  account: ProviderAccount,
  now: number,
) {
  if (!quota || quota.state === "stale-token") return false;
  return (
    (quota.state === "usage-unavailable" && now - Date.parse(quota.checkedAt) > 60_000) ||
    (quota.resetAt && Date.parse(quota.resetAt) <= now) ||
    quota.windows.some((w) => w.resetsAt && Date.parse(w.resetsAt) <= now) ||
    (quota.state === "rate-limited" && quota.retryAtMs != null && quota.retryAtMs <= now) ||
    (quota.state === "ok" &&
      (account.cooldownUntilMs ?? 0) > now &&
      account.updatedAt > quota.checkedAt)
  );
}

export function windowQuota(
  account: ProviderAccount,
  checkedAt: string,
  incoming: readonly ServerProviderUsageWindow[],
  source: string,
  result?: {
    readonly rateLimited?: boolean;
    readonly retryAtMs?: number;
    readonly errorMessage?: string;
  },
): ProviderAccountQuotaSnapshot {
  const now = Date.parse(checkedAt);
  const windows = incoming.filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > now);
  const exhausted = windows.filter((w) => w.usedPercent >= 100);
  const limited = result?.rateLimited || exhausted.length > 0;
  const resets = windows.flatMap((w) => (w.resetsAt ? [w.resetsAt] : [])).sort();
  const latest =
    exhausted.length && exhausted.every((w) => w.resetsAt)
      ? Math.max(...exhausted.map((w) => Date.parse(w.resetsAt!)))
      : null;
  const errorMessage =
    result?.errorMessage ??
    (!windows.length && incoming.length ? "The provider returned expired quota windows." : null);
  return {
    accountId: account.id,
    credentialRevision: account.credentialRevision,
    checkedAt,
    state: limited
      ? "rate-limited"
      : windows.length
        ? "ok"
        : errorMessage
          ? "usage-unavailable"
          : "unknown",
    windows,
    source,
    resetAt: resets[0] ?? null,
    retryAtMs: result?.retryAtMs != null && result.retryAtMs > now ? result.retryAtMs : latest,
    errorMessage,
  };
}

export function executionQuota(
  account: ProviderAccount,
  previous: ProviderAccountQuotaSnapshot | undefined,
  checkedAt: string,
  retryAtMs: number,
  kind?: "session" | "weekly",
): ProviderAccountQuotaSnapshot {
  // A generic 429 (including a policy cooldown) does not identify an exhausted window.
  const matches =
    previous?.windows.filter((w) => w.resetsAt && Date.parse(w.resetsAt) === retryAtMs) ?? [];
  const exhausted = kind ?? (matches.length === 1 ? matches[0]?.kind : undefined);
  const windows: ServerProviderUsageWindow[] = [];
  if (exhausted === "session" || exhausted === "weekly") {
    const session = exhausted === "session";
    windows.push({
      id: session ? "primary" : "secondary",
      kind: exhausted,
      label: session ? "Session" : "Weekly",
      labelDescriptor: { code: exhausted },
      usedPercent: 100,
      windowDurationMins: session ? 300 : 10080,
      resetsAt: DateTime.formatIso(DateTime.makeUnsafe(retryAtMs)),
    });
  }
  return windowQuota(account, checkedAt, windows, "execution", { rateLimited: true, retryAtMs });
}
