# ADR-015：重构中的数据与线协议兼容

## 决定

- 机械迁移不改线协议：Core Module ID、Contract ID、RPC 方法名、表名、索引、设置键与 Outbox topic 保持不变。
- 有意的协议变化单独提交并同时更新快照：`PROTOCOL_VERSION` 108（`core.ready` 增加 `dataMode` 与 `containment`）、ARP 版本 4（`session.call` 控制方法返回权威快照）。
- 用户数据目录不随源码目录变化：`nsh.json` 的 `id` 与数据根保持 `%APPDATA%\Poietica`。
- 发布形态：OTA 只更新 TSX；Core 与原生文件变化走完整安装包，Desktop 在 `core.ready` 做协议硬门禁。

## 门禁

- 每个迁移提交必须通过 `bun run typecheck`、`bun run lint`（含 depcruise、装配清单、契约快照）、`bun test` 与 `bun run check:nsh`。
- 契约形状变化必须提升 `PROTOCOL_VERSION` 并运行 `bun run protocol:snapshot`；ARP 形状变化必须提升 `ARP_VERSION`。
