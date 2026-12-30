# Rust core performance and package-size comparison

本报告只比较当前可运行的公共协调路径。Rust 和 TypeScript 不是完整等价执行链，因此结果分成公共路径 A/B 和 Rust-only reducer。没有把旧的 `routing_benchmark` 数字当成本轮严格结果。

## 被测路径和边界

| 路径 | 实际入口 | 覆盖 | 未覆盖 |
| --- | --- | --- | --- |
| TypeScript 公共路径 | `scripts/bench-core-coordination.ts` → `CoreRuntimePlan.ts` | Effect Schema 合同解析、计划创建、依赖波次、并发窗口首波、超时识别 | 没有 command reducer，因此没有真实 TS 侧 retry/cancel/idempotency reducer |
| Rust 公共路径 | `core_runtime_benchmark.rs` → `validate_dispatch_contract`、`RuntimePlan::new`、`dependency_waves`、`ready_task_ids`、`timed_out_task_ids` | serde 合同解析、合同校验、计划创建、依赖波次、并发窗口首波、超时识别 | 没有 provider、SQLite、真实 child process |
| Rust-only reducer | 同一 Rust benchmark 的 `rustRuntimeReducerOnly` | transient failure retry、pause/resume、cancel、review、integration、重复 command id 幂等 | TypeScript 没有可比的 reducer 入口 |

同一份 fixture 是 `native/core-task-protocol/fixtures/core-performance-workload.json`。它包含合同、四个任务波次、并发窗口、timeout/backoff、重试/取消 command 序列和重复 `commandId`。Rust reducer 使用这组 command。TypeScript 只运行公共 helper，因此不能声称两边完成了完全相同的状态转换。

## 可重复命令

```sh
export RUSTUP_HOME=/workspace/scratch/540f182344a5/.rustup
export CARGO_HOME=/workspace/scratch/540f182344a5/.cargo
export CARGO_TARGET_DIR=/workspace/scratch/540f182344a5/.cargo-target
export PATH="$CARGO_HOME/bin:$PATH"

cargo fmt --manifest-path native/core-task-protocol/Cargo.toml -- --check
cargo check --locked --manifest-path native/core-task-protocol/Cargo.toml --examples
cargo build --locked --release --example core_runtime_benchmark \
  --manifest-path native/core-task-protocol/Cargo.toml

CORE_COORDINATION_BENCH_ITERATIONS=3000 CORE_COORDINATION_BENCH_SAMPLES=21 \
  time -p .cargo-target/release/examples/core_runtime_benchmark

CORE_COORDINATION_BENCH_ITERATIONS=3000 CORE_COORDINATION_BENCH_SAMPLES=21 \
  time -p ./node_modules/.bin/vpx --silent scripts/bench-core-coordination.ts
```

环境没有 `/usr/bin/time`，命令使用 shell `time -p`。Rust binary 直接运行，TypeScript 通过 `vpx` 运行，因此外部 wall time 和内存不能解释为同一进程模型的严格 A/B。

## 本轮原始输出

### Rust 公共路径和 reducer

```json
{
  "common": {
    "iterationsPerSample": 3000,
    "samples": 21,
    "p50Ms": 7.355243,
    "p95Ms": 13.020832,
    "p99Ms": 16.806181,
    "p50IterationsPerSecond": 407872.3163870996,
    "p95IterationsPerSecond": 230400.02359296242,
    "p99IterationsPerSecond": 178505.7533296827,
    "peakRssBytes": 1359872
  },
  "rustRuntimeReducerOnly": {
    "p50Ms": 18.012372,
    "p95Ms": 22.909484,
    "p99Ms": 24.056401,
    "p50IterationsPerSecond": 166552.189794881,
    "p95IterationsPerSecond": 130950.13401436714,
    "p99IterationsPerSecond": 124706.93351012896,
    "peakRssBytes": 1363968
  },
  "moduleBootstrapMs": 0.00004,
  "coldOperationMs": 0.016485,
  "shellTime": {"realSeconds": 0.56, "userSeconds": 0.55, "sysSeconds": 0.00}
}
```

### TypeScript 公共路径

```json
{
  "common": {
    "iterationsPerSample": 3000,
    "samples": 21,
    "p50Ms": 19.130228999999872,
    "p95Ms": 190.4019629999998,
    "p99Ms": 461.0466769999998,
    "p50IterationsPerSecond": 156819.86870099776,
    "p95IterationsPerSecond": 15756.140077190294,
    "p99IterationsPerSecond": 6506.933353301235,
    "peakRssBytes": 261906432
  },
  "moduleBootstrapMs": 0.002694000000019514,
  "coldOperationMs": 5.833339000000024,
  "shellTime": {"realSeconds": 3.81, "userSeconds": 4.04, "sysSeconds": 1.62}
}
```

