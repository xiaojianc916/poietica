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
  branch: z.string().nullable(), // null：HEAD 分离
  detachedAt: z.string().nullable(), // HEAD 分离时的短提交号
  upstream: z.string().nullable(),
  ahead: z.number().int(),
  behind: z.number().int(),
  /** 本地 HEAD 相对上游的逐行增删（含尚未推送的提交）；没有上游时为 null。 */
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

/* ── GitHub 侧的实体：代码审查页的事实源 ────────────────────────────────────────────────
 * 这些字段与 GitHub 的 REST/GraphQL 形状一一对应（读法在 core/github），UI 只认这里的名字。
 * 「不是 GitHub 仓库」不是错误：availability.available=false + reason 说明为什么。 */

export const GithubAvailability = z.object({
  available: z.boolean(),
  /** 不可用的原因（没装 gh / 没登录 / 读不到），可用时为 null。 */
  reason: z.string().nullable(),
  /** 当前 gh 登录的账号，未登录或不可用时为 null。 */
  login: z.string().nullable(),
})
export type GithubAvailability = z.infer<typeof GithubAvailability>

/** 仓库的 GitHub 身份；远端不是 GitHub 时为 null。 */
export const GithubRepository = z.object({
  owner: z.string(),
  name: z.string(),
  /** owner/name，列表与详情顶栏都用它。 */
  fullName: z.string(),
  url: z.string(),
})
export type GithubRepository = z.infer<typeof GithubRepository>

export const GithubPullState = z.enum(['open', 'merged', 'closed'])
export type GithubPullState = z.infer<typeof GithubPullState>

/** 合并可行性：GitHub 的 mergeable × mergeStateStatus 归到这几档，UI 不自己推。 */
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

/*
 * 列表里的一行：只有画列表行、搜索、过滤要的那几样。正文、检查项、评审结论、改动计数都不在这里 ——
 * 它们只在打开某一条时按需读（github.pullRequest）。列表若带着它们，进页面就得等 GitHub 把每一条的
 * 正文、检查项与合并状态都算一遍（以前就是这样：进页面慢，点开却是「已经加载好的」）。
 */
export const GithubPullSummary = z.object({
  number: z.number().int(),
  title: z.string(),
  state: GithubPullState,
  /** GitHub 的 isDraft：state 仍是 open，但语义是草稿。 */
  draft: z.boolean(),
  author: z.string(),
  avatarUrl: z.string().nullable(),
  /** ISO 8601。相对时间在 UI 侧格式化。 */
  createdAt: z.string(),
  /** 详情缓存拿它判断「这一条在 GitHub 上变过没有」。 */
  updatedAt: z.string(),
  mergedAt: z.string().nullable(),
  headBranch: z.string(),
  baseBranch: z.string(),
  /**
   * 列表行的状态字形要知道「有没有冲突」。列表里只按 mergeable 粗分（clean / conflicting / draft / unknown）；
   * blocked / behind 这些要 GitHub 现算 mergeStateStatus 的档位只在详情里有。
   */
  mergeStatus: GithubMergeStatus,
  url: z.string(),
})
export type GithubPullSummary = z.infer<typeof GithubPullSummary>

/** 一条 PR 的全部：列表那一行的字段，加上详情才要的正文、计数、检查项与评审结论。 */
export const GithubPullRequest = GithubPullSummary.extend({
  additions: z.number().int(),
  deletions: z.number().int(),
  changedFiles: z.number().int(),
  commits: z.number().int(),
  /** 评论条数（含 review 评论）。 */
  comments: z.number().int(),
  reviews: z.number().int(),
  reviewState: GithubReviewState,
  /** PR 正文的 Markdown（没写就是空串）。 */
  body: z.string(),
  labels: z.array(z.string()),
  checks: z.array(GithubCheck),
})
export type GithubPullRequest = z.infer<typeof GithubPullRequest>

/** 议题状态：GitHub issue 只有开着与关掉两档（没有草稿/合并）。 */
export const GithubIssueState = z.enum(['open', 'closed'])
export type GithubIssueState = z.infer<typeof GithubIssueState>

