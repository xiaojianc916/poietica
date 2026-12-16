/**
 * 重新生成 ui-nsh/vendor.generated.ts：把随包的 d3 / Chart.js / Lucide UMD 正文原样嵌进 TS。
 * nsh 打包只带应用目录内的 TS，没有 asset 协议与 `?raw`；版本钉在 contract 的 INTELLIGENT_UI_LIBRARIES。
 *
 * 用法：bun run features/intelligent-ui/scripts/generate-vendor.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../../..')
const BASE = path.join(ROOT, 'features/intelligent-ui/node_modules')
const FILES: readonly (readonly [string, string])[] = [
  ['d3-7.9.2.min.js', 'd3/dist/d3.min.js'],
  ['chart.js-4.6.2.umd.min.js', 'chart.js/dist/chart.umd.min.js'],
  ['lucide-1.84.0.min.js', 'lucide/dist/umd/lucide.min.js'],
]

function clean(text: string): string {
  return text.replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n')
}

let out = `// 由 scripts/generate-vendor.ts 生成；不要手改。
// 随包库正文（UMD），版本与 contract 的 INTELLIGENT_UI_LIBRARIES 一致。

export const VENDOR_TEXT: Readonly<Record<string, string>> = {
`
for (const [asset, rel] of FILES) {
  const text = clean(readFileSync(path.join(BASE, rel), 'utf8'))
  out += `  ${JSON.stringify(asset)}: ${JSON.stringify(text)},\n`
}
out += `}

export function vendorText(asset: string): string | null {
  return VENDOR_TEXT[asset] ?? null
}
`
writeFileSync(path.join(ROOT, 'features/intelligent-ui/src/ui-nsh/vendor.generated.ts'), out)
console.log('wrote', out.length)
