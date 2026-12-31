# Poietica 架构

Poietica 是 Windows 本地 AI agent 桌面应用。客户端 `apps/desktop` 是 nsh 原生应用；Core `apps/core` 与 Runtime 由 Bun AOT 编译到同一个可执行文件 `poietica.exe`，分别以 `serve` 与 `runtime` 模式启动；Core 持有产品事实、SQLite 与 RPC，Runtime 承载随包发布的 omp（Oh My Pi）引擎。三者之间使用 JSON-RPC 2.0：客户端与 Core 之间走 stdio，Core 与 Runtime 之间走 ARP。omp 数据全部位于应用数据根内，与系统全局 omp 隔离。

## 1. 进程与通信

| 进程    | 入口                                                                                   | 职责                                                                                                                                                                                                                               |
| ------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 客户端  | `apps/desktop`（`nsh.json`、`App.tsx`、`src/app.tsx`）                                 | 界面（`modules/*/src/ui`、`packages/ui/src/workbench`、`packages/ui/src/controls`）与 Host 能力（`apps/desktop/src/host/`：看护 Core、Host 状态与凭据库、系统对话框与外壳操作；Rust 扩展在 `apps/desktop/ext/poietica-native/`）。 |
| Core    | `apps/core`（`poietica.exe serve --data-root <绝对路径>`）                             | `core-kernel` 按显式清单装配模块；SQLite、迁移、Journal、outbox、策略、agent 工具、契约 RPC 与通知。                                                                                                                               |
| Runtime | 同一 `poietica.exe` 的 `runtime` 模式（`poietica.exe runtime --data-root <绝对路径>`） | `engine-omp` 与 omp 引擎、worker 线程与子进程、浏览器 relay；通过 ARP 暴露会话、模型、设置、工具、交互与策略能力。                                                                                                                 |

- 客户端 → Core：stdio JSON-RPC 2.0，帧格式与请求状态机来自 `@poietica/rpc`（`RpcPeer` / `FrameDecoder`）；`apps/desktop/src/core/nsh-transport.ts` 只做 nsh 子进程流与通用 Transport 的适配，`core-process.ts` 负责启动、退出与按 256 KiB 切片写入（适配 nsh stdin 队列上限）。
- Core → Runtime：ARP（`packages/runtime/src/contract/arp.ts`，当前版本 4），stdio JSON-RPC 2.0。`packages/runtime/src/manager` 负责拉起、握手、资源约束、崩溃退避重启与版本不一致时的 Worker 重启。Core 必须连接独立 Runtime 进程。
- 契约中 `owner='host'` 的偏好、界面状态、快捷键、凭据与部分系统能力由客户端 `CoreConnection` 本地处理（`apps/desktop/src/core/core-connection.ts`）；Core 启动时会反向调用 `secrets.lease`，由客户端凭据库应答（无条目时返回空集合）。窗口、对话框、终端与浏览器由 nsh 客户端直接调用原生 API 实现。
- 客户端 HTTP 请求走 nsh 全局 `fetch`，主机由 `apps/desktop/nsh.json` 的 `capabilities.network` 声明（审查页授权 `api.github.com` 的 `/repos/` 与 `/graphql`，头像授权 `avatars.githubusercontent.com`）。Core 只通过 `github.access` 返回凭据令牌与工作区远端仓库，网络请求与 GraphQL/REST 映射由客户端 `modules/review/src/ui/` 完成；Python 安装包下载与 omp 引擎流量留在 Bun 后端或引擎进程。
- Core 退出或崩溃后由客户端按退避重启；Core 就绪时发送 `core.ready`（带 Core 版本与协议版本），客户端在每次就绪后重新拉取数据与订阅。

## 2. Core 内核与模块

