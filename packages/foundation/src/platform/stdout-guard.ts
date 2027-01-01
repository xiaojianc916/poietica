let installed = false

type Write = typeof process.stdout.write

export function installStdoutGuard(target: NodeJS.WriteStream = process.stdout): (frame: string) => void {
  if (installed) throw new Error('installStdoutGuard 只能调用一次')
  installed = true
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
  for (const name of ['log', 'info', 'debug', 'trace', 'dir', 'table'] as const) {
    console[name] = ((...args: unknown[]) => {
      toStderr(`${args.map((value) => (typeof value === 'string' ? value : String(value))).join(' ')}\n`)
    }) as never
  }
  return (frame) => {
    realWrite(frame)
  }
}
