//! Reproducible benchmark for the shared coordination workload fixture.
//!
//! The common path is intentionally aligned with the TypeScript script. The Rust-only reducer
//! section is reported separately because TypeScript currently has no command reducer entry point.

use core_task_protocol::{
    FailureClass, RuntimeCommand, RuntimePlan, RuntimePlanConfig, RuntimeTaskSpec, TaskContract,
    dependency_waves, validate_dispatch_contract,
};
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::hint::black_box;
use std::time::Instant;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fixture {
    schema_version: u16,
    request_id: String,
    request: String,
    contract: TaskContract,
    steps: Vec<StepFixture>,
    max_parallel: u8,
    timeout_ms: u64,
    max_attempts: u8,
    retry_backoff_ms: u64,
    max_cost_units: Option<u64>,
    retry_on: BTreeSet<FailureClass>,
    contract_frozen: bool,
    proposal_approved: bool,
    review_required: bool,
    integration_required: bool,
    success_commands: Vec<CommandFixture>,
    cancel_commands: Vec<CommandFixture>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StepFixture {
    id: String,
    depends_on: Vec<String>,
    review: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommandFixture {
    #[serde(rename = "type")]
    kind: String,
    command_id: String,
    task_id: Option<String>,
    now: Option<u64>,
    cost_units: Option<u64>,
    result: Option<String>,
    failure: Option<FailureClass>,
    error: Option<String>,
}

fn env_usize(name: &str, default: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .filter(|value| *value > 0)
        .unwrap_or(default)
}

fn fixture() -> Fixture {
    serde_json::from_str(include_str!("../fixtures/core-performance-workload.json"))
        .expect("valid coordination benchmark fixture")
}

fn runtime_config(fixture: &Fixture) -> RuntimePlanConfig {
    RuntimePlanConfig {
        request_id: fixture.request_id.clone(),
        request: fixture.request.clone(),
        steps: fixture
            .steps
            .iter()
            .map(|step| RuntimeTaskSpec {
                id: step.id.clone(),
                depends_on: step.depends_on.clone(),
                review: step.review,
            })
            .collect(),
        max_parallel: fixture.max_parallel,
        timeout_ms: fixture.timeout_ms,
        max_attempts: fixture.max_attempts,
        retry_backoff_ms: fixture.retry_backoff_ms,
        max_cost_units: fixture.max_cost_units,
        retry_on: fixture.retry_on.clone(),
        contract_frozen: fixture.contract_frozen,
        proposal_approved: fixture.proposal_approved,
        review_required: fixture.review_required,
        integration_required: fixture.integration_required,
    }
}

fn command(command: &CommandFixture) -> RuntimeCommand {
    let command_id = command.command_id.clone();
    match command.kind.as_str() {
        "start" => RuntimeCommand::Start {
            command_id,
            task_id: command.task_id.clone().expect("start task"),
            now: command.now.expect("start time"),
        },
        "complete" => RuntimeCommand::Complete {
            command_id,
            task_id: command.task_id.clone().expect("complete task"),
            now: command.now.expect("complete time"),
            cost_units: command.cost_units.unwrap_or_default(),
            result: command.result.clone().expect("complete result"),
        },
        "fail" => RuntimeCommand::Fail {
            command_id,
            task_id: command.task_id.clone().expect("fail task"),
            now: command.now.expect("fail time"),
            failure: command.failure.expect("failure class"),
            error: command
                .error
                .clone()
                .unwrap_or_else(|| "fixture failure".into()),
        },
        "pause" => RuntimeCommand::Pause { command_id },
        "resume" => RuntimeCommand::Resume { command_id },
        "cancel" => RuntimeCommand::Cancel {
            command_id,
            now: command.now.expect("cancel time"),
        },
        "approveReview" => RuntimeCommand::ApproveReview {
            command_id,
            now: command.now.expect("review time"),
        },
        "markIntegrated" => RuntimeCommand::MarkIntegrated {
            command_id,
            now: command.now.expect("integration time"),
        },
        other => panic!("unknown fixture command {other}"),
    }
}

fn read_peak_rss_bytes() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|status| {
            status
                .lines()
                .find(|line| line.starts_with("VmHWM:"))
                .and_then(|line| line.split_whitespace().nth(1))
                .and_then(|value| value.parse::<u64>().ok())
                .map(|kilobytes| kilobytes * 1024)
        })
        .unwrap_or(0)
}

fn percentile(values: &[u128], percent: usize) -> u128 {
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    let index = ((sorted.len() * percent).saturating_sub(1) / 100).min(sorted.len() - 1);
    sorted[index]
}

