import { openPath } from 'nsh/desktop'
import { NativeStorage } from 'poietica-native'
import type { StorageBackend } from './storage'

export const nativeStorageBackend: StorageBackend = {
  measure: (jobs, maxFiles) =>
    NativeStorage.measure(
      jobs.map((job) => ({ paths: [...job.paths], skip: [...job.skip] })),
      maxFiles,
    ),
  removeTrees: (paths) => NativeStorage.removeTrees([...paths]),
  openFolder: (path) => openPath(path),
}
