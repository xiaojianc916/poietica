import { describe, expect, test } from 'bun:test'
import {
  decodeMessage,
  encodeFrame,
  encodeLine,
  encodeMessage,
  FRAME_PREFIX,
  FrameDecoder,
  isDecodeFailure,
  RawJson,
} from '../frame'
import type { RpcMessage } from '../messages'

function collector(requirePrefix: boolean) {
  const messages: RpcMessage[] = []
  const strays: string[] = []
  const decoder = new FrameDecoder(
    requirePrefix,
    (m) => messages.push(m),
    (t) => strays.push(t),
  )
  return { decoder, messages, strays }
}

const message = (id: number): RpcMessage => ({
  jsonrpc: '2.0',
  id,
  method: 'a.b',
  params: {},
})

describe('FrameDecoder', () => {
  test('一条消息被拆成 3 个 chunk 推入 → 解出 1 条', () => {
    const { decoder, messages } = collector(true)
    const frame = encodeFrame(message(1))
    decoder.push(frame.slice(0, 5))
    decoder.push(frame.slice(5, 11))
    decoder.push(frame.slice(11))
    expect(messages.length).toBe(1)
    expect(messages[0]).toEqual(message(1))
  })

  test('requirePrefix：无前缀的行进 onStray；前缀之前的内容也进 onStray', () => {
    const { decoder, messages, strays } = collector(true)
    decoder.push('hello from native\n')
    expect(messages.length).toBe(0)
    expect(strays).toEqual(['hello from native'])
    decoder.push(`abc${FRAME_PREFIX}${JSON.stringify(message(4))}\n`)
    expect(messages.length).toBe(1)
    expect(strays[1]).toBe('abc')
  })

  test('超长帧：一条 [frame overflow]，超长帧的尾巴不会变成第二条 stray，下一帧照常解出', () => {
    const messages: RpcMessage[] = []
    const strays: string[] = []
    const decoder = new FrameDecoder(
      true,
      (m) => messages.push(m),
      (t) => strays.push(t),
      64,
    )
    const huge = encodeFrame({
      jsonrpc: '2.0',
      method: 'a.b',
      params: { text: 'z'.repeat(500) },
    })
    for (let i = 0; i < huge.length; i += 16) decoder.push(huge.slice(i, i + 16))
    decoder.push(encodeFrame(message(5)))
    expect(strays.length).toBe(1)
    expect(strays[0]?.startsWith('[frame overflow]')).toBe(true)
    expect(messages).toEqual([message(5)])
  })
})

describe('拆信封的线上形态（P6）', () => {
  const samples: RpcMessage[] = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'a.b',
      params: { s: '中文\u001f\u2028' },
      meta: { traceId: 't', origin: 'ui' },
    },
    { jsonrpc: '2.0', method: 'a.tick', params: [1, 2] },
    { jsonrpc: '2.0', method: 'a.bare', params: undefined },
    { jsonrpc: '2.0', id: 2, result: null },
    {
      jsonrpc: '2.0',
      id: 3,
      error: {
        code: -32000,
        message: '炸了',
        data: { code: 'x.y', message: '炸了' },
      },
    },
  ]

  test('encodeMessage → decodeMessage 往返不变；有载荷时信封与载荷以第一个 \\x1f 分开', () => {
    for (const m of samples) expect(decodeMessage(encodeMessage(m))).toEqual(m)
    expect(encodeMessage(samples[1]!)).toBe('{"jsonrpc":"2.0","method":"a.tick"}\x1f[1,2]')
    expect(encodeMessage(samples[2]!)).toBe('{"jsonrpc":"2.0","method":"a.bare"}')
  })

  test('decodeMessage 也认没有载荷的完整 JSON-RPC 消息；坏的与非 JSON-RPC 的分别报告', () => {
    for (const m of samples) expect(decodeMessage(JSON.stringify(m))).toEqual(m)
    expect(decodeMessage('{oops')).toMatchObject({ failure: 'bad' })
    expect(decodeMessage('{"a":1}\x1f{}')).toMatchObject({
      failure: 'not-jsonrpc',
    })
    expect(decodeMessage('[1]')).toMatchObject({ failure: 'not-jsonrpc' })
    expect(isDecodeFailure(decodeMessage('{"jsonrpc":"2.0","method":"m","failure":"bad"}'))).toBe(false)
  })

  test('encodeLine（Host → Core）是一整条 JSON；误带 RawJson 载荷时序列化的是值（toJSON 兜底）', () => {
    expect(encodeLine(samples[0]!)).toBe(`${JSON.stringify(samples[0])}\n`)
    const raw = new RawJson('{"v":1}')
    expect(encodeLine({ jsonrpc: '2.0', method: 'a.b', params: raw })).toBe(
      '{"jsonrpc":"2.0","method":"a.b","params":{"v":1}}\n',
    )
  })
})
