export interface Disposable {
  dispose(): void
}

export function toDisposable(fn: () => void): Disposable {
  let done = false
  return {
    dispose() {
      if (done) return
      done = true
      fn()
    },
  }
}

export class DisposableStore implements Disposable {
  private readonly items: Disposable[] = []
  private disposed = false

  get isDisposed(): boolean {
    return this.disposed
  }

  add<T extends Disposable>(item: T): T {
    if (this.disposed) {
      item.dispose()
      return item
    }
    this.items.push(item)
    return item
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const errors: unknown[] = []
    for (let i = this.items.length - 1; i >= 0; i--) {
      try {
        this.items[i]!.dispose()
      } catch (e) {
        errors.push(e)
      }
    }
    this.items.length = 0
    if (errors.length > 0) throw new AggregateError(errors, `${errors.length} 个资源释放失败`)
  }
}
