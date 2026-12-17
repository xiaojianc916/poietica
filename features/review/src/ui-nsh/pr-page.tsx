import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  Button,
  color,
  Icon,
  Spinner,
  TextField,
} from '@poietica/design-system/nsh'
import { Clipboard, effect, type JSX, signal, Text, View } from 'nsh'
import { TextView } from 'nsh/base'
import { PrAvatar } from './avatar'
import {
  type GithubIssueSummaryView,
  type GithubPullSummaryView,
  type GithubRepositoryView,
  isNarrowReview,
  mergeReviewEntries,
  type PrFilter,
  type ReviewEntry,
  reviewCounts,
  visibleReviewEntries,
} from './pr-list'

export type { GithubIssueSummaryView, GithubPullSummaryView, GithubRepositoryView }

/*
 * 代码审查整页（照 review/src/ui 的 pr-page / pr-sidebar / pr-detail / pr-info 与三份 CSS）：
 * 左列表（标题 + 搜索药丸 + 三档过滤 + PR/issue 行）/ 中详情（三个标签 + 状态胶囊 + 标题/meta + 正文 + 评论 + 输入条）/
 * 右信息栏（动作行 + 合并状态 / 评论 / 评审 / 检查四节）。
 *
 * 三栏同一块地色，不画左右分割线；右栏在窄窗折下去（页面宽度 <= 1120，与旧版容器查询同值）。
 * 纯展示数据来自 `github.*` 契约，写入口只有：草稿/可评审、合并、评论。
 */

export interface GithubPullView extends GithubPullSummaryView {
  readonly additions: number
  readonly deletions: number
  readonly changedFiles: number
  readonly commits: number
  readonly comments: number
  readonly reviews: number
  readonly reviewState: 'approved' | 'changes_requested' | 'review_required' | 'none'
  readonly body: string
  readonly labels: readonly string[]
  readonly checks: readonly {
    readonly name: string
    readonly state: 'success' | 'failure' | 'pending' | 'neutral' | 'skipped'
  }[]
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
  readonly reviewState: 'approved' | 'changes_requested' | 'review_required' | 'none' | null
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

function entryKey(entry: Pick<ReviewEntry, 'kind' | 'number'>): string {
  return `${entry.kind}:${String(entry.number)}`
}

export class PrSession {
  readonly availability = signal<{ readonly available: boolean; readonly reason: string | null } | null>(null)
  readonly repository = signal<GithubRepositoryView | null>(null)
  readonly pulls = signal<readonly GithubPullSummaryView[] | null>(null)
  readonly issues = signal<readonly GithubIssueSummaryView[] | null>(null)
  readonly pull = signal<GithubPullView | null>(null)
  readonly issue = signal<GithubIssueView | null>(null)
  readonly comments = signal<readonly GithubCommentView[] | null>(null)
  readonly issueComments = signal<readonly GithubCommentView[] | null>(null)
  readonly failure = signal<string | null>(null)
  readonly busy = signal(false)
  readonly #core: ReviewCore
  #workspaceId: string | null = null
  #closed = false
  #pullRequest = 0
  #issueRequest = 0