/** 列表里的一条 issue：和 pull request 共用 #编号，但只有画列表行与搜索要的字段。 */
export const GithubIssueSummary = z.object({
  number: z.number().int(),
  title: z.string(),
  state: GithubIssueState,
  author: z.string(),
  avatarUrl: z.string().nullable(),
  /** ISO 8601。 */
  createdAt: z.string(),
  updatedAt: z.string(),
  closedAt: z.string().nullable(),
  url: z.string(),
})
export type GithubIssueSummary = z.infer<typeof GithubIssueSummary>

/** 一条 issue 的全部：列表字段加上详情要的正文、标签与评论计数。 */
export const GithubIssue = GithubIssueSummary.extend({
  body: z.string(),
  labels: z.array(z.string()),
  comments: z.number().int(),
})
export type GithubIssue = z.infer<typeof GithubIssue>

/** 时间线上的一条：正文评论，或一条评审结论。 */
export const GithubComment = z.object({
  id: z.string(),
  kind: z.enum(['comment', 'review']),
  author: z.string(),
  avatarUrl: z.string().nullable(),
  /** 正文 Markdown；review 的结论行可以为空。 */
  body: z.string(),
  createdAt: z.string(),
  /** 只有 kind='review' 有：这条评审的结论。 */
  reviewState: GithubReviewState.nullable(),
})
export type GithubComment = z.infer<typeof GithubComment>

export const GithubMergeMethod = z.enum(['merge', 'squash', 'rebase'])
export type GithubMergeMethod = z.infer<typeof GithubMergeMethod>

/* ── 一轮文件改动的账本与撤销：AI 回复下方那条「N 个文件已更改 / 撤销」的事实 ────────────────
 * 账本只从引擎写盘那一刻的 before/after 来（conversation 的 turnFileChanged），撤销只回退工作区文件，
 * 聊天历史一行不动。行数在读取时由 before/after 现算，撤销之后仍报原值。 */

/** 一轮里的一个文件：相对工作区根、正斜杠（界面直接显示）。 */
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
  /** 这一轮是否已经撤销过（撤销后行数仍报原值，界面靠它置灰）。 */
  reverted: z.boolean(),
  files: z.array(TurnFileChange),
})
export type TurnChangesEntry = z.infer<typeof TurnChangesEntry>

/** 一条线程的全部轮次，turns 升序。 */
export const TurnChanges = z.object({ turns: z.array(TurnChangesEntry) })
export type TurnChanges = z.infer<typeof TurnChanges>

/** 撤销一个文件为什么不能自动做：期间被外面改过，或盘上已经不在了。 */
export const TurnRewindObstacle = z.enum(['externally_modified', 'missing'])
export type TurnRewindObstacle = z.infer<typeof TurnRewindObstacle>

/**
 * 某一轮里一个文件改前改后的正文：右坞那一格 diff 要的就是这两半。
 *
 * 撤销之后这里**仍然交原来的两半**（账不删）：人点开「已撤销」那一轮的文件行，
 * 该看的是「当初改成了什么」，不是一片空白。
 */
export const TurnFilePatch = z.object({
  /** 改之前那一份；null = 那时这个文件还不存在。binary 时非 null 一律是空串。 */
  before: z.string().nullable(),
  /** 改之后那一份；null = 这一笔把它删了。binary 时非 null 一律是空串。 */
  after: z.string().nullable(),
  /**
   * 二进制（图片、压缩包…）：两份字节都读不成文本，before/after 只表达「在不在」。
   * 右坞据此画占位，不把 PNG 的字节当代码铺成一屏替换符。
   */
  binary: z.boolean(),
})
export type TurnFilePatch = z.infer<typeof TurnFilePatch>

/** 撤销前的检查：canApply = 没有任何 unsafe（有就整轮拒绝，不做部分写回）。 */
export const TurnRewindPreview = z.object({
  safe: z.array(z.object({ path: z.string() })),
  unsafe: z.array(z.object({ path: z.string(), reason: TurnRewindObstacle })),
  canApply: z.boolean(),
})
export type TurnRewindPreview = z.infer<typeof TurnRewindPreview>
