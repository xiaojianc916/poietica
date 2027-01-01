import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { decodeMessage, encodeFrame, encodeLine } from '../frame'
import type { RpcMessage } from '../messages'
import { createChildProcessTransport, createStdioTransport } from '../stdio'

const message = (method: string): RpcMessage => ({ jsonrpc: '2.0', method, params: {} })

describe('createStdioTransport（Core 侧）', () => {
  test('send → writeFrame 收到 \\x1e信封\\x1f载荷\\n', () => {
    const input = new PassThrough()
    const frames: string[] = []
    const transport = createStdioTransport({ input, writeFrame: (f) => frames.push(f), onStray: () => {} })
    transport.send(message('a.b'))
    expect(frames[0]).toBe('\x1e{"jsonrpc":"2.0","method":"a.b"}\x1f{}\n')
    expect(decodeMessage(frames[0]!.slice(1, -1))).toEqual(message('a.b'))
  })

  test('stdin 只认裸 JSON 行：桌面写入 encodeLine 的输出能被解出，带前缀会被当成杂散', () => {
    const input = new PassThrough()
    const received: RpcMessage[] = []
    const strays: string[] = []
    const transport = createStdioTransport({
      input,
      writeFrame: () => {},
      onStray: (text) => strays.push(text),
    })
    transport.onMessage((m) => received.push(m))
    input.write(encodeLine(message('a.b')))
    input.write(encodeFrame(message('c.d')))
    input.end()
    expect(received).toEqual([message('a.b')])
    expect(strays).toHaveLength(1)
  })

  test('stdin end() → onClose("stdin closed")', async () => {
    const input = new PassThrough()
    const reasons: string[] = []
    const transport = createStdioTransport({ input, writeFrame: () => {}, onStray: () => {} })
    transport.onClose((r) => reasons.push(r))
    input.end()
    await Bun.sleep(1)
    expect(reasons).toEqual(['stdin closed'])
  })
})

describe('createChildProcessTransport（Host 侧）', () => {
  function fakeChild() {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const written: string[] = []
    const original = stdin.write.bind(stdin)
    stdin.write = ((chunk: string) => {
      written.push(chunk)
      return original(chunk)
    }) as typeof stdin.write
    const child = Object.assign(new EventEmitter(), { stdin, stdout })
    return { child, written, stdout }
  }

  test('send 写入 stdin 的是不带前缀的行', () => {
    const { child, written } = fakeChild()
    const transport = createChildProcessTransport(child, { onStray: () => {} })
    transport.send(message('a.b'))
    expect(written[0]?.startsWith('\x1e')).toBe(false)
    expect(JSON.parse(written[0]!.trim())).toEqual(message('a.b'))
  })

  test('stdout 推入杂散文本进 onStray；带前缀的帧正常解出', async () => {
    const { child, stdout } = fakeChild()
    const strays: string[] = []
    const received: RpcMessage[] = []
    const transport = createChildProcessTransport(child, { onStray: (t) => strays.push(t) })
    transport.onMessage((m) => received.push(m))
    stdout.write('noise from native\n')
    stdout.write(`\x1e${JSON.stringify(message('a.b'))}\n`)
    await Bun.sleep(1)
    expect(strays).toEqual(['noise from native'])
    expect(received).toEqual([message('a.b')])
  })

  test('close 结束 stdin、记录关闭原因；stdin error 不抛出；关闭后 exit 不改写原因', async () => {
    const { child, stdout } = fakeChild()
    const reasons: string[] = []
    const transport = createChildProcessTransport(child, { onStray: () => {} })
    transport.onClose((r) => reasons.push(r))
    let ended = false
    child.stdin.on('finish', () => {
      ended = true
    })
    expect(() => child.stdin.emit('error', new Error('EPIPE'))).not.toThrow()
    transport.close('bye')
    await Bun.sleep(1)
    expect(ended).toBe(true)
    expect(reasons).toEqual(['bye'])
    child.emit('exit', 0, null)
    expect(reasons).toEqual(['bye'])
    stdout.end()
  })
})
