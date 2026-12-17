import { describe, expect, test } from 'bun:test'
import { commandNoticeOf, REMEDY_HOLD_MS } from '../apps/desktop/src/host/command-output'

function remedies() {
  const calls: string[] = []
  return {
    calls,
    openRename: () => calls.push('rename'),
    copyOutput: (text: string) => calls.push(`copy:${text}`),
  }
}

describe('命令输出横幅', () => {
  test('单行成功输出直接展示，不附补救动作', () => {
    const notice = commandNoticeOf(
      { seq: 1, command: '/compact', text: '已压缩较早的对话', tone: 'success' },
      remedies(),
    )
    expect(notice).toEqual({ text: '已压缩较早的对话', tone: 'success' })
  })

  test('多行输出只放第一行并标总行数，附复制全部输出', () => {
    const helper = remedies()
    const full = '第一行\n\n第二行\n第三行'
    const notice = commandNoticeOf({ seq: 1, command: '/deploy', text: full, tone: 'info' }, helper)
    expect(notice.text).toBe('第一行（共 3 行）')
    expect(notice.tone).toBe('info')
    expect(notice.holdMs).toBe(REMEDY_HOLD_MS)
    expect(notice.actions?.[0]?.label).toBe('复制全部输出')
    notice.actions?.[0]?.run()
    expect(helper.calls).toEqual([`copy:${full}`])
  })

  test('改名失败给手动改名动作，即使只有一行', () => {
    const helper = remedies()
    const notice = commandNoticeOf({ seq: 2, command: '/rename', text: '生成标题失败', tone: 'warning' }, helper)
    expect(notice.text).toBe('生成标题失败')
    expect(notice.actions?.[0]?.label).toBe('手动改名')
    notice.actions?.[0]?.run()
    expect(helper.calls).toEqual(['rename'])
  })

  test('改名成功不挂手动改名', () => {
    const notice = commandNoticeOf({ seq: 3, command: '/rename 新标题', text: '已改名', tone: 'success' }, remedies())
    expect(notice.actions).toBeUndefined()
    expect(notice.holdMs).toBeUndefined()
  })

  test('只有空白行的输出仍原样保留正文', () => {
    const notice = commandNoticeOf({ seq: 4, command: '/x', text: '   ', tone: 'info' }, remedies())
    expect(notice.text).toBe('   ')
  })
})
