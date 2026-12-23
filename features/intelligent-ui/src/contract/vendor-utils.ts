import { INTELLIGENT_UI_LIBRARIES, type IntelligentUiLibrary } from './index'

const SRC_ATTR = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
const SCRIPT_OPEN = /^<script(?=[\s/>])/i
const SCRIPT_CLOSE = '</script'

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

function nextAfterScript(lower: string, html: string, from: number): number {
  const at = lower.indexOf(SCRIPT_CLOSE, from)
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
    if (SCRIPT_OPEN.test(html.slice(open, open + 8))) return open
    pos = open + 1
  }
  return -1
}

export function scriptSourcesOf(html: string): readonly string[] {
  const sources = new Set<string>()
  let lower: string | null = null
  let pos = 0
  while (pos < html.length) {
    const open = nextScriptOpen(html, pos)
    if (open < 0) break
    const end = tagEndOf(html, open)
    if (end < 0) break
    const src = srcOfTag(html.slice(open, end + 1))
    if (src !== null) sources.add(src)
    lower ??= html.toLowerCase()
    const next = nextAfterScript(lower, html, end + 1)
    if (next < 0) break
    pos = next
  }
  return [...sources]
}

export function librariesUsedBy(
  html: string,
  urlsOf: (library: IntelligentUiLibrary) => readonly string[],
): readonly IntelligentUiLibrary[] {
  const sources = new Set(scriptSourcesOf(html))
  return INTELLIGENT_UI_LIBRARIES.filter((library) => urlsOf(library).some((url) => sources.has(url)))
}
