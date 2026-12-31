import { describe, expect, test } from 'bun:test'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { Router, RpcPeer } from '@poietica/rpc'
import { defineContract, defineErrors, defineMethod, defineNotification } from '@poietica/rpc/contract'
import { transportPair } from '@poietica/rpc/testing'
import { createTestLogger } from '@poietica/testing/core'
import { z } from 'zod'
import { createCoreRpcBinding } from '../rpc-binding'

const c = defineContract({
  id: 'alpha',
  namespaces: ['alpha'],
  methods: [
    defineMethod({
      name: 'alpha.echo',
      owner: 'core',
      params: z.object({ v: z.string() }),
      result: z.object({ v: z.string() }),
      description: 'echo',
    }),
    defineMethod({
      name: 'alpha.hostOnly',
      owner: 'host',
      params: z.object({}),
      result: z.object({}),
      description: 'host 的方法',
    }),
  ],
  notifications: [
    defineNotification({ name: 'alpha.ping', owner: 'core', params: z.object({ n: z.number() }), description: 'ping' }),
    defineNotification({ name: 'alpha.hostPing', owner: 'host', params: z.object({}), description: 'host 通知' }),
  ],
  errors: defineErrors('alpha', {}),
})

function deps() {
  const router = new Router()
  const [a, b] = transportPair()
  const peer = new RpcPeer({ name: 'core', transport: a, logger: createTestLogger() })
  const other = new RpcPeer({ name: 'host', transport: b, logger: createTestLogger() })
  return { router, peer, other }
}

describe('createCoreRpcBinding', () => {
  test('handle 非本契约的 core 方法 → kernel.unhandled_method', () => {
    const d = deps()
    const binding = createCoreRpcBinding(c, { moduleId: 'alpha', router: d.router, peer: () => d.peer, strict: true })
    expect(() => binding.handle('alpha.hostOnly', () => ({}))).toThrow(AppError)
    try {
      binding.handle('alpha.hostOnly', () => ({}))
    } catch (e) {
      expect((e as AppError).code).toBe(SystemErrorCode.unhandledMethod)
    }
    d.peer.dispose()
    d.other.dispose()
  })

  test('emit 非本契约的 core 通知 → kernel.unhandled_method', () => {
    const d = deps()
    const binding = createCoreRpcBinding(c, { moduleId: 'alpha', router: d.router, peer: () => d.peer, strict: true })
    let caught: unknown
    try {
      binding.emit('alpha.hostPing', {})
    } catch (e) {
      caught = e
    }
    expect((caught as AppError | undefined)?.code).toBe(SystemErrorCode.unhandledMethod)
    d.peer.dispose()
    d.other.dispose()
  })

  test('strict 下 emit 的参数不符合契约 → kernel.internal', () => {
    const d = deps()
    const binding = createCoreRpcBinding(c, { moduleId: 'alpha', router: d.router, peer: () => d.peer, strict: true })
    let caught: unknown
    try {
      binding.emit('alpha.ping', { n: 'x' } as never)
    } catch (e) {
      caught = e
    }
    expect((caught as AppError | undefined)?.code).toBe(SystemErrorCode.internal)
    d.peer.dispose()
    d.other.dispose()
  })

  test('strict 下 handle 的返回值不符合契约 → kernel.internal', async () => {
    const d = deps()
    const binding = createCoreRpcBinding(c, { moduleId: 'alpha', router: d.router, peer: () => d.peer, strict: true })
    binding.handle('alpha.echo', () => ({ v: 1 }) as never)
    await expect(
      d.router.handle('alpha.echo', { v: 'a' }, { id: 1, signal: new AbortController().signal, meta: undefined }),
    ).rejects.toThrow(/不符合契约/)
    d.peer.dispose()
    d.other.dispose()
  })
})
