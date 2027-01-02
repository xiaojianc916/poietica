export type TrayMenuItem = { label: string; onSelect: () => void } | { type: 'separator' }

export interface TrayMenuActions {
  showMainWindow: () => void
  quit: () => void
}

export function trayMenuOf(actions: TrayMenuActions): TrayMenuItem[] {
  return [
    { label: '显示主窗口', onSelect: actions.showMainWindow },
    { type: 'separator' },
    { label: '退出 Poietica', onSelect: actions.quit },
  ]
}
