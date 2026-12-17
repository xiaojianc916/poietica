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

const COLOR_EXCEPTIONS: Readonly<Record<string, string>> = {
  'packages/design-system/src/nsh/agent-face.tsx': 'agent 身份配色是数据色，不随主题变化',
  'features/intelligent-ui/src/ui-nsh/token-css.ts': 'WebView 文档的 CSS 令牌桥',
  'features/intelligent-ui/src/ui-nsh/shell.ts': 'WebView 文档的基础样式表',
  'features/browser/src/ui-nsh/picker-runtime.ts': '注入 WebView 页面的元素拾取样式',
}

const UI_PREFIXES = [
  'features/',
  'packages/design-system/src/',
  'packages/workbench/src/',
  'apps/desktop/src/',
] as const
const LITERAL_COLOR = /(#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\()/
const PALETTE_CLASS =
  /\b(?:bg|text|border|ring|fill|stroke)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/
const CSS_VAR_REFERENCE = /var\(--(?:ui|cp)-[a-zA-Z0-9-]+/
const MASK_PROPS = /^(?:-webkit-)?mask/

const violations: string[] = []
const tsxFiles: string[] = []

for (const entry of new Bun.Glob('**/*.tsx').scanSync({ cwd: ROOT, onlyFiles: true })) {
  const rel = entry.replace(/\\/g, '/')
  if (rel.split('/').some((part: string) => SKIP_DIRS.has(part))) continue
  if (!UI_PREFIXES.some((prefix) => rel.startsWith(prefix))) continue
  if (rel.includes('__tests__') || rel.includes('/spikes/') || rel.endsWith('.test.tsx')) continue
  tsxFiles.push(rel)
}

for (const file of tsxFiles) {
  const lines = (await Bun.file(path.join(ROOT, file)).text()).split('\n')
  for (const [index, line] of lines.entries()) {
    if (/^\s*(\/\/|\*)/.test(line)) continue
    const trimmed = line.trim()
    const nearMask = lines
      .slice(Math.max(0, index - 1), index + 2)
      .some((near) => near.includes('maskImage') || near.includes('maskImage:'))
    if (COLOR_EXCEPTIONS[file] === undefined && LITERAL_COLOR.test(line) && !MASK_PROPS.test(trimmed) && !nearMask) {
      violations.push(`S1 ${file}:${index + 1}: ${trimmed}`)
    }
    if (CSS_VAR_REFERENCE.test(line)) {
      violations.push(`S2 ${file}:${index + 1}: ${trimmed}`)
    }
    if (PALETTE_CLASS.test(line)) {
      violations.push(`S3 ${file}:${index + 1}: ${trimmed}`)
    }
  }
}

if (violations.length > 0) {
  console.error(`style-boundaries：${violations.length} 处越界`)
  for (const violation of violations) console.error(`  ${violation}`)
  process.exit(1)
}

console.log(`style-boundaries：通过（TSX ${tsxFiles.length} 份）`)
