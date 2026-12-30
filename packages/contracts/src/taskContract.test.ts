import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import rustContractFixture from "../../../native/core-task-protocol/fixtures/core-task-contract.json" with {
  type: "json",
};
import rustRuntimeFixture from "../../../native/core-task-protocol/fixtures/runtime-plan.json" with {
  type: "json",
};

import {
  coreTaskWorktreePolicy,
  CoreAgentArtifacts,
  CoreTaskRouteSchema,
  CoreRuntimePlanState,
  freezeCoreTaskContract,
  OrchestratorMcpTaskContract,
  proposeCoreTaskContractUpgrade,
} from "./taskContract.ts";

const decodeContract = Schema.decodeUnknownSync(OrchestratorMcpTaskContract);
const decodeRoute = Schema.decodeUnknownSync(CoreTaskRouteSchema);
const encodeContract = Schema.encodeSync(OrchestratorMcpTaskContract);
const decodeRuntimePlan = Schema.decodeUnknownSync(CoreRuntimePlanState);

describe("Core task contracts", () => {
  it("keeps the version-1 MCP contract decodable without coordination metadata", () => {
    expect(
      decodeContract({
        version: 1,
        deliverables: ["patch"],
        acceptance: ["focused tests pass"],
      }),
    ).toMatchObject({ version: 1, deliverables: ["patch"], acceptance: ["focused tests pass"] });
  });

  it("carries the frozen route and all execution gates", () => {
    const route = decodeRoute({
      revision: 2,
      independent: true,
      specialistHandoff: "Keep ownership of the migration files.",
      contractVersion: 1,
      contractFrozen: true,
      freeze: { version: 1, frozen: true, frozenBy: "core-main" },
      role: "implementation",
      responsibility: {
        scope: ["Update the coordinator"],
        outOfScope: ["Do not change provider credentials"],
      },
      worktreePolicy: "isolated",
      worktreeReason: "conflicting_code_changes",
      proposalApproval: { status: "approved", required: true, proposalId: "proposal-1" },
      integrationReadiness: { status: "ready", required: true, checks: ["types"] },
      reviewGate: { status: "pending", required: true },
      artifacts: [{ path: "artifacts/route.json", kind: "report", status: "produced" }],
    });

    expect(route.contractFrozen).toBe(true);
    expect(route.worktreePolicy).toBe("isolated");
    expect(route.proposalApproval?.status).toBe("approved");
    expect(route.integrationReadiness?.status).toBe("ready");
  });

  it("keeps research and review shared-checkout policy explicit", () => {
    expect(coreTaskWorktreePolicy({ role: "research" })).toBe("none");
    expect(coreTaskWorktreePolicy({ role: "review" })).toBe("none");
    expect(coreTaskWorktreePolicy({ role: "implementation", conflictingCodeChanges: true })).toBe(
      "isolated",
    );
    expect(coreTaskWorktreePolicy({ role: "implementation" })).toBe("shared");
  });

  it("bounds published worker artifacts", () => {
    expect(Schema.is(CoreAgentArtifacts)([])).toBe(true);
    expect(Schema.is(CoreAgentArtifacts)([{ path: "artifacts/report.md", kind: "report" }])).toBe(
      true,
    );
    expect(Schema.is(CoreAgentArtifacts)([{ path: " " }])).toBe(false);
  });

  it("freezes a contract and stages a versioned upgrade", () => {
    const contract = decodeContract({
      version: 1,
      deliverables: ["patch"],
      acceptance: ["tests pass"],
    });
    const frozen = freezeCoreTaskContract(contract, { frozenBy: "core", frozenAt: 10 });
    expect(frozen).toMatchObject({
      contractVersion: 1,
      contractFrozen: true,
      freeze: { status: "frozen" },
    });
    const upgrade = proposeCoreTaskContractUpgrade(frozen, {
      version: 2,
      proposalId: "proposal-2",
      note: "add integration evidence",
    });
    expect(upgrade).toMatchObject({
      contractVersion: 2,
      contractFrozen: false,
      freeze: { status: "draft" },
      proposalApproval: { required: true, status: "pending", proposalId: "proposal-2" },
    });
  });

  it("round-trips the Rust JSONL fixture with the same camelCase contract wire", () => {
    const contract = decodeContract(rustContractFixture);
    const encoded = encodeContract(contract);
    expect(encoded).toMatchObject({
      version: 1,
      contractVersion: 1,
      contractFrozen: true,
      worktreePolicy: "isolated",
      proposalApproval: { status: "approved", required: true },
    });
    expect(encoded).not.toHaveProperty("contract_version");
    expect(encoded.retry).toMatchObject({ maxAttempts: 2, on: ["transient", "conflict"] });
  });

  it("decodes the Rust runtime reducer snapshot through the shared schema", () => {
    const snapshot = decodeRuntimePlan(rustRuntimeFixture);
    expect(snapshot.status).toBe("running");
    expect(snapshot.steps[1]?.dependsOn).toEqual(["research"]);
    expect(snapshot.tasks).toHaveLength(2);
  });
});