  constructor(core: ReviewCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  setWorkspace(workspaceId: string): void {
    if (this.#workspaceId === workspaceId) return
    this.#workspaceId = workspaceId
    this.#pullRequest = 0
    this.#issueRequest = 0
    this.pull.set(null)
    this.issue.set(null)
    this.comments.set(null)
    this.issueComments.set(null)
    this.pulls.set(null)
    this.issues.set(null)
  }

  async loadList(): Promise<void> {
    const workspaceId = this.#workspaceId
    if (workspaceId === null) return
    try {
      const [availability, pullListing, issueListing] = await Promise.all([
        this.#core.request<{ available: boolean; reason: string | null }>('github.availability'),
        this.#core.request<{ repository: GithubRepositoryView | null; pulls: readonly GithubPullSummaryView[] }>(
          'github.pullRequests',
          { workspaceId },
        ),
        this.#core.request<{ repository: GithubRepositoryView | null; issues: readonly GithubIssueSummaryView[] }>(
          'github.issues',
          { workspaceId },
        ),
      ])
      if (this.#closed) return
      this.availability.set(availability)
      this.repository.set(pullListing.repository ?? issueListing.repository)
      this.pulls.set(pullListing.pulls)
      this.issues.set(issueListing.issues)
      this.failure.set(null)
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    }
  }

  async openPull(number: number): Promise<void> {
    const workspaceId = this.#workspaceId
    if (workspaceId === null) return
    const request = ++this.#pullRequest
    this.issue.set(null)
    this.issueComments.set(null)
    try {
      const [detail, comments] = await Promise.all([
        this.#core.request<{ pull: GithubPullView }>('github.pullRequest', { workspaceId, number }),
        this.#core.request<{ comments: readonly GithubCommentView[] }>('github.comments', { workspaceId, number }),
      ])
      if (this.#closed || request !== this.#pullRequest) return
      this.pull.set(detail.pull)
      this.comments.set(comments.comments)
      this.failure.set(null)
    } catch (error) {
      if (!this.#closed && request === this.#pullRequest) this.failure.set(messageOf(error))
    }
  }

  /** 旧入口名保留：只认 PR 编号。 */
  open(number: number): Promise<void> {
    return this.openPull(number)
  }

  async openIssue(number: number): Promise<void> {
    const workspaceId = this.#workspaceId
    if (workspaceId === null) return
    const request = ++this.#issueRequest
    this.pull.set(null)
    this.comments.set(null)
    try {
      const [detail, comments] = await Promise.all([
        this.#core.request<{ issue: GithubIssueView }>('github.issue', { workspaceId, number }),
        this.#core.request<{ comments: readonly GithubCommentView[] }>('github.issueComments', { workspaceId, number }),
      ])
      if (this.#closed || request !== this.#issueRequest) return
      this.issue.set(detail.issue)
      this.issueComments.set(comments.comments)
      this.failure.set(null)
    } catch (error) {
      if (!this.#closed && request === this.#issueRequest) this.failure.set(messageOf(error))
    }
  }

  async setDraft(draft: boolean): Promise<void> {
    const workspaceId = this.#workspaceId
    const pull = this.pull()
    if (workspaceId === null || pull === null) return
    this.busy.set(true)
    try {
      await this.#core.request('github.setDraft', { workspaceId, number: pull.number, draft })
      await this.openPull(pull.number)
      await this.loadList()
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async merge(method: 'merge' | 'squash' | 'rebase'): Promise<void> {
    const workspaceId = this.#workspaceId
    const pull = this.pull()
    if (workspaceId === null || pull === null) return
    this.busy.set(true)
    try {
      await this.#core.request('github.mergePullRequest', { workspaceId, number: pull.number, method })
      await this.openPull(pull.number)
      await this.loadList()
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }

  async comment(body: string): Promise<void> {
    const workspaceId = this.#workspaceId
    const activePull = this.pull()
    const activeIssue = this.issue()
    const target = activePull ?? activeIssue
    if (workspaceId === null || target === null || body.trim() === '') return
    this.busy.set(true)
    try {
      await this.#core.request('github.comment', { workspaceId, number: target.number, body })
      if (activeIssue !== null) {
        await this.openIssue(activeIssue.number)
      } else {
        await this.openPull(target.number)
      }
    } catch (error) {
      if (!this.#closed) this.failure.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(false)
    }
  }
}

export interface CodeReviewPageProps {
  readonly session: PrSession
  readonly onSendToAgent: (text: string) => void
  readonly onOpenExternal: (url: string) => void
}

export function CodeReviewPage(props: CodeReviewPageProps) {
  const session = props.session
  const filter = signal<PrFilter>('all')
  const query = signal('')
  const selected = signal<string | null>(null)
  const tab = signal<PrTab>('summary')
  const draft = signal('')
  const width = signal<number | null>(null)

  effect(() => {
    void session.loadList()
  })

  const busy = () => session.busy()
  const entries = () => mergeReviewEntries(session.pulls() ?? [], session.issues() ?? [])
  const visible = () => visibleReviewEntries(entries(), filter(), query(), session.repository())
  const counts = () => reviewCounts(session.pulls(), session.issues())
  const narrow = () => isNarrowReview(width())

  const pick = (entry: ReviewEntry) => {
    selected.set(entryKey(entry))
    draft.set('')
    if (entry.kind === 'pull') {
      tab.set('summary')
      void session.openPull(entry.number)
    } else {
      void session.openIssue(entry.number)
    }
  }

  const sendToAgent = () => {
    const pull = session.pull()
    if (pull === null) return
    const repository = session.repository()
    const where = repository === null ? `#${String(pull.number)}` : `${repository.fullName}#${String(pull.number)}`
    props.onSendToAgent(`请审查这个 pull request：${where} ${pull.title}\n${pull.url}\n`)
  }

  return (
    <View
      testID="review-page"
      onLayout={(event) => width.set(event.bounds.size.width)}
      style={{ flex: 1, minHeight: 0, flexDirection: 'row', backgroundColor: color('cp-ground') }}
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
        onRefresh={() => void session.loadList()}
        onPick={pick}
      />

      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        {session.issue() === null ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 34, paddingHorizontal: 12 }}>
            <Each of={TABS} key="index">
              {(entry) => (
                <View
                  role="button"
                  accessibilityLabel={TAB_LABEL[entry()]}
                  accessibilityState={{ selected: tab() === entry() }}
                  onPress={() => tab.set(entry())}
                  hoverStyle={{ backgroundColor: color('accent') }}
                  style={{
                    height: 24,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 10,
                    borderRadius: 6,
                    backgroundColor: tab() === entry() ? color('accent') : 'transparent',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      color: tab() === entry() ? color('foreground') : color('muted-foreground'),
                    }}
                  >
                    {TAB_LABEL[entry()]}
                  </Text>
                  {entry() === 'changes' && session.pull() !== null ? (
                    <>
                      <Text style={{ fontSize: 12, lineHeight: 16, color: color('success') }}>
                        {`+${String(session.pull()?.additions ?? 0)}`}
                      </Text>
                      <Text style={{ fontSize: 12, lineHeight: 16, color: color('destructive') }}>
                        {`−${String(session.pull()?.deletions ?? 0)}`}
                      </Text>
                    </>
                  ) : null}
                </View>
              )}
            </Each>
          </View>
        ) : null}

        <View style={{ flex: 1, minHeight: 0 }}>
          {session.issue() !== null ? (
            <IssueBody
              issue={() => session.issue() ?? emptyIssue()}
              comments={() => session.issueComments()}
              draft={draft}
              busy={busy}
              repositoryName={() => session.repository()?.name ?? null}
              onDraft={(value) => draft.set(value)}
              onComment={() => {
                const text = draft()
                draft.set('')
                void session.comment(text)
              }}
            />
          ) : session.pull() === null ? (
            <Blank title="选择一条 pull request" detail="从列表里选一条，在这里审查。" />
          ) : (
            <PullBody
              pull={session.pull() ?? emptyPull()}
              comments={session.comments()}
              tab={tab()}
              draft={draft()}
              busy={session.busy()}
              repositoryName={session.repository()?.name ?? null}
              onDraft={(value) => draft.set(value)}
              onComment={() => {
                const text = draft()
                draft.set('')
                void session.comment(text)
              }}
            />
          )}
        </View>
      </View>

      {!narrow() && session.issue() === null ? (
        <PrInfoColumn
          pull={() => session.pull()}
          comments={() => session.comments()}
          busy={busy}
          onMerge={(method) => void session.merge(method)}
          onCopyLink={() => {
            const pull = session.pull()
            if (pull !== null) copyText(pull.url)
          }}
          onOpenExternal={() => {
            const pull = session.pull()
            if (pull !== null) props.onOpenExternal(pull.url)
          }}
          onSendToAgent={sendToAgent}
        />
      ) : null}

      {session.failure() === null ? null : (
        <View
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: 12,
            paddingVertical: 10,
            paddingHorizontal: 12,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: color('destructive'),
            backgroundColor: color('popover'),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('destructive') }}>{session.failure()}</Text>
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
        <View style={{ paddingHorizontal: 12, paddingTop: 4, gap: 6 }}>
          {props.rows().length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 48, gap: 4 }}>
              <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>
                {props.query().trim() === '' ? '没有 pull request' : '没有匹配项'}
              </Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>
                {props.query().trim() === '' ? '这个仓库的 pull request 会显示在这里。' : '没有符合该搜索的内容。'}
              </Text>
            </View>
          ) : (
            <Each of={props.rows()} key={(entry) => entryKey(entry)}>
              {(entry) => (
                <ReviewRow
                  entry={entry}
                  selected={() => props.selected() === entryKey(entry())}
                  onPress={() => props.onPick(entry())}
                />
              )}
            </Each>
          )}
        </View>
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
        <Button variant="outline" size="sm" disabled={props.pull() === null} onPress={props.onSendToAgent}>
          <Text>发送给 agent</Text>
        </Button>
        <MergeButton pull={props.pull()} busy={props.busy()} onMerge={props.onMerge} />
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 28 }}>
          <InfoSection label="合并状态">
            {props.pull() === null ? (
              <Text style={{ fontSize: 13, lineHeight: 18.85, color: color('muted-foreground') }}>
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
            <Text style={{ fontSize: 13, lineHeight: 18.85, color: color('foreground') }}>
              {props.pull() === null ? REVIEW_WORD.none : REVIEW_WORD[(props.pull() ?? emptyPull()).reviewState]}
            </Text>
          </InfoSection>
          <InfoSection label="检查">
            <Checks checks={() => props.pull()?.checks ?? []} />
          </InfoSection>
        </View>
      </View>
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
            color: color('foreground'),
          }}
        >
          代码审查
        </Text>
        <AppMenu
          align="end"
          trigger={
            <View
              role="button"
              accessibilityLabel="筛选"
              style={{ width: 28, height: 28, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="Funnel" color={color('muted-foreground')} size={14} />
            </View>
          }
        >
          <Each of={FILTERS} key={(tab) => tab.value}>
            {(tab) => (
              <AppMenuItem checked={props.filter() === tab().value} onSelect={() => props.onFilter(tab().value)}>
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>{tab().label}</Text>
              </AppMenuItem>
            )}
          </Each>
        </AppMenu>
        <AppMenu
          align="end"
          trigger={
            <View
              role="button"
              accessibilityLabel="更多代码审查操作"
              style={{ width: 28, height: 28, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="MoreHorizontal" color={color('muted-foreground')} size={14} />
            </View>
          }
        >
          <AppMenuItem disabled={props.busy()} onSelect={props.onRefresh}>
            <Icon name="RefreshCw" color={color('muted-foreground')} size={14} />
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>刷新</Text>
          </AppMenuItem>
          {narrowed() ? (
            <>
              <AppMenuSeparator />
              <AppMenuItem
                onSelect={() => {
                  props.onFilter('all')
                  props.onQuery('')
                }}
              >
                <Icon name="X" color={color('muted-foreground')} size={14} />
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>清除筛选</Text>
              </AppMenuItem>
            </>
          ) : null}
        </AppMenu>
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
          borderRadius: 999,
          borderWidth: 1,
          borderColor: color('border'),
          backgroundColor: color('surface'),
        }}
      >
        <Icon name="Search" color={color('placeholder')} size={14} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <TextField
            testID="pr-search"
            value={props.query()}
            placeholder="搜索或粘贴 PR 链接"
            onChange={props.onQuery}
            style={{ minHeight: 24, paddingVertical: 0, borderWidth: 0, backgroundColor: 'transparent' }}
          />
        </View>
        {props.query() === '' ? null : (
          <View
            role="button"
            accessibilityLabel="清除搜索"
            onPress={() => props.onQuery('')}
            style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="X" color={color('muted-foreground')} size={14} />
          </View>
        )}
      </View>

      <FilterTabs counts={props.counts} filter={props.filter} onFilter={props.onFilter} />
    </View>
  )
}

/* 三档过滤：短标签 + 紧随其后的计数；计数跟着已加载的 PR / issue 名单走。 */
function FilterTabs(props: {
  readonly counts: () => { readonly all: number; readonly prs: number; readonly issues: number }
  readonly filter: () => PrFilter
  readonly onFilter: (filter: PrFilter) => void
}) {
  return (
    <View style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
      <Each of={FILTERS} key={(tab) => tab.value}>
        {(tab) => (
          <View
            role="button"
            accessibilityLabel={`${tab().label}, ${String(props.counts()[tab().value])}`}
            accessibilityState={{ selected: props.filter() === tab().value }}
            onPress={() => props.onFilter(tab().value)}
            hoverStyle={{ backgroundColor: color('accent') }}
            style={{
              height: 20,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 6,
              borderRadius: 6,
              backgroundColor: props.filter() === tab().value ? color('accent') : 'transparent',
            }}
          >
            <Text
              style={{
                fontSize: 11,
                lineHeight: 15,
                color: props.filter() === tab().value ? color('foreground') : color('muted-foreground'),
              }}
            >
              {tab().label}
            </Text>
            <Text style={{ fontSize: 11, lineHeight: 15, opacity: 0.7, color: color('muted-foreground') }}>
              {String(props.counts()[tab().value])}
            </Text>
          </View>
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
  return (
    <View
      testID={entry().kind === 'pull' ? `pr-row-${String(entry().number)}` : `issue-row-${String(entry().number)}`}
      role="button"
      accessibilityLabel={`#${String(entry().number)} ${entry().title}`}
      accessibilityState={{ selected: props.selected() }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('accent') }}
      style={{
        flexDirection: 'column',
        gap: 4,
        paddingVertical: 8,
        paddingLeft: 12,
        paddingRight: 4,
        borderRadius: 8,
        backgroundColor: props.selected() ? color('accent') : 'transparent',
      }}
    >
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', numberOfLines: 2, color: color('foreground') }}>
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
        <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('muted-foreground') }}>
          {entry().author}
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>·</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
          {relativeTime(entry().createdAt)}
        </Text>
        <View style={{ flex: 1 }} />
        <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.8, color: color('muted-foreground') }}>
          {`#${String(entry().number)}`}
        </Text>
      </View>
    </View>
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
  const presentation = stateOf(props.pull)
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View style={{ flex: 1, minHeight: 0 }}>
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
                borderRadius: 999,
                backgroundColor: color('accent'),
              }}
            >
              <Icon name={presentation.icon} color={presentation.tone} size={14} />
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: presentation.tone }}>
                {presentation.label}
              </Text>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('muted-foreground') }}>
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
              color: color('foreground'),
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
            <Text style={{ fontSize: 12, lineHeight: 18, fontWeight: '500', color: color('foreground') }}>
              {props.pull.author}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>·</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>
              {relativeTimeAgo(props.pull.createdAt)}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>·</Text>
            <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, numberOfLines: 1, color: color('muted-foreground') }}>
              {`${props.pull.headBranch} → ${props.pull.baseBranch}`}
            </Text>
          </View>

          {props.tab === 'summary' ? <SummaryTab pull={props.pull} comments={props.comments} /> : null}
          {props.tab === 'changes' ? <ChangesTab pull={props.pull} /> : null}
          {props.tab === 'timeline' ? <TimelineTab comments={props.comments} /> : null}
        </View>
      </View>

      <View style={{ flexShrink: 0, paddingHorizontal: 12, paddingBottom: 12 }}>
        <View style={{ width: '100%', maxWidth: 832, alignSelf: 'center' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: 8,
              padding: 8,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: color('border'),
              backgroundColor: color('surface'),
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField
                testID="pr-comment"
                multiline
                value={props.draft}
                placeholder={props.tab === 'timeline' ? '留下评论' : '写评论…'}
                style={{ minHeight: 38 }}
                onChange={props.onDraft}
              />
            </View>
            <View
              testID="pr-comment-send"
              role="button"
              accessibilityLabel="发送评论"
              onPress={props.draft.trim() === '' || props.busy ? undefined : props.onComment}
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: color('primary'),
                opacity: props.draft.trim() === '' || props.busy ? 0.4 : 1,
              }}
            >
              <Icon name="ArrowUp" color={color('primary-foreground')} size={14} />
            </View>
          </View>
        </View>
      </View>
    </View>
  )
}

