import { ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * M3 像素夹具：一条固定的转录（用户气泡、Markdown 正文、工具行、下一轮），
 * 不走真实 Core —— 基线要与 Electron 的同一份内容逐像素对照，内容必须可重复。
 */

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
        prompt: '看一下入口页的排版为什么偏左，顺便把 tsconfig 的引用补上。',
        clientTurnId: 'client-1',
        durationMs: 4200,
        steps: [
          {
            stepId: 'step-1',
            state: 'completed',
            frames: [
              {
                kind: 'thinking',
                frameId: 'think-1',
                text: '先读布局常量，再核对项目引用。',
              },
              {
                kind: 'tool',
                frameId: 'tool-4',
                toolCallId: 'call-4',
                name: 'show_image',
                state: 'done',
                input: { path: 'shot.png' },
                output: {
                  content: [
                    {
                      type: 'image',
                      mimeType: 'image/png',
                      data: 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAG0lEQVR4nGP4EBDwnxLMMGrAaBiMpoP/wyQMALN+jx97+3E1AAAAAElFTkSuQmCC',
                    },
                  ],
                },
              },
              {
                kind: 'tool',
                frameId: 'tool-1',
                toolCallId: 'call-1',
                name: 'bash',
                state: 'done',
                input: { command: 'git status --short' },
                output: ' M apps/desktop-nsh/src/shell/home.tsx',
              },
              {
                kind: 'tool',
                frameId: 'tool-2',
                toolCallId: 'call-2',
                name: 'read',
                state: 'done',
                input: { file_path: 'apps/desktop-nsh/tsconfig.json' },
                output: '{"extends":"./.nsh/tsconfig.json"}',
              },
              {
                kind: 'tool',
                frameId: 'tool-3',
                toolCallId: 'call-3',
                name: 'edit',
                state: 'done',
                input: {
                  path: 'apps/desktop/tsconfig.json',
                  old_string: '  "references": []',
                  new_string: '  "references": ["../packages/design-system"]',
                },
              },
              {
                kind: 'text',
                frameId: 'text-1',
                role: 'assistant',
                text: '入口页的栅格是 **768pt**，左右各留 `24pt`；偏移来自 `paddingTop` 与 `marginBottom` 的组合。已补上项目引用：\n\n- `apps/desktop-nsh/tsconfig.json`\n- `bun run refs`\n\n```ts\nconst GRID = 768\n```',
              },
            ],
          },
        ],
      },
      {
        kind: 'turn',
        turnId: 'turn-2',
        ordinal: 2,
        state: 'completed',
        origin: { kind: 'user' },
        prompt: '再跑一遍门禁。',
        steps: [
          {
            stepId: 'step-2',
            state: 'completed',
            frames: [
              {
                kind: 'text',
                frameId: 'text-2',
                role: 'assistant',
                text: '门禁是绿的：类型检查 1,186 个文件、测试 10 个用例全部通过。',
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
  const session = new ThreadSession(new FixtureCore() as unknown as CoreClient, 'fixture-thread')

  effect(() => {
    void session.start()
    return () => session.dispose()
  })

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 800 }} restoreBounds={false}>
      <ThreadView session={session} title="入口页排版与项目引用" workspaceName="poietica" error={null} />
    </Window>
  )
}

mount(FixtureApp)
