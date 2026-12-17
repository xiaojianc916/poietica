// nsh 标准模块名不带 node: 前缀（与 apps/desktop/src/host/core-client.ts 同一运行环境）。
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import path from 'path'
export interface SecretVaultLogger {
  error(message: string, data?: unknown): void
  warn(message: string, data?: unknown): void
}

export interface SecretCipher {
  available(): boolean
  encrypt(plain: string): string
  decrypt(cipherText: string): string
}

export class HostCallError extends Error {
  override readonly name = 'HostCallError'
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

interface VaultFile {
  readonly version: 1
  readonly entries: Readonly<Record<string, Readonly<Record<string, string>>>>
}

const EMPTY: VaultFile = { version: 1, entries: {} }

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function parseVault(text: string): VaultFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return EMPTY
  }
  const root = recordOf(parsed)
  if (root === undefined || root.version !== 1) return EMPTY
  const rawEntries = recordOf(root.entries)
  if (rawEntries === undefined) return EMPTY
  const entries: Record<string, Record<string, string>> = {}
  for (const [namespace, rawBucket] of Object.entries(rawEntries)) {
    const bucket = recordOf(rawBucket)
    if (bucket === undefined) continue
    const clean: Record<string, string> = {}
    for (const [key, value] of Object.entries(bucket)) {
      if (typeof value === 'string') clean[key] = value
    }
    entries[namespace] = clean
  }
  return { version: 1, entries }
}

function isEncrypted(text: string): boolean {
  return /^[A-Za-z0-9+/]+={0,2}$/.test(text) && text.length % 4 === 0
}

export interface SecretVault {
  lease(namespace: string): Promise<Record<string, string>>
  put(namespace: string, key: string, value: string): Promise<void>
  delete(namespace: string, key: string): Promise<void>
}

export interface SecretVaultOptions {
  readonly file: string
  readonly cipher: SecretCipher
  readonly logger: SecretVaultLogger
}

export function createSecretVault(o: SecretVaultOptions): SecretVault {
  let loaded: VaultFile | null = null
  let queue: Promise<void> = Promise.resolve()

  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work)
    queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  const load = async (): Promise<VaultFile> => {
    if (loaded !== null) return loaded
    try {
      const text = await readFile(o.file, 'utf8')
      loaded = parseVault(text)
    } catch {
      loaded = EMPTY
    }
    return loaded
  }

  const save = async (next: VaultFile): Promise<void> => {
    const file = o.file
    await mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.tmp`
    await writeFile(temp, JSON.stringify(next, null, 2))
    try {
      await rename(temp, file)
    } catch (error) {
      o.logger.warn('secret vault atomic rename failed; retrying direct write', { error: String(error) })
      await writeFile(file, JSON.stringify(next, null, 2))
    }
    loaded = next
  }

  return {
    lease(namespace) {
      return serial(async () => {
        const file = await load()
        const stored = file.entries[namespace] ?? {}
        const out: Record<string, string> = {}
        for (const [key, cipherText] of Object.entries(stored)) {
          try {
            out[key] = o.cipher.decrypt(cipherText)
          } catch (error) {
            o.logger.error('secret could not be decrypted, skipped', {
              event: 'secrets.vault.decrypt_failed',
              namespace,
              key,
              error: String(error),
            })
          }
        }
        return out
      })
    },
    put(namespace, key, value) {
      if (!o.cipher.available()) {
        return Promise.reject(new HostCallError('secrets.unavailable', '系统的凭据加密不可用，密钥没有保存'))
      }
      return serial(async () => {
        const file = await load()
        const cipherText = o.cipher.encrypt(value)
        const bucket = { ...(file.entries[namespace] ?? {}), [key]: cipherText }
        await save({ version: 1, entries: { ...file.entries, [namespace]: bucket } })
      })
    },
    delete(namespace, key) {
      return serial(async () => {
        const file = await load()
        const bucket = file.entries[namespace]
        if (bucket === undefined || !(key in bucket)) return
        const { [key]: _removed, ...rest } = bucket
        const entries = { ...file.entries }
        if (Object.keys(rest).length === 0) delete entries[namespace]
        else entries[namespace] = rest
        await save({ version: 1, entries })
      })
    },
  }
}

export function looksEncrypted(text: string): boolean {
  return isEncrypted(text)
}