function SummaryTab(props: { readonly pull: GithubPullView; readonly comments: readonly GithubCommentView[] | null }) {
  return (
    <View style={{ marginTop: 16, gap: 12 }}>
      {props.pull.body.trim() === '' ? (
        <Text style={{ fontSize: 14, lineHeight: 20, color: color('muted-foreground') }}>没有提供正文。</Text>
      ) : (
        <TextView markdown={props.pull.body} selectable styles={proseStyles()} />
      )}
      <View style={{ marginTop: 16, gap: 8 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>
          {`评论 ${String(props.comments?.length ?? 0)}`}
        </Text>
        {props.comments === null ? (
          <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>正在加载评论…</Text>
        ) : props.comments.length === 0 ? (
          <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: color('muted-foreground') }}>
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
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>改动</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, color: color('muted-foreground') }}>
          {`${String(props.pull.changedFiles)} 个文件有改动`}
        </Text>
        <Text
          style={{ fontSize: 14, lineHeight: 20, color: color('success') }}
        >{`+${String(props.pull.additions)}`}</Text>
        <Text style={{ fontSize: 14, lineHeight: 20, color: color('destructive') }}>
          {`−${String(props.pull.deletions)}`}
        </Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>
        这里暂不展示逐文件的 diff。去 GitHub 上打开这条 pull request 查看。
      </Text>
    </View>
  )
}

