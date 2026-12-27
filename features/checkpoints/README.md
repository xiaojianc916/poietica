# @poietica/feature-checkpoints

影子 git 对象库的检查点：按工作区把整个工作树拍成树快照，支持按线程与轮次取起止点、两点 diff、按路径恢复与冲突检测。

- 每个工作区一个影子对象库（`<数据根>/checkpoints/<工作区哈希>/`），工作目录是 git 仓库根时通过 `alternates` 借用用户仓库对象并继承 `.git/info/exclude`；快照用 `git add -A` + `write-tree`，元数据追加在 `checkpoints.jsonl`，保留 400 条 / 30 天。
- 超过 2 万个未跟踪文件的快照跳过；超过 8 MiB 的未跟踪文件写入影子仓库排除表，不纳入快照也不在恢复时删除；超过 60 秒的 `index.lock` 在下次快照前清掉。
- 快照、当前态比对与恢复按工作区串行；恢复前先记录当前状态为 `revert` 检查点，再按 `expect` 核对目标路径是否有外部改动，整次冲突拒绝。

子入口：`contract`、`core`、`core-api`、`testing`。

设计见 [ADR-010](../../docs/adr/010-workspaces-checkpoints.md)。
