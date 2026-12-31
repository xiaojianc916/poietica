# 架构决策记录

后续新增决策应记录状态、理由、后果及迁移计划。

| ADR                                  | 决策                         | 状态                                                   |
| ------------------------------------ | ---------------------------- | ------------------------------------------------------ |
| [001](001-omp.md)                    | 唯一引擎 omp                 | 通过                                                   |
| [002](002-facts.md)                  | 产品模型与事实归属           | 已实施                                                 |
| [003](003-processes.md)              | 进程拓扑                     | 已实施：客户端 / Core / Runtime 三进程                 |
| [004](004-data-migrations.md)        | 数据迁移                     | 通过                                                   |
| [005](005-journal.md)                | Thread Journal               | 已实施；时间线独立索引重建待做                         |
| [006](006-stream.md)                 | 流原语与主题路由             | 已实施：时间线与侧边提问已迁移                         |
| [007](007-runtime.md)                | omp Runtime 外置与 ARP       | 已实施；工作树路由待做                                 |
| [008](008-credentials.md)            | 执行安全模型：凭据与策略     | 凭据库、策略门与 L1 已落地；L2 与网络强制面待做        |
| [009](009-workbuddy.md)              | WorkBuddy 去留               | 已删除：功能与旧表保留机制一并移除                     |
| [010](010-workspaces-checkpoints.md) | 工作区与 Checkpoint          | 已实施；逐文件三方合并界面待做                         |
| [011](011-consistency.md)            | Outbox、幂等与持久工作流     | 已实施                                                 |
| [012](012-modules-settings.md)       | 模块类型、描述符与设置注册表 | 已实施；描述符尚未覆盖 RPC / 事件 / 设置 / UI 项       |
| [013](013-omp-upgrade.md)            | omp 升级流水线               | 持续实施；67 处深层 import 待上游公开导出              |
| [014](014-package-granularity.md)    | 业务域边界与包粒度           | 已实施：基础包 26 → 14；业务域合并在做                 |
| [015](015-refactor-compatibility.md) | 重构中的数据与线协议兼容     | 持续实施                                               |
| [016](016-core-assembly.md)          | Core 装配与内核设施收敛      | 已实施                                                 |
| [017](017-host-plugin-ui.md)         | Host 插件 UI 不启用          | 已裁决：nsh 0.12 无按视图 native registry 与签名 UI 包 |
