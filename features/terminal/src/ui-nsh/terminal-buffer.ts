export const TERMINAL_BUFFER_LIMIT = 200_000

export function appendTerminalOutput(previous: string, text: string): string {
  if (text === '') return previous
  const next = previous + text
  if (next.length <= TERMINAL_BUFFER_LIMIT) return next
  let start = next.length - TERMINAL_BUFFER_LIMIT
  const code = next.charCodeAt(start)
  if (code >= 0xdc00 && code <= 0xdfff) start += 1
  return next.slice(start)
}