function TimelineTab(props: { readonly comments: readonly GithubCommentView[] | null }) {
  return (
    <View style={{ marginTop: 16, gap: 12 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>动态</Text>
      {props.comments === null ? (
        <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>正在加载动态…</Text>
      ) : props.comments.length === 0 ? (
        <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>暂无动态</Text>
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
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 10,
        padding: 12,
        borderRadius: 12,
        backgroundColor: color('surface'),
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
          <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: color('foreground') }}>
            {props.comment().author}
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
            {relativeTime(props.comment().createdAt)}
          </Text>
          {word() === '' ? null : (
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>{`· ${word()}`}</Text>
          )}
        </View>
        {props.comment().body.trim() === '' ? null : (
          <TextView markdown={props.comment().body} selectable styles={proseStyles()} />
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
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View style={{ flex: 1, minHeight: 0 }}>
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
                borderRadius: 999,
                backgroundColor: color('accent'),
              }}
            >
              <Icon name={presentation().icon} color={presentation().tone} size={14} />
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: presentation().tone }}>
                {presentation().label}
              </Text>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('muted-foreground') }}>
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
              color: color('foreground'),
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
            <Text style={{ fontSize: 12, lineHeight: 18, fontWeight: '500', color: color('foreground') }}>
              {props.issue().author}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>·</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>
              {relativeTimeAgo(props.issue().createdAt)}
            </Text>
          </View>

          <View style={{ marginTop: 16, gap: 12 }}>
            {props.issue().body.trim() === '' ? (
              <Text style={{ fontSize: 14, lineHeight: 20, color: color('muted-foreground') }}>没有提供正文。</Text>
            ) : (
              <TextView markdown={props.issue().body} selectable styles={proseStyles()} />
            )}
            <View style={{ marginTop: 16, gap: 8 }}>
              <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>
                {`评论 ${String(commentCount())}`}
              </Text>
              {props.comments() === null ? (
                <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>正在加载评论…</Text>
              ) : commentCount() === 0 ? (
                <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: color('muted-foreground') }}>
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
      </View>

      <View style={{ flexShrink: 0, paddingHorizontal: 12, paddingBottom: 12 }}>
        <View style={{ width: '100%', maxWidth: 832, alignSelf: 'center' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: 8,
              padding: 8,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: color('border'),
              backgroundColor: color('surface'),
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField
                testID="pr-comment"
                multiline
                value={props.draft()}
                placeholder="留下评论"
                style={{ minHeight: 38 }}
                onChange={props.onDraft}
              />
            </View>
            <View
              testID="pr-comment-send"
              role="button"
              accessibilityLabel="发送评论"
              onPress={props.draft().trim() === '' || props.busy() ? undefined : props.onComment}
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: color('primary'),
                opacity: props.draft().trim() === '' || props.busy() ? 0.4 : 1,
              }}
            >
              <Icon name="ArrowUp" color={color('primary-foreground')} size={14} />
            </View>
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
        <Text style={{ fontSize: 13, lineHeight: 18.85, color: color('muted-foreground') }}>{props.label}</Text>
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
          name={props.pull.mergeStatus === 'conflicting' ? 'GitMergeConflict' : 'CheckCircle'}
          color={props.pull.mergeStatus === 'conflicting' ? color('destructive') : color('success')}
          size={16}
        />
        <Text style={{ fontSize: 13, lineHeight: 18.85, color: color('foreground') }}>{label()}</Text>
      </View>
      {props.pull.mergeStatus === 'conflicting' ? (
        <Text style={{ fontSize: 13, lineHeight: 18.85, color: color('muted-foreground') }}>
          {`请先解决与 ${props.pull.baseBranch} 的冲突，之后才能合并。`}
        </Text>
      ) : null}
    </View>
  )
}

