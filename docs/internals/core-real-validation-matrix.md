# Core runtime validation matrix

This checklist is intentionally separate from the fixture evidence in
`scripts/core-production-boundary-validation.mjs`. A row is only marked
**verified** after the command has run against the real adapter or runner and
the artifact is attached to the PR.

| Boundary | Real target | Minimum command or evidence | Pass condition | Current PR status |
| --- | --- | --- | --- | --- |
| GitHub CI | GitHub-hosted Ubuntu, macOS Apple Silicon, Windows | Run `.github/workflows/core-validation.yml` for the PR head; keep the run URL and job logs | All matrix jobs green; frozen lockfile unchanged; Rust and TypeScript tests both run | **Not verified**: the head currently has no `pull_request` or `push` workflow run |
| Rust protocol | Linux x64 and arm64 | `cargo fmt --manifest-path native/core-task-protocol/Cargo.toml -- --check`; `cargo test --locked --manifest-path native/core-task-protocol/Cargo.toml` | Tests pass and the JSON fixtures round-trip with the TypeScript contract | **Cloud-only evidence**; no local Mac cargo toolchain |
| Provider adapter | One real provider process | Launch through the production provider adapter, not `scripts/fixtures/core-provider-worker.mjs` | stdout/stderr/exit, timeout, retry, artifact receipt, and duplicate command are observed through the real adapter | **Not verified**; fixture only |
| SQLite projection | Production SQLite schema and notifier | Insert one approved contract proposal through the production projection path | Exactly the affected child tasks receive one notification, retry is acked once, and audit rows are durable | **Not verified**; in-memory fixture only |
| Worktree allocator | Real repository checkout | Run two conflicting child tasks through the production allocator | Isolated worktrees are allocated, merge conflict abort leaves the main checkout clean, rollback and cleanup are recorded | **Not verified**; direct-git fixture only |
| Desktop targets | macOS 14 Apple Silicon and Windows 2022 x64 | Execute the focused desktop updater and process-listener tests on both runners | Updater selection, IPv4/IPv6 listener parsing, timeout handling, and shared-path handling pass on the target OS | **Not verified**; no real target runner result in this PR |
| Performance | Same workload and host class | Run the Rust and TypeScript benchmark scripts with commit, OS, CPU and command recorded | Compare p50/p95, throughput and binary size from reproducible logs; do not compare unlike hosts | **Fixture benchmark only** |

## Review rule

Do not promote a fixture result to a production claim. The PR can be merged
only after each required row is either backed by a reproducible artifact or
explicitly accepted as a remaining limitation by the reviewer.