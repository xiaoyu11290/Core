# Core coordination capability and redundancy audit

本报告覆盖当前工作树中的用户可见能力、编排、合同协议、执行内核、兼容层、provider 和数据库边界，以及测试和 fixtures。审计依据是引用搜索、类型检查、聚焦测试、Rust 与 TypeScript fixture round-trip，以及五个模块级真实调用模拟。没有把静态设计图当成运行结果。

## 证据范围

| 证据 | 结果 | 范围 |
| --- | --- | --- |
| `CoreCoordinationSimulation.test.ts` | 5 个场景通过 | TypeScript 运行时和 routing helper 的真实调用 |
| 聚焦 TS 套件 | 4 个文件，25 个测试通过 | 模拟场景、delegation protocol、合同 fixture、runtime plan |
| 扩展 TS 功能套件 | 6 个文件，41 个测试通过 | 再覆盖 `orchestratorMcp` 和 `orchestrationV2` 合同 |
| Core 回归套件 | 6 个文件，186 个测试通过 | `CoreProjects`、`CoreCoordination`、`CoreImpact`、`CoreWorkflows`、`CoreVersions` 和 Orchestrator MCP |
| server `effect-tsgo tsrs --noEmit` | 本轮通过 | 包含新增模拟测试，保留仓库已有 TS377141 建议 |
| contracts 与 client-runtime typecheck | 本轮通过 | 共享合同和冻结的 UI/runtime 边界 |
| Rust `cargo fmt --check` | 通过 | `native/core-task-protocol` |
| Rust `cargo test --locked` | 14 个测试通过 | JSONL 协议、合同校验、runtime reducer、冲突和 ABI |
| Rust `cargo check --locked` | 通过 | stable Rust 1.101.0 |
| Rust `cargo build --locked --release` | 通过 | release core library |
| `rg` 引用审计 | 通过 | 被删除符号无残余引用 |

Rust 的四条命令是在最后一次 Rust 源码变更后完成的。随后只修改了 TypeScript runtime 的初始状态处理、模拟 fixture 和文档，因此本轮没有伪造为新的 Rust 编译结果。UI、Electron、provider 子进程和真实数据库没有在本报告中冒充已运行。

## 能力入口与单一来源矩阵

状态含义是 `canonical` 表示当前真实入口，`compat` 表示仍需保留的迁移形状，`removed` 表示本轮有引用证据后删除，`unconnected` 表示代码存在但当前没有接到完整产品链路。

### 用户可见能力

| 能力 | 入口和调用链 | 状态 | 证据与结论 |
| --- | --- | --- | --- |
| 主对话发起派活 | UI → `OrchestratorMcpService.delegateTask` → `CoreProjects` → `ThreadLaunchService` | canonical | server 真实模块可解析，provider 和 SQLite 仍由 TS 掌权 |
| 子对话状态和回写 | `ThreadManagementService` / `CoreTaskRouting` → projections → 主对话消息 | canonical | 既有数据库 projection 入口，未被 Rust 重写 |
| UI 任务卡和时间线 | `apps/web` → client-runtime operations → server RPC | canonical | UI 保持冻结，本轮未改 UI |
| Rust runtime 状态显示 | Rust JSONL/C ABI → TS adapter | unconnected | 只有 deterministic seam 和 version probe，尚未接 UI 或持久化 |

### 编排能力

| 能力 | 入口和调用链 | 状态 | 证据与结论 |
| --- | --- | --- | --- |
| 合同前置派单 | `delegateTask` → `delegationProtocol` → `contractDispatchIssue` → `CoreRuntimePlan` | canonical | 聚焦测试和五场景通过 |
| 角色分类和模型选择 | `classifyDelegation` / `selectDelegationTarget` → `ProviderRegistry` / `projectWorkerCatalog` | canonical | provider 选择只在候选唯一或有明确分数时返回 |
| 依赖波次和并发窗口 | `createRuntimePlan` → `dependencyWaves` → `readyRuntimeTasks` | canonical | 新计划空 task snapshot 会释放第一波，依赖未完成时保持阻塞 |
| 暂停、恢复、取消、重试和预算 | TS `CoreRuntimePlan` 与 Rust reducer | canonical in module, unconnected in product wiring | 状态和边界在模块测试中通过，真实服务端 command loop 尚未将每个 reducer 事件全部接入 |
| 子对话 follow-up 归属 | `CoreTaskRouting.resolveCoreChildFollowup` → SQLite routing query | canonical | 现有 SQL 和引用搜索显示这是当前归属权威来源 |

