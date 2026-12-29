# ADR-009：WorkBuddy 去留

状态：已删除（2026-12-20 用户决定）。

2026-11-08 曾决定暂缓，保留现有行为、装配、契约、默认值与存储方式。2026-12-20 用户决定删除整个 WorkBuddy 功能：`features/workbuddy`、`packages/workbuddy-client`、`workbuddy.*` 契约方法与通知、桌面端设置页「反向代理」及其会话装配、依赖声明与工具链登记全部移除，协议版本由 96 升到 97。原架构风险（功能位于 Core 故障域内、账号令牌以明文存于功能自己的 SQLite 表、协议随上游改动失效）随之消失。

数据：项目无真实用户，不保留退役模块与旧表兼容机制；旧本地库直接删除重建。`%APPDATA%\Poietica\omp\agent\models.yml` 里已注册的 `workbuddy` / `workbuddy-ai` 自定义服务商与指向本机反代的 `baseUrl` 需要手工删除，或按模型目录重建。
