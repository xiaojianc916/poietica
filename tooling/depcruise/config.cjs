const layers = require('./layers.json')

const NM = 'node_modules/.*'
const names = Object.keys(layers)
const esc = (s) => RegExp.escape(s)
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
      from: { pathNot: '^(packages/engine-omp/|packages/runtime/src/omp-types/|apps/core/scripts/)' },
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
      comment: '平台包不认识任何功能（api 除外，且只能 import 功能的 contract）',
      from: { path: '^packages/', pathNot: '^packages/api/' },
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
      comment: '内核与外壳不认识任何具体功能（ui、*-kernel 不得依赖 @poietica/feature-*）',
      from: { path: '^packages/(ui|core-kernel)/' },
      to: { path: '^features/' },
    },
    {
      name: 'protocol-only-contracts',
      severity: 'error',
      from: { path: '^packages/api/' },
      to: { path: '^features/[^/]+/src/', pathNot: '^features/[^/]+/src/contract/' },
    },
    {
      name: 'features-no-shell',
      severity: 'error',
      comment: '功能包不得依赖外壳骨架（ui/workbench）、protocol、apps',
      from: { path: '^features/' },
      to: { path: '^(packages/ui/src/workbench/|packages/(workbench|protocol)/|apps/)' },
    },
    {
      name: 'feature-cross-impl',
      severity: 'error',
      comment: '功能之间只能经 contract / core-api / ui 协作；不得跨功能 import 对方的 core 实现',
      from: { path: '^features/([^/]+)/', pathNot: TEST },
      to: { path: '^features/[^/]+/src/core/', pathNot: '^features/$1/' },
    },
    {
      name: 'feature-core-api-cross-process',
      severity: 'error',
      comment: 'services（旧 core-api）只在 Core 进程内用：只有 core 子入口可以 import 别的功能的 services（测试除外）',
      from: { path: '^features/([^/]+)/src/(ui|contract)/', pathNot: TEST },
      to: { path: '^features/[^/]+/src/(core-api|services)/', pathNot: '^features/$1/' },
    },
    {
      name: 'feature-subentry-core',
      severity: 'error',
      from: { path: '^features/([^/]+)/src/core/' },
      to: { path: '^features/$1/src/ui/' },
    },
    {
      name: 'feature-core-runtime',
      severity: 'error',
      comment: 'core 子入口不得依赖 react / electron / zustand（测试文件除外）',
      from: { path: '^features/[^/]+/src/core/', pathNot: TEST },
      to: { path: `${NM}(react|react-dom|electron|zustand)/` },
    },
    {
      name: 'feature-ui-runtime',
      severity: 'error',
      comment: 'ui 是 nsh 外壳运行时：不得依赖 electron / react / zustand / node-pty / electron-updater',
      from: { path: '^features/[^/]+/src/ui/', pathNot: TEST },
      to: { path: `(${NM}(react|react-dom|electron|zustand|@lydell/node-pty|electron-updater)/|^bun:)` },
    },
    {
      name: 'contract-pure',
      severity: 'error',
      comment:
        'contract / services 只能依赖 rpc/contract、foundation、runtime/contract、runtime/model、core-kernel/events、core-kernel/services、zod 与功能 contract',
      from: { path: '^features/([^/]+)/src/(contract|core-api|services)/', pathNot: TEST },
      to: {
        pathNot: [
          '^features/$1/src/(contract|core-api|services)/',
          '^features/[^/]+/src/contract/',
          '^packages/(foundation|product-model)/',
          '^packages/runtime/src/(contract|model)/',
          '^packages/rpc/src/contract/',
          '^packages/core-kernel/src/events-def\\.ts$',
          '^packages/core-kernel/src/services/',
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
      from: {},
      to: {
        couldNotResolve: true,
        pathNot: [
          '^bun:',
          '^nsh($|/)',
          '^nsh-ui($|/)',
          '^kubai-icons-nsh($|/)',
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
    doNotFollow: { path: '(^|/)(node_modules|\\.nsh|\\.tsbuild|dist|dist-probe|out|release|coverage)/' },
    exclude: { path: '(^|/)(\\.nsh|\\.tsbuild|out|release|coverage)/' },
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
