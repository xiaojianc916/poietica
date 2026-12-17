/*
 * 外壳的平台启动细节：Core 是独立的 Windows 可执行文件，nsh 的 process.spawn 不经过 shell。
 * 只有这个文件允许出现 cmd.exe / .exe / Windows 路径（check:ratchet 的 platform-branch 白名单）。
 * 打包版放在应用目录的 core/ 子目录（发布脚本随包复制），开发期用仓库构建产物。
 * nsh 运行时不认 node: 前缀，path 用裸模块名（见 biome.json 对本文件的例外）。
 */

import { appInfo } from 'nsh'
import path from 'path'
import { NativeShell } from 'poietica-native'

export const CORE_EXE = 'D:\\xiaojianc\\poietica\\apps\\core\\dist\\poietica-core.exe'

export function coreExePath(): string {
  if (appInfo().development) return CORE_EXE
  const appDir = NativeShell.appDir()
  if (appDir === null) throw new Error('找不到应用安装目录')
  return path.join(appDir, 'core', 'poietica-core.exe')
}

export function spawnCore(dataRoot: string): ReturnType<typeof process.spawn> {
  return process.spawn(
    'cmd.exe',
    ['/d', '/c', 'call', coreExePath(), 'serve', '--data-root', dataRoot, '--log-level', 'info'],
    { stdin: 'pipe', lines: true },
  )
}
