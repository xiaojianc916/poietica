import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const SRC = path.join(ROOT, 'features/conversation/src/ui-nsh/timeline/assets/whale-tail.png')
const OUT = path.join(ROOT, 'features/conversation/src/ui-nsh/timeline/whale-tail.generated.ts')

const bytes = readFileSync(SRC)
const uri = `data:image/png;base64,${bytes.toString('base64')}`

writeFileSync(
  OUT,
  `// 由 tooling/nsh/whale-tail.ts 生成；不要手改。

export const WHALE_TAIL =
  '${uri}'
`,
)
console.log(`wrote ${OUT} (${String(bytes.length)} bytes -> ${String(uri.length)} chars)`)
