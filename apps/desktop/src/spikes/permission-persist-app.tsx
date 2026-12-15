import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import { AppData } from '../app-data'

/* 批准方式持久化夹具：真实 AppData + 真实 Core；选一档 → 看意图信号与草稿表 → 重新读草稿仍是这一档。 */
function PermissionPersistApp() {
  const data = new AppData(`${process.dataDir}\\permission-persist-data`)
  const note = signal('')
  effect(() => {
    void data.start()
    return () => data.dispose()
  })
  return (
    <Window
      id="main"
      title="Permission persist"
      frame="none"
      defaultSize={{ width: 700, height: 300 }}
      restoreBounds={false}
    >
      <View style={{ padding: 16, gap: 8 }}>
        <Text testID="pp-status">{data.status()}</Text>
        <View
          testID="pp-select-yolo"
          role="button"
          onPress={() => void data.selectDraftControl('permission', 'yolo')}
          style={{ width: 180, height: 28, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>选帮我批准</Text>
        </View>
        <View
          testID="pp-select"
          role="button"
          onPress={() => void data.selectDraftControl('permission', 'auto')}
          style={{ width: 180, height: 28, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>选完全访问</Text>
        </View>
        <View
          testID="pp-refresh"
          role="button"
          onPress={() => void data.refreshDraftControls()}
          style={{ width: 180, height: 28, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>重读草稿表</Text>
        </View>
        <Text testID="pp-intent">{`intent:${data.postureIntent() ?? ''}`}</Text>
        <Text testID="pp-current">
          {`current:${data.draftControls().find((control) => control.id === 'permission')?.current ?? ''}`}
        </Text>
        <Text testID="pp-note">{note()}</Text>
      </View>
    </Window>
  )
}

mount(PermissionPersistApp)
