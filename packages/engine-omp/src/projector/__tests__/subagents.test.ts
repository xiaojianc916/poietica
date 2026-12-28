import { describe, expect, test } from 'bun:test'
import { SubagentLedger } from '../subagents'

const ledger = (): SubagentLedger => new SubagentLedger({ now: () => 1_700_000_000_000 })

describe('SubagentLedger', () => {
  test('生命周期帧产出一行 task，重复帧去重，已结的行不被迟到的运行中帧翻回去', () => {
    const l = ledger()
    const events = l.lifecycle({ id: 'Anna', status: 'started', description: '查资料' })
    expect(events.length).toBe(1)
    const event = events[0]
    if (event?.type !== 'task.started') throw new Error('形状不对')
    expect(event.task).toMatchObject({ taskId: 'Anna', agentId: 'Anna', state: 'running', description: '查资料' })
    expect(l.lifecycle({ id: 'Anna', status: 'started', description: '查资料' })).toEqual([])
    l.lifecycle({ id: 'Anna', status: 'completed' })
    expect(l.lifecycle({ id: 'Anna', status: 'started' })).toEqual([])
    expect(l.tasks[0]?.state).toBe('completed')
  })

  test('进度帧给出输出尾巴、模型与档位；进度帧不改变已结的行', () => {
    const l = ledger()
    l.lifecycle({ id: 'Anna', status: 'started', description: '查资料' })
    const ops = l.progress({
      task: '查资料',
      progress: {
        id: 'Anna',
        status: 'running',
        lastIntent: '在读文档',
        recentOutput: ['第一行', '第二行'],
        resolvedModel: 'mock/mock-model',
        resolvedThinkingLevel: 'high',
      },
    })
    expect(ops.length).toBe(1)
    const task = l.tasks[0]
    expect(task?.outputTail).toBe('第一行\n第二行')
    expect(task?.model).toBe('mock/mock-model')
    expect(task?.thinkingEffort).toBe('high')
    expect(task?.description).toBe('在读文档')

    l.lifecycle({ id: 'Anna', status: 'completed' })
    expect(l.progress({ progress: { id: 'Anna', status: 'running', recentOutput: ['x'] } })).toEqual([])
  })
})
