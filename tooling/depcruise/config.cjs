// 依赖规则：nsh 原生架构（纯 nsh 外壳 + Core 进程 + 平台包）。层级由 layers.json 生成；其余固定正则。
const layers = require('./layers.json')

const NM = 'node_modules/.*'
const names = Object.keys(layers)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const TEST = '(/__tests__/|\\.test\\.tsx?$)'
const sameLayer = require('./same-layer.json')

for (const [p, allowed] of Object.entries(sameLayer)) {
  for (const q of allowed) {
    if (layers[p] === undefined || layers[q] !== layers[p]) {
      throw new Error(`same-layer.json：${p} → ${q} 不是同层边，白名单只收同层边`)
    }
  }
}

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
      comment: 'features/ 下每个功能都必须在 tooling/depcruise/feature-tiers.json 中登记级别',
      from: { path: '^features/', pathNot: `^features/(${featureIds.map(esc).join('|')})/` },
      to: {},
    },
    {
      name: 'unknown-package-layer',
      severity: 'error',
      comment: 'packages/ 下每个包都必须在 tooling/depcruise/layers.json 中登记层级',
      from: { path: '^packages/', pathNot: `^packages/(${names.map(esc).join('|')})/` },
      to: {},
    },
    {
      name: 'omp-confined',
      severity: 'error',
      comment:
        '只有 engine-omp 可以 import omp 的实现；omp-types 只能重导出类型（apps/core/scripts 的构建脚本是唯一例外）',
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
      comment: '平台包不认识应用装配与工具链：依赖只向下',
      from: { path: '^packages/' },
      to: { path: '^(apps/|tooling/)' },
    },
    {
      name: 'workbench-agnostic',
      severity: 'error',
      comment: '内核与外壳不认识任何具体功能（workbench、*-kernel 不得依赖 @poietica/feature-*）',
      from: { path: '^packages/(workbench|core-kernel)/' },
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
      comment: '功能之间只能经 contract / core-api / ui-nsh 协作；不得跨功能 import 对方的 core 实现',
      from: { path: '^features/([^/]+)/', pathNot: TEST },
      to: { path: '^features/[^/]+/src/core/', pathNot: '^features/$1/' },
    },
    {
      name: 'feature-core-api-cross-process',
      severity: 'error',
      comment: 'core-api 只在 Core 进程内用：只有 core 子入口可以 import 别的功能的 core-api（测试除外）',
      from: { path: '^features/([^/]+)/src/(ui-nsh|contract)/', pathNot: TEST },
      to: { path: '^features/[^/]+/src/core-api/', pathNot: '^features/$1/' },
    },
    {
      name: 'feature-subentry-core',
      severity: 'error',
      from: { path: '^features/([^/]+)/src/core/' },
      to: { path: '^features/$1/src/ui-nsh/' },
    },
    {
      name: 'feature-core-runtime',
      severity: 'error',
      comment: 'core 子入口不得依赖 react / electron / zustand（测试文件除外）',
      from: { path: '^features/[^/]+/src/core/', pathNot: TEST },
      to: { path: `${NM}(react|react-dom|electron|zustand)/` },
    },
    {
      name: 'feature-ui-nsh-runtime',
      severity: 'error',
      comment: 'ui-nsh 是 nsh 外壳运行时：不得依赖 electron / react / zustand / node-pty / electron-updater',
      from: { path: '^features/[^/]+/src/ui-nsh/', pathNot: TEST },
      to: { path: `(${NM}(react|react-dom|electron|zustand|@lydell/node-pty|electron-updater)/|^bun:)` },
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
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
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
     * `exclude` 把节点从图里删掉（只放构建产物）；`doNotFollow` 只声明不往里走，
     * 节点本身仍在图里，针对它的规则照常判定（node_modules 与外部包的 dist 属于此类）。
     */
    doNotFollow: { path: '(^|/)(node_modules|\\.nsh|\\.tsbuild|dist|out|release|coverage)/' },
    exclude: { path: '(^|/)(\\.nsh|\\.tsbuild|out|release|coverage)/' },
    /*
     * 解析器是 swc：TypeScript 7 不在 dependency-cruiser 18 的兼容范围。规则用的仍是 swc 画出的依赖图 ——
     * 实测 type-only 边照常在图里。tsc 专属能力（tsconfig 的 paths 等）在这个组合下不可用：本仓不用 paths。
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
