# @poietica/runtime-kernel

Runtime Worker 的通用外壳：在 stdio 传输上建立 `RpcPeer`，处理 ARP 握手（`runtime.hello` / `runtime.ping` / `runtime.shutdown`）、方法查表与关停。具体会话、模型、工具与策略方法由 Worker 通过 `handlers` 注入，能力表写进 hello 结果。本包不 import 任何引擎类型。

见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) 与 [ADR-007](../../docs/adr/007-runtime.md)。
