import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { emptyHostState, type HostState, HostStateFile } from '../host-state'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'poietica-host-state-'))
  roots.push(dir)
  return dir
}

function recordingLog(): {
  log: { warn(message: string, data?: unknown): void; error(message: string, data?: unknown): void }
  records: { level: string; message: string }[]
} {
  const records: { level: string; message: string }[] = []
  const push = (level: string) => (message: string) => {
    records.push({ level, message })
  }
  return { log: { warn: push('warn'), error: push('error') }, records }
}

const NOW = Date.UTC(2026, 0, 2, 3, 4, 5, 678)
const BACKUP = path.join('host.json.corrupt-2026-01-02T03-04-05-678Z')

function backupPathOf(file: string): string {
  return path.join(path.dirname(file), BACKUP)
}

describe('HostStateFile', () => {
  test('文件不存在 → 默认状态可写；保存后重启读回', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'host.json')
    const first = new HostStateFile({ file, log: recordingLog().log, now: () => NOW })
    const initial = await first.load()
    expect(first.writable).toBe(true)
    expect(initial.uiState).toEqual({})
    const drafts = { thread1: '未发送草稿' }
    const next: HostState = {
      ...initial,
      prefs: { ...initial.prefs, theme: 'dark' },
      uiState: { 'conversation.drafts': drafts },
      keymap: { 'workspaces.deliver': 'Ctrl+Shift+D' },
    }
    await first.save(next)

    const second = new HostStateFile({ file, log: recordingLog().log, now: () => NOW })
    const loaded = await second.load()
    expect(second.writable).toBe(true)
    expect(loaded.prefs.theme).toBe('dark')
    expect(loaded.uiState['conversation.drafts']).toEqual(drafts)
    expect(loaded.keymap['workspaces.deliver']).toBe('Ctrl+Shift+D')
  })

  test('损坏的 host.json → 原文件隔离为 .corrupt-*，随后保存不覆盖备份', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'host.json')
    const corrupt = '{"prefs":{"theme":"dark"},"uiState":{"conversation.drafts":{"t1":"可恢复草稿"}},'
    writeFileSync(file, corrupt)
    const { log, records } = recordingLog()
    const store = new HostStateFile({ file, log, now: () => NOW })
    const state = await store.load()
    expect(store.writable).toBe(true)
    expect(state.uiState).toEqual({})
    expect(readFileSync(backupPathOf(file), 'utf8')).toBe(corrupt)
    expect(records.some((record) => record.message === 'host state quarantined')).toBe(true)

    await store.save({
      ...state,
      prefs: { ...state.prefs, theme: 'dark' },
      uiState: { 'conversation.drafts': { t2: '新草稿' } },
    })
    expect(JSON.parse(readFileSync(file, 'utf8')).uiState['conversation.drafts']).toEqual({ t2: '新草稿' })
    expect(readFileSync(backupPathOf(file), 'utf8')).toBe(corrupt)
  })

  test('schema 校验失败（非法偏好值 / 根节点非对象）→ 隔离原文件并以默认状态启动', async () => {
    for (const original of ['{"prefs":{"theme":"neon"}}', '["not","an","object"]']) {
      const dir = tempDir()
      const file = path.join(dir, 'host.json')
      writeFileSync(file, original)
      const store = new HostStateFile({ file, log: recordingLog().log, now: () => NOW })
      const state = await store.load()
      expect(store.writable).toBe(true)
      expect(state.prefs.theme).toBe('system')
      expect(readFileSync(backupPathOf(file), 'utf8')).toBe(original)
    }
  })

  test('隔离失败 → 进入保护态，后续保存不触碰原文件也不产生临时文件', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'host.json')
    const corrupt = '{"uiState":{"conversation.drafts":{"t1":"草稿"}},'
    writeFileSync(file, corrupt)
    mkdirSync(backupPathOf(file), { recursive: true })
    const { log, records } = recordingLog()
    const store = new HostStateFile({ file, log, now: () => NOW })
    const state = await store.load()
    expect(store.writable).toBe(false)
    expect(records.some((record) => record.level === 'error' && record.message === 'host state protected')).toBe(true)

    await store.save({
      ...state,
      prefs: { ...state.prefs, theme: 'dark' },
      uiState: { 'conversation.drafts': { t2: 'x' } },
    })
    expect(readFileSync(file, 'utf8')).toBe(corrupt)
    expect(() => readFileSync(`${file}.tmp`, 'utf8')).toThrow()
  })

  test('未知顶层字段、未知偏好字段和未知 uiState 键在保存后保留', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'host.json')
    const original = {
      futureSection: { enabled: true },
      prefs: { theme: 'light', futurePreference: 7 },
      uiState: { 'conversation.drafts': { t1: 'draft' }, 'future.panel': { open: true } },
      keymap: { 'future.command': 'Ctrl+K' },
    }
    writeFileSync(file, JSON.stringify(original, null, 2))
    const store = new HostStateFile({ file, log: recordingLog().log, now: () => NOW })
    const state = await store.load()
    expect(store.writable).toBe(true)
    expect(state.uiState['future.panel']).toEqual({ open: true })
    await store.save({ ...state, prefs: { ...state.prefs, theme: 'dark' } })
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect(saved.futureSection).toEqual({ enabled: true })
    expect(saved.prefs.futurePreference).toBe(7)
    expect(saved.prefs.theme).toBe('dark')
    expect(saved.uiState['future.panel']).toEqual({ open: true })
    expect(saved.uiState['conversation.drafts']).toEqual({ t1: 'draft' })
    expect(saved.keymap['future.command']).toBe('Ctrl+K')
  })

  test('连续保存按顺序落盘，最后一次状态不被较早写入覆盖', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'host.json')
    const store = new HostStateFile({ file, log: recordingLog().log, now: () => NOW })
    const state = await store.load()
    const first = { ...state, uiState: { 'conversation.drafts': { t1: '第一版' } } }
    const second = { ...state, uiState: { 'conversation.drafts': { t1: '第二版' } } }
    await Promise.all([store.save(first), store.save(second)])
    expect(JSON.parse(readFileSync(file, 'utf8')).uiState['conversation.drafts']).toEqual({ t1: '第二版' })
    expect(emptyHostState().keymap).toEqual({})
  })
})
