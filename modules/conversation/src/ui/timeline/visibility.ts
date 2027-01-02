import type { Row, SealRow } from './model'

const INLINE_CONTENT_TOOLS = new Set(['intelligent_ui', 'intelligent_ui_chart'])
const RETAINED_KINDS = new Set<Row['kind']>(['assistant', 'user', 'notice', 'retry', 'link', 'seal'])
const BLURRED_KINDS = new Set<Row['kind']>(['notice', 'retry', 'link', 'interaction', 'compaction'])

export function isInlineContentRow(row: Row): boolean {
  if (row.kind !== 'tool' || row.state === 'error') return false
  return row.image !== undefined || INLINE_CONTENT_TOOLS.has(row.name)
}

export function isProcessRow(row: Row): boolean {
  if (isInlineContentRow(row)) return false
  return !RETAINED_KINDS.has(row.kind)
}

function finalReplyKeys(rows: readonly Row[], from: number, turn: number): ReadonlySet<string> {
  let end = from
  while (end < rows.length && rows[end]?.turn === turn) end += 1
  const keys = new Set<string>()
  for (let at = end - 1; at >= from; at -= 1) {
    const row = rows[at]
    if (row === undefined) continue
    if (row.kind === 'assistant') {
      keys.add(row.key)
      continue
    }
    if (isInlineContentRow(row) || BLURRED_KINDS.has(row.kind)) continue
    break
  }
  return keys
}

function collapsedSeal(row: SealRow, open: Readonly<Record<number, boolean>>): boolean {
  return row.canCollapse && open[row.turn] !== true
}

function keptWhileCollapsed(row: Row, replies: ReadonlySet<string>): boolean {
  if (row.kind === 'assistant') return replies.has(row.key)
  return !isProcessRow(row)
}

export function visibleRows(rows: readonly Row[], open: Readonly<Record<number, boolean>>): readonly Row[] {
  const out: Row[] = []
  let index = 0
  while (index < rows.length) {
    const row = rows[index]
    if (row === undefined) {
      index += 1
      continue
    }
    out.push(row)
    index += 1
    if (row.kind !== 'seal' || !collapsedSeal(row, open)) continue
    const replies = finalReplyKeys(rows, index, row.turn)
    while (index < rows.length) {
      const next = rows[index]
      if (next === undefined || next.turn !== row.turn || next.kind === 'seal') break
      if (keptWhileCollapsed(next, replies)) out.push(next)
      index += 1
    }
  }
  return out
}
