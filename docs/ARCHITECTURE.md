# Poietica 架构

## 1. 一句话

Poietica 是「四类进程（UI / Host / Core / Runtime Worker）× 三个微内核 × 31 个平台包 + 28 个功能包」的 Windows 桌面 agent 应用：
omp（Oh My Pi）经 ARP 接入独立的 Runtime Worker，随包发布，与用户机器上的全局 omp 完全隔离。

```
                 ┌────────────── 功能包 features/<x>（垂直切片，一个功能一个包）───────────────┐
                 │  contract ── 三个进程共享的 zod 契约（方法、通知、错误码）                  │
                 │  ui       ── 插进 UI 内核：界面、命令、面板、设置页……                       │
                 │  host     ── 插进 Host 内核：系统能力（终端、对话框、更新……）              │
                 │  core     ── 插进 Core 内核：业务逻辑、数据表、agent 工具                   │
                 └────────────────────────────────────────────────────────────────────────────┘
                          ▲ 插入                 ▲ 插入                      ▲ 插入
┌─────────── UI 进程 ───────────┐ ┌────────── Host 进程 ──────────┐ ┌────────── Core 进程 ──────────┐
│ ui-kernel（贡献点、服务）     │ │ host-kernel（模块、RpcHub）    │ │ core-kernel（模块、迁移、服务）│
│ workbench（外壳，只渲染贡献） │◄┤ CoreSupervisor（看护 Core）   ├►│ runtime-protocol ◄─ engine-omp │
│ design-system                 │ │ Electron                      │ │ omp SDK（随包、隔离）           │
└───────────────────────────────┘ └───────────────────────────────┘ └────────────────────────────────┘
        IPC 'poietica:rpc'（JSON-RPC 2.0）          stdio（\x1e 帧，JSON-RPC 2.0）
```

## 2. 五条结构性承诺

1. **一个功能只在一个地方**：新增或删除一个功能 = 增删 `features/<x>/` 一个目录，再跑 `assembly:*` 生成装配清单。
2. **外壳不认识功能**：workbench 与三个内核里不出现任何具体功能的名字，只渲染与调度「贡献」。
3. **业务不认识 omp**：除 `packages/engine-omp/**` 外，全仓任何地方都不 import `@oh-my-pi/*`。
4. **运行时由类型系统把关**：每个包、每个子入口按运行时继承 tsconfig 预设；在 UI 代码里写 `import fs from 'node:fs'`，类型检查直接失败。
5. **每份事实只存一处**：对话内容只在 omp 会话文件里；其余数据各有唯一主人（§6）。

## 3. 分层与依赖规则

```
L5  汇总与外壳   protocol · workbench · apps/core · apps/desktop
L4  功能         features/*（垂直功能包）· conversation-kit
L3  内核与适配   core-kernel · host-kernel · ui-kernel · design-system · engine-omp · engine-testkit · runtime-manager
L2  运行时工具   runtime-layout · runtime-kernel · process-kit · fs-kit · logging · storage-sqlite · git · test-kit · sandbox-win · workbuddy-client
L1  契约与模型   contract-kit · rpc · agent-model · omp-types · runtime-protocol · stream-kit · diff · product-model · platform-kit
L0  基础         foundation
```

只能依赖**更低层**的包；同层之间禁止依赖（功能之间的有限例外见 §4.3）。L5 内部只有 `apps/*`
可以依赖 `protocol` 与 `workbench`，这两个包互不依赖。`protocol` 汇总全部功能的 `contract`；
**功能包绝不依赖 `protocol`**，因此不存在「功能 → 汇总 → 功能」的环。反方向同样封死：`packages/*`
不得依赖 `apps/*` 或 `tooling/*`（depcruise `packages-no-apps`）—— 装配与工具链只能在上层。

三层强制（缺一层都能被绕过）：

| 层  | 机制                                                                           | 位置                                             |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------ |
| 1   | bun 的 isolated linker：每个包只能看见自己声明的依赖；声明必须如实（不多不少） | `bunfig.toml`、`tooling/checks/manifest-deps.ts` |
| 2   | tsconfig 运行时预设 + 项目引用：类型层面就看不见不该看的                       | `tooling/tsconfig/*`、`bun run refs`             |
| 3   | dependency-cruiser：跨包/跨子入口的边逐个检查                                  | `tooling/depcruise/config.cjs`                   |

功能子入口的允许依赖：

