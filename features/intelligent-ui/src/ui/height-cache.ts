export interface RecentCache<T> {
  get(key: string): T | undefined
  set(key: string, value: T): void
}

export const HEIGHT_CACHE_LIMIT = 256

export function createRecentCache<T>(limit: number): RecentCache<T> {
  const entries = new Map<string, T>()
  return {
    get(key) {
      const value = entries.get(key)
      if (value !== undefined) {
        entries.delete(key)
        entries.set(key, value)
      }
      return value
    },
    set(key, value) {
      entries.delete(key)
      entries.set(key, value)
      for (const oldest of entries.keys()) {
        if (entries.size <= limit) break
        entries.delete(oldest)
      }
    },
  }
}
