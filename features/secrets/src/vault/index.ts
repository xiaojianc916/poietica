// nsh 标准模块名不带 node: 前缀（与 apps/desktop/src/core/core-connection.ts 同一运行环境）。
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
    throw new HostCallError('secrets.vault_corrupt', '凭据库文件已损坏，未做任何改动；修复或备份该文件后再试')
  }
  const root = recordOf(parsed)
  if (root === undefined) {
    throw new HostCallError('secrets.vault_corrupt', '凭据库文件已损坏，未做任何改动；修复或备份该文件后再试')
  }
  if (root.version !== 1) {
    if (typeof root.version === 'number' && root.version > 1) {
      throw new HostCallError(
        'secrets.vault_version_unsupported',
        '凭据库由更新版本的 Poietica 创建，当前版本不会改写它；请升级后再操作',
      )
    }
    throw new HostCallError('secrets.vault_corrupt', '凭据库文件已损坏，未做任何改动；修复或备份该文件后再试')
  }
  const rawEntries = recordOf(root.entries)
  if (rawEntries === undefined) {
    throw new HostCallError('secrets.vault_corrupt', '凭据库文件已损坏，未做任何改动；修复或备份该文件后再试')
  }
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

function isMissingFileError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'ENOENT' || /ENOENT|os error 2\b|找不到/i.test(String(error))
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
    let text: string
    try {
      text = await readFile(o.file, 'utf8')
    } catch (error) {
      // 只有文件不存在才是新库；读失败时按空库继续会在下一次写入覆盖掉原有密钥。
      if (isMissingFileError(error)) {
        loaded = EMPTY
        return loaded
      }
      o.logger.error('secret vault unreadable', { event: 'secrets.vault.unreadable', error: String(error) })
      throw new HostCallError('secrets.vault_unreadable', '凭据库读取失败，未做任何改动；请检查文件权限后重试')
    }
    loaded = parseVault(text)
    return loaded
  }

  const save = async (next: VaultFile): Promise<void> => {
    const file = o.file
    const text = JSON.stringify(next, null, 2)
    await mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.tmp`
    await writeFile(temp, text)
    try {
      await rename(temp, file)
    } catch (error) {
      // Windows 上目标被占用时 rename 会失败：先留一份 last-known-good 再直写，直写失败就整体报错。
      const previous = await readFile(file, 'utf8').catch((readError: unknown) => {
        if (isMissingFileError(readError)) return null
        throw readError
      })
      if (previous !== null) await writeFile(`${file}.bak`, previous)
      o.logger.warn('secret vault atomic rename failed; rewriting with backup kept', {
        event: 'secrets.vault.rewrite',
        error: String(error),
      })
      await writeFile(file, text)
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
