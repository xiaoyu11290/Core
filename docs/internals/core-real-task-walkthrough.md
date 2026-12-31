# Core 真实任务 walkthrough

以下 walkthrough 以网站开发为例，尽量绑定当前真实函数和文件。标记为“已运行”的步骤来自现有 TypeScript/Rust 测试或本地 fixture。标记为“示例”的事件 ID、SQLite 行和生产 provider receipt 是为了说明完整链路，不能当作已接线事实。

## 目标和任务图

用户要求从 approved asset pack 开发网站 API，并把接口字段从 `id` 改成 `slug` 后重新验收。

```mermaid
flowchart TD
  R[用户请求]
  V1[Contract v1 frozen]
  RES[task-site-research-001]
  ARC[task-site-architecture-001]
  COD[task-site-code-001]
  TST[task-site-test-001]
  PROP[proposal-site-field-rename-001]
  V2[Contract v2 frozen]
  MRG[merge and review]
  REC[delivery receipt]
  R --> V1 --> RES --> ARC --> COD --> TST --> MRG --> REC
  COD --> PROP --> V2 --> ARC
  V2 --> COD
  V2 --> TST
```

## 1. 用户请求和 Contract v1

这一段对应真实入口 `apps/server/src/mcp/OrchestratorMcpService.ts` 的 `delegateTask`，合同 schema 在 `packages/contracts/src/taskContract.ts`。

```json
{
  "taskId": "project-site-001",
  "contractVersion": 1,
  "contractFrozen": true,
  "deliverables": ["asset pack", "API contract", "website implementation", "acceptance report"],
  "acceptance": ["focused tests pass", "artifacts are recorded"],
  "artifacts": [
    "docs/site/asset-pack.json",
    "docs/site/api-contract.json",
    "apps/web/src/api.ts",
    "apps/web/test/api.acceptance.ts"
  ],
  "retry": {"maxAttempts": 2, "on": ["transient", "provider_unavailable", "conflict"]},
  "worktreePolicy": "isolated",
  "worktreeReason": "conflicting_code_changes",
  "proposalApproval": {"required": true, "status": "approved", "proposalId": "proposal-site-v1"},
  "integrationReadiness": {"required": true, "status": "pending"},
  "reviewGate": {"required": true, "status": "pending"}
}
```

状态从 `draft` 到 `frozen`。`contractDispatchIssue` 检查冻结和审批，`createRuntimePlan` 检查版本、依赖和并发边界。已运行的 `CoreCoordinationSimulation.test.ts` 验证同样的 gate。

## 2. 研究子对话生成 assetPack

任务 ID `task-site-research-001`，合同版本 `1`，依赖为空，工作区策略 `none`。实际调用链是 `classifyDelegation`、`selectDelegationTarget`、`isolatedTaskBrief`，再由 `ThreadLaunchService` 负责真实 child launch。后半段 provider launch 目前没有在本轮模拟中运行。

示例事件和实际模块对应关系如下。

| 事件 | artifact | 状态变化 | 当前证据 |
| --- | --- | --- | --- |
| `task.dispatch.accepted` | 无 | `pending → running` | RuntimePlan helper 已测 |
| `research.sources.collected` | `docs/site/sources.json` | running | 示例 provider 事件 |
| `research.asset_pack.written` | `docs/site/asset-pack.json` | running → completed | 模拟中由 report map 表示 |
| `task.receipt.recorded` | `receipt:task-site-research-001` | completed | 生产 receipt 未接线 |

assetPack 通过 architecture 的声明依赖进入 brief。测试已验证 architecture brief 含 `assetPack=docs/site/asset-pack.json`，并没有通过各自为政的隐式 child channel 传递。

## 3. 架构子对话消费 approved assetPack

任务 ID `task-site-architecture-001`，依赖 `task-site-research-001`，合同版本 `1`。`isolatedTaskBrief` 只读取直接依赖报告，内容包括 approved asset pack 路径和验收要求。

示例 brief 的关键部分如下。

```text
当前任务「Architecture」[task-site-architecture-001]
前置任务回报
【Research】
assetPack=docs/site/asset-pack.json
目标：define the API contract
交付：API contract
验收：API contract is reviewed
```

架构产物是 `docs/site/api-contract.json`。它声明 `/api/projects/:slug`、响应字段和兼容规则。代码任务只在依赖声明和主对话中转后看到这份证据。

## 4. 实现子对话拿到 handoff

任务 ID `task-site-code-001`，依赖 architecture，合同版本 `1`，artifact 是 `apps/web/src/api.ts`。`buildDelegationBrief` 生成版本化 brief，`delegationWorktreePolicy` 在冲突时返回 `isolated`。

状态序列是 `pending → running → completed`。实现子对话不能自行派工，也不能读取未声明的 research report。若需要向 test 传递 API 证据，应把它汇总进 code report。测试已经验证 test brief 不会越级出现 `【Architecture】`。

## 5. 测试子对话和 review gate

任务 ID `task-site-test-001`，依赖 code，合同版本 `1`，artifact 是 `apps/web/test/api.acceptance.ts`。测试任务完成后写入 `docs/site/acceptance-report.md`，并提交 review evidence。

`runtimeIntegrationReadiness` 在所有任务完成且 review gate 满足时返回 `ready`。当前函数级测试验证了这个状态转换。真实 UI 任务卡、SQLite projection 和主对话消息回写没有在这个 walkthrough 中执行。

## 6. 并行任务和 worktree

