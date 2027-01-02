import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { CORE_REQUIRED_FILES, corePackageFault } from '../package-layout'

const ROOT = path.resolve(import.meta.dir, '../../..')
const APP_DIR = path.join(ROOT, 'apps/desktop')

function windowAssets(): string[] {
  const config = JSON.parse(readFileSync(path.join(APP_DIR, 'nsh.json'), 'utf8')) as {
    windows?: { assets?: unknown }
  }
  return Array.isArray(config.windows?.assets)
    ? config.windows.assets.filter((entry): entry is string => typeof entry === 'string')
    : []
}

function assetDir(entry: string): string {
  return entry.replace(/^\.\//, '').replace(/\/+$/, '')
}

describe('Windows 随包 Core 的资产路径', () => {
  test('windows.assets 让 Core 落在运行时解析的 asset:/core/', () => {
    const assets = windowAssets().map(assetDir)
    expect(assets).toContain('core')
    expect(assets).not.toContain('assets/core')
    expect(existsSync(path.join(APP_DIR, 'core/.gitkeep'))).toBe(true)
  })
})

describe('corePackageFault', () => {
  async function packageWith(
    files: Record<string, string>,
    duplicate = false,
  ): Promise<{ dir: string; digests: Record<string, string> }> {
    const dir = await mkdtemp(path.join(tmpdir(), 'poietica-core-package-'))
    const core = path.join(dir, 'nsh/assets/core')
    await mkdir(core, { recursive: true })
    const digests: Record<string, string> = {}
    for (const [name, content] of Object.entries(files)) {
      await writeFile(path.join(core, name), content)
      digests[name] = Bun.SHA256.hash(content, 'hex')
    }
    if (duplicate) {
      const copy = path.join(dir, 'nsh/assets/assets/core')
      await mkdir(copy, { recursive: true })
      await writeFile(path.join(copy, 'poietica.exe'), 'duplicate')
    }
    return { dir, digests }
  }

  test('只有 nsh/assets/core 一份且哈希一致时通过', async () => {
    const files = Object.fromEntries(CORE_REQUIRED_FILES.map((name) => [name, `content:${name}`]))
    const { dir, digests } = await packageWith(files)
    try {
      expect(await corePackageFault(dir, digests)).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('出现 nsh/assets/assets/core 重复副本时拒绝', async () => {
    const files = Object.fromEntries(CORE_REQUIRED_FILES.map((name) => [name, `content:${name}`]))
    const { dir, digests } = await packageWith(files, true)
    try {
      expect(await corePackageFault(dir, digests)).toContain(path.join('nsh', 'assets', 'assets', 'core'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('缺少随包文件或内容与构建产物不一致时拒绝', async () => {
    const { dir, digests } = await packageWith({ 'poietica.exe': 'stale' })
    try {
      expect(
        await corePackageFault(dir, {
          ...digests,
          'pi_natives.win32-x64.node': Bun.SHA256.hash('missing', 'hex'),
        }),
      ).toContain('缺少文件')
      expect(await corePackageFault(dir, { 'poietica.exe': Bun.SHA256.hash('fresh', 'hex') })).toContain('不一致')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