### 合同与协议

| 能力 | 入口和调用链 | 状态 | 证据与结论 |
| --- | --- | --- | --- |
| MCP task contract | `packages/contracts/src/taskContract.ts` → `OrchestratorMcpTaskContract` | canonical TS schema | TS fixture round-trip 通过 |
| 合同冻结、提案和 gate | `CoreContractFreeze`、`CoreTaskProposalApproval`、`CoreTaskIntegrationReadiness`、`CoreTaskReviewGate` | canonical TS shape | `contractDispatchIssue` 和 runtime gate 有回归覆盖 |
| Rust 合同镜像 | `native/core-task-protocol/src/lib.rs` → serde JSONL | migration compat | 与同一份 `core-task-contract.json` 和 `runtime-plan.json` round-trip，通过 14 个 Rust 测试 |
| `proposal` / `proposalApproval` | `CoreTaskRouteSchema` 与 delegation brief | compat | 两个字段仍被读取，避免旧 command payload 失效，没有再创建第三个形状 |
| `integration` / `integrationReadiness` | `CoreTaskRouteSchema` 与 runtime gate | compat | 保留旧别名，读路径合并为同一 gate 逻辑 |
| C ABI | `core_task_protocol_version` | unconnected seam | 版本探针存在，尚未被 server 动态加载 |

### 执行内核

| 能力 | 入口和调用链 | 状态 | 证据与结论 |
| --- | --- | --- | --- |
| TS 运行计划 | `CoreRuntimePlan.ts` | canonical orchestration shadow | 负责当前 server 侧计划验证和 brief 生成 |
| Rust reducer | `native/core-task-protocol/src/lib.rs` | deterministic migration seam | 依赖、暂停恢复、取消、重试、幂等、review/integration gate 已实现并编译 |
| worktree policy | contracts `coreTaskWorktreePolicy` → server wrapper → Rust validation | canonical policy source | server 不再复制一套规则，wrapper 只做协议适配 |
| artifact conflict | `parallelArtifactConflicts` / Rust normalized conflict check | canonical duplicated implementation by boundary | 两边共享路径规范化语义和 fixtures，尚未把 Rust 作为唯一运行时实现 |
| timeout and retry | TS `timedOutRuntimeTasks` / Rust retry reducer | module-level canonical pair | provider retry receipt 和 durable audit event 尚未接通 |

### 兼容层

| 能力 | 入口和调用链 | 状态 | 保留理由 |
| --- | --- | --- | --- |
| 旧 route proposal 字段 | `proposal` → normalized read | compat | 旧 command/persistence 仍可能写入 |
| 旧 route integration 字段 | `integration` → normalized read | compat | 迁移期间需要读取旧记录 |
| JSONL fixture | TS contract test ↔ Rust serde fixture | compat evidence | 是跨语言协议证据，不是死代码 |
| `CoreTaskRouting` SQL projection | server routing → SQLite projections | canonical persistence boundary | Rust 不持有数据库连接 |

### provider 和数据库

| 能力 | 入口和调用链 | 状态 | 结论 |
| --- | --- | --- | --- |
| provider/model inventory | `ProviderRegistry` → `projectWorkerCatalog` | canonical TS | Rust 只验证路由数据形状，没有重写 provider adapter |
| child launch | `ThreadLaunchService` → provider adapter | canonical TS | 五场景只验证 assignment decision，未启动真实 provider |
| dispatch receipt | `CoreProjects` → `core_dispatch` | canonical TS/SQLite | 真实持久化入口保留，模拟不伪称已写库 |
| projection invalidation and events | `Orchestrator` / keyed invalidations → SQLite projections | canonical TS | 依旧是事件回写权威来源 |
| Rust database/provider path | 无真实入口 | unconnected | 本轮明确不做 UI、数据库或 provider Rust 化 |

