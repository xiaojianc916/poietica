const TAG_BODY = String.raw`(?:=[\t\n\f\r ]*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*)|[^>])*`
const HTML_CSS_SOURCE = new RegExp(
  String.raw`<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<script(?=[\s/>])(${TAG_BODY})(?:>|$)([\s\S]*?)(?:<\/script\s*>|$)|<style(?=[\s/>])${TAG_BODY}(?:>|$)([\s\S]*?)(?:<\/style\s*>|$)|<[a-z](${TAG_BODY})`,
  'gi',
)
const TAG_STYLE =
  /\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))|=\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*)/gi
const SCRIPT_STYLE =
  /<!--[\s\S]*?(?:-->|$)|<style(?=[\s/>])[^>]*(?:>|$)([\s\S]*?)(?:<\/style\s*>|$)|\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))/gi
const VIEWPORT_HEIGHT_LENGTH = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?[sld]?v(?:h|b|max)(?![\w-])`
const VIEWPORT_HEIGHT_UNIT = new RegExp(String.raw`(?<![\w.+/\\-])${VIEWPORT_HEIGHT_LENGTH}`, 'i')
const VIEWPORT_HEIGHT_HINT = /v(?:h|b|max)/i
const CSS_VIEWPORT_HEIGHT_UNIT = new RegExp(
  String.raw`\\[\s\S][\w-]*|url\((?!\s*["'])[^)]*\)?|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n\f])*"?|'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n\f])*'?|((?<![\w.+\\-])${VIEWPORT_HEIGHT_LENGTH})`,
  'gi',
)

const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeHtmlAttribute(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+);|#(\d+);|([a-z]+);)/gi, (match, hex, dec, name) => {
    if (typeof hex === 'string') return String.fromCodePoint(Number.parseInt(hex, 16))
    if (typeof dec === 'string') return String.fromCodePoint(Number.parseInt(dec, 10))
    return NAMED_ENTITIES[String(name).toLowerCase()] ?? match
  })
}

function findInCss(css: string): string | undefined {
  for (const [, found] of css.matchAll(CSS_VIEWPORT_HEIGHT_UNIT)) {
    if (found !== undefined) return found
  }
  return undefined
}

function findInStyleAttributes(tag: string): string | undefined {
  for (const [, ...values] of tag.matchAll(TAG_STYLE)) {
    for (const css of values) {
      const found = css === undefined ? undefined : findInCss(decodeHtmlAttribute(css))
      if (found !== undefined) return found
    }
  }
  return undefined
}

function findInScript(script: string): string | undefined {
  for (const [, ...captures] of script.matchAll(SCRIPT_STYLE)) {
    for (const css of captures) {
      const found = css === undefined ? undefined : VIEWPORT_HEIGHT_UNIT.exec(css)?.[0]
      if (found !== undefined) return found
    }
  }
  return undefined
}

export function viewportHeightUnitIn(html: string): string | null {
  if (!VIEWPORT_HEIGHT_HINT.test(html)) return null
  for (const [, scriptTag, script, sheet, tag] of html.matchAll(HTML_CSS_SOURCE)) {
    const found =
      script !== undefined
        ? (findInStyleAttributes(scriptTag ?? '') ?? findInScript(script))
        : tag !== undefined
          ? findInStyleAttributes(tag)
          : findInCss(sheet ?? '')
    if (found !== undefined) return found
  }
  return null
}

export interface LocalImageRef {
  readonly start: number
  readonly end: number
  readonly raw: string
}

const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i
const LOCAL_IMAGE_HINT = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)/i
const PLAIN_TEXT_ATTR = /^(?:title|alt|placeholder|aria-label|aria-description)$/i
const RAW_TEXT_ELEMENT = /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)$/i
const VISIBLE_TEXT_ELEMENT = /^(?:textarea|title|xmp|iframe|noembed|noframes|noscript)$/i
const IMAGE_ATTR = /^(?:src|poster|background)$/i
const REMOTE_SCHEME = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i

function tagEndOf(html: string, from: number): number {
  let quote = ''
  for (let i = from; i < html.length; i++) {
    const char = html[i]
    if (quote !== '') {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return i
    }
  }
  return -1
}

function trimmedSpan(html: string, start: number, end: number): { start: number; end: number } | null {
  let left = start
  let right = end
  while (left < right && /\s/.test(html[left] ?? '')) left += 1
  while (right > left && /\s/.test(html[right - 1] ?? '')) right -= 1
  return left < right ? { start: left, end: right } : null
}

function localImagePath(raw: string): boolean {
  const value = raw.trim()
  if (value === '' || value.startsWith('#') || /[\r\n<>]/.test(value)) return false
  const drive = /^[a-z]:[\\/]/i.test(value)
  if (REMOTE_SCHEME.test(value) && !drive && !/^file:/i.test(value)) return false
  const bare = value.replace(/\\(.)/g, '$1')
  const path = bare.replace(/[?#].*$/u, '')
  return IMAGE_EXTENSION.test(path)
}

function collectCssUrls(html: string, css: string, baseOffset: number, out: LocalImageRef[]): void {
  const scanner =
    /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n\f])*"?|'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n\f])*'?|url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi
  for (const match of css.matchAll(scanner)) {
    if (!/^url\(/i.test(match[0])) continue
    const raw = match[1] ?? match[2] ?? match[3]
    if (raw === undefined || !localImagePath(raw)) continue
    const innerAt = match[0].indexOf(raw, 4)
    if (innerAt < 0) continue
    const span = trimmedSpan(html, baseOffset + match.index + innerAt, baseOffset + match.index + innerAt + raw.length)
    if (span !== null) out.push({ ...span, raw: html.slice(span.start, span.end) })
  }
}

function collectScriptStrings(html: string, body: string, baseOffset: number, out: LocalImageRef[]): void {
  const scanner = /"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n])*"|'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n])*'|`(?:\\.|[^`\\])*`/g
  for (const match of body.matchAll(scanner)) {
    const quote = match[0][0]
    if (match[0].length < 2 || match[0][match[0].length - 1] !== quote) continue
    const raw = match[0].slice(1, -1)
    if (quote === '`' && raw.includes('${')) continue
    if (!localImagePath(raw)) continue
    const span = trimmedSpan(html, baseOffset + match.index + 1, baseOffset + match.index + match[0].length - 1)
    if (span !== null) out.push({ ...span, raw: html.slice(span.start, span.end) })
  }
}

function collectSrcset(html: string, start: number, end: number, out: LocalImageRef[]): void {
  const value = html.slice(start, end)
  const candidate = /(?:^|,)\s*([^\s,]+)/g
  for (const part of value.matchAll(candidate)) {
    const raw = part[1]
    if (raw === undefined || !localImagePath(raw)) continue
    const at = start + part.index + part[0].lastIndexOf(raw)
    out.push({ start: at, end: at + raw.length, raw })
  }
}

function collectAttr(
  html: string,
  start: number,
  end: number,
  name: string,
  tagName: string,
  out: LocalImageRef[],
): void {
  if (PLAIN_TEXT_ATTR.test(name)) return
  const value = html.slice(start, end)
  if (IMAGE_ATTR.test(name) || (tagName.toLowerCase() === 'image' && /^(?:href|xlink:href)$/i.test(name))) {
    if (localImagePath(value)) out.push({ start, end, raw: value })
    return
  }
  if (/^style$/i.test(name)) {
    collectCssUrls(html, value, start, out)
    return
  }
  if (/^srcset$/i.test(name)) collectSrcset(html, start, end, out)
}

function collectAttributes(html: string, tagStart: number, tag: string, tagName: string, out: LocalImageRef[]): void {
  const body = tag.slice(1 + tagName.length, -1)
  const attr = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  for (const match of body.matchAll(attr)) {
    const name = match[1] ?? ''
    const value = match[2] ?? match[3] ?? match[4]
    if (value === undefined) continue
    const valueAt = body.indexOf(value, match.index + name.length)
    if (valueAt < 0) continue
    const start = tagStart + 1 + tagName.length + valueAt
    collectAttr(html, start, start + value.length, name, tagName, out)
  }
}

function skipToken(html: string, from: number, token: string, advance: number): number {
  const end = html.indexOf(token, from)
  return end < 0 ? html.length : end + advance
}

function skipSpecial(html: string, lt: number): number | null {
  if (html.startsWith('<!--', lt)) return skipToken(html, lt + 4, '-->', 3)
  if (html.startsWith('<![CDATA[', lt)) return skipToken(html, lt + 9, ']]>', 3)
  if (html[lt + 1] === '!' || html[lt + 1] === '?') {
    const end = tagEndOf(html, lt + 1)
    return end < 0 ? html.length : end + 1
  }
  if (html[lt + 1] === '/') {
    const end = tagEndOf(html, lt + 2)
    return end < 0 ? html.length : end + 1
  }
  return null
}

function closingOf(html: string, tagName: string, bodyStart: number): { bodyEnd: number; next: number } {
  const close = new RegExp(String.raw`</${tagName}(?=[\s/>])`, 'gi')
  close.lastIndex = bodyStart
  const closing = close.exec(html)
  if (closing === null) return { bodyEnd: html.length, next: html.length }
  return { bodyEnd: closing.index, next: closing.index + closing[0].length }
}

function collectRawText(html: string, tagName: string, bodyStart: number, out: LocalImageRef[]): number {
  const { bodyEnd, next } = closingOf(html, tagName, bodyStart)
  if (VISIBLE_TEXT_ELEMENT.test(tagName)) return next
  const body = html.slice(bodyStart, bodyEnd)
  if (/^style$/i.test(tagName)) collectCssUrls(html, body, bodyStart, out)
  else if (/^script$/i.test(tagName)) collectScriptStrings(html, body, bodyStart, out)
  return next
}

export function localImageRefs(html: string): readonly LocalImageRef[] {
  if (!LOCAL_IMAGE_HINT.test(html)) return []
  const refs: LocalImageRef[] = []
  let pos = 0
  while (pos < html.length) {
    const lt = html.indexOf('<', pos)
    if (lt < 0) break
    const special = skipSpecial(html, lt)
    if (special !== null) {
      pos = special
      continue
    }
    const head = /^<([a-z][^\s"'<>/=]*)/i.exec(html.slice(lt, lt + 128))
    if (head === null) {
      pos = lt + 1
      continue
    }
    const tagName = head[1] ?? ''
    const tagEnd = tagEndOf(html, lt + 1 + tagName.length)
    const tag = html.slice(lt, tagEnd < 0 ? html.length : tagEnd + 1)
    const bodyStart = tagEnd < 0 ? html.length : tagEnd + 1
    if (RAW_TEXT_ELEMENT.test(tagName)) {
      pos = collectRawText(html, tagName, bodyStart, refs)
      continue
    }
    collectAttributes(html, lt, tag, tagName, refs)
    pos = bodyStart
  }
  return dedupeRefs(refs)
}

function dedupeRefs(refs: readonly LocalImageRef[]): readonly LocalImageRef[] {
  const seen = new Set<string>()
  const unique: LocalImageRef[] = []
  for (const ref of refs) {
    const key = `${String(ref.start)}:${String(ref.end)}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(ref)
  }
  return unique.sort((left, right) => left.start - right.start)
}
