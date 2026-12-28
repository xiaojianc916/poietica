# @poietica/feature-conversation

Agent 对话主干：线程、提交、时间线、运行控制与交互，统一接到 omp 会话。

## 职责

- **线程**：线程行在 `conversation_threads`（由 threads 模块管理），消息与轮次的事实只在 omp 会话文件中；`threads.*` 覆盖列表、创建、打开、重命名、置顶、归档、删除、分叉、导出与分享。删除线程时，库行与待回收会话文件在同一事务中落账，文件删除失败留待下次启动重试。
- **会话池**：会话按需打开；`threads.open` 在用户开始写这句话时预热，第一次提交也会打开；同线程并发打开只开一次。空闲超过 10 分钟或空闲会话超过 6 个时按最久未用驱逐，运行中或有待答交互的会话不驱逐；模型或引擎设置变化后换代。
- **提交**：`turns.submit` 只做查表级检查，先把提交存入 `conversation_submissions` 并推送，再在后台打开会话交给 omp，因此界面气泡是 Core 已存库的事实。状态为 `pending → started / queued / failed`；失败可 `retry`（号不变）或 `discard`。
- **时间线**：`timeline.subscribe` 返回快照、`epoch`、`seq` 与待显示提交，随后推送 `timeline.ops`；`timeline.page` 可冷读更早历史，不打开会话；`timeline.catchUp` 补发漏批，`timeline.reset` 要求整页重取。
- **AI 发送图片**：`show_image` 校验图片内容（格式与尺寸），把文件导入附件库并挂到线程名下，返回结构化 `details`（附件 id、sha256、名称、MIME、尺寸、说明）；用法与格式约束写在内置技能 `show-image`（`skill://show-image`），工具描述只保留入口与结果约束；时间线在调用位置渲染图片块，点击可进灯箱。`$$IMG<n>$$` 线引用只解析用户附件，与 omp 的编号一致。
- **运行协作**：控件（模型、思考、姿态、计划、目标）、队列（插话 / 排队）、待答交互、斜杠命令、侧边提问、子代理与后台任务各有契约方法；事件路由把引擎事件翻译为通知与 Core 事件。
- **界面（ui）**：入口页、线程页与时间线、输入卡装配、右坞辅助对话与子代理、已归档页、标题菜单、状态条、目标胶囊、回合操作与迷你地图。状态由 `ThreadSession` 订阅通知并在 `core.ready` 后重读恢复。

## 子入口

| 入口       | 内容                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract` | 上述方法与通知；`Thread`、`SubmissionView`、`TimelineSnapshot`、`mediaAssetUrl`                                                                |
| `core`     | 线程与提交装配、会话池接线、时间线 hub、事件路由、`show_image` 工具、迁移与回收                                                                |
| `core-api` | `ConversationServiceToken`、Core 事件（`turnSettled`、`submissionFailed`、`usageSampled` 等）与 outbox topic 常量（`THREAD_REMOVED_TOPIC` 等） |
| `ui`       | 入口页、线程页、时间线组件、子代理面板与辅助对话；子入口 `./ui/model`、`./ui/group`、`./ui/auxiliary`、`./ui/archived`                         |

## 时间线数据流

- `ui/timeline/model.ts`：时间线行模型（`Row`、`rowsFromPage`）与纯换算；`events.ts`：增量事件归约（`applyEvent`、`stateFromPage`、`TranscriptState`）；`thread-session.ts`：订阅、补拉、控件 / 队列 / 交互 / 重试 / 重写 / 分叉等会话状态；视图组件位于同一目录。
- 帧号由 omp 消息身份派生（`packages/engine-omp/src/projector/frame-ids.ts`），实时投影与历史投影保持一致；开着的一轮取实时投影，封口的轮由历史投影决定。

## 对外接口

`ConversationServiceToken` 供 Core 内其它功能建线程、提交一句、取消与读取线程；轮次上下文登记处归 runs（`@poietica/feature-runs/core-api` 的 `TurnContextRegistryToken`），提供方在每次交接时同步交出下一句的上下文。界面入口通过 `ui` 导出并在 `apps/desktop/src/app.tsx` 装配。

错误码包括 `conversation.thread_not_found`、`thread_busy`、`thread_empty`、`interaction_not_found`、`thread_start_failed`，以及提交结局 `submit_dropped`、`submit_cancelled`、`core_restarted`。

## 边界

对话内容以 omp 会话文件为唯一来源，本功能不认识具体模型实现；SQLite 保存线程行、提交行与回收队列，提交行承载即时回显与失败重试所需的请求数据。工作区删除经 `workspaces.removed` outbox 主题触发线程级联；附件引用以 `conversation:thread:<id>` 登记，分叉时复制。架构见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
