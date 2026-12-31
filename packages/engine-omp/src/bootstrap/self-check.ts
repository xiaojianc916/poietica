import path from 'node:path'
import type { DataLayout } from '@poietica/runtime-layout'
import { isInside } from '@poietica/storage/files'

export interface IsolationSelfCheck {
  readonly ok: boolean
  readonly violations: readonly string[]
  readonly dirs: Readonly<Record<string, string>>
}

export async function runIsolationSelfCheck(layout: DataLayout): Promise<IsolationSelfCheck> {
  const dirs = await import('@oh-my-pi/pi-utils/dirs')
  const resolved: Record<string, string> = {
    config: dirs.getConfigRootDir(),
    agent: dirs.getAgentDir(),
    sessions: dirs.getSessionsDir(),
    plugins: dirs.getPluginsDir(),
    logs: dirs.getLogsDir(),
    python: dirs.getPythonEnvDir(),
    browserRelay: dirs.getBrowserRelayDir(),
    worktrees: dirs.getWorktreesDir(),
    natives: dirs.getNativesDir(),
  }
  const violations: string[] = []
  for (const [name, dir] of Object.entries(resolved)) {
    if (!isInside(layout.ompRoot, dir, { orEqual: true })) violations.push(`${name}=${dir}`)
  }
  const nativeLoaderDir = path.join(layout.nativeHomeDir, 'omp', 'natives')
  resolved.nativeLoader = nativeLoaderDir
  if (!isInside(layout.root, nativeLoaderDir, { orEqual: true })) violations.push(`nativeLoader=${nativeLoaderDir}`)
  return { ok: violations.length === 0, violations: Object.freeze(violations), dirs: Object.freeze(resolved) }
}
