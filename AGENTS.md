# AGENTS.md — Poietica 工作守则

架构细节见 `docs/ARCHITECTURE.md`，待决问题、偏差与历史结论见 `docs/refactor-log.md`，随包 omp 的 API 见 `docs/omp-sdk-reference.md`。文档与代码冲突时以代码和 `bun run all` 为准，并将冲突记入 `docs/refactor-log.md`；`docs/ARCHITECTURE.md` 的部分章节尚未随 nsh 迁移刷新。

## 编码规范

- 架构与控制流：遵循高内聚、低耦合原则；优先采用线性控制流，避免深层嵌套。
- 接口与参数：显式暴露内部状态与参数，仅在面向用户的外部接口设置默认值。
- 代码与静态约束：保持代码自解释，不编写文档与解释性注释，仅保留少量阐明设计动因（Why）的注释；以静态检查（Lint）替代人为约定。
- 测试策略：单元测试禁用 Mock，统一采用集成测试模式（允许启动辅助服务）；执行完整的文档驱动端到端（E2E）测试。

## 沟通与写作规范

- 语言与术语：全程使用中文回复与发送消息；采用学界与业界通用的技术术语，禁用生造概念、生僻词及英文生硬直译。
- 语体与修辞：采用平实客观的技术文档语体，直接陈述事实与结论；禁用口语词、拟人、比喻、夸张修辞、标题化包装及空洞概括。
- 指代与句式：指代对象须直接言明，避免读者推断；表头与分类名统一使用中性名词（如“问题”“现象”“影响”“结果”）；禁用“是 X，不是 Y”对比句式。
- 边界与不确定性：禁止防御性表达，不得以限定、转折或免责声明替代直接回答；禁止预设并否定用户未提出的推论，禁止习惯性追加“不能证明”“不能认定”“不代表”“不等于”“不足以判断”“不能保证”等否定式限定。必要的未知项、前提条件与风险须直接阐明且仅说明一次，不省略、不在各判断、来源或建议后重复附加限定声明。

## 项目结构

