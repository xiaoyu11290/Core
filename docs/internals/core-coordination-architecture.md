# Core coordination architecture

This page records the current coordination boundary after the contract and Rust protocol work.
The Rust crate is a deterministic migration seam. TypeScript remains authoritative for SQLite
persistence, WebSocket commands, provider adapters, and client permissions.

## Architecture

```mermaid
flowchart LR
    U[User]
    UI[TS UI<br/>apps/web<br/>apps/mobile<br/>apps/desktop]
    MAIN[Main conversation<br/>orchestration-v2 thread]
    CONTRACT[Versioned task contract<br/>packages/contracts/src/taskContract.ts<br/>Contract Freeze / Proposal]
    MCP[delegate_task MCP entry<br/>apps/server/src/mcp/OrchestratorMcpService.ts]
    ROUTE[TS routing and policy<br/>delegationProtocol.ts<br/>CoreTaskRouting.ts]
    TASKS[Task system<br/>CoreProjects.ts<br/>CoreProjectTaskBoard.ts]
    CHILD[Child conversations<br/>ThreadLaunchService / ThreadManagementService]
    MODEL[Model selection<br/>ProviderRegistry / projectWorkerCatalog]
    WT[Worktree policy<br/>shared or isolated checkout]
    RUST[Rust deterministic core<br/>native/core-task-protocol/src/lib.rs<br/>JSONL + C ABI seam]
    EVENTS[Events, receipts, outbox<br/>Orchestrator + projections]
    ASSET[Research asset pack<br/>docs and source constraints]
    EVIDENCE[Evidence and reports<br/>artifacts, checkpoints, review feedback]
    REVIEW[Integration and review gates<br/>CoreRuntimePlan + contract metadata]
    DB[(SQLite projections<br/>orchestration_v2_projection_*<br/>core_dispatch / task board)]

    U --> UI --> MAIN
    MAIN --> MCP
    MCP --> CONTRACT
    CONTRACT --> ROUTE
    ROUTE --> MODEL
    ROUTE --> WT
    ROUTE --> RUST
    ROUTE --> TASKS
    TASKS --> CHILD
    MODEL --> CHILD
    WT --> CHILD
    RUST -. shadow or sidecar decision .-> ROUTE
    CHILD --> ASSET
    CHILD --> EVENTS
    EVENTS --> DB
    CHILD --> EVIDENCE
    EVIDENCE --> REVIEW
    REVIEW --> EVENTS
    EVENTS --> MAIN
    MAIN --> CONTRACT
```

The dashed edge is intentional. The Rust crate exposes versioned JSONL-compatible structs and a
stable C ABI version probe, but it does not own provider processes, UI state, or database writes.

## Dispatch and change propagation

```mermaid
flowchart TD
    START([First dispatch])
    INPUT[User request in main conversation]
    DELEGATE[OrchestratorMcpService.delegateTask]
    SCHEMA[Decode OrchestratorMcpTaskContract<br/>freeze and proposal checks]
    IMPACT[CoreTaskRouting and delegationProtocol<br/>classify, dependency, artifact conflict, worktree policy]
    RUNTIME[CoreRuntimePlan<br/>dependency waves, concurrency, retries, pause/resume/cancel]
    PERSIST[CoreProjects and Orchestrator<br/>commit command, receipt, projection and outbox]
    CHILD[Launch or reuse child conversation]
    WORKER[Provider adapter runs assigned work]
    REPORT[Child writes result, artifacts and evidence]
    CHANGE([Child proposes contract change])
    PARENT[Main conversation performs impact analysis]
    NOTIFY[Notify affected child conversations<br/>preserve task and stage context]
    FREEZE[Create new contract version<br/>Proposal approval then Contract Freeze]
    INTEGRATE[Integration readiness checks<br/>Review gate and checkpoint]
    ROLLBACK[Rollback to checkpoint or keep failed state]
    DONE([Integrated or rolled back])

    START --> INPUT --> DELEGATE --> SCHEMA --> IMPACT --> RUNTIME --> PERSIST --> CHILD --> WORKER --> REPORT
    REPORT --> INTEGRATE
    REPORT --> CHANGE --> PARENT
    PARENT --> NOTIFY --> FREEZE --> IMPACT
    INTEGRATE --> DONE
    INTEGRATE --> ROLLBACK --> DONE
```

The change loop keeps the main conversation as the coordination authority. A child can propose a
new contract version, but it cannot silently change another child’s responsibility or artifact
claim. The main conversation evaluates affected work, notifies the relevant child conversations,
and only dispatches the new version after approval and freeze.

## Data and rollback boundary

- Commands are committed through `apps/server/src/orchestration-v2/Orchestrator.ts`.
- `CoreProjects.ts` records dispatch receipts and uses projection invalidations for task cards.
- Provider output is translated by provider adapters before event and evidence persistence.
- Checkpoints and artifact claims provide the rollback evidence used by integration and review.
- A new runtime plan may start with an empty task snapshot. `CoreRuntimePlan.readyRuntimeTasks`
  treats absent rows as initial `pending` tasks until the first receipt is persisted.
- `native/core-task-protocol` can be compared with the TS decision in shadow mode. Rust-only state
  is not persisted until replay, restart, Windows, and macOS evidence match.
