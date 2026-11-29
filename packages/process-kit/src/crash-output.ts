/**
 * 像崩溃栈的一行：Bun 的 panic、V8 的 Uncaught、Windows 的 access violation、JS 的 at 帧。
 * 用来把意外输出里真正需要留档的那几行与普通 console 打印分开 —— 普通打印不落正文。
 */
const CRASH_PREFIXES: readonly string[] = [
  'fatal',
  'panic',
  'error:',
  'uncaught',
  'unhandled',
  'segmentation fault',
  'access violation',
  'panicked at',
]

export function looksLikeCrashOutput(line: string): boolean {
  const text = line.trim()
  if (text === '') return false
  if (/^\s+at\s/.test(line)) return true
  /* Core 顶层兜底（apps/core/src/main.ts）在日志系统建好之前写一条 error 的 JSONL 到 stderr */
  if (text.startsWith('{') && /"level"\s*:\s*"error"/.test(text)) return true
  const lower = text.toLowerCase()
  return CRASH_PREFIXES.some((prefix) => lower.startsWith(prefix))
}
