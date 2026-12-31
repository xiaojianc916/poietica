# ADR-013：omp 升级流水线

状态：持续实施；70 处深层 import 需上游提供公开导出后清零。

- omp 版本在根 `package.json` 的 catalog 与 overrides 中精确锁定，升级显式提交。
- 只允许从 `@oh-my-pi/pi-coding-agent` 的公开导出与 `packages/runtime/src/omp-types` 门面导入；深层 import 由 ratchet 基线只减不增看守。
- `tooling/checks/omp-upgrade.ts` 的基线覆盖版本、公开导出、内置工具、命令、会话事件字面量与设置 id/类型；有变化时生成报告，`--write` 接受新基线并把报告归档到 `docs/omp-upgrades/<from>-to-<to>.md`。`omp:upgrade:pull` 查 npm 最新版并改写 catalog / overrides 后安装。
- `.github/workflows/omp-upgrade.yml` 每周拉取新版本，执行安装、类型检查、engine-omp 样本、变更报告、Core 构建与探针，并在有变更时开 PR；基线仍由人工确认后 `--write`。
- `docs/omp-sdk-reference.md` 中的名字与行号由 `check:omp-doc`（进入 `bun run lint`）对照随包 omp 机检。
- 未识别的事件与工具不丢弃：以 notice 类事件透传，警告卡片带截断后的原始 JSON（最多 4000 字），并进入升级变更报告；正式适配前以通用卡片显示。
- 未做：事件基线尚未覆盖 `pi-agent-core` 的基础事件；自动归档报告仍需人工确认。
