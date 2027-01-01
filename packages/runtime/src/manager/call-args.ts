export function serializeCallArgs(args: readonly unknown[]): unknown[] {
  const out = args.map((arg) => (typeof arg === 'function' || arg instanceof AbortSignal ? undefined : arg))
  while (out.length > 0 && out.at(-1) === undefined) out.pop()
  return out
}
