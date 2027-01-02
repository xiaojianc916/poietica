import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { CORE_ARTIFACTS, CORE_NATIVE_ARTIFACTS, CORE_OPTIONAL_NATIVE_ARTIFACTS } from './artifacts'

/**
 * 将 Core 与 Runtime 两个模式打包成单个 AOT 可执行文件 poietica.exe。
 * 打包插件与 define 来自 omp 包内（omp 知识 #16），与 omp 官方一致。
 * AOT 编译会对 TS 入口做全量类型检查，随包的 omp 源码在类型检查下有既有诊断（devtools-protocol
 * 版本重复等）会让构建失败；先由 Bun.build 打成 JS 包，再对 JS 包做 BUN AOT 编译。
 * 产物输出到 apps/core/dist/（探针版为 dist-probe/），不直接写进 apps/desktop：
 * 开发时 Host 直接从 dist 启动，打包时由发布脚本复制到应用目录的 core/。
 */

const ROOT = path.resolve(import.meta.dir, '../../..')
const CORE_DIR = path.join(ROOT, 'apps/core')
const probe = process.argv.includes('--probe')
const outDir = path.join(CORE_DIR, probe ? 'dist-probe' : 'dist')
const stageDir = path.join(outDir, '.aot-stage')
const pkg = JSON.parse(readFileSync(path.join(CORE_DIR, 'package.json'), 'utf8')) as { version: string }
const ompRoot = path.resolve(
  Bun.resolveSync('@oh-my-pi/pi-coding-agent', path.join(ROOT, 'packages/engine-omp/src')),
  '..',
  '..',
)
const ompPkg = JSON.parse(readFileSync(path.join(ompRoot, 'package.json'), 'utf8')) as { version: string }
const exe = path.join(outDir, 'poietica.exe')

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

function createOmpBunCliShimPlugin(): unknown {
  const shim = path.join(ROOT, 'packages/engine-omp/src/omp-bun-cli-shim.ts')
  return {
    name: 'poietica:omp-bun-cli-shim',
    setup(build: {
      onResolve: (
        o: { filter: RegExp },
        cb: (args: { path: string; importer: string }) => { path: string } | undefined,
      ) => void
    }) {
      build.onResolve({ filter: /^\.\.?\/bun-cli$/ }, (args) => {
        if (!/[\\/]extensibility[\\/]plugins[\\/]/.test(args.importer)) return undefined
        return { path: shim }
      })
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
    plugins: [jsonParse.createJsonParsePlugin(), createLegacyPiEmptyRegistryPlugin(), createOmpBunCliShimPlugin()],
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

function fail(message: string, logs: readonly unknown[] = []): never {
  console.error(message)
  for (const log of logs) console.error(String(log))
  process.exit(1)
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(stageDir, { recursive: true })

const { plugins, docs } = await ompBuildPlugins()

const staged = await Bun.build({
  entrypoints: [path.join(CORE_DIR, 'src/launcher.ts')],
  root: ROOT,
  outdir: stageDir,
  naming: { entry: 'bundle.js', chunk: 'chunks/[name]-[hash].[ext]', asset: '[name]-[hash].[ext]' },
  target: 'bun',
  format: 'esm',
  minify: { identifiers: false, keepNames: true },
  external: ['fastembed', 'onnxruntime-node'],
  define: {
    'process.env.PI_COMPILED': JSON.stringify('true'),
    'process.env.POIETICA_BUILD_VERSION': JSON.stringify(pkg.version),
    'process.env.PI_DOCS_EMBED': JSON.stringify(docs),
    'process.env.POIETICA_PROBE_BUILD': JSON.stringify(probe ? '1' : '0'),
    'process.env.POIETICA_OMP_VERSION': JSON.stringify(ompPkg.version),
  },
  plugins: plugins as never,
  throw: false,
})
if (!staged.success) fail('[build] JS 打包失败', staged.logs)

const assets = readdirSync(stageDir)
  .filter((name) => name !== 'bundle.js')
  .map((name) => path.join(stageDir, name))

const compiled = await Bun.build({
  entrypoints: [path.join(stageDir, 'bundle.js')],
  root: ROOT,
  compile: {
    target: 'bun-windows-x64-baseline',
    outfile: exe,
    aot: true,
    aotAllowCodeFromDisk: true,
    // 不内嵌函数源码：fn.toString() 返回 [native code]，可执行文件约小 33 MiB
    functionSource: false,
    autoloadDotenv: false,
    autoloadBunfig: false,
    autoloadTsconfig: false,
    autoloadPackageJson: false,
    assets,
  },
  throw: false,
})
if (!compiled.success) fail('[build] AOT 编译失败', compiled.logs)

rmSync(stageDir, { recursive: true, force: true })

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

const emitted = readdirSync(outDir)
  .filter((name) => name !== 'core-manifest.json')
  .sort()
for (const name of CORE_ARTIFACTS) {
  if (!emitted.includes(name)) throw new Error(`[build] 缺少产物：${name}`)
}
const sha256: Record<string, string> = {}
for (const f of emitted) {
  const bytes = readFileSync(path.join(outDir, f))
  sha256[f] = Bun.SHA256.hash(bytes, 'hex')
}
const { PROTOCOL_VERSION } = (await import('@poietica/api')) as { PROTOCOL_VERSION: number }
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
console.log(
  `[build] ${probe ? '探针版' : '正式版'} 构建完成：${path.relative(ROOT, outDir)}（${emitted.length} 个文件）`,
)

if (!probe) {
  // nsh package 通过 nsh.json 的 windows.assets 把该目录按 asset:/core/... 装进应用目录、zip 与安装器；
  // 仓库只提交空目录，二进制由这里同步，不入库。
  const desktopCoreDir = path.join(ROOT, 'apps/desktop/core')
  rmSync(desktopCoreDir, { recursive: true, force: true })
  mkdirSync(desktopCoreDir, { recursive: true })
  for (const name of emitted) copyFileSync(path.join(outDir, name), path.join(desktopCoreDir, name))
  writeFileSync(path.join(desktopCoreDir, '.gitkeep'), '')
  console.log(`[build] 已同步到 ${path.relative(ROOT, desktopCoreDir)}（${emitted.length} 个文件）`)
}
