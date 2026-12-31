# ADR-006：流原语与主题路由

状态：已实施（时间线与侧边提问）。终端与浏览器状态在 nsh 客户端本地运行，不跨进程流式传输。

- `packages/foundation/src/stream.ts` 提供 `StreamChannel<T>`：快照 + 增量 + `epoch` + `seq` + 补齐 + 合批 + 环形缓冲 + coalesce。需要补齐语义的流统一使用它。
- 时间线主题为 `(threadId, agentId)`：`timeline.subscribe` 返回快照、epoch、seq 与待显示提交，`timeline.ops` 推送增量，`timeline.catchUp` 补发漏批；缺号无法补齐时整页重取，`timeline.reset` 要求重置。
- 侧边提问使用 `SideTopicHub`，每个 `(threadId, topicId)` 一个 `StreamChannel`，增量通知带 `epoch/seq`；增量没有补发入口，重连后整读 `side.list`。
- 时间线通道的 epoch 起点随机递增，保证不同代 Core 的 epoch 不重复；通道从未发过增量时不随会话重开换代，避免无意义的整页重读。Core 重启后界面在 `core.ready` 重新订阅。
- 普通通知不具备补齐能力，只用于可丢的刷新提示；需要可靠恢复的状态使用快照重读或 outbox / 启动对账。
