# @poietica/stream-kit

通用流原语（ADR-006）：`StreamChannel<T>` 提供快照位置、`epoch/seq` 编号、默认 16ms 合批、环形缓冲（默认 2000 条 / 800 万字符）、补发与批内合并；序号断档且环形缓冲容纳不下时返回 `complete: false`，由客户端重取快照。

时间线的 `TimelineChannel` 与 conversation 的侧边提问 `SideTopicHub` 使用这套语义；终端与浏览器状态在 nsh 客户端本地运行，不经过它。
