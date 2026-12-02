import { describe, expect, test } from 'bun:test'
import type { BackgroundTaskItem, TodoItem } from '@poietica/conversation-kit/timeline'
import type { WorkspaceGitStatus } from '@poietica/feature-conversation/ui-api'
import type { AgentRow } from '../agent-rows'
import { statusChipsOf } from '../status-chips'

const git = (added: number, removed: number, dirtyFileCount = 1): WorkspaceGitStatus => ({
  added,
  ahead: 0,
  behind: 0,
  branch: 'main',
  branches: ['main'],
  busy: false,
  detachedAt: null,
  dirtyFileCount,
  onRefresh: () => undefined,
  removed,
  upstream: null,
  upstreamStat: null,
})

const agent = (key: string, status: AgentRow['status']): AgentRow => ({
  key,
  startedAt: 1,
  title: key,
  ...(status === undefined ? {} : { status }),
})

const task = (taskId: string, status: BackgroundTaskItem['status']): BackgroundTaskItem => ({
  description: taskId,
  status,
  taskId,
})

const chipKinds = (input: {
  git?: WorkspaceGitStatus
  todos?: readonly TodoItem[]
  runningAgents?: readonly AgentRow[]
  endedAgents?: readonly AgentRow[]
  backgroundTasks?: readonly BackgroundTaskItem[]
}) =>
  statusChipsOf({
    git: input.git,
    todos: input.todos ?? [],
    runningAgents: input.runningAgents ?? [],
    endedAgents: input.endedAgents ?? [],
    backgroundTasks: input.backgroundTasks ?? [],
  }).map((chip) => chip.kind)

describe('输入框上沿的状态胶囊', () => {
  test('没有任何事实时整排不挂载（干净仓库也不算内容）', () => {
    expect(chipKinds({})).toEqual([])
    expect(chipKinds({ git: git(0, 0) })).toEqual([])
  })

  test('顺序：待办 → Git → 运行 → 已结束', () => {
    expect(
      chipKinds({
        git: git(12, 4),
        todos: [{ title: '写样式', status: 'in_progress' }],
        runningAgents: [agent('a', undefined)],
        endedAgents: [agent('b', 'completed')],
      }),
    ).toEqual(['todos', 'git', 'running', 'ended'])
  })

  test('Git 胶囊照实报有改动的文件数与增删行数', () => {
    expect(statusChipsOf({ ...empty(), git: git(296, 0, 3) })).toEqual([
      { added: 296, files: 3, kind: 'git', removed: 0 },
    ])
  })

  test('运行只数在跑的：已完成的后台任务与已结束的子代理不进那一枚', () => {
    expect(
      chipKinds({
        runningAgents: [agent('a', undefined)],
        endedAgents: [agent('b', 'completed')],
        backgroundTasks: [task('t1', 'running'), task('t2', 'completed')],
      }),
    ).toEqual(['running', 'ended'])
    expect(
      statusChipsOf({
        ...empty(),
        runningAgents: [agent('a', undefined)],
        backgroundTasks: [task('t1', 'running'), task('t2', 'completed')],
      }),
    ).toEqual([
      {
        agents: [agent('a', undefined)],
        count: 2,
        kind: 'running',
        tasks: [task('t1', 'running')],
      },
    ])
  })

  test('待办只报完成数与总数', () => {
    expect(
      statusChipsOf({
        ...empty(),
        todos: [
          { title: '一', status: 'done' },
          { title: '二', status: 'in_progress' },
          { title: '三', status: 'pending' },
        ],
      }),
    ).toEqual([{ done: 1, kind: 'todos', total: 3 }])
  })
})

function empty() {
  return {
    backgroundTasks: [] as readonly BackgroundTaskItem[],
    endedAgents: [] as readonly AgentRow[],
    git: undefined as WorkspaceGitStatus | undefined,
    runningAgents: [] as readonly AgentRow[],
    todos: [] as readonly TodoItem[],
  }
}
