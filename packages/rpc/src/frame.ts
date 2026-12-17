import { LineSplitter } from '@poietica/foundation'
import type { RpcMessage } from './messages'

export const FRAME_PREFIX = '\x1e'
export const PAYLOAD_SEPARATOR = '\x1f'

export class RawJson {
  private parsed: { readonly value: unknown } | undefined

  constructor(readonly text: string) {}

  value(): unknown {
    this.parsed ??= { value: JSON.parse(this.text) }
    return this.parsed.value
  }

  toJSON(): unknown {
    return this.value()
  }
}

export function jsonValue(value: unknown): unknown {
  return value instanceof RawJson ? value.value() : value
}

function split(message: RpcMessage): { readonly head: object; readonly payload: unknown } {
  if ('method' in message) {
    const { params, ...head } = message
    return { head, payload: params }
  }
  if ('result' in message) {
    const { result, ...head } = message
    return { head, payload: result }
  }
  return { head: message, payload: undefined }
}

export function encodeMessage(message: RpcMessage): string {
  const { head, payload } = split(message)
  const envelope = JSON.stringify(head)
  if (payload === undefined) return envelope
  const body = payload instanceof RawJson ? payload.text : JSON.stringify(payload)
  return body === undefined ? envelope : `${envelope}${PAYLOAD_SEPARATOR}${body}`
}

export function relayParts(message: RpcMessage): readonly [envelope: object, payloadJson: string] | null {
  const { head, payload } = split(message)
  return payload instanceof RawJson ? [head, payload.text] : null
}

export function joinRelayParts(envelope: unknown, payloadJson: string): RpcMessage | DecodeFailure {
  let payload: unknown
  try {
    payload = JSON.parse(payloadJson)
  } catch {
    return BAD
  }
  return assembleMessage(envelope, payload, true)
}

export function encodeFrame(message: RpcMessage): string {
  return `${FRAME_PREFIX}${encodeMessage(message)}\n`
}
export function encodeLine(message: RpcMessage): string {
  return `${JSON.stringify(message)}\n`
}

export interface DecodeFailure {
  readonly failure: 'bad' | 'not-jsonrpc'
}
const BAD: DecodeFailure = Object.freeze({ failure: 'bad' })
const NOT_JSONRPC: DecodeFailure = Object.freeze({ failure: 'not-jsonrpc' })

export function isDecodeFailure(value: RpcMessage | DecodeFailure): value is DecodeFailure {
  return value === BAD || value === NOT_JSONRPC
}

export function assembleMessage(head: unknown, payload: unknown, hasPayload: boolean): RpcMessage | DecodeFailure {
  if (typeof head !== 'object' || head === null || Array.isArray(head)) return NOT_JSONRPC
  const envelope = head as Record<string, unknown>
  if (envelope.jsonrpc !== '2.0') return NOT_JSONRPC
  if (hasPayload) envelope['method' in envelope ? 'params' : 'result'] = payload
  return envelope as unknown as RpcMessage
}

export function decodeMessage(text: string): RpcMessage | DecodeFailure {
  const sep = text.indexOf(PAYLOAD_SEPARATOR)
  try {
    if (sep === -1) return assembleMessage(JSON.parse(text), undefined, false)
    return assembleMessage(JSON.parse(text.slice(0, sep)), JSON.parse(text.slice(sep + 1)), true)
  } catch {
    return BAD
  }
}

export const MAX_FRAME_CHARS = 64 * 1024 * 1024

export class FrameDecoder {
  private readonly lines: LineSplitter

  constructor(
    private readonly requirePrefix: boolean,
    private readonly onMessage: (message: RpcMessage) => void,
    private readonly onStray: (text: string) => void,
    maxFrameChars: number = MAX_FRAME_CHARS,
  ) {
    this.lines = new LineSplitter((line) => this.handleLine(line), {
      maxLineLength: maxFrameChars,
      onOverflow: (head) => this.onStray(`[frame overflow] ${head}`),
    })
  }

  push(chunk: string): void {
    this.lines.push(chunk)
  }

  private handleLine(line: string): void {
    if (line.trim() === '') return
    let body = line
    if (this.requirePrefix) {
      const start = line.indexOf(FRAME_PREFIX)
      if (start === -1) {
        this.onStray(line)
        return
      }
      if (start > 0) this.onStray(line.slice(0, start))
      body = line.slice(start + 1)
    }
    const decoded = decodeMessage(body)
    if (isDecodeFailure(decoded)) {
      this.onStray(`${decoded.failure === 'bad' ? '[bad frame]' : '[not jsonrpc]'} ${body.slice(0, 200)}`)
      return
    }
    this.onMessage(decoded)
  }
}
