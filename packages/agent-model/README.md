# @poietica/agent-model

时间线领域模型：Core 与 nsh 客户端共用同一套 AgentEvent 信封、时间线帧与交互词表、`ThreadReducer` 状态归约与 zod schema，以及从 `@poietica/omp-types` 转出的工具载荷类型。

- 这是 Poietica 自有的词表。`src/model`、`src/ops`、`src/contract` 最初分叉自 MoonshotAI/kimi-code 的 `@moonshot-ai/transcript` 0.0.2（tag `@moonshot-ai/kimi-code@0.41.0`，commit `95478e8c7ba248fd2470d5bb151555ec7fedd19d`，MIT 许可，见 LICENSE），上游不再同步。词表缺什么就在这里加，不在消费侧用断言或 schema 手术补。
- 线上形状由 `packages/protocol` 的契约快照（`bun run protocol:snapshot`）把关，改 schema 即改协议。
- 关键导出：`AgentEvent` / `agentEventSchema`、`TranscriptFrame`、`TranscriptInteraction`、`applyOperation` / `EMPTY_AGENT_STATE`、`materialize`、`committedOnly`，以及 `src/timeline.ts` 的分页合并 API（`prependOlder` 是唯一实现）。
