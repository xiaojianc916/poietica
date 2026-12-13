import { Dock, WindowShell } from '@poietica/workbench/nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 外壳夹具：窗口壳 + 右坞标签条，不连 Core。
 * 侧栏/主区/坞内容都只是色块加一行字，测的是外壳自己的几何、拖拽与开合。
 */

function ShellApp() {
  const panel = signal('files')
  const dockOpen = signal(true)
  const note = signal('idle')

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 800 }} restoreBounds={false}>
      <WindowShell
        dockOpen={dockOpen()}
        dockToggle
        onToggleDock={() => dockOpen.update((open) => !open)}
        onCloseDock={() => {
          dockOpen.set(false)
          note.set('dock closed')
        }}
        sidebar={
          <View testID="fixture-sidebar" style={{ flex: 1, backgroundColor: '#f3f3f3' }}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: '#111111' }}>侧栏内容</Text>
          </View>
        }
        main={
          <View testID="fixture-main" style={{ flex: 1, backgroundColor: '#ffffff' }}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: '#111111' }}>主区内容</Text>
            <View
              testID="fixture-open-dock"
              role="button"
              accessibilityLabel="打开辅助面板"
              onPress={() => {
                dockOpen.set(true)
                note.set('dock opened')
              }}
              style={{ width: 80, height: 24, backgroundColor: '#eeeeee' }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: '#111111' }}>开坞</Text>
            </View>
          </View>
        }
        dock={
          <Dock
            activeId={() => panel()}
            offers={[
              { id: 'files', title: '文件', icon: 'FolderTree' },
              { id: 'review', title: '审查', icon: 'FileDiff' },
            ]}
            tabs={() => [
              { id: 'files', title: '文件', icon: 'FolderTree' },
              { id: 'review', title: '审查', icon: 'FileDiff' },
            ]}
            onClose={(id) => {
              dockOpen.set(false)
              note.set(`closed ${id}`)
            }}
            onOpenOffer={(id) => {
              panel.set(id)
              note.set(`opened ${id}`)
            }}
            onSelect={(id) => {
              panel.set(id)
              note.set(`panel ${id}`)
            }}
          >
            {() => (
              <View testID="fixture-dock-body" style={{ flex: 1 }}>
                <Text testID="fixture-dock-panel" style={{ fontSize: 12, lineHeight: 16, color: '#111111' }}>
                  {`面板 ${panel()}`}
                </Text>
              </View>
            )}
          </Dock>
        }
      />
      <Text testID="fixture-note" style={{ position: 'absolute', top: 0, left: 0, fontSize: 10 }}>
        {note()}
      </Text>
    </Window>
  )
}

mount(ShellApp)
