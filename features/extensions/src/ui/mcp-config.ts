import { z } from 'zod'

export type McpTransport = 'stdio' | 'http' | 'sse'

export interface McpEntry {
  readonly name: string
  readonly transport: McpTransport
  readonly config: Record<string, unknown>
}

export type McpField = 'name' | 'transport' | 'timeout' | 'command' | 'args' | 'cwd' | 'url' | 'headers' | 'env'

export type McpValidation<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string; readonly field?: McpField }

export function mcpOk<T>(value: T): McpValidation<T> {
  return { ok: true, value }
}

export function mcpInvalid<T>(message: string, field?: McpField): McpValidation<T> {
  return field === undefined ? { ok: false, message } : { ok: false, message, field }
}

const SERVER_NAME = /^[a-zA-Z0-9_.:-]+(?: [a-zA-Z0-9_.:-]+)*$/

export function serverNameError(name: string): string | null {
  if (name === '') return '名称不能为空。'
  if (name.length > 100) return '名称最长 100 个字符。'
  if (!SERVER_NAME.test(name)) {
    return '名称只能包含字母、数字、连字符、下划线、点与冒号；词之间只允许一个空格。'
  }
  return null
}

const Timeout = z.int().min(0).max(2_147_483_647)
const Nonempty = z.string().refine((value) => value.trim().length > 0)
const Strings = z.record(z.string(), z.string())
const InputBody = z.looseObject({
  command: Nonempty.optional(),
  args: z.array(z.string()).optional(),
  url: Nonempty.optional(),
  transport: z.enum(['stdio', 'http', 'sse']).optional(),
  env: Strings.optional(),
  cwd: z.string().optional(),
  headers: Strings.optional(),
  enabled: z.boolean().optional(),
  timeout: Timeout.optional(),
})

function parseJson(contents: string): McpValidation<unknown> {
  try {
    return mcpOk(JSON.parse(contents))
  } catch {
    return mcpInvalid('配置不是有效 JSON，请检查引号、逗号和括号。')
  }
}

function validateName(name: string): McpValidation<McpEntry> | null {
  if (name.trim() === '' || name !== name.trim()) return mcpInvalid('名称不能为空或带首尾空格。', 'name')
  const error = serverNameError(name)
  return error === null ? null : mcpInvalid(error, 'name')
}

type InputBodyData = z.infer<typeof InputBody>

function parseInputBody(input: unknown): McpValidation<InputBodyData> {
  const parsed = InputBody.safeParse(input)
  if (parsed.success) return mcpOk(parsed.data)
  const onTimeout = parsed.error.issues.some((issue) => issue.path.length === 1 && issue.path[0] === 'timeout')
  return mcpInvalid(
    '配置字段类型错误：参数须为字符串数组，环境变量/请求头须为字符串映射，超时须为 0–2147483647 的整数。',
    onTimeout ? 'timeout' : undefined,
  )
}

function validateTransport(body: InputBodyData): McpValidation<McpEntry> | null {
  if (Object.hasOwn(body, 'type')) {
    return mcpInvalid('这份配置用 transport 而不是 type 字段；请按 stdio、http 或 sse 配置。', 'transport')
  }
  const transport = body.transport ?? (body.command === undefined ? 'http' : 'stdio')
  if (transport === 'stdio') {
    return body.command === undefined || body.url !== undefined
      ? mcpInvalid('stdio 必须填写命令，不能同时填写 URL。', 'command')
      : null
  }
  if (body.url === undefined || body.command !== undefined) {
    return mcpInvalid('远程服务必须填写 URL，不能同时填写命令。', 'url')
  }
  let url: URL
  try {
    url = new URL(body.url)
  } catch {
    return mcpInvalid('地址需要以 http:// 或 https:// 开头。', 'url')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== '') {
    return mcpInvalid('仅支持 HTTP/HTTPS；凭据请使用环境变量引用或请求头，不要放进 URL。', 'url')
  }
  return null
}

export function validateMcpEntry(name: string, input: unknown): McpValidation<McpEntry> {
  const nameFault = validateName(name)
  if (nameFault !== null) return nameFault
  const parsed = parseInputBody(input)
  if (!parsed.ok) return parsed
  const body = parsed.value
  const transportFault = validateTransport(body)
  if (transportFault !== null) return transportFault
  const transport = body.transport ?? (body.command === undefined ? 'http' : 'stdio')
  const { transport: _transport, ...config } = input as Record<string, unknown>
  return mcpOk({ name, transport, config })
}

export function parseMcpImport(contents: string): McpValidation<readonly McpEntry[]> {
  const json = parseJson(contents)
  if (!json.ok) {
    return json
  }
  const input = json.value
  if (!z.looseObject({}).safeParse(input).success) {
    return mcpInvalid('导入内容必须是 JSON 对象。')
  }
  const raw = input as Record<string, unknown>
  const wrapped = Object.hasOwn(raw, 'mcpServers')
  if (wrapped && Object.keys(raw).some((key) => key !== 'mcpServers')) {
    return mcpInvalid('批量导入只接受 mcpServers；请去掉外层其他配置，避免静默丢弃。')
  }
  const source = wrapped ? raw.mcpServers : raw
  if (!z.looseObject({}).safeParse(source).success) {
    return mcpInvalid('mcpServers 必须是对象。')
  }
  const entries = Object.entries(source as Record<string, unknown>)
  if (entries.length === 0) {
    return mcpInvalid('至少需要一台服务器。')
  }
  const out: McpEntry[] = []
  for (const [name, body] of entries) {
    const entry = validateMcpEntry(name, body)
    if (!entry.ok) {
      return entry
    }
    out.push(entry.value)
  }
  return mcpOk(out)
}

function stdioFormBody(fields: Readonly<Record<string, string>>): McpValidation<Record<string, unknown>> {
  const body: Record<string, unknown> = { transport: 'stdio', command: fields.command?.trim() ?? '' }
  const args = parseJson(fields.args?.trim() || '[]')
  if (!args.ok) return mcpInvalid(args.message, 'args')
  body.args = args.value
  const cwd = fields.cwd?.trim()
  if (cwd !== undefined && cwd !== '') body.cwd = cwd
  const envRaw = fields.env?.trim()
  if (envRaw !== undefined && envRaw !== '') {
    const env = parseJson(envRaw)
    if (!env.ok) return mcpInvalid(env.message, 'env')
    body.env = env.value
  }
  return mcpOk(body)
}

function remoteFormBody(fields: Readonly<Record<string, string>>): McpValidation<Record<string, unknown>> {
  const body: Record<string, unknown> = {
    transport: fields.transport === 'sse' ? 'sse' : 'http',
    url: fields.url?.trim() ?? '',
  }
  const headersRaw = fields.headers?.trim()
  if (headersRaw !== undefined && headersRaw !== '') {
    const headers = parseJson(headersRaw)
    if (!headers.ok) return mcpInvalid(headers.message, 'headers')
    body.headers = headers.value
  }
  return mcpOk(body)
}

export function mcpEntryFromForm(fields: Readonly<Record<string, string>>): McpValidation<McpEntry> {
  const transport = fields.transport === 'http' || fields.transport === 'sse' ? fields.transport : 'stdio'
  const filled = transport === 'stdio' ? stdioFormBody(fields) : remoteFormBody(fields)
  if (!filled.ok) return filled
  const body = filled.value
  if (fields.timeout?.trim()) body.timeout = Number(fields.timeout.trim())
  return validateMcpEntry(fields.name?.trim() ?? '', body)
}
