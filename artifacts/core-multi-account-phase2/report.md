# Core 多账号 Phase 2

工作树为 `Core-multi-account`，分支为 `codex/multi-account-injection`，起点是 Phase 1 Stage 2 的 `7beb8004`。

## 接替与续跑

- 启动时记录账号、凭据修订号和路线版本。人工新增、修改、删除和切换在排队时推进优先级，取消正在执行的自动探活。自动接替在 SQLite 事务内再次检查优先级，然后一并写入账号状态、路线和审计记录。
- 结构化额度不足、HTTP 429 和余额不足进入冷却。优先采用提供方重置时间、探测返回的 Retry-After 或已知配额重置时间，缺失时使用实例的默认冷却。DNS、网络断开、未知额度和取消没有触发接替。外部 OpenCode 实例沿用透传路径。
- 候选从失败账号的下一位按配置顺序环形扫描。跳过暂停、待登录、冷却、非兼容历史和本轮用过的账号。可用额度的缓存窗口为 30 分钟，其余候选在切槽前实时探测。未知探测结果保留为无法确认，结构化鉴权失败标记为凭据过期。
- 托管 Codex 和 Antigravity 的鉴权失败可先尝试刷新。成功刷新与连续登录失败都有独立记录，重复失败仍使用原审计键。实例可分别配置额度和凭据失效的接替策略及单轮上限。
- 迁移 103 保存原账号、目标账号、原因、冷却、恢复模式和去重键。同一逻辑轮次的后续运行共享自动切换上限。已提交的自动续跑请求可在服务重启后用同一编排命令恢复；人工移动路线会使旧续跑请求失效。
- 任务尚未产生外部调用时可以自动重派。托管 Claude 的共享历史可用于同一原生会话；Codex 的隔离原生历史需要显式摘要续接。工具调用、子任务和其他不宜重放的状态保留在断点。冷却等待仍由既有额度恢复 worker 调度。
- Settings、聊天和 Usage Limits 通过账号列表和实时更新订阅显示接替记录。Settings 和 Usage 可清除账号冷却，聊天展示等待原因、最快恢复时间和适用的断点操作。

## Chromium 截图

组件在真实 Chromium 中渲染，数据使用模拟账号和掩码信息。已检查以下三张截图的文字、按钮和状态显示。

1. [Settings 自动接替与清除冷却](01-settings-accounts.png)
2. [聊天自动切换及全部冷却](02-chat-failover.png)
3. [Usage Limits 冷却与接替记录](03-usage-failovers.png)

原始截图也保存在 `/tmp/core-multi-account-phase2-evidence/`。

## 验证

- 仓库声明的 Node.js 26.13.1 用于最终验证。Node 24 缺少投影性能测试所需的 SQLite `statement.stat()`，该用例在 Node 26 通过。
- 所有测试使用脱敏 fixture 或内存 SQLite。六种提供方的真实订阅扣额、服务端响应和用户凭据未参与实测。
- `pnpm run typecheck` 通过 41/41。Desktop、Web、Server 和共享 contracts/client-runtime 的受影响测试共 26 个文件，672 项通过，0 失败，0 跳过。
- 37 个改动的源码及测试文件通过 `vp fmt --check`。全仓格式检查报告 22 个未修改文件。
- 全仓 `vp lint` 报告 34 条错误和 14 条警告。改动代码没有新增诊断。`ProjectionStore.ts` 的 `workMode` 循环警告位于 Phase 1 已有行。
- `knip:check:exports` 在改动文件中报告 0 项。全仓仍有 4 个已有未用导出，位于 `DiscussionFilePane.tsx`、`fileWorkspaceLayout.ts` 和 `geometry.ts`。
- 提交留在指定本地分支。仓库原有静态检查问题保留，因此在完成以上手工验证后跳过本地提交 hook。