示例并行任务是 `task-site-code-refactor-a` 和 `task-site-code-refactor-b`，两者都声明 `apps/web/src/api.ts`。`parallelArtifactConflicts` 返回该路径，`delegationWorktreePolicy` 返回 `isolated`。

本轮真实 fixture `scripts/core-production-boundary-validation.mjs` 创建两个外部 worktree，分别写入 `slug` 和 `name`，实际合并第一个分支，再让第二个分支产生冲突。`git merge --abort` 后主工作树 clean，worktree 数量回到 1。这个结果是 git fixture pass。生产 allocator 仍未调用。

## 7. 用户把 id 改成 slug

用户在主对话提出字段变更。示例 proposal 是 `proposal-site-field-rename-001`，旧合同 v1 的验收是 `field is named id`，新合同 v2 的验收是 `field is named slug`。

```json
{
  "proposalId": "proposal-site-field-rename-001",
  "fromVersion": 1,
  "toVersion": 2,
  "change": {"field": "id", "replacement": "slug"},
  "affectedTasks": ["task-site-architecture-001", "task-site-code-001", "task-site-test-001"],
  "unaffectedTasks": ["task-site-research-001"]
}
```

当前真实函数 `proposeCoreTaskContractUpgrade` 会生成 v2 draft、`contractFrozen=false` 和 pending proposal approval。`createRuntimePlan` 会拒绝未冻结的 v2。模拟验证只暂停受影响任务，research 不重派。

需要明确的生产缺口是 proposal persistence、影响分析的持久化结果、通知 fanout 和旧任务自动暂停/重派没有形成一条完整 server service。上面的 proposal ID 和 affected list 在 walkthrough 中是示例值。

## 8. 暂停、重派、超时和幂等

Rust RuntimePlan reducer 真实支持以下状态转换。

| command | task | 版本 | 状态 |
| --- | --- | ---: | --- |
| `pause` | project-site-001 | 1 | `running → paused` |
| `resume` | project-site-001 | 1 | `paused → running` |
| `fail(transient)` | code | 1 | `running → pending`, `retryAfter=now+10` |
| `start` | code | 1 | pending → running |
| 同一 `commandId` 重放 | research | 1 | no-op，幂等 |
| `cancel` | 未完成任务 | 1 | pending/running → cancelled |

本轮性能 fixture 真实执行了 `fail`、retry、duplicate completion、pause、resume、cancel、review approval 和 integration。TypeScript 侧只有 snapshot helper，没有等价 command reducer，因此不能声称 TS 也完成了同样的持久状态转换。

provider 子进程 fixture 真实模拟了 `task-site-code-001` 超时。它被 SIGTERM 终止，再以同一个 command id 在新进程中重试。由于 seen set 不跨进程持久化，这只证明 fixture 的重试路径，不证明生产幂等。

## 9. 两个 worktree 的 merge、冲突和 rollback

示例事件序列如下。

```text
worktree.created task-site-code-refactor-a path=/tmp/.../a
worktree.created task-site-code-refactor-b path=/tmp/.../b
artifact.claimed apps/web/src/api.ts owner=task-site-code-refactor-a
artifact.claimed apps/web/src/api.ts owner=task-site-code-refactor-b
merge.started branch=task-site-code-refactor-a
merge.completed branch=task-site-code-refactor-a
merge.failed branch=task-site-code-refactor-b reason=content_conflict
rollback.started operation=git-merge-abort
rollback.completed clean=true
worktree.cleaned count=2
```

这些事件名是 walkthrough 示例。真实 fixture 验证了对应 git 结果，但没有向 Core event store 写入这些名字。

## 10. SQLite fanout 和 ack

示例 proposal 批准后只为 architecture、code 创建 outbox 行。

```text
proposal.approved proposal-site-field-rename-001 v2
notification.enqueued task-site-architecture-001
notification.enqueued task-site-code-001
notification.duplicate_suppressed task-site-code-001
notification.delivery.failed task-site-code-001 attempt=1
notification.delivery.acked task-site-code-001 attempt=2
audit.recorded proposal-site-field-rename-001 affected=2
```

本轮 SQLite fixture 使用唯一键、失败重试、ack receipt 和 audit 表验证了这些语义。它没有使用 production `core_dispatch` 或 orchestration projection 表，因此生产 fanout 仍标记为未接线。

## 11. 最终 review gate 和 delivery receipt

当 test 任务完成、review evidence 存在、合同 v2 已冻结且 proposal 已批准时，`runtimeIntegrationReadiness` 预期返回 `ready`。最终 receipt 示例是 `receipt:project-site-001:v2`，包含以下路径。

- `docs/site/asset-pack.json`
- `docs/site/api-contract.json`
- `apps/web/src/api.ts`
- `apps/web/test/api.acceptance.ts`
- `docs/site/acceptance-report.md`

当前已运行测试证明的是模块级 gate 和 Rust reducer。真实 provider output、SQLite receipt、主对话通知和 UI 任务卡更新仍需 integration test 才能把示例 receipt 升级为生产证据。

## 结果分类

| 分类 | 内容 |
| --- | --- |
| 真实通过 | TS/Rust helper tests、Rust reducer tests、provider subprocess fixture、SQLite fanout fixture、git worktree conflict/abort fixture |
| fixture 通过 | provider adapter 替身、最小 SQLite schema、直接 git allocator 流程 |
| 未接线 | ChangeProposal persistence/fanout、真实 provider adapter receipt、Rust server sidecar、UI notification projection |
| 无法验证 | Windows/macOS runner、GitHub CI run、Electron installer 和真实 release receipt |
