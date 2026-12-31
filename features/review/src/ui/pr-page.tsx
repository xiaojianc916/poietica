import { Icon, liveNow, TextField, textSelectionMenu } from '@poietica/design-system'
import { errorMessageOf, relativeTime } from '@poietica/foundation'
import { Clipboard, computed, type JSX, List, linkedSignal, Scroll, signal, Text, token, View } from 'nsh'
import { TextView } from 'nsh/base'
import {
  Button,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  Spinner,
} from 'nsh-ui'
import { QueryClient, QueryClientProvider, useMutation, useQuery } from 'tanstack-query-nsh'
import { PrAvatar } from './avatar'
import { type GithubAccess, GithubClient } from './github-client'
import type {
  GithubCommentView,
  GithubIssueSummaryView,
  GithubIssueView,
  GithubMergeMethodView,
  GithubPullSummaryView,
  GithubPullView,
  GithubRepositoryView,
} from './github-model'
import {
  isNarrowReview,
  mergeReviewEntries,
  type PrFilter,
  type ReviewEntry,
  reviewCounts,
  visibleReviewEntries,
} from './pr-list'

export type {
  GithubCommentView,
  GithubIssueSummaryView,
  GithubIssueView,
  GithubPullSummaryView,
  GithubPullView,
  GithubRepositoryView,
}

export interface ReviewCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

type PrTab = 'summary' | 'changes' | 'timeline'

const FILTERS: readonly { readonly label: string; readonly value: PrFilter }[] = [
  { label: '全部', value: 'all' },
  { label: 'PR', value: 'prs' },
  { label: '议题', value: 'issues' },
]

const TAB_LABEL: Readonly<Record<PrTab, string>> = { summary: '概览', changes: '改动', timeline: '时间线' }
const TABS: readonly PrTab[] = ['summary', 'changes', 'timeline']

const REVIEW_WORD: Readonly<Record<'approved' | 'changes_requested' | 'review_required' | 'none', string>> = {
  approved: '已批准',
  changes_requested: '要求改动',
  review_required: '需要评审',
  none: '没有评审',
}

const reviewQueryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 0, staleTime: 15_000 },
  },
})

interface ReviewListData {
  readonly repository: GithubRepositoryView | null
  readonly pulls: readonly GithubPullSummaryView[]
  readonly issues: readonly GithubIssueSummaryView[]
}

interface ReviewTarget {
  readonly kind: 'pull' | 'issue'
  readonly number: number
}

type ReviewDetailData =
  | { readonly kind: 'pull'; readonly pull: GithubPullView; readonly comments: readonly GithubCommentView[] }
  | { readonly kind: 'issue'; readonly issue: GithubIssueView; readonly comments: readonly GithubCommentView[] }

interface CommentVariables {
  readonly workspaceId: string
  readonly target: ReviewTarget
  readonly body: string
}

interface MergeVariables {
  readonly workspaceId: string
  readonly number: number
  readonly method: GithubMergeMethodView
}

function entryKey(entry: Pick<ReviewEntry, 'kind' | 'number'>): string {
  return `${entry.kind}:${String(entry.number)}`
}

export class PrSession {
  readonly workspaceId = signal('')
  readonly #core: ReviewCore
  readonly #clients = new Map<string, GithubClient>()
  #closed = false

  constructor(core: ReviewCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
    this.#clients.clear()
    this.workspaceId.set('')
  }