- 模块由 `defineCoreModule({ id, contract?, dependsOn?, events?, settings?, migrations?, setup(ctx) })` 定义。内核按 `dependsOn` 拓扑装配，校验依赖无环、`owner='core'` 的方法都有实现、表名以模块前缀（id 中的 `-` 换 `_`）开头。
- `ctx` 提供：`logger`、`clock`、`layout`、`db`、`outbox` / `outboxHandlers`、`agentRuntime`（按能力分组的引擎门面）、`rpc`（`handle` 注册方法、`emit` 发通知）、`host`（调用 `owner='host'` 的方法）、`services`、`events`、`agentTools`、`runtime`（版本、数据模式、日志级别）、`lifecycle.onReady/onShutdown`、`disposables`；`onReady` 第二个参数声明 `core` 或 `degradable`。
- 启动顺序：解析参数与 `DataLayout` → 隔离自检 → 创建日志 → 连接 Runtime → `createCoreKernel` → 迁移 → 模块 `setup` → 冻结工具表 → `onReady` → `core.ready`。`setup` 只做注册与装配，耗时初始化放 `onReady`；订阅、定时器与子进程挂到 `ctx.disposables` 或 `onShutdown`。`onReady` 分核心级与可降级：核心级失败中止启动（`kernel.startup_failed`，退出码 5），可降级失败只发 `core.notice`；只读数据模式下跳过核心级步骤。关闭时先停 outbox 分发器并等待进行中的一轮投递，再排空在途请求与执行 `onShutdown`。
- 迁移只操作本功能前缀对象，每个模块只保留一条 `init` 迁移描述当前 schema，结构变化直接改写并重建本地库（ADR-004）。只读模式（`ctx.runtime.dataMode`）下不写库、不启动写入任务。
- 跨模块协作使用 `core-api` 服务令牌与 `ctx.events`；跨进程事实走契约方法与通知。通知可能有损，UI 与模块状态依靠重读、outbox 与启动对账恢复（ADR-011）。

## 3. 分层与依赖边界

```
L5  api · ui · apps/core · apps/desktop
L4  modules/*（业务域包，@poietica/domain-*）
L3  core-kernel · engine-omp · testing
L2  runtime · storage · process · git · logging · product-model
L1  rpc · foundation/platform（同包子入口）
L0  foundation
```

- 包只能依赖更低层（`tooling/depcruise/layers.json`，同层白名单在 `tooling/depcruise/same-layer.json`）。业务域按 `tooling/depcruise/feature-tiers.json` 只依赖更低级别：0 平台（system）、1 工作区、3 主干（conversation）、4 插件（agent、insights 等）。
- 域包 `modules/<domain>/src/` 的子入口：`contract`（跨进程 zod 契约）、`services`（Core 进程内服务令牌、查询与命令接口）、`core`（Bun 实现，导出该域的 CoreModule 集合）、`ui`（nsh 界面）；按需暴露专用子入口（如 `./ui/*`、`./testing`）。跨域协作只能经 `contract` / `services` / `ui`，只有 `core` 可跨域 import `services`，不得跨域 import 实现。
- 只有 `packages/engine-omp` 与 `packages/runtime/src/omp-types` 可 import `@oh-my-pi/*`（`apps/core/scripts` 构建脚本除外），也只有 `apps/core` 依赖 `engine-omp`。业务只依赖 `@poietica/runtime/contract`，omp 公开类型经 `@poietica/runtime/omp-types` 导出；`@poietica/runtime` 不提供根 barrel，Desktop 只引用 `layout` 子入口。
- 子入口运行时约束：`core` 不使用 react / electron / zustand；`ui` 不使用 electron / react / zustand / node-pty / `bun:`；`contract` 与 `services` 只依赖 `@poietica/rpc/contract`、`@poietica/foundation`、`@poietica/runtime/contract`、`@poietica/runtime/model`、`@poietica/product-model`、`core-kernel/events`、`core-kernel/services`、zod 与域契约。
- 平台包、内核与 workbench 不依赖业务域（`api` 例外，且只 import 域 `contract`）；域包不依赖 workbench、api、apps。依赖只能来自本包 `package.json` 的声明。
- 强制手段有三层：bun isolated linker 与 `manifest-deps`；tsconfig 运行时预设与项目引用（`bun run refs`）；dependency-cruiser（`tooling/depcruise/config.cjs`）。`bun run lint` 同时执行 biome、`no-biome-ignore`、`editor-project-map`、`manifest-coverage`、`style-boundaries`、`check:omp-doc`、`assembly --check`、`check:omp-upgrade`、`check:ratchet`。
- Core 模块清单在 `apps/core/src/composition/modules.ts` 显式列出，启动顺序由 `dependsOn` 决定；契约汇总在 `packages/api/src/contracts.ts` 显式列出。`manifest-coverage` 核对每个带 `src/core` / `src/contract` 入口的域都已登记。
- 内置只读默认配置放在 `config/`，通过 `@poietica/config/<文件>.json` 在构建期导入。

