import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import { AppData } from '../app-data'

/* 大附件导入夹具：真实 AppData + 真实 Core。2 MB 的 PNG 字节（base64 约 2.7 MB）曾撞 nsh stdin 1 MiB 队列。 */
function AttachLargeApp() {
  const data = new AppData(`${process.dataDir}\\attach-large-data`)
  const outcome = signal('等待')
  effect(() => {
    void data.start()
    return () => data.dispose()
  })
  const go = (): void => {
    outcome.set('进行中')
    const bytes = new Uint8Array(2 * 1024 * 1024)
    bytes[0] = 137
    void data
      .addPastedAttachments('@home', [{ name: 'big.png', mime: 'image/png', data: bytes }], [])
      .then(() => outcome.set(`count:${data.homeAttachments().length}`))
  }
  return (
    <Window id="main" title="Attach large" frame="none" defaultSize={{ width: 700, height: 300 }} restoreBounds={false}>
      <View style={{ padding: 16, gap: 8 }}>
        <Text testID="attach-large-status">{data.status()}</Text>
        <View
          testID="attach-large-go"
          role="button"
          onPress={go}
          style={{ width: 160, height: 28, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>导入大附件</Text>
        </View>
        <Text testID="attach-large-result">{outcome()}</Text>
        <Text testID="attach-large-error">{data.error() ?? ''}</Text>
      </View>
    </Window>
  )
}

mount(AttachLargeApp)
