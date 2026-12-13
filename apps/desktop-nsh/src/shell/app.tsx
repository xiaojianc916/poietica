import { effect } from 'nsh'
import { Window } from 'nsh/desktop'
import { AppData } from './data'
import { Home } from './home'
import { Sidebar } from './sidebar'
import { WindowShell } from './window-shell'

export function PoieticaApp() {
  const data = new AppData()

  effect(() => {
    void data.start()
    return () => data.dispose()
  })

  return (
    <Window
      id="main"
      title="Poietica"
      frame="none"
      defaultSize={{ width: 1280, height: 800 }}
      minSize={{ width: 960, height: 600 }}
      restoreBounds={false}
    >
      <WindowShell sidebar={<Sidebar data={data} />} main={<Home data={data} />} />
    </Window>
  )
}
