import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import { ServerProviderUsageWindow } from "./providerUsageLimits.ts";

const PROVIDER_ACCOUNT_ID_MAX_CHARS = 64;
const PROVIDER_ACCOUNT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export const ProviderAccountId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(PROVIDER_ACCOUNT_ID_MAX_CHARS),
  Schema.isPattern(PROVIDER_ACCOUNT_ID_PATTERN),
).pipe(Schema.brand("ProviderAccountId"));
export type ProviderAccountId = typeof ProviderAccountId.Type;

export const ProviderAccountProviderKind = Schema.Literals([
  "codex",
  "claude",
  "antigravity",
  "opencode",
  "deepseek",
  "copilot",
]);
export type ProviderAccountProviderKind = typeof ProviderAccountProviderKind.Type;

export const ProviderAccountAuthMethod = Schema.Literals([
  "oauth",
  "device-code",
  "api-key",
  "profile-dir",
  "cli-managed",
  "token-snapshot",
]);
export type ProviderAccountAuthMethod = typeof ProviderAccountAuthMethod.Type;

export const ProviderAccountStatus = Schema.Literals([
  "active",
  "paused",
  "needs-reauth",
  "error",
  "unknown",
]);
export type ProviderAccountStatus = typeof ProviderAccountStatus.Type;

export const ProviderAccountQuotaState = Schema.Literals([
  "ok",
  "rate-limited",
  "stale-token",
  "usage-unavailable",
  "unknown",
]);
export type ProviderAccountQuotaState = typeof ProviderAccountQuotaState.Type;

export const ProviderAccountIsolationMode = Schema.Literals([
  "home-dir",
  "config-dir",
  "xdg-dir",
  "secret-envelope",
  "hybrid",
  "external-opaque",
]);
export type ProviderAccountIsolationMode = typeof ProviderAccountIsolationMode.Type;

export const ProviderAccountIdentity = Schema.Struct({
  emailMasked: Schema.optional(TrimmedNonEmptyString),
  displayName: Schema.optional(TrimmedNonEmptyString),
  orgId: Schema.optional(TrimmedNonEmptyString),
  workspaceId: Schema.optional(TrimmedNonEmptyString),
  subjectHash: Schema.optional(TrimmedNonEmptyString),
  /** Server-attested Codex OAuth person/workspace fingerprint. Never accepted as an add hint. */
  codexVerifiedIdentityHash: Schema.optional(TrimmedNonEmptyString),
  providerUserIdHash: Schema.optional(TrimmedNonEmptyString),
  plan: Schema.optional(TrimmedNonEmptyString),
  clientId: Schema.optional(TrimmedNonEmptyString),
  accountLogin: Schema.optional(TrimmedNonEmptyString),
});
export type ProviderAccountIdentity = typeof ProviderAccountIdentity.Type;

export const ProviderAccountCapabilities = Schema.Struct({
  canAddAccount: Schema.Boolean,
  canLoginOAuth: Schema.Boolean,
  canLoginDeviceCode: Schema.Boolean,
  canImportApiKey: Schema.Boolean,
  canImportProfile: Schema.Boolean,
  canSwitchActive: Schema.Boolean,
  canProbeQuota: Schema.Boolean,
  canContinueAcrossAccounts: Schema.Boolean,
  isolationMode: ProviderAccountIsolationMode,
  notes: Schema.optional(TrimmedNonEmptyString),
});
export type ProviderAccountCapabilities = typeof ProviderAccountCapabilities.Type;

export const ProviderAccountFailoverMode = Schema.Literals(["manual", "auto"]);
export type ProviderAccountFailoverMode = typeof ProviderAccountFailoverMode.Type;

export const ProviderAccountFailoverPolicy = Schema.Struct({
  mode: ProviderAccountFailoverMode,
  autoSwitchOnExhausted: Schema.optional(Schema.Boolean),
  autoSwitchOnStaleToken: Schema.optional(Schema.Boolean),
  maxAutoSwitchesPerTurn: Schema.optional(NonNegativeInt),
  cooldownMs: NonNegativeInt,
  maxFailoversPerTurn: NonNegativeInt,
  respectOrganizationPolicy: Schema.Boolean,
  treatUnknownQuotaAsExhausted: Schema.Boolean,
});
export type ProviderAccountFailoverPolicy = typeof ProviderAccountFailoverPolicy.Type;

export const DEFAULT_PROVIDER_ACCOUNT_FAILOVER_POLICY: ProviderAccountFailoverPolicy = {
  mode: "manual",
  autoSwitchOnExhausted: false,
  autoSwitchOnStaleToken: false,
  maxAutoSwitchesPerTurn: 2,
  cooldownMs: 5 * 60 * 1000,
  maxFailoversPerTurn: 2,
  respectOrganizationPolicy: true,
  treatUnknownQuotaAsExhausted: false,
};

