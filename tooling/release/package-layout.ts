import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const CORE_REQUIRED_FILES = ['poietica.exe', 'pi_natives.win32-x64.node'] as const

export type CoreDigests = Readonly<Record<string, string>>

export async function corePackageFault(packagedDir: string, digests: CoreDigests): Promise<string | null> {
  const duplicate = path.join(packagedDir, 'nsh', 'assets', 'assets', 'core')
  if (existsSync(duplicate)) {
    return `nsh 打包目录含重复的 Core 副本：${duplicate}`
  }
  const target = path.join(packagedDir, 'nsh', 'assets', 'core')
  for (const [name, expected] of Object.entries(digests)) {
    const file = path.join(target, name)
    if (!existsSync(file)) {
      return `随包 Core 缺少文件：${file}`
    }
    const actual = Bun.SHA256.hash(await readFile(file), 'hex')
    if (actual !== expected) {
      return `随包 Core 文件与构建产物不一致：${file}`
    }
  }
  return null
}
