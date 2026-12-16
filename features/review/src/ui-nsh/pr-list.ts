/*
 * 代码审查页左栏的纯规则：列表合并、过滤、计数、粘贴 PR 链接解析与窄窗阈值。
 * 页面组件只拿这里的结果画界面；单独放一处是为了 Bun 测试能直接盯住这些口径。
 */

export interface GithubRepositoryView {
  readonly owner: string
  readonly name: string
  readonly fullName: string
  readonly url: string
}

export interface GithubPullSummaryView {
  readonly number: number
  readonly title: string
  readonly state: 'open' | 'merged' | 'closed'
  readonly draft: boolean
  readonly author: string
  readonly avatarUrl: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly mergedAt: string | null
  readonly headBranch: string
  readonly baseBranch: string
  readonly mergeStatus: 'clean' | 'conflicting' | 'blocked' | 'behind' | 'draft' | 'unknown'
  readonly url: string
}

export interface GithubIssueSummaryView {
  readonly number: number
  readonly title: string
  readonly state: 'open' | 'closed'
  readonly author: string
  readonly avatarUrl: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly closedAt: string | null
  readonly url: string
}

export type PrFilter = 'all' | 'prs' | 'issues'

export interface PullEntry extends GithubPullSummaryView {
  readonly kind: 'pull'
}

export interface IssueEntry extends GithubIssueSummaryView {
  readonly kind: 'issue'
}

export type ReviewEntry = PullEntry | IssueEntry

export interface ParsedPrLink {
  readonly owner: string
  readonly name: string
  readonly number: number
}

/* 与旧桌面的容器查询同值：页面宽度不超过 1120 时右栏折下去。 */
export const PR_INFO_NARROW_WIDTH = 1120

/**
 * 粘贴的 GitHub PR 链接：只看 https://github.com/<owner>/<repo>/pull/<number>，
 * 允许省略协议、带 www.、结尾再跟 /files、/commits 或查询串；整串必须就是链接，避免把标题里的字误认。
 */
export function parseGithubPullLink(value: string): ParsedPrLink | null {
  const trimmed = value.trim()
  const match =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#][^\s]*)?$/iu.exec(
      trimmed,
    )
  if (match === null) return null
  const owner = match[1]
  const name = match[2]
  const numberText = match[3]
  if (owner === undefined || name === undefined || numberText === undefined) return null
  const number = Number(numberText)
  if (!Number.isSafeInteger(number) || number <= 0) return null
  return { owner, name, number }
}

/** 把两份列表并成一份按更新时间倒序的条目（PR 与 issue 共用 #编号，但用 kind 区分）。 */
export function mergeReviewEntries(
  pulls: readonly GithubPullSummaryView[],
  issues: readonly GithubIssueSummaryView[],
): readonly ReviewEntry[] {
  const entries: ReviewEntry[] = [
    ...pulls.map((pull): PullEntry => ({ ...pull, kind: 'pull' })),
    ...issues.map((issue): IssueEntry => ({ ...issue, kind: 'issue' })),
  ]
  return entries.sort((left, right) => timestamp(right.updatedAt) - timestamp(left.updatedAt))
}

function timestamp(iso: string): number {
  const value = Date.parse(iso)
  return Number.isNaN(value) ? 0 : value
}

/** 左栏的三档计数：全部 = PR + issue，搜索不改这两个名单的总数。 */
export function reviewCounts(
  pulls: readonly GithubPullSummaryView[] | null,
  issues: readonly GithubIssueSummaryView[] | null,
): { readonly all: number; readonly prs: number; readonly issues: number } {
  const prCount = (pulls ?? []).length
  const issueCount = (issues ?? []).length
  return { all: prCount + issueCount, prs: prCount, issues: issueCount }
}

/**
 * 过滤 + 搜索后的条目。查询串若是 PR 链接：只留当前仓库里那个编号的 PR；
 * 仓库对不上时留空，不去猜跨仓库条目。
 */
export function visibleReviewEntries(
  entries: readonly ReviewEntry[],
  filter: PrFilter,
  query: string,
  repository: GithubRepositoryView | null,
): readonly ReviewEntry[] {
  const scoped =
    filter === 'all'
      ? entries
      : entries.filter((entry) => (filter === 'prs' ? entry.kind === 'pull' : entry.kind === 'issue'))
  const raw = query.trim()
  if (raw === '') return scoped
  const link = parseGithubPullLink(raw)
  if (link !== null) {
    if (repository !== null) {
      const sameOwner = repository.owner.toLowerCase() === link.owner.toLowerCase()
      const sameName = repository.name.toLowerCase() === link.name.toLowerCase()
      if (!sameOwner || !sameName) return []
    }
    return scoped.filter((entry) => entry.kind === 'pull' && entry.number === link.number)
  }
  const needle = raw.toLowerCase()
  return scoped.filter((entry) => {
    const number = String(entry.number)
    return entry.title.toLowerCase().includes(needle) || number.includes(needle) || `#${number}`.includes(needle)
  })
}

/** 页面宽度小于等于 1120 时折叠右栏；还没量到宽度时不折，免得首帧闪一下。 */
export function isNarrowReview(width: number | null): boolean {
  return width !== null && width <= PR_INFO_NARROW_WIDTH
}
