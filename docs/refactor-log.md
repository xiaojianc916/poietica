# 重构日志

本页只保留当前有用的信息：待决问题、生效中的偏差与裁决、nsh 迁移约束。执行过程与已完成事项以代码、测试和提交记录为准；需要历史记录时用 `git log -- docs/refactor-log.md` 或按标题搜索。

新增记录只写「为什么这样做」「与方案哪里不一致」「还没决定什么」。

## 待决问题

当前无待决问题；本轮未实现的长期事项已在「偏差与裁决 · 产品与运行时裁决」中明确取舍。

## 05 卷 §19 完成审计

逐项给出判定与证据；证据列指向当前代码、测试或记录。

### 架构

| 条目                                                                  | 结果 | 证据                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 54 个旧 workspace 均有去向，旧空包已删除                              | 通过 | ADR-014 记录基础包 26 → 14 与业务域合并；根 package.json 的 workspaces 只有 packages/_、modules/_、apps/*、config，共 13 个包、11 个域、2 个应用；tooling/checks/manifest-coverage.ts 在 lint 中核对每个带 src/core 与 src/contract 的域都已装配                  |
| 无 Domain 依赖环                                                      | 通过 | bun run lint 的 depcruise 输出 no dependency violations；packages/core-kernel/src/**tests**/module-graph.test.ts 覆盖缺失依赖与成环                                                                                                                               |
| 无手工 tier 与重复生成元数据                                          | 通过 | 模块代码中没有 tier 元数据；ADR-016 记录 tier 与描述符字段已删除，层级只在 tooling/depcruise/feature-tiers.json 作为依赖巡航配置                                                                                                                                  |
| Core composition 可显式阅读                                           | 通过 | apps/core/src/composition/modules.ts 逐个列出模块；packages/api/src/contracts.ts 列出契约                                                                                                                                                                         |
| Desktop 只有一个 Core RPC 实现                                        | 通过 | 全量 grep 只有 apps/desktop/src/core/core-connection.ts 构造 RpcPeer                                                                                                                                                                                              |
| Runtime 无任意反射 RPC，runtime 与 engine-omp 单向依赖                | 通过 | depcruise 用例「只有 engine-omp 能 import omp 实现」；apps/desktop 没有 @poietica/runtime 根入口或 engine-omp 引用                                                                                                                                                |
| Desktop 不经 Runtime 总入口引入 manager/OMP；无重复 Controller 转发层 | 通过 | apps/desktop/src 只有 WorkspaceController 与 UpdateController 两个类，其余为会话与渲染部件                                                                                                                                                                        |
| AppData 不再是全局协调中心，App.tsx 是唯一 Shell                      | 通过 | E2/E4：工作区切换、代次与作用域归 workspaces/workspace-controller.ts，跨域对象构造归 bootstrap/create-app.ts，AppData 只持有应用与工作区作用域的 Domain UI 会话与共享状态；页面会话在 E3 已归页面组件，技能会话因页面与命令调色板共用一次读取入口而留在应用作用域 |

### 兼容

| 条目                                       | 结果 | 证据                                                                                                                                                                                   |
| ------------------------------------------ | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 机械迁移前后 Contract snapshot 一致        | 通过 | 快照测试守护 packages/api/src/**tests**/contract.snapshot.json；重构期间的形状变化都在本页记录并显式提升 PROTOCOL_VERSION（当前 115）                                                  |
| 旧数据库 fixture 可打开且 migration 不重复 | 通过 | packages/storage/src/sqlite/**tests**/migrations.test.ts（DB-5 重复执行、DB-7 整批回滚、DB-8 更新版本、DB-10 漂移）与 packages/core-kernel/src/**tests**/kernel-data-evolution.test.ts |
| 用户数据目录未随源码目录改变               | 通过 | packages/runtime/src/layout/data-layout.ts 的数据根仍是 %APPDATA%/Poietica，resolveDataRoot 只接受显式覆盖                                                                             |
| nsh OTA 与 Core 版本错配会被阻止           | 通过 | packages/api/src/**tests**/version.test.ts（T-PROTO-HANDSHAKE：双向错配与缺版本都判不兼容）                                                                                            |

### 安全与可靠性

| 条目                                    | 结果 | 证据                                                                                                                                                                                                             |
| --------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 复合命令不能借安全前缀放行              | 通过 | modules/agent/src/core/policy/**tests**/policy.test.ts「复合命令不因只读前缀放行：连接符、管道、重定向、换行、子表达式都转审批」                                                                                 |
| 权限收紧撤销旧授权                      | 通过 | 本次补齐：packages/engine-omp/src/session/posture.ts 在换姿态时移除上一档按会话放行的工具并保留 deny 与 ask；controls.test.ts「姿态收紧时不再沿用上一档按会话放行的工具」                                        |
| 姿态与审批控制等待真实 ACK              | 通过 | 控件变化先写入引擎设置再 emit（OmpSession.setPosture → setApprovalMode → applyPosture）；cold-reads.test.ts「改姿态被 Runtime 拒绝：调用方收到错误，线程表仍是旧姿态」                                           |
| 凭据库损坏不会被空库覆盖                | 通过 | apps/desktop/src/host/secrets/**tests**/vault.test.ts（损坏时读、写、删都报 secrets.vault_corrupt 且原文件不动；只有文件不存在才算新库）                                                                         |
| Job Object 状态准确展示，不冒充安全沙箱 | 通过 | packages/process/src/**tests**/windows-job.test.ts（restricted 明确报未实现，不静默降级）；modules/system/src/ui/diagnostics/about-page.tsx 显示「Job Object（进程树资源上限）」与未启用原因                     |
| 插件崩溃、超时、禁用和更新回滚符合契约  | 通过 | modules/extensions/src/core/host/**tests**/worker.test.ts（握手、超时、崩溃、drain 取消）与 modules/extensions/src/core/**tests**/extensions.test.ts（更新切换、候选失败保留旧版本、reload、设置重启、事件投递） |

### 插件

| 条目                                                                   | 结果           | 证据                                                                                                                                                                                     |
| ---------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OMP 插件有完整 Desktop 管理入口                                        | 通过           | 设置页「插件」的 OMP 已安装、市场、市场插件、Host 插件四个分区，含安装、卸载、启停、刷新、来源与状态                                                                                     |
| OMP 与 Host 插件不重复安装与市场逻辑                                   | 通过           | OMP 走 plugins._（引擎插件目录与 omp 市场），Host 走 hostPlugins._（本地目录安装、无市场）；两套清单与状态分开展示                                                                       |
| 当前会话生效状态明确                                                   | 通过           | OMP 分区写明「改动对之后新建的会话生效」；Host 分区写明「启用后其工具注册到会话，停用立即拒绝新调用」；运行状态单列 active、starting、failed                                             |
| Host Worker 无任意 Core/DB/Host RPC                                    | 通过           | modules/extensions/src/worker/protocol.ts 只有 hello、ready、failed、log、init、shutdown、execute、progress、event；Worker 经 stdio 只连 Core 的这一个 RpcPeer，不接触数据库与 Host 调用 |
| nsh 富 UI 门禁未通过前不启用                                           | 通过（不启用） | ADR-017：nsh 0.12 无独立 AppView、按视图 native registry、显式 grant 与 limits、签名 UI 包与撤销；只交付工具、命令与设置                                                                 |
| 干净 CI 先 nsh check 再 Bun typecheck；Core 经 windows.assets 进完整包 | 通过           | .github/workflows/gate.yml 与 ci.yml 都在 typecheck 前安装 nsh 并运行 bun run check:nsh；apps/desktop/nsh.json 的 windows.assets 指向 core，OTA 只更新 TSX                               |
| 签名 UI 包接受后的修复遵守 build 防回滚                                | 不适用         | 没有签名 UI 包（ADR-017）；应用自身发布走 nsh update-manifest 与 build 号递增                                                                                                            |
| 没有插件依赖求解器、任意 UI 注入或内置模块全面插件化                   | 通过           | Host 清单只声明工具、命令、事件与设置 schema；插件不能注入视图或替换内置模块；没有依赖解析代码                                                                                           |

### 仍需实机确认（不阻塞代码审计）

06 卷「必须实机确认」列出的项目属于发布机验证，本机无法给出证据：nsh 0.12 的 Release 资产打包与执行、Dev 外部命令授权、Windows 签名包验证、Git 可用环境下的 checkpoint 全组回归、新 TSX 与旧 Core 的 OTA 错配实测。这些与 §19 的代码与测试条目分开记录。

## 偏差与裁决

### 算法与数据结构优化（2027-01-02）

按热路径分布优化数据搬运与重复判定，保持导出接口与可观察行为不变。

- **RPC 字节帧延迟载荷**：`FrameByteDecoder` 对多分块帧的载荷使用分段视图 `SegmentedPayload`，在 `RawJson.text` 被读取时按段流式解码，避免整帧拼接拷贝；错误采样改为仅在出错时生成。`RawJson` 的源类型扩展为 `string | Uint8Array | RawJsonText`。
- **时间线流通道**：`StreamChannel` 环形缓冲由数组头删 `shift()` 改为头指针环形队列（O(1) 淘汰，补发按双段顺序遍历，避免逐项取模）；`TimelineChannel` 增量合并由逐条对象展开与字符串累加改为片段收集后一次 `join`，并传入轻量字符估算替代每批 `JSON.stringify`；全量接受时不再复制输入事件数组。
- **Journal 快照去重**：缓存已落库的 `item.started`（按 `threadId`、`agentId`、`itemId`），重复运行快照直接跳过 SQLite 查询；缓存只在事务提交后更新，`clear(threadId)` 同步清理。曾尝试集合式批量 INSERT/UPDATE 重写，同进程对照显示批量写入比原实现慢约 30%，已回退。
- **diff 解析与词级强调**：保留 `diff` 库的 `parsePatch` 与 `diffWordsWithSpace`；此前实现过直接扫描补丁与复刻词元 Myers 的 900 行自研版本，虽然词级强调场景约快 57%，但输出与 `diff@10.0.1` 内部匹配顺序强绑定，维护成本高于收益，已回退。保留两处小改动：整份补丁一次交给 `parsePatch`（不再按 `diff --git` 切片后逐段解析），以及词级强调直接在 `rows` 上构建；同进程对照词级强调约 −10%，关闭强调与整文件切分在噪声内。
- **界面事件归约**：`applyEvents` 的连续增量合并改为片段收集后一次拼接；`textDelta` / `toolDelta` 在 `offset` 等于当前文本长度时直接追加；`upsert` 与 `sealEvent` 从尾部扫描目标回合行，避免长对话每次收口遍历全部行。
- **前后对比**（同机 CPU 时间或同进程交替采样，规避后台进程抢占；原始结果在 `artifacts/bench/ab/`）：

  | 场景                                         | 优化前       | 优化后       | 变化   |
  | -------------------------------------------- | ------------ | ------------ | ------ |
  | RPC 字节帧 256 KiB，4 KiB 分块解码           | 0.0676 ms/帧 | 0.0088 ms/帧 | −87.0% |
  | RPC 字节帧 1 MiB，只解信封不物化载荷         | 0.0397 ms/帧 | 0.0346 ms/帧 | −12.7% |
  | 时间线 16 条连续增量合批（三次采样中位）     | 230 ns/事件  | 142 ns/事件  | −38.5% |
  | 时间线 100 条同帧运行快照/批（三次采样中位） | 2739 ns/快照 | 866 ns/快照  | −68.4% |
  | Journal 重复运行快照去重（16 次/批）         | 57.6 µs/批   | 12.8 µs/批   | −77.8% |
  | 界面 120 轮对话 `run.completed` 收口         | 0.0096 ms/次 | 0.0033 ms/次 | −65.7% |
  | 界面 120 轮对话工具帧更新                    | 0.0121 ms/次 | 0.0068 ms/次 | −43.8% |

  整文件切分、Journal 批量落库与页读取、界面 40 条增量批次等路径的变化在采样噪声内；`nsh` 无头基准因对话页处于 `error` 状态的既有问题无法运行，未纳入本次对比。

- **验证**：`bun run typecheck`、`bun run lint`、`bun test`（1080 用例，1079 通过 / 1 跳过）。`bun run format:check` 仍报告 15 个既有未改动文件，本次改动文件均通过 `bun fmt --check` 与 Biome 检查。

### Core 随包路径统一（2027-01-02）

- `asset:/core/poietica.exe` 在 nsh 运行时以包的 `nsh/assets` 为根解析到 `nsh/assets/core/poietica.exe`。此前 `nsh.json` 的 `windows.assets` 写的是 `assets/core`，nsh 保留相对路径后产出 `nsh/assets/assets/core`，与 `release.ts` 的 `copyCoreIntoPackage()` 各放一份，zip 与安装器因此包含两套 Core（约 335 MiB）。
- 源目录改为 `apps/desktop/core`，`windows.assets` 改为 `["core"]`，由 `nsh package` 直接产出 `nsh/assets/core`；`release.ts` 的复制改为按 `core-manifest.json` 校验随包文件哈希，并拒绝出现 `nsh/assets/assets/core` 重复副本。
- `apps/core/scripts/build.ts` 的同步目标与 `.gitignore` 同步迁移到 `apps/desktop/core`。

### AI 提问补齐表单题干与选项标签（2027-01-02）

omp 19.8 的 `ask` 改为一张 HTML `<form>`，Poietica 仍沿用逐字段提问卡片，不引入 WebView 表单渲染。

- **题干与选项**：`formQuestionsOf` 除 `fieldQuestions` 外读取 `fieldContexts`，`context` 随交互请求透传到卡片；选项标签取 `label` 的纯文本，`value` 只作为提交值与选项 ID；`PROTOCOL_VERSION` 121 → 122 并刷新契约快照。
- **时间线**：`ask` 工具行的请求文本由 HTML 转成带段落与选项标记的可读文本，行标题改用题干首行摘要，不再展示转义后的 `html` 参数。
- **偏差**：未渲染表单的完整 HTML（图片、表格排版、多字段同屏），多字段仍按分页逐题显示。

### 定时任务数据库只读修复（2027-01-01）

- **现象**：清理提交 `ee9d2bc4` 将 automations、workspace、conversation 的 v2 追加迁移并入 v1 并删除迁移用例；已有本地库的 `kernel_migrations` 已记录 v2，新构建只知 v1，`planMigrations` 判定 `tooNew`，Core 以只读方式打开数据库，删除与暂停定时任务均报 `dataReadOnly`。
- **修复**：恢复三个模块的 v1 原文与 v2 追加迁移，已删除的迁移用例保持删除；恢复后的 checksum 与数据库记录一致。已发布的迁移只追加不修改（ADR-004）。

### 旧路径与重复实现清理（2027-01-01）

- **迁移**：曾将 automations、workspace、conversation 的追加迁移并入各自的单条 `init`；其中迁移合并因已有本地库的迁移记录为 v2 已回滚，automations 的旧库升级用例保持删除，见上条。
- **工具链**：删除 `core-api` 子入口兼容判定、脚手架模板与 `tooling/depcruise` 规则中的旧别名；删除引用已删除目录与 `tooling/pixel` 的图标生成脚本；检查器的 UI 路径与异常名单改到 `packages/ui/src/`；`nsh` 解释器改由 `Bun.which` 与官方路径解析。
- **官方能力**：模型启用筛选用 omp 官方的 `filterAvailableModelsByEnabledPatterns`（复用 `models.ts` 已有的 `config/model-resolver` 深层导入，不新增深层导入边）；思考档位后缀解析与入口页档位钳制保留本地实现，因为替换为官方 helper 会改变 `off` / `auto` 的展示语义；脚本输出守卫改用 `@poietica/foundation/platform` 的唯一实现。
- **复用**：路径比较（`resolvePathKey` / `samePath`）与 stdout 守卫下沉到 `foundation/platform`；字节/Token 格式化、共享时钟按调用方需要合并；其余仅在单一界面内成立的组合与视觉差异不强行合并。
- **依赖**：删除未使用的 `@oh-my-pi/pi-tui`；`zod` 归到 core-kernel 的开发依赖；intelligent-ui 的随包库只在构建脚本使用，移出运行依赖；清理残留的 `packages/workbuddy-client` 缓存目录。

### 自动化核心对齐 Alma 定时任务（2027-01-01）

- **参考范围**：`yetone/alma` 提交 `7cc4ecb` 的 `electron/services/cronService.ts`、`server-go/internal/cron/schedule.go`、`cronops.go`、`desktop-native/internal/api/cron.go` 与 `website/docs-src/zh/features/scheduled-tasks.md`。
- **调度**：移除 30 秒轮询，改为按仓库最早唤醒时刻（`retry_at`、`next_run_at`、认领过期时间）重排单次定时器；增删改、启停、结算均立即重排。等待超过 `2_147_483_647` 毫秒分块重排，避免长延时溢出。修掉 `cron` 与 `schedule.rule` 同时存在时未判冲突的漏洞。
- **夏令时**：自定义规则的目标墙钟落在春季跳时缺口时，改为落在跳时后的第一个有效瞬间；秋季回拨仍取第一次出现的时刻。
- **恢复**：启动修复读取对应计划时刻的运行台账，一次性任务从未派发且 `catchUp` 开启时补跑一次并停用；已派发或关闭补跑时记 `skipped` 并停用。周期任务仍按 `catchUp` 补跑或跳过。
- **归属**：`ConversationService.submit` 接受调用方 `clientTurnId`，`TurnSettled` 回传 `clientTurnId`，新增 `cancelTurn(threadId, clientTurnId)` 只取消仍归属该提交的回合。自动化用 `<runId>:<attempts>` 结算、处理提交失败与超时取消，避免共享对话里误结算或误取消用户后续回合。写租约持有者不再被当作活动回合标识，另设活动回合映射覆盖无写租约端口的情形。
- **孤儿回收**：运行所在对话持续 idle 5 分钟仍未收到结束事件时收成 `failed` 并释放运行位；对话被删除时收成 `cancelled`。
- **结果落账**：对话核心新增 `ConversationService.finalReply(threadId, clientTurnId)`，按提交记录定位回合，并复用时间线尾部回复语义提取最后工具/思考之后的助手文本；运行器在回合完成时读取回复，未调用 `automation_report` 时截取 500 字写入 `summary`（不切断 UTF-16 代理对），已有汇报摘要保持优先；读取失败记日志且运行照常收口。
- **运行时限**：新增任务级 `timeoutSeconds`（缺省 600，30-86400，0 不限时），墙钟计时从触发开始，等待批准计入时限；每次轮询读取当前任务时限，调高立即可延长在跑运行。移除独立的 2 小时批准超时与 60 分钟活跃计时。`PROTOCOL_VERSION` 118 → 119，`automation.invalid_timeout` 为新错误码，契约快照已重生成。
- **迁移纠偏**：首版实现直接改写 `automations` 的 v1 `init` 并新增列，已有本地库因迁移指纹不一致报 `SchemaDriftError`，Core 无法启动。恢复 v1 `init` 原文，追加 v2 `add_timeout_seconds`（`ALTER TABLE ... ADD COLUMN timeout_seconds INTEGER NOT NULL DEFAULT 600`），已有库原地升级；新增 `migrations.test.ts` 覆盖 v1 → v2 升级与旧任务保留。
- **工作区校验**：自动化页原先用 `currentWorkspace()` 初始化，而列表只列本地工作区；激活工作树时传入的 worktree ID 不在列表中，导致 Composer 显示“选择工作区”却仍能通过非空判断并落库。页面改用 `activeLocalWorkspaceId()`，从工作树对话生成草稿时回退到源本地工作区；编辑器要求所选 ID 存在于本地列表。服务层创建与更新统一校验工作区存在、为本地工作区且目录可用，失败返回新错误码 `automations.invalid_workspace`（`PROTOCOL_VERSION` 119 → 120）；运行前工作区失效沿用既有行为：本次记 `failed`、不建对话、任务保留下次计划再试。
- **未对齐项**：Poietica 无 Telegram/Discord 等外部投递渠道，保留应用内 `automations.attention`；自动化对话保留在线程列表；生成阶段失败不自动重跑（agent 回合可能已产生工具副作用，重复执行会重复副作用），仍由下一计划时刻重试；历史保留 50 条（Alma 为 100 条）。
- **验证**：`bun test modules/automations/src`、`bun test modules/conversation/src/core/conversation/__tests__/conversation-core.test.ts`、`bun test`、`bun test packages/api`、`bun run typecheck`、`bun run check:nsh`、`bun run lint`。

