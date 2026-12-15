/* 终端回滚缓冲的纯字符串操作：进程与画面都归运行时，切换/重挂后靠这段文本重建画面。 */
export const TERMINAL_BUFFER_LIMIT = 200_000

export function appendTerminalOutput(previous: string, text: string): string {
  if (text === '') return previous
  const next = previous + text
  if (next.length <= TERMINAL_BUFFER_LIMIT) return next
  let start = next.length - TERMINAL_BUFFER_LIMIT
  /* 截断点落在代理对中间时多去掉半个字，避免留下孤立的低代理项。 */
  const code = next.charCodeAt(start)
  if (code >= 0xdc00 && code <= 0xdfff) start += 1
  return next.slice(start)
}
