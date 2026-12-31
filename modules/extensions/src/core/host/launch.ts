import path from 'node:path'

export function hostWorkerLaunch(
  pluginId: string,
  apiVersion: number,
  entryPath: string,
): readonly string[] {
  const args = ['--plugin-id', pluginId, '--api-version', String(apiVersion), '--entry', entryPath]
  const exe = process.execPath
  if (path.basename(exe).toLowerCase().startsWith('bun')) {
    return [exe, 'run', path.join(import.meta.dir, '..', '..', 'worker', 'cli.ts'), ...args]
  }
  return [exe, 'plugin-worker', ...args]
}
