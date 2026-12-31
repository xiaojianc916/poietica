import { afterAll } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { dataLayout, ompIsolationEnv } from '@poietica/runtime/layout'
import { isInside } from '@poietica/storage/files'

const TEST_DATA_ROOT_ENV = 'POIETICA_TEST_DATA_ROOT'

function parentDir(home: string): string {
  const tmp = realpathSync.native(tmpdir())
  if (isInside(home, tmp)) return tmp
  const cache = path.join(home, '.cache')
  mkdirSync(cache, { recursive: true })
  return cache
}

export function isolateOmpForTests(env: Record<string, string | undefined> = process.env): string {
  const existing = env[TEST_DATA_ROOT_ENV]
  if (existing) return existing
  const home = realpathSync.native(homedir())
  const root = mkdtempSync(path.join(parentDir(home), `poietica-test-${process.pid}-`))
  const layout = dataLayout(root)
  Object.assign(env, ompIsolationEnv(home, layout))
  env[TEST_DATA_ROOT_ENV] = root
  for (const dir of [layout.ompAgentDir, path.join(layout.nativeHomeDir, 'omp', 'natives'), layout.coreCwd]) {
    mkdirSync(dir, { recursive: true })
  }
  afterAll(() => {
    try {
      rmSync(root, { recursive: true, force: true })
    } catch {}
  })
  return root
}
