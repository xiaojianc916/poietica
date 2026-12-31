import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const NSH_BIN = process.env.NSH_BIN ?? `${process.env.LOCALAPPDATA}\\nsh\\nsh\\bin\\nsh.exe`
const args = Bun.argv.slice(2)

// 系统 PATH 里的旧 dxil.dll 会让 wgpu 的 DXC 管线编译失败；开发宿主优先从可执行文件同目录加载 DLL。
function shaderDllSources(): readonly (readonly [string, string])[] {
  const runtimeDir = path.resolve(path.dirname(NSH_BIN), '..', 'runtime', 'windows')
  return [
    [path.join(runtimeDir, 'dxcompiler.dll'), 'dxcompiler.dll'],
    [path.join(ROOT, 'tooling', 'nsh', 'dxil.dll'), 'dxil.dll'],
  ]
}

function devHostDirs(appArg: string | undefined): string[] {
  const dirs = new Set<string>()
  if (appArg !== undefined && !appArg.startsWith('-')) {
    dirs.add(path.join(ROOT, appArg, '.nsh', 'rust', 'target', 'debug'))
  }
  const appsDir = path.join(ROOT, 'apps')
  if (!existsSync(appsDir)) return [...dirs]
  for (const name of readdirSync(appsDir)) {
    const appDir = path.join(appsDir, name)
    if (existsSync(path.join(appDir, 'nsh.json'))) {
      dirs.add(path.join(appDir, '.nsh', 'rust', 'target', 'debug'))
    }
  }
  return [...dirs]
}

function copyIfChanged(source: string, target: string): void {
  if (existsSync(target) && statSync(target).size === statSync(source).size) return
  copyFileSync(source, target)
}

function ensureDevShaderRuntime(appArg: string | undefined): void {
  if (process.platform !== 'win32') return
  const sources = shaderDllSources()
  if (sources.some(([source]) => !existsSync(source))) return
  for (const targetDir of devHostDirs(appArg)) {
    mkdirSync(targetDir, { recursive: true })
    for (const [source, name] of sources) {
      copyIfChanged(source, path.join(targetDir, name))
    }
  }
}

const appArg =
  args[0] === 'run' || args[0] === 'test' || args[0] === 'check' || args[0] === 'build' ? args[1] : undefined
ensureDevShaderRuntime(appArg)

/*
 * 开发版的 Core 副本与 capability 都在本机生成：仓库里既没有个人绝对路径，也没有放宽的提交配置。
 * nsh 只接受字面量可执行文件路径，因此由本脚本把构建产物复制到数据根下的 dev-core，
 * 临时把该绝对路径写进 apps/desktop/nsh.json，结束后（含 Ctrl+C）恢复原文件。
 */
const APP_NSH_JSON = path.join(ROOT, 'apps', 'desktop', 'nsh.json')

function devCorePath(): string {
  const appData = process.env.APPDATA
  if (appData === undefined || appData === '') throw new Error('环境变量 APPDATA 缺失，无法准备开发版 Core')
  return path.join(appData, 'Poietica', 'dev-core', 'poietica-dev.exe')
}

/** 上一次 dev 被强杀时可能留下开发路径条目，这里先清掉，保证 nsh.json 的基线永远干净。 */
function readCleanNshJson(): string {
  const text = readFileSync(APP_NSH_JSON, 'utf8')
  const config = JSON.parse(text) as { capabilities?: { process?: { execute?: unknown } } }
  const execute = config.capabilities?.process?.execute
  if (!Array.isArray(execute)) return text
  const cleaned = execute.filter((entry) => typeof entry !== 'string' || !entry.endsWith('poietica-dev.exe'))
  if (cleaned.length === execute.length) return text
  config.capabilities!.process!.execute = cleaned
  const next = `${JSON.stringify(config, null, 2)}\n`
  writeFileSync(APP_NSH_JSON, next)
  return next
}

function installDevCoreGrant(): () => void {
  const coreExe = devCorePath()
  const built = path.join(ROOT, 'apps', 'core', 'dist', 'poietica.exe')
  const original = readCleanNshJson()
  const config = JSON.parse(original) as { capabilities?: { process?: { execute?: string[] } } }
  const execute = config.capabilities?.process?.execute
  if (execute === undefined || execute.includes(coreExe)) return () => undefined
  if (!existsSync(built)) throw new Error(`开发版 Core 尚未构建：${built}（先运行 bun run core:build）`)
  mkdirSync(path.dirname(coreExe), { recursive: true })
  copyFileSync(built, coreExe)
  execute.push(coreExe)
  writeFileSync(APP_NSH_JSON, `${JSON.stringify(config, null, 2)}\n`)
  let restored = false
  const restore = (): void => {
    if (restored) return
    restored = true
    writeFileSync(APP_NSH_JSON, original)
  }
  process.on('exit', restore)
  process.on('SIGINT', () => {
    restore()
    process.exit(130)
  })
  return restore
}

const restoreDevGrant = args[0] === 'run' ? installDevCoreGrant() : () => undefined

// 旧 dxil.dll 也可能经命令行工具的子进程 PATH 被找到，调用 nsh 前过滤掉含 dxil.dll 的 PATH 目录。
const env = { ...process.env }
if (process.platform === 'win32' && env.PATH !== undefined) {
  // 开发版的 Core 由裸程序名启动（nsh.json 只声明 "poietica.exe"，不含个人绝对路径），这里把构建产物目录放到最前。
  const coreDist = path.join(ROOT, 'apps', 'core', 'dist')
  const dirs = [coreDist, ...env.PATH.split(path.delimiter)]
  env.PATH = dirs
    .filter((dir) => dir === coreDist || dir === '' || !existsSync(path.join(dir, 'dxil.dll')))
    .join(path.delimiter)
}

const child = Bun.spawnSync([NSH_BIN, ...args], {
  cwd: ROOT,
  env,
  stdio: ['inherit', 'inherit', 'inherit'],
})
restoreDevGrant()
process.exit(child.exitCode ?? 1)
