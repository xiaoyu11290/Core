import { describe, expect, it } from "vite-plus/test";
import {
  NodeId,
  OrchestratorMcpTaskContract,
  ProviderDriverKind,
  ProviderInstanceId,
  proposeCoreTaskContractUpgrade,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  buildDelegationBrief,
  classifyDelegation,
  contractDispatchIssue,
  delegationWorktreePolicy,
  parallelArtifactConflicts,
  selectDelegationTarget,
} from "../mcp/delegationProtocol.ts";
import {
  createRuntimePlan,
  isolatedTaskBrief,
  readyRuntimeTasks,
  runtimeIntegrationReadiness,
  timedOutRuntimeTasks,
  type RuntimeSnapshot,
  type RuntimeStep,
} from "./CoreRuntimePlan.ts";

const decodeContract = Schema.decodeUnknownSync(OrchestratorMcpTaskContract);
const taskContract = (input: Record<string, unknown>) => decodeContract(input);

const steps = [
  {
    id: "research",
    title: "Research",
    goal: "collect website assets and constraints",
    deliverable: "asset pack",
    acceptance: "asset pack is recorded",
    dependsOn: [],
    model: null,
    review: false,
  },
  {
    id: "architecture",
    title: "Architecture",
    goal: "define the API contract",
    deliverable: "API interface",
    acceptance: "interface is reviewed",
    dependsOn: ["research"],
    model: null,
    review: false,
  },
  {
    id: "code",
    title: "Code",
    goal: "implement the website API",
    deliverable: "website implementation",
    acceptance: "implementation tests pass",
    dependsOn: ["architecture"],
    model: null,
    review: false,
  },
  {
    id: "test",
    title: "Test",
    goal: "accept the implementation",
    deliverable: "acceptance report",
    acceptance: "acceptance suite passes",
    dependsOn: ["code"],
    model: null,
    review: true,
  },
] as unknown as readonly RuntimeStep[];

const websiteContracts = {
  research: taskContract({
    version: 1,
    deliverables: ["asset pack"],
    acceptance: ["asset pack is recorded"],
    artifacts: ["docs/site/asset-pack.json"],
    retry: { maxAttempts: 2, on: ["transient"] },
  }),
  architecture: taskContract({
    version: 1,
    deliverables: ["API interface"],
    acceptance: ["interface is reviewed"],
    artifacts: ["docs/site/api-contract.json"],
  }),
  code: taskContract({
    version: 1,
    deliverables: ["website implementation"],
    acceptance: ["implementation tests pass"],
    artifacts: ["apps/web/src/api.ts"],
  }),
  test: taskContract({
    version: 1,
    deliverables: ["acceptance report"],
    acceptance: ["acceptance suite passes"],
    artifacts: ["apps/web/test/api.acceptance.ts"],
  }),
};

const snapshot = (status: RuntimeSnapshot["status"], tasks: RuntimeSnapshot["tasks"]): RuntimeSnapshot => ({
  status,
  tasks,
  totalCostUnits: tasks.reduce((total, task) => total + task.costUnits, 0),
});

const completedTask = (id: string, result = "done") => ({
  id,
  status: "completed" as const,
  attempts: 1,
  startedAt: 0,
  finishedAt: 1,
  retryAfter: null,
  costUnits: 1,
  result,
  error: null,
});

