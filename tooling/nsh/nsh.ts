import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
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

// 旧 dxil.dll 也可能经命令行工具的子进程 PATH 被找到，调用 nsh 前过滤掉含 dxil.dll 的 PATH 目录。
const env = { ...process.env }
if (process.platform === 'win32' && env.PATH !== undefined) {
  env.PATH = env.PATH.split(path.delimiter)
    .filter((dir) => dir === '' || !existsSync(path.join(dir, 'dxil.dll')))
    .join(path.delimiter)
}

const child = Bun.spawnSync([NSH_BIN, ...args], {
  cwd: ROOT,
  env,
  stdio: ['inherit', 'inherit', 'inherit'],
})
process.exit(child.exitCode ?? 1)