| 子入口     | 运行时        | 可以 import                                                                                                      |
| ---------- | ------------- | ---------------------------------------------------------------------------------------------------------------- |
| `contract` | neutral       | `contract-kit`、`foundation`、`agent-model`（仅 conversation）、zod、**其它功能的 `contract`**                   |
| `core-api` | neutral       | 本功能 `contract`、`foundation`、`runtime-protocol`（类型）、`@poietica/core-kernel/events`                      |
| `core`     | bun           | 本功能 `contract` / `core-api`、L0–L3 的 bun/node/neutral 包、**依赖功能的 `contract` / `core-api`**             |
| `host`     | electron-main | 本功能 `contract`、`host-kernel`、L0–L2 的 node/neutral 包、electron、**依赖功能的 `contract`**                  |
| `ui-api`   | dom           | 本功能 `contract`、`ui-kernel`、`design-system`、react                                                           |
| `ui`       | dom           | 本功能 `contract` / `ui-api`、`ui-kernel`、`design-system`、react、zustand、**依赖功能的 `contract` / `ui-api`** |

任何子入口都不得 import 其它功能的 `core` / `host` / `ui`。

`ui` / `ui-api` 表里的「可以 import」只列业务协作入口；L0–L1 的 neutral 包（`foundation`、`contract-kit`、`rpc`、
`agent-model`、`runtime-protocol`）按层级同样可用，不重复展开。系统能力仍按原表走 `platform` 契约或内核服务。

功能之间还有**方向**：`tooling/depcruise/feature-tiers.json` 把 L4 分成五级——0 平台（platform）、1 基础状态
（preferences、workspaces）、2 能力（attachments、models）、3 主干（conversation）、4 插件（其余）。产品代码只能依赖
级别严格更低的功能（depcruise `feature-tier:<id>`），三个进程共用这一张表，所以同一对功能在 Core / Host / UI 里一定同向。
下层功能需要认识上层的某个**事实**时（例如内置浏览器的分区名），把事实下沉到平台包，而不是让下层去依赖上层。

## 4. 三个进程与三个微内核

### 4.1 Core（`poietica-core.exe`，Bun）

`apps/core/src/main.ts`（`poietica-core.exe`）只认 `serve`；omp 本体与它的所有 worker 都留在
`apps/core/src/runtime-entry.ts`（`poietica-runtime.exe`）。两个入口都先过 `dispatchChildMode`
（engine-omp 的 `bootstrap/process-mode.ts`）：argv[2] 是 omp 的 worker 选择子（`__omp_worker_*`）、
`browser-relay` 或 `gc` 时，进程交给 omp 接管，不再往下走自己的主模式——worker 线程与 IPC 子进程
靠 `workerHostEntry()`（编译版 = `Bun.main`）重新进入同一个 exe，漏掉这一步 eval 的隔离子进程会落进
runtime 模式并以 `badArguments` 退出，表现为「JS eval worker exited」（`computer` 只经 eval 前奏暴露，
跟着整块不可用）。
`serve` 的顺序是：隔离自检 → 环境清洗 → 打开数据库 → 创建引擎 → `createCoreKernel(modules)` → `start()`。

`core-kernel` 提供：模块定义（`defineCoreModule`）、按 `dependsOn` 拓扑装配、服务令牌注册表、
进程内事件总线（`ctx.events`）、agent 工具注册（`ctx.agentTools`）、迁移（已发版 schema 固定为基线，追加前向版本；迁移前备份、事务失败回滚，只读降级；见 `docs/adr/004-data-migrations.md`）、RPC 绑定、生命周期。
启动时逐项验收：所有 `owner='core'` 的方法都有实现、模块依赖无环、每个功能只建自己前缀的表。

### 4.2 Host（Electron 主进程）

`host-kernel` 提供：模块定义（`defineHostModule`）、RpcHub（按契约 owner 路由 UI 的请求）、
CoreSupervisor（启动/重启/关闭 Core，含退避与 crash loop 判定）、IPC 传输、窗口注册表、
`poietica-asset://` 协议、退出协调、日志落盘。

Host 是总机，不碰 Core 的载荷：Core 写 `\x1e` 信封 `\x1f` 载荷 `\n`，Host 按字节切帧、只 JSON.parse
信封（`rpc/frame-bytes.ts`），载荷解成字符串留作 `RawJson`，转交时以「信封对象 + 载荷 JSON 文本」两个 IPC
参数发给页面（`relayParts`），字符串跨 contextBridge 不拷贝，页面 JSON.parse 一次（`windowBridgeFromPreload`）。
Host 自己要用的值（`core.ready`、旁听的通知、Host 发起的 core 调用、Core 调 Host 的方法）经 `jsonValue()` 取。
UI → Host → Core 方向不变（消息对象 / 整条 JSON 行）。

