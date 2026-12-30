import * as Schema from "effect/Schema";
import { PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Coordination metadata is additive to the version-1 MCP handoff contract.
 * Older callers can omit every field below while newer Core routes can freeze
 * the contract and carry each integration gate explicitly.
 */
const ContractVersion = PositiveInt.check(Schema.isLessThanOrEqualTo(255));
const ContractActor = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const ContractNote = TrimmedNonEmptyString.check(Schema.isMaxLength(2000));

export const CoreTaskWorktreePolicy = Schema.Literals(["none", "shared", "isolated"]);
export type CoreTaskWorktreePolicy = typeof CoreTaskWorktreePolicy.Type;

export const CoreTaskWorktreeReason = Schema.Literals([
  "research",
  "review",
  "shared_context",
  "conflicting_code_changes",
  "explicit_request",
]);
export type CoreTaskWorktreeReason = typeof CoreTaskWorktreeReason.Type;

/** The immutable handoff boundary captured before a worker is dispatched. */
export const CoreContractFreeze = Schema.Struct({
  version: ContractVersion,
  /** `status` is accepted for the command-oriented route wire shape. */
  status: Schema.optionalKey(Schema.Literals(["draft", "frozen", "superseded"])),
  frozen: Schema.optionalKey(Schema.Boolean),
  frozenAt: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  frozenBy: Schema.optionalKey(ContractActor),
});
export type CoreContractFreeze = typeof CoreContractFreeze.Type;

export const CoreTaskResponsibility = Schema.Struct({
  scope: Schema.Array(ContractNote).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  outOfScope: Schema.optionalKey(Schema.Array(ContractNote).check(Schema.isMaxLength(8))),
  owner: Schema.optionalKey(ContractActor),
});
export type CoreTaskResponsibility = typeof CoreTaskResponsibility.Type;

export const CoreTaskProposalApproval = Schema.Struct({
  status: Schema.Literals(["pending", "approved", "rejected", "changes_requested"]),
  required: Schema.Boolean,
  proposalId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  approvedBy: Schema.optionalKey(ContractActor),
  approvedAt: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  note: Schema.optionalKey(ContractNote),
});
export type CoreTaskProposalApproval = typeof CoreTaskProposalApproval.Type;

export const CoreTaskIntegrationReadiness = Schema.Struct({
  status: Schema.Literals(["pending", "ready", "blocked", "integrated"]),
  required: Schema.Boolean,
  checks: Schema.optionalKey(Schema.Array(ContractNote).check(Schema.isMaxLength(12))),
  blockers: Schema.optionalKey(Schema.Array(ContractNote).check(Schema.isMaxLength(12))),
  evidence: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(8))),
});
export type CoreTaskIntegrationReadiness = typeof CoreTaskIntegrationReadiness.Type;

export const CoreTaskReviewGate = Schema.Struct({
  status: Schema.Literals(["pending", "approved", "rejected", "skipped"]),
  required: Schema.Boolean,
  reviewer: Schema.optionalKey(ContractActor),
  feedback: Schema.optionalKey(ContractNote),
  checkedAt: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type CoreTaskReviewGate = typeof CoreTaskReviewGate.Type;

export const CoreAgentArtifact = Schema.Struct({
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(1024)),
  kind: Schema.optionalKey(
    Schema.Literals(["file", "directory", "patch", "report", "test", "other"]),
  ),
  status: Schema.optionalKey(Schema.Literals(["produced", "verified", "rejected"])),
  checksum: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
});
export type CoreAgentArtifact = typeof CoreAgentArtifact.Type;

/** Artifacts published by a worker and consumed by the integration gate. */
export const CoreAgentArtifacts = Schema.Array(CoreAgentArtifact).check(Schema.isMaxLength(32));
export type CoreAgentArtifacts = typeof CoreAgentArtifacts.Type;

/** Rust's deterministic runtime reducer uses this state shape over JSONL. */
export const CoreRuntimeTaskStatus = Schema.Literals([
  "pending",
  "running",
  "review",
  "completed",
  "failed",
  "cancelled",
]);
export type CoreRuntimeTaskStatus = typeof CoreRuntimeTaskStatus.Type;

export const CoreRuntimePlanStatus = Schema.Literals([
  "running",
  "paused",
  "review",
  "completed",
  "failed",
  "cancelled",
  "budget_exceeded",
]);
export type CoreRuntimePlanStatus = typeof CoreRuntimePlanStatus.Type;

export const CoreRuntimeTaskSpec = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  dependsOn: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  review: Schema.Boolean,
});
export type CoreRuntimeTaskSpec = typeof CoreRuntimeTaskSpec.Type;

export const CoreRuntimeTaskState = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  status: CoreRuntimeTaskStatus,
  attempts: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  startedAt: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  finishedAt: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  retryAfter: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  costUnits: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  result: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});
export type CoreRuntimeTaskState = typeof CoreRuntimeTaskState.Type;

export const CoreRuntimePlanState = Schema.Struct({
  requestId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  request: TrimmedNonEmptyString,
  steps: Schema.Array(CoreRuntimeTaskSpec).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  tasks: Schema.Array(CoreRuntimeTaskState).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  maxParallel: PositiveInt.check(Schema.isLessThanOrEqualTo(6)),
  timeoutMs: PositiveInt,
  maxAttempts: PositiveInt.check(Schema.isLessThanOrEqualTo(3)),
  retryBackoffMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  maxCostUnits: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  retryOn: Schema.Array(Schema.Literals(["transient", "provider_unavailable", "conflict"])),
  contractFrozen: Schema.Boolean,
  proposalApproved: Schema.Boolean,
  reviewRequired: Schema.Boolean,
  reviewApproved: Schema.Boolean,
  integrationRequired: Schema.Boolean,
  integrationReady: Schema.Boolean,
  status: CoreRuntimePlanStatus,
  totalCostUnits: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  appliedCommands: Schema.Array(TrimmedNonEmptyString),
});
export type CoreRuntimePlanState = typeof CoreRuntimePlanState.Type;