  setWorkspace(workspaceId: string): void {
    if (this.#closed) return
    const previous = this.workspaceId()
    if (previous === workspaceId) return
    if (previous !== '') this.#clients.delete(previous)
    this.workspaceId.set(workspaceId)
  }

  clientFor(workspaceId: string): GithubClient {
    const cached = this.#clients.get(workspaceId)
    if (cached !== undefined) return cached
    const client = new GithubClient({
      access: async (refreshToken) => {
        const params = refreshToken ? { workspaceId, refreshToken: true } : { workspaceId }
        return await this.#core.request<GithubAccess>('github.access', params)
      },
    })
    this.#clients.set(workspaceId, client)
    return client
  }
}

export interface CodeReviewPageProps {
  readonly session: PrSession
  readonly onSendToAgent: (text: string) => void
  readonly onOpenExternal: (url: string) => void
}

export function CodeReviewPage(props: CodeReviewPageProps) {
  return (
    <QueryClientProvider client={reviewQueryClient}>
      <ReviewBody {...props} />
    </QueryClientProvider>
  )
}

function ReviewBody(props: CodeReviewPageProps) {
  const session = props.session
  const filter = signal<PrFilter>('all')
  const query = signal('')
  const selected = linkedSignal<string | null>(() => {
    session.workspaceId()
    return null
  })
  const tab = linkedSignal<PrTab>(() => {
    session.workspaceId()
    return 'summary'
  })
  const draft = linkedSignal<string>(() => {
    session.workspaceId()
    return ''
  })
  const width = signal<number | null>(null)
  const target = linkedSignal<ReviewTarget | null>(() => {
    session.workspaceId()
    return null
  })
  const failure = signal<string | null>(null)

  const workspaceId = () => session.workspaceId()

  const listQuery = useQuery<ReviewListData>(() => {
    const id = session.workspaceId()
    const client = session.clientFor(id)
    return {
      queryKey: ['github', 'list', id],
      queryFn: async ({ signal }) => {
        const repository = await client.repository()
        if (repository === null) return { repository: null, pulls: [], issues: [] }
        const [pulls, issues] = await Promise.all([client.pullRequests(signal), client.issues(signal)])
        return { repository, pulls, issues }
      },
    }
  })

  const detailQuery = useQuery<ReviewDetailData | null>(() => {
    const id = session.workspaceId()
    const active = target()
    const client = session.clientFor(id)
    return {
      queryKey: ['github', 'detail', id, active?.kind ?? 'none', active?.number ?? 0],
      enabled: active !== null,
      queryFn: async ({ signal }) => {
        if (active === null) return null
        if (active.kind === 'pull') {
          const [pull, comments] = await Promise.all([
            client.pullRequest(active.number, signal),
            client.comments(active.number, signal),
          ])
          return { kind: 'pull', pull, comments }
        }
        const [issue, comments] = await Promise.all([
          client.issue(active.number, signal),
          client.issueComments(active.number, signal),
        ])
        return { kind: 'issue', issue, comments }
      },
    }
  })

  const commentMutation = useMutation<GithubCommentView, Error, CommentVariables>(() => ({
    mutationFn: async (vars) => {
      const client = session.clientFor(vars.workspaceId)
      return await client.comment(vars.target.number, vars.body)
    },
    onSuccess: async (_data, vars) => {
      failure.set(null)
      await reviewQueryClient.invalidateQueries({ queryKey: ['github', 'detail', vars.workspaceId] })
    },
    onError: (error) => failure.set(errorMessageOf(error)),
  }))

  const mergeMutation = useMutation<void, Error, MergeVariables>(() => ({
    mutationFn: async (vars) => {
      const client = session.clientFor(vars.workspaceId)
      await client.merge(vars.number, vars.method)
    },
    onSuccess: async (_data, vars) => {
      failure.set(null)
      await Promise.all([
        reviewQueryClient.invalidateQueries({ queryKey: ['github', 'detail', vars.workspaceId] }),
        reviewQueryClient.invalidateQueries({ queryKey: ['github', 'list', vars.workspaceId] }),
      ])
    },
    onError: (error) => failure.set(errorMessageOf(error)),
  }))

  const busy = () => commentMutation.isPending() || mergeMutation.isPending()
  const listData = () => listQuery()
  const repository = () => listData()?.repository ?? null
  const pulls = () => listData()?.pulls ?? null
  const issues = () => listData()?.issues ?? null
  const pull = (): GithubPullView | null => {
    const detail = detailQuery()
    return detail?.kind === 'pull' ? detail.pull : null
  }
  const comments = () => {
    const detail = detailQuery()
    return detail?.kind === 'pull' ? detail.comments : null
  }
  const issue = (): GithubIssueView | null => {
    const detail = detailQuery()
    return detail?.kind === 'issue' ? detail.issue : null
  }
  const issueComments = () => {
    const detail = detailQuery()
    return detail?.kind === 'issue' ? detail.comments : null
  }
  const failureText = () => failure() ?? messageOfNullable(listQuery.error()) ?? messageOfNullable(detailQuery.error())

  const entries = computed(() => mergeReviewEntries(pulls() ?? [], issues() ?? []))
  const visible = computed(() => visibleReviewEntries(entries(), filter(), query(), repository()))
  const counts = () => reviewCounts(pulls(), issues())
  const narrow = () => isNarrowReview(width())

  const pick = (entry: ReviewEntry) => {
    selected.set(entryKey(entry))
    draft.set('')
    failure.set(null)
    if (entry.kind === 'pull') tab.set('summary')
    target.set({ kind: entry.kind, number: entry.number })
  }

  const submitComment = (text: string) => {
    const id = workspaceId()
    const active = target()
    if (id === '' || active === null || text.trim() === '') return
    failure.set(null)
    commentMutation.mutate({ workspaceId: id, target: active, body: text })
  }

  const merge = (method: GithubMergeMethodView) => {
    const id = workspaceId()
    const active = target()
    const current = pull()
    if (id === '' || active === null || active.kind !== 'pull' || current === null) return
    failure.set(null)
    mergeMutation.mutate({ workspaceId: id, number: current.number, method })
  }

  const sendToAgent = () => {
    const current = pull()
    if (current === null) return
    const repo = repository()
    const where = repo === null ? `#${String(current.number)}` : `${repo.fullName}#${String(current.number)}`
    props.onSendToAgent(`请审查这个 pull request：${where} ${current.title}\n${current.url}\n`)
  }

  return (
    <View
      testID="review-page"
      onLayout={(event) => width.set(event.bounds.size.width)}
      style={{ flex: 1, minHeight: 0, flexDirection: 'row', backgroundColor: token('background') }}
    >
      <PrSidebar
        counts={counts}
        filter={filter}
        query={query}
        busy={busy}
        selected={selected}
        rows={visible}
        onFilter={(value) => filter.set(value)}
        onQuery={(value) => query.set(value)}
        onRefresh={() => {
          failure.set(null)
          void listQuery.refetch()
        }}
        onPick={pick}
      />

      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        {issue() === null ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 34, paddingHorizontal: 12 }}>
            <Each of={TABS} key="index">
              {(entry) => (
                <Button
                  variant="ghost"
                  class="h-auto justify-start p-0 font-normal"
                  accessibilityLabel={TAB_LABEL[entry()]}
                  accessibilityState={{ selected: tab() === entry() }}
                  onPress={() => tab.set(entry())}
                  hoverStyle={{ backgroundColor: token('accent') }}
                  style={{
                    height: 24,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 10,
                    borderRadius: token('radius-md'),
                    borderCurve: 'continuous',
                    backgroundColor: tab() === entry() ? token('accent') : 'transparent',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      color: tab() === entry() ? token('foreground') : token('muted-foreground'),
                    }}
                  >
                    {TAB_LABEL[entry()]}
                  </Text>
                  {entry() === 'changes' && pull() !== null ? (
                    <>
                      <Text style={{ fontSize: 12, lineHeight: 16, color: token('success') }}>
                        {`+${String(pull()?.additions ?? 0)}`}
                      </Text>
                      <Text style={{ fontSize: 12, lineHeight: 16, color: token('destructive') }}>
                        {`−${String(pull()?.deletions ?? 0)}`}
                      </Text>
                    </>
                  ) : null}
                </Button>
              )}
            </Each>
          </View>
        ) : null}

        <View style={{ flex: 1, minHeight: 0 }}>
          {issue() !== null ? (
            <IssueBody
              issue={() => issue() ?? emptyIssue()}
              comments={() => issueComments()}
              draft={draft}
              busy={busy}
              repositoryName={() => repository()?.name ?? null}
              onDraft={(value) => draft.set(value)}
              onComment={() => {
                const text = draft()
                draft.set('')
                submitComment(text)
              }}
            />
          ) : pull() === null ? (
            <Blank title="选择一条 pull request" detail="从列表里选一条，在这里审查。" />
          ) : (
            <PullBody
              pull={pull() ?? emptyPull()}
              comments={comments()}
              tab={tab()}
              draft={draft()}
              busy={busy()}
              repositoryName={repository()?.name ?? null}
              onDraft={(value) => draft.set(value)}
              onComment={() => {
                const text = draft()
                draft.set('')
                submitComment(text)
              }}
            />
          )}
        </View>
      </View>

      {!narrow() && issue() === null ? (
        <PrInfoColumn
          pull={pull}
          comments={comments}
          busy={busy}
          onMerge={merge}
          onCopyLink={() => {
            const current = pull()
            if (current !== null) copyText(current.url)
          }}
          onOpenExternal={() => {
            const current = pull()
            if (current !== null) props.onOpenExternal(current.url)
          }}
          onSendToAgent={sendToAgent}
        />
      ) : null}

      {failureText() === null ? null : (
        <View
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: 12,
            paddingVertical: 10,
            paddingHorizontal: 12,
            borderRadius: token('radius-lg'),
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: token('destructive'),
            backgroundColor: token('popover'),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('destructive') }}>{failureText()}</Text>
        </View>
      )}
    </View>
  )
}