### 4.3 UI（Electron 渲染进程）

`ui-kernel` 提供：功能定义（`defineUiFeature`）、贡献点（`defineContributionPoint`）、内核服务
（导航、命令、快捷键、Core 状态、布局、通知、对话框、日志、错误面）、React 绑定、
`createFeatureStore`（zustand）与 `FeatureErrorBoundary`。

UI 功能的注册项按功能持有：`setup` 中途失败时立即逆序释放已注册的贡献与 `onDispose` 资源，撤销该功能的服务作用域；依赖失败功能的模块不再启动，独立功能继续。整体 `dispose` 幂等，单个释放失败不阻断其它资源。已交出去的服务对象无法追回，所以服务实现仍需在自身释放后拒绝写入。

`onCoreReady(({ signal }) => ...)` 的 `signal` 属于这一代 Core 就绪期，Core 丢失或 UI 释放时同步中止。内核不再启动旧链的后续钩子，也不把旧链的迟到拒绝显示成当前错误；**已经进入的钩子只能协作取消**，功能要在 `await` 后、写状态前检查 signal，必要时再用请求序号处理同代的后发先至。signal 不会自动取消未传入它的 RPC，也不能撤回已发生的写入。

`workbench` 是外壳：布局、侧栏、标题栏、面板坞、设置框架。**它只渲染贡献点**，
不认识任何具体功能。

功能之间只有三种合法协作方式：

| 方式       | 说明           | 例子                                                           |
| ---------- | -------------- | -------------------------------------------------------------- |
| 服务令牌   | 同进程同步调用 | `automations/core` 经 `ConversationServiceToken` 发起对话      |
| 进程内事件 | 发布/订阅      | `conversation/core` 发 `usageSampled`，`usage/core` 订阅后落库 |
| 贡献点     | UI 扩展        | `browser/ui` 往 conversation 的 `toolCallRenderers` 贡献卡片   |

**共享的界面不是协作，是下沉。** 两个以上功能都要画的那一块界面（Markdown 正文、分支 / 工作区选择器……）
不走上面三种方式中的任何一种，而是下沉到 `design-system`：

- `design-system` 收的是**不认识业务的富界面**：不调 RPC、不持有功能 store、不 import 任何功能的
  `contract`，数据全从 props 进、动作全从回调出。带重依赖的单开子入口（`./diff` 带 shiki，`./prose`
  带 streamdown / katex / pele），不进根入口的闭包。
- 功能的 `ui-api` 只放跨功能的**形状、贡献点与服务令牌**，不放带样式的组件（depcruise `ui-api-no-styles`）。
  反例就是这条规则的来历：Prose、分支选择器、技能文档面板曾经因为「功能之间不得 import ui」被吸进
  conversation，再经类型被擦掉的服务令牌（`MarkdownRendererToken`、`SkillDocumentToken`）漏给别的功能。
- 只被一个功能用的界面留在那个功能里，哪怕它很大（例如 conversation 的吉祥物）。

界面的使用规范与资产归属见 [`packages/design-system/DESIGN.md`](../packages/design-system/DESIGN.md)
与 [`docs/design/`](design/README.md)：控件清单、字号档、浮层登记、功能 CSS 边界都在那里。

**`core-api` 只在 Core 进程内流转。** 服务令牌由 Core 的模块注册，`ui` / `ui-api` / `host` / `contract`
看不到那个注册表，import 跨功能的 `core-api` 只能拿到一个永远没人注册的令牌（depcruise
`feature-core-api-cross-process`）。UI 之间协作走 `ui-api` 的令牌与贡献点，Host 走 `contract` 里的方法与通知。