/* 传取值函数：子组件的函数体只跑一次，传快照会永远停在首帧（nsh 的渲染规则）。 */
function CommentDigest(props: { readonly comments: () => readonly GithubCommentView[] | null }) {
  const shown = () => (props.comments() ?? []).slice(0, 3)
  return (
    <If
      when={props.comments() !== null}
      else={<Text style={{ fontSize: 13, lineHeight: 18.85, color: color('muted-foreground') }}>正在读取…</Text>}
    >
      {() => (
        <If
          when={shown().length > 0}
          else={<Text style={{ fontSize: 13, lineHeight: 18.85, color: color('muted-foreground') }}>没有评论</Text>}
        >
          {() => (
            <Each of={shown()} key={(comment) => comment.id}>
              {(comment) => (
                <View style={{ gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                    <Text style={{ fontSize: 13, lineHeight: 18.85, fontWeight: '500', color: color('foreground') }}>
                      {comment().author}
                    </Text>
                    <Text style={{ fontSize: 13, lineHeight: 18.85, opacity: 0.7, color: color('muted-foreground') }}>
                      {relativeTime(comment().createdAt)}
                    </Text>
                  </View>
                  {comment().body.trim() === '' ? null : (
                    <Text
                      style={{
                        fontSize: 12,
                        lineHeight: 16.8,
                        numberOfLines: 2,
                        color: color('muted-foreground'),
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
      else={<Text style={{ fontSize: 13, lineHeight: 18.85, color: color('muted-foreground') }}>没有检查项</Text>}
    >
      {() => (
        <Each of={ordered().slice(0, 6)} key={(check) => check.name}>
          {(check) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
              <If
                when={check().state === 'pending'}
                else={<Icon name={checkIcon(check().state)} color={checkTone(check().state)} size={16} />}
              >
                {() => <Spinner size={16} color={checkTone(check().state)} />}
              </If>
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 18.85, numberOfLines: 1, color: color('foreground') }}>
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
  const blocked = props.pull !== null && props.pull.mergeStatus !== 'clean'
  return (
    <AppMenu
      align="end"
      trigger={
        <View
          role="button"
          accessibilityLabel="合并 pull request"
          style={{
            height: 32,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 10,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: color('border'),
            opacity: props.pull === null || props.busy ? 0.5 : 1,
          }}
        >
          <Icon name="GitMerge" color={color('muted-foreground')} size={14} />
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
            {props.busy ? '合并中…' : '合并'}
          </Text>
          <Icon name="ChevronDown" color={color('muted-foreground')} size={13} />
        </View>
      }
    >
      {blocked ? (
        <>
          <AppMenuItem disabled>
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
              {`请先解决与 ${props.pull?.baseBranch ?? '基线分支'} 的冲突`}
            </Text>
          </AppMenuItem>
          <AppMenuSeparator />
        </>
      ) : null}
      <AppMenuItem disabled={blocked} onSelect={() => props.onMerge('merge')}>
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>创建合并提交</Text>
      </AppMenuItem>
      <AppMenuItem disabled={blocked} onSelect={() => props.onMerge('squash')}>
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>压缩并合并</Text>
      </AppMenuItem>
      <AppMenuItem disabled={blocked} onSelect={() => props.onMerge('rebase')}>
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>变基并合并</Text>
      </AppMenuItem>
    </AppMenu>
  )
}

function IconButton(props: {
  readonly label: string
  readonly icon: Parameters<typeof Icon>[0]['name']
  readonly disabled: boolean
  readonly onPress: () => void
}) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.disabled ? undefined : props.onPress}
      hoverStyle={props.disabled ? undefined : { backgroundColor: color('accent') }}
      style={{ width: 28, height: 28, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={props.icon} color={props.disabled ? color('placeholder') : color('muted-foreground')} size={14} />
    </View>
  )
}

function Blank(props: { readonly title: string; readonly detail: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 24 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>{props.title}</Text>
      <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: color('muted-foreground') }}>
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
  if (pull.state === 'merged') return { label: '已合并', tone: color('info'), icon: 'GitMerge' }
  if (pull.state === 'closed') return { label: '已关闭', tone: color('muted-foreground'), icon: 'GitPullRequestClosed' }
  if (pull.draft) return { label: '草稿', tone: color('muted-foreground'), icon: 'GitPullRequestDraft' }
  if (pull.mergeStatus === 'conflicting') {
    return { label: '有冲突', tone: color('destructive'), icon: 'GitMergeConflict' }
  }
  return { label: '已开启', tone: color('success'), icon: 'GitPullRequest' }
}

function issueStateOf(issue: GithubIssueSummaryView): StateView {
  if (issue.state === 'closed') return { label: '已关闭', tone: color('muted-foreground'), icon: 'CircleSlash' }
  return { label: '已开启', tone: color('success'), icon: 'CircleDot' }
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
  if (state === 'success') return color('success')
  if (state === 'failure') return color('destructive')
  if (state === 'pending') return color('warning')
  return color('muted-foreground')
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

function relativeTime(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return ''
  const seconds = Math.max(0, Math.floor((now - then) / 1000))
  if (seconds < 45) return '刚刚'
  if (seconds < 3600) return `${String(Math.floor(seconds / 60))}分钟`
  if (seconds < 86_400) return `${String(Math.floor(seconds / 3600))}小时`
  if (seconds < 604_800) return `${String(Math.floor(seconds / 86_400))}天`
  if (seconds < 2_592_000) return `${String(Math.floor(seconds / 604_800))}周`
  if (seconds < 31_536_000) return `${String(Math.floor(seconds / 2_592_000))}个月`
  return `${String(Math.floor(seconds / 31_536_000))}年`
}

function relativeTimeAgo(iso: string): string {
  const relative = relativeTime(iso)
  if (relative === '') return ''
  return relative === '刚刚' ? '刚刚' : `${relative}前`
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
