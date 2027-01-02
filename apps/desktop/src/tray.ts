import { Application, Tray, Window } from 'nsh/desktop'
import trayIcon from '../assets/icon.png'
import { trayMenuOf } from './host/tray-menu'

function revealMainWindow(): void {
  const main = Window.get('main')
  if (main === null) return
  main.show()
  main.focus()
}

export function hideMainWindow(): void {
  Window.get('main')?.hide()
}

export function installTray(): () => void {
  Tray.set({
    icon: trayIcon,
    tooltip: 'Poietica',
    menu: trayMenuOf({
      showMainWindow: revealMainWindow,
      quit: () => Application.quit(),
    }),
    onClick: revealMainWindow,
  })
  const offReopen = Application.on('reopen', revealMainWindow)
  return () => {
    offReopen()
    Tray.set(null)
  }
}
