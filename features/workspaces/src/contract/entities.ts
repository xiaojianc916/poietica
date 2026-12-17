import { z } from 'zod'

export const WorkspaceId = z.string().min(1)

export const Workspace = z.object({
  id: WorkspaceId,
  path: z.string(),
  name: z.string(),
  createdAt: z.number().int(),
  lastOpenedAt: z.number().int(),
  exists: z.boolean(),
  mode: z.enum(['local', 'isolated']).optional(),
  sourcePath: z.string().nullable().optional(),
  baseRef: z.string().nullable().optional(),
  branch: z.string().nullable().optional(),
})
export type Workspace = z.infer<typeof Workspace>
