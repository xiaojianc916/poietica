# ADR-003：进程拓扑

状态：已实施（nsh 原生架构）。

Poietica 由三个进程组成：

- 客户端（nsh 应用，`apps/desktop`）：界面与 Host 系统能力（窗口、对话框、剪贴板、通知、DPAPI 凭据库），通过 stdio JSON-RPC 连接 Core。
- Core（`poietica-core.exe serve`，Bun）：产品事实、SQLite、Journal、outbox、策略、agent 工具与 RPC。
- Runtime（`poietica-runtime.exe`，开发期为同入口的 `runtime` 模式）：承载 omp 引擎、worker 与浏览器 relay，通过 ARP（stdio JSON-RPC 2.0）为 Core 提供会话、模型、设置、工具与交互能力。

Core 必须连接独立的 Runtime 进程，进程内引擎模式已移除。Runtime 崩溃由 `runtime-manager` 退避重启并恢复会话；Core 崩溃由客户端按退避重启，界面在 `core.ready` 后重新拉取状态。
