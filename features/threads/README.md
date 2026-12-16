# @poietica/feature-threads

线程元数据与侧栏界面：Core 管理线程行、标题与回收队列，nsh 侧导出侧栏与帮助菜单。

## 职责

- **Core**：`ThreadsRepositoryToken` 与 `ThreadsServiceToken`；`ThreadService` 负责线程创建、改名、置顶、归档、删除、分叉与回收队列。表沿用历史 `conversation_threads`（`tablePrefix: 'conversation'`，过渡期保留），消息与轮次的事实只在 omp 会话文件。
- **界面（`ui-nsh`）**：`Sidebar`（线程与项目列表、筛选、上下文菜单、启用数）与 `HelpMenu`（帮助与仓库 / 文档链接）；交互动作由 `apps/desktop/src/app.tsx` 注入。

## 子入口

`core`、`core-api`、`ui-nsh`。
