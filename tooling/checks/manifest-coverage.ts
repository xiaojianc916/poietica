import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const FEATURES = path.join(ROOT, 'modules')
const PROTOCOL = path.join(ROOT, 'packages/api/src/contracts.ts')

interface Entrypoint {
  readonly sub: 'core'
  readonly manifest: string
}

const ENTRYPOINTS: readonly Entrypoint[] = [{ sub: 'core', manifest: 'apps/core/src/composition/modules.ts' }]

const SUBENTRIES = ['contract', 'core', 'core-api', 'services'] as const

type Exports = Record<string, string | Record<string, string>>

const manifestOf = (featureDir: string): { exports?: Exports } =>
  JSON.parse(readFileSync(path.join(featureDir, 'package.json'), 'utf8')) as { exports?: Exports }

const exportTarget = (featureDir: string, sub: string): string | null => {
  const target = manifestOf(featureDir).exports?.[`./${sub}`]
  const rel = typeof target === 'string' ? target : (target?.default ?? target?.import)
  if (rel === undefined) return null
  return existsSync(path.join(featureDir, rel)) ? path.join(featureDir, rel) : null
}

const conventionalEntry = (featureDir: string, sub: string): string | null => {
  for (const ext of ['ts', 'tsx']) {
    const file = path.join(featureDir, 'src', sub, `index.${ext}`)
    if (existsSync(file)) return file
  }
  return null
}

const features = [...new Bun.Glob('*/package.json').scanSync({ cwd: FEATURES, onlyFiles: true })]
  .map((file) => path.dirname(file))
  .sort()
const featureSet = new Set(features)

const importedFeatures = (file: string, sub: string): Set<string> => {
  const text = readFileSync(file, 'utf8')
  const pattern = new RegExp(`from\\s+['"]@poietica/([^/'"]+)/${sub}['"]`, 'g')
  return new Set([...text.matchAll(pattern)].map((m) => m[1] as string).filter((name) => featureSet.has(name)))
}

const problems: string[] = []

for (const feature of features) {
  const dir = path.join(FEATURES, feature)
  for (const sub of SUBENTRIES) {
    const declared = manifestOf(dir).exports?.[`./${sub}`] !== undefined
    const entry = conventionalEntry(dir, sub)
    if (entry !== null && !declared) {
      problems.push(`modules/${feature}: 有 src/${sub}/index，但 package.json exports 没有 ./${sub}`)
    }
    if (declared && exportTarget(dir, sub) === null) {
      problems.push(`modules/${feature}: exports 声明了 ./${sub}，但目标文件不存在`)
    }
  }
}

for (const { sub, manifest } of ENTRYPOINTS) {
  const manifestFile = path.join(ROOT, manifest)
  if (!existsSync(manifestFile)) {
    problems.push(`${manifest}: 清单文件不存在`)
    continue
  }
  const listed = importedFeatures(manifestFile, sub)
  const present = new Set(features.filter((feature) => exportTarget(path.join(FEATURES, feature), sub) !== null))

  for (const feature of present) {
    if (!listed.has(feature)) problems.push(`modules/${feature}: 暴露了 ./${sub}，但没有装进 ${manifest}`)
  }
  for (const feature of listed) {
    if (!present.has(feature)) {
      problems.push(`${manifest}: 装配了 @poietica/${feature}/${sub}，但该功能没有 ./${sub} 入口`)
    }
  }
}

const registered = importedFeatures(PROTOCOL, 'contract')
const contractFeatures = new Set(
  features.filter((feature) => exportTarget(path.join(FEATURES, feature), 'contract') !== null),
)
for (const feature of contractFeatures) {
  if (!registered.has(feature))
    problems.push(`modules/${feature}: 有 contract，但没有登记进 packages/api/src/contracts.ts`)
}
for (const feature of registered) {
  if (!contractFeatures.has(feature)) {
    problems.push(`packages/api: 登记了 @poietica/${feature}/contract，但该功能的 contract 入口不存在`)
  }
}

if (problems.length > 0) {
  console.error(`装配清单与目录事实不一致（${problems.length} 处）：`)
  for (const problem of problems.sort()) console.error(`  ${problem}`)
  process.exit(1)
}
console.log(`✔ 装配清单完整（${features.length} 个功能、Core 清单、契约汇总）`)
