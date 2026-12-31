/*
 * 外壳的平台启动细节：Core 是独立的 Windows 可执行文件，nsh 的 process.spawn 不经过 shell。
 * 发布版 Core 位于随包资源的 nsh/assets/core，经 asset:/ 解析；开发版直接运行构建产物。
 * 只有这个文件允许出现 .exe / Windows 路径（check:ratchet 的 platform-branch 白名单）。
 * nsh 运行时不认 node: 前缀，path 用裸模块名（见 biome.json 对本文件的例外）。
 */

import { appInfo } from 'nsh'
import path from 'path'
import { dataRootOfEnv } from './data-root'

// 开发版运行数据根下 dev-core 的副本（bun run dev 负责同步构建产物），发布版用随包资产。
// nsh.json 用 ${homeDir} 声明同一条路径，仓库因此不含个人绝对路径。
export function coreExePath(): string {
  return appInfo().development ? path.join(dataRootOfEnv(), 'dev-core', 'poietica-dev.exe') : 'asset:/core/poietica.exe'
}

// 显式 cwd：nsh 的 process.spawn 不给 cwd 时会用它自己的应用数据目录（开发版是 %APPDATA%\<app id>）
// 并创建该目录，那是唯一还会落在数据根之外的写入点。
export function spawnCore(dataRoot: string): ReturnType<typeof process.spawn> {
  const cwd = path.join(dataRoot, 'core', 'cwd')
  return process.spawn(coreExePath(), ['serve', '--data-root', dataRoot, '--log-level', 'info'], {
    stdin: 'pipe',
    lines: true,
    cwd,
  })
}
