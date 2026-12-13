/*
 * 设计令牌生成器（biome.json 认知复杂度例外：CSS 顺序扫描的分支集中在一处，便于逐行核对）：把现有 CSS 自定义属性编译成 nsh 的 theme.cssVars 与 TS 常量。
 *
 *   bun run tooling/nsh/tokens.ts         写入 nsh.json 的 theme/tailwind 与 tokens.generated.ts
 *   bun run tooling/nsh/tokens.ts --check 只检查是否漂移
 *
 * 只认 --ui-* / --ui-palette-* / --terminal-* / --cp-*；@property、@theme、::selection 之类不产令牌。
 * 值里的 var() 递归展开（同一主题内），保留 oklch/color-mix/calc 原样交给 nsh。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const TOKENS_DIR = path.join(ROOT, 'packages/design-system/src/tokens')
const APP = path.join(ROOT, 'apps/desktop')
const NSH_JSON = path.join(APP, 'nsh.json')
const TS_OUT = path.join(ROOT, 'packages/design-system/src/nsh/theme/tokens.generated.ts')

const FILES = [
  'palette.css',
  'typography.css',
  'scales.css',
  'controls.css',
  'rows.css',
  'layers.css',
  'light.css',
  'dark.css',
  'assistant.css',
  'semantic.css',
] as const

const PREFIXES = ['--ui-palette-', '--ui-', '--terminal-', '--cp-'] as const
const check = Bun.argv.includes('--check')

interface Declaration {
  readonly name: string
  readonly value: string
  /** 声明所在的选择器链（只用于判断主题/皮肤）。 */
  readonly chain: readonly string[]
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** 顺序扫描 CSS：收集自定义属性声明及其选择器链；不建完整 AST。 */
function collect(text: string, chain: string[], out: Declaration[]): void {
  let i = 0
  const length = text.length
  let bufferStart = 0

  while (i < length) {
    const char = text[i]
    if (char === '"' || char === "'") {
      const quote = char
      i += 1
      while (i < length && text[i] !== quote) {
        if (text[i] === '\\') i += 1
        i += 1
      }
      i += 1
      continue
    }

    if (char === '{') {
      const selector = text.slice(bufferStart, i).trim()
      let depth = 1
      let j = i + 1
      while (j < length && depth > 0) {
        const next = text[j]
        if (next === '{') depth += 1
        else if (next === '}') depth -= 1
        j += 1
      }
      const body = text.slice(i + 1, j - 1)
      collect(body, [...chain, selector], out)
      i = j
      bufferStart = i
      continue
    }

    if (char === ';') {
      const statement = text.slice(bufferStart, i).trim()
      const colon = statement.indexOf(':')
      if (colon > 0) {
        const name = statement.slice(0, colon).trim()
        const value = statement.slice(colon + 1).trim()
        if (PREFIXES.some((prefix) => name.startsWith(prefix))) {
          out.push({ name, value, chain })
        }
      }
      i += 1
      bufferStart = i
      continue
    }

    i += 1
  }
}

