export const STDIN_SLICE = 256 * 1024

export function stdinSlices(text: string, size: number = STDIN_SLICE): string[] {
  if (text.length <= size) return [text]
  const slices: string[] = []
  let at = 0
  while (at < text.length) {
    let end = Math.min(text.length, at + size)
    if (end < text.length) {
      const code = text.charCodeAt(end - 1)
      if (code >= 0xd800 && code <= 0xdbff) end -= 1
    }
    if (end <= at) end = at + size
    slices.push(text.slice(at, end))
    at = end
  }
  return slices
}
