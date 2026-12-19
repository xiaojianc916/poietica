import { describe, expect, test } from 'bun:test'
import { agentRowsOf, statusChipsOf } from '../agent-rows'
import { delegateRowsOf, faceStatusOf, sayAgentType } from '../delegate'
import { applyEvent, emptyState, stateFromPage } from '../events'
import { backgroundTasksOf, latestTodoItemsOf, type PageJSON, type ToolRow } from '../model'

function toolRow(input: Record<string, unknown>, agentRefs?: readonly string[]): ToolRow {
  return {
    kind: 'tool',
    key: 'frame-1',
    turn: 1,
    toolCallId: 'call-1',
    name: 'task',
    state: 'running',
    input,
    ...(agentRefs === undefined ? {} : { agentRefs: agentRefs.map((agentId) => ({ agentId })) }),
  }
}

describe('派发行读数', () => {
  test('类型名连字符换空格、词首大写', () => {
    expect(sayAgentType('general-purpose')).toBe('General Purpose')
    expect(sayAgentType('Explore')).toBe('Explore')
  })

  test('批量派发按序号对上各自类型，描述取生命周期或自己那条入参', () => {
    const row = toolRow(
      {
        tasks: [
          { agent: 'general-purpose', task: '查 A\n更多' },
          { agent: 'Explore', description: '仓库扩展体系调研' },
          { agent: 'Explore' },
        ],
      },
      ['Anna', 'Bob', 'Cid'],
    )
    const rows = delegateRowsOf(row, [{ agentId: 'Anna', description: '仓库拓扑调研', status: 'running' }])
    expect(rows[0]).toEqual({
      agentId: 'Anna',
      type: 'General Purpose',
      description: '仓库拓扑调研',
      status: 'running',
    })
    expect(rows[1]).toEqual({ agentId: 'Bob', type: 'Explore', description: '仓库扩展体系调研', status: undefined })
    expect(rows[2]).toEqual({ agentId: 'Cid', type: 'Explore', description: 'Cid', status: undefined })
  })

  test('生命周期状态折成表情档；没有通道时仍是同形的一行', () => {
    expect(faceStatusOf('running')).toBe('running')
    expect(faceStatusOf('completed')).toBe('done')
    expect(faceStatusOf('failed')).toBe('failed')
    expect(faceStatusOf('killed')).toBe('failed')
    expect(faceStatusOf(undefined)).toBeUndefined()
    expect(delegateRowsOf(toolRow({ agent: 'scout', description: 'Resuming main shell agent' }), [])).toEqual([
      { agentId: '', type: 'Scout', description: 'Resuming main shell agent', status: undefined },
    ])
  })
})

describe('状态条行与胶囊', () => {
  test('有生命周期表就由它出运行/结束行，类型名从派发行回查', () => {
    const rows = [toolRow({ tasks: [{ agent: 'scout' }] }, ['a1'])]
    const out = agentRowsOf(
      [
        { agentId: 'a1', description: '调研缓存', status: 'running', startedAt: 100 },
        { agentId: 'a2', description: '写测试', status: 'completed', startedAt: 50, endedAt: 80 },
      ],
      rows,
    )
    expect(out.running).toEqual([{ key: 'a1', title: '调研缓存', agentId: 'a1', startedAt: 100, type: 'Scout' }])
    expect(out.ended).toEqual([
      {
        key: 'a2',
        title: '写测试',
        agentId: 'a2',
        startedAt: 50,
        endedAt: 80,
        status: 'completed',
      },
    ])
  })

  test('老会话没有生命周期表时退回派发调用', () => {
    const rows = [toolRow({ agent: 'scout', task: '检查缓存' }, ['a1'])]
    const out = agentRowsOf([], rows)
    expect(out.running).toHaveLength(1)
    expect(out.running[0]?.agentId).toBe('a1')
    expect(out.running[0]?.title).toBe('检查缓存')
    expect(out.running[0]?.type).toBe('Scout')
  })

  test('胶囊顺序：待办 → Git（干净仓库不挂）→ 活动（运行与结束合并）', () => {
    const chips = statusChipsOf({
      git: { kind: 'git', files: 2, added: 12, removed: 4 },
      todos: [{ status: 'done' }, { status: 'pending' }],
      runningAgents: [{ key: 'a1', title: '调研', startedAt: 1, agentId: 'a1', type: 'Scout' }],
      endedAgents: [{ key: 'a2', title: '写测试', startedAt: 0, status: 'completed' }],
      backgroundTasks: [
        { taskId: 'bg-1', description: '构建', status: 'running' },
        { taskId: 'bg-2', description: '旧的', status: 'completed' },
      ],
    })
    expect(chips.map((chip) => chip.kind)).toEqual(['todo', 'git', 'activity'])
    expect(chips[0]).toEqual({ kind: 'todo', done: 1, total: 2 })
    const activity = chips[2]
    expect(activity?.kind === 'activity' ? activity.runningAgents.length : 0).toBe(1)
    expect(activity?.kind === 'activity' ? activity.runningTasks.length : 0).toBe(1)
    expect(activity?.kind === 'activity' ? activity.endedAgents.length : 0).toBe(1)
    expect(activity?.kind === 'activity' ? activity.endedTasks.length : 0).toBe(1)
    expect(
      statusChipsOf({
        git: { kind: 'git', files: 0, added: 0, removed: 0 },
        todos: [],
        runningAgents: [],
        endedAgents: [],
        backgroundTasks: [],
      }),
    ).toEqual([])
  })
})

describe('任务与待办事件', () => {
  test('快照带任务与待办，task.* 与 todo.updated 原地改写状态', () => {
    const page: PageJSON = {
      items: [],
      tasks: [{ taskId: 't1', kind: 'subagent', state: 'running', detached: false, description: '调研' }],
      todos: [{ todoId: 'todo-1', items: [{ title: '第一步', status: 'in_progress' }] }],
    }
    let state = stateFromPage(page)
    expect(latestTodoItemsOf(state.todos)).toEqual([{ title: '第一步', status: 'in_progress' }])
    expect(backgroundTasksOf(state.tasks)).toEqual([])

    state = applyEvent(state, {
      type: 'task.started',
      durability: 'committed',
      task: {
        taskId: 'bg-1',
        kind: 'shell',
        state: 'running',
        detached: true,
        description: '构建',
        startedAt: '2026-12-16T00:00:00.000Z',
      },
    })
    expect(backgroundTasksOf(state.tasks).map((task) => task.taskId)).toEqual(['bg-1'])
    state = applyEvent(state, {
      type: 'task.output',
      durability: 'ephemeral',
      taskId: 'bg-1',
      offset: 0,
      text: '编译中',
    })
    state = applyEvent(state, {
      type: 'task.finished',
      durability: 'committed',
      task: {
        taskId: 'bg-1',
        kind: 'shell',
        state: 'completed',
        detached: true,
        description: '构建',
        outputTail: '编译中',
      },
    })
    expect(state.tasks.get('bg-1')?.state).toBe('completed')
    expect(state.tasks.get('bg-1')?.outputTail).toBe('编译中')

    state = applyEvent(state, {
      type: 'todo.updated',
      durability: 'committed',
      todo: {
        todoId: 'todo-1',
        items: [
          { title: '第一步', status: 'done' },
          { title: '第二步', status: 'pending' },
        ],
        updatedAt: '2026-12-16T00:00:01.000Z',
      },
    })
    expect(latestTodoItemsOf(state.todos)).toHaveLength(2)
    expect(emptyState().todos.size).toBe(0)
  })
})
