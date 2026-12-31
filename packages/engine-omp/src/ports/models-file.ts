import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { stringifyYamlConfig } from '@oh-my-pi/pi-utils'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { CustomProviderDef, ProviderApi } from '@poietica/runtime-protocol'
import { ProviderApi as ProviderApiSchema } from '@poietica/runtime-protocol'
import { writeFileAtomic } from '@poietica/storage/files'

interface ModelsFile {
  readonly [key: string]: unknown
  readonly providers?: Record<string, unknown>
}

export interface CustomProviderEndpoint {
  readonly api: ProviderApi | null
  readonly baseUrl: string | null
}

function endpointOf(entry: unknown): CustomProviderEndpoint {
  const record =
    entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? (entry as Record<string, unknown>) : {}
  const api = ProviderApiSchema.safeParse(record.api)
  return {
    api: api.success ? api.data : null,
    baseUrl: typeof record.baseUrl === 'string' ? record.baseUrl : null,
  }
}

export function modelsFilePath(ompAgentDir: string): string {
  return path.join(ompAgentDir, 'models.yml')
}

export interface CustomProvidersFileDeps {
  readonly file: string
  readonly logger: Logger
  readonly reload: () => Promise<void> | void
}

export class CustomProvidersFile {
  constructor(private readonly d: CustomProvidersFileDeps) {}

  async upsert(def: CustomProviderDef, previousId?: string): Promise<void> {
    const document = await readModelsFile(this.d.file)
    const providers: Record<string, unknown> = { ...(document.providers ?? {}) }
    if (previousId !== undefined && previousId !== def.id) delete providers[previousId]
    providers[def.id] = providerEntryOf(def)
    await this.write({ ...document, providers })
  }

  async override(id: string, baseUrl: string, api: string | null): Promise<void> {
    const document = await readModelsFile(this.d.file)
    const providers: Record<string, unknown> = { ...(document.providers ?? {}) }
    const existing = providers[id]
    providers[id] = {
      ...(existing !== null && typeof existing === 'object' && !Array.isArray(existing)
        ? (existing as Record<string, unknown>)
        : {}),
      baseUrl,
      ...(api === null ? {} : { api }),
    }
    await this.write({ ...document, providers })
  }

  async remove(id: string): Promise<void> {
    const document = await readModelsFile(this.d.file)
    if (document.providers === undefined || !(id in document.providers)) return
    const providers: Record<string, unknown> = { ...document.providers }
    delete providers[id]
    await this.write({ ...document, providers })
  }

  async defined(id: string): Promise<boolean> {
    const document = await readModelsFile(this.d.file)
    return document.providers !== undefined && id in document.providers
  }

  async entriesMany(ids: readonly string[]): Promise<ReadonlyMap<string, CustomProviderEndpoint>> {
    const document = await readModelsFile(this.d.file)
    const found = new Map<string, CustomProviderEndpoint>()
    const providers = document.providers
    if (providers === undefined) return found
    for (const id of ids) {
      if (id in providers) found.set(id, endpointOf(providers[id]))
    }
    return found
  }

  private async write(document: ModelsFile): Promise<void> {
    await writeFileAtomic(this.d.file, stringifyYamlConfig(prune(document)))
    await this.d.reload()
  }
}

function providerEntryOf(def: CustomProviderDef): Record<string, unknown> {
  return {
    baseUrl: def.baseUrl,
    api: def.api,
    auth: 'none',
    ...(def.sessionHeader === undefined ? {} : { compat: { promptCacheSessionHeader: def.sessionHeader } }),
    models: def.models.map((model) => ({
      id: model.id,
      name: model.name,
      contextWindow: model.contextWindow ?? undefined,
      reasoning: model.reasoning,
      input: model.vision ? ['text', 'image'] : undefined,
    })),
  }
}

async function readModelsFile(file: string): Promise<ModelsFile> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
  if (text.trim() === '') return {}
  const parsed: unknown = Bun.YAML.parse(text)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError(SystemErrorCode.io, `${file} 不是一份 YAML 映射，拒绝覆盖它`)
  }
  return parsed as ModelsFile
}

function prune(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(prune)
  if (value === null || typeof value !== 'object') return value
  const kept: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === undefined) continue
    const pruned = prune(entry)
    if (pruned !== null && typeof pruned === 'object' && Object.keys(pruned).length === 0) continue
    kept[key] = pruned
  }
  return kept
}
