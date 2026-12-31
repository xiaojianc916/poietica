import { execFile } from 'node:child_process'
import { windowsCommands } from '@poietica/foundation/platform'

const TASKKILL = windowsCommands.taskkill()

export function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    execFile(TASKKILL, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5_000 }, () => resolve())
  })
}
