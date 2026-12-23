import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { exportFileNameOf, INTELLIGENT_UI_LIBRARIES, intelligentUiLibraryUrls } from '../../contract'
import { INTELLIGENT_UI_CSP } from '../../contract/shell'
import { VENDOR_TEXT, vendorText } from '../../contract/vendor.generated'
import { STANDALONE_CSP, type StandaloneInput, standaloneHtml } from '../export'

const d3 = INTELLIGENT_UI_LIBRARIES.find((library) => library.name === 'd3')
if (d3 === undefined) throw new Error('清单里没有 d3')
const d3Url = intelligentUiLibraryUrls(d3)[0] ?? ''

const input: StandaloneInput = {
  title: '方案 <对比> & "定稿"',
  html: `<p>x</p><script src="${d3Url}"></script><script>"</script>"</script>`,
  bare: false,
  wide: true,
  css: ':root{--color-text:#111}',
  theme: 'dark',
  state: { model: '{"picked":"B"}', view: null, tweaks: '{"g":{"r":7}}' },
}

function dataOf(html: string): Record<string, unknown> {
  const match = /<script type="application\/json" id="poietica-export">([\s\S]*?)<\/script>/.exec(html)
  if (match === null) throw new Error('没有内嵌数据')
  return JSON.parse(match[1] ?? '') as Record<string, unknown>
}

describe('导出 HTML', () => {
  test('E1 CSP 走 <meta>，与外壳同一张表、只少了 meta 不认的 sandbox', () => {
    expect(STANDALONE_CSP).not.toContain('sandbox')
    expect(INTELLIGENT_UI_CSP.startsWith(STANDALONE_CSP)).toBe(true)
    const html = standaloneHtml(input)
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${STANDALONE_CSP}">`)
    expect(html).toContain('<title>方案 &lt;对比&gt; &amp; &quot;定稿&quot;</title>')
  })

  test('E2 正文：外壳脚本 + 引导；内嵌数据拆不开 <script>，用到的库才内嵌', () => {
    const html = standaloneHtml(input)
    expect(html).toContain('poietica:render')
    expect(html.match(/<\/script>/g)).toHaveLength(3)
    const data = dataOf(html)
    expect(data).toMatchObject({ title: input.title, html: input.html, bare: false, wide: true, theme: 'dark' })
    expect(data.state).toEqual(input.state)
    expect(Object.keys(data.libraries as object)).toEqual([d3.asset])
    expect((data.libraries as Record<string, string>)[d3.asset]).toBe(vendorText(d3.asset) ?? '')
    const plain = dataOf(standaloneHtml({ ...input, html: '<p>没有库</p>' }))
    expect(plain.libraries).toEqual({})
  })

  test('E4 默认文件名：去掉文件系统不认的字符；Windows 保留名垫下划线', () => {
    expect(exportFileNameOf('方案 A/B: 对比?')).toBe('方案 A B 对比.html')
    expect(exportFileNameOf('  ...  ')).toBe('界面.html')
    expect(exportFileNameOf('CON')).toBe('_CON.html')
    expect(exportFileNameOf('方案 \u{1f600}')).toBe('方案 \u{1f600}.html')
  })
})

describe('随包库正文', () => {
  test('V1 三份 UMD 版本文案与契约清单一致，且从磁盘现读的内容与生成物逐字相同', () => {
    const root = path.resolve(import.meta.dir, '../../../node_modules')
    const files: Record<string, string> = {
      'd3-7.9.2.min.js': 'd3/dist/d3.min.js',
      'chart.js-4.6.2.umd.min.js': 'chart.js/dist/chart.umd.min.js',
      'lucide-1.84.0.min.js': 'lucide/dist/umd/lucide.min.js',
    }
    expect(Object.keys(VENDOR_TEXT).sort()).toEqual(Object.keys(files).sort())
    for (const library of INTELLIGENT_UI_LIBRARIES) {
      expect(VENDOR_TEXT[library.asset]).toBeDefined()
      expect(vendorText('missing.js')).toBeNull()
    }
    for (const [asset, rel] of Object.entries(files)) {
      const raw = readFileSync(path.join(root, rel), 'utf8').replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n')
      expect(VENDOR_TEXT[asset]).toBe(raw)
    }
  })
})