## 4. 契约与协议

- 契约用 `defineContract` / `defineMethod` 与 zod 定义。方法名与通知名为 `<命名空间>.<动作>`；`owner` 取 `core` 或 `host`；错误码为 `<契约 id>.<snake_case>`，系统级错误码为 `kernel.*`。`composeContracts` 校验命名空间、方法与通知名全局唯一，以及错误码前缀。
- 先写契约再写实现。任何契约形状变化都提升 `packages/api/src/version.ts` 的 `PROTOCOL_VERSION`（当前 112），并运行 `bun run protocol:snapshot` 更新快照；内核启动时检查 `owner='core'` 方法与实现是否齐全。
- 通知有损：Core 重启前后发出的通知不会补发，UI 状态必须能靠重读一次恢复。时间线流使用 `epoch` + `seq` 补齐协议：`timeline.subscribe` 返回快照、epoch、seq 与待显示提交，`timeline.ops` 推送增量，`timeline.catchUp` 补发，缺号无法补齐时整页重取，`timeline.reset` 要求重置。其他流式数据使用 `@poietica/foundation` 的 `StreamChannel` 或每次整读（ADR-006）。

## 5. 引擎、策略与沙箱

- 引擎端口为 `@poietica/runtime/contract`（`AgentEngine`、`EngineSession`、`RuntimeServices`、事件与值类型）；唯一实现为 `packages/engine-omp`。工具载荷按工具名在 `@poietica/runtime/omp-types` 中定义（`OmpToolInput` / `OmpToolDetails`），未识别工具保留 generic 兜底。
- 功能模块在 `setup` 经 `ctx.builtinSkills` 注册内置技能（`name`、`description`、`body` 与参考文件）；内核装配结束后落盘到 `DataLayout.ompBuiltinSkillsDir`，引擎把该目录并入 omp `skills.customDirectories`，模型按 omp 技能规则先读 `skill://<name>`（及 `skill://<name>/<path>` 参考文件）再调用对应工具。
- Runtime 入口先执行 `dispatchChildMode` 处理 omp 的 worker 选择子、`browser-relay` 与 `gc` 维护模式，再进入 runtime 主模式。`packages/runtime/src/manager` 的 `ArpEngine` 连接 Runtime，`packages/runtime/src/kernel` 提供通用 Worker 外壳，`engine-omp/src/arp` 把会话调用映射到 `AgentEngine`。
- 策略：每次工具调用前经 ARP `policy.check` 交给 Core 的 `policy` 模块裁决，裁决写入 Journal（`policy.decided`）。姿态为 `ask` / `auto-edit` / `full-access`（只读档已删除）；未知工具按高风险询问；Core 不可用时 fail closed；「本会话都批准」只在当前会话进程内放行，不落库。`tools.approvalMode` 固定为 `yolo`，产品审批走结构化 `approval` 交互，解析界面文案不参与裁决。网络规则（`network.allowlist` / `network.not_allowlisted` / `network.unparsed`）只裁决，不拦截流量。
- 资源约束：`packages/process/src/windows-job.ts` 用 Job Object 包裹 Runtime Worker（默认 64 个进程、8 GiB 内存、`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`，停止时用 `TerminateJobObject`）。启动自检或首次包裹 Runtime 失败记录 error 并降级 `off`，同一状态进入 `core.ready` 的 `containment` 字段与诊断页；`restricted` 级别未实现。L2 受限令牌与网络强制面尚未落地（ADR-008）。
- 隔离：omp 的全部数据只落在 `DataLayout.ompRoot`；启动时 `prepareIsolation` 与自检（不达标退出，Core 退出码 3），全局 `~/.omp`、`.env` 与其他工具凭据变量被清洗屏蔽。改动启动、环境或路径相关代码时运行 `packages/engine-omp/src/__tests__/isolation.test.ts` 与 `bun run core:probe`。
- omp 版本在根 `package.json` 的 catalog 与 overrides 中精确锁定。升级流程见 ADR-013：`omp:upgrade:pull` 或手改版本 → `bun install` → `bun run check:omp-doc:write` 刷新 `docs/omp-sdk-reference.md` 行号锚点 → 核对代码中的「omp 知识 #N」注释 → `bun run core:build`、`core:probe`、`bun run all`。行号锚点由 `bun run lint` 中的 `check:omp-doc` 核对。

