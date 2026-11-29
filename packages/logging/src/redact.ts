import os from 'node:os'

const REDACTED = '[redacted]'
const REDACTED_URL = '[redacted-url]'
const MAX_STRING = 8 * 1024
const MAX_DEPTH = 8

/**
 * 键名（转小写并去掉 _ 和 -）以这些词结尾、或恰好等于 key 时，若值是字符串就替换为 [redacted]。
 * 只脱敏字符串：inputTokens 这类数值字段不是凭据，保持原样。
 */
const SECRET_KEY =
  /(apikey|accesskey|secretkey|privatekey|token|secret|password|passwd|authorization|cookie|credential|signature|bearer)s?$/

/** URL 类字段只留 origin：路径与查询串里经常藏着一次性 token 或内部服务地址。 */
const URL_KEY = /^(url|uri|href|endpoint|target|baseurl|server|address)$/

/** 任意字符串里的 http(s) / ws(s) 地址统一缩到 origin */
const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'<>()]+/gi
/** 查询串里的敏感参数（即使地址不是标准 URL，也把值换掉） */
const QUERY_SECRET =
  /([?&](?:api[-_]?key|key|token|access[-_]?token|refresh[-_]?token|password|secret|signature|authorization|code)=)[^&#\s"']*/gi
/** URL userinfo（user:password@host） */
const URL_USERINFO = /(\/\/)[^/@\s]+@/g
/** 常见凭据形状：Bearer 与几类 API key / JWT */
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]{10,}=*/gi
const KEY_SHAPES: readonly RegExp[] = [
  /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{10,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
]

const HOME = ((): string => {
  try {
    return os.homedir()
  } catch {
    return ''
  }
})()
const HOME_FORWARD = HOME.replace(/\\/g, '/')

function isSecretKey(key: string): boolean {
  const k = key.toLowerCase().replace(/[_-]/g, '')
  return k === 'key' || SECRET_KEY.test(k)
}

function isUrlKey(key: string): boolean {
  return URL_KEY.test(key.toLowerCase().replace(/[_-]/g, ''))
}

function truncate(s: string): string {
  return s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}…[truncated ${s.length - MAX_STRING}]` : s
}

/**
 * 回环与私网地址是内部服务：端口、路径、查询串都可能是凭据或本地拓扑，整段换掉。
 * 公网地址保留 origin（路径与查询串已去掉），留作排障索引。
 */
const PRIVATE_HOST =
  /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})$/i

/** 地址只留 scheme://host；非 web 协议与内网地址整段换掉，避免回显用户文件路径或内部服务。 */
function originOf(value: string): string {
  try {
    const url = new URL(value)
    if (url.host === '' || !/^(https?|wss?):$/.test(url.protocol)) return REDACTED_URL
    if (PRIVATE_HOST.test(url.hostname)) return REDACTED_URL
    return `${url.protocol}//${url.host}`
  } catch {
    return REDACTED_URL
  }
}

/** 字符串级脱敏：主目录、URL origin、查询串、userinfo、Bearer 与常见 key 形状。 */
function scrubText(value: string): string {
  let text = value
  if (HOME.length > 3 && text.includes(HOME)) text = text.split(HOME).join('~')
  if (HOME_FORWARD !== HOME && HOME.length > 3 && text.includes(HOME_FORWARD)) {
    text = text.split(HOME_FORWARD).join('~')
  }
  if (text.includes('://')) {
    text = text.replace(URL_IN_TEXT, (match) => {
      const url = match.replace(/[.,;:!?]+$/, '')
      return `${originOf(url)}${match.slice(url.length)}`
    })
  }
  if (text.includes('?') || text.includes('&')) text = text.replace(QUERY_SECRET, '$1[redacted]')
  if (text.includes('//')) text = text.replace(URL_USERINFO, '$1[redacted]@')
  if (/bearer/i.test(text)) text = text.replace(BEARER, 'Bearer [redacted]')
  for (const pattern of KEY_SHAPES) text = text.replace(pattern, REDACTED)
  return text
}

/** 值是整条地址时：URL 类字段只留 origin；其它字段里的地址已在 scrubText 里缩过。 */
function scrubUrlValue(value: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? originOf(value) : value
}

/** walk 的哨兵：叶子那一格已经就地算完，不用再往下走 */
const MISS = Symbol('miss')

function leafOf(value: unknown, key: string | null): unknown {
  if (typeof value === 'string') {
    if (key !== null && isSecretKey(key)) return REDACTED
    const cleaned = scrubText(value)
    return truncate(key !== null && isUrlKey(key) ? scrubUrlValue(cleaned) : cleaned)
  }
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'function' || typeof value === 'symbol') return undefined
  return MISS
}

type Walk = (value: unknown, depth: number, key: string | null) => unknown

/**
 * Error 转成可诊断的结构：name、message、稳定 code / type、stack、context / data，以及递归的 cause。
 * cause 链有深度与循环保护（走 walk 的同一套 seen/depth）。
 */
function errorOf(error: Error, walk: Walk, depth: number): Record<string, unknown> {
  const record = error as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {
    name: typeof record.name === 'string' ? truncate(scrubText(record.name)) : 'Error',
    message:
      typeof record.message === 'string' ? truncate(scrubText(record.message)) : truncate(scrubText(String(error))),
  }
  if (typeof record.code === 'string' && record.code !== '') out.code = truncate(scrubText(record.code))
  if (typeof record.type === 'string' && record.type !== '') out.type = truncate(scrubText(record.type))
  if (typeof record.stack === 'string') out.stack = truncate(scrubText(record.stack))
  if (record.context !== undefined) out.context = walk(record.context, depth + 1, 'context')
  if (record.data !== undefined) out.data = walk(record.data, depth + 1, 'data')
  if (record.cause !== undefined) out.cause = walk(record.cause, depth + 1, 'cause')
  if (Array.isArray(record.errors)) out.errors = record.errors.map((item) => walk(item, depth + 1, 'errors'))
  return out
}

/** 一层普通对象：丢掉脱敏后变成 undefined 的格（函数与 symbol 就是这种） */
function objectOf(source: object, walk: (item: unknown, key: string) => unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, item] of Object.entries(source)) {
    const next = walk(item, k)
    if (next !== undefined) out[k] = next
  }
  return out
}

/**
 * 返回脱敏后的深拷贝（输入不被修改）。同时：Error 转成 {name, message, code, type, stack, context, data, cause}；
 * 超长字符串截断；超过 8 层的对象替换为 '[depth]'；循环引用替换为 '[circular]'；bigint 转字符串；
 * 函数与 symbol 丢弃。URL 只留 origin，查询串/凭据形状/主目录路径在值级清洗。
 */
export function redactSecrets(value: unknown): unknown {
  const seen = new WeakSet<object>()
  const walk: Walk = (v, depth, key) => {
    const leaf = leafOf(v, key)
    if (leaf !== MISS) return leaf
    if (v === null || typeof v !== 'object') return v
    if (seen.has(v)) return '[circular]'
    if (depth >= MAX_DEPTH) return '[depth]'
    seen.add(v)
    if (v instanceof Error) return errorOf(v, walk, depth)
    if (Array.isArray(v)) return v.map((item) => walk(item, depth + 1, null))
    return objectOf(v, (item, k) => walk(item, depth + 1, k))
  }
  return walk(value, 0, null)
}