/**
 * Routing metadata shared by the coordinator and execution workers.
 *
 * The route is additive-friendly so old persisted commands remain readable.
 * New dispatches should provide every gate and freeze field.
 */
export const CoreTaskRouteSchema = Schema.Struct({
  revision: Schema.optionalKey(Schema.Union([PositiveInt, TrimmedNonEmptyString])),
  independent: Schema.optionalKey(Schema.Boolean),
  specialistHandoff: Schema.optionalKey(
    Schema.Union([Schema.Literal(true), Schema.String.check(Schema.isMaxLength(4000))]),
  ),
  contractVersion: Schema.optionalKey(ContractVersion),
  contractFrozen: Schema.optionalKey(Schema.Boolean),
  freeze: Schema.optionalKey(CoreContractFreeze),
  taskId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  role: Schema.optionalKey(
    Schema.Literals(["implementation", "research", "review", "design", "test", "general"]),
  ),
  responsibility: Schema.optionalKey(CoreTaskResponsibility),
  worktreePolicy: Schema.optionalKey(CoreTaskWorktreePolicy),
  worktreeReason: Schema.optionalKey(CoreTaskWorktreeReason),
  proposalApproval: Schema.optionalKey(CoreTaskProposalApproval),
  /** Alias used by command payloads. Kept alongside proposalApproval for compatibility. */
  proposal: Schema.optionalKey(CoreTaskProposalApproval),
  integrationReadiness: Schema.optionalKey(CoreTaskIntegrationReadiness),
  integration: Schema.optionalKey(CoreTaskIntegrationReadiness),
  reviewGate: Schema.optionalKey(CoreTaskReviewGate),
  artifacts: Schema.optionalKey(CoreAgentArtifacts),
});
export type CoreTaskRoute = typeof CoreTaskRouteSchema.Type;

/** Research and review never need a checkout; conflicting code work is isolated. */
export function coreTaskWorktreePolicy(input: {
  readonly role?: CoreTaskRoute["role"] | undefined;
  readonly conflictingCodeChanges?: boolean | undefined;
}): CoreTaskWorktreePolicy {
  if (input.role === "research" || input.role === "review") return "none";
  return input.conflictingCodeChanges ? "isolated" : "shared";
}

export function freezeCoreTaskContract(
  contract: OrchestratorMcpTaskContract,
  input: { readonly frozenBy?: string; readonly frozenAt?: number } = {},
): OrchestratorMcpTaskContract {
  const version = contract.contractVersion ?? contract.freeze?.version ?? contract.version;
  return {
    ...contract,
    contractVersion: version,
    contractFrozen: true,
    freeze: {
      version,
      status: "frozen",
      frozen: true,
      ...(input.frozenBy === undefined ? {} : { frozenBy: input.frozenBy }),
      ...(input.frozenAt === undefined ? {} : { frozenAt: input.frozenAt }),
    },
  };
}

export function proposeCoreTaskContractUpgrade(
  contract: OrchestratorMcpTaskContract,
  input: {
    readonly version: number;
    readonly proposalId?: string;
    readonly note?: string;
  },
): OrchestratorMcpTaskContract {
  const current = contract.contractVersion ?? contract.freeze?.version ?? contract.version;
  if (!Number.isSafeInteger(input.version) || input.version <= current)
    throw new Error("合同升级版本必须高于当前版本");
  return {
    ...contract,
    contractVersion: input.version,
    contractFrozen: false,
    freeze: { version: input.version, status: "draft", frozen: false },
    proposalApproval: {
      required: true,
      status: "pending",
      ...(input.proposalId === undefined ? {} : { proposalId: input.proposalId }),
      ...(input.note === undefined ? {} : { note: input.note }),
    },
  };
}

/** Versioned handoff policy shared by MCP input and persisted orchestration commands. */
export const OrchestratorMcpTaskContract = Schema.Struct({
  version: Schema.Literal(1),
  contractVersion: Schema.optional(ContractVersion),
  contractFrozen: Schema.optional(Schema.Boolean),
  deliverables: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(240))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  acceptance: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(400))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  artifacts: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(360))).check(Schema.isMaxLength(8)),
  ),
  retry: Schema.optional(
    Schema.Struct({
      maxAttempts: PositiveInt.check(Schema.isLessThanOrEqualTo(3)),
      on: Schema.Array(Schema.Literals(["transient", "provider_unavailable", "conflict"])).check(
        Schema.isMaxLength(3),
      ),
    }),
  ),
  /** Optional coordination metadata. Omitted for legacy MCP callers. */
  freeze: Schema.optional(CoreContractFreeze),
  worktreePolicy: Schema.optional(CoreTaskWorktreePolicy),
  worktreeReason: Schema.optional(CoreTaskWorktreeReason),
  proposalApproval: Schema.optional(CoreTaskProposalApproval),
  proposal: Schema.optional(CoreTaskProposalApproval),
  integrationReadiness: Schema.optional(CoreTaskIntegrationReadiness),
  integration: Schema.optional(CoreTaskIntegrationReadiness),
  reviewGate: Schema.optional(CoreTaskReviewGate),
  responsibility: Schema.optional(CoreTaskResponsibility),
}).annotate({
  description:
    "Version 1 handoff contract. Keep deliverables and acceptance criteria explicit so results can be reviewed and retried safely.",
});
export type OrchestratorMcpTaskContract = typeof OrchestratorMcpTaskContract.Type;
