import type { Row, SealRow } from './model'

const TRANSPARENT_KINDS = new Set<Row['kind']>(['notice', 'retry', 'link', 'interaction', 'compaction'])

export function isInlineContentRow(row: Row): boolean {
  if (row.kind !== 'tool' || row.state === 'error') return false
  return row.image !== undefined || row.name === 'intelligent_ui' || row.name === 'intelligent_ui_chart'
}

export function isProcessRow(row: Row): boolean {
  if (isInlineContentRow(row)) return false
  return (
    row.kind !== 'assistant' &&
    row.kind !== 'user' &&
    row.kind !== 'notice' &&
    row.kind !== 'retry' &&
    row.kind !== 'link'
  )
}

function finalReplyKeys(rows: readonly Row[], sealAt: number, turn: number): ReadonlySet<string> {
  let end = sealAt + 1
  while (end < rows.length && rows[end]?.turn === turn) end += 1
  const keys = new Set<string>()
  for (let at = end - 1; at > sealAt; at -= 1) {
    const row = rows[at]
    if (row === undefined) continue
    if (row.kind === 'assistant') {
      keys.add(row.key)
      continue
    }
    if (isInlineContentRow(row) || TRANSPARENT_KINDS.has(row.kind)) continue
    break
  }
  return keys
}

interface CollapsedTurn {
  readonly turn: number
  readonly replies: ReadonlySet<string>
}

function collapsedSeal(row: SealRow, open: Readonly<Record<number, boolean>>): boolean {
  return row.canCollapse && open[row.turn] !== true
}

function visibleUnderCollapse(row: Row, replies: ReadonlySet<string>): boolean {
  if (row.kind === 'assistant') return replies.has(row.key)
  return !isProcessRow(row)
}

export function visibleRows(rows: readonly Row[], open: Readonly<Record<number, boolean>>): readonly Row[] {
  const out: Row[] = []
  let hiding: CollapsedTurn | null = null
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (row === undefined) continue
    if (row.kind === 'seal') {
      out.push(row)
      hiding = collapsedSeal(row, open) ? { turn: row.turn, replies: finalReplyKeys(rows, index, row.turn) } : null
      continue
    }
    if (hiding === null || row.turn !== hiding.turn) {
      hiding = null
      out.push(row)
      continue
    }
    if (visibleUnderCollapse(row, hiding.replies)) out.push(row)
  }
  return out
}
