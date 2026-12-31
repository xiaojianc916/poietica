import { intelligentUiLibraryUrls } from '../contract'
import { vendorText } from '../contract/vendor.generated'
import { librariesUsedBy } from '../contract/vendor-utils'
import { outputHtmlOf, type ViewArgs, viewArgsOf, viewDraftOf } from './bridge'

export interface IntelligentUiRowView {
  readonly key: string
  readonly toolCallId: string
  readonly name: string
  readonly state: 'running' | 'done' | 'error'
  readonly input?: unknown
  readonly output?: unknown
  readonly error?: string
}

const VENDOR_CACHE_LIMIT = 16

interface ViewEntry {
  readonly state: IntelligentUiRowView['state']
  readonly output: unknown
  readonly args: ViewArgs | null
}

const views = new WeakMap<object, ViewEntry>()
const vendors = new Map<string, Readonly<Record<string, string>>>()

function argsOf(row: IntelligentUiRowView): ViewArgs | null {
  if (row.state !== 'done') return viewDraftOf(row.input)
  const resolved = outputHtmlOf(row.output)
  if (resolved !== null) return { ...viewDraftOf(row.input), html: resolved }
  return viewArgsOf(row.input)
}

/** 行当前该显示的界面参数；同一份 input / state / output 上重复调用只解析一次。 */
export function viewOfRow(row: IntelligentUiRowView): ViewArgs | null {
  const input = row.input
  if (typeof input !== 'object' || input === null) return argsOf(row)
  const hit = views.get(input)
  if (hit !== undefined && hit.state === row.state && hit.output === row.output) return hit.args
  const args = argsOf(row)
  views.set(input, { state: row.state, output: row.output, args })
  return args
}

function librariesFor(html: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const library of librariesUsedBy(html, intelligentUiLibraryUrls)) {
    const text = vendorText(library.asset)
    if (text !== null) out[library.asset] = text
  }
  return out
}

/** 这份 HTML 用到了哪些随包库；同一份正文只扫一次。 */
export function vendorTextsFor(html: string): Readonly<Record<string, string>> {
  const hit = vendors.get(html)
  if (hit !== undefined) {
    vendors.delete(html)
    vendors.set(html, hit)
    return hit
  }
  const value = librariesFor(html)
  vendors.set(html, value)
  for (const oldest of vendors.keys()) {
    if (vendors.size <= VENDOR_CACHE_LIMIT) break
    vendors.delete(oldest)
  }
  return value
}
