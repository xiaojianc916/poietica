# @poietica/feature-files

文件浏览与只读预览：Core 提供路径边界、列目录、读取、搜索与监听；nsh 客户端提供文件页、右坞目录树与只读预览、回合改动 diff 预览。

## 职责

- **Core 能力**：`files.list` 列目录（尊重 `.gitignore` 的条目淡显）、`files.read` 读文件、`files.locate` 解析并校验工作区内路径（字面与符号链接两道校验）、`files.search` 过滤、`files.watch` 声明式监听。监听把「当前工作区与有标签开着的工作区」这一全集交给 Core，Core 重启后在 `core.ready` 重发。
- **右坞目录树（`ui-nsh/dock`）**：懒加载目录树、折叠目录、筛选、定位当前文件、全部折叠与刷新；只画当前工作区。
- **文件预览（`ui-nsh/viewer`）**：一个文件一个右坞标签，展示只读代码块（TextView 按扩展名着色），`TurnDiffPanel` 用 `DiffView` 展示回合补丁；支持自动换行与重新读取。
- **文件页（`ui-nsh`）**：整页浏览当前目录与选中文件正文。
- **会话（`ui-nsh/session`）**：`FilesSession` 持有列表、文件内容、回合 diff 与错误状态。

## 子入口

| 入口       | 内容                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `contract` | `files.list` / `files.read` / `files.locate` / `files.search` / `files.watch`，通知 `files.changed`；`imageMimeOf`、`workspaceFileUrl` |
| `core`     | 路径边界（`paths.ts`）、解码（`decode.ts`）、目录 / 读取 / 搜索（`service.ts`）、声明式监听（`watch.ts`）                              |
| `ui-nsh`   | 文件整页；子入口 `./ui-nsh/session`、`./ui-nsh/dock`、`./ui-nsh/viewer`                                                                |

## 边界

文件功能只读：不负责编辑、写入或版本控制；Git 改动与检查点归 review。工作区边界校验在 Core 完成。架构见 [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)。
