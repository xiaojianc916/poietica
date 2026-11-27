import type { ModelRef } from '@poietica/runtime-protocol'
import type { ThreadId } from './address'
import type { SessionGoal } from './goal'

export type SessionConfigPurpose = 'model' | 'thought' | 'permission' | 'mode' | 'other'

export interface SessionConfigChoice {
  readonly value: string
  readonly label: string
  readonly detail?: string | undefined
}

export interface SessionConfigControl {
  readonly id: string
  readonly label: string
  readonly detail?: string | undefined
  readonly purpose: SessionConfigPurpose
  readonly appliesOnSubmit?: true
  readonly current: string
  readonly choices: readonly SessionConfigChoice[]
}

export interface SessionConfigReport {
  readonly sessionId: string
  readonly controls: readonly SessionConfigControl[]
  readonly goal: SessionGoal | null
}

export interface SessionConfigPort {
  readonly select: (
    threadId: ThreadId,
    configId: string,
    value: string,
    input?: string,
  ) => Promise<readonly SessionConfigControl[]>
  readonly subscribe: (handler: (report: SessionConfigReport) => void) => () => void
}

/**
 * 模型与思考两格的来源：会话喂 agent 现报的表，自动化的任务草稿喂「到点会用的那一份」。
 * 两格的值一律是 `provider/id` 与档位 id；想表达「跟随设置」的调用方（自动化）在传进来之前就解析成具体值，
 * 屏幕上因此永远只有真名，没有「默认」这种占位字。
 */
export interface ModelThinkingSelection {
  readonly models: readonly { readonly ref: ModelRef; readonly label: string }[]
  readonly model: ModelRef | null
  readonly thinkingLevels: readonly { readonly id: string; readonly label: string }[]
  readonly thinking: string | null
}

export function modelThinkingControlsOf(selection: ModelThinkingSelection): readonly SessionConfigControl[] {
  const modelCurrent = selection.model === null ? '' : `${selection.model.provider}/${selection.model.id}`

  return [
    {
      id: 'model',
      label: '模型',
      purpose: 'model',
      current: modelCurrent,
      choices: selection.models.map((choice) => ({
        value: `${choice.ref.provider}/${choice.ref.id}`,
        label: choice.label,
      })),
    },
    {
      id: 'thought',
      label: '思考',
      purpose: 'thought',
      current: selection.thinking ?? '',
      choices: selection.thinkingLevels.map((level) => ({ value: level.id, label: level.label })),
    },
  ]
}
