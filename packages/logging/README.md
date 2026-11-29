# @poietica/logging

结构化日志（L2）：记录器、可插拔 sink、脱敏与 JSONL 文件落盘。

## 级别语义

| 级别    | 用来记什么                                                       | 生产环境 |
| ------- | ---------------------------------------------------------------- | -------- |
| `debug` | 协议帧、流式 chunk、逐条工具增量等高频诊断；不写用户内容/正文    | 不落盘   |
| `info`  | 进程与会话生命周期、权限结果、一次性初始化                       | 落盘     |
| `warn`  | 可恢复异常（单个 handler/监听器失败、单次请求失败、可重试的 IO） | 落盘     |
| `error` | 崩溃、握手失败、鉴权丢失、数据只读、不可恢复的数据丢失           | 落盘     |

高频诊断只记结构摘要：RPC 帧记 `method/rpcId/耗时`（原始 params 只在本地 `tracePayloads` 开关下记录），
流式 chunk 记种类与长度，工具增量记 `toolName/toolCallId/状态`；默认不把正文、参数、结果写进日志。

打包版由 Host 把日志级别钳到 `info`（`features/preferences` 的 `syncLogLevel`），所以 `debug`
不会进入生产日志文件；UI 侧也按同一口径在打包版丢弃 `debug`。

## 记录 schema

每行一条 JSON。固定字段（有值才出现）：

```json
{
  "ts": 1764374400000,
  "level": "info",
  "event": "session.opened",
  "proc": "core",
  "module": "threads",
  "scope": "rpc",
  "traceId": "<threadId>",
  "sessionId": "<omp session id>",
  "turnId": "turn-3",
  "toolCallId": "<tool call id>",
  "durationMs": 12,
  "status": "completed",
  "msg": "human readable phrase",
  "…业务字段平铺在后面"
}
```

- `ts` / `level` / `msg` 不可被 data 覆盖；其余关联字段从绑定或 data 提升到顶层。
- `traceId` 约定为 `threadId`（Core、runtime、engine、UI 用同一个号串起来）；`sessionId` 是 omp 会话号；
  `toolCallId` 是工具调用号；`turnId` 是 `turnId(ordinal)`。
- `event` 是稳定的点分小写名，供 jq / 日志查看器定位。现有核心事件：
  `host.starting` / `host.ready` / `host.quitting` / `host.exited`、`core.starting` / `core.ready` /
  `core.exited` / `core.crashed`、`runtime.starting` / `runtime.ready` / `runtime.exited`、
  `session.opened` / `session.closed`、`turn.completed` / `turn.failed`、`policy.decided`、
  `rpc.frame` / `rpc.completed`、`tool.started` / `tool.updated` / `tool.completed`、`stream.delta`。
- 错误请直接传 Error 对象：`logger.error('msg', { error })`（不要 `String(error)`），
  `redactSecrets` 才会保留 `code/type/context/cause` 链。

## 关键导出

- `createLogger`：级别过滤、`enabled(level)`、`child` 绑定与多 sink。
- Sink：
  - `dailyJsonlFileSink({ prefix })`：应用默认。`<prefix>-YYYY-MM-DD.jsonl`（本机本地日历日），
    批量落盘、error 当场落盘，启动后延迟 60 秒清理本前缀族里超过 7 天的文件。
  - `jsonlFileSink({ file })`：按大小轮换（5 MB × 3），留给需要按大小封顶的场景。
  - `consoleSink`：开发版控制台；`stderrJsonSink`：探针等短命进程。
- `redactSecrets`：键名 + 值级脱敏（URL origin、查询串、Bearer/API key/JWT 形状、用户主目录 → `~`），
  处理循环引用、超长字符串与 Error cause 链。
- `localLogDate` / `logDateOfName` / `isDailyLogFile`：日志文件名与保留窗口的日期口径。

## 脱敏边界

不写完整 prompt、消息正文、工具输入输出、文件内容、终端输出、凭据值、内部服务地址。
URL 类字段只留 `scheme://host`；任意字符串里的地址缩到 origin；主目录替换为 `~`。
Error 序列化保留 `name/message/code/type/stack/context/data` 与递归 `cause`，同样经过脱敏。

## 约束

Sink 的 `write` 不得抛错，并负责脱敏；Host、Core、Runtime 各写自己的日志文件（Runtime 前缀带 pid，
避免多个 worker 交错）。数据归属见 [架构文档 §7](../../docs/ARCHITECTURE.md#7-数据与存储)。
