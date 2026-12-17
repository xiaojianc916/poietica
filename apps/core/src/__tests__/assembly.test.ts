import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { createCoreKernel } from '@poietica/core-kernel'
import { appContract } from '@poietica/protocol'
import { RpcPeer } from '@poietica/rpc'
import { transportPair } from '@poietica/rpc/testing'
import { dataLayout } from '@poietica/runtime-layout'
import { createFakeEngine } from '@poietica/runtime-protocol-testkit'
import { createTestLogger, fakeClock, tempDir } from '@poietica/test-kit'
import { coreModules, featureDescriptors, retiredCoreModules } from '../modules'

describe('Core 装配清单（真实模块 + 真实描述符）', () => {
  test('每个模块都有描述符，级别与依赖方向自洽', () => {
    const byId = new Map<string, { readonly tier: number }>(
      Object.values(featureDescriptors).map((descriptor) => [descriptor.id, descriptor]),
    )
    expect(byId.size).toBe(coreModules.length)
    for (const module of coreModules) {
      const descriptor = byId.get(module.id)
      expect({ id: module.id, described: descriptor !== undefined }).toEqual({ id: module.id, described: true })
      for (const dependency of module.dependsOn ?? []) {
        const upstream = byId.get(dependency)
        if (upstream === undefined) continue
        expect({
          module: module.id,
          dependency,
          ok: upstream.tier < (descriptor?.tier ?? 0),
        }).toEqual({ module: module.id, dependency, ok: true })
      }
    }
  })

  test('真实装配能启动到 core.ready（依赖顺序与描述符一致）', async () => {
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
      moduleDescriptors: Object.values(featureDescriptors),
      retiredModules: retiredCoreModules,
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
