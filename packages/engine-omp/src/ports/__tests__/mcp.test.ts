import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { AppError, noopLogger } from '@poietica/foundation'
import { testLayout } from '../../__tests__/omp-home'
import type { OmpMcpManager } from '../../omp-context'
import { OmpMcpPort } from '../mcp'

const configFile = path.join(testLayout.ompAgentDir, 'mcp.json')

afterEach(() => {
  rmSync(configFile, { force: true })
})

function makePort(managers: OmpMcpManager[] = [], onConfigChanged?: () => void): OmpMcpPort {
  return new OmpMcpPort({
    ompAgentDir: testLayout.ompAgentDir,
    managers: () => managers,
    logger: noopLogger,
    ...(onConfigChanged === undefined ? {} : { onConfigChanged }),
  })
}

function seed(config: unknown): void {
  writeFileSync(configFile, JSON.stringify(config), 'utf8')
}

function readConfig(): { mcpServers?: Record<string, Record<string, unknown>>; disabledServers?: string[] } {
  return JSON.parse(readFileSync(configFile, 'utf8')) as {
    mcpServers?: Record<string, Record<string, unknown>>
    disabledServers?: string[]
  }
}

describe('McpPort', () => {
  test('upsert 走 omp 的 config-writer，写进 <ompAgentDir>/mcp.json', async () => {
    const port = makePort()
    await port.upsert({
      name: 'demo',
      transport: 'stdio',
      enabled: true,
      config: { command: 'node', args: ['server.js'], timeout: 0 },
    })
    const written = readConfig()
    expect(written.mcpServers?.demo?.command).toBe('node')
    expect(written.mcpServers?.demo?.args).toEqual(['server.js'])
    expect(written.mcpServers?.demo?.timeout).toBe(0)
  })

  test('enabled=false 落到 disabledServers；list 的 enabled 跟着变', async () => {
    seed({ mcpServers: { demo: { type: 'stdio', command: 'node' } } })
    const port = makePort()
    const before = (await port.list()).find((row) => row.name === 'demo')
    expect(before?.enabled).toBe(true)
    expect(before?.transport).toBe('stdio')
    await port.upsert({ name: 'demo', transport: 'stdio', enabled: false, config: { command: 'node' } })
    expect(readConfig().disabledServers).toContain('demo')
    const after = (await port.list()).find((row) => row.name === 'demo')
    expect(after?.enabled).toBe(false)
  })

  test('upsert 认得 http / sse 两种传输', async () => {
    const port = makePort()
    await port.upsert({ name: 'remote', transport: 'http', enabled: true, config: { url: 'https://mcp.test' } })
    await port.upsert({
      name: 'remote-sse',
      transport: 'sse',
      enabled: true,
      config: { url: 'https://mcp.test/sse' },
    })
    const rows = await port.list()
    expect(rows.find((row) => row.name === 'remote')).toMatchObject({ transport: 'http', enabled: true })
    expect(rows.find((row) => row.name === 'remote-sse')).toMatchObject({ transport: 'sse', enabled: true })
  })

  test('名称不合法：写盘前拦下，kernel.invalid_params，文件未生成', async () => {
    const port = makePort()
    await expect(
      port.upsert({ name: 'foo/bar', transport: 'stdio', enabled: true, config: { command: 'node' } }),
    ).rejects.toMatchObject({ code: 'kernel.invalid_params' })
    expect(() => readConfig()).toThrow()
  })

  test('remove 删掉配置文件里的那一台；删不存在的如实报错', async () => {
    seed({ mcpServers: { demo: { type: 'stdio', command: 'node' } } })
    const port = makePort()
    await port.remove('demo')
    expect(readConfig().mcpServers?.demo).toBeUndefined()
    await expect(port.remove('demo')).rejects.toBeInstanceOf(AppError)
  })

  test('status 从各工作区的共享 manager 汇总，disconnected 映射成 failed', async () => {
    const manager: OmpMcpManager = {
      getAllServerNames: () => ['alpha', 'beta'],
      getConnectionStatus: (name) => (name === 'alpha' ? 'connected' : 'disconnected'),
      getConnection: (name) => (name === 'alpha' ? { tools: [1, 2, 3] } : undefined),
    }
    const port = makePort([manager])
    expect(await port.status()).toEqual([
      { name: 'alpha', state: 'connected', toolCount: 3, error: null },
      { name: 'beta', state: 'failed', toolCount: 0, error: null },
    ])
  })

  test('同名服务器在多个工作区里：先报的那一份（当前工作区在前）', async () => {
    const current: OmpMcpManager = {
      getAllServerNames: () => ['alpha'],
      getConnectionStatus: () => 'connected',
    }
    const retired: OmpMcpManager = {
      getAllServerNames: () => ['alpha', 'beta'],
      getConnectionStatus: () => 'connecting',
    }
    const rows = await makePort([current, retired]).status()
    expect(rows.map((row) => [row.name, row.state])).toEqual([
      ['alpha', 'connected'],
      ['beta', 'connecting'],
    ])
  })

  test('upsert / remove 写完之后通知配置变了', async () => {
    let changed = 0
    const port = makePort([], () => {
      changed++
    })
    await port.upsert({ name: 'demo', transport: 'stdio', enabled: true, config: { command: 'node' } })
    expect(changed).toBe(1)
    await port.remove('demo')
    expect(changed).toBe(2)
    await expect(
      port.upsert({ name: 'foo/bar', transport: 'stdio', enabled: true, config: { command: 'node' } }),
    ).rejects.toMatchObject({ code: 'kernel.invalid_params' })
    expect(changed).toBe(2)
  })

  test('没有工作区就没有状态；onDidChangeStatus 在 refreshStatus 后 fire', async () => {
    const port = makePort()
    let fired: unknown = 'never'
    const sub = port.onDidChangeStatus((rows) => {
      fired = rows
    })
    expect(await port.status()).toEqual([])
    port.refreshStatus()
    await Bun.sleep(0)
    expect(fired).toEqual([])
    sub.dispose()
  })
})
