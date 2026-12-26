import { describe, expect, test } from 'bun:test'
import { type IntelligentUiRowView, vendorTextsFor, viewOfRow } from '../view-cache'

const CHART_HTML = `<div id="chart"></div><script src="https://cdn.jsdelivr.net/npm/chart.js@4.6.2/dist/chart.umd.min.js"></script>`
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

  test('V2 同一个输入重复读只解析一次；行对象重建也命中同一份结果', () => {
    const row = done(CHART_HTML, { details: { html: CHART_HTML } })
    const first = viewOfRow(row)
    expect(viewOfRow(row)).toBe(first)
    expect(viewOfRow({ ...row })).toBe(first)
  })

  test('V3 output 换了新对象才重算，拿到新的 HTML', () => {
    const row = done(PLAIN_HTML, { details: { html: '<b>定稿</b>' } })
    const first = shown(row)
    const next = shown({ ...row, output: { details: { html: '<i>改过</i>' } } })
    expect(next.html).toBe('<i>改过</i>')
    expect(next).not.toBe(first)
  })

  test('V4 库识别按同一份 HTML 复用，HTML 变了才重新扫', () => {
    const hit = vendorTextsFor(CHART_HTML)
    expect(Object.keys(hit)).toEqual(['chart.js-4.6.2.umd.min.js'])
    expect(vendorTextsFor(CHART_HTML)).toBe(hit)
    const plain = vendorTextsFor(PLAIN_HTML)
    expect(Object.keys(plain)).toEqual([])
    expect(plain).not.toBe(hit)
  })
})
