import { effect, mount, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import { AppData } from '../app-data'

/*
 * M3 端到端自检：真实 Core + 隔离数据根。加项目 → 铸线程 → 提交一句 → 时间线收到行。
 * 数据根里没有已配置服务商时，引擎会报错，但「提交 → 用户气泡 → 错误」这条链路仍是真实事件。
 */

function App() {
  const data = new AppData()
  effect(() => {
    void (async () => {
      await data.start()
      for (let i = 0; i < 100 && data.status() !== 'ready'; i += 1) await new Promise((r) => setTimeout(r, 100))
      await data.core.request('workspaces.add', { path: 'D:/xiaojianc/poietica' })
      await data.refresh()
      await data.startThread('自检发送一句话')
    })()
    return () => data.dispose()
  })

  return (
    <Window id="main" title="Send" frame="none" defaultSize={{ width: 700, height: 300 }} restoreBounds={false}>
      <View style={{ flex: 1, padding: 12, gap: 6 }}>
        <Text testID="status" style={{ fontSize: 12 }}>
          {data.status()} thread={data.activeThreadId() ?? '-'}
        </Text>
        <Text testID="rows" style={{ fontSize: 12 }}>
          rows={data.session()?.rows().length ?? 0} kinds=
          {(data.session()?.rows() ?? []).map((row) => row.kind).join(',')}
        </Text>
        <Text testID="err" style={{ fontSize: 12 }}>
          {data.error() ?? data.session()?.error() ?? ''}
        </Text>
      </View>
    </Window>
  )
}
mount(App)
