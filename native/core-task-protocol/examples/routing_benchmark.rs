//! Lightweight release-mode benchmark for the Rust routing seam.
//!
//! This intentionally measures the pure protocol operations without providers, IPC, or a
//! database. It is a smoke benchmark for comparing builds across platforms, not a performance
//! gate. Override `CORE_ROUTING_BENCH_ITERATIONS` and `CORE_ROUTING_BENCH_SAMPLES` when collecting
//! a longer local sample.

use core_task_protocol::{
    AgentProfile, AgentRequirements, PROTOCOL_VERSION, TaskContract, TaskKind, classify_task,
    select_agent, validate_contract,
};
use serde_json::json;
use std::collections::BTreeSet;
use std::hint::black_box;
use std::time::Instant;

fn env_usize(name: &str, default: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .filter(|value| *value > 0)
        .unwrap_or(default)
}

fn main() {
    let iterations = env_usize("CORE_ROUTING_BENCH_ITERATIONS", 20_000);
    let samples = env_usize("CORE_ROUTING_BENCH_SAMPLES", 7);

    let contract = TaskContract {
        version: PROTOCOL_VERSION,
        contract_version: None,
        contract_frozen: None,
        deliverables: vec!["patch".into(), "tests".into()],
        acceptance: vec!["focused tests pass".into()],
        artifacts: vec!["apps/server/src/orchestration-v2/CoreRuntimePlan.ts".into()],
        retry: None,
        role: None,
        freeze: None,
        worktree_policy: None,
        worktree_reason: None,
        proposal_approval: None,
        proposal: None,
        integration_readiness: None,
        integration: None,
        review_gate: None,
        responsibility: None,
    };
    let agents = (0..4)
        .map(|index| AgentProfile {
            id: format!("agent-{index}"),
            model: format!("model-{index}"),
            capabilities: [TaskKind::Implementation, TaskKind::Test]
                .into_iter()
                .collect(),
            tools: ["shell".to_owned(), "git".to_owned()].into_iter().collect(),
            success_rate_milli: 900 + index * 10,
            average_latency_ms: 500 + index as u64 * 100,
            cost_micros: 100 + index as u64 * 10,
        })
        .collect::<Vec<_>>();
    let requirements = AgentRequirements {
        kind: TaskKind::Implementation,
        required_tools: BTreeSet::from(["shell".to_owned()]),
        max_cost_micros: Some(200),
    };

    let route_once = || {
        let classification = classify_task("implement the routing fix", None, None);
        let selected = select_agent(&agents, &requirements).expect("benchmark agent selection");
        let artifacts = validate_contract(&contract).expect("benchmark contract validation");
        black_box((classification, selected.id.as_str(), artifacts.len()))
    };

    for _ in 0..iterations {
        route_once();
    }

    let mut elapsed_ns = Vec::with_capacity(samples);
    for _ in 0..samples {
        let started = Instant::now();
        for _ in 0..iterations {
            route_once();
        }
        elapsed_ns.push(started.elapsed().as_nanos());
    }
    elapsed_ns.sort_unstable();
    let p50 = elapsed_ns[elapsed_ns.len() / 2];
    let p95 =
        elapsed_ns[((elapsed_ns.len() * 95).saturating_sub(1) / 100).min(elapsed_ns.len() - 1)];
    let operations = iterations as f64;

    println!(
        "{}",
        json!({
            "protocol_version": PROTOCOL_VERSION,
            "iterations_per_sample": iterations,
            "samples": samples,
            "p50_ms": p50 as f64 / 1_000_000.0,
            "p95_ms": p95 as f64 / 1_000_000.0,
            "p50_operations_per_second": operations / (p50 as f64 / 1_000_000_000.0),
            "p95_operations_per_second": operations / (p95 as f64 / 1_000_000_000.0),
        })
    );
}