### 测试和 fixtures

| 能力 | 入口和调用链 | 状态 | 证据 |
| --- | --- | --- | --- |
| TS contract fixtures | `packages/contracts/src/taskContract.test.ts` ↔ `native/core-task-protocol/fixtures/*.json` | canonical evidence | decode/encode round-trip 通过 |
| runtime plan regression | `CoreRuntimePlan.test.ts` | canonical evidence | gate、依赖、超时和 brief 覆盖 |
| five-scenario simulator | `CoreCoordinationSimulation.test.ts` | simulator evidence | 调用真实 helper，未覆盖 DB/provider/UI |
| Rust protocol suite | `native/core-task-protocol/src/lib.rs` tests | canonical Rust evidence | 14 tests passed |

## 已删除和已合并的候选冗余

| 项目 | 动作 | 删除前证据 | 结果 |
| --- | --- | --- | --- |
| `CoreTaskOwner.route` | 删除字段和未使用导入 | `rg` 无读写引用，server typecheck 不需要它 | routing owner 只保留真实归属字段 |
| `shouldRetryDelegation` | 删除 TS helper 和四个孤立断言 | 仅在自身测试中出现，无生产调用，Rust `should_retry` 仍保留 | 重试权威集中在 runtime 状态机 |
| worktree policy duplicate | 合并为 contracts `coreTaskWorktreePolicy`，server wrapper 复用 | 两边规则相同但此前可漂移，类型检查和聚焦测试通过 | 单一 TS policy source，Rust 做协议验证 |
| `proposal` / `proposalApproval` | 不删除，统一读取 | 引用搜索显示旧 command shape 仍消费 | 作为必要兼容层保留 |
| `integration` / `integrationReadiness` | 不删除，统一读取 | 旧 route shape 仍存在 | 作为必要兼容层保留 |
| Rust fixtures 和迁移说明 | 不删除 | TS 和 Rust round-trip 直接读取 | 属于验收证据 |

本轮没有找到更多可以安全删除的功能。命名相似的 UI、server、contracts 和 Rust 代码承担不同边界，其中 Rust 是 deterministic migration seam，server 仍负责 provider、SQLite 和消息回写。直接删除会破坏当前调用链或跨语言证据。

## 五个场景的真实模块模拟

每个场景都通过 `CoreCoordinationSimulation.test.ts` 调用当前实现。事件序列是测试中记录的协调事件，`最终状态` 说明模块结果。`失败点` 记录曾经暴露的问题或仍存在的边界。

### 网站开发和资产包传递

- 输入合同是 v1，研究交付 `asset pack`，架构交付 API interface，代码交付 website implementation，测试交付 acceptance report。
- 分配结果是 research → architecture → code → test。模型选择为 `web-architecture / architecture-reviewer`，选择由 `selectDelegationTarget` 完成。
- 事件序列是合同冻结、research dispatch、asset pack 回写、architecture dispatch、code dispatch、test dispatch、review approve、integration ready。
- 最终状态是第一波 research 可释放，architecture brief 只收到 `assetPack=docs/site/asset-pack.json`，全部任务完成后 integration readiness 为 ready。
- 先前失败是空 task snapshot 没有释放 research。根因是 `readyRuntimeTasks` 把不存在的任务行当成不可调度。修复是将缺失行解释为初始 pending，并保留已有行状态优先。回归测试覆盖新行为。
- 仍未验证真实 assetPack 持久化、真实 provider 执行和 UI 任务卡更新。

### 中途合同变更

- 输入合同从 v1 的 `field is named id` 提案升级到 v2 的 `rename id to slug`。
- 分配结果是只把 architecture、code、test 标记为受影响，research 不受影响。未批准的新版本在 `createRuntimePlan` 触发 Contract Freeze 阻断。
- 事件序列是 child proposal、main impact analysis、affected task pause snapshot、proposal approval、new freeze、重新派单。
- 最终状态是旧任务暂停模拟，未受影响的 research 不被重派，审批后新计划可以创建。
- 失败点是当前代码没有独立的 ChangeProposal persistence 和 notification fanout service。测试验证的是合同和计划 gate，不是数据库消息传递。
- 修复建议是将 proposal、affected task ids、通知 receipt 写入同一 command/event schema，并增加 SQLite projection integration test。

