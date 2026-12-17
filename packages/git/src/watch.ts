import { watch } from 'node:fs'
import { type Clock, type Disposable, systemClock, toDisposable } from '@poietica/foundation'

export function isNoteworthy(relativePath: string): boolean {
  const p = relativePath.replace(/\\/g, '/')
  if (p === 'node_modules' || p.startsWith('node_modules/') || p.includes('/node_modules/')) return false
  if (p === '.git') return false
  if (p.startsWith('.git/')) {
    const inner = p.slice(5)
    return (
      inner === 'HEAD' ||
      inner === 'index' ||
      inner === 'packed-refs' ||
      inner === 'MERGE_HEAD' ||
      inner.startsWith('refs/')
    )
  }
  return true
}

export function watchRepository(
  root: string,
  onChange: () => void,
  o: { readonly debounceMs?: number; readonly clock?: Clock; readonly onError?: (error: Error) => void } = {},
): Disposable {
  const clock = o.clock ?? systemClock
  const debounceMs = o.debounceMs ?? 300
  let timer: Disposable | undefined
  let disposed = false
  const watcher = watch(root, { recursive: true }, (_event, filename) => {
    if (disposed) return
    if (filename !== null && !isNoteworthy(filename.toString())) return
    timer?.dispose()
    timer = clock.setTimeout(() => {
      timer = undefined
      if (!disposed) onChange()
    }, debounceMs)
  })
  watcher.on('error', (error) => {
    if (!disposed) o.onError?.(error)
  })
  return toDisposable(() => {
    disposed = true
    timer?.dispose()
    watcher.close()
  })
}
