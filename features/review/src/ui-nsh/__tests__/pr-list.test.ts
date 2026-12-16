import { describe, expect, test } from 'bun:test'
import {
  type GithubIssueSummaryView,
  type GithubPullSummaryView,
  isNarrowReview,
  mergeReviewEntries,
  parseGithubPullLink,
  reviewCounts,
  visibleReviewEntries,
} from '../pr-list'

/*
 * 代码审查左栏的纯口径：合并 PR/issue、过滤计数、粘贴 PR 链接解析、窄窗阈值。
 */

const REPOSITORY = {
  owner: 'xiaojianc',
  name: 'poietica',
  fullName: 'xiaojianc/poietica',
  url: 'https://github.com/xiaojianc/poietica',
}

function pull(over: Partial<GithubPullSummaryView> = {}): GithubPullSummaryView {
  return {
    number: 12,
    title: '重构审查面板的统计来源',
    state: 'open',
    draft: false,
    author: 'xiaojianc916',
    avatarUrl: null,
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-02T00:00:00Z',
    mergedAt: null,
    headBranch: 'feat/pr',
    baseBranch: 'main',
    mergeStatus: 'clean',
    url: 'https://github.com/xiaojianc/poietica/pull/12',
    ...over,
  }
}

function issue(over: Partial<GithubIssueSummaryView> = {}): GithubIssueSummaryView {
  return {
    number: 5,
    title: '窄窗下右栏压住正文',
    state: 'open',
    author: 'reviewer',
    avatarUrl: null,
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-03T00:00:00Z',
    closedAt: null,
    url: 'https://github.com/xiaojianc/poietica/issues/5',
    ...over,
  }
}

describe('粘贴 PR 链接', () => {
  test('认 https、省略协议、www、结尾 /files 与查询串', () => {
    expect(parseGithubPullLink('https://github.com/xiaojianc/poietica/pull/12')).toEqual({
      owner: 'xiaojianc',
      name: 'poietica',
      number: 12,
    })
    expect(parseGithubPullLink('github.com/xiaojianc/poietica/pull/12/files')).toEqual({
      owner: 'xiaojianc',
      name: 'poietica',
      number: 12,
    })
    expect(parseGithubPullLink('  HTTPS://WWW.GITHUB.COM/XiaojianC/Poietica/pull/12?w=1 ')).toEqual({
      owner: 'XiaojianC',
      name: 'Poietica',
      number: 12,
    })
  })

  test('其他链接或不存在的编号不当成 PR 链接', () => {
    expect(parseGithubPullLink('https://github.com/xiaojianc/poietica/issues/12')).toBeNull()
    expect(parseGithubPullLink('https://gitlab.com/xiaojianc/poietica/pull/12')).toBeNull()
    expect(parseGithubPullLink('https://github.com/xiaojianc/poietica/pull/0')).toBeNull()
    expect(parseGithubPullLink('看看这个 https://github.com/xiaojianc/poietica/pull/12')).toBeNull()
  })
})

describe('合并、过滤与计数', () => {
  test('PR 与 issue 按更新时间倒序合并；三档计数分别为全部、PR、议题', () => {
    const pulls = [pull(), pull({ number: 9, updatedAt: '2026-09-01T00:00:00Z' })]
    const issues = [issue()]
    expect(mergeReviewEntries(pulls, issues).map((entry) => `${entry.kind}:${String(entry.number)}`)).toEqual([
      'issue:5',
      'pull:12',
      'pull:9',
    ])
    expect(reviewCounts(pulls, issues)).toEqual({ all: 3, prs: 2, issues: 1 })
    expect(reviewCounts(null, null)).toEqual({ all: 0, prs: 0, issues: 0 })
  })

  test('三档过滤互斥；标题、编号与 #编号 都能搜到，大小写不敏感', () => {
    const entries = mergeReviewEntries([pull(), pull({ number: 9, title: '折叠 MCP 面板' })], [issue()])
    expect(visibleReviewEntries(entries, 'prs', '', REPOSITORY).map((entry) => entry.kind)).toEqual(['pull', 'pull'])
    expect(visibleReviewEntries(entries, 'issues', '', REPOSITORY).map((entry) => entry.kind)).toEqual(['issue'])
    expect(visibleReviewEntries(entries, 'all', 'mcp', REPOSITORY).map((entry) => entry.number)).toEqual([9])
    expect(visibleReviewEntries(entries, 'all', '#9', REPOSITORY).map((entry) => entry.number)).toEqual([9])
    expect(visibleReviewEntries(entries, 'all', '窄窗', REPOSITORY).map((entry) => entry.kind)).toEqual(['issue'])
  })

  test('粘贴链接只留当前仓库对应编号的 PR；仓库对不上时留空', () => {
    const entries = mergeReviewEntries([pull(), pull({ number: 9, title: '折叠 MCP 面板' })], [issue()])
    expect(
      visibleReviewEntries(entries, 'all', 'https://github.com/xiaojianc/poietica/pull/9', REPOSITORY).map(
        (entry) => entry.number,
      ),
    ).toEqual([9])
    expect(visibleReviewEntries(entries, 'all', 'https://github.com/other/poietica/pull/9', REPOSITORY)).toEqual([])
    expect(visibleReviewEntries(entries, 'issues', 'https://github.com/xiaojianc/poietica/pull/9', REPOSITORY)).toEqual(
      [],
    )
  })

  test('窄窗阈值为 1120（含）：未量到宽度时不折', () => {
    expect(isNarrowReview(null)).toBe(false)
    expect(isNarrowReview(1121)).toBe(false)
    expect(isNarrowReview(1120)).toBe(true)
    expect(isNarrowReview(1000)).toBe(true)
  })
})