### ARP 显式方法分派（2027-01-01）

- `engine.call` / `session.call` 保留外层方法名，方法参数改为固定枚举加参数数组；`packages/runtime/src/contract/arp-calls.ts` 为每个允许的方法定义参数与结果 Schema，`packages/engine-omp/src/arp/calls.ts` 将方法逐项绑定到 `AgentEngine` / `EngineSession`，移除 `Reflect.get/apply` 与任意 `path`。
- 请求与响应在两端按方法 Schema 校验；旧的 `path` 报文、未知方法、非法参数与非法结果均返回协议错误。`ARP_VERSION` 5 → 6。

### OMP 插件自动发现（2027-01-01）

- omp 没有中心插件仓库，用户不添加市场时插件页为空。改为从 npm 按关键字自动发现：`omp-plugin`、`omp-extension`、`omp-package`、`oh-my-pi-plugin` 四个查询并发请求 `registry.npmjs.org/-/v1/search`，合并去重并过滤不含关键字的条目，结果在引擎内缓存 10 分钟；单个查询失败时保留其余查询的结果。
- 新增 `plugins.discover` 契约方法（`PROTOCOL_VERSION` 116 → 117），返回项复用 `MarketplaceEntry` 形状，`id` 为 npm 包名；`plugins.install` 对无法解析为 `name@marketplace` 的 id 走 `PluginManager.install`，已注册市场 id 仍走 `MarketplaceManager`。
- 插件页市场视图把该发现作为内置默认市场「OMP 插件市场」置顶展示，复用现有插件卡片、详情、启停与安装确认；安装状态按已安装 npm 插件实时计算。发现为空时不再显示「还没有插件市场」空状态，自定义市场仍可从顶部「添加」菜单录入。该发现只覆盖 npm 上的 OMP 插件，不索引 Claude Code 市场目录。市场列表改为 nsh `List`（`viewport="parent"`、双列、`estimatedItemSize=64`、按 id 复用单元格）；先渲染 24 条，滚动接近底部时 `onLoadMore` 追加下一批 24 条（内存分页），搜索词变化重置分页；行组件读取列表传入的取值函数以适配单元格回收。
- 编译版 Core 不含 Bun 命令行，omp 的 `runBunCli` 以 `BUN_BE_BUN=1` 重入 `process.execPath` 会失败。构建时把 `extensibility/plugins/bun-cli` 重定向到 `packages/engine-omp/src/omp-bun-cli-shim.ts`，改由真实 bun 执行 `bun install/update/uninstall`，按 `POIETICA_BUN_PATH`、PATH、常见安装目录和可执行文件同目录查找并清除子进程的 `BUN_BE_BUN`；找不到 bun 时返回明确错误。npm 全局安装的 `bun.cmd` 会被解析到同目录 `node_modules/bun/bin/bun.exe`。

### G6：Host 插件 UI 裁决（2026-12-31）

- 按 ADR-017：nsh 0.12.0 没有独立 AppView、按视图 native registry、显式 grant/limits、签名 UI 包与撤销，五项门禁无法验证，插件 UI 不启用。
- 只交付工具、命令与设置贡献；插件界面需求由插件声明工具，经会话和设置页呈现。不支持项逐条记录在 ADR-017。
- **验证**：本机 `nsh 0.12.0` 的 CLI 子命令清单、`nsh certify --help` 与 `apps/desktop/nsh.json` 的 capabilities 结构作为依据。

### E2/E4：工作区控制器与启动组合（2026-12-31）

- **WorkspaceController**（`apps/desktop/src/workspaces/workspace-controller.ts`）：持有当前工作区信号、切换代次、作用域 disposable 与失效判定。切换或清空时递增代次并销毁作用域；`isCurrent(generation)` 供异步读取在返回后判断是否还属于当前工作区。
- **旧响应丢弃**：AppData 的装饰面板刷新与命令目录刷新在发起时记录代次，返回后代次不符即丢弃，旧工作区的慢响应不再覆盖新状态；Git 事实原本已按工作区 id 复核，保持不变。切换时作用域销毁会重置 Git 监听，确认新工作区后重新对账。
- **职责边界**：Review / PR / Files 会话在工作区切换时只收到 `setWorkspace`，文件浏览方法仍留在 Workspace Domain UI 与 `FilesSession`，控制器不转发 Explorer 方法。
- **启动组合**（`apps/desktop/src/bootstrap/`）：新增 `app-context.ts` 描述跨域共享对象（AppData、UpdateController、BrowserRuntime），`create-app.ts` 负责构造并复用唯一实例；`app.tsx` 只保留 Shell 组合、窗口状态与全局 effect，`AppData` 不再自带共享单例。
- **验证**：`bun run check:nsh`、`bun run typecheck`、`bun run lint`、`bun test`（桌面壳层用例由 `bun run nsh:test` 承担，当前仓库没有该目录的测试文件）。

### G4b：Host 插件低频白名单事件（2026-12-31）

- **白名单**：只放行 `conversation.turnSettled` 与 `conversation.submissionFailed` 两个低频领域事实；清单声明其他名称或通配符按清单无效拒绝安装，不再接受任意事件字符串。
- **投递**：Extensions 依赖 conversation 域并在 setup 订阅这两个 Core 事件，经 `HostPluginManager.publish` 只发给声明该事件且正在运行的插件；Worker 通道新增 `host.event` 通知（name + payload），插件运行时按 `ctx.events.subscribe` 的订阅分发，处理函数抛错只记插件日志，不影响宿主。
- **测试**：清单白名单用例覆盖通配符、未知事件与合法事件；模块级集成用例用 stub conversation 服务发出 `turnSettled`，断言 Worker 收到 payload 并能经工具回显，验证「只投递给声明订阅的 Worker」。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（962 pass / 1 skip）。

### G4a：Host 插件命名空间设置（2026-12-31）

- **存储**：设置按插件 id 命名空间保存在 `plugins/settings.json`，原子写入；文件损坏报 `extensions.host_plugin_settings_corrupt`，与注册表损坏分开。
- **schema 归一化**：清单 `settingsSchema` 的 properties / required / enum / title / description 归一化成表单字段（boolean → 开关，enum → 选择，integer / number → 数字输入，其余文本）；保存时校验类型、必填与枚举，未在 schema 声明的键被丢弃，越界报 `extensions.host_plugin_invalid_settings`；没有 schema 时按原样保存。
- **契约**：`HostPluginInfo.hasSettings`、`hostPlugins.settings`（返回设置与字段描述）、`hostPlugins.setSettings`；`PROTOCOL_VERSION` 113 → 115，重新生成契约快照。
- **运行期**：保存后已启用的插件走与更新相同的 generation 切换路径，按新设置重启用；重启失败保留旧 Worker 与旧设置。设置经 `host.init` 的 `settings` 快照进入插件，插件通过 `ctx.settings.get` 读取。
- **界面**：Host 插件行新增「设置」，对话框按字段描述渲染表单，必填与数字格式在本地先行拦截，服务端错误显示在对话框内。
- **偏差（G4 第 1 项未做）**：命令映射工具延后。产品没有面向第三方命令的命令面板，插件命令没有可落入的入口；命令指向的工具已通过 Tool Broker 暴露给模型。等命令面板落地后再接。
- **测试**：schema 归一化与校验的单元用例；模块级集成用例覆盖保存后重启、工具读到新设置、越界设置被拒且设置文件不变。

### G5：Host 插件更新、回退与卸载（2026-12-31）

- **两阶段安装**：安装拆成 stage 与 commit。stage 只把新版本复制到 `plugins/installed/<id>/<version>`（staging 后原子移动）并给出候选记录，commit 才写注册表并按「当前版本 + previous」清理旧版本目录；已启用插件的启用状态由旧记录沿用，不再因更新回落为停用。
- **按代次切换**：更新的候选 Worker 先在旧 Worker 仍运行时启动，就绪后才提交注册表、撤销旧工具注册、drain 旧 Worker 并按新 generation 注册工具；候选启动失败时丢弃候选目录、注册表与旧 Worker 均不变，调用方收到 `extensions.host_plugin_update_failed` 与旧版本号。
- **回退**：注册表记录 `previous`（版本、安装目录、摘要）；启动或重新加载失败且存在 previous 时回退到上一版本继续运行，删除失败版本目录，并记录警告日志。
- **drain/cancel**：Worker 客户端记录进行中的工具调用，切换或停用时先等待这些调用结束，超时后取消除未完成的调用并报 `extensions.host_plugin_cancelled`。
- **重新加载**：新增 `hostPlugins.reload`，按已安装文件重启 Worker；插件未启用报 `extensions.host_plugin_disabled`。设置页 Host 插件行增加「重新加载」，安装入口改为「安装或更新本地插件」。
- **数据保留**：安装时建立 `plugins/data/<id>` 并经 `host.init` 的 `dataDir` 交给 Worker，卸载只删程序文件与注册记录，数据目录保留。
- **契约**：`PROTOCOL_VERSION` 112 → 113，新增 `host_plugin_update_failed` 与 `host_plugin_cancelled`，重新生成契约快照。
- **测试**：注册表层覆盖更新后 previous 与目录保留、回退删除失败版本、丢弃候选不改注册表、卸载保留数据目录；模块级集成用例覆盖更新后新版本工具生效、候选失败保留旧版本与列表状态、reload 重启（以插件写出的激活次数核对）与未启用时拒绝 reload。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（见提交时的全量结果）。

### G3d：Host 插件管理界面（2026-12-31）

