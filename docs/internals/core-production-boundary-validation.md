# Core production-boundary validation

本报告验证 provider 子进程、SQLite fanout、真实 git worktree merge/rollback 和平台/CI 边界。前三项使用可重复的本地 fixture，明确标记为 fixture pass。它们没有被冒充成生产 provider、生产 projection 或发布流水线通过。

## 可重复入口

```sh
node scripts/core-production-boundary-validation.mjs
```

脚本会创建临时目录和内存 SQLite，结束时清理。provider fixture 是 `scripts/fixtures/core-provider-worker.mjs`。

## 真实运行结果

### Provider 子进程 fixture

- 发送 typed v1 contract，收到 `started`、`artifact`、`completed` 事件。
- artifact receipt 是 `receipt:provider-normal-1`，文件路径是 `artifacts/provider-normal-1.json`。
- 重复 `commandId=provider-normal-1` 收到一个 `duplicate`，没有第二份 receipt。
- timeout 模式被 `SIGTERM` 终止，随后用同一个 command id 启动新 fixture 完成 retry。
- stderr 模式产生 `fixture-provider stderr for provider-stderr-1`，退出码为 `7`。

结果是 `fixture_pass`。这验证了进程启动、stdin JSONL、stdout 事件、artifact receipt、stderr、退出码、超时和本地重试。seen set 只存在于 fixture 进程内，生产级跨进程幂等仍需要 server receipt store。

### SQLite ChangeProposal fanout fixture

- proposal `proposal-rename-id` 升级到合同 v2 并批准。
- 受影响任务只有 `architecture` 和 `code`。`research` 和 `test` 没有 outbox 行。
- 重放相同 proposal 使用 `(proposal_id, task_id)` 主键去重。
- architecture 一次投递后 ack。
- code 第一次失败，第二次重试成功，attempts 为 `2`。
- 两个 notification receipt 和两个 fanout audit 记录都保留，重复 ack 不增加 receipt。

结果是 `fixture_pass`。使用的是脚本内最小 schema，不是 `core_dispatch`、projection 或真实 `Orchestrator` outbox schema。生产 ChangeProposal persistence、受影响子任务通知 fanout 和消息 ack 仍未接线到这一 fixture。

### 真实 git worktree merge/rollback

- 创建临时 main repo 和两个外部 worktree `task-a`、`task-b`。
- 两个任务都修改 `src/api.ts` 的同一行。
- `task-a` 先合并。
- 合并 `task-b` 真实产生冲突。
- `git merge --abort` 后主工作树 clean。
- 两个临时 worktree cleanup 后只剩主 worktree。

结果是 `fixture_pass`，字段为 `conflictDetected=true`、`cleanAfterAbort=true`、`remainingWorktreeCount=1`。这验证了 git 的隔离、冲突、abort 和 cleanup。生产 worktree allocator、merge service、checkpoint rollback service 没有被这个脚本调用。

## 平台和 GitHub CI 证据

仓库 workflow 明确包含以下矩阵。

| 平台 | workflow 证据 | 本轮执行 |
| --- | --- | --- |
| Ubuntu x64 | `.github/workflows/core-validation.yml`、`.github/workflows/release.yml` | 云端 Linux 本地测试，未执行 GitHub job |
| Windows MSVC x64 | `.github/workflows/release.yml` 的 `desktop_win_x64`，rust target `x86_64-pc-windows-msvc` | 未测真 Windows runner |
| Windows ARM64 | `.github/workflows/release.yml` 的 `desktop_win_arm64`，rust target `aarch64-pc-windows-msvc` | 未测真 Windows ARM runner |
| macOS Apple Silicon | `.github/workflows/release.yml` 的 `desktop_mac_arm64`，rust target `aarch64-apple-darwin` | 未测真 macOS runner |
| macOS Intel | `.github/workflows/release.yml` 的 `desktop_mac_x64`，rust target `x86_64-apple-darwin` | 未测真 macOS runner |

本地 `git remote -v` 指向 `origin=https://github.com/xiaoyu11290/Core.git`。`git ls-remote` 本轮返回 `main=922ef4b39df1d4507fd809189f3bcc7d451d8364`、`codex/core-cross-platform-multi-ai-20261230=922ef4b39df1d4507fd809189f3bcc7d451d8364`、`v0.4.3=bebb2a896dd7d0f44f032cdbbbaeaa7ced006fe8`。当前工作树有未提交修改，不能把远端 ref 当成本轮工作树结果。`gh run list` 因当前环境没有 GitHub token 返回认证提示，因此没有远端 workflow run 结果。不能把本地 Linux 测试写成 GitHub CI 通过，也不能把 workflow 定义写成 Windows/macOS 已通过。

## 当前生产边界

### 已真实通过

- 云端 Linux 上真实启动本地 provider fixture，并验证 typed contract、事件、receipt、timeout、stderr、退出码、retry 和进程内幂等。
- 云端 Linux 上真实执行 SQLite fanout fixture 的去重、失败重试、ack 和 audit。
- 云端 Linux 上真实创建两个 git worktree，制造冲突、abort merge 并清理。
- workflow 文件真实存在并覆盖 Windows x64/ARM64、macOS Intel/Apple Silicon 的目标定义。

### 只在 fixture 通过

- provider fixture 不是现有 provider adapter。
- SQLite fixture schema 不是 production projection schema。
- git fixture 直接调用 git，不经过 Core 的 worktree allocator 或 rollback service。

### 未接线

- ChangeProposal 到 SQLite projection、outbox、受影响 child notification 的完整服务链路。
- provider adapter 将真实模型进程输出转换为 Core receipt。
- Rust reducer 作为 server 唯一执行器。
- benchmark worker 的 JSONL/C ABI 生产调用。

### 无法验证

- Windows MSVC x64 和 ARM64 真机/runner。
- macOS Intel 和 Apple Silicon 真机/runner。
- 当前 GitHub CI workflow run、远端 CI conclusion 和 release artifact checksum。
- Electron installer、DMG、DEB、AppImage 和整体 release archive。
