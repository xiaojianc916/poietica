# ADR-012：模块类型、描述符与设置注册表

状态：已实施；描述符尚未覆盖 RPC / 事件 / 设置 / UI 贡献点的全部信息。

- 功能按单一类型声明（`features/<id>/package.json` 的 `poietica.kind`：domain / capability / agent-runtime / agent-tool / integration / surface），并按 `tooling/depcruise/feature-tiers.json` 只依赖更低 tier 的功能。
- `tooling/assembly/core-modules.ts` 从功能清单、kind、tier 与 `exports` 生成 `apps/core/src/modules.generated.ts`（`featureDescriptors`、`coreModules`），`tooling/assembly/contracts.ts` 生成契约汇总；Core 启动时校验模块与描述符一一对应、依赖 tier 严格更低、表前缀归属。人工清单只保留 `retiredCoreModules`。
- 设置统一走设置注册表：`settings.describe` 合并本地 DB 与外部 `SettingsProvider`，`settings.set` 按 key 路由到持有者，不复制值。已接入 providers：preferences（`prefs.*`，值仍在客户端 Host 状态）、agent-settings（`omp.*`，读写 omp 设置目录，凭据走 `injectSecret`）、python（`omp.python.interpreter`）、models（模型角色、隐藏模型与供应商顺序随 preferences / omp 设置进入）；policy 读写 `policy.preset`。
- 待补：RPC、事件、表、设置项与 UI 贡献点尚未全部收进模块描述符；preferences / agent-settings / models / python 的旧存储当前以统一读视图与写路由访问。
