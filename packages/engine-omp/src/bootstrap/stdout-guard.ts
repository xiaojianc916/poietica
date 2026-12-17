let installed: ((frame: string) => void) | null = null

type Write = typeof process.stdout.write

export function installStdoutGuard(target: NodeJS.WriteStream = process.stdout): (frame: string) => void {
  if (installed !== null) throw new Error('installStdoutGuard 只能调用一次')
  const realWrite = target.write.bind(target) as Write
  const toStderr = (chunk: string): void => {
    process.stderr.write(chunk)
  }
  target.write = ((chunk: string | Uint8Array, encoding?: unknown, callback?: unknown): boolean => {
    toStderr(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
    if (typeof encoding === 'function') (encoding as () => void)()
    else if (typeof callback === 'function') (callback as () => void)()
    return true
  }) as Write
  const format = (args: readonly unknown[]): string =>
    `${args.map((a) => (typeof a === 'string' ? a : Bun.inspect(a))).join(' ')}\n`
  for (const name of ['log', 'info', 'debug', 'trace', 'dir', 'table'] as const) {
    console[name] = ((...args: unknown[]) => toStderr(format(args))) as never
  }
  const writeFrame = (frame: string): void => {
    realWrite(frame)
  }
  installed = writeFrame
  return writeFrame
}
