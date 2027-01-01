# ADR-010：工作区、影子 Checkpoint 与写租约

状态：已实施；逐文件三方合并界面与裁剪后对象回收未做。

- 每个工作区在应用数据目录有一个影子 git 对象库（`checkpoints/<工作区路径 sha1 前 20 位>/`），以用户工作目录为 work-tree，不改用户的 `.git`、分支与 stash。工作目录是 git 仓库根时通过 `objects/info/alternates` 借用用户仓库对象、复制 `.git/info/exclude`，影子库关闭自动 gc（`gc.auto=0`）。快照是 `git add -A` 加 `write-tree` 得到的树，不建提交；元数据追加到影子库 `checkpoints.jsonl`（`id`、`tree`、`at`、`reason`、`threadId`、`turn`、`startId`），保留 400 条且 30 天，日志达到上限时原子重写裁剪。超过 2 万个未跟踪文件的快照跳过并返回空；超过 8 MiB 的未跟踪文件追加进影子库 `info/exclude`，不进入快照也不在恢复时删除；工作区 `.git` 与落在工作区内的数据目录不进入快照。
- 检查点按轮次成对：提交前（拿到写租约后）打 `turn_start`；每个 `run.completed` 打 `turn_end` 并记录 `startId`，轮次收尾兜底处理取消等未发 `run.completed` 的轮。排队续轮没有自己的开始快照时沿用上一轮结束快照作为起点。不再打步骤级检查点。`checkpoint.created` Journal 事件（`reason` 取 `turn_start` / `turn_end` / `manual` / `revert`，`turn_end` 带 `turn`）统一由调度器写入。
- 所有快照、当前态比对与恢复按工作区串行；单条 git 命令 30 秒超时，每次 `add` 前把超过 60 秒的 `index.lock` 当作被杀掉的 git 遗留并删除；git 调用固定关闭 `core.autocrlf` / `core.safecrlf` / `core.quotepath`，使用 `GIT_LITERAL_PATHSPECS=1`。
- 恢复按显式路径执行：先在影子索引里拍下当前状态（不记日志），并追加一条 `reason=revert` 日志记录作为可撤销的恢复前快照；当前树与 `expect`（轮次结束检查点）比对，目标路径有外部改动时整次拒绝（`checkpoints.conflict`）；否则按路径从目标树恢复，目标树里不存在而当前树里存在的路径删除，忽略文件与大文件保持原样。review 的回合改动与撤销只读检查点，不再维护工具级文件账本。
- 每个工作区一个内存写租约（`WriteLeaseService`，默认 TTL 60 秒，当前无续租）：同一时刻只允许一个线程持有，同线程重入，过期自动释放；轮次收口、提交失败或线程删除时释放。另一条线程抢同一本地工作区会收到 `workspaces.write_busy`。
- 工作树：对话可在第一条消息前请求工作树；交付前在源仓库 `.agents/worktrees/<分支>` 创建自忽略目录与分支，检出提交由 `rev-parse` 固定并禁用 clean / smudge / process 过滤器；创建失败保留请求，可改名重试或撤回后在源工作区继续；工作树目录缺失时消息等待恢复或回到源工作区；归档或删除对话时仅对干净且无未归档线程引用的自有工作树执行非 force 移除，分支保留。工作区模块不再提供手动隔离副本、补丁交付与丢弃入口。
- 数据迁移：为保留已有线程与工作区记录，`workspaces` 与 `conversation` 追加 v2 增量迁移补齐工作树字段，未改写已执行的 `init`。
- 未做：逐文件三方合并界面；日志裁剪只删索引记录，git 对象不主动回收。
