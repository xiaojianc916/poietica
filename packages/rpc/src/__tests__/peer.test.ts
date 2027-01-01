import { describe, expect, test } from 'bun:test'
import { AppError, Emitter, type Logger, noopLogger, SystemErrorCode } from '@poietica/foundation'
import { RawJson } from '../frame'
import { CANCEL_METHOD, type RpcMessage } from '../messages'
import { RpcPeer } from '../peer'
import { transportPair } from '../testing'
import type { Transport } from '../transport'

function recordingPair(): { a: Transport; b: Transport; sentA: RpcMessage[]; sentB: RpcMessage[] } {
  const [rawA, rawB] = transportPair()
  const sentA: RpcMessage[] = []
  const sentB: RpcMessage[] = []
  const tap = (transport: Transport, sink: RpcMessage[]): Transport => ({
    send: (message) => {
      sink.push(structuredClone(message) as RpcMessage)
      transport.send(message)
    },
    onMessage: (listener) => transport.onMessage(listener),
    onClose: (listener) => transport.onClose(listener),
    close: (reason) => transport.close(reason),
  })
  return { a: tap(rawA, sentA), b: tap(rawB, sentB), sentA, sentB }
}

const pair = recordingPair

function recordingLogger(): { logger: Logger; warnings: string[] } {
  const warnings: string[] = []
  return {
    warnings,
    logger: {
      ...noopLogger,
      warn: (msg: string) => {
        warnings.push(msg)
      },
      child: () => noopLogger,
    } as Logger,
  }
}

