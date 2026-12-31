import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { z } from 'zod'
import { extensionsErrors } from '../../contract'

const HostPluginArtifact = z.object({
  version: z.string().min(1),
  installPath: z.string().min(1),
  digest: z.string().min(1),
})

const HostPluginRecord = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  installPath: z.string().min(1),
  source: z.string().min(1),
  digest: z.string().min(1),
  installedAt: z.string().min(1),
  lastUpdated: z.string().min(1),
  enabled: z.boolean(),
  previous: HostPluginArtifact.nullable().default(null),
})

const HostPluginRegistry = z.object({
  version: z.literal(1),
  plugins: z.array(HostPluginRecord),
})

export type HostPluginArtifact = z.infer<typeof HostPluginArtifact>
export type HostPluginRecord = z.infer<typeof HostPluginRecord>
export type HostPluginRegistry = z.infer<typeof HostPluginRegistry>

const EMPTY: HostPluginRegistry = Object.freeze({ version: 1 as const, plugins: [] })

export function artifactOf(record: HostPluginRecord): HostPluginArtifact {
  return { version: record.version, installPath: record.installPath, digest: record.digest }
}

export async function readHostPluginRegistry(file: string): Promise<HostPluginRegistry> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return EMPTY
    throw error
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new AppError(extensionsErrors.host_plugin_registry_corrupt, `注册表不是合法 JSON：${String(error)}`)
  }
  const parsed = HostPluginRegistry.safeParse(raw)
  if (!parsed.success) {
    throw new AppError(extensionsErrors.host_plugin_registry_corrupt, '注册表结构不符合预期')
  }
  return parsed.data
}

export async function writeHostPluginRegistry(file: string, registry: HostPluginRegistry): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(registry, null, 2)}\n`, 'utf8')
  await rename(temp, file)
}

export function recordOf(registry: HostPluginRegistry, id: string): HostPluginRecord | undefined {
  return registry.plugins.find((record) => record.id === id)
}
