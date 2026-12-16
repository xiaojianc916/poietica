# ADR-008：执行安全模型（凭据、策略与沙箱）

状态：凭据库、宿主策略门与沙箱 L1 已落地；L2 受限令牌与低完整性级别、网络强制面、账号凭据迁移未完成。

- 凭据：客户端通过 `features/secrets/vault` 持有 DPAPI 加密的凭据库（Windows 经 `poietica-native` 的 `NativeCrypto`），磁盘只存密文；系统加密不可用时拒绝保存。Core 只经限定调用方的 `secrets.lease` 按命名空间取回内存副本，`secrets.put` / `secrets.delete` 由客户端处理。手动设置的 API Key 注入引擎运行态，不写入引擎配置；账号/OAuth 与浏览器授权仍由 omp 持久化，尚未完成安全迁移。WorkBuddy 账号令牌明文存于功能自己的 SQLite 表，`models.yml` 中反代 `baseUrl` 可能携带口令（见 `docs/refactor-log.md` 待决）。
- 策略：Worker 的每个内置与产品工具调用先经 ARP `policy.check` 交给 Core 的 `policy` 模块，按会话姿态（`ask` / `auto-edit` / `full-access`）、工具分类、命令、路径与网络目标裁决，并把 `policy.decided` 写入 Journal。策略门启用后 `tools.approvalMode` 固定为 `yolo`，审批由产品自己的结构化 `approval` 交互卡片完成，裁决不解析界面文案。未知工具按高风险询问；Core 不可用时 fail closed。用户选择「本会话都批准」后经 ARP `policy.grant` 写入 `policy_grants`（24 小时），可经 `policy.grants.list` / `policy.grants.revoke` 管理。只读档已删除，存量迁移为 `ask`。
- 子代理工具同样经 `policy.check`；写入边界按 `path.relative` 判定；产品工具只声明写操作而没有目标路径时 auto-edit 也先询问。
- 网络规则：`PolicyContext.url` 给出访问目标，规则码为 `network.allowlist` / `network.not_allowlisted` / `network.unparsed`，命中信息写入 `PolicyDecision.network`；无法解析的目标先询问。当前只裁决，不拦截流量，代理环境变量强制面未实现。
- 沙箱 L1：`packages/sandbox-win` 把 Runtime Worker 放进 Job Object，限制进程数（默认 64）与内存（默认 8 GiB），`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 保证进程树随 Job 退出，停止时使用 `TerminateJobObject`。启动自检失败记录 warn 并降级 `off`；`POIETICA_SANDBOX=off` 可显式关闭；`restricted` 级别明确报未实现。
- 待做：L2 受限令牌 / 低完整性级别与工作区外写入的 OS 级拒绝、网络白名单代理强制面、审批超时策略配置化、账号凭据迁移。
