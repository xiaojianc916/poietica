import { errorMessageOf } from '@poietica/foundation'
import { encodeFrame, encodeLine, FrameDecoder } from './frame'
import { FrameByteDecoder } from './frame-bytes'
import type { Transport } from './transport'
import { TransportCore } from './transport-core'

export interface TextReadable {
  setEncoding(encoding: 'utf8'): unknown
  on(event: 'data', listener: (chunk: string) => void): unknown
  on(event: 'end', listener: () => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}

export interface TextWritable {
  write(chunk: string): unknown
  end(): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}

export interface ByteReadable {
  on(event: 'data', listener: (chunk: Uint8Array | string) => void): unknown
}

export interface ChildProcessLike {
  readonly stdin: TextWritable | null
  readonly stdout: ByteReadable | null
  once(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown
}

export function createStdioTransport(o: {
  readonly input: TextReadable
  readonly writeFrame: (frame: string) => void
  readonly onStray: (text: string) => void
}): Transport {
  const core = new TransportCore()
  const decoder = new FrameDecoder(false, (m) => core.deliver(m), o.onStray)
  o.input.setEncoding('utf8')
  o.input.on('data', (chunk) => decoder.push(chunk))
  o.input.on('end', () => core.markClosed('stdin closed'))
  o.input.on('error', (error) => core.markClosed(`stdin error: ${error.message}`))
  return {
    send(message) {
      if (core.closed) return
      try {
        o.writeFrame(encodeFrame(message))
      } catch (error) {
        core.markClosed(`send failed: ${errorMessageOf(error)}`)
      }
    },
    onMessage: (listener) => core.onMessage(listener),
    onClose: (listener) => core.onClose(listener),
    close(reason) {
      core.markClosed(reason)
    },
  }
}

export function createChildProcessTransport(
  child: ChildProcessLike,
  o: { readonly onStray: (text: string) => void },
): Transport {
  const stdin = child.stdin
  const stdout = child.stdout
  if (stdin === null || stdout === null) throw new Error('子进程必须以 stdio: ["pipe", "pipe", ...] 启动')
  const core = new TransportCore()
  const decoder = new FrameByteDecoder((m) => core.deliver(m), o.onStray)
  stdout.on('data', (chunk) => decoder.push(chunk))
  stdin.on('error', () => undefined)
  child.once('exit', (code, signal) => core.markClosed(`exit ${code ?? signal ?? 'unknown'}`))
  const close = (reason: string): void => {
    if (!core.markClosed(reason)) return
    try {
      stdin.end()
    } catch {}
  }
  return {
    send(message) {
      if (core.closed) return
      try {
        stdin.write(encodeLine(message))
      } catch (error) {
        close(`send failed: ${errorMessageOf(error)}`)
      }
    },
    onMessage: (listener) => core.onMessage(listener),
    onClose: (listener) => core.onClose(listener),
    close,
  }
}
