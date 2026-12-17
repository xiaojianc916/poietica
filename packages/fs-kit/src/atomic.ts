import { randomBytes } from 'node:crypto'
import type { rename as fsRename } from 'node:fs/promises'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleepTimer } from 'node:timers/promises'

type Rename = typeof fsRename

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RENAME_RETRY_BUDGET_MS = 2_000
const RENAME_RETRY_BASE_MS = 10

export interface RenameRetryOptions {
  readonly sleep?: (ms: number) => Promise<void>
}

export async function renameWithRetry(
  renameFile: Rename,
  from: string,
  to: string,
  o: RenameRetryOptions = {},
): Promise<void> {
  const sleep = o.sleep ?? sleepTimer
  let waited = 0
  let delay = RENAME_RETRY_BASE_MS
  let last: unknown
  for (;;) {
    try {
      await renameFile(from, to)
      return
    } catch (e) {
      last = e
      const code = (e as { code?: unknown } | null)?.code
      if (typeof code !== 'string' || !RETRYABLE_RENAME_CODES.has(code)) throw e
      if (waited >= RENAME_RETRY_BUDGET_MS) throw last
      await sleep(delay)
      waited += delay
      delay *= 2
    }
  }
}

export async function writeFileAtomic(
  file: string,
  data: string | Uint8Array,
  o: { readonly rename?: Rename } & RenameRetryOptions = {},
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  const handle = await open(tmp, 'w')
  try {
    await handle.writeFile(data)
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await renameWithRetry(o.rename ?? rename, tmp, file, o)
  } catch (e) {
    await rm(tmp, { force: true })
    throw e
  }
}
