# @poietica/feature-review

右坞「审查」面板看工作树，侧栏「代码审查」页看 GitHub pull request 与 issue。

## 职责

- `git.review` / `git.filePatch` 按需读取改动与补丁，`git.status` / `git.branches` / `git.switchBranch` / `git.createBranch`、`git.stage` / `git.unstage`、`git.commit`、`git.push`、`git.watch` / `git.unwatch` 提供 Git 事实与操作；同一份 Git 事实供状态条与分支 chip 使用。
- GitHub 侧识别远端 `owner/name`；`github.pullRequests` / `github.issues` 提供列表，正文、评论、检查项按需读取；支持评论、Draft 切换与 merge / squash / rebase；`github.issue` / `github.issueComments` 读取议题详情。
- 回合改动：`review.turnChanges` 从检查点的轮次起止点汇总每轮文件，`review.turnFilePatch` 读起止两棵树取补丁，`review.previewTurnRewind` / `review.applyTurnRewind` 预览并应用撤销（撤销标记存于 SQLite，文件事实只在检查点）。
- 界面（`ui`）：`review-dock.tsx` 右坞审查面板（比较基准、文件树、差异、提交菜单）、`pr-page.tsx` 代码审查页与 PR / 议题三栏页（窄窗折叠右栏、头像）、`review-session.ts` 与 `pr-list.ts` 会话及纯逻辑。

## 子入口

| 入口       | 内容                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------- |
| `contract` | `git.*`、`github.*`、`review.*`；通知 `git.changed`、`review.turnChangesChanged`                          |
| `core`     | Git 调用与错误翻译、GitHub GraphQL + REST 客户端、仓库监听、回合改动与撤销                                |
| `ui`       | 审查面板（`review-dock.tsx`）与代码审查页（`pr-page.tsx`）；子入口 `./ui/session`、`./ui/dock`、`./ui/pr` |

## 对外接口

无跨功能 UI 接口。调用经 `contract` 取类型；除 `github.availability` 外，RPC 按 `workspaceId` 寻址，组合根固定进 `createReviewApi`。

## 边界

- 不是仓库时 `git.status` 返回 `isRepo: false`；远端不在 GitHub 时 `repository` 为 `null`。
- GitHub 凭据读 `GH_TOKEN` / `GITHUB_TOKEN`、`gh auth token`、`git credential fill`；不可用由 `github.availability` 说明。

见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
