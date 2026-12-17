export async function waitFor<T>(
  check: () => T | Promise<T>,
  o: { readonly timeoutMs?: number; readonly intervalMs?: number; readonly message?: string } = {},
): Promise<T> {
  const timeoutMs = o.timeoutMs ?? 5_000
  const intervalMs = o.intervalMs ?? 20
  const deadline = Date.now() + timeoutMs
  let last: unknown = null
  for (;;) {
    try {
      const value = await check()
      if (value !== false && value !== undefined && value !== null) return value
      last = `返回了 ${String(value)}`
    } catch (e) {
      last = e
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `${o.message ?? 'waitFor 超时'}（${timeoutMs}ms）：${last instanceof Error ? last.message : String(last)}`,
      )
    }
    await Bun.sleep(intervalMs)
  }
}