**功能内部按区分目录。** 一个功能大到有多个区域时，每个区一个目录，区里自带状态与视图，区与区之间只能经
`<区>/index` 互相引用；`shared/` 收跨区的模型、词表与基础件，且**不得反向依赖任何区**。conversation 仍按区组织（`ui/{threads,timeline,session,status,home}`），跨区的模型、词表与基础件已下沉到
`packages/conversation-kit`；composer 的界面与草稿状态独立为 `features/composer`（tier 2），conversation 只经它的
`surface` 入口组合。conversation 的两条区规则由 depcruise
的 `conversation-area-via-index` 与 `conversation-shared-is-leaf` 把关。timeline 是全仓最大的区（约 20k 行），
内部再分 `model` / `view` / `feed` / `tools` / `minimap` 五个子目录：`model` 只放状态与投影、不得依赖渲染层，
`tools` 是工具卡片的视图模型、只依赖 `shared` 词表（`model` 与 `view` 都可以用它）。这两条方向由
`timeline-model-no-render` 与 `timeline-tools-is-leaf` 把关 —— 区一级规则管不到第二层，没有它们时
状态层可以被拽进组件树与滚动几何。`setup/` 是装配层（组合根
`ui/index.tsx` 逐段调它），没有 `index`，所以它只出不进：各区不得反向 import 它的段落；它与各区之间
同样受 `conversation-area-via-index` 管辖。跨功能共享的界面仍然下沉到 design-system，不进区里。

## 5. 契约与协议

每个功能在自己的 `contract` 子入口用 zod 定义方法与通知；`@poietica/protocol` 只做汇总、
查重、版本与快照。

- **方法名**：`<命名空间>.<动作>`，例如 `threads.create`。
- **owner**：`core` 或 `host`，决定 RpcHub 把请求发给谁。
- **通知名**：与命名空间同规则，例如 `timeline.events`。
- **错误码**：`<契约 id>.<snake_case>`，由功能自己的 `defineErrors` 定义；系统级错误码是 `kernel.*`。
- **协议版本**：`packages/protocol/src/version.ts` 的 `PROTOCOL_VERSION`。**任何契约形状变化都要提升它**
  并跑 `bun run protocol:snapshot`。它只用来发现「安装损坏」或「忘了重建 Core」——
  Host 与 Core 总是一起发布。

`composeContracts` 在启动时校验：命名空间全局唯一、方法与通知名全局唯一、名字以本契约的命名空间开头、
错误码前缀等于契约 id。任意一项不过就直接抛错（快照测试同样失败）。

## 6. 引擎端口与 omp 隔离

业务只认识 `@poietica/runtime-protocol` 的接口；omp 的公开类型经 `@poietica/omp-types` 只读导出。`@poietica/runtime-protocol-omp` 是唯一实现，也是全仓唯一
import `@oh-my-pi/*` 的地方（`apps/core/scripts` 的构建脚本是唯一例外）。

工具调用的入参/产出也在 `omp-types` 里按工具名各有其形（`OmpToolInput<N>` / `OmpToolDetails<N>`）：时间线的每格卡片拿到的是收口好的载荷，
不再按字段名探测 `unknown`；认不出的工具只有 generic 兜底那一档。

omp 的实现只在独立的 `poietica-runtime.exe` 里加载；Core 的 `serve` 只持有 ARP 客户端（`runtime-manager`），
进程边界负责故障隔离。第二道防线先落地 L1：`packages/sandbox-win` 在启动 Worker 时建 Job Object，
限制进程树、内存与进程数，`TerminateJobObject` 能带走 `taskkill /T` 抓不到的脱离进程；启动自检失败会
明确记录并降级到 off。L2 的受限令牌 / 低完整性级别（限制工作区外写入）仍未实现，`restricted` 会明确报不支持。

执行策略（P4 第一道防线）：Worker 在每个工具执行前经 ARP `policy.check` 把工具名、入参与会话档位交给 Core 的
`policy` 模块；Core 按工具分类、命令、路径与网络目标裁决，并把 `policy.decided` 追加进 Journal。装了策略门后
`tools.approvalMode` 固定为 `yolo`，omp 自己的审批让位；审批由产品自己的结构化 `approval` 交互卡片完成，
全链路不解析界面文案。Core 不可用时 fail closed。

裁决的四条入口与它们的分工（同一个服务方法，RPC 与引擎钩子不各写一份）：

| 事实                   | 写什么                                                         |
| ---------------------- | -------------------------------------------------------------- |
| 放行 / 询问 / 拒绝     | `policy.decided`（带 `risk` / `workspaceRoot` / `toolCallId`） |
| 用户选「本会话都批准」 | `policy.granted`（`policy_grants` 一行，24 小时）              |
| 在授权管理页撤销       | `policy.revoked`                                               |
| 网络目标命中出口白名单 | `policy.decided` 的 `network` 附注（规则名 + 主机名）          |

