# ADR-002：产品模型与事实归属

状态：已实施。

产品拥有 thread、工作区、操作、产品事件与时间线索引；omp 拥有运行时行为与会话正文。对话内容的唯一事实来源是 omp 会话文件，派生投影不作为独立事实。

- `packages/runtime/src/model` 定义 AgentEvent 信封、事件目录与唯一 `ThreadReducer`；Core 快照与界面副本共用同一 fold。
- `engine-omp` 的实时投影与历史投影都产出 AgentEvent，帧号由 omp 消息身份派生（`packages/engine-omp/src/projector/frame-ids.ts`），两条路径保持一致；开着的一轮由实时投影提供，封口的轮由历史投影决定。
- 工具载荷按工具名收口在 `packages/runtime/src/omp-types`（`OmpToolInput` / `OmpToolDetails`），未识别工具使用 generic 兜底。
- Core 模块不接触完整引擎对象，只拿 `ctx.agentRuntime` 的按能力分组门面。
