# @poietica/feature-settings

统一设置注册表：模块声明键、类型、默认值与作用域；读取按 thread > project > global > default 解析。

- 契约：`settings.describe` / `settings.set`（owner: core）。
- 服务：`SettingsServiceToken`；支持模块注册设置定义与外部 `SettingsProvider`（preferences、agent-settings、python 等），`settings.describe` 合并本地表与各 provider，`settings.set` 按 key 路由到持有者，不复制值。
- 表：`settings_values`（设置定义在内存注册）。

子入口：`contract`、`core`、`core-api`。详见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) 与 [ADR-012](../../docs/adr/012-modules-settings.md)。
