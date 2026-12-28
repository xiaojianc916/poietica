const VERBS: Readonly<Record<string, string>> = {
  apply_patch: '编辑',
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

const SUBJECT_KEYS = ['file_path', 'path', 'command', 'cmd', 'pattern', 'query', 'url', 'objective', 'prompt'] as const

function stringOf(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const found = Reflect.get(value, key)
  return typeof found === 'string' && found !== '' ? found : undefined
}

function subjectOf(input: unknown): string | undefined {
  for (const key of SUBJECT_KEYS) {
    const found = stringOf(input, key)
    if (found !== undefined) return found
  }
  return undefined
}

export function toolSubject(input: unknown): string | undefined {
  return subjectOf(input)
}

export function toolLine(name: string, input: unknown): string {
  const verb = VERBS[name]
  const subject = subjectOf(input)
  const head = verb ?? name
  return subject === undefined ? head : `${head} ${subject}`
}