function PrSidebar(props: {
  readonly counts: () => { readonly all: number; readonly prs: number; readonly issues: number }
  readonly filter: () => PrFilter
  readonly query: () => string
  readonly busy: () => boolean
  readonly selected: () => string | null
  readonly rows: () => readonly ReviewEntry[]
  readonly onFilter: (filter: PrFilter) => void
  readonly onQuery: (value: string) => void
  readonly onRefresh: () => void
  readonly onPick: (entry: ReviewEntry) => void
}) {
  return (
    <View testID="pr-sidebar" style={{ width: 320, flexShrink: 0, minHeight: 0 }}>
      <SidebarHead
        counts={props.counts}
        filter={props.filter}
        query={props.query}
        busy={props.busy}
        onFilter={props.onFilter}
        onQuery={props.onQuery}
        onRefresh={props.onRefresh}
      />
      <View style={{ flex: 1, minHeight: 0 }}>
        {props.rows().length === 0 ? (
          <View style={{ paddingHorizontal: 12, paddingTop: 4 }}>
            <View style={{ alignItems: 'center', paddingVertical: 48, gap: 4 }}>
              <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
                {props.query().trim() === '' ? '没有 pull request' : '没有匹配项'}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
                {props.query().trim() === '' ? '这个仓库的 pull request 会显示在这里。' : '没有符合该搜索的内容。'}
              </Text>
            </View>
          </View>
        ) : (
          <List
            testID="pr-list"
            each={props.rows()}
            keyExtractor={(entry) => entryKey(entry)}
            estimatedItemSize={64}
            style={{ flex: 1, minHeight: 0 }}
            contentStyle={{ paddingHorizontal: 12, paddingTop: 4, paddingBottom: 24, gap: 6 }}
          >
            {(entry) => (
              <ReviewRow
                entry={entry}
                selected={() => props.selected() === entryKey(entry())}
                onPress={() => props.onPick(entry())}
              />
            )}
          </List>
        )}
      </View>
    </View>
  )
}

function PrInfoColumn(props: {
  readonly pull: () => GithubPullView | null
  readonly comments: () => readonly GithubCommentView[] | null
  readonly busy: () => boolean
  readonly onMerge: (method: 'merge' | 'squash' | 'rebase') => void
  readonly onCopyLink: () => void
  readonly onOpenExternal: () => void
  readonly onSendToAgent: () => void
}) {
  return (
    <View testID="pr-info" style={{ width: 352, flexShrink: 0, minHeight: 0 }}>
      <View
        style={{
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 4,
          paddingHorizontal: 16,
        }}
      >
        <IconButton label="复制链接" icon="Link2" disabled={props.pull() === null} onPress={props.onCopyLink} />
        <IconButton
          label="在 GitHub 打开"
          icon="ExternalLink"
          disabled={props.pull() === null}
          onPress={props.onOpenExternal}
        />
        <IconButton label="发送给 agent" icon="Send" disabled={props.pull() === null} onPress={props.onSendToAgent} />
        <MergeButton pull={props.pull()} busy={props.busy()} onMerge={props.onMerge} />
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 28 }}>
          <InfoSection label="合并状态">
            {props.pull() === null ? (
              <Text style={{ fontSize: 13, lineHeight: 18.85, color: token('muted-foreground') }}>
                pull request 不可用
              </Text>
            ) : (
              <MergeStatusLine pull={props.pull() ?? emptyPull()} />
            )}
          </InfoSection>
          <InfoSection label="评论">
            <CommentDigest comments={props.comments} />
          </InfoSection>
          <InfoSection label="评审">
            <Text style={{ fontSize: 13, lineHeight: 18.85, color: token('foreground') }}>
              {props.pull() === null ? REVIEW_WORD.none : REVIEW_WORD[(props.pull() ?? emptyPull()).reviewState]}
            </Text>
          </InfoSection>
          <InfoSection label="检查">
            <Checks checks={() => props.pull()?.checks ?? []} />
          </InfoSection>
        </View>
      </Scroll>
    </View>
  )
}

