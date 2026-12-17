const SNIFF = 8000

export type DecodedText = {
  readonly text: string
  readonly encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'lossy'
}

function hasNul(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, SNIFF)
  for (let at = 0; at < end; at += 1) {
    if (bytes[at] === 0) return true
  }
  return false
}

function cutAtLine(bytes: Uint8Array): Uint8Array {
  const at = bytes.lastIndexOf(0x0a)
  return at <= 0 ? bytes : bytes.subarray(0, at + 1)
}

function utf16(bytes: Uint8Array, bigEndian: boolean): DecodedText {
  const body = bytes.subarray(2)
  const even = body.subarray(0, body.length - (body.length % 2))
  const text = new TextDecoder(bigEndian ? 'utf-16be' : 'utf-16le').decode(even)
  return { text, encoding: bigEndian ? 'utf-16be' : 'utf-16le' }
}

export function decodeText(bytes: Uint8Array, truncated: boolean): DecodedText | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return utf16(bytes, false)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16(bytes, true)
  if (hasNul(bytes)) return null
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  const body = truncated ? cutAtLine(bytes) : bytes
  const plain = bom ? body.subarray(3) : body
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(plain), encoding: 'utf-8' }
  } catch {
    return { text: new TextDecoder('utf-8').decode(plain), encoding: 'lossy' }
  }
}
