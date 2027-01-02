import { describe, expect, test } from 'bun:test'
import { trayMenuOf } from '../tray-menu'

describe('trayMenuOf', () => {
  test('托盘菜单提供显示主窗口与退出应用，分隔线不触发动作', () => {
    const calls: string[] = []
    const items = trayMenuOf({
      showMainWindow: () => calls.push('show'),
      quit: () => calls.push('quit'),
    })

    expect(items).toHaveLength(3)
    const [show, separator, quit] = items
    if (show === undefined || quit === undefined) throw new Error('托盘菜单缺少菜单项')
    expect(show).toMatchObject({ label: '显示主窗口' })
    expect(separator).toEqual({ type: 'separator' })
    expect(quit).toMatchObject({ label: '退出 Poietica' })
    if (!('onSelect' in show) || !('onSelect' in quit)) throw new Error('托盘菜单项缺少 onSelect')

    show.onSelect()
    quit.onSelect()
    expect(calls).toEqual(['show', 'quit'])
  })
})
