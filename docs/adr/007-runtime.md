# ADR-007：omp Runtime 外置与 ARP

状态：已实施；工作树路由未接。

- Core 与 Runtime Worker 之间使用 ARP（stdio JSON-RPC 2.0，`packages/runtime-protocol/src/arp.ts`，当前版本 3）。ARP 只为进程边界存在（故障隔离与沙箱），方法形状贴着 omp 会话 API，不做引擎抽象。
- Core 通过 `packages/runtime-manager` 的 `ArpEngine` 拉起独立 Runtime 进程（打包版为 `poietica-runtime.exe`，开发期由 Bun 以 `runtime` 模式启动同一入口）。`packages/runtime-kernel` 是通用 Worker 外壳，负责传输、握手、方法查表与关停，不 import 引擎类型；`packages/engine-omp/src/arp` 把会话、模型、设置、工具与交互调用映射到 `AgentEngine`。
- 方向：Core 是客户端，Runtime Worker 是服务端；Worker 可反向请求策略裁决、审批与提问、产品工具执行与模型登录。握手版本不一致就重启 Worker；Runtime 崩溃按退避重启并恢复会话。
- Runtime Worker 启动时由 `packages/sandbox-win` 放入 Job Object（见 ADR-008），关闭 Job 即结束进程树。
- 未知事件不丢弃，以 notice 类事件透传原始内容并进入升级变更报告。
- 待做：Core 当前只启动一个 Worker，按工作树路由 Worker 尚未接入。