function SidebarHead(props: {
  readonly counts: () => { readonly all: number; readonly prs: number; readonly issues: number }
  readonly filter: () => PrFilter
  readonly query: () => string
  readonly busy: () => boolean
  readonly onFilter: (filter: PrFilter) => void
  readonly onQuery: (value: string) => void
  readonly onRefresh: () => void
}) {
  const narrowed = () => props.query() !== '' || props.filter() !== 'all'
  return (
    <View style={{ flexShrink: 0, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 }}>
      <View style={{ height: 36, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text
          style={{
            flex: 1,
            fontSize: 15,
            lineHeight: 20,
            fontWeight: '600',
            numberOfLines: 1,
            color: token('foreground'),
          }}
        >
          代码审查
        </Text>
        <DropdownMenu
          align="end"
          trigger={
            <Button
              variant="ghost"
              class="h-auto justify-start p-0 font-normal"
              accessibilityLabel="筛选"
              style={{
                width: 28,
                height: 28,
                borderRadius: token('radius-md'),
                borderCurve: 'continuous',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="Funnel" color={token('muted-foreground')} size={14} />
            </Button>
          }
        >
          <DropdownMenuRadioGroup value={props.filter()} onChange={({ value }) => props.onFilter(value as PrFilter)}>
            <Each of={FILTERS} key={(tab) => tab.value}>
              {(tab) => <DropdownMenuRadioItem value={tab().value}>{tab().label}</DropdownMenuRadioItem>}
            </Each>
          </DropdownMenuRadioGroup>
        </DropdownMenu>
        <DropdownMenu
          align="end"
          trigger={
            <Button
              variant="ghost"
              class="h-auto justify-start p-0 font-normal"
              accessibilityLabel="更多代码审查操作"
              style={{
                width: 28,
                height: 28,
                borderRadius: token('radius-md'),
                borderCurve: 'continuous',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="MoreHorizontal" color={token('muted-foreground')} size={14} />
            </Button>
          }
        >
          <DropdownMenuItem disabled={props.busy()} onSelect={props.onRefresh}>
            <Icon name="RotateCw" color={token('muted-foreground')} size={14} />
            刷新
          </DropdownMenuItem>
          {narrowed() ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  props.onFilter('all')
                  props.onQuery('')
                }}
              >
                <Icon name="X" color={token('muted-foreground')} size={14} />
                清除筛选
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenu>
      </View>

      <View
        style={{
          marginTop: 4,
          height: 32,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingLeft: 10,
          paddingRight: 4,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          borderWidth: 1,
          borderColor: token('divider'),
          backgroundColor: token('surface'),
        }}
      >
        <Icon name="Search" color={token('placeholder')} size={14} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <TextField
            testID="pr-search"
            value={props.query()}
            placeholder="搜索或粘贴 PR 链接"
            onChange={({ value }) => props.onQuery(value)}
            onKeyPress={(event) => {
              if (event.key === 'Escape' && props.query() !== '') props.onQuery('')
            }}
            style={{ minHeight: 24, paddingVertical: 0, borderWidth: 0, backgroundColor: 'transparent' }}
          />
        </View>
        {props.query() === '' ? null : (
          <Button
            variant="ghost"
            class="h-auto justify-start p-0 font-normal"
            accessibilityLabel="清除搜索"
            onPress={() => props.onQuery('')}
            style={{
              width: 24,
              height: 24,
              borderRadius: token('radius-md'),
              borderCurve: 'continuous',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="X" color={token('muted-foreground')} size={14} />
          </Button>
        )}
      </View>

      <FilterTabs counts={props.counts} filter={props.filter} onFilter={props.onFilter} />
    </View>
  )
}

function FilterTabs(props: {
  readonly counts: () => { readonly all: number; readonly prs: number; readonly issues: number }
  readonly filter: () => PrFilter
  readonly onFilter: (filter: PrFilter) => void
}) {
  return (
    <View style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
      <Each of={FILTERS} key={(tab) => tab.value}>
        {(tab) => (
          <Button
            variant="ghost"
            class="h-auto justify-start p-0 font-normal"
            accessibilityLabel={`${tab().label}, ${String(props.counts()[tab().value])}`}
            accessibilityState={{ selected: props.filter() === tab().value }}
            onPress={() => props.onFilter(tab().value)}
            hoverStyle={{ backgroundColor: token('accent') }}
            style={{
              height: 20,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 6,
              borderRadius: token('radius-md'),
              borderCurve: 'continuous',
              backgroundColor: props.filter() === tab().value ? token('accent') : 'transparent',
            }}
          >
            <Text
              style={{
                fontSize: 11,
                lineHeight: 15,
                color: props.filter() === tab().value ? token('foreground') : token('muted-foreground'),
              }}
            >
              {tab().label}
            </Text>
            <Text style={{ fontSize: 11, lineHeight: 15, opacity: 0.7, color: token('muted-foreground') }}>
              {String(props.counts()[tab().value])}
            </Text>
          </Button>
        )}
      </Each>
    </View>
  )
}

function ReviewRow(props: {
  readonly entry: () => ReviewEntry
  readonly selected: () => boolean
  readonly onPress: () => void
}) {
  const view = () => stateViewOf(props.entry())
  const entry = (): ReviewEntry => props.entry()
  const now = liveNow()
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      testID={entry().kind === 'pull' ? `pr-row-${String(entry().number)}` : `issue-row-${String(entry().number)}`}
      accessibilityLabel={`#${String(entry().number)} ${entry().title}`}
      accessibilityState={{ selected: props.selected() }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: token('accent') }}
      style={{
        flexDirection: 'column',
        gap: 4,
        paddingVertical: 8,
        paddingLeft: 12,
        paddingRight: 4,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: props.selected() ? token('accent') : 'transparent',
      }}
    >
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', numberOfLines: 2, color: token('foreground') }}>
        {entry().title}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name={view().icon} color={view().tone} size={14} />
        <PrAvatar
          login={entry().author}
          url={entry().avatarUrl}
          size="sm"
          testID={
            entry().kind === 'pull' ? `pr-avatar-${String(entry().number)}` : `issue-avatar-${String(entry().number)}`
          }
        />
        <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: token('muted-foreground') }}>
          {entry().author}
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>·</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
          {relativeTime(Date.parse(entry().createdAt), now())}
        </Text>
        <View style={{ flex: 1 }} />
        <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.8, color: token('muted-foreground') }}>
          {`#${String(entry().number)}`}
        </Text>
      </View>
    </Button>
  )
}

function PullBody(props: {
  readonly pull: GithubPullView
  readonly comments: readonly GithubCommentView[] | null
  readonly tab: PrTab
  readonly draft: string
  readonly busy: boolean
  readonly repositoryName: string | null
  readonly onDraft: (value: string) => void
  readonly onComment: () => void
}) {
  const presentation = () => stateOf(props.pull)
  const now = liveNow()
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            width: '100%',
            maxWidth: 832,
            alignSelf: 'center',
            paddingHorizontal: 24,
            paddingTop: 8,
            paddingBottom: 64,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View
              style={{
                height: 24,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 10,
                borderRadius: token('radius-full'),
                borderCurve: 'circular',
                backgroundColor: token('accent'),
              }}
            >
              <Icon name={presentation().icon} color={presentation().tone} size={14} />
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: presentation().tone }}>
                {presentation().label}
              </Text>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: token('muted-foreground') }}>
              {props.repositoryName === null
                ? `#${String(props.pull.number)}`
                : `${props.repositoryName} #${String(props.pull.number)}`}
            </Text>
          </View>
          <Text
            style={{
              marginTop: 12,
              fontSize: 28,
              lineHeight: 32,
              fontWeight: '600',
              letterSpacing: -0.4,
              color: token('foreground'),
            }}
          >
            {props.pull.title}
          </Text>
          <View style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <PrAvatar
              login={props.pull.author}
              url={props.pull.avatarUrl}
              size="sm"
              testID={`pr-detail-avatar-${String(props.pull.number)}`}
            />
            <Text style={{ fontSize: 12, lineHeight: 18, fontWeight: '500', color: token('foreground') }}>
              {props.pull.author}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>·</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
              {relativeTime(Date.parse(props.pull.createdAt), now())}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>·</Text>
            <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, numberOfLines: 1, color: token('muted-foreground') }}>
              {`${props.pull.headBranch} → ${props.pull.baseBranch}`}
            </Text>
          </View>

          {props.tab === 'summary' ? <SummaryTab pull={props.pull} comments={props.comments} /> : null}
          {props.tab === 'changes' ? <ChangesTab pull={props.pull} /> : null}
          {props.tab === 'timeline' ? <TimelineTab comments={props.comments} /> : null}
        </View>
      </Scroll>

      <View style={{ flexShrink: 0, paddingHorizontal: 12, paddingBottom: 12 }}>
        <View style={{ width: '100%', maxWidth: 832, alignSelf: 'center' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: 8,
              padding: 8,
              borderRadius: token('radius-lg'),
              borderCurve: 'continuous',
              borderWidth: 1,
              borderColor: token('divider'),
              backgroundColor: token('surface'),
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField
                testID="pr-comment"
                multiline
                value={props.draft}
                placeholder={props.tab === 'timeline' ? '留下评论' : '写评论…'}
                style={{ minHeight: 38 }}
                onChange={({ value }) => props.onDraft(value)}
              />
            </View>
            <Button
              variant="ghost"
              class="h-auto justify-start p-0 font-normal"
              testID="pr-comment-send"
              accessibilityLabel="发送评论"
              onPress={props.draft.trim() === '' || props.busy ? undefined : props.onComment}
              style={{
                width: 28,
                height: 28,
                borderRadius: token('radius-md'),
                borderCurve: 'continuous',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: token('primary'),
                opacity: props.draft.trim() === '' || props.busy ? 0.4 : 1,
              }}
            >
              <Icon name="ArrowUp" color={token('primary-foreground')} size={14} />
            </Button>
          </View>
        </View>
      </View>
    </View>
  )
}

