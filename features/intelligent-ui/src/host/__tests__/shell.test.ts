import { describe, expect, test } from 'bun:test'
import {
  INTELLIGENT_UI_CLASS_NAMES,
  INTELLIGENT_UI_LIBRARY_ORIGINS,
  INTELLIGENT_UI_SHELL_FILE,
  INTELLIGENT_UI_SHELL_URL,
} from '../../contract'
import { BASE_CSS, createShellHandler, INTELLIGENT_UI_CSP, INTELLIGENT_UI_SHELL_HTML } from '../shell'

/*
 * 智能界面的外壳。脚本在 iframe 里跑的那一半由真机（Chromium）验收：私有端口在 document.open 之后仍在、
 * window 上伪造的消息到不了端口、没有手势时 send 带 gesture:false、改了原型小桥照样工作 —— 见方案页的实测记录。
 * 这里钉住协议处理器、CSP（安全边界全在这张表上）与外壳脚本的几处结构。
 */

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(';').map((part) => {
      const [name = '', ...values] = part.trim().split(/\s+/)
      return [name, values]
    }),
  )
}

describe('智能界面外壳', () => {
  test('S1 只认外壳这一个文件，回 html 与 CSP 响应头', async () => {
    const handler = createShellHandler()
    const request = new Request(INTELLIGENT_UI_SHELL_URL)
    expect(INTELLIGENT_UI_SHELL_URL).toBe('poietica-asset://intelligent-ui/shell.html')
    const ok = await handler([INTELLIGENT_UI_SHELL_FILE], request)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(ok.headers.get('Content-Security-Policy')).toBe(INTELLIGENT_UI_CSP)
    expect(ok.headers.get('Cache-Control')).toBe('no-cache')
    expect(await ok.text()).toBe(INTELLIGENT_UI_SHELL_HTML)
    expect((await handler([], request)).status).toBe(404)
    expect((await handler(['other.html'], request)).status).toBe(404)
    expect((await handler([INTELLIGENT_UI_SHELL_FILE, 'x'], request)).status).toBe(404)
  })

  test('S2 CSP：默认全关；脚本、样式、字体只多放公共 CDN；图片只认 data/blob；不能嵌套、不能提交表单', () => {
    const csp = directives(INTELLIGENT_UI_CSP)
    expect(csp.get('default-src')).toEqual(["'none'"])
    for (const name of ['script-src', 'style-src', 'font-src', 'connect-src']) {
      for (const origin of INTELLIGENT_UI_LIBRARY_ORIGINS) expect(csp.get(name)).toContain(origin)
    }
    expect(csp.get('connect-src')).toEqual([...INTELLIGENT_UI_LIBRARY_ORIGINS])
    expect(csp.get('img-src')).toEqual(['data:', 'blob:'])
    expect(csp.get('frame-src')).toEqual(["'none'"])
    expect(csp.get('form-action')).toEqual(["'none'"])
    expect(csp.get('base-uri')).toEqual(["'none'"])
    expect(csp.get('object-src')).toEqual(["'none'"])
    // 外壳被直接打开（不在 iframe 里）时也是不透明源
    expect(csp.get('sandbox')).toEqual(['allow-scripts', 'allow-forms'])
    expect(INTELLIGENT_UI_CSP).not.toContain('allow-same-origin')
    expect(INTELLIGENT_UI_CSP).not.toContain('https:;')
  })

  test('S4 小桥：先绑死内建函数；手势只认 isTrusted、一次一换；状态有上限', () => {
    const html = INTELLIGENT_UI_SHELL_HTML
    expect(html).toContain('var post=port.postMessage.bind(port)')
    expect(html).toContain('var now=Date.now.bind(Date)')
    expect(html).toContain('if(e.isTrusted){credit=true')
    expect(html).toContain('if(g)credit=false')
    expect(html).toContain("define(window,'poietica',{value:freeze(api)})")
    expect(html).toContain('MODEL_MAX=4096')
    expect(html).toContain('VIEW_MAX=12288')
  })

  test('S11 Esc：只转真实按键、不在输入法组字里；等派发完、界面没拦才转告（键盘事件出不了 iframe）', () => {
    const html = INTELLIGENT_UI_SHELL_HTML
    expect(html).toContain('defer=setTimeout.bind(window)')
    expect(html).toContain("if(e.key!=='Escape'||!e.isTrusted||e.isComposing)return")
    expect(html).toContain("if(!e.defaultPrevented)post({type:'escape'})")
  })

  test('S6 CSP：随包库只多放外壳自己这个 host；connect-src 不放它', () => {
    const csp = directives(INTELLIGENT_UI_CSP)
    expect(csp.get('script-src')).toContain('poietica-asset://intelligent-ui')
    expect(csp.get('connect-src')).not.toContain('poietica-asset://intelligent-ui')
    expect(csp.get('style-src')).not.toContain('poietica-asset://intelligent-ui')
  })

  test('S5 预置样式：特异性为零；契约列出的类名在外壳里都有，反之亦然', () => {
    const rules = BASE_CSS.split('\n').filter((line) => line.trim() !== '')
    for (const rule of rules) {
      if (rule.startsWith('*') || rule.startsWith('::selection')) continue
      expect(rule.startsWith(':where(')).toBe(true)
    }
    const inShell = new Set([...BASE_CSS.matchAll(/\.(iu-[a-z-]+)/g)].map((m) => m[1]))
    expect([...inShell].sort()).toEqual([...INTELLIGENT_UI_CLASS_NAMES].sort())
    expect(BASE_CSS).not.toContain('80vh')
  })
})
