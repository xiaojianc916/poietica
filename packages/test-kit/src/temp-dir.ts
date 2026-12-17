import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

export interface TempDir {
  readonly path: string
  dispose(): Promise<void>
}

export async function tempDir(prefix = 'poietica-test-'): Promise<TempDir> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), prefix)))
  return {
    path: dir,
    dispose: () => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  }
}
