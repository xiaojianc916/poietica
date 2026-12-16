import { INTELLIGENT_UI_LIBRARIES, type IntelligentUiLibrary } from '../contract'

/*
 * 从 <script> 标签里取 src（注释和 script 正文里的伪标签不算）：哪些随包库真的被界面引用。
 * 导出内嵌与宿主下发的 vendor 正文共用这一份语义。
 */
const SRC_ATTR = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
const SCRIPT_OPEN = /^<script(?=[\s/>])/i

function tagEndOf(text: string, start: number): number {
  const rest = text.slice(start)
  let quote = ''
  for (const [i, char] of Array.from(rest).entries()) {
    if (quote !== '') {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return start + i
    }
  }
  return -1
}

function closeOf(text: string, from: number): number {
  const index = text.slice(from).toLowerCase().indexOf('</script')
  if (index < 0) return -1
  const at = from + index
  const end = tagEndOf(text, at)
  return end < 0 ? -1 : end
}

function scriptAt(text: string, from: number): { end: number; src: string | null } | null {
  if (!SCRIPT_OPEN.test(text.slice(from, from + 8))) return null
  const end = tagEndOf(text, from)
  if (end < 0) return null
  const attr = SRC_ATTR.exec(text.slice(from, end + 1))
  const value = (attr?.[1] ?? attr?.[2] ?? attr?.[3])?.trim()
  return { end, src: value === undefined || value === '' ? null : value }
}

export function scriptSourcesOf(html: string): readonly string[] {
  const sources = new Set<string>()
  let pos = 0
  while (pos < html.length) {
    const open = html.indexOf('<', pos)
    if (open < 0) break
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4)
      if (end < 0) break
      pos = end + 3
      continue
    }
    const script = scriptAt(html, open)
    if (script === null) {
      pos = open + 1
      continue
    }
    if (script.src !== null) sources.add(script.src)
    const close = closeOf(html, script.end + 1)
    if (close < 0) break
    pos = close + 1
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
