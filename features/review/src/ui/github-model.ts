export interface GithubRepositoryView {
  readonly owner: string
  readonly name: string
  readonly fullName: string
  readonly url: string
}

export type GithubPullStateView = 'open' | 'merged' | 'closed'

export type GithubMergeStatusView = 'clean' | 'conflicting' | 'blocked' | 'behind' | 'draft' | 'unknown'

export type GithubCheckStateView = 'success' | 'failure' | 'pending' | 'neutral' | 'skipped'

export interface GithubCheckView {
  readonly name: string
  readonly state: GithubCheckStateView
}

export type GithubReviewStateView = 'approved' | 'changes_requested' | 'review_required' | 'none'

export interface GithubPullSummaryView {
  readonly number: number
  readonly title: string
  readonly state: GithubPullStateView
  readonly draft: boolean
  readonly author: string
  readonly avatarUrl: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly mergedAt: string | null
  readonly headBranch: string
  readonly baseBranch: string
  readonly mergeStatus: GithubMergeStatusView
  readonly url: string
}

export interface GithubPullView extends GithubPullSummaryView {
  readonly additions: number
  readonly deletions: number
  readonly changedFiles: number
  readonly commits: number
  readonly comments: number
  readonly reviews: number
  readonly reviewState: GithubReviewStateView
  readonly body: string
  readonly labels: readonly string[]
  readonly checks: readonly GithubCheckView[]
}

export type GithubIssueStateView = 'open' | 'closed'

export interface GithubIssueSummaryView {
  readonly number: number
  readonly title: string
  readonly state: GithubIssueStateView
  readonly author: string
  readonly avatarUrl: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly closedAt: string | null
  readonly url: string
}

export interface GithubIssueView extends GithubIssueSummaryView {
  readonly body: string
  readonly labels: readonly string[]
  readonly comments: number
}

export interface GithubCommentView {
  readonly id: string
  readonly kind: 'comment' | 'review'
  readonly author: string
  readonly avatarUrl: string | null
  readonly body: string
  readonly createdAt: string
  readonly reviewState: GithubReviewStateView | null
}

export type GithubMergeMethodView = 'merge' | 'squash' | 'rebase'

export interface RawAuthor {
  readonly login?: string | null
  readonly avatarUrl?: string | null
  readonly avatar_url?: string | null
}

export interface RawCheckNode {
  readonly __typename?: string
  readonly name?: string | null
  readonly conclusion?: string | null
  readonly status?: string | null
  readonly context?: string | null
  readonly state?: string | null
}

export interface RawIssueNode {
  readonly __typename?: string
  readonly number: number
  readonly title: string
  readonly state?: string
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly closedAt?: string | null
  readonly url?: string
  readonly body?: string
  readonly author?: RawAuthor | null
  readonly comments?: { readonly totalCount?: number }
  readonly labels?: { readonly nodes?: readonly { readonly name?: string }[] }
}

export interface RawPullNode {
  readonly number: number
  readonly title: string
  readonly state?: string
  readonly isDraft?: boolean
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly mergedAt?: string | null
  readonly mergeable?: string | null
  readonly mergeStateStatus?: string | null
  readonly additions?: number
  readonly deletions?: number
  readonly changedFiles?: number
  readonly headRefName?: string
  readonly baseRefName?: string
  readonly url?: string
  readonly body?: string
  readonly author?: RawAuthor | null
  readonly reviewDecision?: string | null
  readonly comments?: { readonly totalCount?: number }
  readonly reviews?: { readonly totalCount?: number }
  readonly commits?: { readonly totalCount?: number }
  readonly labels?: { readonly nodes?: readonly { readonly name?: string }[] }
  readonly statusCheckRollup?: { readonly contexts?: { readonly nodes?: readonly RawCheckNode[] } } | null
}

