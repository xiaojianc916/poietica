const VERBS: Readonly<Record<string, string>> = {
  apply_patch: '编辑',
  ask: '提问',
  ast_edit: '编辑',
  ast_grep: '搜索',
  bash: '运行',
  browser: '浏览',
  computer: '操作电脑',
  context_notes: '整理笔记',
  debug: '调试',
  edit: '编辑',
  eval: '运行代码',
  fetch: '获取',
  find: '查找',
  generate_image: '生成图片',
  glob: '查找',
  grep: '搜索',
  js: '运行脚本',
  learn: '学习',
  lsp: '查询语言服务',
  manage_skill: '管理技能',
  memory_edit: '更新记忆',
  new_context: '新建上下文',
  notebook: '运行笔记本',
  python: '运行脚本',
  read: '读取',
  recall: '回忆',
  reflect: '反思',
  rewind: '回退',
  search: '搜索',
  show_image: '展示图片',
  task: '派发任务',
  think: '思考',
  todo: '更新任务清单',
  web_search: '搜索',
  write: '写入',
}

const URL_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//
const RANGE_LIST = /^(?:\d+(?:-\d*)?|-\d+)(?:,(?:\d+(?:-\d*)?|-\d+))*$/
const PLAIN_SELECTOR = /^(?:raw|conflicts|img)$/i

function stringOf(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const found = Reflect.get(value, key)
  return typeof found === 'string' && found !== '' ? found : undefined
}

function stripSelector(raw: string): string {
  let path = raw
  let plain = false
  let ranged = false
  for (let step = 0; step < 3; step += 1) {
    const colon = path.lastIndexOf(':')
    if (colon <= 0) break
    const tail = path.slice(colon + 1)
    if (!plain && PLAIN_SELECTOR.test(tail)) {
      plain = true
      path = path.slice(0, colon)
      continue
    }
    if (!ranged && RANGE_LIST.test(tail)) {
      ranged = true
      path = path.slice(0, colon)
      continue
    }
    break
  }
  return path
}

export function readFilePathOf(input: unknown): string | undefined {
  const raw = stringOf(input, 'file_path') ?? stringOf(input, 'path')
  if (raw === undefined || URL_SCHEME.test(raw)) return undefined
  const path = stripSelector(raw)
  return path === '' ? undefined : path
}

export function toolVerb(name: string): string {
  return VERBS[name] ?? name
}

function firstLineOf(text: string): string | undefined {
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed !== '') return trimmed
  }
  return undefined
}

/** 没有意图时的末位规则：参数里第一个可读的字符串，取首行，跳过标记语言。 */
function primaryArgOf(input: unknown): string | undefined {
  if (input === null || typeof input !== 'object') return undefined
  for (const value of Object.values(input)) {
    if (typeof value !== 'string' || value.trim() === '' || value.startsWith('<')) continue
    const line = firstLineOf(value)
    if (line !== undefined) return line
  }
  return undefined
}

export function toolLine(name: string, input: unknown, intent?: string): string {
  const said = intent?.trim().replace(/\s*\.+$/, '')
  if (said !== undefined && said !== '') return said
  const subject = primaryArgOf(input)
  return subject === undefined ? toolVerb(name) : `${toolVerb(name)} ${subject}`
}
