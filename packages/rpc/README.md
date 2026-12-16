# @poietica/rpc

JSON-RPC 2.0 传输层：Core 与客户端之间的 stdio 通信，以及 Core 与 Runtime 之间的 ARP，共用同一套分帧、请求生命周期与错误折返。

## 职责

- Core → 客户端：每帧以 `\x1e` 开头，信封与载荷之间用 `\x1f` 分隔，以 `\n` 结尾；客户端只按 `\x1e`/`\x1f` 拆分信封与载荷，再分别解析。
- 客户端 → Core：每行一条完整 JSON 消息。
- `RpcPeer` 管理请求号、超时、取消与关闭；`Router` 按契约校验参数；`createTypedClient` 校验结果；`./stdio` 提供 stdio 传输与子进程传输。

## 关键导出

- `encodeFrame` / `encodeLine` / `decodeMessage`、`FrameDecoder`、`RawJson` / `jsonValue`。
- `RpcPeer`、`Router`、`createTypedClient`、`Transport`、`RpcMeta`。
- `./stdio`：`createStdioTransport` 与 `createChildProcessTransport`。
- `./testing`：`transportPair`，真实编解码的内存传输。

## 边界

本包不定义业务契约与错误码。跨帧传递的 Core 载荷须经 `jsonValue()` 取值。

详见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
