# ADR-009：WorkBuddy 去留

状态：已删除（2026-12-20 用户决定）。

2026-11-08 曾决定暂缓，保留现有行为、装配、契约、默认值与存储方式。2026-12-20 用户决定删除整个 WorkBuddy 功能：`features/workbuddy`、`packages/workbuddy-client`、`workbuddy.*` 契约方法与通知、桌面端设置页「反向代理」及其会话装配、依赖声明与工具链登记全部移除，协议版本由 96 升到 97。原架构风险（功能位于 Core 故障域内、账号令牌以明文存于功能自己的 SQLite 表、协议随上游改动失效）随之消失。

数据保留：`workbuddy_accounts` / `workbuddy_settings` 两张表在 `apps/core/src/modules.ts` 以退役模块 `workbuddy` 登记，已有库升级时保留旧表，不清空、不迁移。`%APPDATA%\Poietica\omp\agent\models.yml` 里已注册的 `workbuddy` / `workbuddy-ai` 自定义服务商与指向本机反代的 `baseUrl` 需要手工删除，或按模型目录重建。