function flagOf(chain: readonly string[]): 'light' | 'dark' | 'both' {
  let light = false
  let dark = false
  for (const selector of chain) {
    if (/data-theme\s*=\s*['"]?dark/.test(selector)) dark = true
    if (/data-theme\s*=\s*['"]?light/.test(selector)) light = true
  }
  if (dark && !light) return 'dark'
  if (light && !dark) return 'light'
  return 'both'
}

function resolve(value: string, map: ReadonlyMap<string, string>, seen: ReadonlySet<string> = new Set()): string {
  return value.replace(
    /var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g,
    (whole, name: string, fallback?: string) => {
      if (seen.has(name)) return fallback?.trim() ?? whole
      const found = map.get(name)
      if (found === undefined) return fallback?.trim() ?? whole
      return resolve(found, map, new Set([...seen, name]))
    },
  )
}

function build(): { light: Map<string, string>; dark: Map<string, string>; warnings: string[] } {
  const declarations: Declaration[] = []
  for (const file of FILES) {
    const text = stripComments(readFileSync(path.join(TOKENS_DIR, file), 'utf8'))
    collect(text, [file], declarations)
  }

  const light = new Map<string, string>()
  const dark = new Map<string, string>()
  for (const declaration of declarations) {
    const flag = flagOf(declaration.chain)
    if (flag !== 'dark') light.set(declaration.name, declaration.value)
    if (flag !== 'light') dark.set(declaration.name, declaration.value)
  }

  const warnings: string[] = []
  for (const [name, value] of light) light.set(name, resolve(value, light))
  for (const [name, value] of dark) dark.set(name, resolve(value, dark))
  for (const [name, value] of light) if (value.includes('var(')) warnings.push(`light ${name}: ${value}`)
  for (const [name, value] of dark) if (value.includes('var(')) warnings.push(`dark ${name}: ${value}`)
  return { light, dark, warnings }
}

const UI_PREFIX = '--ui-'
const PALETTE_PREFIX = '--ui-palette-'

function tokenName(name: string): string | null {
  if (name.startsWith(PALETTE_PREFIX)) return name.slice(2)
  if (name.startsWith(UI_PREFIX)) return name.slice(UI_PREFIX.length)
  if (name.startsWith('--terminal-')) return name.slice(2)
  if (name.startsWith('--cp-')) return name.slice(2)
  return null
}

function isThemeValue(value: string): boolean {
  return !/^(initial|inherit|unset|revert)$/i.test(value.trim())
}

function remToPoints(value: string): number | null {
  const match = /^(-?[\d.]+)rem$/.exec(value.trim())
  return match ? Number(match[1]) * 16 : null
}

function pxToPoints(value: string): number | null {
  const match = /^(-?[\d.]+)px$/.exec(value.trim())
  return match ? Number(match[1]) : null
}

function pointsOf(value: string | undefined): number | null {
  if (value === undefined) return null
  return pxToPoints(value) ?? remToPoints(value)
}

const { light, dark, warnings } = build()
const allNames = [...new Set([...light.keys(), ...dark.keys()])].sort()

const common: Record<string, string> = {}
const lightOnly: Record<string, string> = {}
const darkOnly: Record<string, string> = {}
for (const cssName of allNames) {
  const name = tokenName(cssName)
  if (name === null) continue
  const lightValue = light.get(cssName)
  const darkValue = dark.get(cssName)
  if (lightValue === undefined || darkValue === undefined) continue
  if (!isThemeValue(lightValue) || !isThemeValue(darkValue)) continue
  /* 依赖运行期元素的令牌（currentColor、外壳注入的 --ui-row-icon-center）不是可编译的固定值。 */
  if (/var\(|currentColor/.test(lightValue) || /var\(|currentColor/.test(darkValue)) continue
  if (lightValue === darkValue) common[name] = lightValue
  else {
    lightOnly[name] = lightValue
    darkOnly[name] = darkValue
  }
}

const radius = {
  sm: pointsOf(light.get('--ui-radius-sm')),
  md: pointsOf(light.get('--ui-radius-md')),
  lg: pointsOf(light.get('--ui-radius-lg')),
  xl: pointsOf(light.get('--ui-radius-xl')),
  '2xl': pointsOf(light.get('--ui-radius-2xl')),
  full: pointsOf(light.get('--ui-radius-full')),
}

const fontSize = {
  micro: [pointsOf(light.get('--ui-font-size-micro')) ?? 10, 16] as const,
  caption: [pointsOf(light.get('--ui-font-size-caption')) ?? 11, 16] as const,
}

const ease = (value: string | undefined): number[] | null => {
  if (value === undefined) return null
  const match = /cubic-bezier\(([^)]+)\)/.exec(value)
  if (!match) return null
  const points = match[1]!.split(',').map((part) => Number(part.trim()))
  return points.length === 4 && points.every(Number.isFinite) ? points : null
}

const nshJson = JSON.parse(readFileSync(NSH_JSON, 'utf8')) as Record<string, unknown>
nshJson.theme = { cssVars: { theme: common, light: lightOnly, dark: darkOnly } }

const fontSans = light.get('--ui-font-sans')
const fontMono = light.get('--ui-font-mono')
nshJson.tailwind = {
  ...(nshJson.tailwind as Record<string, unknown> | undefined),
  fontFamily: {
    ...(fontSans === undefined ? {} : { sans: fontSans }),
    ...(fontMono === undefined ? {} : { mono: fontMono }),
  },
  fontSize: Object.fromEntries(Object.entries(fontSize).filter(([, value]) => Number.isFinite(value[0]))),
  radius: Object.fromEntries(Object.entries(radius).filter(([, value]) => value !== null)),
  ease: Object.fromEntries(
    Object.entries({
      standard: ease(light.get('--ui-ease-standard')),
      emphasized: ease(light.get('--ui-ease-emphasized')),
      exit: ease(light.get('--ui-ease-exit')),
    }).filter(([, value]) => value !== null),
  ),
}

const ts = `// 由 tooling/nsh/tokens.ts 生成；不要手改。
// 令牌名与 nsh 的 token(name) 一致：--ui-background → background，--cp-control → cp-control。

export const TOKEN_COMMON = ${JSON.stringify(common, null, 2)} as const
export const TOKEN_LIGHT = ${JSON.stringify(lightOnly, null, 2)} as const
export const TOKEN_DARK = ${JSON.stringify(darkOnly, null, 2)} as const

export const TOKEN_LIGHT_ALL = { ...TOKEN_COMMON, ...TOKEN_LIGHT } as const
export const TOKEN_DARK_ALL = { ...TOKEN_COMMON, ...TOKEN_DARK } as const

export type TokenName = keyof typeof TOKEN_LIGHT_ALL
`

const jsonText = `${JSON.stringify(nshJson, null, 2)}\n`
const currentJson = readFileSync(NSH_JSON, 'utf8')
const currentTs = (() => {
  try {
    return readFileSync(TS_OUT, 'utf8')
  } catch {
    return ''
  }
})()

function formatWithBun(files: readonly string[]): void {
  const result = Bun.spawnSync(['bun', 'fmt', ...files], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] })
  if (result.exitCode !== 0) throw new Error(`bun fmt failed: ${result.stderr.toString()}`)
}

if (check) {
  /* 不能放在 .artifacts：bun fmt 尊重 .gitignore，被忽略的目录不会被格式化。 */
  const temp = mkdtempSync(path.join(tmpdir(), 'poietica-tokens-'))
  const tempJson = path.join(temp, 'nsh.json')
  const tempTs = path.join(temp, 'tokens.generated.ts')
  writeFileSync(tempJson, jsonText)
  writeFileSync(tempTs, ts)
  formatWithBun([tempJson, tempTs])
  const stale = currentJson !== readFileSync(tempJson, 'utf8') || currentTs !== readFileSync(tempTs, 'utf8')
  rmSync(temp, { recursive: true, force: true })
  if (stale) {
    console.error('nsh 令牌生成物已漂移：运行 bun run nsh:tokens')
    process.exitCode = 1
  }
  if (warnings.length > 0) console.warn(`未解析的 var() ${warnings.length} 条`)
} else {
  mkdirSync(path.dirname(TS_OUT), { recursive: true })
  writeFileSync(NSH_JSON, jsonText)
  writeFileSync(TS_OUT, ts)
  formatWithBun([NSH_JSON, TS_OUT])
  console.log(
    `tokens: common ${Object.keys(common).length}, light ${Object.keys(lightOnly).length}, dark ${Object.keys(darkOnly).length}`,
  )
  if (warnings.length > 0) console.warn(`未解析的 var() ${warnings.length} 条：\n${warnings.slice(0, 10).join('\n')}`)
}
