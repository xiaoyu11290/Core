import { describe, expect, it } from "vite-plus/test";
import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  type OrchestratorMcpTaskContract,
} from "@t3tools/contracts";
import {
  buildDelegationBrief,
  classifyDelegation,
  contractDispatchIssue,
  delegationWorktreePolicy,
  DELEGATION_BRIEF_MAX_CHARS,
  parallelArtifactConflicts,
  parallelArtifactConflictIndexes,
  selectDelegationTarget,
  unsafeArtifactPaths,
} from "./delegationProtocol.ts";

const contract: OrchestratorMcpTaskContract = {
  version: 1,
  deliverables: ["a reviewed patch"],
  acceptance: ["focused test passes"],
  artifacts: ["packages/core/src/index.ts"],
  retry: { maxAttempts: 2, on: ["transient"] },
};

describe("delegation protocol", () => {
  it("classifies explicit roles and keeps dependent work serial", () => {
    expect(classifyDelegation({ task: "inspect", role: "review" })).toEqual({
      kind: "review",
      execution: "parallel",
      reason: "explicit_role",
    });
    expect(
      classifyDelegation({
        task: "implement the fix",
        role: "implementation",
        afterTaskId: NodeId.make("node-1"),
      }),
    ).toEqual({ kind: "implementation", execution: "serial", reason: "dependency" });
  });

  it("uses keywords when a role is omitted", () => {
    expect(classifyDelegation({ task: "请做一次安全审查" })).toMatchObject({
      kind: "review",
      reason: "keyword",
    });
  });

  it("selects a unique permitted model from notes and history", () => {
    expect(
      selectDelegationTarget(
        undefined,
        [
          {
            instanceId: ProviderInstanceId.make("codex"),
            driver: ProviderDriverKind.make("codex"),
            models: [{ slug: "gpt-dev" }],
          },
          {
            instanceId: ProviderInstanceId.make("claude"),
            driver: ProviderDriverKind.make("claudeAgent"),
            models: [{ slug: "claude-haiku" }],
          },
        ],
        {
          task: "audit the release tests",
          role: "test",
          notes: { "claude:claude-haiku": "fast test specialist" },
          history: [
            {
              instanceId: "claude",
              model: "claude-haiku",
              acceptedCount: 3,
              completedCount: 4,
              failedCount: 0,
            },
          ],
        },
      ),
    ).toMatchObject({ providerInstanceId: "claude", model: "claude-haiku" });
    expect(
      selectDelegationTarget(
        undefined,
        [
          {
            instanceId: ProviderInstanceId.make("a"),
            driver: ProviderDriverKind.make("codex"),
            models: [{ slug: "one" }],
          },
          {
            instanceId: ProviderInstanceId.make("b"),
            driver: ProviderDriverKind.make("codex"),
            models: [{ slug: "two" }],
          },
        ],
        { task: "unclassified work" },
      ),
    ).toBeUndefined();
  });

  it("builds a bounded versioned brief with acceptance and retry policy", () => {
    const brief = buildDelegationBrief("Implement the fix", "implementation", {
      ...contract,
      contractVersion: 2,
      contractFrozen: true,
      responsibility: { scope: ["coordinator files"], outOfScope: ["credentials"] },
      worktreePolicy: "isolated",
      worktreeReason: "conflicting_code_changes",
      proposalApproval: { required: true, status: "approved" },
      integrationReadiness: { required: true, status: "pending" },
      reviewGate: { required: true, status: "pending" },
    });
    expect(brief).toContain("Dispatch brief v1");
    expect(brief).toContain("Contract: v2, frozen");
    expect(brief).toContain("Responsibility:");
    expect(brief).toContain("Worktree policy: isolated");
    expect(brief).toContain("Proposal approval: approved required");
    expect(brief).toContain("Integration gate: pending");
    expect(brief).toContain("Review gate: pending required");
    expect(brief).toContain("Deliverables:\n- a reviewed patch");
    expect(brief).toContain("Acceptance criteria:\n- focused test passes");
    expect(brief).toContain("Artifacts (relative paths only):");
    expect(brief).toContain("Retry policy: up to 2 attempts on transient.");
    expect(
      buildDelegationBrief("x".repeat(120_000), "implementation", contract).length,
    ).toBeLessThanOrEqual(DELEGATION_BRIEF_MAX_CHARS);
    expect(buildDelegationBrief("x".repeat(120_000), undefined, undefined).length).toBeLessThan(
      25_000,
    );
  });

  it("detects conflicting parallel artifact claims", () => {
    expect(
      parallelArtifactConflicts([
        contract,
        { ...contract, artifacts: ["packages/core/src/index.ts"] },
      ]),
    ).toEqual(["packages/core/src/index.ts"]);
    expect(
      parallelArtifactConflictIndexes([
        contract,
        { ...contract, artifacts: ["packages/core/src/index.ts"] },
      ]),
    ).toEqual([0, 1]);
    expect(parallelArtifactConflicts([contract, { ...contract, artifacts: ["other.ts"] }])).toEqual(
      [],
    );
    expect(
      parallelArtifactConflicts([
        { ...contract, artifacts: ["./packages\\core//src/index.ts"] },
        { ...contract, artifacts: ["packages/core/src/index.ts"] },
      ]),
    ).toEqual(["packages/core/src/index.ts"]);
  });

  it("keeps research and review in the shared checkout and isolates conflicting code", () => {
    expect(delegationWorktreePolicy({ task: "research the API", role: "research" })).toBe("none");
    expect(
      delegationWorktreePolicy({
        task: "review the patch",
        role: "review",
        explicitIsolation: "worktree",
      }),
    ).toBe("none");
    expect(
      delegationWorktreePolicy({
        task: "implement the fix",
        role: "implementation",
        artifactConflict: true,
      }),
    ).toBe("isolated");
    expect(delegationWorktreePolicy({ task: "implement the fix", role: "implementation" })).toBe(
      "shared",
    );
  });

  it("requires explicit freeze and proposal approval when those gates are present", () => {
    expect(
      contractDispatchIssue({
        ...contract,
        freeze: { version: 1, frozen: false },
      } as typeof contract),
    ).toContain("Contract Freeze");
    expect(
      contractDispatchIssue({
        ...contract,
        proposalApproval: { required: true, status: "pending" },
      } as typeof contract),
    ).toContain("批准");
    expect(
      contractDispatchIssue({
        ...contract,
        freeze: { version: 1, status: "frozen" },
        proposalApproval: { required: true, status: "approved" },
      } as typeof contract),
    ).toBeUndefined();
  });

  it("rejects artifact claims that escape the shared checkout", () => {
    expect(
      unsafeArtifactPaths([{ ...contract, artifacts: ["../outside.txt", "/tmp/file"] }]),
    ).toEqual(["../outside.txt", "/tmp/file"]);
    expect(unsafeArtifactPaths([{ ...contract, artifacts: ["C:temp\\file.txt", "."] }])).toEqual([
      ".",
      "C:temp\\file.txt",
    ]);
  });
});
