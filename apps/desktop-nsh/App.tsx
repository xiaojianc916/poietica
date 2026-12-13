import { mount } from 'nsh'
import { Window } from 'nsh/desktop'
import { ChromeSpike } from './src/spikes/chrome'

function App() {
  return (
    <Window
      id="main"
      title="Poietica"
      frame="none"
      defaultSize={{ width: 1280, height: 800 }}
      minSize={{ width: 960, height: 600 }}
      restoreBounds={false}
    >
      <ChromeSpike />
    </Window>
  )
}

mount(App)
