import { execFile } from 'node:child_process'
import { isWindows, windowsCommands } from '@poietica/foundation/platform'

export interface ProcessInfo {
  readonly pid: number
  readonly parentPid: number
  readonly name: string
  readonly executablePath: string
  readonly commandLine: string
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function field(r: Record<string, unknown>, lower: string, upper: string): unknown {
  return r[lower] ?? r[upper]
}

function rowOf(row: unknown): ProcessInfo | null {
  if (typeof row !== 'object' || row === null) return null
  const r = row as Record<string, unknown>
  const pid = field(r, 'pid', 'ProcessId')
  if (typeof pid !== 'number') return null
  const parentPid = field(r, 'parentPid', 'ParentProcessId')
  return {
    pid,
    parentPid: typeof parentPid === 'number' ? parentPid : 0,
    name: text(field(r, 'name', 'Name')),
    executablePath: text(field(r, 'executablePath', 'ExecutablePath')),
    commandLine: text(field(r, 'commandLine', 'CommandLine')),
  }
}

export function parseProcessList(json: string): ProcessInfo[] {
  const trimmed = json.trim()
  if (trimmed.length === 0) return []
  const decoded: unknown = JSON.parse(trimmed)
  const rows = Array.isArray(decoded) ? decoded : [decoded]
  return rows.map(rowOf).filter((row): row is ProcessInfo => row !== null)
}

const SELECT_FIELDS = [
  'Select-Object @{n="pid";e={$_.ProcessId}},@{n="parentPid";e={$_.ParentProcessId}},',
  'Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress',
].join(' ')

const IMAGE_NAME = /^[\w.\- ]+$/

export function cimListScript(imageName: string | undefined): string {
  const head = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-CimInstance -ClassName Win32_Process'
  const filter = imageName === undefined ? '' : ` -Filter 'Name=''${imageName}'''`
  return `${head}${filter} | ${SELECT_FIELDS}`
}

export interface ListProcessesOptions {
  readonly imageName?: string
}

export function parseTasklistCsv(stdout: string): Array<{ readonly name: string; readonly pid: number }> {
  const rows: Array<{ readonly name: string; readonly pid: number }> = []
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line.startsWith('"')) continue
    const fields = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? '')
    const name = fields[0]
    const pid = Number(fields[1])
    if (name === undefined || name.length === 0 || !Number.isInteger(pid) || pid <= 0) continue
    rows.push({ name, pid })
  }
  return rows
}

function anyProcessNamed(imageName: string): Promise<boolean | null> {
  return new Promise<boolean | null>((resolve) => {
    execFile(
      windowsCommands.tasklist(),
      ['/NH', '/FO', 'CSV', '/FI', `IMAGENAME eq ${imageName}`],
      { windowsHide: true, timeout: 5_000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error !== null) {
          resolve(null)
          return
        }
        const wanted = imageName.toLowerCase()
        resolve(parseTasklistCsv(stdout).some((row) => row.name.toLowerCase() === wanted))
      },
    )
  })
}

function queryCim(imageName: string | undefined): Promise<ProcessInfo[]> {
  return new Promise<ProcessInfo[]>((resolve) => {
    execFile(
      windowsCommands.ps(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cimListScript(imageName)],
      { windowsHide: true, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => {
        if (error !== null && stdout.trim().length === 0) {
          resolve([])
          return
        }
        try {
          resolve(parseProcessList(stdout))
        } catch {
          resolve([])
        }
      },
    )
  })
}

export async function listProcesses(o: ListProcessesOptions = {}): Promise<ProcessInfo[]> {
  if (!isWindows) return []
  if (o.imageName === undefined) return await queryCim(undefined)
  const wanted = o.imageName.toLowerCase()
  const sameName = (p: ProcessInfo): boolean => p.name.length === 0 || p.name.toLowerCase() === wanted
  if (!IMAGE_NAME.test(o.imageName)) {
    return (await queryCim(undefined)).filter(sameName)
  }
  if ((await anyProcessNamed(o.imageName)) === false) return []
  return (await queryCim(o.imageName)).filter(sameName)
}
