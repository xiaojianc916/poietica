# ADR-011：Outbox、幂等、持久任务与启动对账

状态：部分被 ADR-016 取代：`kernel_jobs`、`kernel_workflows`、`kernel_idempotency` 与 job/workflow 分发已删除，`kernel_outbox` 与启动对账继续实施。

- 业务写入与 `kernel_outbox` 记录在同一事务提交；分发器至少一次投递，同一 topic 可注册多个 handler，按注册顺序串行执行，全部成功才完成记录，失败按退避重试。消费者使用幂等键去重。
- 外部副作用必须带幂等键；outbox 记录用 `(topic, idempotency_key)` 唯一约束去重，不再另设通用幂等表（ADR-016）。
- 需要延迟执行或重试的事实进入 outbox，由 topic 注册的 handler 串行处理，不保留独立的持久任务与多步流程设施（ADR-016）。
- 启动对账覆盖：中断的 Run 补 `run.completed { outcome: 'interrupted' }`、孤儿 worktree 回收、未确认 outbox 重投、未完成流程续跑、Journal 分段完整性核对（`journal_segments` 的校验和、字节数与起止序号，`corrupt` 段只读隔离并告警）。
- 写租约是内存状态，Core 重启后自然消失。进程内事件只用于可丢的刷新通知；跨模块事实走 outbox。
