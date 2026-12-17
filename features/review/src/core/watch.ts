import { toDisposable } from '@poietica/foundation'
import { watchRepository } from '@poietica/git'

export interface ReviewWatcher {
  watch(workspaceId: string, path: string): void
  unwatch(workspaceId: string): void
  forget(workspaceId: string): void
  dispose(): void
}

export function createReviewWatcher(d: {
  readonly start: (path: string, onChange: () => void) => { dispose(): void }
  readonly onChange: (workspaceId: string) => void
}): ReviewWatcher {
  interface Entry {
    count: number
    readonly path: string
    readonly handle: { dispose(): void }
  }
  const entries = new Map<string, Entry>()

  const stop = (workspaceId: string): void => {
    const held = entries.get(workspaceId)
    if (held === undefined) return
    entries.delete(workspaceId)
    held.handle.dispose()
  }

  return {
    watch(workspaceId, path) {
      const held = entries.get(workspaceId)
      if (held !== undefined && held.path === path) {
        held.count += 1
        return
      }
      const count = (held?.count ?? 0) + 1
      stop(workspaceId)
      entries.set(workspaceId, { count, path, handle: d.start(path, () => d.onChange(workspaceId)) })
    },
    unwatch(workspaceId) {
      const held = entries.get(workspaceId)
      if (held === undefined) return
      held.count -= 1
      if (held.count <= 0) stop(workspaceId)
    },
    forget: stop,
    dispose() {
      for (const workspaceId of [...entries.keys()]) stop(workspaceId)
    },
  }
}

export function repositoryWatcher(onError: (error: Error) => void) {
  return (path: string, onChange: () => void) => toDisposable(watchRepository(path, onChange, { onError }).dispose)
}
