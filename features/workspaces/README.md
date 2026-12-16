# @poietica/feature-workspaces

工作区登记：把磁盘上的项目目录收进侧栏，维护「当前项目」并作为对话的归属；支持隔离副本的创建、交付与丢弃。

## 职责

- **登记**：`workspaces.add` 只接受存在的目录，解析为绝对路径后按归一化 `path_key`（统一小写、去末尾分隔符）去重；同一目录再次添加只更新最近打开时间并返回已有记录。名称默认取路径末段。
- **排序与状态**：`workspaces.list` 按 `last_opened_at` 倒序；每次读取实时检查目录存在性，缺失条目保留并显示为失效。`touch` 只更新最近打开时间，不发通知。
- **移除**：`workspaces.remove` 只删除登记，不删除磁盘目录；删行同事务写入 `workspaces.removed` outbox（幂等键为工作区 id），conversation / automations / files / review 等消费者清账。
- **隔离副本**：`workspaces.createIsolated` 从本地工作区建 git worktree（`worktrees/`），`workspaces.deliver` 以三方合并把补丁应用到主仓库，`workspaces.discard` 回收 worktree 与分支（ADR-010）；`ui-nsh/commands` 封装三项流程。
- **添加入口**：`ui-nsh/workspace-dialog.tsx` 输入项目绝对路径（nsh Picker 没有目录选择），由 Core 校验存在与去重；名单与当前项由 `apps/desktop/src/app-data.ts` 持有。

## 子入口

| 入口              | 内容                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `contract`        | `workspaces.list/add/createIsolated/deliver/discard/rename/remove/touch`、`workspaces.changed`、`Workspace` 与错误码 |
| `core`            | 路径校验与归一化、SQLite 仓库、目录存在性检查、隔离副本、写租约、outbox 入队                                         |
| `core-api`        | `WorkspacesServiceToken`、`WriteLeaseServiceToken`、`WORKSPACE_REMOVED_TOPIC` 与事件载荷                             |
| `ui-nsh`          | 添加项目对话框                                                                                                       |
| `ui-nsh/commands` | 隔离副本创建 / 交付 / 丢弃的界面流程                                                                                 |

## 对外接口

`WorkspacesServiceToken` 面向 Core：`get` 返回记录或 `null`，`requireUsable` 在目录缺失时抛 `workspaces.directory_missing`，`list` 按最近打开排序。`WriteLeaseServiceToken` 提供每个工作区一个内存写租约（默认 60 秒）。

错误码为 `workspaces.not_found`、`workspaces.not_a_directory`、`workspaces.directory_missing`、`workspaces.write_busy`。

## 边界

工作区是「项目目录的登记」，不是文件浏览或版本控制：文件树与读取归 files，git 事实归 review。工作区删除后的线程清理由 conversation 响应 `workspaces.removed` outbox 完成。架构见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
