function fatal(scope: string, error: unknown): void {
  const code =
    typeof (error as { code?: unknown } | null)?.code === 'string' ? (error as { code: string }).code : undefined
  const record = {
    ts: Date.now(),
    level: 'error',
    event: 'core.fatal',
    proc: 'core',
    scope,
    msg: 'fatal',
    ...(code === undefined ? {} : { code }),
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof Error && error.stack !== undefined ? { stack: error.stack } : {}),
  }
  try {
    process.stderr.write(`${JSON.stringify(record)}\n`)
  } catch {}
}

process.on('uncaughtException', (error) => {
  fatal('uncaughtException', error)
  process.exit(1)
})
process.on('unhandledRejection', (error) => {
  fatal('unhandledRejection', error)
  process.exit(1)
})
{
  const { serve } = await import('./serve')
  try {
    await serve()
  } catch (error) {
    const { coreStartFailureExitCode } = await import('@poietica/core-kernel')
    fatal('serve', error)
    process.exit(coreStartFailureExitCode(error))
  }
}
