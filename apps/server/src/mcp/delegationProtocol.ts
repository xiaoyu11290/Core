import { coreTaskWorktreePolicy } from "@t3tools/contracts";
import type {
  ProviderDriverKind,
  ProviderInstanceId,
  OrchestratorMcpDelegateTaskInput,
  OrchestratorMcpTarget,
  OrchestratorMcpTaskContract,
  OrchestratorMcpTaskRole,
} from "@t3tools/contracts";

/** The smallest task taxonomy used by routing and review. */
export type DelegationKind =
  | "research"
  | "design"
  | "implementation"
  | "test"
  | "review"
  | "general";

export interface DelegationClassification {
  readonly kind: DelegationKind;
  readonly execution: "parallel" | "serial";
  readonly reason: "explicit_role" | "dependency" | "keyword" | "default";
}

export interface DelegationProviderCandidate {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly models: readonly {
    readonly slug: string;
    readonly aliases?: readonly string[] | undefined;
  }[];
}

export interface DelegationModelHistory {
  readonly instanceId: string;
  readonly model: string;
  readonly completedCount: number;
  readonly failedCount: number;
  readonly acceptedCount: number;
}

const roleKinds: Readonly<Record<OrchestratorMcpTaskRole, DelegationKind>> = {
  research: "research",
  design: "design",
  implementation: "implementation",
  test: "test",
  review: "review",
  general: "general",
};

const keywordKinds: readonly [RegExp, DelegationKind][] = [
  [/\b(?:test|tests|testing|coverage|ci|lint|typecheck)\b|测试|验证|覆盖率/iu, "test"],
  [/\b(?:review|audit|inspect|security)\b|审查|审核|复核|检查/iu, "review"],
  [/\b(?:research|investigate|survey|find|compare)\b|研究|调研|调查|对比/iu, "research"],
  [/\b(?:design|architecture|proposal|schema)\b|设计|架构|方案|协议/iu, "design"],
  [/\b(?:implement|implementation|code|fix|build)\b|实现|开发|修复|编码/iu, "implementation"],
];

export const DELEGATION_BRIEF_MAX_CHARS = 32_000;

/** Pick a permitted model only when its notes/history produce a clear winner. */
export function selectDelegationTarget(
  requested: OrchestratorMcpTarget | undefined,
  providers: readonly DelegationProviderCandidate[],
  hints: {
    readonly task: string;
    readonly role?: OrchestratorMcpTaskRole;
    readonly notes?: Readonly<Record<string, string>>;
    readonly history?: readonly DelegationModelHistory[];
  },
): OrchestratorMcpTarget | undefined {
  const candidates = providers.flatMap((provider) =>
    provider.models.flatMap((model) => {
      const requestedProvider = requested?.providerInstanceId;
      const requestedDriver = requested?.driverKind;
      if (requestedProvider && requestedProvider !== provider.instanceId) return [];
      if (requestedDriver && requestedDriver !== provider.driver) return [];
      if (
        requested?.model &&
        requested.model !== model.slug &&
        !model.aliases?.some((alias) => alias.toLowerCase() === requested.model?.toLowerCase())
      )
        return [];
      const note = hints.notes?.[`${provider.instanceId}:${model.slug}`] ?? "";
      const words = hints.task.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
      const noteScore = words.reduce(
        (score, word) => score + (note.toLocaleLowerCase().includes(word) ? 2 : 0),
        0,
      );
      const history = hints.history?.find(
        (row) => row.instanceId === provider.instanceId && row.model === model.slug,
      );
      const reliability = history
        ? history.acceptedCount * 3 + history.completedCount - history.failedCount * 4
        : 0;
      const roleScore =
        hints.role === "implementation" && /(?:code|coder|dev|sonnet|gpt)/iu.test(model.slug)
          ? 1
          : hints.role === "test" && /(?:mini|haiku|flash)/iu.test(model.slug)
            ? 1
            : 0;
      return [{ provider, model, score: noteScore + reliability + roleScore }];
    }),
  );
  if (!candidates.length) return undefined;
  if (requested?.model || requested?.providerInstanceId || requested?.driverKind) {
    return candidates.length === 1
      ? {
          ...requested,
          providerInstanceId: candidates[0]!.provider.instanceId,
          model: candidates[0]!.model.slug,
        }
      : undefined;
  }
  const ranked = candidates.toSorted(
    (left, right) => right.score - left.score || left.model.slug.localeCompare(right.model.slug),
  );
  if (ranked.length > 1 && ranked[0]!.score === ranked[1]!.score) return undefined;
  if (ranked[0]!.score <= 0 && ranked.length > 1) return undefined;
  return {
    ...requested,
    providerInstanceId: ranked[0]!.provider.instanceId,
    model: ranked[0]!.model.slug,
  };
}

