import path from 'node:path'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { runHostPluginWorker } from './runtime'

function argOf(argv: readonly string[], name: string): string {
  const index = argv.indexOf(name)
  const value = index === -1 ? undefined : argv[index + 1]
  if (value === undefined || value === '') throw new AppError(SystemErrorCode.invalidParams, `缺少参数 ${name}`)
  return value
}

function installStdoutGuard(): (frame: string) => void {
  const realWrite = process.stdout.write.bind(process.stdout) as (chunk: string) => boolean
  process.stdout.write = ((chunk: string | Uint8Array, encoding?: unknown, callback?: unknown) => {
    process.stderr.write(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk))
    if (typeof encoding === 'function') encoding()
    else if (typeof callback === 'function') callback()
    return true
  }) as typeof process.stdout.write
  for (const name of ['log', 'info', 'debug', 'trace', 'dir', 'table'] as const) {
    console[name] = ((...args: unknown[]) => process.stderr.write(`${args.map((a) => String(a)).join(' ')}\n`)) as never
  }
  return (frame) => {
    realWrite(frame)
  }
}

export async function runPluginWorkerCli(argv: readonly string[] = process.argv): Promise<never> {
  const writeFrame = installStdoutGuard()
  const code = await runHostPluginWorker({
    pluginId: argOf(argv, '--plugin-id'),
    apiVersion: Number(argOf(argv, '--api-version')),
    entryPath: path.resolve(argOf(argv, '--entry')),
    input: process.stdin,
    writeFrame,
    stderr: (text) => process.stderr.write(text),
  })
  process.exit(code)
}
