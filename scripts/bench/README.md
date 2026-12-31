# Poietica 基准测试

面向长期回归比较的性能基准，代码全部放在 `scripts/bench/`，运行时会启动真实 Core/Runtime 可执行文件，并用 nsh 官方无头引擎测量界面工作量。

## 运行

```bash
bun run bench                 # 全部套件，完整负载
bun run bench:quick           # 缩小负载与采样次数
bun run bench -- --only rpc,stream,journal,diff
bun run bench -- --only process
bun run bench -- --only nsh
bun run bench -- --json artifacts/bench/current.json
bun run bench -- --compare artifacts/bench/baseline.json --max-regression 10
```

前置条件：

- Bun 1.5.0+。
- `process` 套件需要先构建 Core：`bun run core:build`，产物位于 `apps/core/dist/`；开发实例占用默认产物时可用 `POIETICA_BENCH_CORE_EXE` 指向 `apps/core/dist-probe/poietica.exe`（先运行 `bun run apps/core/scripts/build.ts --probe`）。
- `nsh` 套件需要 nsh CLI（默认 `%LOCALAPPDATA%\nsh\nsh\bin\nsh.exe`，可用 `NSH_BIN` 覆盖）。

## 套件

| 套件      | 对象                                                | 场景                                                                                                                                                                                                                                                       |
| --------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rpc`     | `@poietica/rpc` 帧编解码                            | 4 KiB 响应帧编解码；512 KiB 客户端请求行编解码；256 KiB Core→客户端字节帧按 4 KiB 分块解码；1 MiB 字节帧延迟解析与物化载荷                                                                                                                                 |
| `stream`  | `TimelineChannel` / `StreamChannel`                 | 每批 16 条连续文本增量合并；每批 100 条同帧运行中工具快照限流；2000 批环形缓冲全量补发                                                                                                                                                                     |
| `journal` | `@poietica/feature-journal/core` + 真实 SQLite 文件 | 瞬态 `item.delta` 写路径（不落库）；同帧运行快照去重；已提交事件批量落库；500 条页读取；200 条 32 KiB 历史运行快照压缩                                                                                                                                     |
| `diff`    | `@poietica/git/diff`                                | 合成多文件统一补丁解析（词级强调开/关）；两版文本行差异；整文件行切分                                                                                                                                                                                      |
| `process` | `poietica.exe serve` / `poietica.exe runtime`       | Core 冷启动与热启动到 `core.ready`；优雅关停；`workspaces.list` 往返；500 线程 `threads.list`；Runtime 启动到 `runtime.hello`；空会话 `session.open + session.page + session.close`；120 轮线程 `timeline.subscribe` 首次打开、重开与 `timeline.page` 翻页 |
| `nsh`     | nsh 无头引擎（`nsh test --trace`、`workCounts()`）  | 首页挂载；8 工作区 × 1200 线程侧栏挂载、滚动、搜索；30 轮与 120 轮对话挂载、回滚与 4×40 条流式文本增量注入                                                                                                                                                 |

`process` 套件每个样本使用独立临时用户目录与数据根，按 `buildCoreLaunch` 构造隔离环境与目录；宿主请求由基准脚本应答 `prefs.get` / `secrets.lease` 等只读或空应答。启动测量覆盖进程 `spawn` 到 `core.ready` 通知；线程列表场景在计时外先通过真实 RPC 写入 500 个线程。

`nsh` 套件通过 `nsh test --trace` 驱动临时入口壳（位于 `apps/desktop/__poietica_bench_*`，每次运行前后自动清理），以便使用 `apps/desktop/theme.json` 的主题令牌与 kubai-icons-nsh 依赖。用例以 `reducedMotion: true` 与手动时钟运行，读取 `app.workCounts()` 的确定性计数；`--trace` 输出解析每个入口的首帧 `eval / total` 与全量 `perf commit` 分布。工作计数在多次运行间要求一致，首帧耗时多次运行取最小值。

## 统计方法

- 每个场景先预热（`warmup`，启动类场景为 0），再运行指定采样次数；完整模式微基准默认 6 次、进程类 3 次，`--quick` 降到 2–3 次与更小负载。
- 每个样本计时前调用 `Bun.gc(true)`，样本之间重建夹具（临时目录、数据库、进程、解码器），夹具准备与清理不计入耗时。
- 结果给出每次单位工作量的中位、最小、p95、平均与速率；微基准按 `performance.now()` 计时，进程启动按真实进程边界计时。
- 所有随机或时间相关输入都替换为固定文本、固定偏移、固定种子结构；`nsh` 的 `ops`、`layouts`、`textMeasures` 按精确相等校验，异步启动阶段的 `commits` / `mountItems` 允许 5%（至少 2）的波动，报告取多次运行的最大值。
- `--compare` 读取 `--json` 写出的 schemaVersion 1 文件，按中位耗时计算比例与百分比；`--max-regression` 超过阈值时以退出码 1 失败。基线文件与机器相关，建议按机器或 CI 运行器分别保存。

## 文件

- `harness.ts`：场景定义、夹具生命周期、采样与统计。
- `report.ts`：终端表格与 JSON 结果结构。
- `index.ts`：命令行、环境信息、套件编排、基线与回归检查。
- `suites/*.ts`：各套件实现。
- `nsh/`：无头界面夹具与测试（`client.bench.tsx`、`home-app.tsx`、`sidebar-app.tsx`、`thread-app.tsx`、`long-thread-app.tsx`、`thread-bench.tsx`）；该目录被 `scripts/tsconfig.json` 排除，由 nsh bundler 编译。

## 边界

- `nsh` 套件只覆盖无头引擎的组件提交、布局、文本测量与挂载项；真实窗口帧率、CPU/GPU 与打包体积未纳入本基准。
- `nsh` 首帧与 `perf commit` 时间取自开发构建；同一台机器上可比，跨机器比较以确定性计数与进程级毫秒为主。
- `process` 套件的临时目录在进程退出后清理；Windows 上文件占用较慢时依赖 `rmSync` 重试。
- 单次运行前确保没有并行运行同一基准的 `nsh` 套件，避免 `apps/desktop/__poietica_bench_*` 壳文件竞争。
