import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { z } from 'zod'
import { extensionsErrors } from '../../contract'
import { isHostEventName } from './events'

export const HOST_PLUGIN_API_VERSION = 1
export const HOST_PLUGIN_MANIFEST_FILE = 'poietica.plugin.json'

const TOOL_TIMEOUT_MIN_MS = 1_000
const TOOL_TIMEOUT_MAX_MS = 300_000
const TOOL_TIMEOUT_DEFAULT_MS = 30_000

const ToolClassification = z.enum(['read', 'write', 'exec', 'ask'])

const RawTool = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/),
  description: z.string().min(1).max(500),
  inputSchema: z.record(z.string(), z.unknown()),
  classification: ToolClassification.optional(),
  timeoutMs: z.number().int().min(TOOL_TIMEOUT_MIN_MS).max(TOOL_TIMEOUT_MAX_MS).optional(),
})

const RawCommand = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
  title: z.string().min(1).max(120),
  tool: z.string().min(1),
})

const RawContributes = z.object({
  tools: z.array(RawTool).optional(),
  commands: z.array(RawCommand).optional(),
  events: z.array(z.string().min(1).max(120)).optional(),
  settingsSchema: z.record(z.string(), z.unknown()).nullish(),
})

const RawManifest = z.object({
  id: z.string().regex(/^[a-z][a-z0-9]*(\.[a-z0-9-]+)+$/),
  name: z.string().min(1).max(80),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/),
  apiVersion: z.number().int(),
  entry: z.string().min(1).max(500),
  description: z.string().max(500).optional(),
  publisher: z.string().max(120).optional(),
  contributes: RawContributes.optional(),
})

type RawManifest = z.infer<typeof RawManifest>
type RawContributes = z.infer<typeof RawContributes>

export type HostToolClassification = z.infer<typeof ToolClassification>

export interface HostPluginTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Readonly<Record<string, unknown>>
  readonly classification: HostToolClassification
  readonly timeoutMs: number
}

export interface HostPluginCommand {
  readonly name: string
  readonly title: string
  readonly tool: string
}

export interface HostPluginManifest {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly apiVersion: number
  readonly entry: string
  readonly description: string
  readonly publisher: string
  readonly tools: readonly HostPluginTool[]
  readonly commands: readonly HostPluginCommand[]
  readonly events: readonly string[]
  readonly settingsSchema: Readonly<Record<string, unknown>> | null
}

function invalid(detail: string): never {
  throw new AppError(extensionsErrors.host_plugin_invalid_manifest, detail)
}

function issueText(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length === 0 ? 'manifest' : issue.path.join('.')}：${issue.message}`)
    .join('；')
}

function readRawManifest(raw: unknown): RawManifest {
  const parsed = RawManifest.safeParse(raw)
  if (!parsed.success) invalid(issueText(parsed.error))
  if (parsed.data.apiVersion !== HOST_PLUGIN_API_VERSION) {
    throw new AppError(
      extensionsErrors.host_plugin_incompatible_api,
      `插件要求 Host API ${parsed.data.apiVersion}，当前只支持 ${HOST_PLUGIN_API_VERSION}`,
    )
  }
  return parsed.data
}

function normalizeEntry(raw: string): string {
  const entry = raw.replaceAll('\\', '/')
  if (path.isAbsolute(raw) || entry.startsWith('/') || entry.split('/').includes('..')) {
    invalid('entry 必须是插件目录内的相对路径')
  }
  if (!/\.(js|mjs)$/.test(entry)) invalid('entry 必须是 .js 或 .mjs 文件')
  return entry
}

function normalizeTools(raw: RawContributes['tools']): HostPluginTool[] {
  const names = new Set<string>()
  const tools: HostPluginTool[] = []
  for (const tool of raw ?? []) {
    if (names.has(tool.name)) invalid(`工具重名：${tool.name}`)
    names.add(tool.name)
    tools.push({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      classification: tool.classification ?? 'ask',
      timeoutMs: tool.timeoutMs ?? TOOL_TIMEOUT_DEFAULT_MS,
    })
  }
  return tools
}

function normalizeCommands(raw: RawContributes['commands'], tools: readonly HostPluginTool[]): HostPluginCommand[] {
  const declaredTools = new Set(tools.map((tool) => tool.name))
  const names = new Set<string>()
  const commands: HostPluginCommand[] = []
  for (const command of raw ?? []) {
    if (names.has(command.name)) invalid(`命令重名：${command.name}`)
    if (!declaredTools.has(command.tool)) invalid(`命令 ${command.name} 指向未声明的工具：${command.tool}`)
    names.add(command.name)
    commands.push({ name: command.name, title: command.title, tool: command.tool })
  }
  return commands
}

function normalizeEvents(raw: RawContributes['events']): string[] {
  const events = raw ?? []
  for (const event of events) {
    if (event.includes('*')) invalid(`事件不能使用通配符：${event}`)
    if (!isHostEventName(event)) invalid(`事件不在白名单：${event}`)
  }
  return [...events]
}

export function parseHostPluginManifest(raw: unknown): HostPluginManifest {
  const file = readRawManifest(raw)
  const tools = normalizeTools(file.contributes?.tools)
  return {
    id: file.id,
    name: file.name,
    version: file.version,
    apiVersion: file.apiVersion,
    entry: normalizeEntry(file.entry),
    description: file.description ?? '',
    publisher: file.publisher ?? '',
    tools,
    commands: normalizeCommands(file.contributes?.commands, tools),
    events: normalizeEvents(file.contributes?.events),
    settingsSchema: file.contributes?.settingsSchema ?? null,
  }
}
