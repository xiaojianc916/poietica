import { describe, expect, test } from 'bun:test'
import { type OmpMessage, projectHistoryPage } from '../history'
import { assistant, prompts, T0, user } from './fixtures/history'

function rounds(n: number): OmpMessage[] {
  const messages: OmpMessage[] = []
  for (let k = 1; k <= n; k += 1) {
    messages.push(user(`问 ${String(k)}`, k * 10), assistant(`答 ${String(k)}`, k * 10 + 5))
  }
  return messages
}

describe('轮次目录（minimap 的定义域）', () => {
  test('头页带整条对话的目录，较早的页不带；目标续跑轮不进目录', () => {
    const messages = rounds(30)
    const head = projectHistoryPage(messages, null)
    expect(head.items.length).toBe(20)
    expect(head.outline?.length).toBe(30)
    expect(head.outline?.[0]).toEqual({ turnId: 't1', ordinal: 1, prompt: '问 1', reply: '答 1' })
    expect(projectHistoryPage(messages, 't11').outline).toBeUndefined()

    const withGoal = projectHistoryPage(
      [
        user('把测试迁完', 0),
        assistant('第一轮', 10),
        { role: 'custom', customType: 'goal-continuation', timestamp: T0 + 20, content: '继续', display: false },
        assistant('第二轮', 30),
        user('第三句', 40),
      ] as OmpMessage[],
      null,
    )
    expect(withGoal.outline?.map((entry) => entry.turnId)).toEqual(['t1', 't3'])
  })

  test('throughTurnId：一次往前覆盖到目标那一轮（含），hasMoreOlder 照实给', () => {
    const messages = rounds(100)
    const page = projectHistoryPage(messages, 't81', { throughTurnId: 't7' })
    expect(prompts(page)[0]).toBe('问 7')
    expect(prompts(page).at(-1)).toBe('问 80')
    expect(page.hasMoreOlder).toBe(true)

    const all = projectHistoryPage(messages, 't81', { throughTurnId: 't1' })
    expect(prompts(all).length).toBe(80)
    expect(all.hasMoreOlder).toBe(false)
  })
})
