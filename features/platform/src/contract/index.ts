import { defineContract, defineMethod } from '@poietica/contract-kit'
import { z } from 'zod'
import { CoreDiagnostics, StorageUsage } from './entities'
import { platformErrors } from './errors'

export * from './entities'
export { platformErrors } from './errors'

const empty = z.object({})
const pathIn = z.object({ path: z.string().min(1) })

const host = { owner: 'host' } as const

export const platformContract = defineContract({
  id: 'platform',
  namespaces: ['shell', 'storage', 'diagnostics'],
  methods: [
    defineMethod({
      name: 'shell.trashItem',
      ...host,
      params: pathIn,
      result: empty,
      description: '把路径移到回收站',
    }),

    defineMethod({
      name: 'storage.usage',
      ...host,
      params: z.object({ refresh: z.boolean().optional() }),
      result: StorageUsage,
      timeoutMs: 0,
      description: '存储占用；默认给上次测量的缓存，refresh 为真时重新扫描',
    }),
    defineMethod({
      name: 'storage.clear',
      ...host,
      params: z.object({ target: z.enum(['cache', 'logs', 'browser']) }),
      result: z.object({ freedBytes: z.number().int().nonnegative() }),
      description: '清理缓存 / 日志 / 浏览器数据，返回释放的字节数',
    }),
    defineMethod({
      name: 'storage.openDataFolder',
      ...host,
      params: empty,
      result: empty,
      description: '在资源管理器中打开数据根',
    }),

    defineMethod({
      name: 'diagnostics.core',
      owner: 'core',
      params: empty,
      result: CoreDiagnostics,
      description: 'Core 侧的实际目录与版本（隔离证明）',
    }),
  ],
  notifications: [],
  errors: platformErrors,
})