fn common_workload(fixture: &Fixture) -> u64 {
    validate_dispatch_contract(&fixture.contract).expect("contract validation");
    let config = runtime_config(fixture);
    let waves = dependency_waves(&config.steps).expect("dependency waves");
    let plan = RuntimePlan::new(config).expect("runtime plan");
    let ready = plan.ready_task_ids(0);
    let mut running_plan = plan;
    running_plan
        .apply(RuntimeCommand::Start {
            command_id: "bench-common-timeout".into(),
            task_id: fixture.steps[0].id.clone(),
            now: 0,
        })
        .expect("start timeout probe");
    let timed_out = running_plan.timed_out_task_ids(fixture.timeout_ms);
    black_box(waves.len() as u64 + ready.len() as u64 + timed_out.len() as u64)
}

fn reducer_workload(fixture: &Fixture) -> u64 {
    let mut plan = RuntimePlan::new(runtime_config(fixture)).expect("runtime plan");
    let mut applied = 0_u64;
    for command_fixture in &fixture.success_commands {
        if plan
            .apply(command(command_fixture))
            .expect("success command")
        {
            applied += 1;
        }
    }
    let mut cancel_plan = RuntimePlan::new(runtime_config(fixture)).expect("cancel plan");
    for command_fixture in &fixture.cancel_commands {
        if cancel_plan
            .apply(command(command_fixture))
            .expect("cancel command")
        {
            applied += 1;
        }
    }
    black_box(applied)
}

fn run_samples<F>(iterations: usize, samples: usize, mut workload: F) -> Value
where
    F: FnMut() -> u64,
{
    for _ in 0..iterations.min(100) {
        black_box(workload());
    }
    let mut elapsed_ns = Vec::with_capacity(samples);
    let mut checksum = 0_u64;
    let mut peak_rss_bytes = read_peak_rss_bytes();
    for _ in 0..samples {
        let started = Instant::now();
        for _ in 0..iterations {
            checksum = checksum.wrapping_add(workload());
        }
        elapsed_ns.push(started.elapsed().as_nanos());
        peak_rss_bytes = peak_rss_bytes.max(read_peak_rss_bytes());
    }
    let p50 = percentile(&elapsed_ns, 50);
    let p95 = percentile(&elapsed_ns, 95);
    let p99 = percentile(&elapsed_ns, 99);
    let throughput = |elapsed: u128| iterations as f64 / (elapsed as f64 / 1_000_000_000.0);
    serde_json::json!({
        "iterationsPerSample": iterations,
        "samples": samples,
        "sampleElapsedNs": elapsed_ns,
        "p50Ms": p50 as f64 / 1_000_000.0,
        "p95Ms": p95 as f64 / 1_000_000.0,
        "p99Ms": p99 as f64 / 1_000_000.0,
        "p50IterationsPerSecond": throughput(p50),
        "p95IterationsPerSecond": throughput(p95),
        "p99IterationsPerSecond": throughput(p99),
        "peakRssBytes": peak_rss_bytes,
        "checksum": checksum,
    })
}

fn main() {
    let fixture = fixture();
    let iterations = env_usize("CORE_COORDINATION_BENCH_ITERATIONS", 2_000);
    let samples = env_usize("CORE_COORDINATION_BENCH_SAMPLES", 7);
    let process_started = Instant::now();
    let cold_operation_started = Instant::now();
    let cold_operation_result = common_workload(&fixture);
    let module_bootstrap_ms = cold_operation_started
        .duration_since(process_started)
        .as_secs_f64()
        * 1_000.0;
    let cold_operation_ms = cold_operation_started.elapsed().as_secs_f64() * 1_000.0;
    let common = run_samples(iterations, samples, || common_workload(&fixture));
    let reducer = run_samples(iterations, samples, || reducer_workload(&fixture));
    println!(
        "{}",
        serde_json::json!({
            "benchmark": "core-coordination-common-path",
            "fixture": "native/core-task-protocol/fixtures/core-performance-workload.json",
            "fixtureSchemaVersion": fixture.schema_version,
            "equivalence": {
                "ts": "Schema decode + CoreRuntimePlan create/dependency/ready/timeout helpers",
                "rust": "serde decode + validate_dispatch_contract + RuntimePlan create/dependency/ready/timeout",
                "equivalent": false,
                "difference": "Rust additionally owns a command reducer for retry, pause, resume, cancel, review, integration and idempotency. TS has no equivalent reducer entry point."
            },
            "moduleBootstrapMs": module_bootstrap_ms,
            "coldOperationMs": cold_operation_ms,
            "coldOperationResult": cold_operation_result,
            "common": common,
            "rustRuntimeReducerOnly": reducer,
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
        })
    );
}