### 并行冲突和评审门禁

- 输入合同让两个 implementation claims 都包含 `apps/web/src/api.ts`。
- 分配结果是 normalized artifact conflict 命中，worktree policy 为 isolated，integration plan 设置 review gate。
- 事件序列是 conflict detect、isolated worktree assignment、两个 implementation result、review pending、integration blocked。
- 最终状态是 conflict path 被识别，review 未完成时 readiness 为 blocked。
- 失败点是本轮没有真正执行 git merge、rollback transaction 或 worktree cleanup。
- 修复建议是把 `parallelArtifactConflictIndexes` 的结果传给真实 worktree allocator，并为 merge、rollback 和 cleanup 添加 server integration test。

### 超时和重试恢复

- 输入合同是单独的 code recovery step，timeout 100，maxAttempts 2，backoff 10。
- 分配结果是 t=100 识别 timeout，t=109 仍等待，t=110 释放 retry，attempt 2 后不再释放。
- 事件序列是 running、timeout、pending with retryAfter、retry dispatch、attempt cap。
- 最终状态是 retry window 和 attempts cap 都通过，幂等状态没有重复释放同一任务。
- 先前失败来自测试夹具把依赖 architecture 的 code step 单独建计划，`createRuntimePlan` 正确拒绝缺失依赖。修复是使用依赖为空的独立 recovery step，并保留依赖校验回归测试。
- 仍未验证 provider timeout receipt、重启后的 durable retry 和审计事件落库。

### typed handoff 和子对话通信

- 输入合同链是 research → architecture → code → test。
- 分配结果是 architecture brief 只读 research，test brief 只读直接依赖 code。code 的报告可以携带已汇总的 API contract evidence。
- 事件序列是 research report、architecture report、code report with API evidence、test brief creation。
- 最终状态是没有 child-to-child 直连，未声明的 research report 不会出现在 test brief 中。
- 先前失败是模拟断言要求 test 越级读取 architecture。根因是夹具违背“只读取声明依赖”，不是 brief 生成器故障。修复是让 code report 汇总需要向下游传递的证据，并在回归测试中断言 test 不包含 `【Architecture】`。
- 仍未验证真实消息 transport。当前约束在 brief 生成 helper 层有效。

## 结果分级

### 本轮真实通过

- TypeScript helper、合同 schema、runtime plan、routing 和 Rust protocol 的真实测试通过。
- Rust fmt、test、check 和 release build 通过。
- TS/Rust 使用相同 JSON fixtures 完成 round-trip。
- 旧符号引用已清理，server typecheck 包含新增模拟测试并通过。

### 模块级模拟通过

- 五个场景通过了真实 TypeScript 实现的函数调用和断言。
- 这证明合同 gate、依赖波次、模型选择、artifact conflict、worktree policy、retry window 和 typed handoff 的模块行为。
- 模拟没有启动 provider、写 SQLite、创建真实 child conversation、执行 git merge 或驱动 UI。

### 尚未实现或未验证

- ChangeProposal 的持久化、受影响任务通知 fanout 和旧任务自动暂停/重派还没有完整服务链路。
- Rust reducer 尚未成为 server 的唯一运行时执行器，也没有持久化 Rust-only state。
- provider subprocess、真实模型选择后的执行 receipt、SQLite projection 和 outbox 只保留 TS 入口，未在本轮 scenario harness 中运行。
- worktree merge、rollback、cleanup 的真实事务边界未验证。
- Web、Electron、mobile UI 和跨平台行为没有修改或运行。Windows、macOS 和 CI 远端分支没有本地证据。

后续最小补强路径是先添加 SQLite/TestLayer 的 proposal notification integration test，再将 worktree merge/rollback 接到同一 command receipt，最后在 CI 同时运行 TS fixture round-trip 与 Rust JSONL replay。当前分支保持不改 `main`，没有 push 或发布。
