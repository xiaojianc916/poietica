import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createSecretVault, type SecretCipher, type SecretVaultLogger } from '../vault'

function fakeCipher(o: { available?: boolean; broken?: string } = {}): SecretCipher {
  return {
    available: () => o.available ?? true,
    encrypt: (plain) => Buffer.from([...plain].reverse().join(''), 'utf8').toString('base64'),
    decrypt: (text) => {
      const plain = [...Buffer.from(text, 'base64').toString('utf8')].reverse().join('')
      if (plain === o.broken) throw new Error('decrypt failed')
      return plain
    },
  }
}

function recordingLogger(): { logger: SecretVaultLogger; records: unknown[] } {
  const records: unknown[] = []
  const push = (level: string) => (message: string, data?: unknown) => {
    records.push({ level, message, data })
  }
  return {
    records,
    logger: { warn: push('warn'), error: push('error') },
  }
}

function tempFile(): { file: string; dispose: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), 'poietica-vault-'))
  return {
    file: path.join(dir, 'secrets', 'vault.json'),
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  }
}

describe('凭据库（nsh 宿主，ADR-008）', () => {
  test('put → lease 取回；文件里只有密文；delete 后不再返回；重开读得回', async () => {
    const { file, dispose } = tempFile()
    try {
      const { logger } = recordingLogger()
      const vault = createSecretVault({ file, cipher: fakeCipher(), logger })
      await vault.put('model-api-keys', 'openai', 'sk-plain-openai')
      await vault.put('model-api-keys', 'anthropic', 'sk-plain-anthropic')
      await vault.put('omp-settings', 'hindsight.apiToken', 'tok-plain')
      expect(await vault.lease('model-api-keys')).toEqual({
        openai: 'sk-plain-openai',
        anthropic: 'sk-plain-anthropic',
      })
      expect(readFileSync(file, 'utf8')).not.toContain('plain')

      await vault.delete('model-api-keys', 'openai')
      await vault.delete('model-api-keys', 'never-there')
      expect(await vault.lease('model-api-keys')).toEqual({ anthropic: 'sk-plain-anthropic' })

      const reopened = createSecretVault({ file, cipher: fakeCipher(), logger })
      expect(await reopened.lease('omp-settings')).toEqual({ 'hindsight.apiToken': 'tok-plain' })
    } finally {
      dispose()
    }
  })

  test('系统加密不可用：put 报 secrets.unavailable，什么都不写（不退回明文）', async () => {
    const { file, dispose } = tempFile()
    try {
      const { logger } = recordingLogger()
      const vault = createSecretVault({ file, cipher: fakeCipher({ available: false }), logger })
      await expect(vault.put('model-api-keys', 'openai', 'sk-x')).rejects.toMatchObject({
        code: 'secrets.unavailable',
      })
      expect(() => readFileSync(file, 'utf8')).toThrow()
    } finally {
      dispose()
    }
  })

  test('解不开的条目跳过并记日志，不挡其它条目；日志里没有值', async () => {
    const { file, dispose } = tempFile()
    try {
      const { logger, records } = recordingLogger()
      const writer = createSecretVault({ file, cipher: fakeCipher(), logger })
      await writer.put('model-api-keys', 'good', 'sk-good')
      await writer.put('model-api-keys', 'bad', 'sk-bad')
      const reader = createSecretVault({ file, cipher: fakeCipher({ broken: 'sk-bad' }), logger })
      expect(await reader.lease('model-api-keys')).toEqual({ good: 'sk-good' })
      expect(records.some((record) => (record as { message?: string }).message?.includes('decrypt'))).toBe(true)
      expect(JSON.stringify(records)).not.toContain('sk-bad')
    } finally {
      dispose()
    }
  })

  test('凭据库损坏：读、写、删都报 secrets.vault_corrupt，原文件一个字节不动', async () => {
    const { file, dispose } = tempFile()
    try {
      const { logger } = recordingLogger()
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, '{"version":1,"entries":{"model-api-keys":')
      const vault = createSecretVault({ file, cipher: fakeCipher(), logger })
      await expect(vault.lease('model-api-keys')).rejects.toMatchObject({ code: 'secrets.vault_corrupt' })
      await expect(vault.put('model-api-keys', 'openai', 'sk-x')).rejects.toMatchObject({
        code: 'secrets.vault_corrupt',
      })
      await expect(vault.delete('model-api-keys', 'openai')).rejects.toMatchObject({ code: 'secrets.vault_corrupt' })
      expect(readFileSync(file, 'utf8')).toBe('{"version":1,"entries":{"model-api-keys":')
    } finally {
      dispose()
    }
  })

  test('更新版本的凭据库：拒绝改写并保留原文件', async () => {
    const { file, dispose } = tempFile()
    try {
      const { logger } = recordingLogger()
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, '{"version":2,"entries":{}}')
      const vault = createSecretVault({ file, cipher: fakeCipher(), logger })
      await expect(vault.put('model-api-keys', 'openai', 'sk-x')).rejects.toMatchObject({
        code: 'secrets.vault_version_unsupported',
      })
      expect(readFileSync(file, 'utf8')).toBe('{"version":2,"entries":{}}')
    } finally {
      dispose()
    }
  })

  test('读取失败不当作空库：只有文件不存在才算新库', async () => {
    const { file, dispose } = tempFile()
    try {
      const { logger } = recordingLogger()
      mkdirSync(file, { recursive: true })
      const vault = createSecretVault({ file, cipher: fakeCipher(), logger })
      await expect(vault.lease('model-api-keys')).rejects.toMatchObject({ code: 'secrets.vault_unreadable' })
      await expect(vault.put('model-api-keys', 'openai', 'sk-x')).rejects.toMatchObject({
        code: 'secrets.vault_unreadable',
      })
    } finally {
      dispose()
    }
  })

  test('并发 put 不丢条目：写入按顺序串行并留下全部键', async () => {
    const { file, dispose } = tempFile()
    try {
      const { logger } = recordingLogger()
      const vault = createSecretVault({ file, cipher: fakeCipher(), logger })
      await Promise.all([
        vault.put('model-api-keys', 'a', 'k-a'),
        vault.put('model-api-keys', 'b', 'k-b'),
        vault.put('model-api-keys', 'c', 'k-c'),
      ])
      expect(await vault.lease('model-api-keys')).toEqual({ a: 'k-a', b: 'k-b', c: 'k-c' })
    } finally {
      dispose()
    }
  })
})
