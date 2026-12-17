import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import { noopLogger } from '@poietica/foundation'
import { CustomProvidersFile, modelsFilePath } from '../models-file'
import { OmpSettingsPort } from '../settings'

const API_KEY = 'sk-engine-side-0123456789abcdef'
const SETTING_SECRET = 'tok-hindsight-9876543210'

function filesUnder(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) out.push(full)
    }
  }
  walk(root)
  return out
}

function leakedInto(root: string, secret: string): string[] {
  return filesUnder(root)
    .filter((file) => readFileSync(file).toString('latin1').includes(secret))
    .map((file) => path.basename(file))
}

function cleanup(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {}
}

describe('引擎配置文件不留明文凭据（ADR-008）', () => {
  test('凭据类设置只进运行时覆盖层：config.yml 里搜不到；非凭据设置照常落盘', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'omp-config-secrets-'))
    try {
      const root = await Settings.loadIsolated({ agentDir: dir })
      const port = new OmpSettingsPort({ root, logger: noopLogger })

      await port.injectSecret('hindsight.apiToken', SETTING_SECRET)
      await port.set('compaction.enabled', false)
      await root.flush()

      expect(readFileSync(path.join(dir, 'config.yml'), 'utf8')).toContain('compaction')
      expect(leakedInto(dir, SETTING_SECRET)).toEqual([])
    } finally {
      cleanup(dir)
    }
  })

  test('自定义服务商写进 models.yml 时不带任何钥匙（auth: none，钥匙走内存）', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'omp-models-secrets-'))
    try {
      const file = modelsFilePath(dir)
      const providers = new CustomProvidersFile({ file, logger: noopLogger, reload: () => undefined })
      await providers.upsert({
        id: 'mine',
        name: 'Mine',
        api: 'openai-completions',
        baseUrl: 'https://api.example.test/v1',
        models: [{ id: 'm1', name: 'm1', contextWindow: 8000, reasoning: false, vision: false }],
      })

      const text = readFileSync(file, 'utf8')
      expect(text).toContain('api.example.test')
      expect(text).toContain('auth: none')
      expect(text).not.toContain('apiKey')
      expect(leakedInto(dir, API_KEY)).toEqual([])
    } finally {
      cleanup(dir)
    }
  })
})
