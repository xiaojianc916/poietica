# @poietica/feature-journal

Thread Journal（ADR-005）：只存 omp 不知道的产品记录，按 `(threadId, agentId, seq)` 追加 committed AgentEvent，并按分段记录校验信息。

- 表：`journal_events`、`journal_segments`、`journal_meta`（与领域状态同库同事务，迁移 3 版）。
- 服务（core-api）：`JournalServiceToken`，提供 `append` / `appendAndStamp` / `read` / `readTyped` / `latestSeq` / `integrity` 等；超过 64 KiB 的工具帧外置到 `core/journal-blobs/<sha 前两位>/<sha>.json`，启动后执行幂等存量压缩与孤儿 blob 清扫（只读模式跳过）。
- 写入点在 conversation 的 EventRouter，广播前先落库；读取与时间线快照由 conversation / engine-omp 结合 Journal 与会话文件提供（独立索引重建见 ADR-005 待决）。

子入口：`core`、`core-api`。
