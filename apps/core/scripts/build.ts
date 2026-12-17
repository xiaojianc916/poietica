import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { CORE_ARTIFACTS, CORE_NATIVE_ARTIFACTS, CORE_OPTIONAL_NATIVE_ARTIFACTS } from './artifacts'

/**
 * 构建单个可执行文件 poietica-core.exe。编译方式与 omp 官方的 scripts/compile-binary.ts
 * 保持一致（omp 知识 #16）：同样的 target 与 autoload 开关、external、define 常量与插件
 * （都从 omp 包内导入，不自己重写）。产物输出到 apps/core/dist/（探针版为 dist-probe/），
 * 不直接写进 apps/desktop/resources：开发时 Host 直接从 dist 启动，打包时由 extraResources 复制。
 */

const ROOT = path.resolve(import.meta.dir, '../../..')
const CORE_DIR = path.join(ROOT, 'apps/core')
const probe = process.argv.includes('--probe')
const outDir = path.join(CORE_DIR, probe ? 'dist-probe' : 'dist')
const pkg = JSON.parse(readFileSync(path.join(CORE_DIR, 'package.json'), 'utf8')) as { version: string }
const ompRoot = path.resolve(
  Bun.resolveSync('@oh-my-pi/pi-coding-agent', path.join(ROOT, 'packages/engine-omp/src')),
  '..',
  '..',
)
const ompPkg = JSON.parse(readFileSync(path.join(ompRoot, 'package.json'), 'utf8')) as { version: string }

const exe = path.join(outDir, 'poietica-core.exe')
const runtimeExe = path.join(outDir, 'poietica-runtime.exe')

function createLegacyPiEmptyRegistryPlugin(): unknown {
  return {
    name: 'poietica:legacy-pi-empty',
    setup(build: {
      onResolve: (o: { filter: RegExp }, cb: () => unknown) => void
      onLoad: (o: { filter: RegExp; namespace: string }, cb: () => unknown) => void
    }) {
      build.onResolve({ filter: /^omp-legacy-pi-modules$/ }, () => ({
        path: 'empty',
        namespace: 'poietica-legacy-pi-empty',
      }))
      build.onLoad({ filter: /.*/, namespace: 'poietica-legacy-pi-empty' }, () => ({
        contents: 'export const BUNDLED_PI_MODULE_LOADERS = {};\n',
        loader: 'ts',
      }))
    },
  }
}

async function ompBuildPlugins(): Promise<{ plugins: unknown[]; docs: string }> {
  const jsonParse = (await import(path.join(ompRoot, 'scripts/json-parse-plugin.ts'))) as {
    createJsonParsePlugin: () => unknown
  }
  const docsIndex = (await import(path.join(ompRoot, 'scripts/generate-docs-index.ts'))) as {
    buildDocsIndexPayload: () => Promise<{ payload: string }>
  }
  return {
    plugins: [jsonParse.createJsonParsePlugin(), createLegacyPiEmptyRegistryPlugin()],
    docs: await docsPayload(docsIndex),
  }
}

async function docsPayload(mod: { buildDocsIndexPayload: () => Promise<{ payload: string }> }): Promise<string> {
  try {
    return (await mod.buildDocsIndexPayload()).payload
  } catch {
    try {
      return readFileSync(path.join(ompRoot, 'dist/docs-index.generated.txt'), 'utf8')
    } catch {
      return ''
    }
  }
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

const { plugins, docs } = await ompBuildPlugins()

async function compile(entrypoint: string, outfile: string, defineProbe: boolean): Promise<void> {
  const result = await Bun.build({
    entrypoints: [entrypoint],
    root: ROOT,
    compile: {
      target: 'bun-windows-x64-baseline',
      outfile,
      autoloadDotenv: false,
      autoloadBunfig: false,
      autoloadTsconfig: false,
      autoloadPackageJson: false,
    },
    format: 'esm',
    bytecode: true,
    minify: { identifiers: false, keepNames: true },
    external: ['fastembed', 'onnxruntime-node'],
    define: {
      'process.env.PI_COMPILED': JSON.stringify('true'),
      'process.env.POIETICA_BUILD_VERSION': JSON.stringify(pkg.version),
      'process.env.PI_DOCS_EMBED': JSON.stringify(docs),
      'process.env.POIETICA_PROBE_BUILD': JSON.stringify(defineProbe ? '1' : '0'),
      'process.env.POIETICA_OMP_VERSION': JSON.stringify(ompPkg.version),
    },
    plugins: plugins as never,
    throw: false,
  })
  if (!result.success) {
    for (const log of result.logs) console.error(String(log))
    process.exit(1)
  }
}

await compile(path.join(CORE_DIR, 'src/main.ts'), exe, probe)
await compile(path.join(CORE_DIR, 'src/runtime-entry.ts'), runtimeExe, probe)

const nativesCandidate = path.join(ROOT, 'node_modules/.bun')
const nativesVersion = (() => {
  const installed = path.join(ompRoot, 'node_modules/@oh-my-pi/pi-natives/package.json')
  if (!existsSync(installed)) return ompPkg.version
  const installedPkg = JSON.parse(readFileSync(installed, 'utf8')) as { version: string }
  return installedPkg.version
})()
const expectedNatives = path.join(
  nativesCandidate,
  `@oh-my-pi+pi-natives-win32-x64@${nativesVersion}`,
  'node_modules/@oh-my-pi/pi-natives-win32-x64',
)
const resolvedNatives = existsSync(expectedNatives)
  ? expectedNatives
  : (() => {
      const dirs = readdirSync(nativesCandidate).filter((d) => d.startsWith('@oh-my-pi+pi-natives-win32-x64@'))
      for (const d of dirs) {
        const candidate = path.join(nativesCandidate, d, 'node_modules/@oh-my-pi/pi-natives-win32-x64')
        if (existsSync(candidate)) return candidate
      }
      return path.join(ROOT, 'node_modules/@oh-my-pi/pi-natives-win32-x64')
    })()

const nativeFiles = CORE_NATIVE_ARTIFACTS
for (const name of nativeFiles) {
  const from = path.join(resolvedNatives, name)
  if (existsSync(from)) copyFileSync(from, path.join(outDir, name))
  else
    throw new Error(
      `[build] 缺少必需 natives：${name}（${nativesVersion} 的目录 ${expectedNatives}，实际找的是 ${resolvedNatives}），不能发布不完整的 Core`,
    )
}
const optionalNativeFiles = CORE_OPTIONAL_NATIVE_ARTIFACTS.filter((name) =>
  existsSync(path.join(resolvedNatives, name)),
)
for (const name of optionalNativeFiles) copyFileSync(path.join(resolvedNatives, name), path.join(outDir, name))

const emitted = [...CORE_ARTIFACTS, ...optionalNativeFiles]
const sha256: Record<string, string> = {}
for (const f of emitted) sha256[f] = Bun.SHA256.hash(readFileSync(path.join(outDir, f)), 'hex')
const { PROTOCOL_VERSION } = (await import('@poietica/protocol')) as { PROTOCOL_VERSION: number }
writeFileSync(
  path.join(outDir, 'core-manifest.json'),
  `${JSON.stringify(
    {
      coreVersion: pkg.version,
      protocolVersion: PROTOCOL_VERSION,
      ompVersion: ompPkg.version,
      probe,
      builtAt: new Date().toISOString(),
      sha256,
    },
    null,
    2,
  )}\n`,
)
console.log(`[build] ${probe ? '探针版' : '正式版'} 构建完成：${path.relative(ROOT, exe)}（${emitted.length} 个文件）`)
