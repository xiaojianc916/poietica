import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../../..')
const BASE = path.join(ROOT, 'features/intelligent-ui/node_modules')
const FILES: readonly (readonly [string, string])[] = [
  ['d3-7.9.2.min.js', 'd3/dist/d3.min.js'],
  ['chart.js-4.6.2.umd.min.js', 'chart.js/dist/chart.umd.min.js'],
]
const KUBAI_ASSET = 'kubai-icons-0.36.0.min.js'
const KUBAI_MODULE = path.join(BASE, 'kubai-icons/dist/duotone/index.js')

function clean(text: string): string {
  return text.replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n')
}

async function kubaiText(): Promise<string> {
  const built = await Bun.build({
    entrypoints: ['kubai-entry'],
    format: 'iife',
    minify: true,
    target: 'browser',
    plugins: [
      {
        name: 'kubai-entry',
        setup(build) {
          build.onResolve({ filter: /^kubai-entry$/ }, () => ({ path: 'kubai-entry', namespace: 'kubai' }))
          build.onLoad({ filter: /.*/, namespace: 'kubai' }, () => ({
            contents: `import * as icons from ${JSON.stringify(KUBAI_MODULE)}; globalThis.kubai = icons;`,
            loader: 'js',
          }))
        },
      },
    ],
  })
  const output = built.outputs[0]
  if (!built.success || output === undefined) {
    console.error('kubai-icons 打包失败：', built.logs.map((log) => log.message).join('; '))
    process.exit(1)
  }
  return clean(await output.text())
}

let out = `// 由 scripts/generate-vendor.ts 生成；不要手改。
// 随包库正文：d3 与 Chart.js 为 UMD，kubai-icons 为挂到全局 kubai 的 IIFE，版本与 contract 的 INTELLIGENT_UI_LIBRARIES 一致。

export const VENDOR_TEXT: Readonly<Record<string, string>> = {
`
for (const [asset, rel] of FILES) {
  const text = clean(readFileSync(path.join(BASE, rel), 'utf8'))
  out += `  ${JSON.stringify(asset)}: ${JSON.stringify(text)},\n`
}
out += `  ${JSON.stringify(KUBAI_ASSET)}: ${JSON.stringify(await kubaiText())},\n`
out += `}

export function vendorText(asset: string): string | null {
  return VENDOR_TEXT[asset] ?? null
}
`
writeFileSync(path.join(ROOT, 'features/intelligent-ui/src/contract/vendor.generated.ts'), out)
console.log('wrote', out.length)
