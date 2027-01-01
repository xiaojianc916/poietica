import { describe, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import type { InstalledPlugin } from '@oh-my-pi/pi-coding-agent/extensibility/plugins'
import type {
  InstalledPluginEntry,
  MarketplaceRegistryEntry,
} from '@oh-my-pi/pi-coding-agent/extensibility/plugins/marketplace'
import { tempDir } from '@poietica/testing/core'
import { manifestFactsAt, marketplaceInfoOf, marketplacePluginInfo, npmPluginInfo, searchOmpPlugins } from '../plugins'

const NPM_ROW: InstalledPlugin = {
  name: '@acme/tools',
  version: '2.1.0',
  path: 'D:/data/omp/plugins/node_modules/@acme/tools',
  manifest: { name: 'Acme 工具', version: '2.1.0', description: '示例插件' },
  enabledFeatures: null,
  enabled: true,
}

const MARKET_ENTRY: InstalledPluginEntry = {
  scope: 'user',
  installPath: 'D:/data/omp/plugins-cache/acme/1.0.0',
  version: '1.0.0',
  installedAt: '2026-01-01T00:00:00.000Z',
  lastUpdated: '2026-01-02T00:00:00.000Z',
  enabled: false,
}

describe('omp 插件 DTO', () => {
  test('npm 插件行按包名、清单名与运行时状态映射', () => {
    expect(npmPluginInfo(NPM_ROW)).toEqual({
      id: '@acme/tools',
      name: 'Acme 工具',
      version: '2.1.0',
      description: '示例插件',
      enabled: true,
      source: NPM_ROW.path,
    })
  })

  test('npm 插件缺清单名与描述时退回包名与空描述', () => {
    const row: InstalledPlugin = { ...NPM_ROW, manifest: { version: '2.1.0' } }
    expect(npmPluginInfo(row)).toEqual({
      id: '@acme/tools',
      name: '@acme/tools',
      version: '2.1.0',
      description: '',
      enabled: true,
      source: NPM_ROW.path,
    })
  })

  test('市场插件用注册 id，停用状态来自注册项', () => {
    expect(marketplacePluginInfo('acme-helper@acme-market', MARKET_ENTRY, { name: 'Acme Helper' })).toEqual({
      id: 'acme-helper@acme-market',
      name: 'Acme Helper',
      version: '1.0.0',
      description: '',
      enabled: false,
      source: MARKET_ENTRY.installPath,
    })
  })

  test('市场插件缺清单名时取 id 里的插件名，注册版本为空时取清单版本', () => {
    const entry: InstalledPluginEntry = {
      scope: 'user',
      installPath: MARKET_ENTRY.installPath,
      version: '',
      installedAt: MARKET_ENTRY.installedAt,
      lastUpdated: MARKET_ENTRY.lastUpdated,
    }
    const info = marketplacePluginInfo('acme-helper@acme-market', entry, { version: '3.0.0' })
    expect(info.name).toBe('acme-helper')
    expect(info.version).toBe('3.0.0')
    expect(info.enabled).toBe(true)
  })

  test('市场注册项映射名称、来源类型、地址与更新时间', () => {
    const registered: MarketplaceRegistryEntry = {
      name: 'acme-market',
      sourceType: 'github',
      sourceUri: 'https://github.com/acme/plugins',
      catalogPath: 'catalog.json',
      addedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-03T00:00:00.000Z',
    }
    expect(marketplaceInfoOf(registered)).toEqual({
      name: 'acme-market',
      sourceType: 'github',
      sourceUri: 'https://github.com/acme/plugins',
      updatedAt: '2026-01-03T00:00:00.000Z',
    })
  })

  test('清单事实优先取 omp 段的描述，缺省时退回包描述', async () => {
    const dir = await tempDir('omp-plugin-manifest-')
    try {
      const declared = path.join(dir.path, 'declared')
      await mkdir(declared, { recursive: true })
      await writeFile(
        path.join(declared, 'package.json'),
        JSON.stringify({
          name: 'acme-helper',
          version: '1.2.3',
          description: '包描述',
          omp: { description: '清单描述' },
        }),
      )
      expect(await manifestFactsAt(declared)).toEqual({
        name: 'acme-helper',
        version: '1.2.3',
        description: '清单描述',
      })

      const plain = path.join(dir.path, 'plain')
      await mkdir(plain, { recursive: true })
      await writeFile(path.join(plain, 'package.json'), JSON.stringify({ description: '包描述' }))
      expect(await manifestFactsAt(plain)).toEqual({ description: '包描述' })
    } finally {
      await dir.dispose()
    }
  })
})

interface NpmTestReply {
  readonly status?: number
  readonly body: unknown
}

async function serveNpm(
  handler: (text: string) => NpmTestReply,
): Promise<{ readonly base: string; readonly close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = createServer((request, response) => {
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, OPTIONS',
        'access-control-allow-headers': 'accept',
      }
      if (request.method === 'OPTIONS') {
        response.writeHead(204, cors)
        response.end()
        return
      }
      const text = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('text') ?? ''
      const reply = handler(text)
      response.writeHead(reply.status ?? 200, { ...cors, 'content-type': 'application/json' })
      response.end(JSON.stringify(reply.body))
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({
        base: `http://127.0.0.1:${String(port)}`,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

describe('OMP 插件发现', () => {
  test('按关键字查询 npm、合并去重并丢弃不含发现关键字的条目', async () => {
    const requested: string[] = []
    const byKeyword: Record<string, readonly unknown[]> = {
      'keywords:omp-plugin': [
        { package: { name: 'omp-one', version: '1.0.0', description: '插件一', keywords: ['omp-plugin'] } },
        { package: { name: 'omp-two', version: '2.0.0', keywords: ['omp-plugin', 'other'] } },
        { package: { name: 'not-a-plugin', version: '0.1.0', keywords: ['other'] } },
      ],
      'keywords:omp-extension': [
        { package: { name: '@scope/omp-three', version: '3.0.0', description: '插件三', keywords: ['omp-extension'] } },
      ],
      'keywords:omp-package': [
        { package: { name: 'omp-one', version: '1.0.0', description: '插件一', keywords: ['omp-plugin'] } },
        { package: { name: 'omp-four', version: '4.0.0', description: '插件四', keywords: ['omp-package'] } },
      ],
    }
    const npm = await serveNpm((text) => {
      requested.push(text)
      return { body: { objects: byKeyword[text] ?? [] } }
    })
    try {
      const rows = await searchOmpPlugins(npm.base)
      expect(rows).toEqual([
        { id: 'omp-one', name: 'omp-one', version: '1.0.0', description: '插件一' },
        { id: 'omp-two', name: 'omp-two', version: '2.0.0', description: '' },
        { id: '@scope/omp-three', name: 'omp-three', version: '3.0.0', description: '插件三' },
        { id: 'omp-four', name: 'omp-four', version: '4.0.0', description: '插件四' },
      ])
      expect(requested.sort()).toEqual([
        'keywords:oh-my-pi-plugin',
        'keywords:omp-extension',
        'keywords:omp-package',
        'keywords:omp-plugin',
      ])
    } finally {
      await npm.close()
    }
  })

  test('部分关键字查询失败仍返回其它关键字的结果', async () => {
    const npm = await serveNpm((text) => {
      if (text !== 'keywords:omp-plugin') return { status: 503, body: { error: 'unavailable' } }
      return {
        body: {
          objects: [
            { package: { name: 'omp-one', version: '1.0.0', description: '插件一', keywords: ['omp-plugin'] } },
          ],
        },
      }
    })
    try {
      const rows = await searchOmpPlugins(npm.base)
      expect(rows.map((row) => row.id)).toEqual(['omp-one'])
    } finally {
      await npm.close()
    }
  })

  test('全部关键字查询失败时抛错', async () => {
    const npm = await serveNpm(() => ({ status: 503, body: { error: 'unavailable' } }))
    try {
      const error = await searchOmpPlugins(npm.base).catch((caught: unknown) => caught)
      expect(String(error)).toContain('npm registry responded 503')
    } finally {
      await npm.close()
    }
  })
})
