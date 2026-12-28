# Poietica

**本地 AI agent 桌面应用（Windows）**，内置 [Oh My Pi](https://github.com/can1357/oh-my-pi)（omp）引擎，开箱即用。omp 随包发布（版本锁在根 `package.json` 的 catalog 与 overrides）、数据只落在应用自己的数据根，与用户机器上的全局 omp 完全隔离。

[![CI](https://github.com/xiaojianc916/poietica/actions/workflows/ci.yml/badge.svg)](https://github.com/xiaojianc916/poietica/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE)

---

## 特性

- **对话主线**：线程列表、时间线、输入框（模型 / 思考档位 / 批准方式）、插话与排队、计划与目标模式、审批与提问、分支、导出与归档。
- **本地能力**：内置终端（ConPTY）、内置浏览器面板（WebView，支持元素拾取）、复用系统 Python 或按需安装、定时任务、智能界面卡片。
- **扩展与管理**：技能 / 插件 / MCP、GitHub 代码审查与 PR、用量统计、存储占用与诊断。
- **隔离与安全**：omp 数据只落在 `%APPDATA%\Poietica\` 数据根，不读全局 `~/.omp`，不读取其它工具的凭据变量；凭据由 DPAPI 加密保存，工具调用经宿主策略裁决。

## 安装

从 [Releases](https://github.com/xiaojianc916/poietica/releases) 下载 Windows 安装包并运行。

## 架构速览

三个进程：**客户端**（`apps/desktop`，nsh 原生应用，TSX + Rust 扩展 `poietica-native`）、**Core**（`apps/core`，AOT 可执行文件 `poietica.exe serve`，持有产品事实与 SQLite）、**Runtime**（同一 `poietica.exe` 的 `runtime` 模式，承载 omp 引擎）。客户端与 Core 走 stdio JSON-RPC 2.0；Core 与 Runtime 走 ARP（stdio JSON-RPC 2.0）。`packages/core-kernel` 装配 Core 模块，`apps/*` 只做组装。

五条结构性约束：

1. **一个功能只在一个地方**：增删功能 = 增删 `features/<x>/` 目录，装配清单由 `bun run assembly:contracts` / `bun run assembly:core` 生成。
2. **内核与外壳不认识功能**：`core-kernel`、`design-system`、`workbench` 不依赖具体功能包。
3. **业务不认识 omp**：只有 `packages/engine-omp` 能 import `@oh-my-pi/*`，业务只认 `@poietica/runtime-protocol`。
4. **边界由工具链强制**：tsconfig 运行时预设、bun isolated linker 与 dependency-cruiser 共同约束分层与子入口。
5. **每份事实只存一处**：对话正文只在 omp 会话文件，其余数据各有唯一主人。

分层（只能依赖更低层）：

```
L5  protocol · workbench · apps/core · apps/desktop
L4  features/*（垂直功能包）
L3  core-kernel · design-system · engine-omp · engine-testkit · runtime-manager
L2  runtime-layout · runtime-kernel · process-kit · fs-kit · logging · storage-sqlite · git · test-kit · sandbox-win
L1  contract-kit · rpc · agent-model · omp-types · runtime-protocol · stream-kit · diff · product-model · platform-kit
L0  foundation
```

## 目录结构

```
apps/core              Core 入口、装配与构建脚本
apps/desktop           nsh 客户端（App.tsx、theme.json、assets/、src/、Rust 扩展 ext/poietica-native）
features/<id>          垂直功能切片：contract / core-api / core / ui 子入口
packages/*             平台包（内核、引擎端口、契约工具、设计系统……）
tooling/               tsconfig 预设、depcruise 规则、脚手架、发布脚本、自定义检查
config/                内置只读默认配置
docs/                  架构、ADR、设计规范、omp SDK 参考、重构日志
```

功能包在 `src/` 下按子入口拆分，子入口用 `package.json` 的 `exports` 暴露；装配清单 `*.generated.ts` 由 `bun run assembly:contracts` / `bun run assembly:core` 生成。

## 开发

需要 **Bun 1.5.0+**（`packageManager` 锁定，`bun check` 做类型检查）。桌面端开发与测试还需要 nsh CLI（默认位于 `%LOCALAPPDATA%\nsh\nsh\bin\nsh.exe`，可用 `NSH_BIN` 覆盖）；发布打包还需要 Inno Setup 7（`winget install --id JRSoftware.InnoSetup.7 -e`）生成 Windows 安装器。CI 跑在 `windows-latest`。

```bash
bun install
bun run dev          # 构建 Core 并启动 nsh 桌面端
```

| 命令                                                     | 作用                                                      |
| -------------------------------------------------------- | --------------------------------------------------------- |
| `bun run all`                                            | 提交前主检查：typecheck + format:check + lint + test      |
| `bun test <路径>`                                        | 只运行部分测试                                            |
| `bun run format`                                         | bun fmt 自动格式化（检查用 `bun run format:check`）       |
| `bun run refs`                                           | 按 package.json 依赖同步 tsconfig references              |
| `bun run protocol:snapshot`                              | 契约形状变化后更新协议快照                                |
| `bun run core:build` / `core:probe` / `core:verify-dist` | 构建 Core / Runtime、进程级隔离自检、校验产物             |
| `bun run desktop:build` / `desktop:package`              | 构建 nsh 客户端 / 用 nsh package 打包                     |
| `bun run release`                                        | 发布：构建、签名清单与 OTA 包并上传 GitHub Release        |
| `bun run nsh:test`                                       | 运行 `apps/desktop` 的 nsh 界面测试（`--target windows`） |
| `bun run nsh check apps/desktop`                         | nsh 类型检查                                              |
| `bun run new:package` / `new:feature`                    | 创建包或功能的唯一入口                                    |
| `bun run version:set <x.y.z>`                            | 同步版本号并递增 `nsh.json` 构建号                        |
| `bun run schema:snapshot`                                | 发布时写入已发布 schema 快照                              |
| `bun run python:pin`                                     | 升级安装器钉住的 Python 版本时钉住校验和                  |

改契约、加功能、升级 omp 的完整步骤见 [AGENTS.md](AGENTS.md) 与 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 文档

| 文档                                                   | 用途                                           |
| ------------------------------------------------------ | ---------------------------------------------- |
| [AGENTS.md](AGENTS.md)                                 | 工作守则、核心原则与边界                       |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)           | 当前架构、进程、契约、数据归属、测试与扩展配方 |
| [docs/design/README.md](docs/design/README.md)         | nsh 客户端设计规范与组件                       |
| [docs/omp-sdk-reference.md](docs/omp-sdk-reference.md) | 随包 omp 的精确 API（带源码行号）              |
| [docs/refactor-log.md](docs/refactor-log.md)           | 待决问题、偏差与裁决                           |

## 贡献

- 提交信息用 `<type>(<scope>): <中文说明>`（type 取 `feat` / `fix` / `refactor` / `test` / `docs` / `chore`）。
- 改动只覆盖任务点名的范围；架构上未覆盖的事项记进 `docs/refactor-log.md` 的「待决问题」，不猜测。
- `bun run all` 未通过不提交；界面改动同时运行 `bun run nsh:test`。

## 许可

[AGPL-3.0-or-later](LICENSE)
