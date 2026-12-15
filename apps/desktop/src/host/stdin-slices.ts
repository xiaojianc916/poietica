/**
 * nsh 的 ChildProcess.write 只有 1 MiB 的 stdin 等待队列（ERR_NSH_QUOTA_EXCEEDED）。
 * 附件 base64 的 turns/submit 行动辄超过 1 MiB：按 256 KB 切片写，片间让事件循环把队列消化掉。
 * 切片不拆 UTF-16 代理对（切点若落在高代理项之后则把这一片缩一格）。
 */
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
