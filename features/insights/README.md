# @poietica/feature-insights

用量统计与审计查询，会话与工作区事实之上的只读层。子入口：`contract`（usage / audit）、`core`（两个 Core 模块）、`ui`（用量页与会话）。Insights 单向依赖 Conversation 的公开查询服务，Conversation 不反向依赖 Insights。
