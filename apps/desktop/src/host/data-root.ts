/*
 * 数据根的唯一解析处：nsh 的 nsh.json dataDir 只在打包版生效，开发版的 process.dataDir
 * 固定是应用 id 目录，因此两者都不可用作数据根来源；这里只按 APPDATA 解析。
 * nsh 运行时用裸模块名 path（不认 node: 前缀），也不能 import 用 node:path 的 runtime-layout。
 */

import path from 'path'
import process from 'process'

export function dataRootOfEnv(): string {
  const appData = process.env.APPDATA
  if (appData === undefined || appData === '') throw new Error('环境变量缺失，无法确定数据根')
  return path.join(appData, 'Poietica')
}
