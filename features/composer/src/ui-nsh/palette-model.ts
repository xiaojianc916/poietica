/*
 * 输入卡面板的行与分组形状：纯类型，不引 nsh，供面板组件与斜杠命令纯模型共用。
 */

export interface PaletteSlashAction {
  readonly fill: string
  readonly submit: boolean
  readonly tab: string
}

export interface PaletteRow {
  readonly id: string
  readonly icon?: 'Paperclip' | 'Goal' | 'Siren' | 'Zap' | 'Plug' | 'Circle' | 'SquarePen' | 'MessageSquareText'
  readonly label: string
  readonly argument?: string
  readonly detail?: string
  readonly hint?: string
  readonly trail?: string
  readonly checked?: boolean
  readonly disabled?: boolean
  readonly slash?: PaletteSlashAction
}

export interface PaletteGroup {
  readonly id: string
  readonly heading: string
  readonly rows: readonly PaletteRow[]
}