export interface RawComment {
  readonly id?: number | string
  readonly user?: RawAuthor | null
  readonly body?: string
  readonly created_at?: string
  readonly submitted_at?: string
  readonly state?: string
}

const SUMMARY_FIELDS = `
  number title state isDraft createdAt updatedAt mergedAt mergeable
  headRefName baseRefName url
  author { login avatarUrl }
`

const PULL_FIELDS = `
  ${SUMMARY_FIELDS}
  mergeStateStatus additions deletions changedFiles body
  reviewDecision
  comments { totalCount } reviews { totalCount } commits { totalCount }
  labels(first: 20) { nodes { name } }
  statusCheckRollup { contexts(first: 50) { nodes {
    __typename
    ... on CheckRun { name conclusion status }
    ... on StatusContext { context state }
  } } }
`

export const PULL_LIST_QUERY = `query($owner: String!, $name: String!, $states: [PullRequestState!]) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 50, states: $states, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { ${SUMMARY_FIELDS} }
    }
  }
}`

export const PULL_ONE_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { ${PULL_FIELDS} }
  }
}`

const ISSUE_LIST_FIELDS = `__typename number title state createdAt updatedAt closedAt url author { login avatarUrl }`

const ISSUE_DETAIL_FIELDS = `
  ${ISSUE_LIST_FIELDS}
  body labels(first: 20) { nodes { name } } comments { totalCount }
`

export const ISSUE_LIST_QUERY = `query($owner: String!, $name: String!, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) {
    issues(first: 50, states: $states, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { ${ISSUE_LIST_FIELDS} }
    }
  }
}`

export const ISSUE_ONE_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) { ${ISSUE_DETAIL_FIELDS} }
  }
}`

