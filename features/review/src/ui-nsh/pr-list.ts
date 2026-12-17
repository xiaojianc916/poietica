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

export const PR_INFO_NARROW_WIDTH = 1120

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

export function reviewCounts(
  pulls: readonly GithubPullSummaryView[] | null,
  issues: readonly GithubIssueSummaryView[] | null,
): { readonly all: number; readonly prs: number; readonly issues: number } {
  const prCount = (pulls ?? []).length
  const issueCount = (issues ?? []).length
  return { all: prCount + issueCount, prs: prCount, issues: issueCount }
}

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

export function isNarrowReview(width: number | null): boolean {
  return width !== null && width <= PR_INFO_NARROW_WIDTH
}
