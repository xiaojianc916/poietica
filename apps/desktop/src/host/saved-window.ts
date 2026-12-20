/*
 * 启动时读回窗口几何：Window 的 defaultSize / defaultPosition / defaultMode 要在首帧前拿到，
 * 所以读取在模块顶层等待完成（nsh 的 TSX 只有 fs/promises，没有同步读）。
 */

import { dataRootOfEnv } from './data-root'
import { readWindowState, windowStateFileOf } from './window-state'

export const savedWindow = await readWindowState(windowStateFileOf(dataRootOfEnv()))
