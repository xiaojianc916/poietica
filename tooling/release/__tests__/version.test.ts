import { describe, expect, it } from 'bun:test'
import { buildOf, bumped, compareVersions, nextBuildOf, packageVersion } from '../version'

describe('版本工具', () => {
  it('按 SemVer 全序比较预发布链', () => {
    const chain = [
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
    ]
    for (let index = 0; index < chain.length; index += 1) {
      for (let other = 0; other < chain.length; other += 1) {
        expect(Math.sign(compareVersions(chain[index] ?? '', chain[other] ?? ''))).toBe(Math.sign(index - other))
      }
    }
    expect(bumped('0.2.2-rc.1+build.7').patch).toBe('0.2.3')
  })

  it('只读顶层 version 与 build，非法 JSON 返回 undefined', () => {
    expect(buildOf('{\n  "build": 3,\n  "dependencies": { "x": { "build": 9 } }\n}')).toBe(3)
    expect(nextBuildOf('{\n  "build": 3\n}')).toBe(4)
    expect(packageVersion('{"name":"x","version":"0.5.0"}')).toBe('0.5.0')
    expect(packageVersion('{"dependencies":{"y":{"version":"9.9.9"}}}')).toBeUndefined()
    expect(packageVersion('{ not json')).toBeUndefined()
  })
})
