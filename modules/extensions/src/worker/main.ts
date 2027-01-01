import path from 'node:path'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { installStdoutGuard } from '@poietica/foundation/platform'
import { runHostPluginWorker } from './runtime'

function argOf(argv: readonly string[], name: string): string {
  const index = argv.indexOf(name)
  const value = index === -1 ? undefined : argv[index + 1]
  if (value === undefined || value === '') throw new AppError(SystemErrorCode.invalidParams, `缺少参数 ${name}`)
  return value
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
