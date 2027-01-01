# @poietica/domain-review

右坞「审查」面板看工作树，并记录每轮对话的文件改动。

## 职责

- `git.review` / `git.filePatch` 按需读取改动与补丁，`git.status` / `git.branches` / `git.switchBranch` / `git.createBranch`、`git.stage` / `git.unstage`、`git.commit`、`git.push`、`git.watch` / `git.unwatch` 提供 Git 事实与操作；同一份 Git 事实供状态条与分支 chip 使用。
- 回合改动：`review.turnChanges` 从检查点的轮次起止点汇总每轮文件，`review.turnFilePatch` 读起止两棵树取补丁，`review.previewTurnRewind` / `review.applyTurnRewind` 预览并应用撤销（撤销标记存于 SQLite，文件事实只在检查点）。
- 界面（`ui`）：`review-dock.tsx` 右坞审查面板（比较基准、文件树、差异、提交菜单）、`review-session.ts` 会话状态与动作。

## 子入口

| 入口       | 内容                                                                 |
| ---------- | -------------------------------------------------------------------- |
| `contract` | `git.*`、`review.*`；通知 `git.changed`、`review.turnChangesChanged` |
| `core`     | Git 调用与错误翻译、仓库监听、回合改动与撤销                         |
| `ui`       | 审查面板（`review-dock.tsx`）；子入口 `./ui/session`、`./ui/dock`    |

## 对外接口

无跨功能 UI 接口。调用经 `contract` 取类型；RPC 按 `workspaceId` 或 `threadId` 寻址。

## 边界

- 不是仓库时 `git.status` 返回 `isRepo: false`。
- 工作树审查只看本地 Git 状态与检查点，不访问远端代码托管服务。

见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