## 6. 数据与存储

| 数据                                          | 主人             | 落点                                                                                                                              |
| --------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 对话正文                                      | omp              | `omp/agent/sessions/*.jsonl`，唯一事实来源                                                                                        |
| 线程、工作区、附件元数据、自动化、用量等      | 各功能 `core`    | `core/poietica.db`（SQLite），每个功能只建自己前缀的表                                                                            |
| Journal 事件与分段                            | journal          | 同一 SQLite 的 `journal_events` / `journal_segments`；超过 64 KiB 的工具帧外置到 `core/journal-blobs/<sha 前 2 位>/<sha>.json`    |
| 附件内容                                      | attachments      | `attachments/<sha 前 2 位>/<sha>`                                                                                                 |
| 检查点                                        | checkpoints      | `checkpoints/<工作区哈希>/`（影子 git 对象库与检查点日志，ADR-010）                                                               |
| 隔离工作树                                    | workspaces       | `worktrees/`                                                                                                                      |
| Host 状态（偏好、界面状态、快捷键、窗口状态） | 客户端           | 客户端数据目录的 `host.json` 等文件                                                                                               |
| 凭据                                          | secrets / 客户端 | `secrets/vault.json`，Windows DPAPI 加密，仅存密文                                                                                |
| 日志                                          | Core / Runtime   | `logs/core-YYYY-MM-DD.jsonl`、`logs/runtime-<pid>-YYYY-MM-DD.jsonl`，按本地日历日分文件并保留最近 7 天；客户端日志经 nsh 平台输出 |
| 内置默认配置                                  | 仓库 `config/`   | 只读 JSON，构建期导入                                                                                                             |

- 数据路径只来自 `DataLayout`（`@poietica/runtime/layout`），Core 由 `--data-root` 指定数据根。SQL 只写在功能 `core/` 的仓储文件与 `migrations.ts` 中；JSON 文件统一经 `@poietica/storage/files` 的 `createJsonDocument`。
- 每份事实只存一处：对话正文只在 omp 会话文件；线程标题的事实是 omp 会话名，`threads.title` 是可重建索引；派生产物不作为独立事实（ADR-002）。
- Journal 的保留期限、时间线独立索引重建、VACUUM 与检查点保留策略见 `docs/refactor-log.md` 待决问题（ADR-005、ADR-010）。
- 日志是诊断索引，不承载会话事实；级别语义、记录 schema 与脱敏边界见 `packages/logging/README.md`。

## 7. 客户端与设计系统

- 客户端入口：`apps/desktop/App.tsx` 挂载 `apps/desktop/src/app.tsx`（根组件、Effects 与外壳对话框）；`src/app-data.ts` 的 `AppData` 持有 Core 客户端、各功能 session 与界面状态，Git 事实、右坞状态与草稿/附件状态分别由 `src/git-facts.ts`、`src/dock-state.ts`、`src/draft-store.ts` 承载；快捷键与菜单在 `src/keymap-actions.ts`，右坞与页面装配在 `src/views/`，各功能页面由 `modules/<id>/src/ui` 提供。审查页的 GitHub 数据由 `tanstack-query-nsh` 的 `useQuery` / `useMutation` 管理，`fetch` 的取消与超时使用 `AbortSignal`。
- `packages/ui/src/workbench` 提供窗口外壳、右坞标签条与设置导航；通用控件来自 `nsh-ui`（`apps/desktop/nsh.json` 声明），`packages/ui/src/controls` 只保留领域组件、重复组合与令牌读取，导出 `@poietica/ui/controls`。
- 设计令牌与组件规则见 `docs/design/README.md`。主题差异留在令牌层；1 个设备像素的细线使用 `hairline()`；界面以迁移前的原版实现为基准，视觉与文案改动需用户确认。
- nsh 平台约束：nsh 运行时使用裸模块名（`path`、`fs/promises`），不解析 `node:` 前缀；组件函数只在首帧执行，会随信号变化的状态通过取值函数或信号传入并在 JSX 中求值；`Each` 与 `If` 为全局标识符；`Intl` 的本地化输出跟随应用语言，中文文案需自行格式化；布局长度按设备像素取整。

## 8. 测试

