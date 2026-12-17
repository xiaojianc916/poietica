import { imagesOfDocument, ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount, Text, View } from 'nsh'
import { TextView } from 'nsh/base'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/* 灯箱分组夹具：工具输出两张截图与正文两张 Markdown 图，点哪组就按哪组在灯箱里翻页。 */

const RED_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGO4Y2ODFTEMpAQAzOQ/wQV7UVEAAAAASUVORK5CYII='
const BLUE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAYAAAAICAIAAABVpBlvAAAAEUlEQVR4nGOwibqDhhgGgxAAfERFYaOupF4AAAAASUVORK5CYII='
const MARKDOWN = `正文两张图：\n\n![红图](data:image/png;base64,${RED_BASE64})\n\n![蓝图](data:image/png;base64,${BLUE_BASE64})`

const SNAPSHOT = {
  epoch: 1,
  seq: 0,
  page: {
    items: [
      {
        kind: 'turn',
        turnId: 'turn-1',
        ordinal: 1,
        state: 'completed',
        origin: { kind: 'user' },
        prompt: '看看截图与正文里的图。',
        steps: [
          {
            stepId: 'step-1',
            state: 'completed',
            frames: [
              {
                kind: 'tool',
                frameId: 'tool-1',
                toolCallId: 'call-1',
                name: 'show_image',
                state: 'done',
                input: { path: 'shot.png' },
                output: {
                  content: [
                    { type: 'image', mimeType: 'image/png', data: RED_BASE64 },
                    { type: 'image', mimeType: 'image/png', data: BLUE_BASE64 },
                  ],
                },
              },
              {
                kind: 'text',
                frameId: 'text-1',
                role: 'assistant',
                text: MARKDOWN,
              },
            ],
          },
        ],
      },
    ],
    interactions: [],
    hasMoreOlder: false,
  },
  submissions: [],
} as const

class FixtureCore {
  on(): () => void {
    return () => undefined
  }

  async request(method: string): Promise<unknown> {
    if (method === 'timeline.subscribe') return SNAPSHOT
    if (method === 'timeline.unsubscribe' || method === 'turns.cancel') return {}
    throw new Error(`fixture core: ${method}`)
  }
}

function FixtureApp() {
  const session = new ThreadSession(new FixtureCore() as unknown as CoreClient, 'lightbox-thread')
  effect(() => {
    void session.start()
    return () => session.dispose()
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1100, height: 800 }} restoreBounds={false}>
      <View style={{ flex: 1 }}>
        <Text testID="parsed-images" style={{ fontSize: 12 }}>
          {`parsed-images=${String(imagesOfDocument(TextView.parse(MARKDOWN)).length)}`}
        </Text>
        <ThreadView session={session} title="图片分组" workspaceName="poietica" error={null} />
      </View>
    </Window>
  )
}

mount(FixtureApp)
