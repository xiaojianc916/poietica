import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { type DataLayout, OMP_ISOLATION_ENV_KEYS, ompIsolationEnv } from '@poietica/runtime-layout'

export interface IsolationResult {
  readonly corrected: readonly string[]
  readonly removed: readonly string[]
}

export const ISOLATION_ENV_KEYS: readonly string[] = OMP_ISOLATION_ENV_KEYS

export function isolationEnv(layout: DataLayout, home = homedir()): Record<string, string> {
  return ompIsolationEnv(home, layout)
}

const DROP = ['OMP_PROFILE', 'PI_PROFILE']

export function prepareIsolation(
  layout: DataLayout,
  env: Record<string, string | undefined> = process.env,
  home = homedir(),
): IsolationResult {
  const corrected: string[] = []
  const removed: string[] = []
  for (const [key, value] of Object.entries(isolationEnv(layout, home))) {
    if (env[key] !== value) {
      if (env[key] !== undefined) corrected.push(key)
      env[key] = value
    }
  }
  for (const key of DROP) {
    if (env[key] !== undefined) {
      delete env[key]
      removed.push(key)
    }
  }
  for (const key of Object.keys(env)) {
    if (key.startsWith('XDG_') && key !== 'XDG_DATA_HOME') {
      delete env[key]
      removed.push(key)
    }
  }
  mkdirSync(path.join(layout.nativeHomeDir, 'omp', 'natives'), { recursive: true })
  mkdirSync(layout.coreCwd, { recursive: true })
  process.chdir(layout.coreCwd)
  return { corrected: Object.freeze(corrected), removed: Object.freeze(removed) }
}
