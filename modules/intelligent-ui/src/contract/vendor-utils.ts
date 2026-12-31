import { INTELLIGENT_UI_LIBRARIES, type IntelligentUiLibrary } from './index'

const SRC_ATTR = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
const SCRIPT = 'script'
const SPACE_CODES = [0x20, 0x09, 0x0a, 0x0d, 0x0c, 0x0b, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]

function tagEndOf(text: string, start: number): number {
  let quote = 0
  for (let i = start; i < text.length; i++) {
    const char = text.charCodeAt(i)
    if (quote !== 0) {
      if (char === quote) quote = 0
    } else if (char === 34 || char === 39) {
      quote = char
    } else if (char === 62) {
      return i
    }
  }
  return -1
}

function srcOfTag(tag: string): string | null {
  const attr = SRC_ATTR.exec(tag)
  const value = (attr?.[1] ?? attr?.[2] ?? attr?.[3])?.trim()
  return value === undefined || value === '' ? null : value
}

function lowerCode(code: number): number {
  return code >= 65 && code <= 90 ? code + 32 : code
}

/** 不区分大小写地比较 `html` 从 `at` 起是否等于 `word`。 */
function wordAt(html: string, at: number, word: string): boolean {
  if (at + word.length > html.length) return false
  for (let i = 0; i < word.length; i++) {
    if (lowerCode(html.charCodeAt(at + i)) !== word.charCodeAt(i)) return false
  }
  return true
}

function isSpaceCode(code: number): boolean {
  for (const space of SPACE_CODES) if (code === space) return true
  return code >= 0x2000 && code <= 0x200a
}

/** `html` 在 `at` 处是不是开标签 `<script`，后面跟空白、`/` 或 `>`（不区分大小写）。 */
function startsScriptTag(html: string, at: number): boolean {
  if (html.charCodeAt(at) !== 60) return false
  if (!wordAt(html, at + 1, SCRIPT)) return false
  const next = html.charCodeAt(at + 1 + SCRIPT.length)
  return next === 47 || next === 62 || isSpaceCode(next)
}

/** 从 `from` 起找 `</script`（不区分大小写），找不到返回 -1。 */
function closingScriptAt(html: string, from: number): number {
  let pos = from
  while (pos < html.length) {
    const at = html.indexOf('</', pos)
    if (at < 0) return -1
    if (wordAt(html, at + 2, SCRIPT)) return at
    pos = at + 2
  }
  return -1
}

function nextAfterScript(html: string, from: number): number {
  const at = closingScriptAt(html, from)
  if (at < 0) return -1
  const end = tagEndOf(html, at)
  return end < 0 ? -1 : end + 1
}

function nextScriptOpen(html: string, from: number): number {
  let pos = from
  while (pos < html.length) {
    const open = html.indexOf('<', pos)
    if (open < 0) return -1
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4)
      if (end < 0) return -1
      pos = end + 3
      continue
    }
    if (startsScriptTag(html, open)) return open
    pos = open + 1
  }
  return -1
}

export function scriptSourcesOf(html: string): readonly string[] {
  const sources = new Set<string>()
  let pos = 0
  while (pos < html.length) {
    const open = nextScriptOpen(html, pos)
    if (open < 0) break
    const end = tagEndOf(html, open)
    if (end < 0) break
    const src = srcOfTag(html.slice(open, end + 1))
    if (src !== null) sources.add(src)
    const next = nextAfterScript(html, end + 1)
    if (next < 0) break
    pos = next
  }
  return [...sources]
}

export function librariesUsedBy(
  html: string,
  urlsOf: (library: IntelligentUiLibrary) => readonly string[],
): readonly IntelligentUiLibrary[] {
  // 先用子串做便宜预筛：真的用到某个库，它的地址就会原样出现在 HTML 里；一个都没出现
  // 就不必逐标签解析（一张 220 KB 的界面整段扫下来要几百 µs）。
  const candidates = INTELLIGENT_UI_LIBRARIES.filter((library) => urlsOf(library).some((url) => html.includes(url)))
  if (candidates.length === 0) return []
  const sources = new Set(scriptSourcesOf(html))
  return candidates.filter((library) => urlsOf(library).some((url) => sources.has(url)))
}
