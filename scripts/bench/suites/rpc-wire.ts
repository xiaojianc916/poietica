import { encodeFrame, encodeLine, FrameByteDecoder, FrameDecoder, isDecodeFailure, jsonValue } from '@poietica/rpc'
import type { BenchConfig, Scenario } from '../harness'

const PAYLOAD_4K = 'x'.repeat(4 * 1024)
const PAYLOAD_256K = 'y'.repeat(256 * 1024)
const PAYLOAD_512K = 'z'.repeat(512 * 1024)
const PAYLOAD_1M = 'w'.repeat(1024 * 1024)

function sampleOf(config: BenchConfig): number {
  return config.quick ? 3 : 6
}

function responseFrame(payload: string): string {
  return encodeFrame({ jsonrpc: '2.0', id: 17, result: { content: payload } })
}

function requestLine(payload: string): string {
  return encodeLine({ jsonrpc: '2.0', id: 23, method: 'attachments.put', params: { data: payload } })
}

function notificationFrame(payload: string): string {
  return encodeFrame({ jsonrpc: '2.0', method: 'timeline.ops', params: { blob: payload } })
}

function chunksOf(text: string, size: number): Uint8Array[] {
  const bytes = new TextEncoder().encode(text)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < bytes.length; at += size) chunks.push(bytes.subarray(at, at + size))
  return chunks
}

export function rpcWireScenarios(config: BenchConfig): Scenario[] {
  const samples = sampleOf(config)
  const frame4k = responseFrame(PAYLOAD_4K)
  const line512k = requestLine(PAYLOAD_512K)
  const frame256k = notificationFrame(PAYLOAD_256K)
  const frame256kChunks = chunksOf(frame256k, 4096)
  const frame1m = notificationFrame(PAYLOAD_1M)
  const bytes1m = new TextEncoder().encode(frame1m)

  return [
    {
      suite: 'rpc',
      id: 'encode-frame-4k',
      title: '编码 Core→客户端响应帧',
      workload: '4 KiB 字符串载荷',
      unit: '帧',
      iterations: config.quick ? 300 : 1500,
      warmup: 1,
      samples,
      create() {
        return {
          run: () => {
            encodeFrame({ jsonrpc: '2.0', id: 17, result: { content: PAYLOAD_4K } })
            return 1
          },
        }
      },
    },
    {
      suite: 'rpc',
      id: 'decode-frame-4k',
      title: '解码客户端文本帧',
      workload: '4 KiB 响应载荷',
      unit: '帧',
      iterations: config.quick ? 300 : 1500,
      warmup: 1,
      samples,
      create() {
        let count = 0
        const decoder = new FrameDecoder(
          true,
          (message) => {
            count += isDecodeFailure(message) ? 0 : 1
          },
          () => undefined,
        )
        return {
          run: () => {
            const before = count
            decoder.push(frame4k)
            return count - before
          },
        }
      },
    },
    {
      suite: 'rpc',
      id: 'encode-line-512k',
      title: '编码客户端大请求行',
      workload: '512 KiB 载荷',
      unit: '行',
      iterations: config.quick ? 20 : 80,
      warmup: 1,
      samples,
      create() {
        return {
          run: () => {
            encodeLine({ jsonrpc: '2.0', id: 23, method: 'attachments.put', params: { data: PAYLOAD_512K } })
            return 1
          },
        }
      },
    },
    {
      suite: 'rpc',
      id: 'decode-line-512k',
      title: '解码客户端大请求行',
      workload: '512 KiB 请求载荷',
      unit: '行',
      iterations: config.quick ? 20 : 80,
      warmup: 1,
      samples,
      create() {
        let count = 0
        const decoder = new FrameDecoder(
          false,
          (message) => {
            count += isDecodeFailure(message) ? 0 : 1
          },
          () => undefined,
        )
        return {
          run: () => {
            const before = count
            decoder.push(line512k)
            return count - before
          },
        }
      },
    },
    {
      suite: 'rpc',
      id: 'decode-bytes-chunked-256k',
      title: '字节流分块解码 Core 帧',
      workload: '256 KiB 载荷，4 KiB 分块',
      unit: '帧',
      iterations: config.quick ? 20 : 80,
      warmup: 1,
      samples,
      create() {
        let count = 0
        const decoder = new FrameByteDecoder(
          (message) => {
            if (!isDecodeFailure(message)) count += 1
          },
          () => undefined,
        )
        return {
          run: () => {
            const before = count
            for (const chunk of frame256kChunks) decoder.push(chunk)
            return count - before
          },
        }
      },
    },
    {
      suite: 'rpc',
      id: 'decode-bytes-lazy-1m',
      title: '字节帧延迟解析载荷',
      workload: '1 MiB 载荷，只解信封不取载荷',
      unit: '帧',
      iterations: config.quick ? 10 : 40,
      warmup: 1,
      samples,
      create() {
        let count = 0
        const decoder = new FrameByteDecoder(
          (message) => {
            if (!isDecodeFailure(message)) count += 1
          },
          () => undefined,
        )
        return {
          run: () => {
            const before = count
            decoder.push(bytes1m)
            return count - before
          },
        }
      },
    },
    {
      suite: 'rpc',
      id: 'decode-bytes-materialized-1m',
      title: '字节帧物化 1 MiB 载荷',
      workload: '1 MiB 载荷，解码并 JSON.parse',
      unit: '帧',
      iterations: config.quick ? 10 : 30,
      warmup: 1,
      samples,
      create() {
        let parsed = 0
        const decoder = new FrameByteDecoder(
          (message) => {
            if (isDecodeFailure(message)) return
            const value = jsonValue((message as { params?: unknown }).params)
            if (value !== null && typeof value === 'object') parsed += 1
          },
          () => undefined,
        )
        return {
          run: () => {
            const before = parsed
            decoder.push(bytes1m)
            return parsed - before
          },
        }
      },
    },
  ]
}
