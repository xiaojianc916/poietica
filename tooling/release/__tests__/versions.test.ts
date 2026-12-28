import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { packageVersion, VERSION_FILES, VERSION_SOURCE } from '../version'

/*
 * 15 页 §10.1：版本号的唯一来源是 apps/desktop 的 version，其他声明处必须与它相同，
 * 且必须是合法 semver。这条测试属于 `bun run all`，版本不一致时 CI 直接失败 ——
 * 没有它，「改了一处忘了另一处」要等安装包装完才被发现。
 */

const ROOT = path.resolve(import.meta.dir, '../../..')
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8')

const SEMVER = /^\d+\.\d+\.\d+$/

test('所有版本声明处的 version 与唯一来源相同', () => {
  const source = packageVersion(read(VERSION_SOURCE))
  expect(source).toBeDefined()
  for (const file of VERSION_FILES) {
    expect({ file, version: packageVersion(read(file)) }).toEqual({ file, version: source })
  }
})

/*
 * 根 package.json 是 private、没有发布语义，但它的 version 同样是声明处：
 * 曾经它停在 0.5.0 而 apps 已经到 0.5.6，谁也没发现 —— 这条让它没法再悄悄掉队。
 */
test('版本声明处清单覆盖根包、桌面包、nsh.json 与 Core 包', () => {
  expect(VERSION_FILES).toContain('package.json')
  expect(VERSION_FILES).toContain('apps/desktop/package.json')
  expect(VERSION_FILES).toContain('apps/desktop/nsh.json')
  expect(VERSION_FILES).toContain('apps/core/package.json')
})

test('version 是合法的 x.y.z semver（不带预发布标签）', () => {
  expect(SEMVER.test(packageVersion(read(VERSION_SOURCE)) ?? '')).toBe(true)
})
