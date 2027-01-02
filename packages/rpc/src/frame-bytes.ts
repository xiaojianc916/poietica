import { assembleMessage, isDecodeFailure, RawJson, type RawJsonText } from './frame'
import type { RpcMessage } from './messages'

const NL = 0x0a
const CR = 0x0d
const PREFIX = 0x1e
const SEPARATOR = 0x1f
const SAMPLE_BYTES = 200

export const MAX_FRAME_BYTES = 128 * 1024 * 1024

export class FrameByteDecoder {
  private parts: Uint8Array[] = []
  private length = 0
  private prefixAt = -1
  private sepAt = -1
  private envelope: unknown = undefined
  private frameFrom = 0
  private discarding = false

  constructor(
    private readonly onMessage: (message: RpcMessage) => void,
    private readonly onStray: (text: string) => void,
    private readonly maxFrameBytes: number = MAX_FRAME_BYTES,
  ) {}

  push(input: Uint8Array | string): void {
    const chunk = typeof input === 'string' ? utf8Encoder.encode(input) : input
    let start = 0
    let nl = chunk.indexOf(NL)
    while (nl !== -1) {
      const piece = chunk.subarray(start, nl)
      if (this.length === 0 && !this.discarding) {
        if (piece.length > this.maxFrameBytes) this.onStray(`[frame overflow] ${sample(piece, 0, piece.length)}`)
        else this.handleLine(piece)
      } else {
        this.feed(piece)
        this.endLine()
      }
      start = nl + 1
      nl = chunk.indexOf(NL, start)
    }
    if (start < chunk.length) this.feed(start === 0 ? chunk : chunk.subarray(start))
  }

  private feed(piece: Uint8Array): void {
    if (this.discarding || piece.length === 0) return
    if (this.length + piece.length > this.maxFrameBytes) {
      this.overflow(piece)
      return
    }
    const base = this.length
    this.length += piece.length
    this.parts.push(piece)
    if (this.sepAt !== -1) return
    let from = 0
    if (this.prefixAt === -1) {
      const at = piece.indexOf(PREFIX)
      if (at === -1) return
      this.prefixAt = base + at
      from = at + 1
    }
    const sep = piece.indexOf(SEPARATOR, from)
    if (sep !== -1) this.enterPayload(base + sep)
  }

  private enterPayload(sepAt: number): void {
    this.sepAt = sepAt
    const prefixAt = this.prefixAt
    this.prefixAt = -1
    this.frameFrom = prefixAt + 1
    if (prefixAt > 0) this.onStray(rangeText(this.parts, 0, prefixAt))
    let envelope: unknown
    try {
      envelope = JSON.parse(rangeText(this.parts, prefixAt + 1, sepAt))
    } catch {
      this.onStray(`[bad frame] ${rangeSample(this.parts, prefixAt + 1, this.length)}`)
      this.discarding = true
      this.parts = []
      this.length = 0
      return
    }
    this.envelope = envelope
  }

  private endLine(): void {
    const parts = this.parts
    const length = this.length
    const sepAt = this.sepAt
    const envelope = this.envelope
    const frameFrom = this.frameFrom
    const discarding = this.discarding
    this.reset()
    if (discarding) return
    if (sepAt === -1) {
      this.handleLine(parts.length === 1 ? (parts[0] as Uint8Array) : concat(parts, length))
      return
    }
    const last = parts[parts.length - 1]
    const end = length > 0 && last !== undefined && last[last.length - 1] === CR ? length - 1 : length
    const single = parts.length === 1 ? (parts[0] as Uint8Array) : undefined
    const payload = single !== undefined ? single.subarray(sepAt + 1, end) : new SegmentedPayload(parts, sepAt + 1, end)
    const message = assembleMessage(envelope, new RawJson(payload), true)
    if (isDecodeFailure(message)) this.onStray(`[not jsonrpc] ${rangeSample(parts, frameFrom, length)}`)
    else this.onMessage(message)
  }

  private handleLine(line: Uint8Array): void {
    const end = line.length > 0 && line[line.length - 1] === CR ? line.length - 1 : line.length
    if (isBlank(line, end)) return
    const start = line.indexOf(PREFIX)
    if (start === -1 || start >= end) {
      this.onStray(text(line, 0, end))
      return
    }
    if (start > 0) this.onStray(text(line, 0, start))
    const sep = line.indexOf(SEPARATOR, start + 1)
    const hasPayload = sep !== -1 && sep < end
    let head: unknown
    try {
      head = JSON.parse(text(line, start + 1, hasPayload ? sep : end))
    } catch {
      this.onStray(`[bad frame] ${sample(line, start + 1, end)}`)
      return
    }
    const message = assembleMessage(head, hasPayload ? new RawJson(line.subarray(sep + 1, end)) : undefined, hasPayload)
    if (isDecodeFailure(message)) {
      this.onStray(`[not jsonrpc] ${sample(line, start + 1, end)}`)
      return
    }
    this.onMessage(message)
  }

  private overflow(tail: Uint8Array): void {
    const first = this.parts[0] ?? tail
    const preview = this.sepAt === -1 ? sample(first, 0, first.length) : rangeSample(this.parts, 0, this.length)
    this.onStray(`[frame overflow] ${preview}`)
    this.reset()
    this.discarding = true
  }

  private reset(): void {
    this.parts = []
    this.length = 0
    this.prefixAt = -1
    this.sepAt = -1
    this.envelope = undefined
    this.frameFrom = 0
    this.discarding = false
  }
}

const utf8Decoder = new TextDecoder()
const utf8Encoder = new TextEncoder()

class SegmentedPayload implements RawJsonText {
  constructor(
    private readonly parts: readonly Uint8Array[],
    private readonly from: number,
    private readonly to: number,
  ) {}

  text(): string {
    const decoder = new TextDecoder()
    let decoded = ''
    let base = 0
    for (const part of this.parts) {
      const end = base + part.length
      if (end > this.from && base < this.to) {
        const start = Math.max(this.from, base) - base
        const stop = Math.min(this.to, end) - base
        decoded += decoder.decode(part.subarray(start, stop), { stream: true })
      }
      base = end
    }
    return decoded + decoder.decode()
  }
}

function text(bytes: Uint8Array, from: number, to: number): string {
  return to <= from ? '' : utf8Decoder.decode(bytes.subarray(from, to))
}

function sample(bytes: Uint8Array, from: number, end: number): string {
  return text(bytes, from, Math.min(end, from + SAMPLE_BYTES))
}

function rangeText(parts: readonly Uint8Array[], from: number, to: number): string {
  if (to <= from) return ''
  const only = parts.length === 1 ? parts[0] : undefined
  if (only !== undefined) return utf8Decoder.decode(only.subarray(from, to))
  const slice = new Uint8Array(to - from)
  let written = 0
  let base = 0
  for (const part of parts) {
    const end = base + part.length
    if (end > from && base < to) {
      const start = Math.max(from, base) - base
      const stop = Math.min(to, end) - base
      slice.set(part.subarray(start, stop), written)
      written += stop - start
    }
    base = end
  }
  return written === 0 ? '' : utf8Decoder.decode(slice.subarray(0, written))
}

function rangeSample(parts: readonly Uint8Array[], from: number, end: number): string {
  return rangeText(parts, from, Math.min(end, from + SAMPLE_BYTES))
}

function concat(parts: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function isBlank(line: Uint8Array, end: number): boolean {
  for (let i = 0; i < end; i++) {
    const b = line[i]
    if (b !== 0x20 && b !== 0x09 && b !== 0x0b && b !== 0x0c && b !== CR) return false
  }
  return true
}
