/*
 * 外壳的平台启动细节：Core 以 bun.exe 运行 core.js，nsh 的 process.spawn 不经过 shell。
 * 只有这个文件允许出现 cmd.exe / .exe / Windows 路径（check:ratchet 的 platform-branch 白名单）。
 * nsh 运行时不认 node: 前缀，path 用裸模块名（见 biome.json 对本文件的例外）。
 */

import { appInfo } from 'nsh'
import path from 'path'
import { NativeShell } from 'poietica-native'

export const CORE_DEV_DIR = 'D:\\xiaojianc\\poietica\\apps\\core\\dist'

function coreDir(): string {
  if (appInfo().development) return CORE_DEV_DIR
  const appDir = NativeShell.appDir()
  if (appDir === null) throw new Error('找不到应用安装目录')
  return path.join(appDir, 'core')
}

// 显式 cwd：nsh 的 process.spawn 不给 cwd 时会用它自己的应用数据目录（开发版是 %APPDATA%\<app id>）
// 并创建该目录，那是唯一还会落在数据根之外的写入点。
export function spawnCore(dataRoot: string): ReturnType<typeof process.spawn> {
  const cwd = path.join(dataRoot, 'core', 'cwd')
  const dir = coreDir()
  return process.spawn(
    'cmd.exe',
    [
      '/d',
      '/c',
      'call',
      path.join(dir, 'bun.exe'),
      path.join(dir, 'core.js'),
      'serve',
      '--data-root',
      dataRoot,
      '--log-level',
      'info',
    ],
    { stdin: 'pipe', lines: true, cwd },
  )
}
