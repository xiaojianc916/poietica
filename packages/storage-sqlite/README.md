# @poietica/storage-sqlite

SQLite 存储层（L2）：基于 `bun:sqlite` 的模块化连接、迁移与表前缀守卫。

## 关键导出

- `openDatabase`：WAL 与外键；`forModule(moduleId)` 提供受限视图
- `ModuleDatabase`：`prepare`、`exec`、`transaction`，首次使用即校验表前缀
- `runMigrations`：版本须从 1 连续；`DataTooNewError` 表示数据库来自更新版本
- `tablePrefix`、`assertOwnTables`：拒绝越界表名及 `ATTACH`、`PRAGMA`、`VACUUM`
- `backupDatabase` / `discardBackup`：迁移前备份与清理

## 约束

模块只经 `forModule` 访问数据库，`raw` 仅供内核；迁移版本须从 1 连续递增，已发版迁移不可改写，schema 变更追加前向迁移（ADR-004）；已发布 schema 快照位于 `apps/core/schema/released/`。

数据归属见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
