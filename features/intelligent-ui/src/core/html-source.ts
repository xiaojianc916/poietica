import type { Stats } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { INTELLIGENT_UI_HTML_MAX, INTELLIGENT_UI_IMAGE_MAX, INTELLIGENT_UI_PAGE_MAX } from '../contract'
import { localImageRefs, viewportHeightUnitIn } from '../contract/html'

export interface ViewSourceInput {
  readonly html?: string | undefined
  readonly path?: string | undefined
}

export interface ViewSource {
  readonly html: string
  readonly source: 'html' | 'path'
  readonly resolved: boolean
}

function mib(bytes: number): string {
  return `${(Math.ceil((bytes * 10) / (1024 * 1024)) / 10).toFixed(1)} MiB`
}

function isInsideDir(base: string, target: string): boolean {
  const rel = path.relative(base, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function decodeReference(raw: string): string {
  const trimmed = raw.trim()
  const unescaped = trimmed.replace(/\\\\/g, '\\')
  const withoutFile = /^file:\/\/\//i.test(unescaped)
    ? /^file:\/\/\/[a-z]:[\\/]/i.test(unescaped)
      ? unescaped.slice('file:///'.length)
      : unescaped.slice('file://'.length)
    : unescaped
  try {
    return decodeURIComponent(withoutFile)
  } catch {
    return withoutFile
  }
}

function isAbsoluteReference(value: string): boolean {
  return path.isAbsolute(value) || /^[a-z]:[\\/]/i.test(value)
}

function skipSvgProlog(text: string): string {
  if (text.startsWith('<?')) {
    const end = text.indexOf('?>', 2)
    return end < 0 ? '' : text.slice(end + 2)
  }
  if (text.startsWith('<!--')) {
    const end = text.indexOf('-->', 4)
    return end < 0 ? '' : text.slice(end + 3)
  }
  if (text.slice(0, 9).toLowerCase() === '<!doctype') {
    const end = text.indexOf('>', 9)
    return end < 0 ? '' : text.slice(end + 1)
  }
  return text
}

function hasSvgRoot(text: string): boolean {
  let rest = text.trimStart()
  for (let step = 0; step < 64; step++) {
    const next = skipSvgProlog(rest)
    if (next === rest) return /^<svg[ \t\r\n/>]/.test(rest)
    if (next === '') return false
    rest = next.trimStart()
  }
  return false
}

function imageMimeOf(bytes: Buffer): string | null {
  const head = bytes.subarray(0, 12)
  const latin = head.toString('latin1')
  if (latin.startsWith('\x89PNG')) return 'image/png'
  if (latin.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (latin.startsWith('GIF8')) return 'image/gif'
  if (latin.startsWith('\0\0\x01\0')) return 'image/x-icon'
  if (latin.startsWith('BM') && latin.slice(6, 10) === '\0\0\0\0') return 'image/bmp'
  if (latin.startsWith('RIFF') && latin.slice(8, 12) === 'WEBP') return 'image/webp'
  if (/^ftyp(?:avif|avis|mif1)$/.test(latin.slice(4, 12))) return 'image/avif'
  if (hasSvgRoot(bytes.subarray(0, 4096).toString('utf8'))) return 'image/svg+xml'
  return null
}

async function resolveReferencePath(raw: string, baseDir: string): Promise<string[]> {
  const decoded = decodeReference(raw)
  const withoutSuffix = decoded.replace(/[?#].*$/u, '')
  const candidates = new Set<string>()
  if (isAbsoluteReference(withoutSuffix)) candidates.add(path.normalize(withoutSuffix))
  else candidates.add(path.resolve(baseDir, withoutSuffix))
  const original = raw.trim()
  if (original !== decoded) {
    if (isAbsoluteReference(original)) candidates.add(path.normalize(original))
    else candidates.add(path.resolve(baseDir, original))
  }
  return [...candidates]
}

async function readImage(raw: string, baseDir: string): Promise<{ mime: string; bytes: Buffer } | null> {
  for (const candidate of await resolveReferencePath(raw, baseDir)) {
    let info: Stats
    try {
      info = await stat(candidate)
    } catch {
      continue
    }
    if (!info.isFile()) continue
    if (info.size > INTELLIGENT_UI_IMAGE_MAX) {
      throw new AppError(
        SystemErrorCode.invalidParams,
        `本地图片太大：${raw}（${mib(info.size)}），上限 ${mib(INTELLIGENT_UI_IMAGE_MAX)}。请先压缩图片。`,
      )
    }
    let bytes: Buffer
    try {
      bytes = await readFile(candidate)
    } catch {
      continue
    }
    if (bytes.byteLength > INTELLIGENT_UI_IMAGE_MAX) {
      throw new AppError(
        SystemErrorCode.invalidParams,
        `本地图片太大：${raw}（${mib(bytes.byteLength)}），上限 ${mib(INTELLIGENT_UI_IMAGE_MAX)}。请先压缩图片。`,
      )
    }
    const mime = imageMimeOf(bytes)
    if (mime === null) return null
    return { mime, bytes }
  }
  return null
}

export async function inlineLocalImages(html: string, baseDir: string): Promise<{ html: string; changed: boolean }> {
  const refs = localImageRefs(html)
  if (refs.length === 0) return { html, changed: false }
  const uniqueRaws: string[] = []
  const seenRaws = new Set<string>()
  for (const ref of refs) {
    if (seenRaws.has(ref.raw)) continue
    seenRaws.add(ref.raw)
    uniqueRaws.push(ref.raw)
  }
  const settled = await Promise.all(
    uniqueRaws.map(async (raw) => {
      try {
        return { raw, ok: true as const, image: await readImage(raw, baseDir) }
      } catch (error) {
        return { raw, ok: false as const, error }
      }
    }),
  )
  const dataUris = new Map<string, string>()
  const missing: string[] = []
  for (const entry of settled) {
    if (!entry.ok) throw entry.error
    if (entry.image === null) {
      missing.push(entry.raw)
      continue
    }
    dataUris.set(entry.raw, `data:${entry.image.mime};base64,${entry.image.bytes.toString('base64')}`)
  }
  if (missing.length > 0) {
    throw new AppError(
      SystemErrorCode.invalidParams,
      `这些本地图片读不到或不是图片：${missing.join(', ')}。检查路径，或改用 data: URL 内联。`,
    )
  }
  let bytes = Buffer.byteLength(html)
  const uriBytes = new Map<string, number>()
  const parts: string[] = []
  let cursor = 0
  for (const ref of refs) {
    const uri = dataUris.get(ref.raw) ?? ''
    let uriLength = uriBytes.get(uri)
    if (uriLength === undefined) {
      uriLength = Buffer.byteLength(uri)
      uriBytes.set(uri, uriLength)
    }
    bytes += uriLength - Buffer.byteLength(html.slice(ref.start, ref.end))
    parts.push(html.slice(cursor, ref.start), uri)
    cursor = ref.end
  }
  parts.push(html.slice(cursor))
  if (bytes > INTELLIGENT_UI_PAGE_MAX) {
    throw new AppError(
      SystemErrorCode.invalidParams,
      `内联本地图片后界面太大：${mib(bytes)}，上限 ${mib(INTELLIGENT_UI_PAGE_MAX)}。请缩小图片或拆成几个界面。`,
    )
  }
  return { html: parts.join(''), changed: true }
}

function rejectViewportHeight(html: string): void {
  const found = viewportHeightUnitIn(html)
  if (found === null) return
  throw new AppError(
    SystemErrorCode.invalidParams,
    `界面使用了视口高度单位（${found}）：界面高度由内容决定，vh/vb/vmax 会让高度循环变化；改用固定像素高度或让内容决定高度。`,
  )
}

async function resolveHtmlSource(html: string, cwd: string): Promise<ViewSource> {
  if (/^\s*$/.test(html)) {
    throw new AppError(SystemErrorCode.invalidParams, 'intelligent_ui 的 html 不能为空')
  }
  if (html.length > INTELLIGENT_UI_HTML_MAX) {
    throw new AppError(
      SystemErrorCode.invalidParams,
      `界面 HTML 太大：${Math.ceil(html.length / 1024)} KB，上限 ${INTELLIGENT_UI_HTML_MAX / 1024} KB。拆成几个界面`,
    )
  }
  rejectViewportHeight(html)
  const inlined = await inlineLocalImages(html, cwd)
  return { html: inlined.html, source: 'html', resolved: inlined.changed }
}

function htmlFilePath(given: string, cwd: string): string {
  if (given === '') throw new AppError(SystemErrorCode.invalidParams, 'intelligent_ui 的 path 不能为空')
  const filePath = path.resolve(cwd, given)
  if (!path.isAbsolute(given) && !isInsideDir(cwd, filePath)) {
    throw new AppError(SystemErrorCode.invalidParams, `相对路径越出了工作目录：${given}`)
  }
  const extension = path.extname(filePath).toLowerCase()
  if (extension !== '.html' && extension !== '.htm') {
    throw new AppError(SystemErrorCode.invalidParams, `path 需要指向 .html 或 .htm 文件：${given}`)
  }
  return filePath
}

async function readHtmlFile(given: string, filePath: string): Promise<string> {
  let info: Stats
  try {
    info = await stat(filePath)
  } catch {
    throw new AppError(SystemErrorCode.invalidParams, `HTML 文件不存在：${given}`)
  }
  if (!info.isFile()) throw new AppError(SystemErrorCode.invalidParams, `${given} 不是文件`)
  if (info.size > INTELLIGENT_UI_PAGE_MAX) {
    throw new AppError(
      SystemErrorCode.invalidParams,
      `界面 HTML 文件太大：${mib(info.size)}，上限 ${mib(INTELLIGENT_UI_PAGE_MAX)}。请缩小文件`,
    )
  }
  const raw = await readFile(filePath, 'utf8')
  if (/^\s*$/.test(raw)) throw new AppError(SystemErrorCode.invalidParams, `HTML 文件是空的：${given}`)
  return raw
}

async function resolvePathSource(given: string, cwd: string): Promise<ViewSource> {
  const filePath = htmlFilePath(given, cwd)
  const raw = await readHtmlFile(given, filePath)
  rejectViewportHeight(raw)
  const inlined = await inlineLocalImages(raw, path.dirname(filePath))
  return { html: inlined.html, source: 'path', resolved: true }
}

export async function resolveViewSource(input: ViewSourceInput, cwd: string): Promise<ViewSource> {
  const hasHtml = input.html !== undefined
  const hasPath = input.path !== undefined
  if (hasHtml === hasPath) {
    throw new AppError(SystemErrorCode.invalidParams, '界面需要 html 与 path 二选一')
  }
  if (input.html !== undefined) return await resolveHtmlSource(input.html, cwd)
  return await resolvePathSource((input.path ?? '').trim(), cwd)
}
