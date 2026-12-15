import { Composer, type ComposerAttachment } from '@poietica/feature-composer/ui-nsh'
import { mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 附件托盘夹具：真实 Composer，用本地名单代替系统 Picker；验证添加/移除/仅附件发送。 */
function ComposerAttachmentsApp() {
  const items = signal<readonly ComposerAttachment[]>([])
  const sent = signal('无')
  const add = (): void => {
    items.update((held) => [
      ...held,
      { id: 'att-pdf', name: 'notes.pdf', kind: 'file', size: 1024 },
      {
        id: 'att-png',
        name: 'chart.png',
        kind: 'image',
        size: 2048,
        previewData:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      },
    ])
  }
  const remove = (id: string): void => items.update((held) => held.filter((item) => item.id !== id))
  return (
    <Window
      id="main"
      title="Composer attachments"
      frame="none"
      defaultSize={{ width: 820, height: 800 }}
      restoreBounds={false}
    >
      <View style={{ padding: 24, gap: 12 }}>
        <View
          testID="composer-attach-add"
          role="button"
          onPress={add}
          style={{ height: 24, width: 140, backgroundColor: '#e8e8e8ff' }}
        >
          <Text style={{ fontSize: 12 }}>模拟选择附件</Text>
        </View>
        <Composer
          workspaceName="poietica"
          attachments={() => items()}
          onAddAttachments={add}
          onRemoveAttachment={remove}
          onPasteAttachments={(files, tooLarge) => {
            items.update((held) => [
              ...held,
              ...files.map((file, index) => ({
                id: `paste-file-${index}`,
                name: file.name,
                kind: file.mime.startsWith('image/') ? ('image' as const) : ('file' as const),
                size: file.data.length,
              })),
              ...tooLarge.map((name) => ({ id: `too-${name}`, name, kind: 'file' as const })),
            ])
          }}
          onDropFiles={(uris) => {
            items.update((held) => [
              ...held,
              ...uris.map((uri, index) => ({
                id: `drop-${index}`,
                name: decodeURIComponent(uri.split('/').pop() ?? 'file'),
                kind: 'file' as const,
              })),
            ])
          }}
          onSubmit={(text) => {
            sent.set(`已发送:${text}:${String(items().length)}`)
            items.set([])
          }}
        />
        <Text testID="composer-attachments-sent">{sent()}</Text>
      </View>
    </Window>
  )
}

mount(ComposerAttachmentsApp)