/** Classify before dispatch. Explicit roles win, and dependencies force serial execution. */
export function classifyDelegation(
  input: Pick<OrchestratorMcpDelegateTaskInput, "task" | "role" | "afterTaskId" | "parallel">,
): DelegationClassification {
  if (input.role && input.role !== "general") {
    return {
      kind: roleKinds[input.role],
      execution: input.afterTaskId ? "serial" : "parallel",
      reason: input.afterTaskId ? "dependency" : "explicit_role",
    };
  }
  const kind = keywordKinds.find(([pattern]) => pattern.test(input.task))?.[1] ?? "general";
  return {
    kind,
    execution: input.afterTaskId || input.parallel?.length === 0 ? "serial" : "parallel",
    reason: input.afterTaskId ? "dependency" : kind === "general" ? "default" : "keyword",
  };
}

/** Build one bounded, versioned brief that every worker can validate against. */
export function buildDelegationBrief(
  task: string,
  role: OrchestratorMcpTaskRole | undefined,
  contract: OrchestratorMcpTaskContract | undefined,
): string {
  const boundedTask =
    task.length > 24_000 ? `${task.slice(0, 24_000)}\n[task truncated at dispatch boundary]` : task;
  if (!contract)
    return role && role !== "general"
      ? `Act as the ${role} sub-agent for this task.\n\n${boundedTask}`
      : boundedTask;
  const classification = classifyDelegation({ task, role });
  const lines = [
    "Dispatch brief v1",
    `Role: ${role ?? classification.kind}`,
    ...(contract.contractVersion !== undefined || contract.freeze
      ? [
          `Contract: v${contract.contractVersion ?? contract.freeze?.version ?? contract.version}${
            contract.contractFrozen === true ||
            contract.freeze?.frozen === true ||
            contract.freeze?.status === "frozen"
              ? ", frozen"
              : ", requires freeze before dispatch"
          }`,
        ]
      : []),
    "Task:",
    boundedTask,
    ...(contract.responsibility
      ? [
          "Responsibility:",
          ...contract.responsibility.scope.map((value) => `- ${value}`),
          ...(contract.responsibility.outOfScope?.length
            ? ["Out of scope:", ...contract.responsibility.outOfScope.map((value) => `- ${value}`)]
            : []),
        ]
      : []),
    "Deliverables:",
    ...contract.deliverables.map((value) => `- ${value}`),
    "Acceptance criteria:",
    ...contract.acceptance.map((value) => `- ${value}`),
    ...(contract.artifacts?.length
      ? ["Artifacts (relative paths only):", ...contract.artifacts.map((value) => `- ${value}`)]
      : []),
    ...(contract.retry
      ? [
          `Retry policy: up to ${contract.retry.maxAttempts} attempts on ${contract.retry.on.join(", ")}.`,
        ]
      : []),
    ...(contract.worktreePolicy
      ? [
          `Worktree policy: ${contract.worktreePolicy}${
            contract.worktreeReason ? ` (${contract.worktreeReason})` : ""
          }.`,
        ]
      : []),
    ...((contract.proposalApproval ?? contract.proposal)
      ? [
          `Proposal approval: ${(contract.proposalApproval ?? contract.proposal)!.status}${
            (contract.proposalApproval ?? contract.proposal)!.required ? " required" : ""
          }.`,
        ]
      : []),
    ...((contract.integrationReadiness ?? contract.integration)
      ? [`Integration gate: ${(contract.integrationReadiness ?? contract.integration)!.status}.`]
      : []),
    ...(contract.reviewGate
      ? [
          `Review gate: ${contract.reviewGate.status}${
            contract.reviewGate.required ? " required" : ""
          }.`,
        ]
      : []),
  ];
  const rendered = lines.join("\n");
  return rendered.length <= DELEGATION_BRIEF_MAX_CHARS
    ? rendered
    : `${rendered.slice(0, DELEGATION_BRIEF_MAX_CHARS - 32)}\n[brief truncated]`;
}