- 设置页「插件」新增 Host 插件分区：列出来源、版本、运行状态、工具数量与错误，支持启用/停用、卸载与从本地目录安装；安装前提示只复制文件、不执行安装脚本，并说明 Host 插件以当前用户权限运行。
- 会话同时订阅 `plugins.changed` 与 `hostPlugins.changed`，状态与清单在运行期自动刷新。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test modules/extensions`（30 pass）。

### G3c：Host 插件生命周期与工具 Broker（2026-12-31）

- **生命周期**：新增 `HostPluginManager`，install / enable / disable / uninstall 驱动 Worker 启停；`enabled` 表示用户期望状态，运行状态单独展示（starting / active / failed）；Core ready 时按 enabled 恢复，失败只记日志，不阻塞其他 Core 模块；卸载先停 Worker 再删文件。
- **工具 Broker**：启用后按 `host_<plugin>_<tool>` 生成稳定别名并动态注册到引擎，输入 schema 由清单 JSON Schema 转换，approval 按分类映射（read / write / exec，ask 按 exec）；执行时查找当前运行实例，插件停用或卸载后旧会话的调用报 `extensions.host_plugin_disabled`。
- **契约**：`HostPluginInfo.status` 扩展为 installed / disabled / starting / active / reloading / degraded / failed，新增 `host_plugin_disabled` 错误码；`PROTOCOL_VERSION` 111 → 112。
- **测试**：模块级集成用例覆盖启用后进入 active、工具经 Broker 路由到真实 Worker 进程、停用后工具撤销与状态回退；FakeEngine 暴露 `toolSpecs` 供测试直接执行已注册工具。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（953 pass / 1 skip）。

### G3b：Worker 工具执行通道（2026-12-31）

- **协议**：新增 `tool.execute` 与 `tool.progress`，执行参数、进度与结果都有 Schema；`callId` 关联进度，取消经 RPC 的 `$/cancelRequest` 传到工具处理函数的 signal。
- **Worker 侧**：工具结果接受字符串或 `{ text, details?, isError? }`，其余拒绝；未注册工具报 `method_not_found`；处理函数抛错按 RPC 错误回传。
- **Core 客户端**：`executeTool` 只在 active 状态可调用；超时映射 `host_plugin_timeout`，进程退出映射 `host_plugin_crashed`，插件停用后映射 `host_plugin_unavailable`。
- **验证**：集成用例启动真实子进程覆盖结果透传、`isError`、工具抛错、调用超时与停用后拒绝五条路径；`bun run typecheck`、`bun run lint`、`bun test modules/extensions/src/core/host`（15 pass）。

### G3a：冻结后的动态工具注册（2026-12-31）

- 引擎契约新增 `registerDynamicTool`：工具表冻结后仍可注册与撤销，供 Host 插件在运行期提供工具；冻结前调用等价于普通注册，冻结后原 `registerTool` 仍抛 `engine.tools_frozen`，一致性用例继续覆盖该约束。
- omp 引擎、ARP 管理器与 Runtime Worker 增加 `engine.registerDynamicTool` 通道（ARP 版本 4 → 5）；FakeEngine 在开会话时复制工具表，保证旧会话看不到后加的工具。
- `AgentToolRegistry` 增加 `registerDynamic`，仍由引擎判定状态。
- 一致性用例新增 `C-DYNAMIC-TOOL`：冻结后注册的工具可在新会话中真实执行。
- **验证**：`bun run typecheck`、`bun test packages/engine-omp packages/testing packages/runtime`（368 pass）。

### G2：Host 插件 Worker 与握手（2026-12-31）

- **Worker 协议 v1**：`plugin.hello` / `plugin.ready` / `plugin.failed` / `plugin.log` 与 `host.init` / `host.shutdown`，沿用 rpc 帧协议；插件进程 stdout 只承载协议帧，插件自身的 console 输出与意外写入转到 stderr。
- **入口**：新增 `@poietica/extensions/worker` 子入口与 `poietica-core plugin-worker` 子命令；开发与测试环境按 bun 运行时启动同一入口，生产环境启动 Core 自身可执行文件。
- **Core 客户端**：spawn → hello 校验协议、插件 id 与 API 版本 → `host.init`（事件白名单与设置快照）→ `plugin.ready`（工具清单）→ active；启动超时、激活抛错与进程崩溃分别映射为 `extensions.host_plugin_timeout` / `host_plugin_load_failed` / `host_plugin_crashed`，停止时先发 `host.shutdown`，超时后强杀。
- **契约**：新增 4 个 Host 插件运行期错误码，`PROTOCOL_VERSION` 110 → 111。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（949 pass / 1 skip）；Worker 集成用例启动真实子进程覆盖握手成功、激活抛错、就绪超时、API 不兼容与中途退出五条路径。

### G：Host 插件 V1 清单与安装（2026-12-31）

- **契约**：Extensions 增加 `hostPlugins.list` / `install` / `uninstall` / `setEnabled`、`hostPlugins.changed` 与 `HostPluginInfo`，新增 6 个稳定的 `extensions.host_plugin_*` 错误码；`PROTOCOL_VERSION` 109 → 110。
- **清单**：`poietica.plugin.json` 包含 id、name、version、apiVersion（V1 只接受 1）、entry、description、publisher 与 contributes（tools/commands/events/settingsSchema）；entry 必须是目录内的 `.js`/`.mjs` 相对路径；工具分类缺省 `ask`、超时缺省 30 秒且上限 300 秒；命令必须指向已声明工具；事件禁止通配符；API 版本不匹配直接拒绝，不安装也不执行。
- **安装事务**：realpath 校验源目录、拒绝越界符号链接与 entry、复制到 staging、按文件树计算 sha256、原子移动到 `plugins/installed/<id>/<version>` 后写注册表；安装后状态为 installed/disabled，不执行任何插件代码；同 id 同版本重复安装报 `extensions.host_plugin_already_installed`。
- **注册表**：`plugins/registry.json` 原子写入；损坏时报 `extensions.host_plugin_registry_corrupt` 且不改写原文件；数据目录新增 `hostPluginsDir` 与 `hostPluginsRegistryFile`。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（944 pass / 1 skip）。

### E：页面状态归位 Domain UI（2026-12-31）

- 模型、用量、存储、Python、模型角色、MCP、插件、agent 设置与已归档页面的会话改由页面组件在挂载时创建、卸载时 dispose；AppData 不再持有这些会话与 `ensure*` 方法，设置导航也不再预建页面会话。
- 用量页在路由挂载时启动会话（页面自身不加载）；agent 设置会话自行订阅 `agentSettings.changed`，不再由 AppData 代为刷新。
- 归档与取消归档不再手动刷新已归档页：页面挂载时读取最新列表；技能会话保留在应用作用域，因为右坞技能文档面板与命令面板都要读它；自动化、文件、审查与 PR 会话同样保留在应用作用域。
- 验证：`bun run typecheck`、`bun run check:nsh`、`bun test`（934 pass / 1 skip）。

### F：OMP 插件管理入口（2026-12-31）

- **契约**：Extensions 增加 `plugins.marketplaces`、`plugins.addMarketplace`、`plugins.refreshMarketplace` 与 `PluginMarketplaceInfo`，新增错误码 `extensions.marketplace_not_found`；`PROTOCOL_VERSION` 108 → 109 并重新生成契约快照。
- **引擎端口**：`PluginsPort` 增加三个市场方法；`list()` 合并 npm 插件与市场安装插件（项目档覆盖用户档时只保留项目项），`install`/`uninstall`/`setEnabled` 按注册 id 分发到 `MarketplaceManager` 或 `PluginManager`；npm 路径改动后调用 `clearPluginRootsAndCaches`，让新建会话读到新启停与卸载结果；市场目录按 `name@marketplace` 生成可安装 id，单个市场目录读取失败时跳过并记日志。
- **Desktop**：设置页新增「插件」（`extensions.plugins`），包含已安装列表（启停、卸载确认、版本与来源路径）、插件市场列表与添加/刷新、市场插件搜索与安装确认；`plugins.changed` 触发页面重载与命令目录刷新。
- **生效语义**：omp 19.8.6 在会话创建时读取启停清单，未提供 `/reload-plugins`；页面标注改动对新建会话生效，运行中的会话继续使用已加载插件，以满足 reload-required 的显式提示。
- **升级门禁**：`check:omp-upgrade` 纳入插件 API 导出、`PluginManager` 与 `MarketplaceManager` 原型方法；`packages/engine-omp/src/ports/__tests__/plugins.test.ts` 覆盖 DTO 映射与清单读取。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（934 pass / 1 skip）。

### 深度重构：安全修复与包合并（2026-12-31）

按外部审查方案执行的第一批结构性改动。原则是线上协议与数据库事实不变，源码按耦合强弱重新成包。

- **行为修复**：复合 Shell 命令不再因只读前缀整体放行（含连接符、管道、重定向、换行、子命令与转义）；本会话工具授权绑定 `policyEpoch`，姿态变化即作废；`withdraw`/`setQueueModes`/`setThinking`/`setPosture`/`respond` 改为等待 Worker 确认并返回权威快照，Core 确认后才落库；凭据库只有 `ENOENT` 视为空库，损坏与不可读分别报 `secrets.vault_corrupt` / `secrets.vault_unreadable` 且不改写原文件；Desktop 收到 `core.ready` 比对 `PROTOCOL_VERSION`，不一致进入 `incompatible` 并拒绝业务请求。
- **线协议**：ARP 版本 4（`session.call` 对控制方法返回 `{controls|queue|interactions}` 快照）；`PROTOCOL_VERSION` 108（`core.ready` 增加 `dataMode` 与 `containment`）。Core Module ID、表名、设置键、Outbox topic 均未改变。
- **包合并**：54 个工作区收敛到 43（apps 2 + features 27 + packages 14）。`platform-kit`/`stream-kit` 并入 foundation；`module-graph` 与 `service-token`/`service-registry` 归 core-kernel（`./services` 子入口给功能 core-api）；`runtime-protocol`/`agent-model`/`runtime-manager`/`runtime-kernel`/`runtime-layout`/`omp-types` 合并为 `@poietica/runtime`（`contract`/`model`/`manager`/`kernel`/`layout`/`omp-types` 子入口，无根 barrel）；`contract-kit` 并入 `rpc/contract`，`protocol` 改名 `api`；`fs-kit`+`storage-sqlite` → `storage/files|sqlite`，`process-kit`+`sandbox-win` → `process`+`process/windows-job`，`diff` → `git/diff`；`design-system`+`workbench` → `ui/controls|workbench`；`test-kit`+`engine-testkit` → `testing/core|runtime`。
- **依赖边界调整**：`packages/runtime/src/omp-types` 与 engine-omp 同为 `@oh-my-pi/*` 的唯一入口（纯类型叶子，避免 runtime ↔ engine-omp 环）；`product-model` 提到 L2，`testing` 提到 L3；同层白名单收敛为 `git→process`、`runtime→process`、`product-model→runtime`、`core-kernel→testing`、`engine-omp→testing`。
- **nsh 启动**：`apps/desktop/nsh.json` 的 `capabilities.process.execute` 只授权裸程序名 `poietica.exe`，开发版由 `tooling/nsh/nsh.ts` 把 `apps/core/dist` 注入 PATH 最前，spawn 按名字解析到构建产物；`nsh run` 不再改写 `nsh.json`，强杀也不会留下个人绝对路径（旧版本残留的 `dev-core` 条目在下次启动时清掉）。开发版的 assets 由 HTTP 提供，`asset:/core/poietica.exe` 只在发布版可用。`core:build` 同步 `apps/desktop/core` 时写回 `.gitkeep`，构建不再让工作树出现删除。压缩包与安装器仍由 `nsh package` 生成。
- **CI**：新增 `bun run check:nsh`（生成 `.nsh` → `tsc -b` 产出声明 → `nsh check apps/desktop`），CI 先跑它再跑 `bun run all`；nsh CLI 固定 0.12.0。
- **与方案不一致**：`windows.assets` 只接受目录（源码事实，已按官方文档落地），`process.execute` 只接受字面量程序名或绝对路径，因此开发版 capability 必须在运行时生成；`workbuddy`、`workbuddy-client` 两个工作区不在审查方案的 54 个清单内，本轮保持原位。
- **未完成**：ARP 反射方法表替换（B2）、业务域合并（D）、AppData 解聚（E）、OMP 插件管理界面（F）、Host Plugin V1（G）。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（924 pass / 1 skip）。

### D7：features → modules 与包名统一（2026-12-31）

- 目录 `features/*` 机械改名为 `modules/*`，包名 `@poietica/feature-*` 统一为 `@poietica/*`（11 个域：system、workspace、conversation、agent、insights、automations、browser、extensions、intelligent-ui、review、terminal）。
- 工具链同步：工作区 glob、`tsconfig.tests.json`、dependency-cruiser 的路径与包名、`manifest-coverage`、`ratchet` 扫描根与基线、`refs` 的包目录解析、脚手架与 biome 覆盖路径、AGENTS/README/ARCHITECTURE 都指向 `modules/` 与 `@poietica/*`。
- 说明：Windows 上 `features` 目录被进程占用，整目录改名失败，改为按 git 跟踪文件逐个 `git mv` 到 `modules/`，历史保留；空目录随后删除。

### D5：Insights 域合并（2026-12-31）

- **原 workspace**：`features/usage`、`features/audit`（2 → 1）。
- **新 Domain 路径**：`features/insights`（现 `modules/insights`），子入口 `contract`（usage / audit）、`core`（`insightsCoreModules`）、`ui` 与 `ui/session`。
- **保留的 Core Module ID 与契约**：`usage`、`audit` 不变，方法与表名不变；启动顺序为 usage → audit，都在 conversation 之后。
- **依赖方向**：Insights 单向消费 Conversation 的 Journal 查询，Conversation 不 import Insights。
- **验证**：`bun run typecheck`、`bun run lint`、`bun test`（922 pass / 1 skip）。

### D3：Conversation 域合并（2026-12-31）

- **原 workspace**：`modules/conversation`、`modules/threads`、`modules/runs`、`modules/timeline`、`modules/journal`、`modules/composer`、`modules/attachments`（7 → 1）。
- **新 Domain 路径**：`modules/conversation`，子入口 `contract`（`conversationContract` + 独立 `attachmentsContract` 聚合）、`services`（六个原 core-api 合并）、`core`（导出 `conversationCoreModules` 与单个模块）、`testing`（测试与基准需要的 Journal/Thread 仓库构造与 `TimelineChannel`）、`ui` 及 `ui/sidebar`、`ui/composer`、`ui/slash`、`ui/controls`、`ui/attachment-draft`。
- **保留的 Core Module ID**：`attachments`、`threads`、`runs`、`timeline`、`journal`、`conversation`；各自 migration owner、表名、Outbox topic 与设置键不变。契约 id 仍为 `conversation` 与 `attachments`，方法名不变，RPC 快照未改。
- **启动顺序**：`conversationCoreModules` 按 attachments → threads → runs → timeline → journal → conversation 展开，解析后 conversation 仍排在 workspaces、checkpoints 之后。
- **偏差**：原计划 D3b 要求域内不再经 Token 互相获取、改由 Domain composition 直接构造。本轮先完成合并与 `core-api → services` 的更名，域内仍保留既有 Token 与模块 setup 装配；跨包 Token 已不存在，直接构造留待后续单独提交，避免在同一次迁移里改动会话运行路径。
- **依赖边**：`apps/core`、`apps/desktop`、`packages/api`、`agent`、`audit`、`automations`、`intelligent-ui`、`review`、`usage` 与基准脚本的旧包依赖合并为 `@poietica/conversation`；feature tiers 里只保留 `conversation`（3 级）。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（922 pass / 1 skip）。

### D2：Agent 域合并（2026-12-31）

- **原 workspace**：`modules/models`、`modules/agent-settings`、`modules/policy`（3 → 1）。
- **新 Domain 路径**：`modules/agent`（`@poietica/agent`），子入口 `contract`（models / agent-settings / policy 三个契约聚合）、`services`（原 `policy/core-api`）、`core`、`ui` 与 `ui/roles`、`ui/session`、`ui/settings`、`ui/settings-session`。
- **保留的 Core Module ID**：`models`、`agent-settings`、`policy`；迁移 owner、表与设置键（`policy.preset`）不变。启动顺序变为 models → agent-settings → journal → policy。
- **依赖方向**：`policy` 继续通过 `journal` 的公开服务写审计，Agent 单向依赖 Conversation 的 journal；Conversation 不反向 import Agent Core。
- **依赖边**：`apps/core`、`apps/desktop`、`packages/api` 的三条依赖合并为 `@poietica/agent`；feature tiers 里 `agent` 记为 4 级（依赖 journal 1 级与 system 0 级）。
- **验证**：`bun run typecheck`、`bun run lint`、`bun test`（921 pass / 1 skip）。

### D1：System 域合并（2026-12-31）

- **原 workspace**：`modules/settings`、`modules/preferences`、`modules/secrets`、`modules/platform`、`modules/python`（5 → 1）。
- **新 Domain 路径**：`modules/system`（`@poietica/system`），子入口 `contract`（settings / preferences / secrets / python / diagnostics 五个契约聚合）、`services`、`core`、`ui` 与 `ui/keymap*`、`ui/python`、`ui/about`、`ui/storage`。
- **保留的 Core Module ID**：`settings`、`preferences`、`platform`、`python`；各自保留 migration owner 与 SQL，表名不变。`platform` 模块与契约 id 不变（目录改叫 diagnostics），避免改 migration owner 与 RPC 方法。
- **保留的 Contract id 与方法**：`settings`、`preferences`、`secrets`、`python`、`platform` 五个契约原样聚合，方法名与通知名不变；RPC 快照未改。
- **凭据库**：`modules/secrets/src/vault` 的 nsh 文件实现与 `secret-cipher` 一起移到 `apps/desktop/src/host/secrets/{vault,cipher}.ts`，测试跟到 `apps/desktop/src/host/secrets/__tests__/vault.test.ts`；System Contract 只留 DTO 与错误码。
- **依赖边**：`apps/core`、`apps/desktop`、`packages/api`、`agent-settings`、`extensions`、`models`、`policy` 对五个旧包的依赖合并为 `@poietica/system`；`feature-tiers` 里 system 记为 0 级。`settings/core-api` 更名为 `system/services`，依赖巡航与装配检查同时接受 `core-api` 与 `services`，其余域在 D3b/D7 跟进。
- **启动顺序**：system 的四个模块在清单里成组前置，解析后的顺序为 settings → preferences → platform → python → 其余，依赖关系不变；`apps/core` 的启动顺序快照同步更新。
- **验证**：`bun run typecheck`、`bun run lint`、`bun test`（921 pass / 1 skip）、RPC 快照测试通过。

### Core 装配与内核设施收敛（2026-12-31）

方案 D8 的落地记录。目标是让装配与描述符只保留一处事实，并删掉没有消费者的内核设施。

- **显式装配**：`apps/core/src/composition/modules.ts` 直接列出 23 个 Core 模块，`packages/api/src/contracts.ts` 直接列出 21 个功能契约；`tooling/assembly` 与 `bun run assembly:*` 已删除。替换前用脚本比较过模块 ID 集与 `sortModules` 解析后的启动顺序，二者完全一致（23 个模块、顺序相同）。
- **删除重复元数据**：手写 `tier`、描述符 `kind`/`processes`/`hasContract`、`modules/*/package.json` 的 `poietica.kind` 与 `CoreModule.kind` 全部删除。启动顺序只由 `dependsOn` 的拓扑排序决定；重复 ID、缺失依赖、自依赖、成环、非法 ID 仍在校验范围（`module-graph` 用例保留）。功能包之间的层级约束保留在 `tooling/depcruise/feature-tiers.json`，装配遗漏由 `manifest-coverage` 拦截。
- **删除无消费者的内核设施**：`jobs`/`jobHandlers`/`idempotency`/`workflows`/`workflowHandlers` 从 `CoreModuleContext` 与启动路径移除，没有任何功能调用过它们；跨模块事实继续走 `kernel_outbox`。`kernel_jobs`、`kernel_workflows`、`kernel_idempotency` 三张表不再创建，既有库里同名表原样保留、不再读写（ADR-016）。
- **生命周期**：`lifecycle.onReady(fn, 'core' | 'degradable')`，核心级步骤失败中止启动并以 `kernel.startup_failed` 上报（Core 退出码 5），可降级步骤失败只发 `core.notice`；只读数据模式下跳过核心级步骤（修复型步骤无法写库）。conversation 的中断 Run 对账与 workspaces 的工作树对账是核心级，其余保持可降级。关闭时先停 outbox 分发器并等待进行中的一轮投递结束，再排空在途请求。
- **行为变化**：就绪前修复失败会阻止 Core 就绪，Desktop 看到的是启动失败而不是带着不一致状态继续运行。这是方案「ready hook 区分核心与可降级能力」的直接结果。
- **验证**：`bun run typecheck`、`bun run lint`、`bun run check:nsh`、`bun test`（918 pass / 1 skip）；新增 `packages/core-kernel/src/__tests__/lifecycle.test.ts` 覆盖四个场景。

### 打开对话性能优化（2026-12-31）

- **Core 冷读快照缓存**：`TurnService` 按 `(threadId, agentId)` 缓存 Journal 折叠后的 `ThreadState`（最多 8 条，按最近使用淘汰）；重复 `timeline.subscribe` 与 `timeline.page` 直接复用缓存，新事件只读取 `seq` 之后的增量并折叠进缓存。Journal 为空、水位落后或清空时丢弃缓存，按原逻辑回退 omp 会话文件；线程移除时通过 `forgetThread` 清理缓存。活会话仍走 `live.page`，缓存只服务冷读路径。页切片逻辑抽成 `pageFromThreadState`，`pageFromJournal` 复用同一实现。
- **轮次导轨虚拟化**：`ConversationMinimap` 的刻度容器由 `Scroll` 加全量 `Each` 改为 nsh `List`（固定行高 `RAIL_PITCH_PX`、`initialScrollIndex` 定位当前轮、`scrollToIndex` 居中），只挂载可视区域与缓冲刻度；新增 `railScrollTop` 负责居中与两端钳制。
- **桌面端打开顺序**：`openThread` 先发出 `timeline.subscribe`，会话就绪后再在当前会话仍匹配时触发 `review.turnChanges`；`git.reconcile()` 只在跨工作区打开时调用，同一工作区内切换对话不再重复请求 `git.status` / `git.review` / `git.branches`。
- **偏差**：`scripts/bench` 新增 `POIETICA_BENCH_CORE_EXE`，开发实例占用 `apps/core/dist` 时可用探针版产物跑进程基准；`process` 套件新增 120 轮线程首次打开、重开与翻页场景（每轮 4 次工具调用、4 KiB 输出，每 12 轮 96 KiB 外置，共 1920 事件），`nsh` 套件新增 120 轮对话挂载场景（`thread-bench.tsx` 抽出参数化入口）。
- **前后对比**（进程基准 `bun run bench -- --quick --runs 3 --only process`，改动前后连续 A/B 采样中位）：

  | 场景                             | 改动前   | 改动后   | 变化                       |
  | -------------------------------- | -------- | -------- | -------------------------- |
  | 首次打开 120 轮对话（subscribe） | 35.24 ms | 37.45 ms | 基本持平（采样波动范围内） |
  | 重新打开 120 轮对话（subscribe） | 24.65 ms | 8.54 ms  | −65.4%                     |
  | 翻看更早历史（timeline.page）    | 20.71 ms | 6.63 ms  | −68.0%                     |

- **前后对比**（界面无头基准 `bun run bench -- --quick --only nsh`，两次采样中位；120 轮场景每轮思考/工具/回复）：

  | 场景                   | 改动前 ops | 改动后 ops | 改动前 mountItems | 改动后 mountItems | 改动前 layouts | 改动后 layouts |
  | ---------------------- | ---------- | ---------- | ----------------- | ----------------- | -------------- | -------------- |
  | 长对话挂载（30 轮）    | 2543       | 2506       | 2334              | 2390              | 1101           | 1138           |
  | 超长对话挂载（120 轮） | 4213       | 2686       | 3130              | 2512              | 1201           | 1186           |
  | 长对话回滚             | 166        | 171        | 595               | 624               | 61             | 67             |

  120 轮挂载的 ops −36.2%、mountItems −19.7%，挂载成本不再随轮次数量线性增长；30 轮挂载与回滚差异在采样波动范围内。

- **验证**：`bun test modules/conversation modules/runs modules/timeline modules/threads`（126 pass）、`bun run all`（911 pass / 1 skip）、`bun run nsh check apps/desktop`；临时 nsh 测试验证 120 轮导轨虚拟化、当前轮定位与滚动（验证后删除）。

### 界面性能优化（2026-12-31）

按 nsh 性能规则（状态写入、行函数开销、信号读取范围、List 虚拟化、闭包捕获、处理函数与缓存失效、动画有界性）检查无头基准与高频交互路径：

- **侧栏**：`groups` / `rows` 改为 `computed`；工作区分组一次遍历同时统计线程数、最近更新时间与可见线程，取消每个工作区的重复过滤与 `Math.max` 展开；滚动与指针跟踪状态（`listBox` / `scrollState` / `barPointer`）改为普通变量，指针移动与滚动不写信号；`liveNow()` 提到 `Sidebar` 层共享，去掉每个会话行的 effect 与 `elapsed` `computed`；会话行右键菜单由每行常驻的 `nsh-ui` `ContextMenu`（trigger 槽、`CloseFocus` effect、`provide_menu_look` `computed` 与多个信号）改为 `ThreadItem` 的 `onContextMenu` + `Menu.popup`，删除 `ThreadMenuAction`；工作区头部的“新建对话”与“工作区操作”只在悬停时挂载，未悬停时以同宽占位保持布局。
- **轮次导轨**：刻度改用 `nsh/base` 的 `Button`（保留角色、焦点、键盘与无障碍属性）；`active` 收敛为 `computed`，切换当前轮时只有布尔值变化的刻度更新样式与无障碍属性；脉冲动画拆为仅在忙碌刻度挂载的 `PulsingBar`，静止刻度不再创建 `AnimatedValue`、effect 与 `AnimationBindings`。
- **对话视图**：`changesFor` 改为按 `turnChanges()` 构建 `computed` 映射；过程组摘要与差异统计改为 `computed`；滚动位置持久化从 `onScroll` 移到 `onScrollEnd`，滚动过程不再逐事件调用 `measureScrollPosition` 与延迟写盘。
- **回复操作**：`ReplyActionHost` 的复制、分叉、重写按钮仅在可见（最新轮、悬停或聚焦）时挂载，隐藏状态保留同高行容器与透明度过渡。
- **共享时钟**：新增 `packages/design-system/src/live-second.ts`，按活跃条件引用计数共享一个秒级 `setInterval`；`RunningStatus`、`GoalCapsule`、`ActivityStatusChip` 改用 `liveSecond()`。
- **审查页**：`review-dock` 的 `shown` 与 `pr-page` 的 `entries` / `visible` 改为 `computed`，列表与树视图共用一次筛选结果。
- **偏差**：`MinimapTick` 直接使用 `nsh/base` 的 `Button`（与 `Mascot` 同类例外；导轨常驻 30 个刻度，`nsh-ui` `Button` 的悬停信号、主题状态绑定与焦点环开销占比过高）；侧栏会话右键菜单改用系统菜单 `Menu.popup`（与输入框、富文本编辑器右键菜单一致），外观与 `nsh-ui` 下拉菜单不同。
- **前后对比**（`bun run bench -- --quick --only nsh`，同机连续 A/B 采集，基线 `artifacts/bench/perf-before-nsh.json`，结果 `artifacts/bench/perf-after-nsh.json`）：

  | 场景           | ops                   | mountItems            | layouts               |
  | -------------- | --------------------- | --------------------- | --------------------- |
  | 侧栏大列表挂载 | 2606 → 2132（−18.2%） | 3160 → 2182（−30.9%） | 766 → 760             |
  | 侧栏列表滚动   | 136 → 117（−14.0%）   | 196 → 144（−26.5%）   | 51 → 51               |
  | 侧栏搜索过滤   | 142 → 97（−31.7%）    | 354 → 283（−20.1%）   | 52 → 46               |
  | 长对话挂载     | 3270 → 2394（−26.8%） | 2969 → 2255（−24.0%） | 1146 → 1024（−10.6%） |
  | 长对话回滚     | 1541 → 245（−84.1%）  | 888 → 787（−11.4%）   | 145 → 123（−15.2%）   |
  | 流式增量       | 21 → 21               | 43 → 43               | 44 → 44               |

  trace 全部提交 232 → 213 次，中位耗时 0.851 → 0.732 ms，p95 7.037 → 4.270 ms；无头首帧总耗时首页 154.8 → 124.8 ms、侧栏 192.3 → 163.3 ms、对话 187.6 → 158.9 ms。`thread.mount` 的提交拆分随异步挂载时序变化，跨运行计数存在波动，上表为同机连续 A/B 采集值。

- **验证**：`bun run nsh check apps/desktop`、`bun run lint`、`bun test modules/conversation modules/threads modules/review`（141 pass）。

### nsh 0.12 升级（2026-12-30）

- **版本**：本机 nsh CLI 0.11.1 → 0.12.0；`apps/desktop/nsh.json` 的 `"nsh"` 0.11 → 0.12；`apps/desktop/ext/poietica-native` 的 `nsh-core` 0.11.0 → 0.12.0（传递更新 `nsh-macros` 0.12.0、`read-fonts` 0.47.0、`skrifa` 0.50.0、`unicode-segmentation` 1.14.0）；`nsh update` 把 `nsh-ui` 0.2.0 → 0.2.1、`kubai-icons-nsh` 0.36.0 → 0.36.1，`nsh.lock` 同步。
- **右键菜单**：0.12 用 `contextMenu` 取代 `selectionMenu`，菜单项整体替换系统菜单。可选 `View` 直接传 `contextMenu={SELECTION_CONTEXT_MENU}`（`copy` / `selectAll` 角色由平台执行选区操作）；`TextView` 传 `contextMenu`（内置 `copy` 加自定义 `selectAll`）并用 `onContextMenuSelect` 调用 `selectAll`；`TextField` 与富文本编辑器的右键菜单改用 `Menu.popup`。删除 design-system 自绘的 `ContextMenuHost` / `openContextMenu` / `selectableAreaMenu` 与 `apps/desktop` 的 `ContextMenuHost` 挂载，`textSelectionMenu` 收拢为 `selection-menu.ts` 中的 `TextView` 接线。
- **不适用项**：`RichEditor` 不插入图片、忽略 `run` 返回值；未使用 `DataTable`、`Resizable`、`nsh-extra`；`TitleBar` 未设水平内边距；窗口使用隐藏标题栏，`Menu.setApplicationMenu` 在根 `effect` 中随快捷键表重建（0.12 的窗口批处理覆盖该时序）；应用含自有 Rust crate 与 nshm，`nsh package` 不走纯 TSX 的 Link Kit 部件裁剪，`nsh.json` 的 `features` 不适用；nshm 均来自 crates.io 与本地路径，不涉及 Git `nsh.lock` 目录重写。
- **nsh-ui 0.2.1**：主题未使用已移除的六个 `Button` 边框/高光令牌；未使用 `FieldTitle`、`FieldLabel`、`TabsContent`、`FileUpload`、`AvatarBadge`；`Progress` 无文字子项；`Tree` 选中行覆盖缩进引导线为官方既定视觉变化。
- **验证**：`bun run nsh check apps/desktop`、`bun run nsh build apps/desktop` 通过；`bun run all` 898 pass / 1 skip；`bun run nsh:test` 报 `no test files`。顺带用 `bun fmt` 修复三个已提交文件的格式漂移（`automation-list.tsx`、`thread-view.tsx`、`mcp-page.tsx`）。

### 删除旧版本兼容与双轨代码（2026-12-29）

- **背景**：项目没有真实用户，不做跨版本数据兼容，也不保留旧接口形状与并行实现。
- **迁移**：各模块迁移链折叠为单条 `init`（automations、conversation、workspaces、review、usage、settings、journal；policy 不再建表），删除已发布 schema 基线 `apps/core/schema/released/`、`schema:snapshot` 脚本与 `apps/core/src/schema-snapshot.ts`，删除 storage-sqlite 旧库无指纹列时的补列与补记逻辑；保留迁移前备份、事务回滚、只读打开与迁移指纹核对（开发期防漂移）。
- **旧数据路径**：删除 python 启动清理旧 `tools/python` 与 staging 残留及 `DataLayout.pythonDir`；删除 agent-settings 把 omp 配置明文凭据搬进凭据库的 `storedSecrets` 迁移与端口方法；删除 journal 一次性存量压缩（`compact`、`journal_meta`、`compaction_version`）；删除 runs 冷读时从会话文件逐页回填 Journal（`journal-rebuild.ts`）；删除退役模块机制（`retiredCoreModules` / `retiredModules` / `purgeRetiredModules`）。
- **双轨**：automations 规则计划不再写兼容 cron，删除 `compatCronOf` 与旧存盘无 rule 时保留规则的 `mergedSchedule`，interval 视图不再携带 cron；浏览器契约删除 16 个无调用方的旧宿主 `browser.*` 方法与 2 个通知（客户端由 `BrowserRuntime` 实现），只留 `browser.relayEndpoint`，`PROTOCOL_VERSION` 升到 106。
- **保留**：models 把 omp 凭据表中的 API Key 搬入凭据库（omp 浏览器登录仍写入 `api_key`，登录后 `adoptKeys` 依赖它）；`omp-resolve-compat.ts` 与构建期 `omp-legacy-pi-modules` 桩（随包 omp 19.8.6 仍注册旧 pi 说明符重写）；内置技能目录同步（每次启动镜像当前技能）。
- **影响**：本地旧库的迁移指纹与当前 `init` 不一致，需删除 `%APPDATA%\Poietica` 下的数据库重建；对应旧迁移与旧路径测试删除或改写。

### 图标库替换为 Kubai Icons（2026-12-28）

- **应用界面**：`packages/design-system` 的 `Icon` 从 `nsh-icon` + `nsh-icon-lucide` 换成 `kubai-icons-nsh` 的线性（line）风格；`Icon` 组件保持 `name` / `color` / `size` 接口与 16pt 默认尺寸，`IconName` 直接使用 Kubai 图标原名，调用方全部改用对应名称（29 个缺失旧名按语义换成最接近的 Kubai 名称，8 个自绘 data URI 图标换成 Kubai 图标）；传 `hover={false}` 保持静态。
- **智能界面随包库**：`lucide` 换成 `kubai-icons` 双色面性风格（MIT），`generate-vendor.ts` 用 `Bun.build` 把 `kubai-icons/duotone` 打包为挂到全局 `kubai` 的 IIFE 内嵌，`INTELLIGENT_UI_LIBRARIES` 条目改为 `kubai-icons`，指南补充 `kubai.createIcon` / `kubai.replaceIcons` 用法。
- **未做**：未启用图标悬停动效。

### 右坞终端会话与标签重构（2026-12-28）

- **标签命名**：标题改为按当前打开的终端顺序派生，只有一条时为「终端」，多条时为「终端 1」「终端 2」……，关闭后重排；内部 id 仍用递增序号保持身份稳定，标题不再取序号，关闭后重开不再出现「终端 2」「终端 3」。
- **每标签独立终端**：`TerminalDockPanel` 按标签挂载独立 `Terminal` 并以 `display` 切换显隐，切换标签或右坞面板不再重建画面与重放 200k 回滚文本，回滚、备用屏与光标保留；历史缓冲只在该面板卸载后重挂载时回放。右坞把终端层常驻挂载（`dock-terminal`），切到文件、审查等面板只隐藏。
- **启动尺寸**：对齐 Alma 的 Windows ConPTY 处理，`open()` 先建标签，等 `Terminal` 首次 `onResize` 拿到实际网格后再以该尺寸启动 PTY（写入前仍未启动时按默认网格兜底），避免先按默认尺寸绘制提示符后再缩放。
- **官方能力**：接入 `Terminal` 的 `onTitleChange`（程序标题作为标签提示）、`TerminalRef.focus()`（新建、切换标签或终端面板重新可见时聚焦当前终端）与 `TerminalPalette`（前景、背景与 16 个 ANSI 色取 `terminal-*` 令牌）；标签状态更新用 `batch`。
- **归属与关闭**：`TerminalRuntime` 从根组件移到 `AppData`，随 `AppData.dispose()` 释放，热重载不再销毁终端；标签 × 与键盘 `terminal.closeActive` 共用 `closeTerminalTab`，最后一条关闭时让出终端面板。
- **未做**：不持久化终端会话（进程随应用退出），不加关闭前确认（`LocalPty` 无前台进程信息），不改原生 `LocalPty` 轮询协议。
- **验证**：`bun test modules/terminal`、`bun run all`、`bun run nsh check apps/desktop`、`bun run nsh build apps/desktop`。

### 自建工具提示词改为内置技能（2026-12-28）

- **机制**：新增 `ctx.builtinSkills` 注册表，功能模块在 `setup` 中注册 `BuiltinSkillSpec`（名称、说明、正文与参考文件）；内核在模块装配结束后冻结并落盘到 `DataLayout.ompBuiltinSkillsDir`（清理旧版本目录），Runtime 把该目录并入 omp 的 `skills.customDirectories`，模型按 omp 官方技能规则先读 `skill://<name>`（参考文件用 `skill://<name>/<path>`）再调用工具；`skills.list` / `skills.read` 携带自定义目录设置，并把该目录下的技能标为 `builtin`。
- **提示词归属**：`show_image` 的完整说明移入内置技能 `show-image`；`intelligent_ui` 的核心指南与五份模块参考移入内置技能 `intelligent-ui`（`references/<module>.md` 按需读取），删除 `intelligent_ui_guide` 工具、契约常量与工具载荷类型；工具描述只保留用途、技能入口与结果约束。技能说明按 Alma 的触发词式写法（`MUST use`、`Triggers`、`NOT for`）重写，正文按 omp 技能渐进披露与 `skill://` 资源读取组织。
- **前后对比**：`show_image` 工具描述 133 → 47 词并指向 `skill://show-image`；`intelligent_ui` 四件工具（含指南工具）的常驻描述合计 452 → 147 词，工具由 4 个减为 3 个；原约 24.6k 字符的指南改为核心技能正文加 5 份参考文件（约 14.1k 字符），按需经 `skill://` 读取。工具参数与结果结构不变。
- **提示词瘦身**：核心正文 12.9k → 6.1k 字符，五份参考合计 10.4k → 6.5k 字符；色阶十六进制表改为色阶类名（外壳按 `INTELLIGENT_UI_RAMPS` 生成），色阶与 SVG 辅助类移入 `references/diagram.md`，合并重复的沙盒、布局与样式说明。
- **未做**：未改技能设置页的启停与删除交互，内置技能仍不可删除；未改工具参数与结构化 `details`。
- **验证**：`bun run all`（888 pass / 1 skip）、`bun run nsh check apps/desktop` 通过；`packages/engine-omp/src/__tests__/builtin-skills.test.ts` 用真实 omp 会话验证内置目录发现与 `skill://` 正文读取。

