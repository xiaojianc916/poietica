import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { appContract } from '@poietica/api'
import { createCoreKernel, sortModules } from '@poietica/core-kernel'
import { RpcPeer } from '@poietica/rpc'
import { transportPair } from '@poietica/rpc/testing'
import { dataLayout } from '@poietica/runtime/layout'
import { createTestLogger, fakeClock, tempDir } from '@poietica/testing/core'
import { createFakeEngine } from '@poietica/testing/runtime'
import { coreModules } from '../composition/modules'

describe('Core 装配（显式清单 + 真实模块）', () => {
  test('启动顺序由 dependsOn 唯一决定', () => {
    expect(sortModules(coreModules).map((module) => module.id)).toEqual([
      'settings',
      'preferences',
      'platform',
      'python',
      'workspaces',
      'files',
      'checkpoints',
      'models',
      'agent-settings',
      'journal',
      'policy',
      'attachments',
      'threads',
      'runs',
      'timeline',
      'conversation',
      'usage',
      'audit',
      'automations',
      'browser',
      'extensions',
      'intelligent-ui',
      'review',
    ])
  })

  test('真实装配能启动到 core.ready', async () => {
    const dir = await tempDir('core-assembly-')
    const [coreSide, hostSide] = transportPair()
    const log = createTestLogger()
    const host = new RpcPeer({
      name: 'test-host',
      transport: hostSide,
      logger: createTestLogger(),
      onRequest: async (method) => {
        if (method === 'secrets.lease') return { entries: {} }
        throw new Error(`测试未提供 Host 方法 ${method} 的应答`)
      },
    })
    const kernel = createCoreKernel({
      modules: coreModules,
      engine: createFakeEngine({ clock: fakeClock() }),
      databaseFile: join(dir.path, 'core.db'),
      layout: dataLayout(dir.path),
      logger: log,
      clock: fakeClock(),
      transport: coreSide,
      appContract,
      protocolVersion: 0,
      coreVersion: 'test',
      engineVersion: 'test',
      strict: true,
      runtime: { setLogLevel: () => undefined },
    })
    await kernel.start()
    expect(log.at('error')).toEqual([])
    await kernel.shutdown('test')
    host.dispose()
    await dir.dispose()
  }, 30_000)
})
