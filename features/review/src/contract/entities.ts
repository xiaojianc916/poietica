import { z } from 'zod'

export const FileChange = z.enum(['added', 'modified', 'deleted', 'renamed', 'copied', 'untracked', 'conflicted'])
export type FileChange = z.infer<typeof FileChange>

export const ChangeEntry = z.object({
  path: z.string(),
  change: FileChange,
  oldPath: z.string().nullable(),
})
export type ChangeEntry = z.infer<typeof ChangeEntry>

export const GitStatus = z.object({
  isRepo: z.boolean(),
  branch: z.string().nullable(),
  detachedAt: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int(),
  behind: z.number().int(),
  upstreamStat: z.object({ added: z.number().int(), removed: z.number().int() }).nullable(),
  staged: z.array(ChangeEntry),
  unstaged: z.array(ChangeEntry),
})
export type GitStatus = z.infer<typeof GitStatus>

export const GitBranch = z.object({
  name: z.string(),
  isCurrent: z.boolean(),
  upstream: z.string().nullable(),
  lastCommitAt: z.number().int().nullable(),
})
export type GitBranch = z.infer<typeof GitBranch>

export const ReviewFile = z.object({
  path: z.string(),
  oldPath: z.string().nullable(),
  change: FileChange,
  additions: z.number().int(),
  deletions: z.number().int(),
  binary: z.boolean(),
})
export type ReviewFile = z.infer<typeof ReviewFile>

export const GithubRepository = z.object({
  owner: z.string(),
  name: z.string(),
  fullName: z.string(),
  url: z.string(),
})
export type GithubRepository = z.infer<typeof GithubRepository>

export const TurnFileChange = z.object({
  path: z.string(),
  added: z.number().int(),
  removed: z.number().int(),
})
export type TurnFileChange = z.infer<typeof TurnFileChange>

export const TurnChangesEntry = z.object({
  turn: z.number().int().positive(),
  fileCount: z.number().int(),
  added: z.number().int(),
  removed: z.number().int(),
  reverted: z.boolean(),
  files: z.array(TurnFileChange),
})
export type TurnChangesEntry = z.infer<typeof TurnChangesEntry>

export const TurnChanges = z.object({ turns: z.array(TurnChangesEntry) })
export type TurnChanges = z.infer<typeof TurnChanges>

export const TurnRewindObstacle = z.enum(['externally_modified', 'missing'])
export type TurnRewindObstacle = z.infer<typeof TurnRewindObstacle>

export const TurnFilePatch = z.object({
  before: z.string().nullable(),
  after: z.string().nullable(),
  binary: z.boolean(),
})
export type TurnFilePatch = z.infer<typeof TurnFilePatch>

export const TurnRewindPreview = z.object({
  safe: z.array(z.object({ path: z.string() })),
  unsafe: z.array(z.object({ path: z.string(), reason: TurnRewindObstacle })),
  canApply: z.boolean(),
})
export type TurnRewindPreview = z.infer<typeof TurnRewindPreview>
