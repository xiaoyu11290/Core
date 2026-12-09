import {
  DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY,
  type ProviderAccount,
  type ProviderAccountFailoverPolicy,
  type ProviderAccountId,
  type ProviderAccountQuotaSnapshot,
  type ProviderAccountRoute,
} from "@t3tools/contracts";

export type FailoverTriggerReason =
  | "rate-limited"
  | "quota-exhausted"
  | "stale-token"
  | "transient-error"
  | "unknown-quota";

export interface FailoverCandidateInput {
  readonly route: ProviderAccountRoute;
  readonly accounts: ReadonlyArray<ProviderAccount>;
  readonly quotasByAccountId: ReadonlyMap<ProviderAccountId, ProviderAccountQuotaSnapshot>;
  readonly currentAccountId: ProviderAccountId | null;
  readonly trigger: FailoverTriggerReason;
  readonly nowMs: number;
  readonly failoversAlreadyPerformed?: number;
  readonly organizationAllowsFailover?: boolean;
}

export type FailoverDecision =
  | {
      readonly action: "switch";
      readonly targetAccountId: ProviderAccountId;
      readonly idempotencyKey: string;
      readonly reason: string;
    }
  | {
      readonly action: "wait" | "reauth-required" | "stay-manual" | "no-candidate";
      readonly nextRetryAtMs: number | null;
      readonly reason: string;
    };

export function resolveFailoverPolicy(
  route: Pick<ProviderAccountRoute, "failoverPolicy">,
): ProviderAccountFailoverPolicy {
  return route.failoverPolicy ?? DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY;
}

export function computeCooldownUntilMs(input: {
  readonly nowMs: number;
  readonly retryAtMs?: number | null;
  readonly policy: ProviderAccountFailoverPolicy;
}): number {
  if (
    typeof input.retryAtMs === "number" &&
    Number.isFinite(input.retryAtMs) &&
    input.retryAtMs > input.nowMs
  ) {
    return Math.round(input.retryAtMs);
  }
  return Math.round(input.nowMs + Math.max(0, input.policy.cooldownMs));
}

function isAccountEligibleForFailover(input: {
  readonly account: ProviderAccount;
  readonly quota: ProviderAccountQuotaSnapshot | undefined;
  readonly pausedSet: ReadonlySet<ProviderAccountId>;
  readonly nowMs: number;
  readonly policy: ProviderAccountFailoverPolicy;
}): boolean {
  const { account, quota, pausedSet, nowMs, policy } = input;
  if (pausedSet.has(account.id)) return false;
  if (
    account.status === "paused" ||
    account.status === "needs-reauth" ||
    account.status === "error"
  ) {
    return false;
  }
  if (
    typeof account.cooldownUntilMs === "number" &&
    Number.isFinite(account.cooldownUntilMs) &&
    account.cooldownUntilMs > nowMs
  ) {
    return false;
  }
  if (quota && quota.credentialRevision === account.credentialRevision) {
    if (quota.state === "stale-token") return false;
    if (quota.state === "rate-limited") {
      if (quota.retryAtMs == null || quota.retryAtMs > nowMs) return false;
    }
    if (quota.state === "unknown" && policy.treatUnknownQuotaAsExhausted) {
      return false;
    }
  }
  return true;
}

/** Selects the next eligible backup account while preserving manual-mode and non-exhaustion guards. */
export function evaluateFailoverCandidate(input: FailoverCandidateInput): FailoverDecision {
  const policy = resolveFailoverPolicy(input.route);

  if (policy.mode === "manual") {
    return {
      action: "stay-manual",
      nextRetryAtMs: null,
      reason: "Failover policy is set to manual.",
    };
  }

  if (policy.respectOrganizationPolicy && input.organizationAllowsFailover === false) {
    return {
      action: "stay-manual",
      nextRetryAtMs: null,
      reason: "Organization policy disallows automatic cross-account failover.",
    };
  }

  if (
    input.trigger === "transient-error" ||
    (input.trigger === "unknown-quota" && !policy.treatUnknownQuotaAsExhausted)
  ) {
    return {
      action: "wait",
      nextRetryAtMs: input.nowMs + Math.min(policy.cooldownMs, 30_000),
      reason: `Trigger '${input.trigger}' is non-exhausting; keeping active account.`,
    };
  }

  const performed = input.failoversAlreadyPerformed ?? 0;
  if (performed >= policy.maxFailoversPerTurn) {
    return {
      action: "no-candidate",
      nextRetryAtMs: input.nowMs + policy.cooldownMs,
      reason: `Reached max failovers per turn (${policy.maxFailoversPerTurn}).`,
    };
  }

  const byId = new Map(input.accounts.map((account) => [account.id, account] as const));
  const pausedSet = new Set(input.route.pausedAccountIds);
  const orderedIds: Array<ProviderAccountId> = [
    ...input.route.orderAccountIds,
    ...input.accounts
      .map((account) => account.id)
      .filter((id) => !input.route.orderAccountIds.includes(id)),
  ];

  let earliestRetryAtMs: number | null = null;
  for (const candidateId of orderedIds) {
    if (candidateId === input.currentAccountId) continue;
    const candidate = byId.get(candidateId);
    if (!candidate) continue;
    const quota = input.quotasByAccountId.get(candidateId);
    if (
      isAccountEligibleForFailover({
        account: candidate,
        quota,
        pausedSet,
        nowMs: input.nowMs,
        policy,
      })
    ) {
      return {
        action: "switch",
        targetAccountId: candidateId,
        idempotencyKey: `failover:${input.route.providerInstanceId}:${input.currentAccountId ?? "none"}:${candidateId}:v${input.route.version}`,
        reason: `Automatic failover triggered by '${input.trigger}' to backup account '${candidate.label}'.`,
      };
    }
    const cooldown = candidate.cooldownUntilMs ?? quota?.retryAtMs ?? null;
    if (cooldown !== null && cooldown > input.nowMs) {
      earliestRetryAtMs =
        earliestRetryAtMs === null ? cooldown : Math.min(earliestRetryAtMs, cooldown);
    }
  }

  if (input.trigger === "stale-token") {
    return {
      action: "reauth-required",
      nextRetryAtMs: earliestRetryAtMs,
      reason: "Active account requires re-authentication and no backup account is eligible.",
    };
  }

  return {
    action: "no-candidate",
    nextRetryAtMs: earliestRetryAtMs,
    reason: "No eligible backup account is currently available; deferring to recovery wait.",
  };
}
