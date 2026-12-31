import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { PYTHON_DOWNLOAD_URLS, PYTHON_INSTALLER } from '../src/core/python/release'

const url = PYTHON_DOWNLOAD_URLS[PYTHON_DOWNLOAD_URLS.length - 1]!
const response = (await fetch(url)) as unknown as { ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }
if (!response.ok) {
  console.error(`下载 ${PYTHON_INSTALLER} 失败：HTTP ${response.status}`)
  process.exit(1)
}
const bytes = new Uint8Array(await response.arrayBuffer())
const sha = new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
const out = path.join(import.meta.dir, '../src/core/python/release.generated.ts')
writeFileSync(
  out,
  `// 由 features/system/scripts/pin-python.ts 生成，不要手改\nexport const PYTHON_INSTALLER_SHA256 = '${sha}'\n`,
)
console.log(`已写入 ${out}: ${sha}（${bytes.length} 字节）`)
