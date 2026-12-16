# @poietica/feature-platform

平台边界：契约与 Core 诊断入口，以及 nsh 客户端的存储页、关于页。Host 侧系统能力（窗口、原生对话框、剪贴板、通知、打开链接 / 定位 / 回收站）由 `apps/desktop` 的 nsh 原生 API、`poietica-native` 与 `CoreClient` 直接提供。

## 职责

- **契约**：`platformContract` 覆盖 `app.*`、`window.*`、`dialog.*`、`shell.*`、`notify.*`、`log.*`、`storage.*`、`diagnostics.*`。其中 `diagnostics.core` / `diagnostics.setLogLevel` 由 Core 实现（返回 Core 版本、引擎版本、数据根、omp 根、各目录与数据模式，运行时调整日志级别）；其余方法声明 `owner: 'host'`。
- **存储页（`ui-nsh/storage`）**：按数据根统计对话、数据库、附件、工具、日志、内核缓存、浏览器数据等占用，支持清理缓存、浏览器数据与日志并打开数据文件夹。
- **关于页（`ui-nsh/about`）**：版本卡、架构原则、目录明细、诊断信息复制与打开数据文件夹，以及由装配层注入的自动检查更新开关。
- **客户端 Host 能力**：窗口控制、原生文件夹 / 文件 / 保存对话框、回收站、在文件夹中显示、打开 URL 等由 `apps/desktop/src/app.tsx` / `app-data.ts` 调用 nsh 与 `poietica-native` 实现；`CoreClient` 应答 `shell.trashItem` 等少数 Core 反向调用。

## 子入口

| 入口             | 内容                                                                                |
| ---------------- | ----------------------------------------------------------------------------------- |
| `contract`       | 平台方法、通知、`AppInfo`、`StorageUsage`、`CoreDiagnostics`、`FileFilter` 与错误码 |
| `core`           | 两个 `diagnostics.*` 方法，读取 Core 运行时与数据布局                               |
| `ui-nsh/storage` | 存储页与 `StorageSession`                                                           |
| `ui-nsh/about`   | 关于页                                                                              |

## 对外接口

方法按命名空间分组：`app.*`；`window.*`；`dialog.pickFolder` / `pickFiles` / `pickSavePath`；`shell.openExternal` / `openPath` / `showInFolder` / `trashItem`；`notify.show`；`log.write`；`storage.usage` / `clear` / `openDataFolder`；`diagnostics.core` / `setLogLevel`。通知为 `window.maximizedChanged`、`window.closeRequested`、`notify.clicked`。

错误码为 `platform.url_not_allowed`、`platform.path_not_found`、`platform.trash_failed`。

## 边界

platform 位于功能分级最底层，不认识任何具体功能；业务数据与清理策略由各数据的主人定义。存储与清理规则见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
