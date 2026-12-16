# @poietica/feature-timeline

时间线增量通道与事件路由（Core）：每 `(threadId, agentId)` 一条内存 `StreamChannel`，epoch 跨进程不重复，支持增量补发与重置。

- 服务：`TimelineServiceToken`（`TimelineHub`：`push` / `reset` / `position` / `catchUp` / `resetAdvanced` / `dropHistory` / `disposeThread`）与 `EventRouterFactoryToken`。
- conversation 的 `timeline.*` 方法通过 `TimelineHub` 订阅、补拉与冷读，并把 hub 的增量与重置转为 `timeline.events` / `timeline.reset` 通知；侧边提问的增量由 conversation 的 `SideTopicHub` 另行处理。
- 历史页仍由 conversation 结合 Journal 与会话文件提供；本模块负责增量广播与事件路由。

子入口：`core`、`core-api`。设计见 [ADR-006](../../docs/adr/006-stream.md)。
