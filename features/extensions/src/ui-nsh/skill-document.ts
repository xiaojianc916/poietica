/*
 * 技能文档（SKILL.md）的 frontmatter 读取与路径换算（逐字搬自 `ui/skill-document.ts` 与 `ui/skill-document-pane.tsx` 的路径工具）。
 * nsh 侧不依赖 DOM 的 Prose；只留纯数据，供右坞的技能文档面板与单测共用。
 */

export interface SkillDocumentFacts {
  readonly name: string
  readonly description: string | undefined
  readonly body: string
  readonly type: string | undefined
  readonly whenToUse: string | undefined
  readonly disableModelInvocation: boolean
  /** SKILL.md 自己报的毛病（缺 frontmatter、没写 name……）。 */
  readonly issues: readonly string[]
}

export interface SkillDocumentView {
  readonly markdown: string
  readonly name: string
  /** 名册里报的那条路径：可能是 SKILL.md 本身，也可能只是目录。 */
  readonly path: string
  readonly facts: SkillDocumentFacts
}

const TEXT = /^(.*)$/u

function scalar(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === 'null' || trimmed === '~') return undefined
  return trimmed.replace(/^['"]|['"]$/gu, '').trim()
}

function field(lines: readonly string[], closing: number, keys: readonly string[]): string | undefined {
  const wanted = new Set(keys)
  for (const line of lines.slice(1, closing)) {
    const at = line.indexOf(':')
    if (at < 0 || line.startsWith(' ') || line.startsWith('\t') || line.startsWith('-')) continue
    if (!wanted.has(line.slice(0, at).trim())) continue
    const value = scalar(line.slice(at + 1))
    if (value !== undefined) return value
  }
  return undefined
}

export function skillDocumentFacts(markdown: string): SkillDocumentFacts {
  const lines = markdown.split(/\r?\n/)
  const issues: string[] = []
  if (lines[0]?.trim() !== '---') {
    const first = lines.map((line) => line.trim()).find((line) => line !== '')
    return {
      name: '',
      description: first === undefined || !TEXT.test(first) ? undefined : first,
      body: markdown.trim(),
      type: undefined,
      whenToUse: undefined,
      disableModelInvocation: false,
      issues: ['SKILL.md 缺少 YAML frontmatter。'],
    }
  }
  const closing = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (closing < 0) {
    return {
      name: '',
      description: undefined,
      body: '',
      type: undefined,
      whenToUse: undefined,
      disableModelInvocation: false,
      issues: ['SKILL.md 缺少 frontmatter 结束分隔符。'],
    }
  }
  const body = lines
    .slice(closing + 1)
    .join('\n')
    .trim()
  const name = field(lines, closing, ['name']) ?? ''
  const description = field(lines, closing, ['description'])
  const type = field(lines, closing, ['type'])
  const whenToUse = field(lines, closing, ['whenToUse', 'when-to-use', 'when_to_use'])
  const disableModelInvocation = ['disableModelInvocation', 'disable-model-invocation', 'disable_model_invocation']
    .map((key) => field(lines, closing, [key]))
    .includes('true')

  if (name === '') issues.push('目录型 SKILL.md 必须声明 name。')
  if (description === undefined) issues.push('目录型 SKILL.md 必须声明 description。')
  if (type !== undefined && !['prompt', 'inline', 'flow'].includes(type)) {
    issues.push(`当前 agent 不支持 type: ${type}。`)
  }
  return { name, description, body, type, whenToUse, disableModelInvocation, issues }
}

export function skillDocumentOf(
  skill: { readonly name: string; readonly path: string },
  markdown: string,
): SkillDocumentView {
  const facts = skillDocumentFacts(markdown)
  return { markdown, name: facts.name === '' ? skill.name : facts.name, path: skill.path, facts }
}

/** 名册路径可能只是技能目录（本机安装只报目录），也可能已经是 SKILL.md。 */
export function documentPath(path: string): string {
  if (/\.md$/i.test(path)) return path
  const separator = path.includes('\\') ? '\\' : '/'
  return `${path.replace(/[\\/]+$/, '')}${separator}SKILL.md`
}

export interface PathCrumb {
  readonly key: string
  readonly label: string
}

export function pathCrumbs(path: string): readonly PathCrumb[] {
  let prefix = ''
  return path
    .split(/[\\/]/)
    .filter((segment) => segment !== '')
    .map((label) => {
      prefix = prefix === '' ? label : `${prefix}/${label}`
      return { key: prefix, label }
    })
}
