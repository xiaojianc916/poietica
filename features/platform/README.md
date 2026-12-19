# @poietica/feature-platform

平台边界：契约与 Core 诊断入口，以及 nsh 客户端的存储页、关于页。Host 侧系统能力（窗口、原生对话框、剪贴板、通知、打开链接 / 定位 / 回收站）由 `apps/desktop` 直接调用 nsh 原生 API 或 `poietica-native` 提供。

## 职责

- **契约**：`platformContract` 只保留仍在使用的 `shell.trashItem`、`storage.*` 与 `diagnostics.core`。`diagnostics.core` 由 Core 实现（返回 Core 版本、引擎版本、数据根、omp 根、各目录与数据模式）；其余方法声明 `owner: 'host'`。
- **存储页（`ui-nsh/storage`）**：按数据根统计对话、数据库、附件、工具、日志、内核缓存、浏览器数据等占用，支持清理缓存、浏览器数据与日志并打开数据文件夹。
- **关于页（`ui-nsh/about`）**：版本卡、架构原则、目录明细、诊断信息复制与打开数据文件夹，以及由装配层注入的自动检查更新开关。
- **客户端 Host 能力**：保存对话框、回收站、资源管理器定位与打开目录使用 `nsh/desktop` 的官方 API；Core 反向调用 `shell.trashItem`，其余宿主应答在 `CoreClient`。

## 子入口

| 入口             | 内容                                                 |
| ---------------- | ---------------------------------------------------- |
| `contract`       | 平台方法、`StorageUsage`、`CoreDiagnostics` 与错误码 |
| `core`           | `diagnostics.core`，读取 Core 运行时与数据布局       |
| `ui-nsh/storage` | 存储页与 `StorageSession`                            |
| `ui-nsh/about`   | 关于页                                               |

## 对外接口

方法按命名空间分组：`shell.trashItem`；`storage.usage` / `clear` / `openDataFolder`；`diagnostics.core`。通知为空。

错误码为 `platform.trash_failed`。

## 边界

platform 位于功能分级最底层，不认识任何具体功能；业务数据与清理策略由各数据的主人定义。存储与清理规则见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
