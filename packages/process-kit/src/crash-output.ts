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
  if (text.startsWith('{') && /"level"\s*:\s*"error"/.test(text)) return true
  const lower = text.toLowerCase()
  return CRASH_PREFIXES.some((prefix) => lower.startsWith(prefix))
}
