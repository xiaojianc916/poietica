import { existsSync } from 'node:fs'
import path from 'node:path'
import { windowsExecutable } from '@poietica/foundation/platform'

export interface BunCliResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

function firstExisting(candidates: readonly (string | undefined)[]): string | null {
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== '' && existsSync(candidate)) return candidate
  }
  return null
}

function npmSiblingBun(shim: string): string | undefined {
  if (!/\.(?:cmd|bat)$/i.test(shim)) return undefined
  return path.join(path.dirname(shim), 'node_modules', 'bun', 'bin', windowsExecutable('bun'))
}

function extraSearchDirs(): readonly string[] {
  const home = process.env.USERPROFILE ?? process.env.HOME
  const installRoot = process.env.BUN_INSTALL
  return [
    home === undefined || home === '' ? undefined : path.join(home, '.bun', 'bin'),
    installRoot === undefined || installRoot === '' ? undefined : path.join(installRoot, 'bin'),
    path.dirname(process.execPath),
  ].filter((dir): dir is string => dir !== undefined)
}

function resolveBun(): string | null {
  const found = Bun.which('bun')
  const searched = Bun.which('bun', { PATH: [...extraSearchDirs(), process.env.PATH ?? ''].join(path.delimiter) })
  return firstExisting([
    process.env.POIETICA_BUN_PATH?.trim(),
    found === null ? undefined : (npmSiblingBun(found) ?? found),
    searched === null ? undefined : (npmSiblingBun(searched) ?? searched),
  ])
}

// omp's runBunCli re-enters process.execPath with BUN_BE_BUN=1; the AOT Core has no Bun command line, so spawn a real bun instead.
export async function runBunCli(args: readonly string[], cwd: string): Promise<BunCliResult> {
  const executable = resolveBun()
  if (executable === null) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `找不到 bun 可执行文件，无法执行 bun ${args.join(' ')}。请安装 Bun，或设置环境变量 POIETICA_BUN_PATH 指向 bun 可执行文件。`,
    }
  }
  const env = { ...Bun.env }
  delete env.BUN_BE_BUN
  const proc = Bun.spawn([executable, ...args], {
    cwd,
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    windowsHide: true,
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}
