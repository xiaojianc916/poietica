/*
 * 窗口位置持久化：restoreBounds 把位置写进 nsh 自己的键值存储，开发宿主不读 dataDir，
 * 那份存储会落在应用 id 目录、脱离统一数据根。这里改用官方的 WindowRef.state().placement
 * 与 Window 的 defaultSize / defaultPosition / defaultMode，位置存在数据根的 window-state.json。
 */

import { mkdir, readFile, writeFile } from 'fs/promises'
import type { Bounds } from 'nsh'
import type { WindowMode, WindowPlacement } from 'nsh/desktop'
import path from 'path'

export interface SavedWindowState {
  readonly mode: WindowMode
  readonly bounds: Bounds
}

const SAVE_DELAY_MS = 400

export function windowStateFileOf(dataRoot: string): string {
  return path.join(dataRoot, 'window-state.json')
}

// nsh 的 TSX 只有 fs/promises，窗口首帧要用保存的几何，所以读取放在模块顶层等待。
export async function readWindowState(file: string): Promise<SavedWindowState | null> {
  const text = await readFile(file, 'utf8').catch(() => null)
  if (text === null) return null
  const parsed: unknown = (() => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return null
    }
  })()
  return savedStateOf(parsed)
}

export function savedStateOf(value: unknown): SavedWindowState | null {
  if (value === null || typeof value !== 'object') return null
  const mode = Reflect.get(value, 'mode')
  const bounds = Reflect.get(value, 'bounds')
  if (!isMode(mode)) return null
  if (bounds === null || typeof bounds !== 'object') return null
  const origin = Reflect.get(bounds, 'origin')
  const size = Reflect.get(bounds, 'size')
  if (origin === null || typeof origin !== 'object' || size === null || typeof size !== 'object') return null
  const x = Reflect.get(origin, 'x')
  const y = Reflect.get(origin, 'y')
  const width = Reflect.get(size, 'width')
  const height = Reflect.get(size, 'height')
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width) || !isFiniteNumber(height)) return null
  return { mode, bounds: { origin: { x, y }, size: { width, height } } }
}

export function createWindowStateWriter(file: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let chain: Promise<void> = Promise.resolve()
  let last = ''
  return {
    save(placement: WindowPlacement): void {
      const text = JSON.stringify({ mode: placement.mode ?? 'normal', bounds: placement.bounds })
      if (text === last) return
      last = text
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        chain = chain.then(() => write(file, text))
      }, SAVE_DELAY_MS)
    },
    dispose(): void {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    },
  }
}

async function write(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text).catch(() => undefined)
}

function isMode(value: unknown): value is WindowMode {
  return value === 'normal' || value === 'maximized' || value === 'fullScreen'
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
