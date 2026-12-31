const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i
const FORBIDDEN = '\\/:*?"<>|'

function safeChar(char: string): string {
  const code = char.charCodeAt(0)
  const bidi = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)
  const loneSurrogate = char.length === 1 && code >= 0xd800 && code <= 0xdfff
  return code < 0x20 || code === 0x7f || bidi || loneSurrogate || FORBIDDEN.includes(char) ? ' ' : char
}

export function exportFileNameOf(title: string): string {
  const cleaned = Array.from(title, safeChar)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim()
  const base = cleaned === '' ? '界面' : RESERVED.test(cleaned) ? `_${cleaned}` : cleaned
  return `${base}.html`
}