- Windows 本地 AI agent 桌面应用。`apps/desktop` 为 nsh 原生客户端（TSX，原生能力在 `ext/poietica-native`），`apps/core` 为 Bun 编译的 Core（`poietica-core.exe`，运行时入口 `poietica-runtime.exe`），两者通过 stdio JSON-RPC 通信。
- Core 由 `core-kernel` 装配模块；功能以垂直切片放在 `features/<id>/src/`，子入口包括 `contract`、`core-api`、`core`、`ui-nsh`；`packages/*` 为平台包，`apps/*` 只负责组装，`*.generated.ts` 由 `bun run assembly:core` / `assembly:contracts` 生成，不手改。
- 引擎为 omp（`@oh-my-pi/*`），只经 `@poietica/runtime-protocol` 接入，唯一实现为 `packages/engine-omp`；omp 随包发布，数据位于 `%APPDATA%\Poietica\omp\`，与系统全局 omp 隔离。

## 命令

- 环境要求 Bun 1.4.4+。`bun run all` 是提交前必须通过的主检查（typecheck + format:check + lint + test）；界面改动同时运行 `bun run nsh:test`。
- `bun run dev` 构建 Core 并启动 nsh 桌面端；`bun run nsh check apps/desktop` 做 nsh 类型检查；`bun test <路径>` 运行部分测试（在仓库根执行）。
- `bun run format`、`bun run refs`、`bun run protocol:snapshot`、`bun run core:build`、`bun run core:probe`。
- `bun run new:package` / `bun run new:feature` 是创建包或功能的唯一入口；`bun run version:set <x.y.z>` 同步版本号并递增 `nsh.json` 构建号；`bun run release` 按 nsh 官方链路构建、签名更新清单与 OTA 包并创建 GitHub Release。
- 升级 omp：修改根 `package.json` 的 catalog 与 overrides 中四个 `@oh-my-pi/*` 版本 → `bun install` → `bun run check:omp-doc:write` 刷新 `docs/omp-sdk-reference.md` 行号锚点 → 核对代码中的「omp 知识 #N」注释 → 运行 `core:build`、`core:probe`、`bun run all`。

## 依赖与边界

- `packages/*` 只能依赖更低层（`tooling/depcruise/layers.json`）；`features/*` 按 `tooling/depcruise/feature-tiers.json` 只依赖更低级别；功能之间只经 `contract` / `core-api` / `ui-nsh` 协作，`core-api` 只有 `core` 子入口可以跨功能 import。
- 只有 `packages/engine-omp` 能 import `@oh-my-pi/*`（`apps/core/scripts` 构建脚本除外），也只有 `apps/core` 依赖 `engine-omp`；业务只认 `@poietica/runtime-protocol`。
- 只能 import 本包 `package.json` 声明的依赖；第三方版本只写在根 `package.json` 的 `catalog`，子包使用 `"catalog:"`；依赖改动后运行 `bun install`；禁止循环依赖。
- 平台包、内核与 workbench 不依赖功能（`protocol` 例外，且只 import 功能的 `contract`）；功能包不依赖 workbench、protocol、apps。
- 子入口运行时约束：`core` 不使用 react / electron / zustand；`ui-nsh` 不使用 electron / react / zustand / node-pty / `bun:`；`contract` 与 `core-api` 只依赖 contract-kit、foundation、agent-model、runtime-protocol、core-kernel/events、product-model、zod 与功能 contract；omp 公开类型只从 `omp-types` 取。
- 数据路径只来自 `DataLayout`；nsh 运行时使用裸模块名（`path`、`fs/promises`），不解析 `node:` 前缀；Bun 侧使用 `node:path`。内置只读默认配置放在 `config/`，经 `@poietica/config/<文件>.json` 构建期导入。

## 代码约定

- TypeScript 严格模式；禁止 `any`、`@ts-ignore`、`@ts-expect-error`、`biome-ignore`。规则例外只写进 `biome.json` 的 `overrides`，按精确文件路径列出并在文件头注释说明原因。格式化使用 `bun fmt`；单个函数认知复杂度不超过 15，超出时拆分函数。
- `features/**` 禁止裸 `Error`：业务错误使用 `AppError` 与功能错误码；程序不变量使用 `invariant()` / `assertNever()`；表单校验返回 `{ ok: false, message }`。
- 日志只使用注入的 logger，产品代码禁止 `console.*`；注释、界面文案、提交说明使用中文。
- 存储：SQL 只写在功能 `core/` 下的仓储文件（`repository.ts` / `*-repository.ts` / `repo.ts`）与 `migrations.ts` 中，表名以功能 id 为前缀（`-` 换成 `_`）；JSON 文件统一经 `@poietica/fs-kit` 的 `createJsonDocument`。每份事实只存一处，对话正文只在 omp 会话文件。
- 契约：先写契约再写实现；方法名为 `<命名空间>.<动作>`，`owner` 取 `core` 或 `host`，错误码为 `<契约 id>.<snake_case>`；新契约在 `packages/protocol/src/index.ts` 的 `composeContracts` 登记；契约形状变化时提升 `packages/protocol/src/version.ts` 的 `PROTOCOL_VERSION` 并运行 `bun run protocol:snapshot`。
- 迁移：只操作本功能前缀的对象；已发版迁移不可改写，schema 变化追加版本化前向迁移；迁移前备份，事务失败回滚并只读打开；只读模式下不写库、不启动写入任务（见 `docs/adr/004-data-migrations.md`）。
- 启动与异步：Core 会崩溃重启，通知有损，UI 状态要能靠重读一次恢复，并在每次 Core 就绪后重新拉取与订阅。不吞异常，`catch` 至少记录一条带上下文的 warn，`void promise` 必须带 `.catch`；状态机收尾放 `finally`；每个 `await` 后重新检查是否已释放、取消或代次变化；按会话索引的 `Map` / `Set` 必须有删除路径。Windows 上文件被占用时 rename / unlink 可能报 `EPERM` / `EBUSY`，子进程退出与端口释放较慢，关停要留超时预算。
- nsh 界面：组件与令牌来自 `@poietica/design-system`，主题令牌只在 `apps/desktop/nsh.json` 定义，通过 `token()` 与 Tailwind 令牌类读取，阴影使用 `tailwind.shadow` 的 `shadow-*` 类；1 像素细线使用 `hairline()`。设计系统原语包装 `nsh/base` 的 `Switch`、`Tabs`、`Collapsible`、`Select`、`Scroll` 等组件；可增长集合使用 `List`；动效使用 nsh 原生动画；组件函数只在首帧执行，随信号变化的值要传取值函数或信号并在 JSX 中求值；`Each`、`If` 为全局标识符。界面文案与视觉以 `docs/refactor-log.md` 记录的原版实现与基准为准，不擅自改动。客户端网络请求使用 nsh 全局 `fetch`，目标主机预先声明在 `apps/desktop/nsh.json` 的 `capabilities.network`，界面数据加载使用 `tanstack-query-nsh`。

## 测试

- 使用 `bun:test`，测试放在 `src/**/__tests__/*.test.ts(x)`；`apps/desktop/*.test.tsx` 由 `bun run nsh:test` 运行，`bun test` 已排除该目录。
- 内核级测试使用 `@poietica/core-kernel/testing` 的 `createCoreHarness`；引擎替身来自 `@poietica/runtime-protocol-testkit`，引擎行为变更时一致性用例同时运行 FakeEngine 与 OmpEngine；测试 logger 来自 `@poietica/test-kit`。
- 修复 bug 前先写一个在旧代码上失败的测试。隔离相关改动通过 `packages/engine-omp/src/__tests__/isolation.test.ts` 并运行 `bun run core:probe`。
- 测试文件可以使用裸 `Error` 与 `console`，不受子入口运行时约束，但必须被带 `bun` types 的 tsconfig 收录（`bun run lint` 中的 `editor-project-map` 检查）。

## 工作方式

- 改动只覆盖任务点名范围，不进行范围外的重构。文档未覆盖或存在不确定性的事项记入 `docs/refactor-log.md` 的「待决问题」并暂停该项；与架构不一致但必须采用的实现记入「偏差」并写明原因。
- 提交信息格式为 `<type>(<scope>): <中文说明>`（type 取 feat / fix / refactor / test / docs / chore）；不提交未通过 `bun run all` 的改动。
- 凭据由 Host 凭据库（DPAPI）持有；Core 通过仅允许 Core 调用的 `secrets.lease` 按需取用；手动设置的 API Key 不写入引擎配置；账号与 OAuth 路径尚未完成迁移。
- 唯一引擎为 omp；目标拓扑与事实归属见 `docs/adr/`。
- `bun run check:ratchet` 检查四类存量债务只减不增，减少后运行 `bun run check:ratchet --write` 收紧基线。