网络出口规则（`networkDecision`）按「预设先关门 → 目标能解析才谈规则 → 白名单先于预设放行」判定，规则码
`network.allowlist` / `network.not_allowlisted` / `network.unparsed` 是稳定契约。**这一层只裁决、不拦流量**：
真强制要按 §13.3 给 Worker 注入代理环境变量，仍未做。

审计（`features/audit`）不另存副本：它按类别读 Journal，并可再按工具、风险等级与工作区跨线程查询
（`threadId` 可选，过滤在 SQL 里做）。

隔离的三条硬要求：

1. omp 的全部数据落在 `%APPDATA%\Poietica\omp\`（`DataLayout` 的 `ompRoot`）。
2. 启动时自检（T-ISO-1…5）：不达标直接拒绝启动。
3. 全局 `~/.omp`、`.env` 与其它工具的凭据变量一律屏蔽（`launchEnv` 的清洗）。

omp 的版本锁在根 `package.json` 的 catalog（四个 `@oh-my-pi/*` 同一版本，那**唯一**产地）。
升级前必须逐项核对会话文件格式、设置键、工具名与事件形状（见 `docs/omp-sdk-reference.md`），并在 `docs/refactor-log.md` 记录核对结果。

## 7. 数据与存储

| 数据                                             | 唯一主人              | 落点                                                                                                                                                                                                                |
| ------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 对话内容                                         | omp                   | `omp/agent/sessions/*.jsonl`                                                                                                                                                                                        |
| 线程/工作区/附件/自动化/用量的元数据             | 各功能的 core         | `core/poietica.db`（SQLite）                                                                                                                                                                                        |
| 产品记录（运行、交互、策略、检查点、用量、中断） | journal               | `core/poietica.db` 的 `journal_events` / `journal_segments`（按 `(thread_id, agent_id, seq)` 追加并分段校验）；超过 64 KiB 的工具帧外置到 `core/journal-blobs/<sha 前两位>/<sha>.json`，行里只留引用与预览          |
| 附件内容                                         | attachments           | `attachments/<sha 前两位>/<sha>`                                                                                                                                                                                    |
| 检查点                                           | checkpoints           | `checkpoints/<工作区哈希>.git`（影子裸仓库，ADR-010）                                                                                                                                                               |
| 用户偏好 / 布局记忆 / 快捷键                     | preferences           | `preferences.json` / `ui-state.json` / `keymap.json`                                                                                                                                                                |
| 窗口位置                                         | platform              | `window-state.json`                                                                                                                                                                                                 |
| 旧版内置 Python（已废弃）                        | python                | `tools/python/`（启动时删除，不再写入）                                                                                                                                                                             |
| 内置浏览器                                       | browser               | `session/Partitions/persist:poietica-browser`                                                                                                                                                                       |
| 日志                                             | Host / Core / Runtime | `logs/main-YYYY-MM-DD.jsonl` / `logs/core-YYYY-MM-DD.jsonl` / `logs/runtime-<pid>-YYYY-MM-DD.jsonl`（各只有一个写者；按本地日历日分文件、保留最近 7 天；debug 只在高频诊断中使用且生产不落盘；stderr 只留意外输出） |

规则：数据路径只来自 `DataLayout`；SQL 只写在功能的 `core/repository.ts`，表名以功能 id
（`-` 换 `_`）为前缀，内核启动时校验。JSON 文件统一走 `@poietica/fs-kit` 的
`createJsonDocument`（坏文件改名保留，不静默吞掉）。

日志是**诊断索引**，不是会话事实来源（会话事实在 omp 会话文件与 Journal 里）。级别语义：
`debug` 只用于协议帧、流式 chunk、逐条工具增量等高频诊断，打包版不落盘；`info` 记进程与会话生命周期、
权限结果、一次性初始化；`warn` 记可恢复异常；`error` 只留给崩溃、握手失败、鉴权丢失等不可恢复错误。
记录 schema、关联字段（`traceId = threadId`、`sessionId`、`turnId`、`toolCallId`）与脱敏边界见
[`packages/logging/README.md`](../packages/logging/README.md)；日志不写凭据、用户内容或内部服务地址。

**随客户端发布的内置默认配置**放在仓库顶层 `config/`（只读 JSON，包名 `@poietica/config`）：
代码在构建期导入，`apps/desktop/electron-builder.yml` 的 `extraResources` 再把它原样复制到
安装包的 `resources/config`。它不属于用户数据，运行时不写；用户可改的设置仍归各功能自己的存储。

## 8. 测试策略

| 层     | 位置                                                                         | 说明                                                      |
| ------ | ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| 单元   | `packages/*/src/**/__tests__`、`features/*/src/**/__tests__`                 | 纯函数与不依赖内核的类                                    |
| 内核级 | 同上，`@poietica/core-kernel/testing` 的 `createCoreHarness`                 | 只装被测模块及其依赖的真实内核 + FakeEngine               |
| 一致性 | `@poietica/runtime-protocol-testkit`                                         | 同一套用例分别跑 FakeEngine 与 OmpEngine，保证替身可信    |
| 隔离   | `packages/engine-omp/src/__tests__/isolation.test.ts` + `bun run core:probe` | 进程级自检与假用户目录零写入                              |
| 端到端 | `bun run dev`（真机）                                                        | 界面流程；发布前另有安装包冒烟（`bun run desktop:smoke`） |

**不测外观**：颜色、圆角、边框、间距、字号这类「长什么样」的事实归样式表，单测不钉 —— 它们改一次就要连带改一次断言，而断言红了也不代表界面坏了；样式表被整体改坏由真机（`bun run dev`）与 `check:ticker` 这类布局检查发现。测试只钉**行为与语义**：什么触发了什么、数据往返、错误分类、无障碍属性、几何不变量。

**不写防回归的化石**：断言「某段源码里没有某个类名 / 某段 CSS 文本里的规则数 / 某个已被删掉的功能不再出现」不算测试 —— 它们钉的是当时的实现写法，改实现就红、而红了也不代表行为坏了（2026-10-26 又清了一轮，见 refactor-log）。样式钩子（`data-scrollable` 之类）只在它是**协议**时钉：它被别的模块读来做判定（例如 `feed/nested-scroll.ts` 认 `[data-scrollable]` 决定滚轮归属），这时断言的是那条契约，不是写法。

`bun run  all` = `typecheck` + `format:check` + `lint` + `test`，是唯一的准入闸门（CI 跑的就是它）。

## 9. 扩展配方

**加一个平台包**：`bun run new:package <name> --layer <0-5> --runtime <preset>` → `bun run refs` → `bun run  all`。

**加一个功能**：

1. `bun run new:feature <id> --parts contract,core,host,ui,...`（生成标准骨架与 tsconfig）。
2. 在 `contract/` 写 zod 实体、方法与通知，错误码走 `defineErrors`。
3. 提升 `packages/protocol/src/version.ts` 的 `PROTOCOL_VERSION`；契约汇总由 `bun run assembly:contracts` 生成。
4. 实现 `core`（或 `host`）：服务 + `repository.ts`（唯一写 SQL 的地方）+ `migrations.ts` + `handlers.ts`。
5. 实现 `ui`：`api.ts` 薄封装 RPC、store、组件、贡献点。
6. 在 `apps/core/package.json` 与 `apps/desktop/package.json` 加入新功能包依赖，跑
   `bun run assembly:core` 与 `bun run assembly:modules` 生成三份清单。
7. 写测试。
8. `bun run refs` → `bun run protocol:snapshot` → `bun run  all`。
9. 在 `docs/refactor-log.md` 记录偏差或待决问题（如果有）。

**升级 omp**：改根 `package.json` catalog 的四个 `@oh-my-pi/*` 版本 → `bun install` →
`bun run check:omp-doc:write`（刷 `docs/omp-sdk-reference.md` 的版本头与行号锚点）→
逐项核对会话文件、设置键、工具名与事件形状（浏览器 relay 协议由 typecheck 机检）→
记录到 `docs/refactor-log.md` → `bun run core:build` + `core:probe` + `bun run  all`。

**发布**：`bun run release`（本机链：门禁 → 写版本号 → 构建 + 冒烟 → 推 tag → `gh` 建 release →
验通道）。它自己调 `bun run version:set`，所以不要再手工跑一遍；`docs/release-notes/` 已不存在，
发布说明走 `gh release create --generate-notes`。

## P0 架构决策与过渡

唯一引擎为 omp；UI/Host/Core/Runtime 分工已落地 Runtime 外置（P3），UI–Core 直连仍按 ADR-006 默认关闭。执行安全已落地第一道防线（宿主策略与结构化审批）与 L1 Job Object 沙箱；L2 受限令牌待做。事实归属与后续计划见 `docs/adr/`。Host 的 safeStorage 凭据库通过受调用方限制的 `secrets.lease` 提供内存凭据，Core/Runtime 不应把新凭据写入引擎配置。四类债务以 `bun run check:ratchet` 在 CI 检查只减不增。