/** Prevent two parallel workers from claiming the same output path. */
export function parallelArtifactConflicts(
  contracts: readonly (OrchestratorMcpTaskContract | undefined)[],
): readonly string[] {
  const owners = new Map<string, number>();
  const conflicts = new Set<string>();
  contracts.forEach((contract, index) => {
    for (const artifact of contract?.artifacts ?? []) {
      const path = artifact
        .replaceAll("\\", "/")
        .trim()
        .toLowerCase()
        .split("/")
        .filter((segment) => segment.length > 0 && segment !== ".")
        .join("/");
      if (!path) continue;
      const previous = owners.get(path);
      if (previous !== undefined && previous !== index) conflicts.add(path);
      else owners.set(path, index);
    }
  });
  return [...conflicts].toSorted();
}

/** Return the assignment indexes that claim an artifact also claimed by another assignment. */
export function parallelArtifactConflictIndexes(
  contracts: readonly (OrchestratorMcpTaskContract | undefined)[],
): readonly number[] {
  const owners = new Map<string, number>();
  const conflicts = new Set<number>();
  contracts.forEach((contract, index) => {
    for (const artifact of contract?.artifacts ?? []) {
      const path = artifact
        .replaceAll("\\", "/")
        .trim()
        .toLowerCase()
        .split("/")
        .filter((segment) => segment.length > 0 && segment !== ".")
        .join("/");
      if (!path) continue;
      const previous = owners.get(path);
      if (previous !== undefined && previous !== index) {
        conflicts.add(previous);
        conflicts.add(index);
      } else owners.set(path, index);
    }
  });
  return [...conflicts].toSorted((left, right) => left - right);
}

/** The default checkout policy keeps read-only work together and isolates conflicting writes. */
export function delegationWorktreePolicy(input: {
  readonly task: string;
  readonly role?: OrchestratorMcpTaskRole | undefined;
  readonly explicitIsolation?: "shared" | "worktree" | undefined;
  readonly artifactConflict?: boolean | undefined;
}): "none" | "shared" | "isolated" {
  const kind = classifyDelegation({ task: input.task, role: input.role }).kind;
  return coreTaskWorktreePolicy({
    role: input.role ?? kind,
    conflictingCodeChanges: input.explicitIsolation === "worktree" || input.artifactConflict,
  });
}

/** Validate the optional plan/freeze gates without changing the legacy contract shape. */
export function contractDispatchIssue(
  contract: OrchestratorMcpTaskContract | undefined,
): string | undefined {
  if (!contract) return undefined;
  const value = contract as OrchestratorMcpTaskContract & {
    readonly freeze?: { readonly frozen?: boolean; readonly status?: string };
    readonly contractFrozen?: boolean;
    readonly proposal?: { readonly required?: boolean; readonly status?: string };
    readonly proposalApproval?: { readonly required?: boolean; readonly status?: string };
  };
  if (value.contractFrozen === false) return "合同必须先完成 Contract Freeze，再派单。";
  if (
    value.freeze &&
    (value.freeze.frozen === false ||
      (value.freeze.status !== undefined && value.freeze.status !== "frozen"))
  )
    return "合同必须先完成 Contract Freeze，再派单。";
  const proposal = value.proposalApproval ?? value.proposal;
  if (proposal?.required && proposal.status !== "approved")
    return "变更提案需要先获得批准，再派单。";
  return undefined;
}

/** Artifact claims are relative to the shared checkout and cannot escape it. */
export function unsafeArtifactPaths(
  contracts: readonly (OrchestratorMcpTaskContract | undefined)[],
): readonly string[] {
  return contracts
    .flatMap((contract) => contract?.artifacts ?? [])
    .filter((artifact) => {
      const normalized = artifact.replaceAll("\\", "/").trim();
      return (
        normalized.length === 0 ||
        normalized === "." ||
        normalized.startsWith("/") ||
        /^[A-Za-z]:/u.test(normalized) ||
        normalized.split("/").some((segment) => segment === "..")
      );
    })
    .toSorted();
}
