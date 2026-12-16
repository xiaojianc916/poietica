// nsh 标准模块名不带 node: 前缀（与 apps/desktop/src/host/core-client.ts 同一运行环境）。
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import path from 'path'
export interface SecretVaultLogger {
  error(message: string, data?: unknown): void
  warn(message: string, data?: unknown): void
}

/*
 * 凭据保险库（ADR-008）：一个 JSON 文件，`entries[命名空间][键] = 密文`。
 * 旧的 Electron Host 用 safeStorage 加密落盘；nsh 宿主同样只存密文（Windows 上经 poietica-native 的 DPAPI），
 * 系统加密不可用时报错，绝不退回明文。
 *
 * 读时解不开的条目（换了机器 / 账户）跳过并记一条日志，不让一条坏数据挡住其它的。
 */

export interface SecretCipher {
  /** 系统加密此刻能不能用 */
  available(): boolean
  /** 明文 → 密文文本 */
  encrypt(plain: string): string
  /** 密文文本 → 明文；换了机器 / 账户就会抛 */
  decrypt(cipherText: string): string
}

/** 带业务错误码的宿主异常：CoreClient 把它折成 RPC error 的 data.code（例如 secrets.unavailable）。 */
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

/** 读回文件形状；坏文件按空库处理（与 electron 版 createJsonDocument 的默认值兜底一致）。 */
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

/**
 * 凭据库：首次访问才读盘（启动不等它），写入整份原子替换。
 * 写前必须确认系统加密可用 —— 不可用就报错，绝不退回明文。
 */
export function createSecretVault(o: SecretVaultOptions): SecretVault {
  let loaded: VaultFile | null = null
  /* 读写串行：Core 的并发 put/delete/lease 不能互相覆盖整份文件。 */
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
      /* Windows 上目标被占用时 rename 可能 EPERM：退回直接写目标（整份 JSON，最坏是半份）。 */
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
            /* 只记命名空间与键：值（密文也一样）不进日志 */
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

/** 供测试与校验：密文只放 base64 形状（DPAPI 输出恒为 base64）。 */
export function looksEncrypted(text: string): boolean {
  return isEncrypted(text)
}
