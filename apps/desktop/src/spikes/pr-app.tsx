import { CodeReviewPage, PrSession } from '@poietica/feature-review/ui-nsh/pr'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 代码审查整页夹具：两条 PR（一条可合并、一条有冲突草稿）+ 评论与检查项。
 */

const REPO = {
  owner: 'xiaojianc',
  name: 'poietica',
  fullName: 'xiaojianc/poietica',
  url: 'https://github.com/xiaojianc/poietica',
}

const PULLS = [
  {
    number: 12,
    title: '重构审查面板的统计来源',
    state: 'open',
    draft: false,
    author: 'xiaojianc916',
    avatarUrl: null,
    createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    updatedAt: new Date().toISOString(),
    mergedAt: null,
    headBranch: 'refactor/review-stats',
    baseBranch: 'main',
    mergeStatus: 'clean',
    url: 'https://github.com/xiaojianc/poietica/pull/12',
  },
  {
    number: 9,
    title: '时间线封条改成可折叠',
    state: 'open',
    draft: true,
    author: 'xiaojianc916',
    avatarUrl: null,
    createdAt: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    updatedAt: new Date().toISOString(),
    mergedAt: null,
    headBranch: 'feat/seal-fold',
    baseBranch: 'main',
    mergeStatus: 'conflicting',
    url: 'https://github.com/xiaojianc/poietica/pull/9',
  },
] as const

class FixtureCore {
  readonly merged = signal('')
  readonly comments = signal<string[]>([])

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'github.availability') return { available: true, reason: null } as T
    if (method === 'github.pullRequests') return { repository: REPO, pulls: PULLS } as T
    if (method === 'github.pullRequest') {
      const number = (params as { number: number }).number
      const base = PULLS.find((pull) => pull.number === number) ?? PULLS[0]
      return {
        pull: {
          ...base,
          additions: 128,
          deletions: 42,
          changedFiles: 6,
          commits: 3,
          comments: 1,
          reviews: 1,
          reviewState: 'approved',
          body: '## 为什么\n\n统计只留一份来源。\n\n- 去掉右坞那份\n- 审查页读同一份',
          labels: ['refactor'],
          checks: [
            { name: 'typecheck', state: 'success' },
            { name: 'bun test', state: 'failure' },
            { name: 'lint', state: 'pending' },
          ],
        },
      } as T
    }
    if (method === 'github.comments') {
      return {
        comments: [
          {
            id: 'c1',
            kind: 'comment',
            author: 'reviewer',
            avatarUrl: null,
            body: '这条统计在深色下看不清。',
            createdAt: new Date(Date.now() - 3600_000).toISOString(),
            reviewState: null,
          },
          ...this.comments().map((body, index) => ({
            id: `c${String(index + 2)}`,
            kind: 'comment' as const,
            author: 'xiaojianc916',
            avatarUrl: null,
            body,
            createdAt: new Date().toISOString(),
            reviewState: null,
          })),
        ],
      } as T
    }
    if (method === 'github.comment') {
      this.comments.set([...this.comments(), (params as { body: string }).body])
      return {} as T
    }
    if (method === 'github.mergePullRequest') {
      this.merged.set((params as { method: string }).method)
      return {} as T
    }
    if (method === 'github.setDraft') {
      this.merged.set(`draft=${String((params as { draft: boolean }).draft)}`)
      return {} as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

const core = new FixtureCore()
const session = new PrSession(core)
session.setWorkspace('w1')

function PrApp() {
  const sent = signal('')
  effect(() => () => session.dispose())
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 800 }} restoreBounds={false}>
      <View style={{ width: 1280, height: 800, flexDirection: 'column' }}>
        <View style={{ height: 28, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Text testID="fixture-merged" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.merged()}
          </Text>
          <Text testID="fixture-sent" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {sent()}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <CodeReviewPage
            session={session}
            onSendToAgent={(text) => sent.set(text.replace(/\n/gu, ' '))}
            onOpenExternal={() => undefined}
          />
        </View>
      </View>
    </Window>
  )
}

mount(PrApp)
