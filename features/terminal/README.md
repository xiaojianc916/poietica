# @poietica/feature-terminal

右坞「终端」：在活动工作区运行系统 shell，每终端占右坞标签条一格。

## 职责

- 终端会话由客户端 `TerminalRuntime`（`ui/runtime`）持有，经 `poietica-native` 的 `LocalPty` 启动 Windows ConPTY 伪终端；shell 依次查找 `pwsh.exe`、`powershell.exe`、系统 `cmd.exe`，并处理环境清洗与工作目录。
- 标签标题由当前打开的终端顺序派生：只有一条时为「终端」，多条时为「终端 1」「终端 2」……；内部 id 使用递增序号保持身份稳定。程序通过 OSC 设置的标题经 `onTitleChange` 记入标签提示。
- `TerminalDockPanel` 为每个标签挂载独立的 `Terminal` 画面并保持常驻，切换标签或右坞面板只隐藏，不重建回滚、备用屏与光标；输出按 16ms 轮询排空，历史缓冲只在该面板重新挂载时回放。PTY 等 `Terminal` 首次布局报告真实网格后再启动，写入前仍未启动则按默认网格兜底。
- `Terminal` 使用主题的 `terminal-*` 令牌调色板；新建、切换标签或终端面板重新可见时调用 `focus()` 聚焦当前终端。
- 关闭终端结束对应进程与进程树；最后一条终端关闭时让出终端面板，键盘命令与标签 × 共用同一关闭路径。

## 子入口

| 入口         | 内容                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contract`   | `terminal.*`（open、write、resize、close、list、replay、subscribe、unsubscribe 等）与 `terminal.output` / `terminal.exited` 通知；保留历史宿主接口形状 |
| `ui`         | 终端面板、标签模型、回滚缓冲与 `spawnLocalShell`                                                                                                       |
| `ui/runtime` | `TerminalRuntime` 与 `TerminalProcess` 适配                                                                                                            |

## 边界

当前终端在 nsh 客户端本地运行，不调用 `terminal.*` RPC；全局会话，不属于某条对话，`cwd` 在打开时固定。