Rust 公共路径的 p50 吞吐约为 TypeScript 的 2.60 倍，p95 约为 14.63 倍，p99 约为 27.43 倍。这个差异来自同一 workload 的纯函数和 reducer 处理，不能外推到 provider 或数据库端到端延迟。TypeScript 的 p95/p99 受到 `vpx` loader、JIT 和 GC 抖动影响，benchmark 只做了 100 次 warmup。

### 失败恢复和幂等

fixture 中 architecture 在逻辑时间 `3` 失败，backoff 为 `10`，在逻辑时间 `13` 重试。Rust reducer 真实执行了这组 command，并重复应用 `bench-complete-research`，重复 command 返回 no-op。失败恢复的 fixture 逻辑窗口是 10ms。provider 重启、网络等待和真实 receipt 落库没有进入 benchmark，所以没有伪造 wall-clock recovery latency。TypeScript 没有可比 reducer，记为未测。

## 内存和冷启动解释

| 指标 | Rust | TypeScript | 解释 |
| --- | ---: | ---: | --- |
| in-process 首次 workload | 0.016485 ms | 5.833339 ms | Rust binary 与 TypeScript loader 入口不同 |
| shell wall time | 0.56 s | 3.81 s | TypeScript 包含 `vpx` 转译/加载 |
| benchmark 进程峰值 RSS | 1,359,872 bytes | 261,906,432 bytes | TS 进程包含 Vite/Effect/工作区模块，不能当作 server 常驻 RSS |

因此 cold-start 和 RSS 是环境边界证据，不能当成核心算法的严格 A/B。要做严格 process-level A/B，需要预编译 TS server worker、固定 Node 启动参数、关闭 source map/loader，并让两边都从同一个 JSONL stdin 入口启动。

## 包大小

### 本轮实际生成的文件

| 产物 | 未压缩 | gzip | 说明 |
| --- | ---: | ---: | --- |
| Rust `core_runtime_benchmark` release binary | 618,704 bytes | 297,645 bytes | benchmark executable，包含 serde 和 core protocol |
| Rust `libcore_task_protocol*.rlib` | 2,124,894 bytes | 888,977 bytes | release build 中的 Rust core static library，中间产物，不是最终桌面包 |
| `apps/server/dist` | 70,423,890 bytes | 14,872,687 bytes | 当前 TS server bundle，包含 source maps |
| `apps/web/dist` | 271,670,283 bytes | 103,689,621 bytes | 当前 web UI bundle，包含 WASM、字体、source maps |
| server + web dist 聚合 | 342,094,173 bytes | 118,562,308 bytes | 文件级聚合，不是发布压缩包 |

gzip 数字是每个文件分别拼接压缩流后的工程比较值，不等于 tar/zip/asar 的最终大小。当前工作区没有 `dist-electron`、DMG、DEB、AppImage 或 NSIS 产物，因此 Electron 包和整体 release archive 记为“未测”。node_modules 中的 Electron 和 Windows 工具不计入发布包。

`packages/client-runtime` 和 `packages/contracts` 当前通过 workspace source exports 提供 TypeScript，package manifest 没有独立 build 输出。本轮没有把它们的 source 目录大小冒充发布产物，也没有给出不存在的 standalone runtime package size。

Rust 只替换协调核心时整体包大小不一定下降。当前 server/web 产物主要由 Node runtime、Effect、浏览器代码、字体、WASM、source maps 和 Electron 资源构成。Rust core 若通过 sidecar 或静态库加入，可能增加一个新二进制。只有当原有 TS 核心被真正移除、依赖树重新打包，并对桌面资源做相同压缩后，整体包大小才有机会下降。

## 历史基准

仓库已有 `native/core-task-protocol/examples/routing_benchmark.rs` 曾报告约 344,938 ops/s 和 p95 1.60μs。它只测旧 routing smoke workload，没有使用本轮四任务、retry/cancel/idempotency fixture，也没有可比 TypeScript 结果。本报告没有把它当严格 A/B。

## 可复现脚本和未验证项

- 公共 benchmark 脚本是 `scripts/bench-core-coordination.ts`。
- Rust benchmark 是 `native/core-task-protocol/examples/core_runtime_benchmark.rs`。
- 共享 fixture 是 `native/core-task-protocol/fixtures/core-performance-workload.json`。
- 本轮 Rust fmt、check 和 release benchmark 编译通过。
- 未测 Windows/macOS native binary、真实 provider、SQLite projection、Electron installer 和整体 release archive。

最小后续实验是把 TS 公共路径封装成预编译 Node worker，与 Rust binary 共用 JSONL stdin/stdout 协议，在 Linux、Windows MSVC x64、Windows ARM64、macOS Intel 和 macOS Apple Silicon 各运行 21 samples，并分别记录 process RSS、loader 排除后的 cold start 和真实 release archive checksum。