function SummaryTab(props: { readonly pull: GithubPullView; readonly comments: readonly GithubCommentView[] | null }) {
  const menu = textSelectionMenu()
  return (
    <View style={{ marginTop: 16, gap: 12 }}>
      {props.pull.body.trim() === '' ? (
        <Text style={{ fontSize: 14, lineHeight: 20, color: token('muted-foreground') }}>没有提供正文。</Text>
      ) : (
        <TextView
          markdown={props.pull.body}
          selectable
          ref={menu.ref}
          contextMenu={menu.contextMenu}
          onContextMenuSelect={menu.onContextMenuSelect}
          styles={proseStyles()}
        />
      )}
      <View style={{ marginTop: 16, gap: 8 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
          {`评论 ${String(props.comments?.length ?? 0)}`}
        </Text>
        {props.comments === null ? (
          <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>正在加载评论…</Text>
        ) : props.comments.length === 0 ? (
          <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: token('muted-foreground') }}>
            没有评论
          </Text>
        ) : (
          <Each of={props.comments} key={(comment) => comment.id}>
            {(comment) => <CommentCard comment={comment} />}
          </Each>
        )}
      </View>
    </View>
  )
}

function ChangesTab(props: { readonly pull: GithubPullView }) {
  return (
    <View style={{ marginTop: 16, gap: 12 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>改动</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, color: token('muted-foreground') }}>
          {`${String(props.pull.changedFiles)} 个文件有改动`}
        </Text>
        <Text
          style={{ fontSize: 14, lineHeight: 20, color: token('success') }}
        >{`+${String(props.pull.additions)}`}</Text>
        <Text style={{ fontSize: 14, lineHeight: 20, color: token('destructive') }}>
          {`−${String(props.pull.deletions)}`}
        </Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
        这里暂不展示逐文件的 diff。去 GitHub 上打开这条 pull request 查看。
      </Text>
    </View>
  )
}

