# ADR-016：Core 装配与内核设施收敛

状态：已实施。

- Core 模块清单由 `apps/core/src/composition/modules.ts` 显式列出，功能契约汇总由 `packages/api/src/contracts.ts` 显式列出；`tooling/assembly` 与 `bun run assembly:*` 脚本已删除。`tooling/checks/manifest-coverage.ts` 核对每个带 `src/core` / `src/contract` 入口的功能都已登记，漏装会在 `bun run lint` 失败。
- 模块启动顺序只由 `dependsOn` 的拓扑排序决定（`sortModules`：重复 ID、缺失依赖、自依赖与成环在启动期失败）。手写 `tier` 与描述符里的 `kind` / `processes` / `hasContract` 已删除，模块类别不再进入运行期校验。功能包之间的层级约束保留在 `tooling/depcruise/feature-tiers.json`，由依赖巡航执行；包内子入口约束由依赖巡航按 `package.json` 的 `exports` 与入口路径执行。
- 内核不再提供 `jobs` / `jobHandlers` / `idempotency` / `workflows` / `workflowHandlers`。重构前没有任何功能注册过 job 或 workflow handler，也没有调用幂等表；保留这套设施只会让模块以为存在通用任务调度。需要延迟执行或重试的事实走 `kernel_outbox`（至少一次投递、按 topic 注册 handler、失败退避）。
- `kernel_jobs`、`kernel_workflows`、`kernel_idempotency` 三张表不再创建。已有数据库中的同名表保留不删：代码不再读取它们，删除需要单独的数据迁移与回滚方案（ADR-004）。新库不会出现这三张表。
- 就绪步骤分两级：`onReady(fn, 'core')` 失败中止启动（`kernel.startup_failed`，Core 退出码 5），`onReady(fn, 'degradable')` 失败只发 `core.notice` 并继续；只读数据模式下核心级步骤跳过。关闭时等待 outbox 进行中的一轮投递结束再关闭数据库。
