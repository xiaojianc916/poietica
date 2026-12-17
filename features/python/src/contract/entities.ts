import { z } from 'zod'

export const PythonStatus = z.object({
  state: z.enum(['absent', 'outdated', 'downloading', 'installing', 'ready', 'failed']),
  progress: z.number().min(0).max(1).nullable(),
  version: z.string().nullable(),
  interpreter: z.string().nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
})
export type PythonStatus = z.infer<typeof PythonStatus>
