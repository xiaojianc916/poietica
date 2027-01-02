const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function decodeBase64Utf8(text: string): string {
  let bits = 0
  let value = 0
  let percent = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string
    if (char === '=') break
    const digit = ALPHABET.indexOf(char)
    if (digit < 0) continue
    value = (value << 6) | digit
    bits += 6
    if (bits < 8) continue
    bits -= 8
    percent += '%' + ((value >> bits) & 0xff).toString(16).padStart(2, '0')
  }
  return decodeURIComponent(percent)
}