function TimelineTab(props: { readonly comments: readonly GithubCommentView[] | null }) {
  return (
    <View style={{ marginTop: 16, gap: 12 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>动态</Text>
      {props.comments === null ? (
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>正在加载动态…</Text>
      ) : props.comments.length === 0 ? (
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>暂无动态</Text>
      ) : (
        <Each of={props.comments} key={(comment) => comment.id}>
          {(comment) => <CommentCard comment={comment} />}
        </Each>
      )}
    </View>
  )
}

function CommentCard(props: { readonly comment: () => GithubCommentView }) {
  const word = () => (props.comment().reviewState === null ? '' : REVIEW_WORD[props.comment().reviewState ?? 'none'])
  const menu = textSelectionMenu()
  const now = liveNow()
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 10,
        padding: 12,
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('surface'),
      }}
    >
      <PrAvatar
        login={props.comment().author}
        url={props.comment().avatarUrl}
        size="md"
        testID={`comment-avatar-${props.comment().id}`}
      />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
          <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: token('foreground') }}>
            {props.comment().author}
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
            {relativeTime(Date.parse(props.comment().createdAt), now())}
          </Text>
          {word() === '' ? null : (
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>{`· ${word()}`}</Text>
          )}
        </View>
        {props.comment().body.trim() === '' ? null : (
          <TextView
            markdown={props.comment().body}
            selectable
            ref={menu.ref}
            contextMenu={menu.contextMenu}
            onContextMenuSelect={menu.onContextMenuSelect}
            styles={proseStyles()}
          />
        )}
      </View>
    </View>
  )
}

function IssueBody(props: {
  readonly issue: () => GithubIssueView
  readonly comments: () => readonly GithubCommentView[] | null
  readonly draft: () => string
  readonly busy: () => boolean
  readonly repositoryName: () => string | null
  readonly onDraft: (value: string) => void
  readonly onComment: () => void
}) {
  const presentation = (): StateView => issueStateOf(props.issue())
  const commentCount = (): number => props.comments()?.length ?? props.issue().comments
  const menu = textSelectionMenu()
  const now = liveNow()
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            width: '100%',
            maxWidth: 832,
            alignSelf: 'center',
            paddingHorizontal: 24,
            paddingTop: 8,
            paddingBottom: 64,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View
              style={{
                height: 24,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 10,
                borderRadius: token('radius-full'),
                borderCurve: 'circular',
                backgroundColor: token('accent'),
              }}
            >
              <Icon name={presentation().icon} color={presentation().tone} size={14} />
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: presentation().tone }}>
                {presentation().label}
              </Text>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: token('muted-foreground') }}>
              {props.repositoryName() === null
                ? `#${String(props.issue().number)}`
                : `${props.repositoryName() ?? ''} #${String(props.issue().number)}`}
            </Text>
          </View>
          <Text
            style={{
              marginTop: 12,
              fontSize: 28,
              lineHeight: 32,
              fontWeight: '600',
              letterSpacing: -0.4,
              color: token('foreground'),
            }}
          >
            {props.issue().title}
          </Text>
          <View style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <PrAvatar
              login={props.issue().author}
              url={props.issue().avatarUrl}
              size="sm"
              testID={`issue-detail-avatar-${String(props.issue().number)}`}
            />
            <Text style={{ fontSize: 12, lineHeight: 18, fontWeight: '500', color: token('foreground') }}>
              {props.issue().author}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>·</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
              {relativeTime(Date.parse(props.issue().createdAt), now())}
            </Text>
          </View>

          <View style={{ marginTop: 16, gap: 12 }}>
            {props.issue().body.trim() === '' ? (
              <Text style={{ fontSize: 14, lineHeight: 20, color: token('muted-foreground') }}>没有提供正文。</Text>
            ) : (
              <TextView
                markdown={props.issue().body}
                selectable
                ref={menu.ref}
                contextMenu={menu.contextMenu}
                onContextMenuSelect={menu.onContextMenuSelect}
                styles={proseStyles()}
              />
            )}
            <View style={{ marginTop: 16, gap: 8 }}>
              <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
                {`评论 ${String(commentCount())}`}
              </Text>
              {props.comments() === null ? (
                <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>正在加载评论…</Text>
              ) : commentCount() === 0 ? (
                <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: token('muted-foreground') }}>
                  没有评论
                </Text>
              ) : (
                <Each of={props.comments() ?? []} key={(comment) => comment.id}>
                  {(comment) => <CommentCard comment={comment} />}
                </Each>
              )}
            </View>
          </View>
        </View>
      </Scroll>

      <View style={{ flexShrink: 0, paddingHorizontal: 12, paddingBottom: 12 }}>
        <View style={{ width: '100%', maxWidth: 832, alignSelf: 'center' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: 8,
              padding: 8,
              borderRadius: token('radius-lg'),
              borderCurve: 'continuous',
              borderWidth: 1,
              borderColor: token('divider'),
              backgroundColor: token('surface'),
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField
                testID="pr-comment"
                multiline
                value={props.draft()}
                placeholder="留下评论"
                style={{ minHeight: 38 }}
                onChange={({ value }) => props.onDraft(value)}
              />
            </View>
            <Button
              variant="ghost"
              class="h-auto justify-start p-0 font-normal"
              testID="pr-comment-send"
              accessibilityLabel="发送评论"
              onPress={props.draft().trim() === '' || props.busy() ? undefined : props.onComment}
              style={{
                width: 28,
                height: 28,
                borderRadius: token('radius-md'),
                borderCurve: 'continuous',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: token('primary'),
                opacity: props.draft().trim() === '' || props.busy() ? 0.4 : 1,
              }}
            >
              <Icon name="ArrowUp" color={token('primary-foreground')} size={14} />
            </Button>
          </View>
        </View>
      </View>
    </View>
  )
}

