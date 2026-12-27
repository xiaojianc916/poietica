import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.bun-cache',
  '.tsbuild',
  '.probe-home',
  'dist',
  'out',
  'release',
  'coverage',
  'docs',
  '.scratch',
  'script',
])

const UI_PREFIXES = [
  'features/',
  'packages/design-system/src/',
  'packages/workbench/src/',
  'apps/desktop/src/',
] as const

const TERMS: readonly { readonly pattern: RegExp; readonly rule: string; readonly message: string }[] = [
  { pattern: /聊天/u, rule: 'L1', message: '对话不写作「聊天」' },
  { pattern: /项目/u, rule: 'L2', message: '工作区不写作「项目」' },
  { pattern: /(请先|请输入)/u, rule: 'L3', message: '去掉「请」字仪式用语' },
  { pattern: /\p{Script=Han}\s*\.\.\./u, rule: 'L4', message: '省略号写作「…」' },
]

const LABEL_TERMINAL_PERIOD = /(?:label|placeholder|accessibilityLabel)="[^"]*\p{Script=Han}[^"]*。"/u
const PLACEHOLDER_ELLIPSIS = /placeholder="[^"]*…"/u

const violations: string[] = []
const files: string[] = []

for (const entry of new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: ROOT, onlyFiles: true })) {
  const rel = entry.replace(/\\/g, '/')
  if (rel.split('/').some((part: string) => SKIP_DIRS.has(part))) continue
  if (!UI_PREFIXES.some((prefix) => rel.startsWith(prefix))) continue
  if (rel.includes('__tests__') || /\.test\.tsx?$/u.test(rel) || rel.includes('.generated.')) continue
  files.push(rel)
}

for (const file of files) {
  const lines = (await Bun.file(path.join(ROOT, file)).text()).split('\n')
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim()
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue
    for (const term of TERMS) {
      if (term.pattern.test(line)) violations.push(`${term.rule} ${file}:${index + 1}: ${trimmed}`)
    }
    if (LABEL_TERMINAL_PERIOD.test(line)) violations.push(`L5 ${file}:${index + 1}: ${trimmed}`)
    if (PLACEHOLDER_ELLIPSIS.test(line)) violations.push(`L6 ${file}:${index + 1}: ${trimmed}`)
  }
}

if (violations.length > 0) {
  console.error(`interface-copy：${violations.length} 处不符合界面语言规则`)
  for (const violation of violations) console.error(`  ${violation}`)
  process.exit(1)
}

console.log(`interface-copy：通过（TS/TSX ${files.length} 份）`)
