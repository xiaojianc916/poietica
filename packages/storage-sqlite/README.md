# @poietica/storage-sqlite

SQLite 存储层（L2）：基于 `bun:sqlite` 的模块化连接、迁移与表前缀守卫。

## 关键导出

- `openDatabase`：WAL 与外键；`forModule(moduleId)` 提供受限视图
- `ModuleDatabase`：`prepare`、`exec`、`transaction`，首次使用即校验表前缀
- `runMigrations`：版本须从 1 连续；`DataTooNewError` 表示数据库来自更新版本
- `tablePrefix`、`assertOwnTables`：拒绝越界表名及 `ATTACH`、`PRAGMA`、`VACUUM`
- `backupDatabase` / `discardBackup`：迁移前备份与清理

## 约束

模块只经 `forModule` 访问数据库，`raw` 仅供内核；每个模块只保留一条 `init` 迁移描述当前 schema，结构变化直接改写 `init` 并重建本地库，迁移指纹核对用于发现结构漂移（ADR-004）。

数据归属见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
