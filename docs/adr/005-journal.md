# ADR-005：Thread Journal 与时间线索引

状态：已实施；时间线的独立索引重建未做。

- 对话内容的唯一事实来源是 omp 会话文件；Journal 只存 omp 不知道的产品记录（运行状态迁移、交互、策略裁决、检查点、用量、中断等）与 committed AgentEvent。
- committed 事件按 `(threadId, seq)` 追加写入 SQLite，`seq` 由 Core 签发，瞬态事件不落库。快照由 `ThreadReducer` 折叠 Journal 或索引产生，Core 与界面共用同一 fold。
- 冷读优先折叠 Journal 快照；Journal 为空、覆盖不足或追不上水位时回退 omp 会话文件。旧线程第一次冷读且 Journal 为空时从 omp 会话文件逐页回填 committed 事件。
- 标题的事实是 omp 会话名；`threads.title` / `title_source` 是可重建索引，改名先写 omp，再由 `sessionTitle` 事件回写。
- 体积约束：运行中的工具帧只保留调用记录，终态为 `item.completed`；`inputPending` 预览与同一 item 的后续更新不落库。单条事件超过 64 KiB 的工具帧外置到 `core/journal-blobs/<sha 前两位>/<sha>.json`，行内保留引用与预览，缺失时降级为错误帧。`journal_meta.compaction_version` 控制一次性、幂等的存量压缩：同一 item 只留一条调用记录，其余折成身份帧，受影响分段重算字节数与校验和。
- Journal 由事件表与分段表组成（迁移 v2 增加 `journal_segments`，段满 1000 条或 2 MiB 封段并写 SHA-256）；启动对账核对段起止序号、事件数、字节数与校验和，不符的段标记 `corrupt` 并只读隔离告警。分段账本与校验按字节统计（`LENGTH(CAST(payload AS BLOB))`）。

待决：Journal 保留期限、独立时间线索引重建、压缩后 VACUUM 见 `docs/refactor-log.md`。
