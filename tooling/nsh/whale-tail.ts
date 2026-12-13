/*
 * 鲸鱼尾资产：「深度求索中」那一行的字形。
 *
 *   bun run tooling/nsh/whale-tail.ts
 *
 * 产物：features/conversation/src/ui-nsh/timeline/whale-tail.generated.ts。
 *
 * 原版（running-status.tsx + running-status.css）把 assets/whale-tail.png（60 帧 APNG）当 CSS mask，
 * 用 currentColor 上色并播动画。nsh 没有 mask 动画，但有 Image 的 tintColor —— 直接把同一份 APNG
 * 内嵌成 data URI、用 tintColor 上成 cp-deep-diving，形状与动画都是原版那一份，不降级成静态。
 *
 * nsh 只打包应用目录内的文件，跨包资产只能内嵌，所以这一步在构建前跑一次、产物入库。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const SRC = path.join(ROOT, 'features/conversation/src/ui/timeline/view/assets/whale-tail.png')
const OUT = path.join(ROOT, 'features/conversation/src/ui-nsh/timeline/whale-tail.generated.ts')

const bytes = readFileSync(SRC)
const uri = `data:image/png;base64,${bytes.toString('base64')}`

writeFileSync(
  OUT,
  `// 由 tooling/nsh/whale-tail.ts 生成；不要手改。
//
// 「深度求索中」那一行的鲸鱼尾：原版 assets/whale-tail.png 的同一份 60 帧 APNG，
// 内嵌成 data URI 交给 Image（nsh 只打包应用目录内的文件；上色走 tintColor）。

export const WHALE_TAIL = '${uri}'
`,
)
console.log(`wrote ${OUT} (${String(bytes.length)} bytes -> ${String(uri.length)} chars)`)
