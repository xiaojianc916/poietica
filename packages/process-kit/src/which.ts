import { stat } from 'node:fs/promises'
import path from 'node:path'
import { defaultPathExtensions } from '@poietica/platform-kit'

type Env = Readonly<Record<string, string | undefined>>

function getEnv(env: Env, name: string): string | undefined {
  const upper = name.toUpperCase()
  for (const [k, v] of Object.entries(env)) if (k.toUpperCase() === upper) return v
  return undefined
}

function pathEntries(env: Env = process.env): string[] {
  return (getEnv(env, 'PATH') ?? '')
    .split(';')
    .map((p) => p.trim().replace(/^"(.*)"$/, '$1'))
    .filter((p) => p.length > 0)
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile()
  } catch {
    return false
  }
}

export async function which(name: string, env: Env = process.env): Promise<string | null> {
  const exts =
    path.extname(name) !== ''
      ? ['']
      : (getEnv(env, 'PATHEXT')
          ?.split(';')
          .filter((e) => e.length > 0) ?? defaultPathExtensions())
  if (name.includes('\\') || name.includes('/')) {
    for (const ext of exts) if (await isFile(name + ext)) return path.resolve(name + ext)
    return null
  }
  for (const dir of pathEntries(env)) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext)
      if (await isFile(candidate)) return candidate
    }
  }
  return null
}
