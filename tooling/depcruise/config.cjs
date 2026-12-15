// 依赖规则：03 页 §9。层级规则由 layers.json 生成；其余规则为固定正则。
//
// 这里曾 require('./swc-tsx.cjs')：旧版 dependency-cruiser 的 swc 解析器把 syntax 固定成
// 'typescript' 且不打开 tsx，.tsx 里的 JSX 会被当成类型断言而解析失败（P3 起仓库里出现了 .tsx）。
// 现版 dependency-cruiser 的 src/extract/swc/parse.mjs 加了 getOptionsFor()，对 .tsx/.jsx
// 自动带上 tsx: true，补丁已无必要，shim 随之删除（见 docs/refactor-log.md 待决问题 Q2）。

const layers = require('./layers.json')

// dependency-cruiser 用 safe-regex 校验规则正则：'(^|/)node_modules/(.+/)?' 会被判为病态回溯而拒绝启动，
// 'node_modules/.*' 语义等价（resolved 是绝对路径）且通过安全检查。
const NM = 'node_modules/.*'
const names = Object.keys(layers)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 测试文件：可以使用测试工具包（test-kit 等更高层的包）与 node: 模块，所以层级、纯度规则不检查它们 */
const TEST = '(/__tests__/|\\.test\\.tsx?$)'

/**
 * 同层允许的依赖：这些边由 03 页 §2.2「允许依赖」一栏点名，与「同层禁止依赖」不冲突——
 * 设计表是权威，分层规则只是它的通用表达。表外的同层依赖仍然报错。
 */
const sameLayer = require('./same-layer.json')

/*
 * 白名单只收**同层**边。跨层向下的边本来就允许，写进来不起作用；跨层向上的边写进来会被
 * 下面的 banned 过滤悄悄放行——两种都是失效条目，曾经出现过（core-kernel、host-kernel 两条），
 * 所以在加载配置时就拒绝。
 */
for (const [p, allowed] of Object.entries(sameLayer)) {
  for (const q of allowed) {
    if (layers[p] === undefined || layers[q] !== layers[p]) {
      throw new Error(`same-layer.json：${p} → ${q} 不是同层边（L${layers[p]} → L${layers[q]}），白名单只收同层边`)
    }
  }
}

/** packages/<p> 只能依赖层级严格更低的包（03 页 §2.2 点名的同层依赖除外） */
const layerRules = names.map((p) => {
  const allowed = new Set(sameLayer[p] ?? [])
  const banned = names.filter((q) => q !== p && layers[q] >= layers[p] && !allowed.has(q))
  return {
    name: `layer-order:${p}`,
    severity: 'error',
    comment: `${p}（L${layers[p]}）只能依赖更低层的包`,
    from: { path: `^packages/${esc(p)}/`, pathNot: TEST },
    to: { path: banned.length > 0 ? `^packages/(${banned.map(esc).join('|')})/` : '^$impossible^' },
  }
})

/*
 * L4 内部的功能分级（feature-tiers.json.md）：功能只能依赖级别严格更低的功能。layer-order 管不到 features/，
 * feature-cross-impl 只管「经哪种子入口」不管方向——没有这一组，功能之间可以成环，同一对功能在不同进程里方向还能相反。
 */
const tiers = require('./feature-tiers.json')
const featureIds = Object.keys(tiers)
const tierRules = featureIds.map((f) => {
  const banned = featureIds.filter((g) => g !== f && tiers[g] >= tiers[f])
  return {
    name: `feature-tier:${f}`,
    severity: 'error',
    comment: `${f}（第 ${tiers[f]} 级）只能依赖级别更低的功能（tooling/depcruise/feature-tiers.json）`,
    from: { path: `^features/${esc(f)}/`, pathNot: TEST },
    to: { path: banned.length > 0 ? `^features/(${banned.map(esc).join('|')})/` : '^$impossible^' },
  }
})

