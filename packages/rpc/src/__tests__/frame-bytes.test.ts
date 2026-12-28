import { describe, expect, test } from 'bun:test'
import { encodeFrame, jsonValue, RawJson } from '../frame'
import { FrameByteDecoder } from '../frame-bytes'
import type { NotificationMessage, RpcMessage, SuccessMessage } from '../messages'

const utf8 = new TextEncoder()

function collector(maxFrameBytes?: number) {
  const messages: RpcMessage[] = []
  const strays: string[] = []
  const decoder = new FrameByteDecoder(
    (m) => messages.push(m),
    (t) => strays.push(t),
    maxFrameBytes,
  )
  return { decoder, messages, strays }
}

const note = (params: unknown): RpcMessage => ({ jsonrpc: '2.0', method: 'timeline.ops', params })

describe('FrameByteDecoder（Host 读 Core stdout）', () => {
  test('载荷留成 RawJson：字节与 Core 写出的完全一致，取值才解析', () => {
    const { decoder, messages } = collector()
    const params = { text: '中文\u2028正文 \u001f 与 \\n', n: 1 }
    decoder.push(utf8.encode(encodeFrame(note(params))))
    expect(messages).toHaveLength(1)
    const got = messages[0] as NotificationMessage
    expect(got.method).toBe('timeline.ops')
    expect(got.params).toBeInstanceOf(RawJson)
    expect((got.params as RawJson).text).toBe(JSON.stringify(params))
    expect(jsonValue(got.params)).toEqual(params)
  })

  test('一帧在任意字节处被切开（含多字节 UTF-8 字符中间）都能还原', () => {
    const frame = utf8.encode(encodeFrame({ jsonrpc: '2.0', id: 9, result: { s: '汉字🙂é' } }))
    for (let cut = 1; cut < frame.length; cut++) {
      const { decoder, messages, strays } = collector()
      decoder.push(frame.subarray(0, cut))
      decoder.push(frame.subarray(cut))
      expect(strays).toEqual([])
      expect(messages).toHaveLength(1)
      expect((messages[0] as SuccessMessage).id).toBe(9)
      expect(jsonValue((messages[0] as SuccessMessage).result)).toEqual({ s: '汉字🙂é' })
    }
  })

  test('杂散输出：前缀之前的文本、不带前缀的行交给 onStray；坏信封与非 JSON-RPC 各报一次', () => {
    const { decoder, messages, strays } = collector()
    decoder.push(utf8.encode(`native noise\nabc${encodeFrame(note({ ok: 1 }))}\x1e{oops\x1f{}\n\x1e{"a":1}\x1f{}\n`))
    expect(strays).toEqual(['native noise', 'abc', '[bad frame] {oops\x1f{}', '[not jsonrpc] {"a":1}\x1f{}'])
    expect(messages).toHaveLength(1)
  })

  test('超长帧报一次 [frame overflow] 并丢弃到下一个换行，之后的帧照常', () => {
    const { decoder, messages, strays } = collector(256)
    const huge = utf8.encode(encodeFrame(note({ text: 'z'.repeat(1000) })))
    decoder.push(huge.subarray(0, 100))
    decoder.push(huge.subarray(100, 600))
    decoder.push(huge.subarray(600))
    decoder.push(utf8.encode(encodeFrame(note({ after: 1 }))))
    expect(strays).toHaveLength(1)
    expect(strays[0]?.startsWith('[frame overflow] \x1e{"jsonrpc"')).toBe(true)
    expect(messages.map((m) => jsonValue((m as NotificationMessage).params))).toEqual([{ after: 1 }])
  })

  test('大帧按 64KB 分片推入是线性时间：8MB 与 32MB 的耗时比远小于平方增长', () => {
    const timeFor = (chars: number): number => {
      const frame = utf8.encode(encodeFrame({ jsonrpc: '2.0', id: 1, result: { text: '字'.repeat(chars) } }))
      let got = 0
      const decoder = new FrameByteDecoder(
        () => {
          got += 1
        },
        () => undefined,
      )
      const started = performance.now()
      for (let i = 0; i < frame.length; i += 64 * 1024) decoder.push(frame.subarray(i, i + 64 * 1024))
      const elapsed = performance.now() - started
      expect(got).toBe(1)
      return elapsed
    }
    timeFor(1024 * 1024)
    const small = timeFor(8 * 1024 * 1024)
    const large = timeFor(32 * 1024 * 1024)
    expect(large).toBeLessThan(Math.max(small, 5) * 10)
  })
})
