import {
  DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY,
  type OrchestrationV2ProviderFailure,
  type ProviderAccountFailoverPolicy,
  type ProviderAccountFailoverReason,
  type ProviderAccountRoute,
} from "@t3tools/contracts";

// Historical failures and cooldown/reset times can still be displayed and explicitly retried
// on the selected identity. Nothing here chooses another account or creates a continuation.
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

export function resolveFailoverPolicy(route: Pick<ProviderAccountRoute, "failoverPolicy">) {
  return route.failoverPolicy ?? DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY;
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
