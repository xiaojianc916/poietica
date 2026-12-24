/*
 * 数据根的唯一解析处：nsh 的数据目录默认是 %APPDATA%\<app id>，应用 id 为 Poietica，
 * 与业务数据根 %APPDATA%\Poietica 相同，发布版与开发版共用；这里只按 APPDATA 解析。
 * nsh 运行时用裸模块名 path（不认 node: 前缀），也不能 import 用 node:path 的 runtime-layout。
 */

import path from 'path'
import process from 'process'

export function dataRootOfEnv(): string {
  const appData = process.env.APPDATA
  if (appData === undefined || appData === '') throw new Error('环境变量缺失，无法确定数据根')
  return path.join(appData, 'Poietica')
}
