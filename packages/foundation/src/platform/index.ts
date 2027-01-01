import path from 'node:path'

export type OsFamily = 'windows' | 'macos' | 'linux' | 'other'

export function familyOf(platform: string): OsFamily {
  if (platform === 'win32') return 'windows'
  if (platform === 'darwin') return 'macos'
  if (platform === 'linux') return 'linux'
  return 'other'
}

export const osFamily: OsFamily = familyOf(process.platform)
export const isWindows = osFamily === 'windows'

export function windowsExecutable(base: string): string {
  return base.toLowerCase().endsWith('.exe') ? base : `${base}.exe`
}

export function stripExecutable(name: string): string {
  return name.toLowerCase().endsWith('.exe') ? name.slice(0, -4) : name
}

export function windowsSystem32(file: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  return path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', file)
}

export const windowsCommands = Object.freeze({
  taskkill: () => windowsSystem32(windowsExecutable('taskkill')),
  tasklist: () => windowsSystem32(windowsExecutable('tasklist')),
  ps: () => windowsSystem32(`WindowsPowerShell\\v1.0\\${windowsExecutable('powershell')}`),
  cmd: (env: Readonly<Record<string, string | undefined>> = process.env) =>
    windowsSystem32(windowsExecutable('cmd'), env),
})

export function pathKey(value: string): string {
  return isWindows ? value.toLowerCase().replace(/^\\\\\?\\/, '') : value
}

export function resolvePathKey(value: string): string {
  const resolved = path.resolve(value)
  return isWindows ? resolved.toLowerCase() : resolved
}

export function samePath(left: string, right: string): boolean {
  return resolvePathKey(left) === resolvePathKey(right)
}

export { installStdoutGuard } from './stdout-guard'

export interface ShellSpec {
  readonly file: string
  readonly args: readonly string[]
  readonly title: string
}

export async function resolveShell(
  env: Readonly<Record<string, string | undefined>>,
  find: (name: string) => Promise<string | null>,
): Promise<ShellSpec> {
  const pwsh = await find(windowsExecutable('pwsh'))
  if (pwsh !== null) return { file: pwsh, args: ['-NoLogo'], title: 'pwsh' }
  const powershell = await find(windowsExecutable('powershell'))
  if (powershell !== null) return { file: powershell, args: ['-NoLogo'], title: 'powershell' }
  const comspec = env.ComSpec ?? env.COMSPEC
  if (comspec !== undefined && comspec.length > 0) {
    return { file: comspec, args: [], title: stripExecutable(path.basename(comspec)).toLowerCase() }
  }
  return { file: windowsCommands.cmd(env), args: [], title: 'cmd' }
}
