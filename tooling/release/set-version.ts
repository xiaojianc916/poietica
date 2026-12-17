#!/usr/bin/env bun
/**
 * 把发布版本一次写进声明处。唯一来源是 `apps/desktop/package.json`，apps/core 与根
 * package.json 由它派生（Host 与 Core 总是一起发布）。每个文件走同一条管线：定位顶层
 * version 键、逐字节替换它的值，别的一个字不动 —— 整份重序列化会搅乱人工维护的排版。
 *
 *   bun run version:set 0.5.1
 */

import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import process from 'node:process'

import { BUILD_SOURCE, LOCK_COMMANDS, LOCK_FILES, nextBuildOf, SEMVER, VERSION_FILES } from './version'

const version = process.argv[2]

if (!SEMVER.test(version ?? '')) {
  console.error('用法：bun run version:set <语义化版本>，例如：bun run version:set 0.5.1')
  process.exit(2)
}

/* 顶层那一个 version 键，靠两格缩进锚定 —— 依赖里同名的字段与嵌套对象不会被误伤。 */
const PATTERN = /(^ {2}"version":\s*")[^"]+(")/m
const BUILD_PATTERN = /(^ {2}"build":\s*)(\d+)/m
const nshSource = await readFile(BUILD_SOURCE, 'utf8')
const nextBuild = nextBuildOf(nshSource)

if (nextBuild === undefined) {
  console.error(`${BUILD_SOURCE}：找不到合法的顶层 build 数字`)
  process.exit(2)
}

for (const file of VERSION_FILES) {
  let source = await readFile(file, 'utf8')

  if (!PATTERN.test(source)) {
    console.error(`${file}：找不到 version 键`)
    process.exit(2)
  }

  source = source.replace(PATTERN, `$1${version}$2`)
  if (file === BUILD_SOURCE) {
    source = source.replace(BUILD_PATTERN, `$1${String(nextBuild)}`)
  }
  await writeFile(file, source, 'utf8')
}

/*
 * 锁文件跟着重算（包管理器的产物，不是手写声明）：跳过这一步，发布提交里就留下旧版本的
 * bun.lock（legacy v0.4.3 实测）。失败即停：没跟上的锁文件不该被静悄悄放过。
 */
for (const file of LOCK_FILES) {
  const [program, ...args] = LOCK_COMMANDS[file]
  if (spawnSync(program, args, { stdio: 'inherit' }).status !== 0) {
    console.error(`${file} 没能跟上 ${version}：先手动跑 ${[program, ...args].join(' ')}`)
    process.exit(2)
  }
}

console.log(
  `已写入版本 ${version} / 构建号 ${String(nextBuild)}（${String(VERSION_FILES.length)} 个声明处 + ${String(LOCK_FILES.length)} 个锁文件），再跑 bun run check:versions 确认`,
)