export const ProviderAccount = Schema.Struct({
  id: ProviderAccountId,
  environmentId: EnvironmentId,
  driverKind: ProviderDriverKind,
  providerKind: ProviderAccountProviderKind,
  providerInstanceId: ProviderInstanceId,
  label: TrimmedNonEmptyString,
  authMethod: ProviderAccountAuthMethod,
  profilePath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /** Opaque encrypted secret store reference key; never a plaintext secret. */
  secretRef: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  credentialRevision: PositiveInt,
  accountIdentity: Schema.optional(Schema.NullOr(ProviderAccountIdentity)),
  status: ProviderAccountStatus,
  cooldownUntilMs: Schema.optional(Schema.NullOr(NonNegativeInt)),
  isDefaultMigrated: Schema.optional(Schema.Boolean),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type ProviderAccount = typeof ProviderAccount.Type;

export const ProviderAccountRoute = Schema.Struct({
  scopeKey: TrimmedNonEmptyString,
  environmentId: EnvironmentId,
  providerInstanceId: ProviderInstanceId,
  driverKind: ProviderDriverKind,
  activeAccountId: Schema.NullOr(ProviderAccountId),
  orderAccountIds: Schema.Array(ProviderAccountId),
  pausedAccountIds: Schema.Array(ProviderAccountId),
  failoverPolicy: Schema.optional(Schema.NullOr(ProviderAccountFailoverPolicy)),
  version: PositiveInt,
  updatedAt: IsoDateTime,
});
export type ProviderAccountRoute = typeof ProviderAccountRoute.Type;

export const ProviderAccountBalanceAmount = Schema.Struct({
  currency: TrimmedNonEmptyString,
  amount: Schema.Finite,
});
export type ProviderAccountBalanceAmount = typeof ProviderAccountBalanceAmount.Type;

export const ProviderAccountQuotaSnapshot = Schema.Struct({
  accountId: ProviderAccountId,
  credentialRevision: PositiveInt,
  state: ProviderAccountQuotaState,
  windows: Schema.Array(ServerProviderUsageWindow),
  balances: Schema.optional(Schema.Array(ProviderAccountBalanceAmount)),
  resetAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  checkedAt: IsoDateTime,
  retryAtMs: Schema.optional(Schema.NullOr(NonNegativeInt)),
  errorMessage: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  source: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type ProviderAccountQuotaSnapshot = typeof ProviderAccountQuotaSnapshot.Type;

export const ProviderAccountWithQuota = Schema.Struct({
  account: ProviderAccount,
  quota: Schema.NullOr(ProviderAccountQuotaSnapshot),
  isActive: Schema.Boolean,
  isPaused: Schema.Boolean,
});
export type ProviderAccountWithQuota = typeof ProviderAccountWithQuota.Type;

export const ProviderAccountExecutionBinding = Schema.Struct({
  accountId: ProviderAccountId,
  credentialRevision: PositiveInt,
  providerInstanceId: ProviderInstanceId,
  driverKind: ProviderDriverKind,
  boundAt: IsoDateTime,
  routeVersion: Schema.optional(PositiveInt),
  managed: Schema.optional(Schema.Boolean),
});
export type ProviderAccountExecutionBinding = typeof ProviderAccountExecutionBinding.Type;

export const ProviderAccountFailoverReason = Schema.Literals([
  "rate-limited",
  "quota-exhausted",
  "insufficient-balance",
  "stale-token",
]);
export type ProviderAccountFailoverReason = typeof ProviderAccountFailoverReason.Type;

const ProviderAccountFailoverBlock = Schema.Literals([
  "noOtherAccount",
  "allCoolingDown",
  "allPaused",
  "notSignedIn",
  "couldNotCheck",
  "historyCannotMove",
  "policyDisabled",
  "manualPriority",
  "turnLimit",
]);

export const ProviderAccountFailoverEvent = Schema.Struct({
  idempotencyKey: TrimmedNonEmptyString,
  threadId: ThreadId,
  runId: RunId,
  rootRunId: RunId,
  fromAccountId: ProviderAccountId,
  fromLabel: TrimmedNonEmptyString,
  toAccountId: Schema.NullOr(ProviderAccountId),
  toLabel: Schema.NullOr(TrimmedNonEmptyString),
  targetRouteVersion: Schema.optional(PositiveInt),
  reason: ProviderAccountFailoverReason,
  blockedBy: Schema.NullOr(ProviderAccountFailoverBlock),
  cooldownUntilMs: Schema.NullOr(NonNegativeInt),
  nextRetryAtMs: Schema.NullOr(NonNegativeInt),
  resumedMode: Schema.Literals(["automatic", "checkpoint", "waiting", "refreshed"]),
  requiresConfirmation: Schema.optional(Schema.Boolean),
  createdAt: IsoDateTime,
});
export type ProviderAccountFailoverEvent = typeof ProviderAccountFailoverEvent.Type;

export const ProviderAccountErrorCode = Schema.Literals([
  "instance-not-found",
  "account-not-found",
  "account-already-exists",
  "account-paused",
  "unsupported-provider",
  "unsupported-operation",
  "invalid-input",
  "slot-security-violation",
  "secret-error",
  "validation-failed",
  "switch-failed",
  "quota-probe-failed",
  "persistence-error",
]);
export type ProviderAccountErrorCode = typeof ProviderAccountErrorCode.Type;

export class ProviderAccountError extends Schema.TaggedError<ProviderAccountError>()(
  "ProviderAccountError",
  {
    code: ProviderAccountErrorCode,
    detail: Schema.String,
    instanceId: Schema.optional(ProviderInstanceId),
    accountId: Schema.optional(ProviderAccountId),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

// ── RPC Payloads & Results ─────────────────────────────────────

export const ProviderAccountsListInput = Schema.Struct({
  instanceId: Schema.optional(ProviderInstanceId),
  threadId: Schema.optional(ThreadId),
  driverKind: Schema.optional(ProviderDriverKind),
  includeQuotas: Schema.optional(Schema.Boolean),
});
export type ProviderAccountsListInput = typeof ProviderAccountsListInput.Type;

export const ProviderAccountsInstanceSummary = Schema.Struct({
  instanceId: ProviderInstanceId,
  /** Only returned for a matching thread and instance. The last turn can predate the active route. */
  threadAccountId: Schema.optionalKey(ProviderAccountId),
  driverKind: ProviderDriverKind,
  providerKind: ProviderAccountProviderKind,
  capabilities: ProviderAccountCapabilities,
  route: ProviderAccountRoute,
  accounts: Schema.Array(ProviderAccountWithQuota),
  recentFailovers: Schema.optional(Schema.Array(ProviderAccountFailoverEvent)),
});
export type ProviderAccountsInstanceSummary = typeof ProviderAccountsInstanceSummary.Type;

export const ProviderAccountsListResult = Schema.Struct({
  instances: Schema.Array(ProviderAccountsInstanceSummary),
});
export type ProviderAccountsListResult = typeof ProviderAccountsListResult.Type;

export const ProviderAccountsAddInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  label: TrimmedNonEmptyString,
  authMethod: ProviderAccountAuthMethod,
  /** Optional explicit account id; auto-generated when omitted. */
  accountId: Schema.optional(ProviderAccountId),
  /** Plaintext API key or bearer token supplied only during add/update; stored encrypted, never returned. */
  apiKey: Schema.optional(TrimmedNonEmptyString),
  /** Serialized auth/token JSON snapshot (e.g., Codex auth.json, Antigravity acp_token.json, OpenCode auth.json); stored encrypted. */
  tokenSnapshotJson: Schema.optional(TrimmedNonEmptyString),
  /** Existing directory path to bind or import from (never user global defaults for destructive operations). */
  sourceProfilePath: Schema.optional(TrimmedNonEmptyString),
  /** Optional managed OAuth clientId (e.g., Codex managed ChatGPT profile). */
  managedClientId: Schema.optional(TrimmedNonEmptyString),
  /** Optional account identity metadata hint (non-sensitive). */
  identityHint: Schema.optional(
    ProviderAccountIdentity.mapFields(Struct.omit(["codexVerifiedIdentityHash"])),
  ),
  /** Immediately activate the newly added account. */
  activate: Schema.optional(Schema.Boolean),
});
export type ProviderAccountsAddInput = typeof ProviderAccountsAddInput.Type;

export const ProviderAccountsLoginInstruction = Schema.Struct({
  command: TrimmedNonEmptyString,
  args: Schema.Array(Schema.String),
  /** Non-sensitive isolation env hints (e.g., CODEX_HOME, CLAUDE_CONFIG_DIR, XDG_DATA_HOME). */
  environmentOverrides: Schema.Record(Schema.String, Schema.String),
  note: Schema.optional(TrimmedNonEmptyString),
});
export type ProviderAccountsLoginInstruction = typeof ProviderAccountsLoginInstruction.Type;

export const ProviderAccountsAddResult = Schema.Struct({
  account: ProviderAccount,
  route: ProviderAccountRoute,
  loginInstruction: Schema.optional(ProviderAccountsLoginInstruction),
});
export type ProviderAccountsAddResult = typeof ProviderAccountsAddResult.Type;

export const ProviderAccountsBeginSignInInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  /** Restore this managed account only if provider identity and workspace match. */
  reconnectAccountId: Schema.optional(ProviderAccountId),
  label: Schema.optional(TrimmedNonEmptyString),
  authMethod: Schema.optional(ProviderAccountAuthMethod),
  apiKey: Schema.optional(TrimmedNonEmptyString),
  activate: Schema.optional(Schema.Boolean),
});
export type ProviderAccountsBeginSignInInput = typeof ProviderAccountsBeginSignInInput.Type;

export const ProviderAccountsSignInInput = Schema.Struct({ sessionId: Schema.String });
export type ProviderAccountsSignInInput = typeof ProviderAccountsSignInInput.Type;

export const ProviderAccountsSubmitSignInCodeInput = Schema.Struct({
  sessionId: Schema.String,
  code: TrimmedNonEmptyString,
});
export type ProviderAccountsSubmitSignInCodeInput =
  typeof ProviderAccountsSubmitSignInCodeInput.Type;

export const ProviderAccountsSignInSession = Schema.Struct({
  sessionId: Schema.String,
  reconnected: Schema.optional(Schema.Boolean),
  status: Schema.Literals([
    "starting",
    "awaiting_browser",
    "awaiting_code",
    "verifying",
    "completed",
    "cancelled",
    "failed",
  ]),
  authUrl: Schema.optional(Schema.String),
  userCode: Schema.optional(Schema.String),
  acceptsCodeInput: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.String),
  account: Schema.optional(ProviderAccount),
  route: Schema.optional(ProviderAccountRoute),
});
export type ProviderAccountsSignInSession = typeof ProviderAccountsSignInSession.Type;

export const ProviderAccountsValidateInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  accountId: ProviderAccountId,
});
export type ProviderAccountsValidateInput = typeof ProviderAccountsValidateInput.Type;

