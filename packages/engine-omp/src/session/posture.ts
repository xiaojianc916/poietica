import type { Posture } from '@poietica/runtime-protocol'
import { overrideSetting, readSetting, type SettingsScope } from '../settings-access'

/**
 * omp 知识 #13：姿态与 tools.approvalMode 的映射（12 页 §5.3），并且按会话生效。omp 用工具的能力等级（read < write < exec）与模式上限比较：
 * ask 不是“每次调用都要批准”，读类工具会自动放行。
 */
export const POSTURE_MODE: Readonly<Record<Posture, string>> = Object.freeze({
  ask: 'always-ask',
  'auto-edit': 'write',
  'full-access': 'yolo',
})

export function applyPosture(scope: SettingsScope, posture: Posture): void {
  overrideSetting(scope, 'tools.approvalMode', POSTURE_MODE[posture])
}

export function delegateApprovalToHost(scope: SettingsScope): void {
  overrideSetting(scope, 'tools.approvalMode', 'yolo')
}

export function grantToolForSession(scope: SettingsScope, tool: string): void {
  const current = readSetting(scope, 'tools.approval')
  const map = current !== null && typeof current === 'object' ? { ...(current as Record<string, unknown>) } : {}
  map[tool] = 'allow'
  overrideSetting(scope, 'tools.approval', map)
}