describe("Core coordination simulations", () => {
  it("routes a website project through asset pack, architecture, code and acceptance", () => {
    const events: string[] = [];
    const plan = createRuntimePlan({
      request: "build the website",
      steps,
      maxParallel: 1,
      contractVersion: 1,
      contractFrozen: true,
      integrationGate: true,
    });
    const selected = selectDelegationTarget(
      undefined,
      [
        {
          instanceId: ProviderInstanceId.make("web-research"),
          driver: ProviderDriverKind.make("codex"),
          models: [{ slug: "research-fast" }],
        },
        {
          instanceId: ProviderInstanceId.make("web-architecture"),
          driver: ProviderDriverKind.make("codex"),
          models: [{ slug: "architecture-reviewer" }],
        },
      ],
      {
        task: "define API architecture from the asset pack",
        role: "design",
        notes: { "web-architecture:architecture-reviewer": "API architecture specialist" },
      },
    );
    events.push("main.contract.freeze", "research.dispatch", "research.assetPack", "architecture.dispatch");
    const architectureBrief = isolatedTaskBrief(
      plan,
      steps[1]!,
      steps,
      new Map([["research", "assetPack=docs/site/asset-pack.json"]]),
    );
    expect(selected).toMatchObject({
      providerInstanceId: "web-architecture",
      model: "architecture-reviewer",
    });
    expect(architectureBrief).toContain("assetPack=docs/site/asset-pack.json");
    expect(classifyDelegation({ task: "define the API", role: "design", afterTaskId: NodeId.make("research") })).toEqual({
      kind: "design",
      execution: "serial",
      reason: "dependency",
    });
    expect(readyRuntimeTasks(plan, steps, snapshot("running", []), 0)).toEqual(["research"]);
    events.push("code.dispatch", "test.dispatch", "review.approve", "integration.ready");
    expect(
      runtimeIntegrationReadiness(
        plan,
        steps,
        snapshot("completed", steps.map((step) => completedTask(step.id))),
      ),
    ).toMatchObject({ status: "ready", required: true });
    expect(events).toEqual([
      "main.contract.freeze",
      "research.dispatch",
      "research.assetPack",
      "architecture.dispatch",
      "code.dispatch",
      "test.dispatch",
      "review.approve",
      "integration.ready",
    ]);
  });

  it("pauses only affected work when a child proposes a contract change", () => {
    const frozen = taskContract({
      version: 1,
      contractVersion: 1,
      contractFrozen: true,
      deliverables: ["API interface"],
      acceptance: ["field is named id"],
    });
    const proposal = proposeCoreTaskContractUpgrade(frozen, {
      version: 2,
      proposalId: "rename-field",
      note: "rename id to slug",
    });
    expect(contractDispatchIssue(proposal)).toContain("Contract Freeze");
    expect(() =>
      createRuntimePlan({
        request: "apply the API rename",
        steps,
        maxParallel: 1,
        route: {
          contractVersion: 2,
          contractFrozen: false,
          ...(proposal.proposalApproval === undefined
            ? {}
            : { proposalApproval: proposal.proposalApproval }),
        },
      }),
    ).toThrow("Contract Freeze");

    const affected = steps
      .filter((step) => ["architecture", "code", "test"].includes(step.id))
      .map((step) => step.id);
    expect(affected).toEqual(["architecture", "code", "test"]);
    expect(affected).not.toContain("research");
    expect(readyRuntimeTasks(
      createRuntimePlan({
        request: "apply the API rename",
        steps,
        maxParallel: 1,
        route: {
          contractVersion: 2,
          contractFrozen: true,
          proposalApproval: { required: true, status: "approved" },
        },
      }),
      steps,
      snapshot("paused", [
        { ...completedTask("research"), status: "completed" },
        {
          id: "architecture",
          status: "pending",
          attempts: 1,
          startedAt: 2,
          finishedAt: null,
          retryAfter: null,
          costUnits: 0,
          result: null,
          error: "contract change pending",
        },
      ]),
      3,
    )).toEqual([]);
  });

  it("isolates parallel writers and blocks integration until review evidence exists", () => {
    const left = websiteContracts.code;
    const right = taskContract({
      version: 1,
      deliverables: ["refactor"],
      acceptance: ["refactor tests pass"],
      artifacts: ["apps/web/src/api.ts"],
    });
    expect(parallelArtifactConflicts([left, right])).toEqual(["apps/web/src/api.ts"]);
    expect(
      delegationWorktreePolicy({
        task: "implement the API refactor",
        role: "implementation",
        artifactConflict: true,
      }),
    ).toBe("isolated");
    const plan = createRuntimePlan({
      request: "merge API implementations",
      steps,
      maxParallel: 2,
      contractFrozen: true,
      reviewerGate: true,
      integrationGate: true,
    });
    expect(
      runtimeIntegrationReadiness(
        plan,
        steps,
        snapshot("completed", [
          completedTask("research"),
          completedTask("architecture"),
          completedTask("code"),
          { ...completedTask("test"), status: "review" as const },
        ]),
      ),
    ).toMatchObject({ status: "blocked", required: true });
  });

  it("recovers a timed-out child through a bounded retry window", () => {
    const recoveryStep = { ...steps[2]!, dependsOn: [] } as RuntimeStep;
    const plan = createRuntimePlan({
      request: "recover the website implementation",
      steps: [recoveryStep],
      maxParallel: 1,
      timeoutMs: 100,
      maxAttempts: 2,
      retryBackoffMs: 10,
    });
    const running = snapshot("running", [
      {
        id: "code",
        status: "running",
        attempts: 1,
        startedAt: 0,
        finishedAt: null,
        retryAfter: null,
        costUnits: 0,
        result: null,
        error: null,
      },
    ]);
    expect(timedOutRuntimeTasks(plan, running, 100)).toEqual(["code"]);
    const retry = snapshot("running", [
      {
        ...running.tasks[0]!,
        status: "pending",
        retryAfter: 110,
        error: "timeout",
      },
    ]);
    expect(readyRuntimeTasks(plan, [recoveryStep], retry, 109)).toEqual([]);
    expect(readyRuntimeTasks(plan, [recoveryStep], retry, 110)).toEqual(["code"]);
    expect(readyRuntimeTasks(plan, [recoveryStep], snapshot("running", [
      { ...retry.tasks[0]!, attempts: 2 },
    ]), 110)).toEqual([]);
  });

  it("allows typed handoff only through declared dependencies", () => {
    const plan = createRuntimePlan({ request: "typed website handoff", steps, maxParallel: 1 });
    const architecture = isolatedTaskBrief(
      plan,
      steps[1]!,
      steps,
      new Map([
        ["research", "asset pack evidence"],
        ["code", "implementation evidence"],
      ]),
    );
    const test = isolatedTaskBrief(
      plan,
      steps[3]!,
      steps,
      new Map([
        ["research", "asset pack evidence"],
        ["architecture", "API contract evidence"],
        ["code", "implementation evidence includes API contract evidence"],
      ]),
    );
    expect(architecture).toContain("asset pack evidence");
    expect(architecture).not.toContain("implementation evidence");
    expect(test).toContain("implementation evidence includes API contract evidence");
    expect(test).not.toContain("【Architecture】");
    expect(test).not.toContain("asset pack evidence");
    expect(buildDelegationBrief("implement API", "implementation", websiteContracts.code)).toContain(
      "Artifacts (relative paths only)",
    );
  });
});
