import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const FEATURES = path.join(ROOT, 'features')
const PROTOCOL = path.join(ROOT, 'packages/protocol/src/contracts.generated.ts')

interface Entrypoint {
  readonly sub: 'core'
  readonly manifest: string
}

const ENTRYPOINTS: readonly Entrypoint[] = [{ sub: 'core', manifest: 'apps/core/src/modules.generated.ts' }]

const indexOf = (featureDir: string, sub: string): string | null => {
  for (const ext of ['ts', 'tsx']) {
    const file = path.join(featureDir, 'src', sub, `index.${ext}`)
    if (existsSync(file)) return file
  }
  return null
}

const importedFeatures = (file: string, sub: string): Set<string> => {
  const text = readFileSync(file, 'utf8')
  const pattern = new RegExp(`from\\s+['"]@poietica/feature-([^/'"]+)/${sub}['"]`, 'g')
  return new Set([...text.matchAll(pattern)].map((m) => m[1] as string))
}

const features = [...new Bun.Glob('*/package.json').scanSync({ cwd: FEATURES, onlyFiles: true })]
  .map((file) => path.dirname(file))
  .sort()

const problems: string[] = []

for (const feature of features) {
  const dir = path.join(FEATURES, feature)
  const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
    exports?: Record<string, string>
  }
  for (const sub of ['contract', 'core', 'core-api'] as const) {
    const hasDir = indexOf(dir, sub) !== null
    const hasExport = manifest.exports?.[`./${sub}`] !== undefined
    if (hasDir && !hasExport)
      problems.push(`features/${feature}: 有 src/${sub}/index，但 package.json exports 没有 ./${sub}`)
    if (hasExport && !hasDir) problems.push(`features/${feature}: exports 声明了 ./${sub}，但 src/${sub}/index 不存在`)
  }
}

for (const { sub, manifest } of ENTRYPOINTS) {
  const manifestFile = path.join(ROOT, manifest)
  if (!existsSync(manifestFile)) {
    problems.push(`${manifest}: 清单文件不存在`)
    continue
  }
  const listed = importedFeatures(manifestFile, sub)
  const present = new Set(features.filter((feature) => indexOf(path.join(FEATURES, feature), sub) !== null))

  for (const feature of present) {
    if (!listed.has(feature)) problems.push(`features/${feature}: 有 src/${sub}，但没有装进 ${manifest}`)
  }
  for (const feature of listed) {
    if (!present.has(feature)) {
      problems.push(`${manifest}: 装配了 @poietica/feature-${feature}/${sub}，但 features/${feature}/src/${sub} 不存在`)
    }
  }
}

const registered = importedFeatures(PROTOCOL, 'contract')
const contractFeatures = new Set(
  features.filter((feature) => indexOf(path.join(FEATURES, feature), 'contract') !== null),
)
for (const feature of contractFeatures) {
  if (!registered.has(feature))
    problems.push(`features/${feature}: 有 contract，但没有登记进 packages/protocol/src/contracts.generated.ts`)
}
for (const feature of registered) {
  if (!contractFeatures.has(feature)) {
    problems.push(`packages/protocol: 登记了 @poietica/feature-${feature}/contract，但该功能的 contract 入口不存在`)
  }
}

if (problems.length > 0) {
  console.error(`装配清单与目录事实不一致（${problems.length} 处）：`)
  for (const problem of problems.sort()) console.error(`  ${problem}`)
  process.exit(1)
}
console.log(`✔ 装配清单完整（${features.length} 个功能、Core 清单、protocol 契约汇总）`)
