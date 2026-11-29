import { useEffect, useSyncExternalStore } from 'react'

/**
 * 一份「按需加载、取到之后同步可读」的模块。设置页这类只在交互后出现、又要抢在点击那一刻之前取回的分块用它：
 * 空闲时先 `load()`，页面组件挂载时 `current()` 已经拿得到，第一帧就把正文画出来 ——
 * 不必再经 `React.lazy` 的挂起 / 重试（实测那一趟固定多出 ~300ms，与分块是否已在内存里无关）。
 *
 * 取不到时组件照常渲染调用方给的占位；加载失败由 `onFailure` 上报（不在这里吞异常），下一次 `load()` 会重试。
 */
export interface DeferredModule<T> {
  /** 已经取到的那份模块；没取到为 undefined（首帧同步读）。 */
  current(): T | undefined
  /** 取一次；同一时刻只有一趟在途。成功的结果留在这里，失败后下一次调用重试。 */
  load(): Promise<T>
  subscribe(listener: () => void): () => void
}

export interface DeferredModuleOptions {
  /** 失败时上报（记日志用）；异常仍会抛给调用方。 */
  readonly onFailure?: (cause: unknown) => void
}

export function createDeferredModule<T>(
  loadModule: () => Promise<T>,
  options: DeferredModuleOptions = {},
): DeferredModule<T> {
  let module: T | undefined
  let pending: Promise<T> | undefined
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of [...listeners]) listener()
  }

  return {
    current: () => module,
    load() {
      if (module !== undefined) return Promise.resolve(module)
      if (pending !== undefined) return pending

      const request = loadModule().then(
        (value) => {
          module = value
          pending = undefined
          notify()
          return value
        },
        (cause: unknown) => {
          pending = undefined
          options.onFailure?.(cause)
          throw cause
        },
      )
      pending = request
      return request
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/**
 * 读 `createDeferredModule` 的结果；没取到时顺手发起一次加载（调用方接着渲染占位）。
 * 失败由创建时给的 `onFailure` 上报，这里只看「到没到」。
 */
export function useDeferredModule<T>(deferred: DeferredModule<T>): T | undefined {
  const module = useSyncExternalStore(deferred.subscribe, deferred.current, deferred.current)

  useEffect(() => {
    if (deferred.current() === undefined) {
      void deferred.load().catch(() => undefined)
    }
  }, [deferred])

  return module
}
