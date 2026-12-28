import { describe, expect, test } from 'bun:test'
import { type IntelligentUiRowView, viewOfRow } from '../view-cache'

const PLAIN_HTML = '<div class="iu-card">没有随包库</div>'

function running(html: string): IntelligentUiRowView {
  return { key: 'f1', toolCallId: 'call_0', name: 'intelligent_ui', state: 'running', input: { title: '预算', html } }
}

function done(html: string, output: unknown): IntelligentUiRowView {
  return {
    key: 'f1',
    toolCallId: 'call_0',
    name: 'intelligent_ui',
    state: 'done',
    input: { title: '预算', html },
    output,
  }
}

function shown(row: IntelligentUiRowView) {
  const args = viewOfRow(row)
  if (args === null) throw new Error('这一行没有可显示的界面')
  return args
}

describe('界面卡片的读数缓存', () => {
  test('V1 运行中的行按草稿显示，完成的行优先用 output 里的定稿 HTML', () => {
    expect(shown(running(PLAIN_HTML)).html).toBe(PLAIN_HTML)
    const settled = shown(done(PLAIN_HTML, { details: { html: '<b>定稿</b>' } }))
    expect(settled.html).toBe('<b>定稿</b>')
    expect(settled.title).toBe('预算')
  })
})
