# @poietica/feature-runs

提交记录、会话池与轮次上下文（Core）：接管 `conversation_submissions` 表与会话生命周期，向 conversation 提供提交、回合与冷读基础设施。

- **提交**：`SubmissionsRepositoryToken`、`SubmissionServiceToken`；表名沿用历史 `conversation_submissions`（`tablePrefix: 'conversation'`）。
- **会话池**：`SessionPoolFactoryToken` / `SessionPool` 按需打开 omp 会话，空闲超过 10 分钟或超过 6 个空闲会话时按最久未用驱逐，运行中或有待答交互的会话不驱逐。
- **轮次与冷读**：`TurnServiceToken`（Journal 冷读、轮次页、从 Journal 回填事件）与 `TurnContextRegistryToken`（其它功能在交接前向下一句登记上下文）。
- **启动对账**：`reconcileInterruptedRuns` 为只有 `run.started` 没有终态的线程补 `run.completed { outcome: 'interrupted' }`（ADR-011）。

子入口：`core`、`core-api`。