function InfoSection(props: { readonly label: string; readonly children: JSX.Element }) {
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{ minHeight: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
      >
        <Text style={{ fontSize: 13, lineHeight: 18.85, color: token('muted-foreground') }}>{props.label}</Text>
      </View>
      <View style={{ gap: 8 }}>{props.children}</View>
    </View>
  )
}

function MergeStatusLine(props: { readonly pull: GithubPullView }) {
  const label = (): string => mergeStatusLabel(props.pull.mergeStatus)
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon
          name={props.pull.mergeStatus === 'conflicting' ? 'GitMergeConflict' : 'CircleCheck'}
          color={props.pull.mergeStatus === 'conflicting' ? token('destructive') : token('success')}
          size={16}
        />
        <Text style={{ fontSize: 13, lineHeight: 18.85, color: token('foreground') }}>{label()}</Text>
      </View>
      {props.pull.mergeStatus === 'conflicting' ? (
        <Text style={{ fontSize: 13, lineHeight: 18.85, color: token('muted-foreground') }}>
          {`先解决与 ${props.pull.baseBranch} 的冲突，之后才能合并。`}
        </Text>
      ) : null}
    </View>
  )
}

function CommentDigest(props: { readonly comments: () => readonly GithubCommentView[] | null }) {
  const shown = () => (props.comments() ?? []).slice(0, 3)
  const now = liveNow()
  return (
    <If
      when={props.comments() !== null}
      else={<Text style={{ fontSize: 13, lineHeight: 18.85, color: token('muted-foreground') }}>正在读取…</Text>}
    >
      {() => (
        <If
          when={shown().length > 0}
          else={<Text style={{ fontSize: 13, lineHeight: 18.85, color: token('muted-foreground') }}>没有评论</Text>}
        >
          {() => (
            <Each of={shown()} key={(comment) => comment.id}>
              {(comment) => (
                <View style={{ gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                    <Text style={{ fontSize: 13, lineHeight: 18.85, fontWeight: '500', color: token('foreground') }}>
                      {comment().author}
                    </Text>
                    <Text style={{ fontSize: 13, lineHeight: 18.85, opacity: 0.7, color: token('muted-foreground') }}>
                      {relativeTime(Date.parse(comment().createdAt), now())}
                    </Text>
                  </View>
                  {comment().body.trim() === '' ? null : (
                    <Text
                      style={{
                        fontSize: 12,
                        lineHeight: 16.8,
                        numberOfLines: 2,
                        color: token('muted-foreground'),
                      }}
                    >
                      {comment().body.replace(/\s+/gu, ' ').trim()}
                    </Text>
                  )}
                </View>
              )}
            </Each>
          )}
        </If>
      )}
    </If>
  )
}

function Checks(props: {
  readonly checks: () => readonly {
    readonly name: string
    readonly state: 'success' | 'failure' | 'pending' | 'neutral' | 'skipped'
  }[]
}) {
  const ordered = () => sortChecks(props.checks())
  return (
    <If
      when={ordered().length > 0}
      else={<Text style={{ fontSize: 13, lineHeight: 18.85, color: token('muted-foreground') }}>没有检查项</Text>}
    >
      {() => (
        <Each of={ordered().slice(0, 6)} key={(check) => check.name}>
          {(check) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
              <If
                when={check().state === 'pending'}
                else={<Icon name={checkIcon(check().state)} color={checkTone(check().state)} size={16} />}
              >
                {() => <Spinner class={`size-4 ${checkToneClass(check().state)}`} />}
              </If>
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 18.85, numberOfLines: 1, color: token('foreground') }}>
                {check().name}
              </Text>
            </View>
          )}
        </Each>
      )}
    </If>
  )
}