### AI 发送图片链路重构（2026-12-28）

- **结构化投递**：参照 Alma 的 `alma send photo`（带外附件、零上下文成本、内容嗅探）与 omp 工具结果 `details`，`show_image` 返回短确认文本与 `details`（`kind: 'image'`、附件 id、sha256、名称、MIME、尺寸、说明）；时间线在调用位置渲染 `ShowImageBlock`（按嗅探尺寸预留比例、nsh 原生 `Image` 解码与降采样、点击进灯箱、显示说明、加载与不可用占位），成功行与 `intelligent_ui` 一样不归入过程折叠。
- **单轨制**：项目尚无真实用户，不保留旧 Markdown 结果解析与旧 `$$IMG` 指代 `show_image` 的分支，只保留结构化 `details` 一条链路。
- **引用编号对齐 omp**：`$$IMG<n>$$` 只映射用户附件（与 omp `SessionAtomRefs` 的会话内编号一致），删除把 `show_image` 结果追加到编号末尾并正则解析工具输出的逻辑，修复 AI 发图后后续用户图片引用错位。
- **图片内容校验**：附件库新增 `imageInfoOf` 内容嗅探（PNG/JPEG/GIF/WebP/BMP/HEIC/AVIF/SVG，含 JPEG EXIF 旋转宽高），导入与粘贴按内容校正 MIME；`show_image` 只接受 nsh 原生可显示格式（png/jpg/jpeg/gif/webp/svg/heic），拒绝假扩展名、TIFF 与 BMP，错误给出转换提示；相对路径越界、空路径与 NUL 路径拒绝。
- **过程行收起**：`visibleRows` 改为在收起回合内持续隐藏过程行（不再被同回合的文本行提前解除隐藏），保证 AI 图片块之后的工具调用仍随回合收起。
- **未做**：未改 `generate_image` 与工具结果内嵌图片的既有抽屉展示。
- **验证**：`bun run all`、`bun run nsh check apps/desktop`、`bun run nsh build apps/desktop`。

### 冷启动优化（2026-12-28）

- **沙箱自检**：`sandboxSelfCheck` 不再拉起 `cmd.exe` 探针子进程（约 47 ms），改为直接创建并设置 Job Object 验证内核 API；`RuntimeProcess` 在真实 `spawnSandboxed` 失败时记录 `sandbox.unavailable` 并回退 `off` 重拉，保留原有降级语义。
- **Python 就绪钩子**：`removeLegacyInstall` 在旧内置目录与工具目录均不存在时直接返回，不再经 ARP 读取 `python.interpreter`；残留清理由 `Bun.Glob` 改为 `readdir` 前缀匹配（钩子 43–45 ms → 2–3 ms）。
- **Runtime 启动**：`runtime-main` 先并行发起引擎模块导入与空闲端口探测，再做环境清洗与引擎创建；浏览器运行缓存回收改为后台任务；`bootstrap/process-mode` 改从 `@oh-my-pi/pi-utils/worker-host` 子路径导入并合并两处 `pi-coding-agent/cli` 动态导入，`relay-token` 改从 `@poietica/runtime-protocol/browser-relay` 导入，避免启动早期加载 zod 与 pi-utils 全量入口（`packages/protocol`、`packages/runtime-protocol` 增加对应子路径导出）。
- **Core 启动**：`serve` 先启动 Runtime 连接，再动态加载 `core-kernel`、`protocol`、模块清单与功能令牌，把内核与全部功能模块的求值移到 Runtime 启动期间；`main` 的失败退出码模块改为错误分支内加载。
- **对比**（`bun run bench -- --only process`，优化前 3 次采样、优化后 5 次采样中位）：冷启动到 `core.ready` 594.5 → 505.4 ms（-15.0%）；已迁移数据根 534.9 → 457.5 ms（-14.5%）；Runtime 到 `runtime.hello` 396.9 → 382.1 ms（-3.7%）；其余 RPC 与关闭场景在噪声内。

### 界面语言与命名约定对齐（2026-12-27）

按 nsh Design Guides 的 Interface language 与 Coding Guides 的 File and naming conventions 重写客户端文案与控件事件接口，规则写入 `docs/design/README.md` 的「界面语言」。

- **术语**：工作区对象统一写作「工作区」，对话统一写作「对话」，定时任务对象统一写作「定时任务」（「自动化」只作导航入口），并同步 `STORAGE_LABELS`、快捷键命令、slash 命令说明与扩展错误文案。筛选来源里的「项目」同样改为「工作区」。
- **文案**：占位符去掉 `...` 与句末句号；打开浮层或文件选择器的命令补 `…`（`导出对话…`、`复制对话链接…`、`导出 HTML…`、`从文件夹安装…`、`从 Zip 安装…`）；确认弹窗标题改为决定（`删除这条对话？`、`永久删除全部对话？`），正文只留后果，确认按钮改为结果动词；错误提示补下一步（`没能停止运行，请重试`、`没能打开数据文件夹，请重试`），成功提示改为结果状态（`已登录`、`Python 已安装`）。
- **静态约束**：新增 `tooling/checks/interface-copy.ts`（L1 聊天、L2 项目、L3 请先/请输入、L4 省略号、L5 短标签句号），接入 `bun run lint`，替代人工约定。
- **事件接口**：`TextField`、`Slider`、`Segmented`、`SettingsSelect`、`ToggleRow`、`Switch` 的 `onChange` 统一传一个对象（`{ value }` / `{ checked }`），`Switch` 的属性按 nsh 改为 `checked`/`defaultChecked`；`Hint` 更名为 `Tooltip`，与设计文档的组件表一致。调用点由类型检查逐一修正，没有放宽类型。
- **命名**：组件内的按键与指针处理函数按意图命名（`submitOrPickRow`、`routeEditorKey`、`syncDraftFromEditor`、`zoomOrCloseOnPress`、`zoomByWheel`、`zoomByPinch`、`panByDrag`、`moveCardFocus`、`advanceOnEnter`、`toggleOnSpace`、`activateOnKey`、`routeCardKey`），吉祥物 Canvas 里的 `idx` 改为 `index`/`spawnCount`。
- **协议**：`thread_busy` 的错误文案属于契约快照的一部分，`PROTOCOL_VERSION` 104 → 105 并重新生成 `contract.snapshot.json`。
- **未做**：`AppData` 更名与 `app-data.ts` 拆分涉及全部客户端宿主代码与架构文档，本轮不动；`handle*` 仍保留在 `packages/rpc`、`engine-omp` 等协议与引擎内部，它们描述的是接到的帧或事件，不承担界面意图。

### AI 提问界面复刻 ZCode ElicitationDialog（2026-12-27）