describe('RpcPeer', () => {
  test('handler 抛 AppError → 调用方收到同样的 code、message、data', async () => {
    const { a, b } = pair()
    const server = new RpcPeer({
      name: 'b',
      transport: b,
      logger: noopLogger,
      onRequest: () => {
        throw new AppError('x.y', 'm', { a: 1 })
      },
    })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    const error = await client.request('x.y', {}).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).code).toBe('x.y')
    expect((error as AppError).message).toBe('m')
    expect((error as AppError).data).toEqual({ a: 1 })
    client.dispose()
    server.dispose()
  })

  test('未提供 onRequest → kernel.method_not_found', async () => {
    const { a, b } = pair()
    const server = new RpcPeer({ name: 'b', transport: b, logger: noopLogger })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    const error = await client.request('x.y', {}).catch((e: unknown) => e)
    expect((error as AppError).code).toBe('kernel.method_not_found')
    client.dispose()
    server.dispose()
  })

  test('超时 → kernel.timeout，对端收到 $/cancelRequest 且 handler 的 signal.aborted 为 true', async () => {
    const { a, b, sentA } = pair()
    let aborted = false
    let seen = false
    const server = new RpcPeer({
      name: 'b',
      transport: b,
      logger: noopLogger,
      onRequest: (_method, _params, ctx) =>
        new Promise((resolve) => {
          seen = true
          ctx.signal.addEventListener('abort', () => {
            aborted = true
            resolve(null)
          })
        }),
    })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    const error = await client.request('slow.method', {}, { timeoutMs: 20 }).catch((e: unknown) => e)
    expect((error as AppError).code).toBe('kernel.timeout')
    await Bun.sleep(20)
    expect(seen).toBe(true)
    expect(aborted).toBe(true)
    expect(sentA.some((m) => 'method' in m && m.method === CANCEL_METHOD)).toBe(true)
    client.dispose()
    server.dispose()
  })

  test('调用方 abort → kernel.cancelled', async () => {
    const { a, b } = pair()
    const server = new RpcPeer({
      name: 'b',
      transport: b,
      logger: noopLogger,
      onRequest: () => new Promise(() => {}),
    })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    const ac = new AbortController()
    const pending = client.request('slow.method', {}, { signal: ac.signal })
    ac.abort()
    const error = await pending.catch((e: unknown) => e)
    expect((error as AppError).code).toBe('kernel.cancelled')
    client.dispose()
    server.dispose()
  })

  test('传输关闭 → 挂起请求以 kernel.core_unavailable 失败；之后 request 立即失败、notify 无效果', async () => {
    const { a, b } = pair()
    const server = new RpcPeer({
      name: 'b',
      transport: b,
      logger: noopLogger,
      onRequest: () => new Promise(() => {}),
    })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    const pending = client.request('slow.method', {})
    server.dispose()
    a.close('gone')
    const error = await pending.catch((e: unknown) => e)
    expect((error as AppError).code).toBe('kernel.core_unavailable')
    const immediate = await client.request('x.y', {}).catch((e: unknown) => e)
    expect((immediate as AppError).code).toBe('kernel.core_unavailable')
    expect(() => client.notify('x.y', {})).not.toThrow()
  })

  test('通知 handler 抛错 → 记一条 warn 日志，后续消息仍正常', async () => {
    const { a, b } = pair()
    const { logger, warnings } = recordingLogger()
    const received: string[] = []
    const server = new RpcPeer({
      name: 'b',
      transport: b,
      logger,
      onRequest: async () => 'ok',
      onNotification: (method) => {
        received.push(method)
        throw new Error('boom')
      },
    })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    client.notify('n.one', {})
    await Bun.sleep(1)
    expect(warnings.length).toBe(1)
    expect(await client.request('x.y', {})).toBe('ok')
    client.notify('n.two', {})
    await Bun.sleep(1)
    expect(received).toEqual(['n.one', 'n.two'])
    client.dispose()
    server.dispose()
  })

  function failingPair(shouldFail: (side: 'a' | 'b', message: RpcMessage) => boolean): {
    a: Transport
    b: Transport
    closed: string[]
  } {
    const [rawA, rawB] = transportPair()
    const closed: string[] = []
    const wrap = (side: 'a' | 'b', raw: Transport): Transport => ({
      send: (message) => {
        if (shouldFail(side, message)) throw new Error('simulated transport write failure')
        raw.send(message)
      },
      onMessage: (listener) => raw.onMessage(listener),
      onClose: (listener) => raw.onClose(listener),
      close: (reason) => {
        closed.push(`${side}:${reason}`)
        raw.close(reason)
      },
    })
    return { a: wrap('a', rawA), b: wrap('b', rawB), closed }
  }

  test('取消通知发送失败 → 调用方仍收到 kernel.cancelled，传输按写失败关闭', async () => {
    const { a, b, closed } = failingPair(
      (side, message) => side === 'a' && 'method' in message && message.method === CANCEL_METHOD,
    )
    const server = new RpcPeer({
      name: 'b',
      transport: b,
      logger: noopLogger,
      onRequest: () => new Promise(() => {}),
    })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    const ac = new AbortController()
    const pending = client.request('slow.method', {}, { signal: ac.signal, timeoutMs: 0 })
    const outcome = pending.catch((error: unknown) => error)
    ac.abort()
    const error = await outcome
    expect((error as AppError).code).toBe(SystemErrorCode.cancelled)
    expect(closed.some((entry) => entry.startsWith('a:send failed:'))).toBe(true)
    server.dispose()
    client.dispose()
  })

  test('超时通知发送失败 → 调用方仍收到 kernel.timeout，不抛出未捕获异常', async () => {
    const { a, b, closed } = failingPair(
      (side, message) => side === 'a' && 'method' in message && message.method === CANCEL_METHOD,
    )
    const server = new RpcPeer({
      name: 'b',
      transport: b,
      logger: noopLogger,
      onRequest: () => new Promise(() => {}),
    })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    const error = await client.request('slow.method', {}, { timeoutMs: 20 }).catch((e: unknown) => e)
    expect((error as AppError).code).toBe(SystemErrorCode.timeout)
    expect(closed.some((entry) => entry.startsWith('a:send failed:'))).toBe(true)
    server.dispose()
    client.dispose()
  })

  test('请求初次发送失败 → 以 kernel.io 错误拒绝，清理 pending 并关闭连接', async () => {
    const { a, b, closed } = failingPair((side) => side === 'a')
    const server = new RpcPeer({ name: 'b', transport: b, logger: noopLogger, onRequest: async () => null })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    const error = await client.request('x.y', {}, { timeoutMs: 30 }).catch((e: unknown) => e)
    expect((error as AppError).code).toBe(SystemErrorCode.io)
    const next = await client.request('x.y', {}).catch((e: unknown) => e)
    expect((next as AppError).code).toBe(SystemErrorCode.coreUnavailable)
    await Bun.sleep(60)
    expect(closed.filter((entry) => entry.startsWith('a:')).length).toBe(1)
    server.dispose()
    client.dispose()
  })

  test('成功响应发送失败 → 只尝试写一次，不再写错误响应，无未处理拒绝', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const sent: RpcMessage[] = []
      const closes: string[] = []
      const inbound = new Emitter<RpcMessage>()
      const transport: Transport = {
        send: (message) => {
          sent.push(message)
          throw new Error('simulated transport write failure')
        },
        onMessage: (listener) => inbound.event(listener),
        onClose: () => ({ dispose: () => undefined }),
        close: (reason) => {
          closes.push(reason)
        },
      }
      const server = new RpcPeer({ name: 'b', transport, logger: noopLogger, onRequest: async () => 'ok' })
      inbound.fire({ jsonrpc: '2.0', id: 7, method: 'x.y', params: {} })
      await Bun.sleep(20)
      expect(sent).toHaveLength(1)
      expect(closes).toEqual(['send failed: simulated transport write failure'])
      expect(unhandled).toEqual([])
      server.dispose()
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  test('错误响应发送失败 → 只尝试写一次，无未处理拒绝且 peer 关闭', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const sent: RpcMessage[] = []
      const closes: string[] = []
      const inbound = new Emitter<RpcMessage>()
      const transport: Transport = {
        send: (message) => {
          sent.push(message)
          throw new Error('simulated transport write failure')
        },
        onMessage: (listener) => inbound.event(listener),
        onClose: () => ({ dispose: () => undefined }),
        close: (reason) => {
          closes.push(reason)
        },
      }
      const server = new RpcPeer({
        name: 'b',
        transport,
        logger: noopLogger,
        onRequest: async () => {
          throw new Error('handler failed')
        },
      })
      inbound.fire({ jsonrpc: '2.0', id: 8, method: 'x.y', params: {} })
      await Bun.sleep(20)
      expect(sent).toHaveLength(1)
      expect(closes).toEqual(['send failed: simulated transport write failure'])
      expect(unhandled).toEqual([])
      server.dispose()
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  test('$/cancelRequest 的 params 是 RawJson（Host 收 Core 的取消）也能取消对应的入站请求', async () => {
    const inbound = new Emitter<RpcMessage>()
    const sent: RpcMessage[] = []
    const transport: Transport = {
      send: (m) => sent.push(m),
      onMessage: (l) => inbound.event(l),
      onClose: () => ({ dispose: () => undefined }),
      close: () => undefined,
    }
    let aborted = false
    const peer = new RpcPeer({
      name: 'host→core',
      transport,
      logger: noopLogger,
      onRequest: (_m, _p, ctx) =>
        new Promise((resolve) => {
          ctx.signal.addEventListener('abort', () => {
            aborted = true
            resolve(null)
          })
        }),
    })
    inbound.fire({ jsonrpc: '2.0', id: 5, method: 'platform.slow', params: new RawJson('{}') })
    inbound.fire({ jsonrpc: '2.0', method: CANCEL_METHOD, params: new RawJson('{"id":5}') })
    await Bun.sleep(1)
    expect(aborted).toBe(true)
    peer.dispose()
  })
})
