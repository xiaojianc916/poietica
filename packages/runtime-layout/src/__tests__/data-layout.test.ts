import { describe, expect, test } from 'bun:test'
import { dataLayout, resolveDataRoot } from '../data-layout'

const ROOT = 'C:\\Users\\a\\AppData\\Roaming\\Poietica'

describe('dataLayout', () => {
  test('RL-1 返回对象被冻结', () => {
    const layout = dataLayout(ROOT)
    expect(Object.isFrozen(layout)).toBe(true)
    expect(() => {
      ;(layout as unknown as { root: string }).root = 'C:\\other'
    }).toThrow()
  })

  test('RL-2 相对路径抛错', () => {
    expect(() => dataLayout('relative')).toThrow('数据根必须是绝对路径：relative')
  })
})

describe('resolveDataRoot', () => {
  test('RL-3 有 override 时用 override', () => {
    expect(resolveDataRoot({ appDataDir: 'C:\\Users\\a\\AppData\\Roaming', override: 'C:\\tmp\\smoke' })).toBe(
      'C:\\tmp\\smoke',
    )
  })

  test('RL-3 无 override → %APPDATA%\\Poietica', () => {
    expect(resolveDataRoot({ appDataDir: 'C:\\Users\\a\\AppData\\Roaming', override: null })).toBe(
      'C:\\Users\\a\\AppData\\Roaming\\Poietica',
    )
  })

  test('RL-3 相对路径 override 抛错', () => {
    expect(() => resolveDataRoot({ appDataDir: 'C:\\Users\\a\\AppData\\Roaming', override: 'tmp' })).toThrow(
      '--poietica-data-root 必须是绝对路径：tmp',
    )
  })
})
