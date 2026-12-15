import { expect, test } from 'bun:test'
import { appendTerminalOutput, TERMINAL_BUFFER_LIMIT } from '../terminal-buffer'

test('terminal output appends and drops old text beyond the scrollback cap', () => {
  expect(appendTerminalOutput('', '')).toBe('')
  expect(appendTerminalOutput('PS> ', 'dir\r\n')).toBe('PS> dir\r\n')
  const old = '甲'.repeat(TERMINAL_BUFFER_LIMIT)
  const next = appendTerminalOutput(old, '新输出')
  expect(next.length).toBe(TERMINAL_BUFFER_LIMIT)
  expect(next.endsWith('新输出')).toBe(true)
  expect(next).toBe('甲'.repeat(TERMINAL_BUFFER_LIMIT - 3) + '新输出')
})

test('terminal truncation drops a whole surrogate pair instead of leaving half of it', () => {
  const icon = '😀'
  const tail = '乙'.repeat(TERMINAL_BUFFER_LIMIT - 1)
  const next = appendTerminalOutput('aaaa', icon + tail)
  /* 'aaaa' + icon(2) + tail(LIMIT-1) = LIMIT+5；截到 LIMIT 时落点正好在 icon 的低代理项上。 */
  expect(next).toBe(tail)
  expect(next.length).toBe(TERMINAL_BUFFER_LIMIT - 1)
  const first = next.charCodeAt(0)
  expect(first >= 0xd800 && first <= 0xdfff).toBe(false)
})