| 层         | 位置                                                                        | 说明                                                                                           |
| ---------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 单元与集成 | `packages/*/src/**/__tests__`、`modules/*/src/**/__tests__`                 | 使用 `bun:test` 与 `tooling/test/preload.ts`（happy-dom 与 omp 落盘隔离）                      |
| 内核级     | `@poietica/core-kernel/testing` 的 `createCoreHarness`                      | 只装被测模块及其依赖的真实内核 + FakeEngine                                                    |
| 一致性     | `@poietica/testing/runtime`                                                 | 同一套用例分别运行 FakeEngine 与 OmpEngine                                                     |
| 隔离       | `packages/engine-omp/src/__tests__/isolation.test.ts`、`bun run core:probe` | 进程级自检与假用户目录零写入                                                                   |
| 客户端界面 | `apps/desktop/*.test.tsx`                                                   | 由 `bun run nsh:test`（`nsh test apps/desktop --target windows`）运行，`bun test` 已排除该目录 |
| 端到端     | `bun run dev`                                                               | 真机界面流程；客户端交互与几何由 nsh 测试与截图断言覆盖                                        |

- `bun run all`（typecheck + format:check + lint + test）是提交前必须通过的主检查；界面改动同时运行 `bun run nsh:test` 与 `bun run nsh check apps/desktop`。
- 修复 bug 前先写一个在旧代码上失败的测试。测试文件可以使用裸 `Error` 与 `console`，但必须被带 `bun` types 的 tsconfig 收录（`editor-project-map` 检查）。
- 测试聚焦行为与语义（数据往返、错误分类、生命周期、可访问属性、关键几何）；颜色与排版事实由设计令牌与视觉基准保证。测试文件位于 `src/**/__tests__/*.test.ts(x)`，客户端界面测试为 `apps/desktop/*.test.tsx`。

## 9. 扩展配方

**加平台包**：`bun run new:package <name> --layer <0|1|2|3|5> --runtime <neutral|dom|node|bun>` → `bun install` → `bun run refs` → `bun run all`。包会自动登记到 `tooling/depcruise/layers.json`。

**加功能**：

1. `bun run new:feature <id> --parts core,core-api,ui --tier <0-4>`（`contract` 总是生成；级别缺省 4）。
2. 写 `contract/` 的 zod 实体、方法和通知，错误码用 `defineErrors`；形状变化提升 `PROTOCOL_VERSION`。
3. 实现 `core/`：服务、`repository.ts`（写 SQL 的唯一位置）、`migrations.ts`、RPC handler。
4. 实现 `ui/`，在 `apps/desktop/src/views/pages.tsx` 装配；在 `apps/core/package.json` 与 `apps/desktop/package.json` 加入功能包依赖。
5. 运行 `bun install` → `bun run refs` → `bun run protocol:snapshot` → `bun run all`；界面改动运行 `bun run nsh:test`。
6. 有偏差或未决问题记入 `docs/refactor-log.md`。

**加或删 RPC 方法**：改 `contract` → 实现或移除 handler → 提升 `PROTOCOL_VERSION` → `bun run protocol:snapshot` → `bun run all`。

**升级 omp**：见 §5 与 ADR-013。

**发布**：`bun run release` 走 nsh 官方链路：`nsh package --target windows` 产出应用目录与更新归档，复制 Core sidecars 后重打归档；`nsh publish` 构建并签名 OTA 包（`.nshpkg`）后用 `nsh verify --root keys/root.pub` 校验；`nsh update-manifest` 生成并签名 `latest.json`（`latest.json.sig`）与上一版差分补丁；最后经 `gh release create` 上传全部产物。`apps/desktop/nsh.json` 的 `updater.publicKey` 信任更新清单，`updater.packages.roots` 信任 OTA 包签名链；`version:set` 每次发布同时递增 `build` 供应用更新与 OTA 回滚保护共用。私钥 `keys/*.secret` 不入库。客户端更新 `UpdateController` 先检查签名 OTA 包（应用 id 为 `Poietica`，`keys/release.cert` 覆盖该 id；nsh 默认数据目录即 `%APPDATA%\Poietica`，`downloadPackage` 写入与启动器读取的 `%APPDATA%\Poietica\updates` 同一处，`restartToPackage` 重启后由启动器运行），无可用包时走 `checkForUpdate` / `downloadUpdate` / `installAndRestart` 整包更新。