function MergeButton(props: {
  readonly pull: GithubPullView | null
  readonly busy: boolean
  readonly onMerge: (method: 'merge' | 'squash' | 'rebase') => void
}) {
  const blocked = (): boolean => props.pull !== null && props.pull.mergeStatus !== 'clean'
  const inert = (): boolean => props.pull === null || props.busy
  return (
    <DropdownMenu
      align="end"
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          accessibilityLabel="合并 pull request"
          hoverStyle={inert() ? undefined : { backgroundColor: token('accent') }}
          style={{
            width: 28,
            height: 28,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {props.busy ? (
            <Spinner size="sm" />
          ) : (
            <Icon name="GitMerge" color={inert() ? token('placeholder') : token('muted-foreground')} size={14} />
          )}
        </Button>
      }
    >
      {blocked() ? (
        <>
          <DropdownMenuItem disabled>{`先解决与 ${props.pull?.baseBranch ?? '基线分支'} 的冲突`}</DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <DropdownMenuItem disabled={blocked()} onSelect={() => props.onMerge('merge')}>
        创建合并提交
      </DropdownMenuItem>
      <DropdownMenuItem disabled={blocked()} onSelect={() => props.onMerge('squash')}>
        压缩并合并
      </DropdownMenuItem>
      <DropdownMenuItem disabled={blocked()} onSelect={() => props.onMerge('rebase')}>
        变基并合并
      </DropdownMenuItem>
    </DropdownMenu>
  )
}

function IconButton(props: {
  readonly label: string
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly disabled: boolean
  readonly onPress: () => void
}) {
  return (
    <Button
      variant="ghost"
      class="h-auto justify-start p-0 font-normal"
      accessibilityLabel={props.label}
      onPress={props.disabled ? undefined : props.onPress}
      hoverStyle={props.disabled ? undefined : { backgroundColor: token('accent') }}
      style={{
        width: 28,
        height: 28,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={props.icon} color={props.disabled ? token('placeholder') : token('muted-foreground')} size={14} />
    </Button>
  )
}

function Blank(props: { readonly title: string; readonly detail: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 24 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>{props.title}</Text>
      <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: token('muted-foreground') }}>
        {props.detail}
      </Text>
    </View>
  )
}

interface StateView {
  readonly label: string
  readonly tone: string
  readonly icon: Parameters<typeof Icon>[0]['name']
}

function stateOf(pull: GithubPullSummaryView): StateView {
  if (pull.state === 'merged') return { label: '已合并', tone: token('info'), icon: 'GitMerge' }
  if (pull.state === 'closed') return { label: '已关闭', tone: token('muted-foreground'), icon: 'GitPullRequestClosed' }
  if (pull.draft) return { label: '草稿', tone: token('muted-foreground'), icon: 'GitPullRequestDraft' }
  if (pull.mergeStatus === 'conflicting') {
    return { label: '有冲突', tone: token('destructive'), icon: 'GitMergeConflict' }
  }
  return { label: '已开启', tone: token('success'), icon: 'GitPullRequest' }
}

function issueStateOf(issue: GithubIssueSummaryView): StateView {
  if (issue.state === 'closed') return { label: '已关闭', tone: token('muted-foreground'), icon: 'CircleSlash' }
  return { label: '已开启', tone: token('success'), icon: 'CircleDot' }
}

function stateViewOf(entry: ReviewEntry): StateView {
  return entry.kind === 'pull' ? stateOf(entry) : issueStateOf(entry)
}

function mergeStatusLabel(status: GithubPullView['mergeStatus']): string {
  switch (status) {
    case 'clean':
      return '可以合并'
    case 'conflicting':
      return '与 main 分支冲突'
    case 'blocked':
      return '被检查或评审拦住'
    case 'behind':
      return '落后于基线分支'
    case 'draft':
      return '草稿 pull request'
    default:
      return '合并状态未知'
  }
}

function checkIcon(
  state: 'success' | 'failure' | 'pending' | 'neutral' | 'skipped',
): Parameters<typeof Icon>[0]['name'] {
  if (state === 'success') return 'CircleCheck'
  if (state === 'failure') return 'CircleX'
  if (state === 'pending') return 'LoaderCircle'
  return 'Circle'
}

function checkTone(state: 'success' | 'failure' | 'pending' | 'neutral' | 'skipped'): string {
  if (state === 'success') return token('success')
  if (state === 'failure') return token('destructive')
  if (state === 'pending') return token('warning')
  return token('muted-foreground')
}

function checkToneClass(state: 'success' | 'failure' | 'pending' | 'neutral' | 'skipped'): string {
  if (state === 'success') return 'text-success'
  if (state === 'failure') return 'text-destructive'
  if (state === 'pending') return 'text-warning'
  return 'text-muted-foreground'
}

function sortChecks(
  checks: readonly {
    readonly name: string
    readonly state: 'success' | 'failure' | 'pending' | 'neutral' | 'skipped'
  }[],
) {
  const rank: Readonly<Record<string, number>> = { failure: 0, pending: 1, success: 2, neutral: 3, skipped: 4 }
  return [...checks].sort((left, right) => rank[left.state] - rank[right.state] || left.name.localeCompare(right.name))
}

function proseStyles() {
  return {
    root: { fontSize: 14, lineHeight: 21 },
    paragraph: { marginTop: 0, marginBottom: 12 },
    codeBlock: { maxHeight: 420 },
  }
}

function emptyIssue(): GithubIssueView {
  return {
    number: 0,
    title: '',
    state: 'open',
    author: '',
    avatarUrl: null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    closedAt: null,
    url: '',
    body: '',
    labels: [],
    comments: 0,
  }
}

function emptyPull(): GithubPullView {
  return {
    number: 0,
    title: '',
    state: 'open',
    draft: false,
    author: '',
    avatarUrl: null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    mergedAt: null,
    headBranch: '',
    baseBranch: 'main',
    mergeStatus: 'unknown',
    url: '',
    additions: 0,
    deletions: 0,
    changedFiles: 0,
    commits: 0,
    comments: 0,
    reviews: 0,
    reviewState: 'none',
    body: '',
    labels: [],
    checks: [],
  }
}

function copyText(text: string): void {
  void Clipboard.writeText(text).catch(() => undefined)
}

function messageOfNullable(error: unknown): string | null {
  return error === null || error === undefined ? null : errorMessageOf(error)
}