export const PULL_NODE_ID_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { id } }
}`

export const PULL_READY_MUTATION = `mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }`

export const PULL_DRAFT_MUTATION = `mutation($id: ID!) { convertPullRequestToDraft(input: { pullRequestId: $id }) { clientMutationId } }`

export function mergeStatusOf(node: RawPullNode): GithubMergeStatusView {
  if (node.isDraft === true) return 'draft'
  if (node.mergeable === 'CONFLICTING') return 'conflicting'
  switch (node.mergeStateStatus) {
    case 'CLEAN':
    case 'HAS_HOOKS':
      return 'clean'
    case 'BLOCKED':
      return 'blocked'
    case 'BEHIND':
      return 'behind'
    case 'DIRTY':
      return 'conflicting'
    case 'DRAFT':
      return 'draft'
    default:
      return node.mergeable === 'MERGEABLE' ? 'clean' : 'unknown'
  }
}

export function checkStateOf(node: RawCheckNode): GithubCheckStateView {
  if (node.__typename === 'StatusContext') {
    switch (node.state) {
      case 'SUCCESS':
        return 'success'
      case 'FAILURE':
      case 'ERROR':
        return 'failure'
      case 'PENDING':
        return 'pending'
      default:
        return 'neutral'
    }
  }
  switch (node.conclusion) {
    case 'SUCCESS':
      return 'success'
    case 'FAILURE':
    case 'TIMED_OUT':
    case 'CANCELLED':
    case 'ACTION_REQUIRED':
    case 'STARTUP_FAILURE':
      return 'failure'
    case 'SKIPPED':
      return 'skipped'
    case 'NEUTRAL':
      return 'neutral'
    default:
      return 'pending'
  }
}

function checksOf(node: RawPullNode): readonly GithubCheckView[] {
  const nodes = node.statusCheckRollup?.contexts?.nodes ?? []
  return nodes.map((entry) => ({
    name: entry.name ?? entry.context ?? 'check',
    state: checkStateOf(entry),
  }))
}

function reviewStateOf(node: RawPullNode): GithubReviewStateView {
  switch (node.reviewDecision) {
    case 'APPROVED':
      return 'approved'
    case 'CHANGES_REQUESTED':
      return 'changes_requested'
    case 'REVIEW_REQUIRED':
      return 'review_required'
    default:
      return 'none'
  }
}

function pullStateOf(state: string | undefined): GithubPullStateView {
  switch (state) {
    case 'MERGED':
      return 'merged'
    case 'CLOSED':
      return 'closed'
    default:
      return 'open'
  }
}

function countsOf(node: RawPullNode): {
  readonly additions: number
  readonly deletions: number
  readonly changedFiles: number
  readonly commits: number
  readonly comments: number
  readonly reviews: number
} {
  return {
    additions: node.additions ?? 0,
    deletions: node.deletions ?? 0,
    changedFiles: node.changedFiles ?? 0,
    commits: node.commits?.totalCount ?? 0,
    comments: node.comments?.totalCount ?? 0,
    reviews: node.reviews?.totalCount ?? 0,
  }
}

function labelsOf(node: {
  readonly labels?: { readonly nodes?: readonly { readonly name?: string }[] }
}): readonly string[] {
  return (node.labels?.nodes ?? []).flatMap((label) =>
    label.name === undefined || label.name === '' ? [] : [label.name],
  )
}

export function toSummary(node: RawPullNode): GithubPullSummaryView {
  return {
    number: node.number,
    title: node.title,
    state: pullStateOf(node.state),
    draft: node.isDraft === true,
    author: node.author?.login ?? 'ghost',
    avatarUrl: node.author?.avatarUrl ?? null,
    createdAt: node.createdAt ?? '',
    updatedAt: node.updatedAt ?? '',
    mergedAt: node.mergedAt ?? null,
    headBranch: node.headRefName ?? '',
    baseBranch: node.baseRefName ?? '',
    mergeStatus: mergeStatusOf(node),
    url: node.url ?? '',
  }
}

function issueStateOf(state: string | undefined): GithubIssueStateView {
  return state === 'CLOSED' ? 'closed' : 'open'
}

export function toIssueSummary(node: RawIssueNode): GithubIssueSummaryView {
  return {
    number: node.number,
    title: node.title,
    state: issueStateOf(node.state),
    author: node.author?.login ?? 'ghost',
    avatarUrl: node.author?.avatarUrl ?? null,
    createdAt: node.createdAt ?? '',
    updatedAt: node.updatedAt ?? '',
    closedAt: node.closedAt ?? null,
    url: node.url ?? '',
  }
}

export function toIssue(node: RawIssueNode): GithubIssueView {
  return {
    ...toIssueSummary(node),
    body: node.body ?? '',
    labels: [...labelsOf(node)],
    comments: node.comments?.totalCount ?? 0,
  }
}

export function toPull(node: RawPullNode): GithubPullView {
  return {
    ...toSummary(node),
    reviewState: reviewStateOf(node),
    body: node.body ?? '',
    labels: [...labelsOf(node)],
    checks: [...checksOf(node)],
    ...countsOf(node),
  }
}

function reviewStateFromRest(state: string | undefined): GithubReviewStateView {
  switch (state) {
    case 'APPROVED':
      return 'approved'
    case 'CHANGES_REQUESTED':
      return 'changes_requested'
    case 'COMMENTED':
      return 'none'
    default:
      return 'none'
  }
}

export function toComment(raw: RawComment, kind: 'comment' | 'review'): GithubCommentView {
  return {
    id: String(raw.id ?? ''),
    kind,
    author: raw.user?.login ?? 'ghost',
    avatarUrl: raw.user?.avatar_url ?? raw.user?.avatarUrl ?? null,
    body: raw.body ?? '',
    createdAt: raw.created_at ?? raw.submitted_at ?? '',
    reviewState: kind === 'review' ? reviewStateFromRest(raw.state) : null,
  }
}

export function mergeTimeline(
  comments: readonly GithubCommentView[],
  reviews: readonly GithubCommentView[],
): readonly GithubCommentView[] {
  return [...comments, ...reviews].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
}
