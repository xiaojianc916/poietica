/*
 * nsh check 需要 apps/desktop/.nsh（由 nsh 自己生成），而生成 .nsh 的那一次往往又因为
 * 引用工程尚未产出 .d.ts 而报 TS6305。干净环境按“生成 .nsh → tsc -b 产出声明 → 再 check”三步收敛。
 */

import { existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const TSC = path.join(ROOT, 'node_modules', '.bin', 'tsc.exe')

// 官方安装脚本（v0.12.0 起）把 CLI 放在 %LOCALAPPDATA%\nsh\bin；本机经 nsh 自更新升级的安装仍留在 %LOCALAPPDATA%\nsh\nsh\bin。
function resolveNshBin(): string {
  const fromEnv = process.env.NSH_BIN
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  const installRoot = path.join(process.env.LOCALAPPDATA ?? '', 'nsh')
  const current = path.join(installRoot, 'bin', 'nsh.exe')
  const legacy = path.join(installRoot, 'nsh', 'bin', 'nsh.exe')
  if (existsSync(current)) return current
  if (existsSync(legacy)) return legacy
  return current
}

const NSH_BIN = resolveNshBin()

function run(command: string, args: readonly string[]): number {
  const child = Bun.spawnSync([command, ...args], {
    cwd: ROOT,
    env: process.env,
    stdio: ['inherit', 'inherit', 'inherit'],
  })
  return child.exitCode ?? 1
}

function nshCheck(): number {
  return run(NSH_BIN, ['check', 'apps/desktop'])
}

function buildDeclarations(): number {
  return run(existsSync(TSC) ? TSC : 'tsc', ['-b'])
}

const appConfig = path.join(ROOT, 'apps', 'desktop', '.nsh', 'tsconfig.json')

if (!existsSync(appConfig)) {
  console.log('[check:nsh] 生成 apps/desktop/.nsh 声明')
  nshCheck()
}

console.log('[check:nsh] tsc -b 产出引用工程的声明文件')
if (buildDeclarations() !== 0) process.exit(1)

console.log('[check:nsh] nsh check apps/desktop')
process.exit(nshCheck())
