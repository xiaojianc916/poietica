import { z } from 'zod'

export const Checkpoint = z.object({
  id: z.string().min(1),
  workspaceRoot: z.string().min(1),
  createdAt: z.string(),
  threadId: z.string().optional(),
  runId: z.string().optional(),
  stepId: z.string().optional(),
  label: z.string().optional(),
})
export type Checkpoint = z.infer<typeof Checkpoint>

export const CheckpointCreateParams = z.object({
  workspaceRoot: z.string().min(1),
  threadId: z.string().optional(),
  runId: z.string().optional(),
  stepId: z.string().optional(),
  label: z.string().optional(),
})
export type CheckpointCreateParams = z.infer<typeof CheckpointCreateParams>

export const CheckpointDiffParams = z.object({
  workspaceRoot: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
})
export type CheckpointDiffParams = z.infer<typeof CheckpointDiffParams>

export const CheckpointChangedPathsParams = z.object({
  workspaceRoot: z.string().min(1),
  checkpoint: z.string().min(1),
})
export type CheckpointChangedPathsParams = z.infer<typeof CheckpointChangedPathsParams>

export const CheckpointRestoreParams = z.object({
  workspaceRoot: z.string().min(1),
  checkpoint: z.string().min(1),
  expect: z.string().min(1).optional(),
  paths: z.array(z.string().min(1)).min(1),
})
export type CheckpointRestoreParams = z.infer<typeof CheckpointRestoreParams>

export const CheckpointRestoreResult = z.object({
  restored: z.array(z.string()),
})
export type CheckpointRestoreResult = z.infer<typeof CheckpointRestoreResult>
