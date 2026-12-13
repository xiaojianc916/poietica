import { effect, mount, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import { AppData } from '../shell/data'

/*
 * M2 数据链路 spike：真实 Core + threads/models/workspaces 三张表。
 * 验证启动、ready 后整读、模型服务商与线程数量。
 */

function DataSpike() {
  const data = new AppData(`${process.dataDir}\\m2-data`)

  effect(() => {
    void data.start()
    return () => data.dispose()
  })

  return (
    <View style={{ flex: 1, backgroundColor: '#ffffff', padding: 24, gap: 10 }}>
      <Text testID="status" style={{ fontSize: 14 }}>
        {data.status()} {data.version()}
      </Text>
      <Text testID="providers" style={{ fontSize: 12 }}>
        providers: {data.providers().length} / configured{' '}
        {data.providers().filter((provider) => provider.configured).length}
      </Text>
      <Text testID="threads" style={{ fontSize: 12 }}>
        threads: {data.threads().length}
      </Text>
      <Text testID="workspaces" style={{ fontSize: 12 }}>
        workspaces: {data.workspaces().length}
      </Text>
      <Text testID="error" style={{ fontSize: 12 }}>
        {data.error() ?? ''}
      </Text>
    </View>
  )
}

function App() {
  return (
    <Window id="main" title="Data Spike" frame="none" defaultSize={{ width: 900, height: 400 }} restoreBounds={false}>
      <DataSpike />
    </Window>
  )
}

mount(App)
