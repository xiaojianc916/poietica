/*
 * 一轮回复下面那条「N 个文件已更改 / 撤销」的数据形状与文案换算（照
 * `features/conversation/src/ui-api/turn-changes.ts`、`ui/timeline/view/turn-changes.tsx`、
 * `review/src/ui/turn-changes-source.tsx` 逐字迁移）。
 */

export interface TurnChangesFile {
  readonly path: string
  readonly added: number
  readonly removed: number
}

export interface TurnChangesView {
  readonly turn: number
  readonly fileCount: number
  readonly added: number
  readonly removed: number
  readonly reverted: boolean
  readonly files: readonly TurnChangesFile[]
}

/** 撤销前的检查：哪些文件能回、哪些不能、能不能整体退。 */
export interface TurnRewindPreview {
  readonly safe: readonly { readonly path: string }[]
  readonly unsafe: readonly {
    readonly path: string
    readonly reason: 'externally_modified' | 'missing'
  }[]
  readonly canApply: boolean
}

export function fileCountLabel(count: number): string {
  return `${String(count)} 个文件已更改`
}

export function addedLabel(added: number): string {
  return `+${String(added)}`
}

export function removedLabel(removed: number): string {
  return `-${String(removed)}`
}

export function directoryOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut === -1 ? '' : path.slice(0, cut)
}

export function baseNameOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut === -1 ? path : path.slice(cut + 1)
}

function obstacleLabel(file: TurnRewindPreview['unsafe'][number]): string {
  return file.reason === 'missing' ? '已不存在' : '被改过'
}

/** 确认框里那两句：能退时报数量，不能退时说清是哪一类文件挡住了。 */
export function describeRewind(preview: TurnRewindPreview): string {
  if (preview.canApply) {
    return `把这一轮改过的 ${String(preview.safe.length)} 个文件恢复成改动前的样子。\n对话内容不会回退。`
  }
  const kinds = new Map<string, number>()
  for (const file of preview.unsafe) {
    const kind = obstacleLabel(file)
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
  }
  const detail = [...kinds].map(([kind, count]) => `${String(count)} 个${kind}`).join('、')
  return `这一轮有 ${detail}，不能撤销。\n对话内容不受影响，工作区文件保持原样。`
}
