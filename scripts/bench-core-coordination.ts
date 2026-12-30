import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import * as Schema from "effect/Schema";
import { OrchestratorMcpTaskContract } from "@t3tools/contracts";
import {
  createRuntimePlan,
  dependencyWaves,
  readyRuntimeTasks,
  timedOutRuntimeTasks,
  type RuntimeSnapshot,
  type RuntimeStep,
} from "../apps/server/src/orchestration-v2/CoreRuntimePlan.ts";

type Fixture = {
  readonly schemaVersion: number;
  readonly requestId: string;
  readonly request: string;
  readonly contract: unknown;
  readonly steps: readonly RuntimeStep[];
  readonly maxParallel: number;
  readonly timeoutMs: number;
  readonly maxAttempts: number;
  readonly retryBackoffMs: number;
  readonly maxCostUnits: number | null;
  readonly contractFrozen: boolean;
  readonly proposalApproved: boolean;
  readonly reviewRequired: boolean;
  readonly integrationRequired: boolean;
};

const fixturePath = new URL(
  "../native/core-task-protocol/fixtures/core-performance-workload.json",
  import.meta.url,
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as Fixture;
const decodeContract = Schema.decodeUnknownSync(OrchestratorMcpTaskContract);
const contract = decodeContract(fixture.contract);
const steps = fixture.steps;
const iterations = Number(process.env.CORE_COORDINATION_BENCH_ITERATIONS ?? 2_000);
const samples = Number(process.env.CORE_COORDINATION_BENCH_SAMPLES ?? 7);
const processStarted = performance.now();

const runningSnapshot = (): RuntimeSnapshot => ({
  status: "running",
  totalCostUnits: 0,
  tasks: [{
    id: steps[0]!.id,
    status: "running",
    attempts: 1,
    startedAt: 0,
    finishedAt: null,
    retryAfter: null,
    costUnits: 0,
    result: null,
    error: null,
  }],
});

function commonWorkload() {
  const plan = createRuntimePlan({
    request: fixture.request,
    steps,
    maxParallel: fixture.maxParallel,
    timeoutMs: fixture.timeoutMs,
    maxAttempts: fixture.maxAttempts,
    retryBackoffMs: fixture.retryBackoffMs,
    maxCostUnits: fixture.maxCostUnits,
    contractVersion: contract.contractVersion ?? contract.version,
    contractFrozen: fixture.contractFrozen,
    reviewerGate: fixture.reviewRequired,
    integrationGate: fixture.integrationRequired,
  });
  const waves = dependencyWaves(steps);
  const ready = readyRuntimeTasks(plan, steps, {
    status: "running",
    tasks: [],
    totalCostUnits: 0,
  }, 0);
  const timedOut = timedOutRuntimeTasks(plan, runningSnapshot(), fixture.timeoutMs);
  return waves.length + ready.length + timedOut.length;
}

function percentile(values: readonly number[], percentileValue: number) {
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil((percentileValue / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)]!;
}

function runSamples(workload: () => unknown) {
  for (let index = 0; index < Math.min(100, iterations); index += 1) workload();
  const elapsedMs: number[] = [];
  let checksum = 0;
  let peakRssBytes = process.memoryUsage().rss;
  for (let sample = 0; sample < samples; sample += 1) {
    const started = performance.now();
    for (let index = 0; index < iterations; index += 1) checksum += Number(workload());
    elapsedMs.push(performance.now() - started);
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  }
  const p50 = percentile(elapsedMs, 50);
  const p95 = percentile(elapsedMs, 95);
  const p99 = percentile(elapsedMs, 99);
  return {
    iterationsPerSample: iterations,
    samples,
    sampleElapsedMs: elapsedMs,
    p50Ms: p50,
    p95Ms: p95,
    p99Ms: p99,
    p50IterationsPerSecond: iterations / (p50 / 1_000),
    p95IterationsPerSecond: iterations / (p95 / 1_000),
    p99IterationsPerSecond: iterations / (p99 / 1_000),
    peakRssBytes,
    checksum,
  };
}

const firstOperationStarted = performance.now();
const coldOperationResult = commonWorkload();
const moduleBootstrapMs = firstOperationStarted - processStarted;
const coldOperationMs = performance.now() - firstOperationStarted;
const common = runSamples(commonWorkload);

console.log(JSON.stringify({
  benchmark: "core-coordination-common-path",
  fixture: fixturePath.pathname,
  fixtureSchemaVersion: fixture.schemaVersion,
  equivalence: {
    ts: "Schema decode + CoreRuntimePlan create/dependency/ready/timeout helpers",
    rust: "serde decode + validate_dispatch_contract + RuntimePlan create/dependency/ready/timeout",
    equivalent: false,
    difference: "Rust additionally owns a command reducer for retry, pause, resume, cancel, review, integration and idempotency. TS has no equivalent reducer entry point.",
  },
  moduleBootstrapMs,
  coldOperationMs,
  coldOperationResult,
  common,
  processMemory: process.memoryUsage(),
}));
