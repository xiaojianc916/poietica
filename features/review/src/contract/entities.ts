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

export const GithubAvailability = z.object({
  available: z.boolean(),
  reason: z.string().nullable(),
  login: z.string().nullable(),
})
export type GithubAvailability = z.infer<typeof GithubAvailability>

export const GithubRepository = z.object({
  owner: z.string(),
  name: z.string(),
  fullName: z.string(),
  url: z.string(),
})
export type GithubRepository = z.infer<typeof GithubRepository>

export const GithubPullState = z.enum(['open', 'merged', 'closed'])
export type GithubPullState = z.infer<typeof GithubPullState>

export const GithubMergeStatus = z.enum(['clean', 'conflicting', 'blocked', 'behind', 'draft', 'unknown'])
export type GithubMergeStatus = z.infer<typeof GithubMergeStatus>

export const GithubCheckState = z.enum(['success', 'failure', 'pending', 'neutral', 'skipped'])
export type GithubCheckState = z.infer<typeof GithubCheckState>

export const GithubCheck = z.object({
  name: z.string(),
  state: GithubCheckState,
})
export type GithubCheck = z.infer<typeof GithubCheck>

export const GithubReviewState = z.enum(['approved', 'changes_requested', 'review_required', 'none'])
export type GithubReviewState = z.infer<typeof GithubReviewState>

export const GithubPullSummary = z.object({
  number: z.number().int(),
  title: z.string(),
  state: GithubPullState,
  draft: z.boolean(),
  author: z.string(),
  avatarUrl: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  mergedAt: z.string().nullable(),
  headBranch: z.string(),
  baseBranch: z.string(),
  mergeStatus: GithubMergeStatus,
  url: z.string(),
})
export type GithubPullSummary = z.infer<typeof GithubPullSummary>

export const GithubPullRequest = GithubPullSummary.extend({
  additions: z.number().int(),
  deletions: z.number().int(),
  changedFiles: z.number().int(),
  commits: z.number().int(),
  comments: z.number().int(),
  reviews: z.number().int(),
  reviewState: GithubReviewState,
  body: z.string(),
  labels: z.array(z.string()),
  checks: z.array(GithubCheck),
})
export type GithubPullRequest = z.infer<typeof GithubPullRequest>

export const GithubIssueState = z.enum(['open', 'closed'])
export type GithubIssueState = z.infer<typeof GithubIssueState>

export const GithubIssueSummary = z.object({
  number: z.number().int(),
  title: z.string(),
  state: GithubIssueState,
  author: z.string(),
  avatarUrl: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  closedAt: z.string().nullable(),
  url: z.string(),
})
export type GithubIssueSummary = z.infer<typeof GithubIssueSummary>

export const GithubIssue = GithubIssueSummary.extend({
  body: z.string(),
  labels: z.array(z.string()),
  comments: z.number().int(),
})
export type GithubIssue = z.infer<typeof GithubIssue>

export const GithubComment = z.object({
  id: z.string(),
  kind: z.enum(['comment', 'review']),
  author: z.string(),
  avatarUrl: z.string().nullable(),
  body: z.string(),
  createdAt: z.string(),
  reviewState: GithubReviewState.nullable(),
})
export type GithubComment = z.infer<typeof GithubComment>

export const GithubMergeMethod = z.enum(['merge', 'squash', 'rebase'])
export type GithubMergeMethod = z.infer<typeof GithubMergeMethod>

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
