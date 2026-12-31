# Core task protocol

This crate is the first Rust migration seam. It has no provider or UI dependencies and can run
in-process later or behind a JSON-lines sidecar. TypeScript remains authoritative for persistence,
WebSocket commands, provider adapters, and client permissions during this phase.

## Boundary

- Input is a versioned `IpcEnvelope` containing a task contract, context revision, required tools,
  and an explicit retry policy.
- Contract JSON follows the TypeScript wire names, including `retry.maxAttempts`.
- Output is a versioned route decision or an `IpcError` with a stable code and retryable flag.
- Artifact paths are relative to the checkout. The protocol rejects absolute paths, drive paths,
  parent traversal, and duplicate ownership in a parallel batch.
- Agent selection only considers declared capabilities and tool permissions, then ranks success
  history, cost, and latency. Ties fail closed so the coordinator can ask for an explicit choice.

## Migration and rollback

1. Keep the current TypeScript coordinator as the default and compare its decision with this crate
   in shadow mode using the same JSON envelope.
2. Move pure classification and artifact validation behind the sidecar boundary, with protocol
   version checks and a feature flag to fall back to TypeScript on any decode, timeout, or process
   failure.
3. Move event/state reduction only after replay fixtures match the existing event log. Persist no
   Rust-only state until dual-read verification is complete.
4. Retain the TypeScript path as the rollback implementation until one release has clean replay,
   crash-restart, Windows, and macOS evidence.

The crate is deliberately small so process/resource management and orchestration state can be
migrated independently after the protocol is stable.

## Benchmark entry

Run `vp run bench:core-routing` from the repository root to collect a release-mode JSON sample
for classification, agent selection, and contract validation. The benchmark is deliberately
separate from correctness tests and does not gate on a machine-specific threshold. Set
`CORE_ROUTING_BENCH_ITERATIONS` or `CORE_ROUTING_BENCH_SAMPLES` to change the sample size when
comparing platforms or migration builds.