- **界面结构**：`modules/conversation/src/ui/question-dialog.tsx` 按 ZCode `ElicitationDialog` 实现底部提问卡片：`popover` 卡面、16 圆角、1px `divider` 边框与 `shadow-xs` 阴影，限高 `min(72% 视口, 672)`；标题行含 `header` 徽标与问题文本的内联基线排版、上一题/题号/下一题分页；选项列表按单选序号、多选复选框呈现，标签与说明内联换行；自定义回答行始终显示，随内容增高至 5 行后内部滚动；底部为键盘提示与「忽略」「继续/提交」。
- **交互**：单选点击或回车/空格选中后推进到下一题，末题直接提交；多选空格切换勾选、回车推进/提交；分页前进时对已聚焦但未作答的单选选项自动补选；各题草稿跨分页保留；「忽略」发送 `dismiss`。卡片自身聚焦时由 `captureKeys` 接管方向键、Tab、回车、空格与 Esc；自定义回答聚焦时通过 `keymap.bind`（`when: 'always'`）处理上下键、回车、`mod+enter`/`ctrl+enter` 与 Esc，输入法组字期间解绑；Tab 从输入框可移到页脚按钮。提问等待期间状态胶囊、错误提示与输入框以 `display: none` 隐藏并保持挂载。
- **协议**：omp `askDialog` 的题目 `header` 经 `packages/engine-omp/src/interactions/questions.ts`、`packages/runtime-protocol`、`packages/agent-model` 契约透传到时间线交互卡；`PROTOCOL_VERSION` 103 → 104 并刷新 `packages/protocol/src/__tests__/contract.snapshot.json`。
- **令牌**：卡面 `popover`、边框 `divider`、正文 `foreground`、说明与提示 `muted-foreground`、弱化序号与页码 `cp-placeholder`、悬停/聚焦 `cp-hover`、选中 `dock-hover`、主操作 `primary`/`primary-foreground` 与 `cp-accent-hover`、复选框选中 `primary`/`primary-foreground`、阴影 `shadow-xs`/`dark:shadow-xs-dark`，圆角取 `radius-xl`/`radius-lg`/`radius-md`/`radius-sm`/`radius-full`。
- **偏差**：Poietica 无自动结束倒计时、请求来源徽标与窄屏折叠，界面未包含对应控件；自定义回答行按 ZCode 行为始终显示，`allowCustom` 字段保留在协议中；主按钮沿用 Poietica 主色。
- **验证**：临时 nsh 测试（`nsh test apps/desktop --target windows`，验证后删除）核对明暗主题截图、分页与鼠标/键盘流程、五行动态增高、长内容限高滚动、空题兜底；`bun run all`（1628 pass / 1 skip）、`nsh check apps/desktop`、`nsh build apps/desktop` 通过；`bun run nsh:test` 按既有裁决报告无界面测试文件。

### nsh 设计指南与编码指南对齐（2026-12-27）

按 nsh Design Guides 与 Coding Guides 审视桌面界面与设计系统，保留既有视觉基准与令牌，处理无障碍、状态生命周期与边界问题：

- **焦点可见**：`Pressable` 增加默认 `focus-visible` 焦点环，覆盖功能界面 122 处自定义行、卡片与图标按钮；`Segmented` 的 `Tab`、`Switch`、`Slider` 拇指与 `Checkbox` 补焦点环；新增带焦点环的 `Toggle` 包装。`WindowShell`、文件面板、审查面板的分栏手柄与模型页、模型登录、横幅的行内 `role="button"` 文本操作补 `focusVisibleStyle`（内描边或下划线）。
- **弹窗语义**：`AppDialog` 透传 `role` 与 `description`，`ConfirmDialog` 以 `alertdialog` 语义与描述暴露给辅具。
- **类型与边界**：删除自动化编辑器与排程字段的 3 处 `as never`，子内容按 `JSX.Element` 声明；功能界面对 `nsh/base` 的直接依赖收敛为复合文档元素（`TextView`、`DiffView`、`Editor`、`Terminal`）与浮层原语（`Popover`），`ToggleGroup`、`Toolbar`、`DatePicker`、`TimeField`、富文本编辑器 API 与 `TreeItem`/`TreeRef` 类型改由 `@poietica/design-system` 透出。
- **状态生命周期**：`ExtraBars` 的队列条由三元表达式改为 `<If when={hasQueue()}>`，队列增删不再重建 `QueueBar`，折叠状态与移动中状态保持。
- **响应式读取与动效**：`Button`、`Segmented`、`Switch`、`TextField`、`Banner` 去掉组件体内的 props 快照，改在绑定中读取；横幅的减弱动态效果改为响应式读取；图片灯箱与横幅的 `animate-spin` 补 `motion-reduce:animate-none`。
- **设计刻度**：界面 TSX 中剩余任意值类改为刻度等价类（`max-w-120`、`max-w-152`、`h-6.5`、`w-47.5`、`p-0.75`、`inset-y-0.75`、`py-1.25`、`w-1`、`h-1`），`nsh build` 无未知类警告。
- **验证**：`nsh check apps/desktop`、`nsh build apps/desktop`、`bun run all`（typecheck、format:check、lint、test 1628 pass / 1 skip）通过；`nsh:test` 按既有裁决报告 `apps/desktop` 无界面测试文件。文件树工作区行的手型光标与既有像素级内联几何（`style` + `token()`/`hairline()`）沿用已记录的视觉基准。

### 主区域路由与界面状态所有权（2026-12-27）

- **根因**：`WindowShell` 的 `main` prop 是取值函数，`mainOf(data, …)` 在读取时同步构建整页并触达 `error`、`draft`、`threads` 等信号；这些读取成为外壳绑定的依赖，任一变化都会重新生成整棵页面元素，页面状态随之重置（headless 探针：父信号变化后子页面计数从 2 回到 0）。
- **改法**：`views/pages.tsx` 新增 `MainView`，用 `Each` 以 `thread:<id>`、`surface:<name>`、`settings:<page>` 为 key 选择页面；行函数在独立 root 中只构建一次，页面内的动态值经 prop 取值函数读取。`app.tsx` 在组件体里创建一次 `<MainView>` 并作为静态 `main` 传入。页面所需的 session 由 `navigate` / `openSettingsPage` 在切换路由前创建，页面不再在渲染中调用 `ensure*`。
- **状态所有权**：`notice`、`pendingShareThreadId`、`skillsDockOpen`、`automationRequest` 改为私有 signal，界面经 `dismissNotice`、`requestShare` / `cancelShare`、`setSkillsDockOpen`、`consumeAutomationRequest` 修改；`DockState`、`GitFacts`、`DraftStore` 的 signal 全部私有，只暴露读取函数；`AppData.navigate`、`openThread`、`closeThread`、`refreshThreads` 把同一不变量的多处写入放进 `batch`。颜色方案只在 `applyPreferences` 设置一次。
- **验证**：`nsh check apps/desktop`、`nsh build apps/desktop`、`bun run typecheck`、`bun run lint`、`bun run format:check` 通过；`bun run test` 仅两个既有 5 秒超时的 git 检查点用例失败（`modules/checkpoints`、`modules/review`，与本次改动无关，单独重跑仍超时）。`bun run nsh:test` 仍报告 `apps/desktop` 无界面测试文件。

### 检查点按 Alma 做法重构（2026-12-27）

- **快照模型**：参照 Alma 的 `HerdrCheckpoints`，把检查点从「每次 `git commit` + 解析提交信息 JSON」改为影子对象库上的树快照（`git add -A` + `write-tree`），元数据写入 `checkpoints.jsonl`（保留 400 条 / 30 天，超限原子重写），不建提交、不依赖 `git log`；检查点 id 改为独立 UUID，日志记录 `tree`。工作区是 git 仓库根时通过 `objects/info/alternates` 借用用户仓库对象、继承其 `info/exclude`；不复制用户 index（Windows 上用户 `core.autocrlf` 归一化与影子仓字节一致性可能冲突），首次快照由影子仓自己建立 stat cache。
- **成本与健壮性**：未跟踪文件超过 2 万个时跳过快照并返回空；超过 8 MiB 的未跟踪文件追加到影子仓 `info/exclude`，不进快照也不在恢复时删除；`gc.auto=0`、单条 git 命令 30 秒超时、每次 `add` 前清理超过 60 秒的 `index.lock`（参考 Alma postmortem 543）；快照、比对与恢复统一按工作区串行，工作区仓库发现与影子库初始化去重并原子 rename。
- **轮次关联与调度**：取消步骤级检查点；提交前打 `turn_start`，`run.completed` 打 `turn_end` 并在日志记录 `startId`，取消等无 `run.completed` 的轮在收尾兜底；排队续轮沿用上一轮结束快照。Journal `checkpoint.created` 由调度器统一写入（`reason` 去掉 `step`，`turn_end` 带 `turn`），轮次结束检查点完成后经 `conversation.turnCheckpointed` 通知 review 刷新。
- **review 撤销单一事实源**：删除工具级文件账本（SQLite `review_turn_files`、`turn-files`、引擎 `file-changes.ts` 与 `fileChanged` 事件链路），`review.turnChanges` / `turnFilePatch` / `previewTurnRewind` / `applyTurnRewind` 只读检查点；迁移 3 删除 `review_turn_files`。恢复前先存当前态为 `revert` 检查点，按 `expect` 核对目标路径后整次恢复或拒绝；`PROTOCOL_VERSION` 升到 103。
- **验证**：`bun run all`；`bun test modules/checkpoints modules/review modules/conversation modules/timeline modules/runs modules/audit packages/engine-omp packages/engine-testkit`。

### 右坞浏览器按标签常驻 WebView（2026-12-26）

- **根因**：`browser-page.tsx` 把 `<WebView>` 放在读取 `active()` 的三元表达式里，`onLoadStart` / `onNavigationStateChange` 更新 `tabs` 即重建整个 `webview` 宿主元素，页面每次导航都会销毁重建加载，表现为一直空白与加载中。
- **改法**：参考 Alma 每个标签持有独立页面并跨切换保留的做法，`BrowserPage` 用 `Each` 按标签 id 渲染 `BrowserTabPane`，每个标签常驻自己的 `<WebView>`（`If` 在 `url !== ''` 成立时创建一次），切换标签只切 `display`；右坞 `DockContent` 固定渲染浏览器层并按 `dockPanel` 显隐，切到文件/终端等面板或收起右坞不卸载页面。地址栏提交经 `BrowserRuntime.go` 递增标签 `navSeq`，只有目标变化才更新 `src`，同地址重提交与页面内导航走 `ref.load` / onNavigation 事件，不触发重载；后退/前进/刷新/停止、缩放、元素拾取与消息回传都按标签 ref 与 tabId 隔离。
- **地址栏**：`address.ts` 按 Alma 的地址栏规则补全协议：本机、单标签主机、`.local` / `.localhost`、IP 与非 443 端口补 `http`，其余补 `https`；提交后失焦让键盘交还页面，聚焦时取消在途的失焦回填计时器。
- **快捷键**：`browser.toggle` 在右坞已显示浏览器面板时改为收起右坞，与终端切换一致。
- **验证**：`bun test modules/browser/src/ui/__tests__/address.test.ts` 覆盖 URL 补全；`nsh check apps/desktop` 通过；开发版实测 bilibili 首页加载成功，空白标签输入 `www.bing.com` 后进入必应且地址归一为 `https://www.bing.com/`，切标签、切面板与收起/展开右坞后页面状态保留，关闭标签后剩余标签页面保持可用。

### nsh 0.11 升级（2026-12-23）

- **版本**：本机 nsh CLI 0.10.1 → 0.11.0；`apps/desktop/nsh.json` 的 `"nsh"` 0.10 → 0.11；`apps/desktop/ext/poietica-native` 的 `nsh-core` 0.10.1 → 0.11.0（传递更新 `nsh-macros` 0.11.0、`taffy` 0.17.0）。
- **文件对话框**：0.11 移除了 `pickSavePath`、Rust 的 `pick_paths` / `OpenDialog`，统一为 `FileDialog`。`app-data.ts` 与 `pages.tsx` 的保存、目录与 zip 选择改走 `nsh/desktop` 的 `FileDialog.saveFile` / `openFolder` / `openFile`；`poietica-native` 删除 `NativeDialog` 模块及其 Rust 依赖，目录与 zip 的路径选择不再保留第二实现。
- **输入框纠错**：0.11 在 Windows 上默认开启 `autoCorrect`，设计系统 `TextField` 的两处 `Input` 显式设 `autoCorrect={false}`，保持此前设置项、路径与模型 ID 等输入不被系统纠错替换的行为。
- **不适用项**：项目未使用 `NavPage` / `NavStack`、`DataTable`、`DiffView`、共享元素与自定义 GPU 视图；`Select` 弹层按 0.11 默认行为随最宽项自适应；`nsh-icon` 已作为 nshm 依赖安装，不受 macOS 开发宿主内置移除影响；仓库未引用 `NSH_APP_DIR`。
- **验证**：`nsh check apps/desktop`、`nsh build apps/desktop` 通过；`bun run all` 1624 pass / 1 skip。`apps/desktop` 没有 nsh 测试文件，`bun run nsh:test` 报 `no test files`。

### AOT 编译为单一可执行文件（2026-12-21）

- **产物**：`apps/core/dist/` 只含 Bun AOT 可执行文件 `poietica.exe` 与 `pi_natives.win32-x64.node`；原先的共享 `bun.exe` + `core.js` / `runtime.js` JS 入口构建被替换。`apps/core/src/launcher.ts` 按参数分派 `serve`（Core）、`runtime`（Runtime）与 omp 子进程 / 维护模式。
- **构建**：Bun 的 AOT 编译会对 TS 源码做类型检查，随包 omp 源码存在既有诊断（如重复 `devtools-protocol` 类型、未使用 `@ts-expect-error`），直接 AOT 编译 TS 入口失败；改为先用 `Bun.build` 打包成 JS（含 json-parse 文件资产与 legacy-pi 虚拟模块），再对 JS 包执行 `compile.aot`，开启 `aotAllowCodeFromDisk` 并把 `.zst` 等资产通过 `assets` 嵌入可执行文件。`PI_COMPILED=true` define 恢复，omp 的编译版自举路径返回自身可执行文件。
- **启动**：Host 以 `poietica.exe serve` 拉起 Core，Core 通过 `runtime-manager` 以同一 `poietica.exe runtime` 拉起 Runtime；`buildCoreLaunch` 的输入恢复为 `coreExe`。三个进程、ARP 与 Job Object 沙箱保持不变。
- **对比**：Core 目录产物 360.6 MiB → 365.2 MiB（+4.5 MiB）；冷启动到 `core.ready` 中位 1307 ms → 316 ms，Runtime 到 `runtime.hello` 中位 1092 ms → 166 ms。

### AOT 关闭函数源码嵌入（2026-12-21）

- **改动**：`apps/core/scripts/build.ts` 的 AOT 编译加 `functionSource: false`，`fn.toString()` 返回 `[native code]`；模块解析、`aotAllowCodeFromDisk` 与产物清单不变。
- **体积**：`poietica.exe` 208,015,360 → 173,707,264 字节（198.4 → 165.7 MiB，-32.7 MiB / -15.8%）；安装目录 447 → 414 MiB（-7.3%）。
- **未采用**：第一阶段 JS minify 对 AOT 机器码无正收益（空白/语法压缩 165.8 MiB，标识符压缩 171.4 MiB）；`trim: true` 仅省约 0.1 MiB 且会移除动态插件不可见的 Bun/Node API；`aotAllowCodeFromDisk: false` 仅省约 0.13 MiB 且会禁止插件与运行时动态加载；`obfuscate` 只省约 2.4 MiB 但丢失函数名与源码位置；`pi_natives.win32-x64.node` 166.8 MiB 的裁剪需 fork 上游原生 crate 并同步修改 omp 能力，未在本次采用。
- **验证**：`core:build`、`core:verify-dist`、`core:probe`、`core:runtime-probe`、`core:kill-probe` 通过。

### 右坞「文件」面板对齐 ZCode（2026-12-19）

- **单格文件管理**：右坞「文件」合并为树与预览同格分栏，复刻 ZCode `FileManagerPane`：顶栏 40 高含 40 宽 Folders 开关、12 高分隔线、面包屑（根与父级 `cp-ink-subtle`、分隔 `placeholder`、当前文件 `FileTypeMark` 14 + `foreground`）与打开分段按钮；目录栏默认 192 宽（160 最小、面板 60% 上限、8 宽拖拽热区、双击或开关 220ms 收起），预览栏默认无文件时显示“从目录中选择一个文件”。移除 `files.viewer` 坞格与按文件坞标签；`openFilePreview` / `openTurnDiff` 改为打开 `files` 坞格，活动文件变化时自动展开并定位目录。
- **目录树复刻**：`FileTree` 新增 `workspace` 外观：搜索框置顶（28 高、6 圆角、`dock-rule` 边框、聚焦换 `input-focused` 与 `input-border-hover`、28/28 内边距、清除键 20 格）；工作区行在搜索下（14/20 500 字重 `placeholder` 文本，省略号菜单含定位当前文件、全部折叠、在文件管理器中显示、复制工作区路径，刷新键 24 格 14 图标并在刷新时旋转）；行 28 高、整行宽、8 圆角、`hairline()` 透明边、12 步进缩进（目录与文件同级对齐）、常显 1 设备像素引导线、14/20 常规字重、忽略项 `placeholder` 淡显、选中换 `input-border-hover` 描边、悬停 `dock-hover` 整行底色并带 150ms 颜色过渡与手型光标。
- **预览复刻**：文件正文改为只读 `Editor`（12/20、行号、语法着色、默认自动换行，沿用 Poietica 既有默认；ZCode 默认关闭换行），回合补丁保留统一 `DiffView`；打开分段按钮以 `input-surface` / `input-border` 为框，主按钮“打开”调用 `openPath` 打开外部应用，下拉菜单保留自动换行、重新读取与复制路径；`openWorkspaceFile` / `openWorkspaceFolder` 由 `app-data` 提供，复制路径走 `Clipboard`。
- **偏差**：Poietica 未维护逐文件 Git 状态，工作区行省略 ZCode 的“仅显示变更文件”按钮与状态字符/圆点；打开分段菜单以现有查看动作替代 ZCode 的“打开方式/另存/在文件管理器中显示”列表；`Tree` 保持官方单击选中、双击/Return 触发动作语义，树中选中文件时同步打开预览。

### nsh 项目结构对齐（2026-12-19）

- **应用资源**：`apps/desktop/resources/icon.png` 移到 `apps/desktop/assets/icon.png`，`nsh.json` 增加 `"icon": "assets/icon.png"` 供 `nsh package` 嵌入应用图标；删除未被引用的旧 Electron 图标 `resources/icon.ico`。
- **主题文件**：`apps/desktop/nsh.json` 内联的 `theme.cssVars` 提取到 `apps/desktop/theme.json`，`nsh.json` 以 `"theme": "theme.json"` 引用；`tailwind` 主题扩展保留在 `nsh.json`，`nsh build` 与 `nsh check` 通过。
- **保留项**：应用根留在 `apps/desktop` 以适配 Bun 工作区（`apps/desktop/package.json` 承担功能包依赖）；界面为中文单语，不引入 `locales/`；界面测试按既有裁决未保留，不恢复 `App.test.tsx`；打包输出继续经 `-o apps/desktop/release` 供发布脚本使用。

