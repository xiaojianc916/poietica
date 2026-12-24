import { describe, expect, test } from 'bun:test'
import {
  UPDATE_ACTION_LABELS,
  UPDATE_INITIAL_STATE,
  type UpdateState,
  updateBannerNotice,
} from '../apps/desktop/src/update-model'

function state(patch: Partial<UpdateState>): UpdateState {
  return { ...UPDATE_INITIAL_STATE, ...patch }
}

describe('更新横幅通知', () => {
  test('发现新版本常驻显示并提供下载与稍后', () => {
    const notice = updateBannerNotice(state({ phase: 'available', kind: 'app', version: '0.7.4', canInstall: true }))
    expect(notice).toEqual({
      version: '0.7.4',
      text: '发现新版本 v0.7.4',
      actions: ['download', 'later'],
      persistent: true,
    })
  })

  test('应用不支持应用内安装时提供打开下载页', () => {
    const notice = updateBannerNotice(state({ phase: 'available', kind: 'app', version: '0.7.4', canInstall: false }))
    expect(notice?.actions).toEqual(['open', 'later'])
  })

  test('点击稍后只隐藏同一版本，换版本仍显示', () => {
    const dismissed = state({
      phase: 'available',
      kind: 'app',
      version: '0.7.4',
      canInstall: true,
      dismissedVersion: '0.7.4',
    })
    expect(updateBannerNotice(dismissed)).toBeNull()
    expect(updateBannerNotice({ ...dismissed, version: '0.7.5', dismissedVersion: '0.7.4' })?.text).toBe(
      '发现新版本 v0.7.5',
    )
  })

  test('下载中显示进度并保持常驻', () => {
    const notice = updateBannerNotice(state({ phase: 'downloading', kind: 'package', version: '0.7.4', progress: 0.4 }))
    expect(notice).toEqual({
      version: '0.7.4',
      text: '正在下载 v0.7.4 · 40%',
      actions: [],
      spinning: true,
      persistent: true,
      progress: 0.4,
    })
    expect(updateBannerNotice(state({ phase: 'downloading', version: '0.7.4', progress: null }))?.text).toBe(
      '正在下载 v0.7.4…',
    )
  })

  test('下载完成后提供重启并安装', () => {
    const notice = updateBannerNotice(state({ phase: 'ready', kind: 'package', version: '0.7.4' }))
    expect(notice).toEqual({
      version: '0.7.4',
      text: '新版本已下载',
      actions: ['install'],
      persistent: true,
    })
    expect(UPDATE_ACTION_LABELS.install).toBe('重启并安装')
  })

  test('手动检查无更新时提示已是最新版本', () => {
    expect(updateBannerNotice(state({ phase: 'idle', latest: true }))).toEqual({
      version: '',
      text: '已是最新版本',
      actions: [],
      tone: 'success',
    })
  })

  test('错误与空闲不显示更新横幅', () => {
    expect(updateBannerNotice(state({ phase: 'error', error: '检查更新失败，请稍后重试' }))).toBeNull()
    expect(updateBannerNotice(state({ phase: 'disabled' }))).toBeNull()
    expect(updateBannerNotice(UPDATE_INITIAL_STATE)).toBeNull()
  })
})
