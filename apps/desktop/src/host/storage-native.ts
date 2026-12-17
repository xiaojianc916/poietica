import { NativeShell, NativeStorage } from 'poietica-native'
import type { StorageBackend } from './storage'

/* 生产环境的存储后端：目录扫描、递归删除与打开文件夹都经 poietica-native 的 Windows 实现。 */
export const nativeStorageBackend: StorageBackend = {
  measure: (jobs, maxFiles) =>
    NativeStorage.measure(
      jobs.map((job) => ({ paths: [...job.paths], skip: [...job.skip] })),
      maxFiles,
    ),
  removeTrees: (paths) => NativeStorage.removeTrees([...paths]),
  openFolder: (path) => {
    NativeShell.openFolder(path)
  },
}
