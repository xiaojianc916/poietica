# ADR-010：工作区、影子 Checkpoint 与写租约

状态：已实施；保留策略与逐文件三方合并未做。

- 每个工作区在应用数据目录有一个影子裸 git 仓库（`checkpoints/`），以用户工作目录为 work-tree，不改用户的 `.git`、分支与 stash。每轮开始与结束、每个模型步骤结束各打一个检查点，写入 `checkpoint.created` Journal 事件（`step` 带 `stepId`）。
- 恢复按显式路径执行：恢复前用 `git status --porcelain` 检测检查点后的手动改动，冲突整次拒绝；恢复本身再打一个 `revert` 检查点。review 撤销优先走起止检查点，通过 `diffPaths` 找出这一轮改过的路径，恢复时带 `expect` 做三方核对；新建文件在恢复时删除，`shell` 与脚本写入也进入撤销范围。
- 每个工作区一个内存写租约（`WriteLeaseService`，默认 TTL 60 秒，当前无续租）：同一时刻只允许一个线程持有，同线程重入，过期自动释放；轮次收口、提交失败或线程删除时释放。另一条线程抢同一本地工作区会收到 `workspaces.write_busy`。
- 隔离工作区：`workspaces.createIsolated` 从本地工作区建 git worktree（`worktrees/`），`workspaces.deliver` 把相对基线的补丁用 `git apply --3way` 应用到主工作区，`discard` / `remove` 回收 worktree 与分支。启动对账回收孤儿 worktree；目录缺失只统计并由界面提示。
- 未做：大文件与二进制阈值、排除规则、检查点保留策略与 `git gc`、逐文件三方合并界面。
