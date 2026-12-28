import { describe, expect, test } from 'bun:test'
import { AppError, Emitter, type Logger, noopLogger } from '@poietica/foundation'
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

function debugLogger(): { logger: Logger; records: Array<{ msg: string; data: Record<string, unknown> }> } {
  const records: Array<{ msg: string; data: Record<string, unknown> }> = []
  const logger: Logger = {
    ...noopLogger,
    debug: (msg, data) => {
      records.push({ msg, data: data ?? {} })
    },
    enabled: () => true,
    child: () => logger,
  }
  return { logger, records }
}

describe('RpcPeer', () => {
  test('请求 / 应答', async () => {
    const { a, b } = pair()
    const server = new RpcPeer({ name: 'b', transport: b, logger: noopLogger, onRequest: async () => ({ ok: 1 }) })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    expect(await client.request('x.y', {})).toEqual({ ok: 1 })
    client.dispose()
    server.dispose()
  })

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

  test('handler 返回 undefined → 调用方得到 null', async () => {
    const { a, b } = pair()
    const server = new RpcPeer({ name: 'b', transport: b, logger: noopLogger, onRequest: async () => undefined })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    expect(await client.request('x.y', {})).toBeNull()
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

  test('meta 原样到达对端的 ctx.meta', async () => {
    const { a, b } = pair()
    let seen: unknown
    const server = new RpcPeer({
      name: 'b',
      transport: b,
      logger: noopLogger,
      onRequest: async (_m, _p, ctx) => {
        seen = ctx.meta
        return null
      },
    })
    const client = new RpcPeer({ name: 'a', transport: a, logger: noopLogger })
    await client.request('x.y', {}, { meta: { traceId: 't1', origin: 'ui' } })
    expect(seen).toEqual({ traceId: 't1', origin: 'ui' })
    client.dispose()
    server.dispose()
  })

  test('debug 帧只记元数据；tracePayloads 才带原始 params', async () => {
    const { a, b } = pair()
    const { logger, records } = debugLogger()
    const server = new RpcPeer({ name: 'b', transport: b, logger: noopLogger, onRequest: async () => ({ ok: 1 }) })
    const client = new RpcPeer({ name: 'a', transport: a, logger })
    await client.request('x.y', { secret: 'payload' })
    const frame = records.find(
      (r) =>
        (r.data as Record<string, unknown> | undefined)?.event === 'rpc.frame' &&
        (r.data as Record<string, unknown>).dir === 'out' &&
        (r.data as Record<string, unknown>).kind === 'request',
    )
    expect(frame?.data).toMatchObject({ method: 'x.y' })
    expect(frame?.data).not.toHaveProperty('params')
    expect(records.some((r) => (r.data as Record<string, unknown> | undefined)?.event === 'rpc.completed')).toBe(true)
    client.dispose()
    server.dispose()

    const traced = pair()
    const { logger: tracedLogger, records: tracedRecords } = debugLogger()
    const tracedServer = new RpcPeer({
      name: 'b',
      transport: traced.b,
      logger: noopLogger,
      onRequest: async () => null,
    })
    const tracedClient = new RpcPeer({
      name: 'a',
      transport: traced.a,
      logger: tracedLogger,
      tracePayloads: true,
    })
    await tracedClient.request('x.y', { secret: 'payload' })
    const tracedFrame = tracedRecords.find(
      (r) =>
        (r.data as Record<string, unknown> | undefined)?.event === 'rpc.frame' &&
        (r.data as Record<string, unknown>).dir === 'out' &&
        (r.data as Record<string, unknown>).kind === 'request',
    )
    expect(tracedFrame?.data.params).toEqual({ secret: 'payload' })
    tracedClient.dispose()
    tracedServer.dispose()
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
