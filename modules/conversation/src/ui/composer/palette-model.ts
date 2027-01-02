export interface PaletteSlashAction {
  readonly fill: string
  readonly submit: boolean
  readonly tab: string
}

export interface PaletteRow {
  readonly id: string
  readonly icon?: 'Paperclip' | 'Dartboard' | 'Siren' | 'Zap' | 'Plug' | 'Circle' | 'SquarePen' | 'MessageSquareText'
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
