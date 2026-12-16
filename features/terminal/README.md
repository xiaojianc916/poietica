# @poietica/feature-terminal

右坞「终端」：在活动工作区运行系统 shell，每终端占右坞标签条一格。

## 职责

- 终端会话由客户端 `TerminalRuntime`（`ui-nsh/runtime`）持有，经 `poietica-native` 的 `LocalPty` 启动 Windows ConPTY 伪终端；shell 依次查找 `pwsh.exe`、`powershell.exe`、系统 `cmd.exe`，并处理环境清洗与工作目录。
- `TerminalDockPanel` 只画标签条与当前 `Terminal` 画面；输出按 16ms 轮询排空，回滚文本、标签与进程随应用存活，切换面板或标签不丢。
- 关闭终端结束对应进程与进程树；已退出条目在下次打开时清理。

## 子入口

| 入口             | 内容                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contract`       | `terminal.*`（open、write、resize、close、list、replay、subscribe、unsubscribe 等）与 `terminal.output` / `terminal.exited` 通知；保留历史宿主接口形状 |
| `ui-nsh`         | 终端面板、标签条、回滚缓冲与 `spawnLocalShell`                                                                                                         |
| `ui-nsh/runtime` | `TerminalRuntime` 与 `TerminalProcess` 适配                                                                                                            |

## 边界

当前终端在 nsh 客户端本地运行，不调用 `terminal.*` RPC；全局会话，不属于某条对话，`cwd` 在打开时固定。
