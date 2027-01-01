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
 * nsh 按字面量文件名授权 process.execute：开发版 Core 以裸程序名 poietica.exe 启动，
 * 构建产物目录由下面的 PATH 注入提供，nsh.json 只授权这个文件名，仓库里没有个人绝对路径。
 * 早年写入的 dev-core 绝对路径在这里清掉，保证基线干净。
 */
const APP_NSH_JSON = path.join(ROOT, 'apps', 'desktop', 'nsh.json')

function stripLegacyDevCoreGrant(): void {
  const text = readFileSync(APP_NSH_JSON, 'utf8')
  const config = JSON.parse(text) as { capabilities?: { process?: { execute?: unknown } } }
  const execute = config.capabilities?.process?.execute
  if (!Array.isArray(execute)) return
  const cleaned = execute.filter((entry) => typeof entry !== 'string' || !entry.endsWith('poietica-dev.exe'))
  if (cleaned.length === execute.length) return
  config.capabilities!.process!.execute = cleaned
  writeFileSync(APP_NSH_JSON, `${JSON.stringify(config, null, 2)}\n`)
}

if (args[0] === 'run') stripLegacyDevCoreGrant()

// 旧 dxil.dll 也可能经命令行工具的子进程 PATH 被找到，调用 nsh 前过滤掉含 dxil.dll 的 PATH 目录。
const env = { ...process.env }
// Windows 的环境键是 Path；Bun 的 env 对象同时兼容 PATH 读取，但展开后的字面量键是 Path，两个都写。
const currentPath = env.PATH ?? env.Path
if (process.platform === 'win32' && currentPath !== undefined) {
  // 开发版的 Core 由裸程序名 poietica.exe 启动（nsh.json 只授权这个文件名），这里把构建产物目录放到最前。
  const coreDist = path.join(ROOT, 'apps', 'core', 'dist')
  const dirs = [coreDist, ...currentPath.split(path.delimiter)]
  const nextPath = dirs
    .filter((dir) => dir === coreDist || dir === '' || !existsSync(path.join(dir, 'dxil.dll')))
    .join(path.delimiter)
  env.PATH = nextPath
  env.Path = nextPath
}

const child = Bun.spawnSync([NSH_BIN, ...args], {
  cwd: ROOT,
  env,
  stdio: ['inherit', 'inherit', 'inherit'],
})
process.exit(child.exitCode ?? 1)
