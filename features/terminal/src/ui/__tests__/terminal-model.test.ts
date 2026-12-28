import { describe, expect, test } from 'bun:test'
import { terminalNeighborId, terminalTabsOf } from '../terminal-model'

describe('终端标签标题', () => {
  test('只有一条终端时标题为「终端」，多条时按当前顺序编号', () => {
    const one = terminalTabsOf([{ id: 'terminal-1', programTitle: '' }])
    expect(one.map((tab) => tab.title)).toEqual(['终端'])

    const three = terminalTabsOf([
      { id: 'terminal-1', programTitle: '' },
      { id: 'terminal-2', programTitle: '' },
      { id: 'terminal-3', programTitle: '' },
    ])
    expect(three.map((tab) => tab.title)).toEqual(['终端 1', '终端 2', '终端 3'])
  })

  test('关闭后重排，只剩一条或重新打开时不再保留历史序号', () => {
    const states = [
      { id: 'terminal-1', programTitle: '' },
      { id: 'terminal-2', programTitle: '' },
      { id: 'terminal-3', programTitle: '' },
    ]
    expect(terminalTabsOf(states.slice(1)).map((tab) => tab.title)).toEqual(['终端 1', '终端 2'])
    expect(terminalTabsOf(states.slice(2)).map((tab) => tab.title)).toEqual(['终端'])

    const reopened = terminalTabsOf([{ id: 'terminal-4', programTitle: '' }])
    expect(reopened.map((tab) => tab.title)).toEqual(['终端'])
    expect(reopened.map((tab) => tab.id)).toEqual(['terminal-4'])
  })

  test('标签标题不覆盖程序标题字段', () => {
    const tabs = terminalTabsOf([{ id: 'terminal-1', programTitle: 'pwsh' }])
    expect(tabs).toEqual([{ id: 'terminal-1', title: '终端', programTitle: 'pwsh' }])
  })
})

describe('关闭终端后的选中项', () => {
  test('优先选右邻，其次左邻，关闭唯一一条返回 null', () => {
    expect(terminalNeighborId(['a', 'b', 'c'], 'b')).toBe('c')
    expect(terminalNeighborId(['a', 'b', 'c'], 'c')).toBe('b')
    expect(terminalNeighborId(['a'], 'a')).toBeNull()
    expect(terminalNeighborId(['a', 'b'], 'missing')).toBeNull()
  })
})
