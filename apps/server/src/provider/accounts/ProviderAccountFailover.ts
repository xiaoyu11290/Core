import {
  DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY,
  CommandId,
  MessageId,
  type OrchestrationV2Command,
  type OrchestrationV2Run,
  type OrchestrationV2ProviderFailure,
  type ProviderAccount,
  type ProviderAccountFailoverEvent,
  type ProviderAccountFailoverPolicy,
  type ProviderAccountFailoverReason,
  type ProviderAccountId,
  type ProviderAccountQuotaSnapshot,
  type ProviderAccountRoute,
} from "@t3tools/contracts";

const QUOTA_CACHE_MS = 30 * 60_000;

export function classifyAccountFailure(
  failure: OrchestrationV2ProviderFailure,
): ProviderAccountFailoverReason | undefined {
  if (["transport_error", "validation_error"].includes(failure.class)) return undefined;
  const code = failure.code?.toLowerCase();
  if (
    failure.class === "credential_expired" ||
    code === "401" ||
    code === "http_401" ||
    code === "api_error_401" ||
    code === "stale-token" ||
    code === "invalid_token" ||
    code === "authentication_error"
  )
    return "stale-token";
  if (
    code === "insufficient_balance" ||
    code === "billing_hard_limit_reached" ||
    code === "api_error_402"
  )
    return "insufficient-balance";
  if (
    code === "429" ||
    code === "http_429" ||
    code === "api_error_429" ||
    code === "ratelimitexceeded" ||
    code === "rate_limit_error" ||
    code === "rate_limit_exceeded"
  )
    return "rate-limited";
  if (failure.class === "usage_limit") return "quota-exhausted";
  return undefined;
}

export function exhaustedWindow(failure: OrchestrationV2ProviderFailure) {
  const text = `${failure.code ?? ""} ${failure.message}`.replaceAll("_", " ");
  const session = /\b5[ _-]*(?:h|hours?)\b|5\s*小时/i.test(text);
  const weekly = /\b(?:weekly|7[ _-]*(?:d|days?))\b|每周|7\s*天/i.test(text);
  if (session === weekly) return undefined;
  return session ? "session" : "weekly";
}

export function resolveFailoverPolicy(route: Pick<ProviderAccountRoute, "failoverPolicy">) {
  const policy = route.failoverPolicy ?? DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY;
  return {
    ...policy,
    autoSwitchOnExhausted: policy.autoSwitchOnExhausted ?? policy.mode === "auto",
    autoSwitchOnStaleToken: policy.autoSwitchOnStaleToken ?? false,
    maxAutoSwitchesPerTurn: policy.maxAutoSwitchesPerTurn ?? policy.maxFailoversPerTurn,
  };
}

export function computeCooldownUntilMs(input: {
  readonly nowMs: number;
  readonly retryAtMs?: number | null | undefined;
  readonly policy: ProviderAccountFailoverPolicy;
}): number {
  if (
    typeof input.retryAtMs === "number" &&
    Number.isFinite(input.retryAtMs) &&
    input.retryAtMs > input.nowMs
  ) {
    return Math.round(input.retryAtMs);
  }
  return Math.round(input.nowMs + input.policy.cooldownMs);
}

export function usesIndependentAccount(account: ProviderAccount) {
  return (
    account.authMethod !== "profile-dir" &&
    (!account.isDefaultMigrated || Boolean(account.profilePath || account.secretRef))
  );
}

export function orderedBackups(
  route: ProviderAccountRoute,
  accounts: ReadonlyArray<ProviderAccount>,
  failedId: ProviderAccountId,
) {
  const byId = new Map(
    accounts.filter(usesIndependentAccount).map((account) => [account.id, account]),
  );
  const ids = [...new Set([...route.orderAccountIds, ...byId.keys()])];
  const start = ids.indexOf(failedId);
  return [...ids.slice(start + 1), ...ids.slice(0, Math.max(0, start))].flatMap(
    (id) => byId.get(id) ?? [],
  );
}

export function quotaIsFresh(quota: ProviderAccountQuotaSnapshot, nowMs: number) {
  const age = nowMs - Date.parse(quota.checkedAt);
  return (
    age >= 0 &&
    age < QUOTA_CACHE_MS &&
    (!quota.resetAt || Date.parse(quota.resetAt) > nowMs) &&
    !quota.windows.some((w) => w.resetsAt && Date.parse(w.resetsAt) <= nowMs)
  );
}

export function quotaCooldown(quota: ProviderAccountQuotaSnapshot | undefined, nowMs: number) {
  if (!quota || quota.state !== "rate-limited") return null;
  const resetMs = quota.retryAtMs ?? (quota.resetAt == null ? null : Date.parse(quota.resetAt));
  if (resetMs !== null && Number.isFinite(resetMs)) return resetMs > nowMs ? resetMs : null;
  return quotaIsFresh(quota, nowMs) ? Date.parse(quota.checkedAt) + QUOTA_CACHE_MS : null;
}

export function unavailableReason(
  reasons: ReadonlyArray<NonNullable<ProviderAccountFailoverEvent["blockedBy"]>>,
): NonNullable<ProviderAccountFailoverEvent["blockedBy"]> {
  if (reasons.length === 0) return "noOtherAccount";
  return (
    (
      ["couldNotCheck", "historyCannotMove", "allCoolingDown", "notSignedIn", "allPaused"] as const
    ).find((reason) => reasons.includes(reason)) ?? "noOtherAccount"
  );
}

export function accountContinuationCommand(
  run: Pick<OrchestrationV2Run, "id" | "threadId" | "modelSelection">,
  idempotencyKey: string,
): Extract<OrchestrationV2Command, { type: "message.dispatch" }> {
  const identity = `account-failover:${idempotencyKey}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(identity),
    messageId: MessageId.make(identity),
    threadId: run.threadId,
    manualContinuationOfRunId: run.id,
    modelSelection: run.modelSelection,
    text: "",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}
