/*
 * NSH 拾取脚本经 `window.nsh.postMessage` 回传的消息解码。
 * 与旧 Electron 宿主的 URL 回调同一套载荷字段与截断上限；这里只认字符串，不碰 DOM / Node。
 */

export type PickedSubmission = 'attach' | 'send'

export interface PickedElementView {
  readonly url: string
  readonly submission: PickedSubmission
  readonly elementType: string
  readonly comment: string
  readonly report: string
}

export type PickerMessageOutcome =
  | { readonly kind: 'cancelled'; readonly token: string }
  | {
      readonly kind: 'submitted'
      readonly token: string
      readonly submission: PickedSubmission
      readonly elementType: string
      readonly comment: string
      readonly report: string
    }

export const ELEMENT_TYPE_LIMIT = 64
export const COMMENT_LIMIT = 2_000
export const REPORT_LIMIT = 64_000

function clamp(value: string, limit: number): string {
  return [...value].slice(0, limit).join('')
}

function oneLine(value: string): string {
  return clamp(
    value
      .split(/\s+/u)
      .filter((part) => part.length > 0)
      .join(' '),
    ELEMENT_TYPE_LIMIT,
  )
}

/** 认不出的载荷一律返回 null：宁可当它没发生，也不收半份结果。 */
export function decodePickerMessage(raw: string): PickerMessageOutcome | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const value = parsed as Record<string, unknown>
  const token = value.token
  if (typeof token !== 'string' || token === '') return null
  const kind = value.kind
  if (kind === 'cancelled') return { kind: 'cancelled', token }
  if (kind !== 'submitted') return null
  const submission = value.submission
  if (submission !== 'attach' && submission !== 'send') return null
  const elementType = oneLine(typeof value.elementType === 'string' ? value.elementType : '')
  const report = typeof value.report === 'string' ? clamp(value.report, REPORT_LIMIT) : ''
  if (elementType === '' || report === '') return null
  const comment = typeof value.comment === 'string' ? clamp(value.comment, COMMENT_LIMIT) : ''
  return { kind: 'submitted', token, submission, elementType, comment, report }
}
