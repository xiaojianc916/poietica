import { describe, expect, test } from 'bun:test'
import type { Logger } from '../../host/log'
import { NshTransport } from '../nsh-transport'
import { type SliceWritable, StdinWriter } from '../stdin-writer'

function recordingTarget(onWrite?: (call: number) => void): SliceWritable & { readonly chunks: string[] } {
  const chunks: string[] = []
  let calls = 0
  return {
    chunks,
    write(slice: string) {
      calls += 1
      onWrite?.(calls)
      chunks.push(slice)
    },
  }
}

describe('StdinWriter', () => {
  const small = `small-frame${String.fromCharCode(10)}`
  const bigA = 'A'.repeat(256 * 1024 + 17)
  const bigB = 'B'.repeat(256 * 1024 + 29)

  test('两个大帧并发写入 → 各自快照按顺序完整写完，不交错', async () => {
    const target = recordingTarget()
    const writer = new StdinWriter()
    writer.setTarget(target)
    await Promise.all([writer.write(bigA), writer.write(bigB)])
    expect(target.chunks.length).toBe(4)
    expect(target.chunks.join('')).toBe(bigA + bigB)
    expect(target.chunks[0]!.length).toBe(256 * 1024)
    expect(target.chunks[2]!.length).toBe(256 * 1024)
  })

  test('大帧写入期间的小帧排在其后，不插入切片之间', async () => {
    const target = recordingTarget()
    const writer = new StdinWriter()
    writer.setTarget(target)
    await Promise.all([writer.write(bigA), writer.write(small), writer.write(bigB)])
    expect(target.chunks.join('')).toBe(bigA + small + bigB)
    expect(target.chunks.length).toBe(5)
  })

  test('帧中途写失败 → 当前帧与后续帧都拒绝，残缺帧后不再写入任何字节', async () => {
    const chunks: string[] = []
    let calls = 0
    const target: SliceWritable = {
      write(slice: string) {
        calls += 1
        if (calls === 2) throw new Error('disk full')
        chunks.push(slice)
      },
    }
    const writer = new StdinWriter()
    writer.setTarget(target)
    const first = writer.write(bigA)
    const second = writer.write(bigB)
    expect(((await first.catch((error: unknown) => error)) as Error).message).toBe('disk full')
    expect(((await second.catch((error: unknown) => error)) as Error).message).toBe('disk full')
    expect(calls).toBe(2)
    expect(chunks.length).toBe(1)
  })

  test('写失败后更换新目标 → 旧目标排队帧拒绝且不写入新目标，新帧正常写入', async () => {
    const writer = new StdinWriter()
    const oldTarget: SliceWritable = {
      write() {
        throw new Error('old target')
      },
    }
    writer.setTarget(oldTarget)
    const oldFirst = writer.write('old-1')
    const oldSecond = writer.write('old-2')
    const fresh = recordingTarget()
    writer.setTarget(fresh)
    const errors = await Promise.all([
      oldFirst.catch((error: unknown) => error),
      oldSecond.catch((error: unknown) => error),
    ])
    expect(errors.map((error) => (error as Error).message)).toEqual(['core is not running', 'core is not running'])
    await writer.write('new-frame')
    expect(fresh.chunks).toEqual(['new-frame'])
  })

  test('队列繁忙错误按配置重试，成功后同一帧只写一次', async () => {
    let attempts = 0
    const chunks: string[] = []
    const target: SliceWritable = {
      write(slice: string) {
        attempts += 1
        if (attempts <= 2) throw new Error('send queue is full')
        chunks.push(slice)
      },
    }
    const writer = new StdinWriter({ retryDelayMs: 1 })
    writer.setTarget(target)
    await writer.write('payload')
    expect(attempts).toBe(3)
    expect(chunks).toEqual(['payload'])
  })

  test('没有目标时直接拒绝', async () => {
    const writer = new StdinWriter()
    expect(((await writer.write('x').catch((error: unknown) => error)) as Error).message).toBe('core is not running')
  })
})

describe('NshTransport', () => {
  const noop = (): void => undefined
  const log: Logger = {
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    enabled: () => false,
    child: () => log,
  }

  test('完整帧以裸 JSON 行交给写入器，异步写失败触发 onSendError', async () => {
    const frames: string[] = []
    let fail = false
    const writer = {
      write(text: string): Promise<void> {
        frames.push(text)
        return fail ? Promise.reject(new Error('broken pipe')) : Promise.resolve()
      },
    }
    const errors: unknown[] = []
    const transport = new NshTransport(writer, log, (error) => errors.push(error))
    transport.send({ jsonrpc: '2.0', id: 1, method: 'm', params: { a: 1 } })
    expect(frames.length).toBe(1)
    expect(frames[0]!.endsWith(String.fromCharCode(10))).toBe(true)
    expect(JSON.parse(frames[0]!)).toEqual({ jsonrpc: '2.0', id: 1, method: 'm', params: { a: 1 } })

    fail = true
    transport.send({ jsonrpc: '2.0', id: 2, method: 'm', params: {} })
    await Bun.sleep(1)
    expect(errors.length).toBe(1)
  })
})