### 输入框上方状态胶囊对齐 ZCode（2026-12-19）

- **行与胶囊**：输入框上方状态行按 ZCode `ComposerStatusRow` / `StatusCapsule` 复刻：外层左右内边距 12、底部 16，行间距 8（窄屏 4），仅活动胶囊存在时换行；胶囊高 32、左右内边距 8/10、间距 6（窄屏 4）、`hairline()` 边框、12px 背景模糊、浅色 `composer-soft` 阴影，悬停与展开换 50% 输入面底与悬停边色，150ms 颜色过渡。窄屏按各胶囊实测宽度隐藏待办、Git 与目标之外的长标签，目标标签溢出时右侧淡出。
- **共享弹层**：同一输入框只保留一个展开胶囊；弹层宽 320、内边距 8、圆角 12、`status-panel` 阴影，最大高度取窗口 60% 与可用高度的较小值。弹层内容移入统一滚动容器。
- **内容与文案**：目标胶囊展示目标正文与运行时长（暂停/受阻/完成态对应状态字，完成态显示成功图标与完成勾），卡片保留暂停/继续与错误提示；待办胶囊按“处理中/待处理/已完成”与完成数/总数展示，卡片行为对齐 `PlanStatusItemRows`；Git 胶囊显示“N 个文件变更”与 `+N`/`−N`，卡片标题、文件行、滚动渐隐、仓库/分支/待同步/提交行按 320 宽布局收敛；运行中子代理与后台任务合并为“活跃中/已结束”活动胶囊，头像堆叠与完成/失败/停止徽标、计数摘要、悬停提示、运行耗时、结束耗时、后台任务与子代理停止按钮及打开子代理动作均按 ZCode `ConversationStatusPanel` 结构实现。
- **偏差**：Poietica 协议没有 workflow run、计划迭代、活动批次收起边界与子代理/工作流目录，未接入对应分区与目录入口；目标状态沿用 `active` / `paused` / `blocked` / `complete` 四态；Git 胶囊事实继续取工作区 Git 摘要，文件列表不区分“独立修改片段”；活动胶囊会展示工作区现有的全部已结束后台任务与子代理。

### WorkBuddy 功能删除（2026-12-20）

- **范围**：删除整个 WorkBuddy 功能，不只是内置反代：`modules/workbuddy`（账号、积分、签到、反代、设置页）、`packages/workbuddy-client`（协议、会话、本机反代）、`workbuddy.*` 的 10 个方法与 2 个通知、桌面端设置页「反向代理」入口与 `AppData` 会话订阅、三处 `package.json` 依赖、根 `tsconfig.json` / `apps/core/tsconfig.json` / `packages/protocol/tsconfig.json` 的工程引用、`biome.json` 的复杂度放宽、ratchet 基线条目与 depcruise 的层级登记一并移除。
- **协议**：`PROTOCOL_VERSION` 由 96 升到 97，契约快照重新生成。
- **数据**：`workbuddy_accounts` / `workbuddy_settings` 两张表在 `apps/core/src/modules.ts` 以退役模块 `workbuddy` 登记（ADR-009），已有库升级时保留旧表；`apps/core/schema/released/v0.5.20.json` 是已发布基线，不改写。
- **运行数据**：本机 `%APPDATA%\Poietica\omp\agent\models.yml` 只有 `magpie` 服务商，其中 `workbuddy/…`、`workbuddy-ai/…` 是 magpie 网关的路由模型 id，与本次删除的本机反代无关，`config.yml` 的 `modelRoles.default` 继续可用；`workbuddy_accounts` / `workbuddy_settings` 两表为空。

### 官方能力与契约收敛（2026-12-20）

按 nsh 0.10 模块文档补齐官方能力的接入，界面几何与配色沿用原令牌：

- **容错**：窗口根与主视图、右坞各加一层官方 `ErrorBoundary`（`apps/desktop/src/app.tsx`），局部渲染失败只显示该区域的失败说明，侧栏与坞保持可用。
- **应用菜单**：`Menu.setApplicationMenu` 由 `KEYMAP_COMMANDS` 的 category 生成「对话 / 文件 / Git / 面板 / 终端 / 浏览器 / 设置 / 技能 / 应用」子菜单，另加「编辑」与「窗口」角色项；菜单项与 `keymap` 绑定共用同一 action，`effect` 内重建、清理时置 `null`。Windows 隐藏标题栏不绘制菜单栏，视觉不变。
- **快捷键**：`review.commit` 由 `null` 改为 `Ctrl+Enter`、新增 `files.addAttachment`（`Ctrl+U`），两处原先只显示却无绑定的 `Ctrl+↵` / `Ctrl+U` 因此生效；界面标签统一由 `keymap.label()` 生成（提交行、提交菜单、斜杠面板、设置页说明、快捷键页），绑定改为官方批量形式 `keymap.bind(handlers)`。
- **工具栏与选择组**：智能界面工具条改官方 `Toolbar` + `Toggle`（「调整」为 toggle，其余仍为 `Pressable`）；自动化状态筛选改官方 `ToggleGroup` + `Toggle`；审查坞与文件面板头部按钮行改官方 `Toolbar`。三处均保留原间距、圆角、选中底色。
- **菜单语义**：`AppMenu` / `AppContextMenu` 补齐 `margin`、`closeOnPressOutside`、`disabled` 透传，`AppMenuItem` 新增 `role` 透传；项目选择、分支选择、权限模式、自动化权限、会话分组与筛选、排程选择改用 `menuitemradio`，星期多选改用 `menuitemcheckbox`。
- **无障碍**：复制反馈成功后调官方 `announce`；`notify()` 追加 `announce(text)`；`Banner` 加 `accessibilityLiveRegion="polite"`；灯箱挂载后调 `setAccessibilityFocus`。
- **窗口与滚动**：`Window.get('main')?.state()` 改为官方 `windowState()`（`app-data.ts`、`intelligent-ui/card.tsx`）；Git 文件列表的手写 `maskImage` 渐隐改为 `Scroll fadingEdgeLength={24}`。

### 官方能力与契约收敛（2026-12-19）

按 nsh 0.10 文档与 `longbridge/nsh` 的 API 收敛剩余第二实现与旧宿主契约：

- **平台契约**：删除 `platformContract` 中未被引用的旧 Electron Host 方法（`app.*`、`window.*`、`dialog.*`、`shell.openExternal` / `openPath` / `showInFolder`、`notify.show`、`log.write`、`diagnostics.setLogLevel` 及 3 个通知），只保留实际使用的 `shell.trashItem`、`storage.usage` / `clear` / `openDataFolder` 与 `diagnostics.core`；`PROTOCOL_VERSION` 由 94 升到 95 并刷新契约快照。未使用的 `AppInfo`、`FileFilter`、`LogLevel`、`UiLogEntry` 与 `url_not_allowed` / `path_not_found` 同步删除。
- **原生能力收敛**：保存对话框、回收站、资源管理器定位、打开数据目录与 WebView2 profile 目录改用官方 API：`pickSavePath` / `moveToTrash` / `revealPath` / `openPath`（`nsh/desktop`）与 `process.cacheDir`。`poietica-native` 保留官方无对应接口的 `NativeDialog.pickFolder` / `pickZip`（官方 `Picker` 只返回文件内容与相对路径，不暴露打开对话框的绝对路径）、`NativeShell.writeText` / `appDir`（界面导出可写用户任意路径且不受 8 MiB 限制、打包后定位随包 Core）、`NativeCapture`、`NativeCrypto`、`NativeStorage.measure` / `removeTrees` 与 `LocalPty`。Rust 扩展升级 `nsh-core` 0.9.0 → 0.10.1，并为全部导出补文档注释以消除 `nsh check` 警告。
- **组件收敛**：Python 安装进度条改用 `nsh/base` 的 `Progress`（经 `packages/design-system` 的 `ProgressBar` 包装）；MCP 复选行改用 `Checkbox` 包装；工具调用抽屉的输入/输出标签改用 `Tabs` / `Tab`（由 design-system 透出）。删除 `apps/desktop/src/spikes/` 下 58 个未被引用的迁移验证夹具及检查中的跳过项。
- **视觉保持裁决**：改用官方 `AlertDialog`、`Command`、`ResizablePanelGroup`、`Toast` 后恢复了原实现：`ConfirmDialog` 回到官方 `Dialog` 包装的原有卡片尺寸、间距、按钮与 `busy` 状态，斜杠面板回到原有分组 / 行高 / 内边距，窗口侧栏 / 右坞与审查文件树回到原有 `Splitter` / `TreeSplitter` 的 1.5px 渐变手柄、悬停延迟、220ms / 110ms 时序、双击收起与宽度计算，`Banner` 回到原顶部居中横幅与原有文字操作行内排版。官方组件接入只保留不改变视觉的 `Progress`、`Checkbox`、`Tabs` 与 `Pressable`（包装无默认外观的 `nsh/base` `Button`）。
- **交互控件收敛**：`packages/design-system` 新增 `Pressable`（包装 `nsh/base` 的 `Button`，保留原有外观与状态样式）；非拖拽的 `<View role="button">` 改为 `Pressable`，9 处条件交互行改用 `Pressable` + `disabled`。窗口侧栏 / 右坞与审查树分隔条保留 `View` 根节点，因为 `Button` 会接管指针按压，导致 `PanResponder` 收不到拖拽事件。4 处行内文本操作（`Banner` 操作项、模型登录 / 展开入口）保留原 `Text role="button"` 以保持行内文字基线与下划线动效。
- **旧页面桥清理**：删除 `packages/rpc/src/window-bridge.ts`（Electron preload 页面桥）及其测试，以及只被它使用的 `relayParts` / `joinRelayParts` 导出与测试；RPC 只保留 stdio / 测试传输。
- **偏差**：目录与 zip 的路径选择保留原生 `NativeDialog`；界面 HTML 导出保留原生 `NativeShell.writeText`；DockArea 的完整可拖拽拆分模型与应用固定三栏壳层不匹配，工作台坞仍用官方 `Tabs` / `Tab` / `Pressable` / `List` 组合；`AlertDialog`、`Command`、`ResizablePanel` 的官方控件因布局、尺寸、颜色、间距或动效差异未替换，保持原版视觉实现。

### 右坞「文件」「审查」「终端」官方组件收敛（2026-12-18）

按 nsh「构建界面」文档收敛右坞三格与坞标签条，删除自绘树、手写标签条、手写复选框和单份补丁缓存等第二套实现：

- **共享文件树**：`packages/design-system/src/file-tree.tsx` 包装 `nsh/base` 的 `Tree`，`FileTree` 保留原版的 28 行高、引导线、悬停/焦点样式，文件统一由 `FileTypeMark` 画自身类型图标；`pathTreeRows` / `pathTreeItems` 把路径集折成树供文件筛选结果与审查变更树共用。审查树保留 240 默认宽、180–480 可拖拽范围、悬停整栏引导线与 220ms `LayoutAnimation` 宽度过渡（拖拽直接跟随）。
- **文件格**：`FilesSession` 按原版补回 `files.search` 筛选、全部折叠、定位当前文件、刷新全部已读目录、底部截断提示；文件预览按文件分标签并显示文件类型图标、文件名与路径提示，标签可切换/关闭。文件查看器补回类型图标、自动换行与读取失败/二进制占位。无头环境不支持的图片/二进制缩略仍按占位呈现，图片预览能力沿用 nsh 客户端不注册资源协议的既有偏差。
- **审查格**：差异卡改用官方 `List`，可同时展开多张卡并按文件缓存补丁；工具栏、比较基准菜单、更多菜单、提交菜单与变更树全部改用 `Tree`、`List`、`Checkbox`、`Button`/`IconButton`、`AppMenu`/`AppMenuItem`。提交菜单恢复原版的 320 宽圆角浮层、圆形勾选、`Ctrl+↵` 标记、未暂存统计与 Git 品牌标记；更多菜单补回自动换行、文字差异开关与复制 `git apply` 命令。合并基准与阶段状态统一从 `git.status` 读取。
- **终端格**：删除终端面板内的自绘标签条与自动新建终端的 effect，标签回到外层坞标签条；空状态恢复「没有打开的终端」与「新建终端」按钮，关闭当前终端选中相邻标签。`terminal.toggle` 恢复开合切换语义。
- **坞标签条**：外层标签条改用 `Tabs`/`Tab`，保留原版几何（96–176 宽、24 高、6 圆角、悬停/选中同底、图标 150ms 淡入叉号、Delete 关闭）且不设指示器，保持原有无滑块动画；标签条支持文件多标签、终端多标签与外层格混排。
- **偏差**：`Tree` 的官方交互为单击选中、双击/Return 触发 `onAction`，右坞文件树与变更树统一采用该语义（原版单击即打开）；提交信息框未接入 `Ctrl+↵` 快捷键（受 `TextField` 事件限制）。新增角色令牌（`file-tree-row-hover`、`review-mark-*`、`review-empty-*`、`review-splitter-active`、`review-splitter-glow-ink`、`launcher-hover`）均定义在 `apps/desktop/nsh.json`。`packages/design-system/src/menu.tsx` 为 `AppMenuItem` 透传 `accessibilityDescription`；`scroll-area.tsx` 导出 `scrollbarTheme` 供 `List` 使用。

### 动画与吉祥物官方方式对齐（2026-12-18）

按 nsh「构建界面」动画文档统一动效工具为单一通道：能用 transition / motion / Animated / Canvas 动画值表达的都在 UI 线程原生播放，不保留两套实现或兼容分支；只有角色物理模拟（吉祥物）与离散表情调度保留 JS 计时，且不逐帧驱动样式。

- **吉祥物恢复为原生 Canvas 实现**：删除入口页静态 PNG（`modules/conversation/src/ui/assets/mascot.generated.ts`）与 4pt 摆动，迁入原版 emotion-ball 的几何与 32 套表情数据，渲染层改为 nsh Canvas，驱动层保留 rAF 状态机（眼环弹簧、眨眼、池内轮换、注视、自旋、撒花、待机动作、自动巡演）。入口页通过 `WindowShell` 的鼠标事件跟踪指针注视，点击触发自旋；`mascot.autoTour` 与 `mascot.followPointer` 已接入；配色使用 `cp-mascot-body` / `cp-mascot-body-highlight` / `cp-mascot-body-shade` / `cp-mascot-eye` 主题令牌。无第二轮渲染路径。
- **流光环改用 Canvas 动画值**：`agent-ring` 去掉 16ms `setInterval` 逐帧推信号，改为固定圆角框 `Path2D` 裁剪 + `AnimatedValue.rotate` 旋转 conic 渐变的原生重放（2400ms / 5600ms 线性循环，还原原版透明叠层）。未采用 `Shader`：本机 Windows wgpu/DXC 创建管线失败（`validator version 1,7 does not support target profile`），`Shader` 无法出图；Canvas 动画值同样保证动画期间不运行 JS。
- **定时器动画收口**：存储占用条改用 `Animated.timing` 的 `delay`；横幅停留与淡出改用 `Animated.sequence` / `Animated.delay`；思考句退场改用 `Animated.parallel` 完成回调清场；迷你地图预览卡改用 `AnimatedValue.spring`（stiffness 484，damping 44）驱动 `translateY`，轨道条宽度改用 `scale` 过渡。视觉时长与缓动保持不变；各 transition / keyframe 动画补齐 `reduceMotion()` 守卫，减弱动态效果下直接到位。

### nsh 原生迁移（2026-12-13 至 2026-12-17）

架构已切换为纯 nsh 原生客户端（`apps/desktop`，TSX + Rust 扩展 `poietica-native`）+ Core + Runtime；旧 Electron/React 源码、`ui-kernel`、`host-kernel`、`conversation-kit`、`modules/update`、旧构建配置与像素工具链已删除（提交 `a1ac6aff`）。界面按迁移前的原版实现与截图基准逐页复刻。

**nsh 平台约束**（写代码前需遵守）：

- nsh 运行时为 Rust + QuickJS（LLRT），模块名不带 `node:` 前缀，使用裸模块名 `path`、`fs/promises`；`node:` 前缀只用于 `tooling/**` 与 Bun 侧代码。
- 组件函数只在首帧执行一次；把信号求值成局部变量或 props 快照会冻结在首帧（包括 `Menu` / `Popover` 的 children 只构造一次）。会变化的状态传取值函数或信号，并在 JSX 中求值；令牌颜色通过函数每次现取，不在模块顶层缓存。
- 条件渲染用 `<If when={...}>`，`when` 直接传对象本身（传比较结果会把泛型推断为 boolean）；`Each` 与 `If` 是全局标识符，无需且不能 import。`Each` 的 children 参数为 `(item: () => T, index: () => number)`，key 回调第二参是数字；`List` 的格子会复用，行级展开 / 悬停状态放在父层按 key 的 signal 中。
- nsh 按设备像素取整布局长度：1 个设备像素的卡框与分隔线使用 `hairline()`（`1 / pixelRatio()`），直接写 `1` 在 150% 缩放下会画成 2 个物理像素。
- `Intl.RelativeTimeFormat` 与 `toLocaleString` 跟随应用语言，中文日期与相对时间需自行格式化。
- nsh 的 stdin 等待队列上限为 1 MiB：`CoreClient` 将超过 256 KiB 的请求按 256 KiB 切片写入（`apps/desktop/src/host/stdin-slices.ts`）。
- 图标使用 `kubai-icons-nsh` 的线性（line）名称表；文件类型与品牌标记使用预栅格 PNG data URI（nsh 只打包应用目录内文件，TS 跨包导入不受限）。
- `DiffView` 需要显式高度；`Overlay` 使用 `class="inset-0"` 铺满窗口；`TextView` 通过 `renderCodeBlock` 自绘代码块抬头；Canvas conic gradient 的 `startAngle` 需由 signal 推进（传 AnimatedNode 会得到 NaN）。
- nsh 侧不为 UI 拉入 zod 契约或 omp 类型：`@oh-my-pi/pi-ai` 会把 `@types/node` 拖进类型图并覆盖 nsh 环境声明，`ui` 对契约形状使用本地轻形状并保持与 contract 同步。
- `nsh test apps/desktop` 会尝试打包应用目录下所有 `*.test.ts`，宿主的 Bun 测试（`storage.ts` / `command-output.ts`）放在根 `tests/` 并纳入 `tsconfig.tests.json`，避免被当成 nsh 应用测试。
- `RichEditorPlugin.captureKeys` 需经 `defineExtension` 以高于 `StarterKit` 的 priority（1000 以上）挂入，否则按键先被 StarterKit 的键位处理；`setContent` 后光标停在文档起点，需要 `focus('end')` 把光标移到末尾。
- `nsh test` 注入的 `MemoryClipboard` 只实现文本；`Clipboard.writeImage` / `readImage` 在测试进程里恒为空。图片剪贴板需在开发实例或打包实例中验证。

**遗留偏差与限制**：

