# @poietica/runtime-manager

Core 侧 Runtime 连接层：`ArpEngine` 实现 `AgentEngine`，通过 `RuntimeProcess` 拉起独立 Runtime 子进程（打包版 `poietica-runtime.exe`，开发期同一入口的 `runtime` 模式），建立 stdio 传输与 ARP 握手，转发请求与反向请求，管理停止、意外退出状态、退避重启与 Job Object 沙箱。进程内不再 import `engine-omp`。

见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) 与 [ADR-007](../../docs/adr/007-runtime.md)。
