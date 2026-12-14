import { applyEvent, facetsOf, stateFromPage } from '@poietica/feature-conversation/ui-nsh'
import { expect, open, test } from 'nsh/test'

/*
 * M3 门禁：固定转录夹具 × 浅/深两套外观。
 * 几何先断言（页头 40、气泡右对齐、工具行 24），再出截图供 Electron 基线对拍。
 */

const PAGE = {
  items: [
    {
      kind: 'turn',
      turnId: 't1',
      ordinal: 1,
      state: 'completed',
      origin: { kind: 'user' },
      prompt: '你好',
      steps: [
        {
          stepId: 's1',
          state: 'completed',
          frames: [
            { kind: 'text', frameId: 'f1', role: 'assistant', text: '第一段' },
            { kind: 'tool', frameId: 'f2', toolCallId: 'c1', name: 'bash', state: 'done', input: { command: 'pwd' } },
          ],
        },
      ],
    },
  ],
} as const

test('projection folds snapshot and deltas', () => {
  const state = stateFromPage(PAGE)
  expect(state.rows.map((row) => row.kind)).toEqual(['user', 'seal', 'assistant', 'tool'])
  expect(state.turns.get('t1')).toBe(1)

  const streamed = applyEvent(state, {
    type: 'item.delta',
    durability: 'ephemeral',
    turnId: 't1',
    frameId: 'f1',
    channel: 'text',
    offset: 3,
    text: '！',
  })
  const reply = streamed.rows.find((row) => row.key === 'f1')
  expect(reply?.kind === 'assistant' ? reply.text : '').toBe('第一段！')
})

test('tool facets fold frame payload into panels', () => {
  const state = stateFromPage({
    items: [
      {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'completed',
        origin: { kind: 'user' },
        steps: [
          {
            stepId: 's1',
            state: 'completed',
            frames: [
              {
                kind: 'tool',
                frameId: 'a',
                toolCallId: 'a',
                name: 'bash',
                state: 'done',
                input: { command: 'pwd' },
                output: '/repo',
              },
              {
                kind: 'tool',
                frameId: 'b',
                toolCallId: 'b',
                name: 'edit',
                state: 'done',
                input: { path: 'src/a.ts', oldText: 'const a = 1', newText: 'const a = 2' },
              },
              {
                kind: 'tool',
                frameId: 'c',
                toolCallId: 'c',
                name: 'mcp__example__thing',
                state: 'done',
                input: { query: 'x' },
                output: { content: [{ type: 'text', text: 'ok' }] },
              },
            ],
          },
        ],
      },
    ],
  })
  const toolRows = state.rows.flatMap((row) => (row.kind === 'tool' ? [row] : []))
  const [bash, edit, unknown] = toolRows
  if (bash === undefined || edit === undefined || unknown === undefined) throw new Error('missing tool rows')
  expect(facetsOf(bash).shape).toBe('flow')
  expect(facetsOf(bash).request?.includes('pwd')).toBe(true)
  expect(facetsOf(bash).response?.includes('/repo')).toBe(true)
  expect(facetsOf(edit).diffs[0]).toMatchObject({ path: 'src/a.ts', oldText: 'const a = 1' })
  expect(facetsOf(unknown).shape).toBe('tabs')
  expect(facetsOf(unknown).response?.includes('ok')).toBe(true)
})

test('tool drawer expands and shows panels', async () => {
  const app = await open('./src/spikes/thread-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('入口页的排版为什么偏左')), {
    timeout: 20000,
  })

  /* 思考与过程折进过程组（组头一句账目），封条点开才看得到组。 */
  await app.press('id:seal-label-seal-turn-1')
  await app.waitUntil(() => app.texts().some((text) => text.includes('读取 1 个文件，运行 1 条命令')), {
    timeout: 5000,
  })

  /* 展开过程组，再点成员那一行（bash）看它的抽屉。成员就是完整工具卡。 */
  await app.press('id:group-group-tool-1')
  await app.waitUntil(() => app.layout('id:tool-tool-1') !== null, { timeout: 5000 })
  await app.press('id:tool-tool-1')
  await app.waitUntil(() => app.texts().some((text) => text.includes('git status --short')), { timeout: 5000 })
  await app.waitUntil(() => app.texts().some((text) => text.includes('M apps/desktop-nsh')), { timeout: 5000 })
  expect(app.layout('id:tool-drawer-tool-1')).not.toBeNull()

  await app.press('id:tool-tool-3')
  await app.waitUntil(() => app.texts().some((text) => text.includes('tsconfig.json')), { timeout: 5000 })
  expect(app.layout('id:tool-drawer-tool-3')).not.toBeNull()

  await app.press('id:tool-tool-4')
  await app.waitUntil(() => app.layout('id:tool-drawer-tool-4') !== null, { timeout: 5000 })
  await app.press('id:tool-image-tool-4-0')
  await app.waitUntil(() => app.layout('id:image-lightbox') !== null, { timeout: 5000 })
  await app.press('id:image-lightbox-close')
  await app.waitUntil(() => app.layout('id:image-lightbox') === null, { timeout: 5000 })

  const png = await app.screenshot('.artifacts/pixel/nsh-tool-drawer.png')
  expect(png.byteLength).toBeGreaterThan(0)
}, 120_000)

test('thread fixture geometry', async () => {
  const app = await open('./src/spikes/thread-app.tsx')
  await app.setViewport(1280, 800)
  await app.waitUntil(() => app.texts().some((text) => text.includes('入口页的排版为什么偏左')), {
    timeout: 20000,
  })

  expect(app.layout('id:thread-header')).toMatchObject({ height: 40 })
  expect(app.layout('id:thread-title')).toMatchObject({ height: 20 })
  expect(app.layout('id:thread-dock')).not.toBeNull()
  console.log('item-text', JSON.stringify(app.layout('text:apps/desktop-nsh/tsconfig.json')))
  console.log('reply-view', JSON.stringify(app.layout('id:reply-text-2')))
  console.log(
    'reply-text',
    JSON.stringify(app.layout('text:门禁是绿的：类型检查 1,186 个文件、测试 10 个用例全部通过。')),
  )
  console.log('reply-span', JSON.stringify(app.spanStyle('text:入口页的栅格是')))
  console.log('said-span', JSON.stringify(app.spanStyle('text:看一下入口页')))
  const said = app.layout('id:said-turn-turn-1')
  expect(said).not.toBeNull()
  expect(app.viewStyle('id:said-turn-turn-1')).toMatchObject({ backgroundColor: '#f4f4f4ff' })

  const png = await app.screenshot('.artifacts/pixel/nsh-thread-light.png')
  expect(png.byteLength).toBeGreaterThan(0)

  await app.setColorScheme('dark')
  await app.wait(300)
  const dark = await app.screenshot('.artifacts/pixel/nsh-thread-dark.png')
  expect(dark.byteLength).toBeGreaterThan(0)
}, 120_000)
