import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { stringifyYamlConfig } from '@oh-my-pi/pi-utils'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'
import { writeFileAtomic } from '@poietica/fs-kit'
import type { CustomProviderDef, ProviderApi } from '@poietica/runtime-protocol'
import { ProviderApi as ProviderApiSchema } from '@poietica/runtime-protocol'

/*
 * models.yml 的读写：用户自建的 provider 定义住在那里（<ompAgentDir>/models.yml）。omp 的 SDK 只给了读者，
 * 所以写由我们补上；写完它自己按 mtime 重读。三条规则缺一条就会把用户的配置弄坏（见下面各方法）。
 */

/** models.yml 的形状；我们只认 providers 那一格，其余原样留着 */
interface ModelsFile {
  readonly [key: string]: unknown
  readonly providers?: Record<string, unknown>
}

/** 一家自定义 provider 在文件里声明的端点（界面回填 API 格式与 Base URL 用）；没写的那一栏是 null */
export interface CustomProviderEndpoint {
  readonly api: ProviderApi | null
  readonly baseUrl: string | null
}

/* 手写的 api 可能是契约认不得的值：那一格按「没写」处理，不让一条怪值把整张 provider 表打掉。 */
function endpointOf(entry: unknown): CustomProviderEndpoint {
  const record =
    entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? (entry as Record<string, unknown>) : {}
  const api = ProviderApiSchema.safeParse(record.api)
  return {
    api: api.success ? api.data : null,
    baseUrl: typeof record.baseUrl === 'string' ? record.baseUrl : null,
  }
}

/** omp 的 models.yml 路径（model-registry.ts：path.join(getAgentDir(), 'models.yml')） */
export function modelsFilePath(ompAgentDir: string): string {
  return path.join(ompAgentDir, 'models.yml')
}

export interface CustomProvidersFileDeps {
  readonly file: string
  readonly logger: Logger
  /** 规则 3：写完让 registry 重新读取（OmpEngine 传 registry.refresh） */
  readonly reload: () => Promise<void> | void
}

export class CustomProvidersFile {
  constructor(private readonly d: CustomProvidersFileDeps) {}

  /** 写一个 provider 定义；previousId 给了就是改名：旧的那一格删掉，新的写进去 */
  async upsert(def: CustomProviderDef, previousId?: string): Promise<void> {
    const document = await readModelsFile(this.d.file)
    const providers: Record<string, unknown> = { ...(document.providers ?? {}) }
    if (previousId !== undefined && previousId !== def.id) delete providers[previousId]
    providers[def.id] = providerEntryOf(def)
    await this.write({ ...document, providers })
  }

  /** 只覆盖端点（baseUrl / api），不声明模型：用在「从目录添加」上，模型清单在 omp 目录里 */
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

  /** 删一个 provider 定义。没有这一格就是没写过，不算失败 */
  async remove(id: string): Promise<void> {
    const document = await readModelsFile(this.d.file)
    if (document.providers === undefined || !(id in document.providers)) return
    const providers: Record<string, unknown> = { ...document.providers }
    delete providers[id]
    await this.write({ ...document, providers })
  }

  /** 文件里有没有这个 provider 的定义（「自定义 provider」的判据） */
  async defined(id: string): Promise<boolean> {
    const document = await readModelsFile(this.d.file)
    return document.providers !== undefined && id in document.providers
  }

  /**
   * 一批 id 的「自定义 provider」判据与端点：整份 models.yml 只读一次。
   * providers() 是逐家渲染的，逐家调 defined() 会把同一份文件读 N 遍。
   */
  async entriesMany(ids: readonly string[]): Promise<ReadonlyMap<string, CustomProviderEndpoint>> {
    const document = await readModelsFile(this.d.file)
    const found = new Map<string, CustomProviderEndpoint>()
    const providers = document.providers
    if (providers === undefined) return found
    for (const id of ids) {
      /* 与 defined() 同一条 `in` 判据，只是不再为每个 id 各读一遍文件 */
      if (id in providers) found.set(id, endpointOf(providers[id]))
    }
    return found
  }

  /** 规则 2 + 规则 3：原子写，然后让 registry 重读 */
  private async write(document: ModelsFile): Promise<void> {
    /** 序列化用 omp 自己的 stringifyYamlConfig：它在 Bun.YAML 之上替 omp 的配置文件收掉块状映射行尾空格 */
    await writeFileAtomic(this.d.file, stringifyYamlConfig(prune(document)))
    await this.d.reload()
  }
}

/** 界面那一份 provider 定义 → models.yml 的 providers.<id> */
function providerEntryOf(def: CustomProviderDef): Record<string, unknown> {
  return {
    baseUrl: def.baseUrl,
    api: def.api,
    /* auth: none 是必须的：上游校验规定定义 models 时无 apiKey 必须 auth: none（或 oauth），否则整份配置无效。它说的是「这个文件不提供密钥」 */
    auth: 'none',
    /* 会话头：客户端发、反代转给插件；omp 只在有会话 id 时才带（compat.promptCacheSessionHeader） */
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

/** 读整份 models.yml。文件不在就是空文档；读得动但解不开就报错 —— 拿空文档覆盖上去等于把用户手写的 provider 全删了 */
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

/** 序列化必须带缩进参数 `Bun.YAML.stringify(value, null, 2)` 才出块状 YAML，否则 omp 的配置读取认不出来 */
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