export const ProviderAccountsValidateResult = Schema.Struct({
  account: ProviderAccount,
  valid: Schema.Boolean,
  reason: Schema.optional(TrimmedNonEmptyString),
});
export type ProviderAccountsValidateResult = typeof ProviderAccountsValidateResult.Type;

export const ProviderAccountsUpdateInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  accountId: Schema.optional(ProviderAccountId),
  label: Schema.optional(TrimmedNonEmptyString),
  paused: Schema.optional(Schema.Boolean),
  orderAccountIds: Schema.optional(Schema.Array(ProviderAccountId)),
  failoverPolicy: Schema.optional(ProviderAccountFailoverPolicy),
  /** Rotate stored API key (bumps credentialRevision and invalidates stale quota). */
  apiKey: Schema.optional(TrimmedNonEmptyString),
  /** Rotate stored token snapshot JSON (bumps credentialRevision and invalidates stale quota). */
  tokenSnapshotJson: Schema.optional(TrimmedNonEmptyString),
  clearCooldown: Schema.optional(Schema.Boolean),
});
export type ProviderAccountsUpdateInput = typeof ProviderAccountsUpdateInput.Type;

export const ProviderAccountsUpdateResult = Schema.Struct({
  account: Schema.optional(ProviderAccount),
  route: ProviderAccountRoute,
});
export type ProviderAccountsUpdateResult = typeof ProviderAccountsUpdateResult.Type;

export const ProviderAccountsRemoveInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  accountId: ProviderAccountId,
});
export type ProviderAccountsRemoveInput = typeof ProviderAccountsRemoveInput.Type;

export const ProviderAccountsRemoveResult = Schema.Struct({
  removedAccountId: ProviderAccountId,
  route: ProviderAccountRoute,
});
export type ProviderAccountsRemoveResult = typeof ProviderAccountsRemoveResult.Type;

export const ProviderAccountsSwitchInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  accountId: ProviderAccountId,
  /** If true, unpause the target account automatically before activating it. */
  unpauseIfPaused: Schema.optional(Schema.Boolean),
});
export type ProviderAccountsSwitchInput = typeof ProviderAccountsSwitchInput.Type;

export const ProviderAccountsSwitchResult = Schema.Struct({
  previousAccountId: Schema.NullOr(ProviderAccountId),
  activeAccount: ProviderAccount,
  route: ProviderAccountRoute,
  staleQuotaInvalidated: Schema.Boolean,
});
export type ProviderAccountsSwitchResult = typeof ProviderAccountsSwitchResult.Type;

export const ProviderAccountsRefreshQuotaInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  /** Omit to refresh every non-paused account under `instanceId`. */
  accountId: Schema.optional(ProviderAccountId),
});
export type ProviderAccountsRefreshQuotaInput = typeof ProviderAccountsRefreshQuotaInput.Type;

export const ProviderAccountsRefreshQuotaResult = Schema.Struct({
  instanceId: ProviderInstanceId,
  quotas: Schema.Array(ProviderAccountQuotaSnapshot),
});
export type ProviderAccountsRefreshQuotaResult = typeof ProviderAccountsRefreshQuotaResult.Type;
