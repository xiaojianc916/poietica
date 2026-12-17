import { readFileSync } from 'node:fs'
import path from 'node:path'

declare const process: { env: Record<string, string | undefined> }

export const OMP_VERSION_UNKNOWN = '0.0.0-unknown'

function resolveOmpVersion(): string {
  try {
    const entry = Bun.resolveSync('@oh-my-pi/pi-coding-agent', import.meta.dir)
    const pkgRoot = path.dirname(path.dirname(entry))
    const parsed = JSON.parse(readFileSync(path.join(pkgRoot, 'package.json'), 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : OMP_VERSION_UNKNOWN
  } catch {
    return OMP_VERSION_UNKNOWN
  }
}

export const OMP_VERSION: string = process.env.POIETICA_OMP_VERSION ?? resolveOmpVersion()