module.exports = {
  forbidden: [
    ...layerRules,
    ...tierRules,
    {
      name: 'unknown-feature-tier',
      severity: 'error',
      comment:
        'features/ 下每个功能都必须在 tooling/depcruise/feature-tiers.json 中登记级别（用 bun run new:feature 创建会自动登记）',
      from: { path: '^features/', pathNot: `^features/(${featureIds.map(esc).join('|')})/` },
      to: {},
    },
    {
      name: 'unknown-package-layer',
      severity: 'error',
      comment:
        'packages/ 下每个包都必须在 tooling/depcruise/layers.json 中登记层级（用 bun run new:package 创建包会自动登记）',
      from: { path: '^packages/', pathNot: `^packages/(${names.map(esc).join('|')})/` },
      to: {},
    },
    {
      name: 'omp-confined',
      severity: 'error',
      comment:
        '只有 engine-omp 可以 import omp 的实现；omp-types 只能重导出类型（apps/core/scripts 的构建脚本需要 omp 包内的构建插件与 natives 包，是唯一例外）',
      from: { pathNot: '^(packages/engine-omp/|packages/omp-types/|apps/core/scripts/)' },
      to: { path: `${NM}@oh-my-pi/` },
    },
    {
      name: 'engine-omp-only-in-app',
      severity: 'error',
      comment: 'engine-omp 只能由 apps/core 使用',
      from: { path: '^(features|packages)/', pathNot: '^packages/engine-omp/' },
      to: { path: '^packages/engine-omp/' },
    },
    {
      name: 'packages-no-features',
      severity: 'error',
      comment: '平台包不认识任何功能（protocol 除外，且只能 import 功能的 contract）',
      from: { path: '^packages/', pathNot: '^packages/protocol/' },
      to: { path: '^features/' },
    },
    {
      name: 'packages-no-apps',
      severity: 'error',
      comment:
        '平台包不认识应用装配与工具链：依赖只向下（apps/ 与 tooling/ 可以装包，包不能反向认识它们）。' +
        '此前没有这条规则 —— packages → apps / tooling 的边即使出现也无人拦。',
      from: { path: '^packages/' },
      to: { path: '^(apps/|tooling/)' },
    },
    {
      /*
       * 06 页 §0 铁律 2 的专名闸门（A-K1 的验证方式就是按这个名字查）：
       * 三个内核与外壳只渲染贡献点，不出现任何具体功能。
       *
       * 语义上 `packages-no-features` 已覆盖它（workbench 与内核都是 packages/*），
       * 这里再列一条同名规则，是为了让 06 页的验收标准 A-K1 能按计划点名的规则验证，
       * 而不是让执行者去推断「哪条规则等效」。
       */
      name: 'workbench-agnostic',
      severity: 'error',
      comment: '内核与外壳不认识任何具体功能（workbench、*-kernel 不得依赖 @poietica/feature-*）',
      from: { path: '^packages/(workbench|core-kernel|host-kernel|ui-kernel)/' },
      to: { path: '^features/' },
    },
    {
      name: 'protocol-only-contracts',
      severity: 'error',
      from: { path: '^packages/protocol/' },
      to: { path: '^features/[^/]+/src/', pathNot: '^features/[^/]+/src/contract/' },
    },
    {
      name: 'features-no-shell',
      severity: 'error',
      comment: '功能包不得依赖 workbench、protocol、apps',
      from: { path: '^features/' },
      to: { path: '^(packages/(workbench|protocol)/|apps/)' },
    },
    {
      name: 'feature-cross-impl',
      severity: 'error',
      comment: '功能之间只能经 contract / core-api / ui-api 协作（测试文件除外）',
      /*
       * 测试文件豁免的理由与其它规则同一条：14 页 §0.4 要求 core 模块用 createCoreHarness
       * 启动「只含被测模块**及其依赖**的真实内核」，所以 conversation 的模块测试必须能 import
       * workspaces / attachments 的 Core 模块定义。产品代码里这条边仍然是零（已逐条核对）。
       */
      from: { path: '^features/([^/]+)/', pathNot: TEST },
      to: { path: '^features/[^/]+/src/(core|host|ui)/', pathNot: '^features/$1/' },
    },
    {
      name: 'feature-subentry-ui',
      severity: 'error',
      from: { path: '^features/([^/]+)/src/(ui|ui-api)/' },
      to: { path: '^features/$1/src/(core|core-api|host)/' },
    },
    {
      name: 'feature-core-api-cross-process',
      severity: 'error',
      comment:
        '`core-api` 只在 Core 进程内用：只有 core 子入口可以 import 别的功能的 core-api（docs/ARCHITECTURE.md §3 子入口表）。' +
        'UI / Host / contract 跨功能只认 contract 与 ui-api —— 那三个子入口看不见 Core 的进程，拿到服务令牌也没人注册。',
      from: { path: '^features/([^/]+)/src/(ui|ui-api|host|contract)/', pathNot: TEST },
      to: { path: '^features/[^/]+/src/core-api/', pathNot: '^features/$1/' },
    },
    {
      name: 'feature-subentry-ui-runtime',
      severity: 'error',
      comment: 'UI 子入口不得依赖 electron / node-pty / electron-updater（测试文件除外，见 TEST 的说明）',
      from: { path: '^features/[^/]+/src/(ui|ui-api)/', pathNot: TEST },
      to: { path: `${NM}(electron|@lydell/node-pty|electron-updater)/` },
    },
    {
      name: 'ui-api-no-implementation',
      severity: 'error',
      comment: 'ui-api 是公开形状与令牌，不得反向依赖任何功能的进程实现',
      from: { path: '^features/[^/]+/src/ui-api/', pathNot: TEST },
      to: { path: '^features/[^/]+/src/(core|core-api|host|ui)/' },
    },
    {
      name: 'feature-ui-api-process',
      severity: 'error',
      comment: 'ui-api 的服务与贡献点只属于 UI 进程；Core / Host 协作使用 contract',
      from: { path: '^features/[^/]+/src/(core|core-api|host|contract)/', pathNot: TEST },
      to: { path: '^features/[^/]+/src/ui-api/' },
    },
    {
      name: 'ui-api-no-styles',
      severity: 'error',
      comment:
        'ui-api 只放跨功能的形状、贡献点与服务令牌，不放带样式的组件：多个功能共用的无状态 UI 归 design-system（docs/ARCHITECTURE.md §4.3）',
      from: { path: '^features/[^/]+/src/ui-api/', pathNot: TEST },
      to: { path: '\\.css$' },
    },
    {
      name: 'conversation-area-via-index',
      severity: 'error',
      comment:
        'conversation 的区与区之间只经 <区>/index 互引（docs/ARCHITECTURE.md §4.3）。setup 是装配层、没有 index，所以它只出不进：' +
        '组合根（ui/index.tsx）直接取它的段落，各区一律不得反向 import setup 内部。',
      from: {
        path: '^features/conversation/src/ui/(threads|timeline|session|status|home|setup)/',
        pathNot: TEST,
      },
      to: {
        path: '^features/conversation/src/ui/(threads|timeline|session|status|home|setup)/',
        pathNot: ['^features/conversation/src/ui/$1/', '^features/conversation/src/ui/[^/]+/index\\.tsx?$'],
      },
    },
    {
      name: 'conversation-shared-is-leaf',
      severity: 'error',
      comment: 'shared/ 不得反向依赖任何区（docs/ARCHITECTURE.md §4.3）',
      from: { path: '^features/conversation/src/ui/shared/', pathNot: TEST },
      to: { path: '^features/conversation/src/ui/(threads|timeline|session|status|home|setup)/' },
    },
    /*
     * timeline 是全仓最大的区（~19k 行），内部按 model / view / feed / tools / minimap 五个子目录分工。
     * 区一级的 conversation-area-via-index 管不到第二层：这里给两条方向，防止状态层被拽进渲染与滚动几何。
     */
    {
      name: 'timeline-model-no-render',
      severity: 'error',
      comment:
        'timeline/model 只放状态与投影（transcript-store / projector / queries），不得依赖渲染层（view、feed、minimap）：' +
        '反向 import 会让游标与编号逻辑耦合到组件树和滚动几何。model → tools 是允许的（工具卡片的视图模型同样是纯数据）。',
      from: { path: '^features/conversation/src/ui/timeline/model/', pathNot: TEST },
      to: { path: '^features/conversation/src/ui/timeline/(view|feed|minimap)/' },
    },
    {
      name: 'timeline-tools-is-leaf',
      severity: 'error',
      comment:
        'timeline/tools 是工具卡片的视图模型构造（ompToolView / view-kit），只依赖 shared 词表；' +
        'model 与 view 都可以用它，但它不得反向认识状态、渲染或滚动。',
      from: { path: '^features/conversation/src/ui/timeline/tools/', pathNot: TEST },
      to: { path: '^features/conversation/src/ui/timeline/(model|view|feed|minimap)/' },
    },
    {
      name: 'feature-subentry-core',
      severity: 'error',
      from: { path: '^features/([^/]+)/src/core/' },
      to: { path: '^features/$1/src/(ui|ui-api|host)/' },
    },
    {
      name: 'feature-subentry-core-runtime',
      severity: 'error',
      comment: 'core 子入口不得依赖 react / electron / zustand（测试文件除外）',
      from: { path: '^features/[^/]+/src/core/', pathNot: TEST },
      to: { path: `${NM}(react|react-dom|electron|zustand)/` },
    },
    {
      name: 'feature-subentry-host',
      severity: 'error',
      from: { path: '^features/([^/]+)/src/host/' },
      to: { path: '^features/$1/src/(core|core-api|ui|ui-api)/' },
    },
    {
      name: 'feature-subentry-host-runtime',
      severity: 'error',
      comment: 'host 子入口不得依赖 react / zustand / bun:（测试文件除外：测试跑在 bun test 下）',
      from: { path: '^features/[^/]+/src/host/', pathNot: TEST },
      to: { path: `(${NM}(react|react-dom|zustand)/|^bun:)` },
    },
    {
      name: 'contract-pure',
      severity: 'error',
      comment:
        'contract / core-api 只能依赖 contract-kit、foundation、agent-model、runtime-protocol、core-kernel/events、zod 与功能 contract',
      from: { path: '^features/([^/]+)/src/(contract|core-api)/', pathNot: TEST },
      to: {
        pathNot: [
          '^features/$1/src/(contract|core-api)/',
          '^features/[^/]+/src/contract/',
          '^packages/(contract-kit|foundation|agent-model|runtime-protocol|product-model)/',
          '^packages/core-kernel/src/events-def\\.ts$',
          `${NM}zod/`,
        ],
      },
    },
    {
      name: 'renderer-pure',
      severity: 'error',
      from: { path: '^apps/desktop/src/renderer/' },
      to: { path: `(${NM}electron/|^features/[^/]+/src/(core|host)/)` },
    },
    {
      name: 'renderer-no-node-core',
      severity: 'error',
      comment: '渲染进程与 neutral 包不得依赖 Node core 模块（测试与构建脚本除外）',
      from: {
        path: '^(apps/desktop/src/renderer/|features/[^/]+/src/(ui|ui-api|contract|core-api)/|packages/(foundation|contract-kit|rpc|agent-model|omp-types|runtime-protocol|stream-kit|ui-kernel|design-system|workbench|protocol)/)',
        pathNot: `(${TEST}|/scripts/)`,
      },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-legacy',
      severity: 'error',
      from: {},
      to: { path: 'poietica-legacy' },
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      /* nsh 运行时与本地 nshm 模块不在 node_modules（类型由 nsh CLI 生成到 .nsh/types），图片/字体资产由 nsh 打包器解析。 */
      from: {},
      to: {
        couldNotResolve: true,
        pathNot: [
          '^bun:',
          '^electron$',
          '^nsh($|/)',
          '^nsh-icon($|/|-)',
          '^poietica-native$',
          '\\.(png|svg|woff2?|ttf|otf)$',
          '\\?(raw|url|asset)$',
        ],
      },
    },
    {
      name: 'not-to-undeclared',
      severity: 'error',
      comment: '只能 import 本包 package.json 声明过的依赖',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
  ],
  options: {
    /*
     * `exclude` 与 `doNotFollow` 的分工（两者缺一不可，写错会让规则**静默失效**）：
     *
     * - `exclude` 把节点从图里整个删掉。只放**我们自己的构建产物与不作图的目录**。
     *   这里曾把 `dist` 一并排除，而 `@oh-my-pi/*` 的 `types` 条件恰好指向它自己的
     *   `dist/types/*.d.ts` —— 那些依赖被解析到 `dist/` 后 matchesDoNotFollow 为真、
     *   valid 为假，`omp-confined` 于是对**包名写法**永远不触发（只有相对路径写法才会报）。
     *   实测：修这条之前全仓 depcruise 看到 0 条 @oh-my-pi 边，修之后看到 29 条。
     *
     * - `doNotFollow` 只声明「不往这个节点内部继续走」，节点本身仍在图里，
     *   于是针对它的规则（omp-confined / layer-order / not-to-undeclared）照常判定。
     *   node_modules 属于此类；构建产物目录同理（已由 exclude 排除）。
     */
    doNotFollow: { path: '(^|/)(node_modules|\\.nsh|\\.tsbuild|dist|out|release|coverage)/' },
    exclude: { path: '(^|/)(\\.nsh|\\.tsbuild|out|release|coverage)/' },
    /*
     * 解析器是 swc：TypeScript 7 不在 dependency-cruiser 18 的兼容范围（每次启动会打一条
     * `missing-tsc-transpiler` 警告）。规则用的仍是 swc 画出的依赖图 —— 实测 type-only 边照常在图里
     * （例如 features/automations/src/core/agent-tools.ts 的 5 条 type-only 依赖），层级与子入口规则不受影响。
     * tsc 专属能力（tsconfig 的 paths 等）在这个组合下不可用：本仓不用 paths，也不要引入 ——
     * 引入后别名解析会静默漏边，规则照样全绿。
     */
    parser: 'swc',
    tsPreCompilationDeps: true,
    preserveSymlinks: false,
    combinedDependencies: false,
    tsConfig: { fileName: 'tsconfig.tests.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['bun', 'import', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
  },
}
