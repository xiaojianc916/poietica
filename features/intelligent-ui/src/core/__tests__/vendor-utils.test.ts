import { describe, expect, test } from 'bun:test'
import { INTELLIGENT_UI_LIBRARIES, intelligentUiLibraryUrls } from '../../contract'
import { librariesUsedBy, scriptSourcesOf } from '../../contract/vendor-utils'

function urlOf(name: string): string {
  const library = INTELLIGENT_UI_LIBRARIES.find((item) => item.name === name)
  const url = library === undefined ? undefined : intelligentUiLibraryUrls(library)[0]
  if (url === undefined) throw new Error(`没有随包库 ${name}`)
  return url
}

const D3 = urlOf('d3')
const CHART = urlOf('chart.js')

describe('从 HTML 里认随包库', () => {
  test('S1 各种引号写法的 script src 都认得出来', () => {
    expect(scriptSourcesOf(`<script src="${D3}"></script>`)).toEqual([D3])
    expect(scriptSourcesOf(`<script src='${D3}'></script>`)).toEqual([D3])
    expect(scriptSourcesOf(`<script src=${D3}></script>`)).toEqual([D3])
  })

  test('S2 标签名、属性名大小写不敏感', () => {
    expect(scriptSourcesOf(`<SCRIPT SRC="${D3}"></SCRIPT>`)).toEqual([D3])
  })

  test('S3 注释里的 script 不算，注释后的 script 照算', () => {
    expect(scriptSourcesOf(`<!-- <script src="${D3}"></script> --><script src="${CHART}"></script>`)).toEqual([CHART])
  })

  test('S4 同一地址只出现一次，多个 script 按出现顺序', () => {
    expect(scriptSourcesOf(`<script src="${D3}"></script><script src="${D3}"></script>`)).toEqual([D3])
    expect(scriptSourcesOf(`<script src="${D3}"></script><script src="${CHART}"></script>`)).toEqual([D3, CHART])
  })

  test('S5 空 src、别的标签都不算；没闭合的 script 仍记下开标签里的 src', () => {
    expect(scriptSourcesOf('<script src="a.js">没闭合')).toEqual(['a.js'])
    expect(scriptSourcesOf('<script src=""></script>')).toEqual([])
    expect(scriptSourcesOf('<link href="x.css"><scriptx src="no.js"></scriptx>')).toEqual([])
  })

  test('S6 属性值里的 > 不会提前结束标签', () => {
    expect(scriptSourcesOf(`<script data-x=">" src="${D3}"></script>`)).toEqual([D3])
  })

  test('S7 用到哪些库：只认 script 标签，正文里提到地址不算', () => {
    const html = `<p>示例：${CHART}</p><script src="${D3}"></script>`
    expect(librariesUsedBy(html, intelligentUiLibraryUrls).map((library) => library.name)).toEqual(['d3'])
  })

  test('S8 注释里的库地址不算', () => {
    const html = `<!-- <script src="${D3}"></script> --><div>纯文本</div>`
    expect(librariesUsedBy(html, intelligentUiLibraryUrls)).toEqual([])
  })

  test('S9 没有库的 HTML 直接给空', () => {
    expect(librariesUsedBy('<div class="iu-card">没有随包库</div>', intelligentUiLibraryUrls)).toEqual([])
  })
})
