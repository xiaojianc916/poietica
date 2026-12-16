import { type IntelligentUiState, intelligentUiLibraryUrls } from '../contract'
import { inlineShellScript, STANDALONE_CSP } from './shell'

export { STANDALONE_CSP }

import { vendorText } from './vendor.generated'
import { librariesUsedBy } from './vendor-utils'

/*
 * 「导出 HTML」：把一个界面做成能离开 Poietica 单独打开的 .html 文件。
 * 与卡片里同一份外壳脚本；外壳收到自己发的 poietica:render（standalone: true）后 document.open 写入界面。
 * 随包库只内嵌界面精确引用到的几个（blob: 地址交给外壳替换）；open 用 window.open，send/draft 无对话可去。
 */

export interface StandaloneInput {
  readonly title: string
  readonly html: string
  readonly bare: boolean
  readonly wide: boolean
  readonly css: string
  readonly theme: 'light' | 'dark'
  readonly state: IntelligentUiState
}

const BOOT_JS = `(function(){'use strict';
var data=JSON.parse(document.getElementById('poietica-export').textContent),libraries={};
Object.keys(data.libraries).forEach(function(a){libraries[a]=URL.createObjectURL(new Blob([data.libraries[a]],{type:'text/javascript'}))});
function start(){window.postMessage(JSON.stringify({__poieticaHost:true,message:{type:'poietica:render',standalone:true,title:data.title,html:data.html,css:data.css,theme:data.theme,bare:data.bare,wide:data.wide,state:data.state,libraries:libraries}}),'*')}
addEventListener('message',function(e){var d=e.data;if(typeof d==='string'){try{d=JSON.parse(d)}catch(x){return}}
if(!d||typeof d!=='object'||!d.message)return;var m=d.message;
if(m.type==='open'&&m.gesture===true&&typeof m.url==='string'){try{var u=new URL(m.url);if(u.protocol==='http:'||u.protocol==='https:'||u.protocol==='mailto:')window.open(u.href,'_blank','noopener,noreferrer')}catch(x){}return}
if(m.type==='error'&&typeof m.message==='string')console.warn('[poietica] '+m.message)});
if(document.readyState==='complete')start();else addEventListener('load',start,{once:true})})();`

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : char === '>' ? '&gt;' : '&quot;',
  )
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

export function standaloneHtml(input: StandaloneInput): string {
  const libraries: Record<string, string> = {}
  for (const library of librariesUsedBy(input.html, intelligentUiLibraryUrls)) {
    const text = vendorText(library.asset)
    if (text !== null) libraries[library.asset] = text
  }
  const data = {
    title: input.title,
    html: input.html,
    css: input.css,
    theme: input.theme,
    bare: input.bare,
    wide: input.wide,
    state: input.state,
    libraries,
  }
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(STANDALONE_CSP)}">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="generator" content="Poietica">',
    `<title>${escapeHtml(input.title)}</title>`,
    '</head><body>',
    `<script type="application/json" id="poietica-export">${scriptJson(data)}</script>`,
    `<script>${inlineShellScript('')}</script>`,
    `<script>${BOOT_JS}</script>`,
    '</body></html>',
    '',
  ].join('\n')
}
