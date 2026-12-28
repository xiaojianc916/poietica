import type { Row } from './model'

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

export function visibleRows(rows: readonly Row[], open: Readonly<Record<number, boolean>>): readonly Row[] {
  const out: Row[] = []
  let hiding: number | null = null
  for (const row of rows) {
    if (row.kind === 'seal') {
      out.push(row)
      hiding = row.canCollapse && open[row.turn] !== true ? row.turn : null
      continue
    }
    if (hiding !== null && row.turn === hiding) {
      if (!isProcessRow(row)) out.push(row)
      continue
    }
    hiding = null
    out.push(row)
  }
  return out
}
