import { mount, Scroll, type ScrollRef, signal, Text, View } from 'nsh'
import {
  baseKeymap,
  createRichEditor,
  history,
  insertContent,
  markdown,
  RichEditor,
  Scrollbar,
  starterKeymap,
  starterSchema,
  TextView,
  withMention,
} from 'nsh/base'
import { Window } from 'nsh/desktop'

/*
 * M0/S8–S10 spike：TextView（Markdown/GFM/KaTeX/流式未闭合）、RichEditor（mention 原子节点）、
 * 自绘 Scrollbar、外部文件拖放。只证明能力与可组合性，物料与像素在 M1/M3 对齐。
 */

const DOC = `# 正文标题

中文段落：本地 AI agent 桌面应用，**加粗**、\`行内代码\`、[链接](https://example.com)。

| 模型 | 用途 |
| --- | --- |
| deepseek | 对话 |
| omp | 引擎 |

\`\`\`ts
const answer = 42
\`\`\`

$$E = mc^2$$

> [!NOTE]
> 这是一条提示。

流式未闭合：**正在加粗
`

function ContentSpike() {
  const dropped = signal('no files')
  const editor = createRichEditor({
    schema: withMention(starterSchema()),
    content: '# Composer\n\nAsk ',
    plugins: [history(), starterKeymap(), baseKeymap(), markdown()],
  })
  editor.run(insertContent({ type: 'mention', attrs: { id: 'poietica', label: 'poietica' } }))

  let scrollRef: ScrollRef | undefined
  const scrollSignal = signal<ScrollRef | null>(null)

  return (
    <View style={{ flex: 1, backgroundColor: '#ffffff', padding: 24, gap: 16 }}>
      <View style={{ height: 120, borderWidth: 1, borderColor: '#e0e0e0', borderRadius: 8, overflow: 'hidden' }}>
        <View style={{ padding: 12 }}>
          <RichEditor testID="rich-editor" editor={editor} style={{ minHeight: 80 }} />
        </View>
      </View>

      <View
        testID="drop-zone"
        onFileDrop={(event) => dropped.set(event.uris.join(' | '))}
        style={{
          height: 48,
          borderWidth: 1,
          borderColor: '#d0d0d0',
          borderStyle: 'dashed',
          borderRadius: 8,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text testID="drop-label" style={{ fontSize: 12, color: '#6b6b6b' }}>
          {dropped()}
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 16, flex: 1, minHeight: 0 }}>
        <View style={{ width: 320, height: 220, position: 'relative' }}>
          <Scroll ref={(ref) => scrollSignal.set(ref)} scrollbar={false} style={{ flex: 1 }}>
            <View style={{ gap: 8, padding: 8 }}>
              <Each of={Array.from({ length: 40 }, (_, index) => index)} key={(index) => String(index)}>
                {(index) => (
                  <Text style={{ fontSize: 12, color: '#1d1d1d' }}>第 {index() + 1} 行 · scrollbar spike</Text>
                )}
              </Each>
            </View>
          </Scroll>
          <Scrollbar
            scroll={scrollSignal() ?? scrollRef}
            mode="always"
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 5 }}
            thumbClass="bg-[#d4d4d4]"
            thumbStyle={{ borderRadius: 999 }}
          />
        </View>

        <View style={{ flex: 1, minWidth: 0, height: 220 }}>
          <Scroll style={{ flex: 1 }} scrollbar={false}>
            <TextView
              testID="text-view"
              markdown={DOC}
              options={{ streaming: true }}
              selectable
              styles={{ root: { fontSize: 14, lineHeight: 23 } }}
            />
          </Scroll>
        </View>
      </View>
    </View>
  )
}

function App() {
  return (
    <Window
      id="main"
      title="Content Spike"
      frame="none"
      defaultSize={{ width: 1100, height: 800 }}
      restoreBounds={false}
    >
      <ContentSpike />
    </Window>
  )
}

mount(App)