- 窗口标题栏与窗口控制改用 `nsh/base` 的 `TitleBar` 与系统窗口按钮（标题栏高 36，`titleBar.style: hidden`，不设 `frame: none`），Win11 最大化按钮的 snap 悬停面板随系统按钮恢复（E-01 关闭）；CJK 600/700 合成加粗，用户已接受（E-03）。
- 未识别工具抽屉退成 JSON 展示；`DiffView` 高度按首尾公共行估算；行内文件引用保持代码字形（E-05 / E-06 / E-07）。
- 存储页的内置浏览器（WebView2）缓存与站点数据按 profile 目录量删：nsh 未暴露 WebView2 会话级 `clearCache` / `clearStorageData`，运行中的 WebView2 可能占住部分文件；清理后由存储页重新测量占用。缓存预算强制已迁移（Host 启动 60 秒后检查 `Cache` 与 `Code Cache`，超出则清对应目录）。
- 旧轮回复操作支持悬停与键盘焦点显隐（`onFocusIn` / `onFocusOut`）；异常停止（aborted / error）默认收起过程，按用户验收要求偏离原版始终摊开的行为。
- 附件预览边界（2026-12-15）：pending / started 气泡图片的 `previewData` 不落盘（重启后草稿缩略图靠 sha256 重建，发送中的 SubmissionJSON 不再携带 previewData）；本地预览读取上限 1.5 MB。
- 复制为图片走 GDI `PrintWindow(PW_CLIENTONLY | PW_RENDERFULLCONTENT)`；失败时依次回退 `PrintWindow(0)` 与桌面 DC `BitBlt`，回退路径在窗口被遮挡时会截到遮挡内容。产出 PNG 使用 stored deflate，体积大于常规压缩 PNG。

**已关闭项**：E-10、E-15、E-18、E-19、E-21、E-22、E-23、E-24、E-25 已随迁移完成；minimap 动效与滚顶加载、浏览器缩放 / 元素拾取 / 标签并入右坞、终端 ConPTY（`ext/poietica-native/src/pty.rs`）、附件草稿缩略图、设置页 `hairline()` 细线均已完成。凭据保险库（`modules/secrets/src/vault` + `NativeCrypto` DPAPI）、`shell.trashItem`、原生文件夹 / zip / 保存对话框与智能界面 WebView 卡片已迁移。存储页宿主能力（`apps/desktop/src/host/storage.ts` + `NativeStorage`：硬链接去重扫描、清理、缓存）、辅助对话的流式与话题账（`side-session.ts`，side.topic / side.delta / side.notice 订阅）、定时任务系统通知与通知点击回对话、技能 / MCP / Python / 文件 / 工作区的通知订阅已补齐。输入卡斜杠命令已迁移：`commands.catalog` / `commands.list` 命令表、三阶段斜杠面板与键盘选择、`commands.run` 执行、`commands.output` 横幅（多行摘要、手动改名、复制全部输出）、`/share` 确认弹窗与 `/context`、`/model`、`/effort` 的控件打开请求；命令清单与路由判定在 `slash-commands.ts`，输出横幅换算在 `command-output.ts`，会话侧命令表、输出与末轮状态在 `ThreadSession`。图片灯箱已补齐：正文图片经 `TextView.parse` + `imagesOfDocument` 分组，用户附件与工具截图各自成组，支持翻页、计数、缩放（按钮 / 键盘 / 滚轮 / 双击 / 拖拽 / 捏合）与关闭；无头环境 `Image.onLoad` 不触发时按 data URI 头解析尺寸回退。智能界面复制为图片已补齐：`NativeCapture.captureRect` 抓主窗口客户区像素，`captureAreaOf` 换算 DPR 与可见裁切，行内与展开对话框表头共用工具条，实测 128×96 窗口区域抓到有效红色像素并经 `Clipboard.writeImage` 写入系统剪贴板（读回尺寸一致）。发布打包链已对齐 nsh 官方链路：`desktop:package` 用 `nsh package` 输出 `apps/desktop/release`，发布脚本把 Core sidecars 复制到 `Poietica/core/` 并重打 `<Name>-<version>-windows-x86_64.zip`，`nsh publish` 生成签名 `.nshpkg` 并用 `nsh verify` 校验，`nsh update-manifest --key` 写入 `latest.json`、`latest.json.sig`（含上一版差分补丁），`verify-channel` 校验 GitHub latest release 的清单、签名清单、归档与 OTA 包可访问；旧自定义 `latest-json` 包装与 `SHA256SUMS.txt` 已删除。UI 动效与交互已补齐：Python 忙碌图标与跨组件 Loader 旋转（`Spinner`）、模型角色与供应商折叠面板身高 160ms ease-out 过渡（`CollapsePanel`）、标题生成扫光（`ShimmerText`）、旧轮回复操作悬停与键盘焦点显隐；流式正文改由 `TextView` 的 `streaming` 选项按块更新（E-08 关闭），一次性任务日历与时刻改由 `DatePicker` / `TimeField` 承载（E-20 关闭）。缓存预算强制已迁移：Host 启动 60 秒后检查 WebView2 `Cache`（超过 128MB × 1.25）与 `Code Cache`（超过 64MB），超出则清对应目录并记录日志。

### 浏览器内容区驱动光效（2026-12-21）

按卡片光效规格替换 `modules/browser` 的 `agent-ring`：`Shader` WGSL 叠加层直接铺在 `browser-viewport` 内（`pointerEvents: none`，与右坞内容区同宽高，底角由右坞面板圆角裁剪），绘制染色、双色相、亮斑、双彗星、白色光泽与 Bayer 8×8 抖动像素；按用户要求删去外侧点阵、边缘细线与角落 rim 弧线，浏览器底色保持 `cp-ground`。驱动状态点亮时按 160ms 淡入、320ms 淡出指数曲线进入；循环周期 33.6s；浅色主题改用染纸混合（22% 染色、86% 色相混合、45% 白色光泽），深色主题使用 `1 - e^(-light * 1.15)` 与白色叠加；`keep` 区域按 24px 内缩近似内容文字保护；固定使用默认值（强度 75%、色相宽度 60px、文字保护 55%），色板固定 Lagoon（`agent-glow-*` 令牌），不保留调参面板与开发版入口。减弱动态效果冻结循环并停止 rAF，悬停淡入仍生效。

**修正 2026-12-18 的 Shader 结论**：此前记录的 `validator version 1,7 does not support target profile` 根因是系统 `PATH` 中 IntelliJ JBR 目录携带旧版 `dxil.dll`（1.7）与旧 `dxcompiler.dll`，wgpu 的动态 DXC 优先加载了它们；清掉这些目录或把新版 `dxcompiler.dll`（1.10）+ `dxil.dll`（1.8）放到宿主可执行文件同目录后，Windows `Shader` 即可正常创建管线并渲染。`tooling/nsh/nsh.ts` 在 Windows 过滤含 `dxil.dll` 的 PATH 目录，并在调用 `nsh run/test/check/build` 前把 `dxcompiler.dll` 与 `tooling/nsh/dxil.dll` 复制进应用开发宿主目录（`<app>/.nsh/rust/target/debug`）供 `nsh run` 宿主优先加载；`tooling/release/release.ts` 在打包目录复制 `tooling/nsh/dxil.dll`，与 nsh 自带的 `dxcompiler.dll` 一起由 zip 与安装器分发。运行中的旧开发宿主若已加载 JBR 的旧 DLL，需要重启一次。

### 产品与运行时裁决

- **数据根统一为 `%APPDATA%\Poietica`**（2026-12-20，取代 2026-12-17 的「复用」条）：nsh 的 `nsh.json` `dataDir` 只在打包版生效，`nsh run` 开发版的 `process.dataDir` 固定是应用 id 目录（`%APPDATA%\com.poietica.Poietica`），因此数据根改由应用自己解析：`CoreClient` 取 `APPDATA\Poietica`（`process.dataDir` 不再参与），`resolveDataRoot` 去掉 `isPackaged` 分支，只保留 override。`capabilities.fs` 显式授权 `${homeDir}/AppData/Roaming/Poietica` 的读写（`${dataDir}` 在开发版指向 id 目录，不能代替）。Host 状态 `host.json`、凭据库 `secrets/vault.json`、`storage-usage.json` 与 Core 的 `DataLayout` 共用该根；WebView2 profile 仍走 `process.cacheDir` 下的 `WebView2` 子目录（缓存目录不属于数据根）。发布版与开发版、`core-data` 旧布局的历史目录一并删除。
- **构建界面官方方式对齐**（2026-12-17）：按 nsh 官方「构建界面」文档收敛为单一实现：主题令牌只在 `apps/desktop/nsh.json` 定义，删除 CSS 令牌源、`tooling/nsh/tokens.ts`、`tokens.generated.ts` 与 `color`/`points`/`css`/`raw`/`shadow` 辅助层，统一使用 `token()` 与令牌类；阴影令牌迁到 `tailwind.shadow`（浅/深两份，`shadow-* dark:shadow-*-dark`）；`Switch`、`Segmented`、`CollapsePanel`、`ScrollArea`、`Spinner`、`SettingsSelect` 改为包装 `nsh/base` 的 `Switch`、`Tabs`、`Collapsible`、`Scroll` 内置滚动条、`animate-spin`、`Select`；侧栏会话列表改用 `List`；侧栏/右坞展开收起改用 `LayoutAnimation`；思考句的波浪淡入改用 `AnimatedValue` 驱动透明度，去掉 33ms 定时器；手写 `role="button"` 的侧栏行、输入卡按钮与设置导航改由 `Button`/`IconButton` 承载；文字字符 `›` 改为 `Icon`；`style-boundaries` 改为检查 TSX 原始颜色字面量、CSS 变量引用与调色板类。界面为中文单语，未引入 `locales/` 与 `t()`；`agent-ring` 的 Canvas 锥形渐变 `startAngle` 在 nsh 0.9 只接受数字，仍由定时器推进 signal 重绘；像素级复刻的几何值继续用 `style` + `token()`/`hairline()` 表达。
- **构建界面官方组件收敛（第二轮）**（2026-12-17）：删除自写的第二套控件实现，全部改用 nsh 官方组件：窗口标题栏改用 `nsh/base` 的 `TitleBar`，保留系统窗口按钮并删除自绘 `WindowButton` 与 `frame: none`；用量页趋势图与 26 周热力图改用 `nsh/base/plot` 的 `Plot`、`Line`、`Grid`、`PlotAxis`、`Cell`，删除 Canvas 手绘曲线、坐标轴与命中计算；流式正文删除自写 Markdown 渲染器 `streaming-prose.tsx` 与临时淡入分段，统一由 `TextView` 的 `streaming` 选项更新；一次性任务日历与时刻改用 `DatePicker` / `Calendar` / `TimeField`，删除手写日历网格与时刻列；功能层不再直接使用 `nsh/base` 的 `Input` 与 `Slider`，统一经 `TextField`（新增 `bare` 变体与键盘属性透传）与新增的 `Slider` 封装。剩余 `nsh/base` 直接导入仅限复合文档元素 `TextView` / `DiffView` / `Terminal` 与浮层原语 `Popover`。
- **网络官方方式对齐**（2026-12-17）：审查页的 GitHub GraphQL/REST 请求从 Core 迁到 nsh 客户端，删除 Core 的 GitHub HTTP 客户端与 11 个 `github.*` RPC，契约只保留 `github.access` 返回凭据令牌与工作区远端仓库；客户端在 `modules/review/src/ui/github-client.ts` 用全局 `fetch` 发请求，`github-model.ts` 承载查询与映射，页面用 `tanstack-query-nsh` 的 `useQuery` / `useMutation` 管理列表、详情、评论与合并，缓存按工作区与编号分键（`staleTime` 15 秒，聚焦与恢复联网自动重取，mutation 成功后失效详情与列表）。`apps/desktop/nsh.json` 的 `capabilities.network` 用 `http` 精确授权 `api.github.com` 的 `/repos/`（GET/POST/PUT）与 `/graphql`（POST），保留 `avatars.githubusercontent.com` 远程头像。超时用 `AbortSignal.timeout(30s)` 与调用方 signal 合并，取消透传调用方 AbortError；错误分类覆盖 HTTP 非 2xx、403 限流、401 刷新凭据一次、断网 TypeError、超时 TimeoutError、能力拒绝 `ERR_ACCESS_DENIED`、GraphQL 节点缺失与合并被拒。Python 安装包下载（约 30MB，超过 nsh `fs.writeFile` 8MiB 上限且安装与探测耦合 Core 工具目录）与 omp 引擎、MCP 流量留在 Core/Runtime，均为 nsh 运行时之外的 Bun 后端或引擎进程，nsh 网络文档不适用于这些进程；保持单一实现，不迁移到客户端，也不在客户端保留第二套相同逻辑。
- **浏览器驱动边界**（2026-12-17，2027-01-02 由「内置浏览器 agent 控制」取代）：nsh 0.9 的 WebView2 封装没有 `WebContents.debugger` / CDP 挂载接口，当时面板只作用户查看器；2027-01-02 起用 nsh 0.12 WebView 的官方 `evaluate` 与 `sendInput` 驱动内置面板（`browser_*` 工具经 `browser.host.*` Host 方法），外部 Chromium relay（`browser.relayEndpoint`）与 omp `browser` eval API 保持不变。
- **缓存预算强制**（2026-12-17）：Host 启动 60 秒后检查 WebView2 `EBWebView/Default/Cache`（超过 128MB × 1.25）与 `Code Cache`（超过 64MB），超出则清对应目录并记录 `chromium caches over budget cleared`。
- **Journal 与 SQLite 维护**（2026-12-17）：Journal 保持完整事件与序号无空洞约束，不按时间删行；时间线独立索引迁移后单独立项评估保留期。自动 VACUUM 不执行（受 `sql-guard` 禁止），备份走 `VACUUM INTO`，空间回收留给停机维护。
- **检查点保留策略**（2026-12-27 取代 2026-12-17 条）：检查点日志保留最近 400 条且 30 天内，超限时原子重写裁剪；影子仓库 `gc.auto=0`，不主动回收已裁剪记录对应的 git 对象；超过 8 MiB 的未跟踪文件写进影子仓库排除表，超过 2 万个未跟踪文件时跳过快照。
- **写租约 TTL**（2026-12-17）：不增加心跳续租，默认 TTL 从 60 秒调到 30 分钟；同 Thread 重入续期。
- **engine-omp 两处本地实现**（2026-12-17）：保留 `resolveThinkingLevelForModel` 与 `enabledModels` 的现有本地实现，避免替换官方 helper 改变入口页 `off` / `auto` 展示与模型启用边角结论。
- **MCP 在线目录**（2026-12-17）：MCP 页不展示在线目录（Smithery 停服且 omp 19 已删 SDK），保留本地过滤、导入 JSON、手动新建与 `mcp.catalog` 转发契约。
- **安全与凭据范围**（2026-12-17）：本轮沿用 DPAPI 保险库与本机 L1 边界；L2 受限令牌 / 低完整性级别、审批超时配置化、账号 / OAuth 令牌迁移按 ADR-008 作为后续独立安全切片，不阻塞 nsh 界面与发布链。
- **发布与下发官方链路**（2026-12-17）：按 nsh「发布」「下发与安全」文档接入官方签名与 OTA：`keys/root` 离线根密钥签发 `keys/release` 的证书（仅覆盖 `com.poietica.Poietica`），`keys/update` 签名更新清单；`apps/desktop/nsh.json` 配置 `updater.publicKey` 与 `updater.packages.roots`；`version:set` 每次发布递增 `build`，应用构建与 `.nshpkg` 共用计数；发布脚本依次执行 `nsh package`、`nsh publish`、`nsh verify`、`nsh update-manifest`（`latest.json.sig` 与差分补丁随 Release 上传），不再由 `latest-json` 包装生成 `SHA256SUMS.txt`。客户端 `UpdateController` 先 `checkForPackage` / `downloadPackage` / `restartToPackage`，无包更新时再 `checkForUpdate` / `downloadUpdate` / `installAndRestart`，`canInstall` 为 false 时走 `openUrl` 打开下载页。Windows 可执行文件本身仍未做 Authenticode 签名（无代码签名证书，SmartScreen 提示未知发布者），清单与 OTA 包校验已签名。

