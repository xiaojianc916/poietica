# ADR-012：模块类型、描述符与设置注册表

状态：部分被 ADR-016 取代：模块描述符与 `poietica.kind` 已删除；设置注册表继续实施。

- 功能按 `tooling/depcruise/feature-tiers.json` 登记级别，只依赖更低级别；功能类型不再单独声明（见 ADR-016）。
- Core 模块清单在 `apps/core/src/composition/modules.ts` 显式列出，启动顺序由 `dependsOn` 拓扑排序决定；`tooling/assembly/contracts.ts` 生成契约汇总；Core 启动时校验模块契约 id 与模块 id 一致、表前缀归属。
- 设置统一走设置注册表：`settings.describe` 合并本地 DB 与外部 `SettingsProvider`，`settings.set` 按 key 路由到持有者，不复制值。已接入 providers：preferences（`prefs.*`，值仍在客户端 Host 状态）、agent-settings（`omp.*`，读写 omp 设置目录，凭据走 `injectSecret`）、python（`omp.python.interpreter`）、models（模型角色、隐藏模型与供应商顺序随 preferences / omp 设置进入）；policy 读写 `policy.preset`。
- 待补：RPC、事件、表、设置项与 UI 贡献点尚未全部收进模块描述符；preferences / agent-settings / models / python 的旧存储当前以统一读视图与写路由访问。
