# @poietica/core-kernel

Core 进程的微内核：按 `dependsOn` 装配功能的 core 模块，给每个模块受限的 `ctx`（logger、clock、layout、db、outbox、jobs/workflows、`agentRuntime`、rpc、host、services、events、agentTools、lifecycle、disposables），管理数据库迁移、引擎工具注册与生命周期。内核不认识任何具体功能。

子入口：`.`（内核与类型）、`./events`（neutral 的事件令牌定义，供各功能 core-api 使用）、`./testing`（`createCoreHarness`，功能 core 测试的统一入口）。

见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