- **删除只读档**（2026-11-22）：`Posture` 与策略预设恢复三档 `ask` / `auto-edit` / `full-access`；网络出口不再有单独的“关闭”档，硬关网络需另立独立开关。
- **Python 改为复用系统解释器**（2026-11-22）：不随包安装或删除 Python；`python.status` 增加 `outdated`，删除 `python.remove` / `python.busy`；探测 `py -0p`、注册表、PATH、`%LOCALAPPDATA%\Programs\Python` 与 Program Files 并实跑验证；uv / Astral 管理的解释器默认不算系统 Python；安装钉住官方 3.15.2，最低版本 3.11；界面无删除按钮。
- **定时任务对齐 ZCode 调度模型**（2026-11-22）：原子认领与僵尸回收、`<automationId>:<scheduledFor>` 幂等运行键、失败退避、`max_runs` / `end_at`；`schedule_rule` 为自定义重复的唯一调度事实，规则计划不写 `cron`；调度器留在 Core；一次性任务错过即终态；`runNow` 直接派发；保留每任务 `catchUp` 选项；列表与编辑器显示 `lastError` / `retryAt`。
- **定时任务的提交来源**（2026-11-19）：`SubmissionView.origin` / `conversation_submissions.origin` 区分 `user` 与 `automation`；automation 提交不画用户气泡、不进取回文字、不参与首句自动起名；界面用居中系统条显示任务指令原文；线程名取任务名；提交错误码文案收在 `product-model` 的 `submissionErrorText`。
- **存储账目**（2026-12-03）：存储页「Agent 数据」不计 `native-home`（omp 原生模块归入内置工具，是随版本变化的常数）；浏览器缓存回收覆盖 `run/daemons/.../omp.browser.*.profile` 与 `browser-profiles/<浏览器名>-<hash>` 两类 profile；`models.db` 的三代策略保持不变。
- **存储占用契约与宿主实现**（2026-12-24）：删除恒为 0 的 `kernel-state` 槽位与无消费者的 `cleanable` 字段，`storage.clear` 只返回空对象、不再回传 `freedBytes`（取消清理前后两次子树扫描，由页面清理后重测一次）；Host 存储改用 `DataLayout` 与契约 schema，缓存预算合并为一次原生测量，NativeStorage 每个文件只打开一次句柄同时取大小与硬链接身份；`PROTOCOL_VERSION` 升到 100。
- **授权管理删除**（2026-12-27）：删除设置页「授权管理」、`policy.grants.list` / `policy.grants.revoke` 契约与实现、`policy_grants` 表、ARP `policy.grant`、`policy.granted` / `policy.revoked` 审计事件及对应桌面会话；「本会话都批准」仅在当前会话进程内放行。`PROTOCOL_VERSION` 升到 102。
- **设置实现精简**（2026-12-24）：偏好默认值只由契约 `Preferences` schema 生成，宿主初始偏好与设置页「恢复默认」共用同一份定义（恢复默认补齐 `modelPicker` 与 `updates`）；删除无调用方的 `theme.set` / `theme.changed` 及 CoreClient 的重复处理，主题只经 `prefs.update` → nsh `setColorScheme`；`prefs.update` 的 Core 宿主调用改走统一更新路径（补齐持久化与广播），删除 CoreClient 中 Core 不调用的 `uiState` 宿主分支；`host.json` 载入按 schema 校验且不再触发启动写盘，内容未变化时跳过保存；`UiStateKey` 收敛为实际使用的五个键并补上 `conversation.draftAttachments`，删除无引用的 `UI_STATE_RESTORE` / `UiState` schema、偏好错误码与 `SettingsService.describe`；`PROTOCOL_VERSION` 升到 101。宿主状态仍落 `host.json` 而非 `nsh/storage`：nsh 开发版不能跟随统一数据根，`nsh/storage` 只用于会话阅读位置。
- **应用 id 与更新路径对齐**（2026-12-24）：项目尚无用户，`apps/desktop/nsh.json` 的应用 id 由 `com.poietica.Poietica` 改为 `Poietica`，并删除 `dataDir` 与临时 `logDir`：nsh 默认数据目录 `<APPDATA>/<app id>` 即 `%APPDATA%\Poietica`，与业务数据根、启动器读取的 `%APPDATA%\Poietica\updates` 及 `downloadPackage` 写入位置一致，日志落在 `%APPDATA%\Poietica\logs`；`capabilities.fs` 收敛为读 `${dataDir}` 与 `${homeDir}`、写 `${dataDir}`。`keys/release.cert` 用 root 密钥重新签发，覆盖 `Poietica`、发布密钥不变；`tooling/release` 的通道校验与清单测试同步新 id 与包名 `Poietica-<build>.nshpkg`。已有 0.7.2/0.7.3 安装仍绑定旧 id，应用内更新不再覆盖它们（无用户，不迁移）。更新横幅提示与动作拆分到纯模型 `update-model.ts`，`available` 常驻到点击下载或稍后，手动检查清除已稍后状态并重新显示结果，下载/安装失败回报通知并保持可重试阶段，启动自动检查只执行一次，横幅与帮助菜单的「重启并安装」共用运行中对话确认。
- **Runtime worker 分派**（2026-11-17）：`runtime-entry` 必须先调用 `dispatchChildMode` 再进入 runtime 主模式，否则 omp 的 eval worker 子进程会落进 runtime 模式并以 `badArguments` 退出，`computer` 工具不可用。
- **omp 升级记录**：18.16.0 → 19.1.0、19.1.0 → 19.1.1 与 19.1.1 → 19.8.6 的变更报告归档在 `docs/omp-upgrades/`；升级按 ADR-013 执行。
- **omp 19.8.6 适配**：pi-tui 重写后主题单例换成 `currentTheme` 信号与 coding-agent 主题服务（`ensureTheme` / `initTheme`），扩展 UI 上下文改实现 `ExtensionTheme`（自建 `bold`/`italic` 等门面）、`ExtensionUiFactory`、`ExtensionCustomFactory`，删去 `setEditorComponent`/`getEditorComponent`；`secrets.enabled` 由布尔改为 `auto` / `on` / `off` 枚举，设置目录在枚举缺 `ui.options` 时从 `values` 派生选项；`deobfuscateSessionContext` 被上游移除，会话历史改在 `engine-omp` 内对助手内容与分支/压缩摘要反混淆；插件 installer 独立函数移除（归 `PluginManager`）；discovery 外来 provider 移除 `cline`、`cursor`、`gemini`、`github`、`vscode`、`windsurf`；Windows 原生模块只剩单个 `pi_natives.win32-x64.node`（无 baseline/modern 两份），Core 构建、发布复制、`verify-dist` 清单与测试同步更名；`omp-upgrade-pull` 修正为读写 `workspaces.catalog`。
- **数据迁移**：按 ADR-004 执行；备份在迁移成功后删除，失败保留最近一份。
- **日志**：级别语义、记录 schema 与脱敏边界见 `packages/logging/README.md`；Core 与 Runtime 各自写 `logs/` 下的 JSONL（本地日历日、保留 7 天、生产不落 debug），客户端日志经 nsh 平台输出；日志不承载会话事实。

### 迁移到 nsh-ui（2026-12-30）

按用户要求将客户端 UI 切换到 nsh 官方 UI 库 `nsh-ui` 0.2.0（`apps/desktop/nsh.json` 声明），并安装对应 skill（全局 `~/.agents/skills/nsh-ui`）与 MCP（Trae 用户配置 `mcp.json` 的 `nsh-ui`）。功能与外壳直接使用 `nsh-ui` 的 `Button`、`Input` / `Textarea`、`Select`、`Dialog` / `AlertDialog`、`DropdownMenu`、`Tabs`、`ToggleGroup`、`Switch`、`Checkbox`、`Slider`、`Toggle`、`Tooltip`、`Spinner`、`Progress`、`ScrollArea`、`Tree` 等（侧栏会话行右键菜单于 2026-12-31 改为系统菜单 `Menu.popup`，见「界面性能优化（2026-12-31）」）；删除 `packages/design-system` 中与之重复的 17 个包装组件（`Button`、`IconButton`、`Pressable`、旧 `TextField` 实现、`Switch`、`Checkbox`、`Slider`、`Segmented`、`Toggle`、`AppMenu`、`AppDialog`、`ConfirmDialog`、`Tooltip`、`ProgressBar`、`Spinner`、`CollapsePanel`、`Page` / `Section`、`ScrollArea`、`cn`）。保留并改造为 `nsh-ui` 组合：`TextField`（`nsh-ui` `Input` / `Textarea` + `leading` + 右键编辑菜单）、`Settings*`（`nsh-ui` `Switch` / `Select`）、`FileTree`（`nsh-ui` `Tree`）、`StateDot`（`nsh-ui` `Spinner`）、`Banner`（`nsh-ui` `Spinner` / `Progress` / `Button`）、`ContextMenuHost`（程序化文本菜单宿主）与 `scrollbarTheme` / `appScrollbarTheme`（供 `List` / `Scroll` 使用）。

- 样式变化已获用户同意：控件尺寸、圆角、焦点环、菜单与弹窗外观改由 `nsh-ui` 令牌与组件决定；`theme.json` 补充 `border`、`card-foreground`、`popover-foreground`、`warning-foreground`、`info-foreground`、`ring-invalid`、`overlay`、`shadow`、`sidebar-*` 等语义令牌，删除只被旧包装使用的 `switch-*`、`segmented-*`、`settings-input-*`、`dock-tab-active`、`code-header-*`、`destructive-soft*`、`overlay-backdrop`、`ui-palette-blue-400`、`control-height-sm`、`cp-timeline-tabs-active` 等令牌。
- 保留 `nsh/base` 直接导入的范围：`TextView`、`DiffView`、`Terminal`、`Popover`、`TitleBar`、`Toolbar`、`List`、`Scroll`、`Collapsible`、`RichEditor` 系列、`DatePicker`（一次性任务日历使用其专属属性）、`nsh/base/plot`；`Mascot` 因需要 `onPressDown` / `onPressUp`、`ConversationMinimap` 的轮次刻度因常驻数量多（见「界面性能优化（2026-12-31）」）直接使用 `nsh/base` 的 `Button`。
- `AlertDialogAction` 先发 `onOpenChange({ open: false, reason: 'select' })` 再调用 `onPress`，确认弹窗在 `onOpenChange` 中忽略 `select`，由动作回调自行清理状态；`nsh-ui` `Spinner` 无 `color` 属性，颜色改用 `text-*` 类；`DropdownMenu` 没有 `offset`、`spacing`、`closeOnPressOutside` 属性，对应样式交给 `nsh-ui` 令牌。
- `tooling/depcruise/config.cjs` 的 `not-to-unresolvable` 白名单加入 `nsh-ui`；`modules/terminal` 不再使用 `@poietica/design-system`，移除该依赖。
- 顺带把 `modules/conversation/src/ui/timeline/tool-view.ts` 的 `hasPatchHeader` 改为常量数组判断，避免 `english-ui-text` 只减不增闸门计数（行为不变）。

### 删除代码审查页并迁移插件入口（2027-01-01）

- 删除侧栏「代码审查」入口、`review` surface、`PrSession`、GitHub PR 页面与网络依赖（`pr-page.tsx`、`pr-list.ts`、`github-client.ts`、`github-model.ts`、`avatar.tsx`、`github-context.ts`、`github.access` 契约、`tanstack-query-nsh` 与 `capabilities.network`）；右坞「审查」工作树面板与回合改动 / 撤销保留。
- 设置页「插件」迁为顶层侧栏入口；插件页按参考布局重做：顶部刷新与「添加」菜单（添加插件市场、安装本地 Host 插件），插件市场 / 已安装两个视图；插件市场按来源分组展示可安装插件并就地刷新，已安装合并为一个列表并用 OMP / Host 标记区分，插件详情页承载启停、卸载、Host 设置与重载。
- 修复「正在读取…」不结束：NSH 组件只在首帧执行，旧实现在组件体用 `if (!loaded()) return` 占位，数据返回后不会重渲染；改为在 JSX 绑定中按信号条件渲染。`PluginsSession.load()` 改为 `Promise.allSettled` 分别更新四项数据并合并错误，单个接口失败时其余区块仍可用，同时用请求序号防止旧响应覆盖新响应。
- 契约删除 `github.access`，`PROTOCOL_VERSION` 115 → 116。
- 添加插件市场弹窗按参考图重做：风险提示条、来源输入与拖放提示、`选择目录` 与 `添加插件市场` 按钮、风险确认勾选；未填来源或未勾选风险确认时提交按钮禁用，关闭弹窗恢复初始状态。

### 工作区副本重构为工作树（2027-01-01）

- 按 DSH 的 worktree 服务与会话工作树流程重构：Git 引擎落在 `@poietica/git/worktree`（创建、恢复、缺失检查、保守清理、分支清单、远程地址归约、名称生成与过滤器禁用），工作区模块提供 `worktrees.*` 契约与服务，对话模块承载线程级请求、创建暂留与失败重试、目录缺失恢复、回到源工作区、归档清理。
- 删除 `workspaces.createIsolated` / `workspaces.deliver` / `workspaces.discard`、隔离副本菜单与快捷键入口；隔离工作区相关错误码同步移除。
- 输入框灰色上下文栏最右侧新增 DSH 风格「新建工作树」开关：未选时显示当前分支，勾选后从当前分支或菜单选定的本地 / 远程分支创建，支持搜索基础分支、命名对话框、前缀偏好持久化；线程创建失败 / 缺失时在输入框上方显示创建进度与恢复卡片。
- 协议版本 117 → 118；新增 `worktrees.inspectCheckout` / `worktrees.bases` / `worktrees.validateName` 与线程工作树方法，移除旧隔离方法，契约快照同步。
- 为保留已有本地数据，`workspaces` 与 `conversation` 追加 v2 增量迁移补齐工作树字段（未改写已执行的 init 指纹）；`DataLayout.worktreesDir` 移除，工作树统一位于源仓库 `.agents/worktrees/`。

### 内置浏览器 agent 控制（2027-01-02）

- **结论与依据**：nsh 0.12.0（当前最新稳定版与仓库声明一致）的 WebView 提供官方 `evaluate`（脚本结果按 JSON 返回，支持 Promise，1 MiB 上限）与 Windows 可信输入 `sendInput`（视口 CSS 像素点击、文本、Enter/Tab/Escape/Backspace；需要 `nsh.json` 的 `capabilities.webview.input: true`）。应用进程内的 WebView2 面板因此无需 CDP、调试端口或外部 Chromium 即可被驱动；不引入监听端口，不存在把用户登录态暴露给本机其它进程的调试接口。Alma 的内置浏览器（`server-go/internal/iabchrome` 的操作集与引用/定位器模型、`desktop-native/br_iab_cdp.go` 的宿主桥、`electron/tools/iabManager.ts` 的页面引擎）采用「页面脚本引擎 + 宿主持久化输入」的分工，Poietica 采用同一分工，并把 omp 的 `browser` eval API 留给外部 Chromium。
- **分层与数据流**：
  - `modules/browser/src/contract/index.ts` 新增 10 个 `browser.host.*`（`owner: 'host'`、`callers: ['core']`、独立 `timeoutMs`）及共享 zod 结构（`BrowserTabInfo`、`BrowserElementInfo`、`BrowserSnapshot`、`BrowserTarget` 等）；`PROTOCOL_VERSION` 122 → 123，契约快照由 `protocol:snapshot` 更新。
  - `modules/browser/src/agent/page-agent.ts`：自包含注入脚本 `browserPageAgent`，提供 `snapshot`（正文、视口、带 `@eN` 引用的可交互元素、开放 shadow DOM 遍历、`selector` 作用域、`viewportOnly`/`includeHidden`/`maxTextChars`）、ref/selector/text 定位（文本按精确优先与交互元素加权）、遮挡检测与 9 点命中、`prepareClick`/`domClick`、`prepareType`/`finishType`/`domType`、`preparePress`/`domPress`（Enter 提交、Tab 焦点、Escape、Backspace、方向/翻页/Home/End/Space 滚动）、`scroll` 与 `eval`（表达式或语句、`await`、DOM 节点摘要、循环引用与 Map/Set/Date/Error 的 JSON 安全序列化）。
  - `modules/browser/src/agent/driver.ts`：`BrowserDriver` 负责任务编排：标签解析与新标签创建、事件驱动的加载等待与操作后静默（`onChange` + `loadSeq` + `settle` 静默窗口，无固定轮询）、页面操作在导航中断时重试一次、结果按契约规格化。点击/输入/按键在 `WebView.inputAvailable()` 为真时走 `sendInput`（文本输入后比对基线值，未写入则退回原生 setter + `input`/`change` 事件）；每次操作前选中标签、调用 `reveal` 显示面板并点亮 `driven` 状态。
  - `modules/browser/src/ui/agent/agent-host.ts`：nsh 适配层（`BrowserAgentHost`）；WebView ref 的登记从 `BrowserPage` 局部表移入 `BrowserRuntime.bindView`/`viewOf`，`BrowserRuntime` 新增 `loadSeq`、`onChange` 订阅、`tab()`、`markDriven`/`clearDriven`（`go`/`reload` 带 `source: 'user' | 'agent'`）。
  - 桌面端：`createApp` 改用 `AppData.browsers`（`AppData` 持有 `BrowserRuntime` 与 `BrowserAgentHost`）；`CoreConnection` 接收 `browserHost` 并把 `browser.host.*` 转发给 `BrowserAgentHost.handle`；`AppData.revealBrowser()` 在无激活对话时切到 browser surface、有对话时打开右坞浏览器面板；`nsh.json` 增加 `webview.input: true`。
  - Core：`modules/browser/src/core/tools.ts` 注册 11 个 `browser_*` 工具（`browser_tabs`、`browser_open`、`browser_navigate`、`browser_close_tab`、`browser_snapshot`、`browser_click`、`browser_type`、`browser_press`、`browser_scroll`、`browser_eval`、`browser_wait`；`browser_wait` 在 Core 轮询标签状态与页面条件）；`core/skill.ts` 注册内置技能 `builtin-browser`；`modules/agent/src/core/policy/policy.ts` 把 `browser_*` 归入 `network` 分类（与 omp `browser` 工具一致）。
- **与旧裁决的差异**：取代 2026-12-17「浏览器驱动边界」中面板仅作查看器、`drivenTabs` 生产路径为空的结论。外部 Chromium relay 与 omp `browser` eval API 保持原样；两套浏览器的页面、登录态与标签页不互通，`builtin-browser` 技能说明该差异与工具选择。
- **权限与审批**：工具按只读与写入分档（`browser_tabs` / `browser_snapshot` / `browser_wait` / `browser_scroll` 为 `read`，其余为 `write`），沿用策略门禁（`full-access` 直接放行，其余档位按写入询问/本会话授权）。
- **已知边界**：只覆盖主文档与开放 shadow DOM，不穿透 iframe；`<select>`、只接受真实手势或复杂键盘导航的控件可能需要 `browser_eval`；`alert` / `confirm` / `prompt` 会阻塞页面脚本，由用户处理；快照不含视觉截图（可用桌面控制工具截图）；`sendInput` 不可用时退回 DOM 合成事件（`isTrusted` 为 false）。
- **nsh 函数源码约束与修正**：nsh 应用打包为 QuickJS 字节码后，函数 `toString()` 返回 `function … { [native code] }`，页面脚本不能靠 `fn.toString()` 注入（原元素拾取 `pickerRuntime.toString()` 同样受影响，静默失效）。改为运行期加载生成的内联 JS 源码字符串：`scripts/generate-inline-sources.ts` 用 `Bun.Transpiler` 把 `page-agent.ts` 与 `picker-runtime.ts` 转成 JS、Base64 写入 `*.source.generated.ts`，`agent/base64.ts` 解码后注入；`generated-sources.test.ts` 校验生成文件与源码一致且可求值。
- **实测**：开发版 `bun run nsh:dev` 中通过对话让 agent 调用内置浏览器：`browser_open` 打开 example.com，`browser_snapshot` 正确读到标题与多语言正文；随后打开本地测试页（127.0.0.1:18765），`browser_type` 经可信输入写入 `hello 123`，`browser_click` 点击按钮，页面状态变为 `clicked:hello 123`，`browser_snapshot` 读到新状态；首次实测暴露了上述 `[native code]` 问题，修正后重测通过。
- **验证**：`bun test modules/browser`（页面脚本、驱动与 Core 工具经真实内核与契约的集成测试 12 例）、`bun test modules/agent/src/core/policy packages/api`、`bun run typecheck`、`bun run check:nsh`、`bun run lint` 均通过。

### 系统托盘（2027-01-02）

- 客户端常驻系统托盘：`apps/desktop/src/tray.ts` 经 nsh 0.12 的 `Tray.set` 显示应用图标（`assets/icon.png`）、悬停提示 `Poietica` 与菜单「显示主窗口 / 退出 Poietica」；左键点击图标、或应用再次启动触发 `Application.on('reopen')` 时恢复并聚焦主窗口。托盘菜单由 `apps/desktop/src/host/tray-menu.ts` 的 `trayMenuOf` 生成。
- 主窗口关闭改为隐藏到托盘：`<Window>` 设置 `closeOnPress={false}` 与 `onClosePress={hideMainWindow}`，应用保持运行；仅托盘菜单「退出 Poietica」经 `Application.quit()` 结束进程。`nsh.json` 的 `capabilities.application` 已授权菜单与托盘，无需新增权限。
- **验证**：`bun run check:nsh`、`bun run nsh build apps/desktop`、`bun test apps/desktop/src/host/__tests__/tray-menu.test.ts`、`bun check -p tsconfig.tests.json`、`bun run lint` 通过；开发实例（`nsh run apps/desktop` 热更新后）的托盘图标经 `Shell_NotifyIconGetRect` 探针确认已注册并返回图标区域。
