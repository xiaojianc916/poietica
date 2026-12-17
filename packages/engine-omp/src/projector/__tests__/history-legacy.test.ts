import { describe, expect, test } from 'bun:test'
import { type OmpMessage, projectHistoryPage } from '../history'
import { sha256Hex } from '../media'
import { assistant, assistantTexts, prompts, T0, toolCall, toolResult, user } from './fixtures/history'

describe('历史分页（legacy transcript-mirror.test.ts 的窗口语义）', () => {
  test('手上就是全部时如实说没有更早的', () => {
    const page = projectHistoryPage([user('hi', 0)], null)
    expect(page.items).toHaveLength(1)
    expect(page.hasMoreOlder).toBe(false)
  })

  test('没被碰过的会话给一页合法的空页', () => {
    const page = projectHistoryPage([], null)
    expect(page.items).toEqual([])
    expect(page.attachments).toEqual([])
    expect(page.hasMoreOlder).toBe(false)
  })

  test('窗口开在最新那几轮上：最新一轮一定在，并如实说还有更早的', () => {
    const messages = [
      user('一', 0),
      assistant('a', 1),
      user('二', 10),
      assistant('b', 11),
      user('三', 20),
      assistant('c', 21),
      user('四', 30),
      assistant('d', 31),
    ]
    const page = projectHistoryPage(messages, null, { pageSize: 2 })
    expect(prompts(page)).toEqual(['三', '四'])
    expect(page.hasMoreOlder).toBe(true)
  })

  test('翻页回到的轮严格更早，且到最老那一页就停', () => {
    const messages = [
      user('一', 0),
      assistant('a', 1),
      user('二', 10),
      assistant('b', 11),
      user('三', 20),
      assistant('c', 21),
    ]
    const first = projectHistoryPage(messages, null, { pageSize: 2 })
    const oldest = first.items.find((item) => item.kind === 'turn')
    expect(oldest?.kind === 'turn' && oldest.ordinal).toBe(2)

    const earlier = projectHistoryPage(messages, 't2', { pageSize: 2 })
    expect(prompts(earlier)).toEqual(['一'])
    for (const item of earlier.items) {
      if (item.kind === 'turn') expect(item.ordinal).toBeLessThan(2)
    }
    expect(earlier.hasMoreOlder).toBe(false)
  })

  test('认不出的游标给空页，而不是原地不动的非空页', () => {
    const page = projectHistoryPage([user('一', 0), assistant('a', 1)], 'nope')
    expect(page.items).toEqual([])
    expect(page.hasMoreOlder).toBe(false)
  })

  test('只带上开出来的那几轮引用的附件（没被引用的不入页）', () => {
    const messages = [
      {
        role: 'user',
        timestamp: T0,
        content: [
          { type: 'text', text: '第一轮带图' },
          { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        ],
      },
      assistant('看到了', 10),
      user('第二轮', 20),
      assistant('答', 30),
    ]
    const newest = projectHistoryPage(messages, null, { pageSize: 1 })
    expect(prompts(newest)).toEqual(['第二轮'])
    expect(newest.attachments).toEqual([])

    const older = projectHistoryPage(messages, 't2')
    expect(prompts(older)).toEqual(['第一轮带图'])
    expect(older.attachments).toHaveLength(1)
    expect(older.attachments[0]?.mediaType).toBe('image/png')
  })
})

describe('历史里的图片（legacy history-images.test.ts）', () => {
  test('图片块变成一条能画的附件，裸 base64 拼成 data URL 而不是原样交出去', () => {
    const page = projectHistoryPage(
      [
        {
          role: 'user',
          timestamp: T0,
          content: [
            { type: 'text', text: '看图' },
            { type: 'image', data: 'AAAA', mimeType: 'image/png' },
          ],
        },
        assistant('看到了', 10),
      ],
      null,
    )
    expect(page.attachments).toHaveLength(1)
    expect(page.attachments[0]).toMatchObject({
      mediaType: 'image/png',
      source: { kind: 'blob', sha256: sha256Hex(Buffer.from('AAAA', 'base64')) },
    })
    const second = projectHistoryPage(
      [
        {
          role: 'user',
          timestamp: T0,
          content: [{ type: 'image', data: 'BBBB', mimeType: 'image/jpeg' }],
        },
        {
          role: 'user',
          timestamp: T0 + 5000,
          content: [{ type: 'image', data: 'CCCC', mimeType: 'image/png' }],
        },
      ],
      null,
    )
    const ids = second.attachments.map((attachment) => attachment.attachmentId)
    expect(new Set(ids).size).toBe(2)
  })

  test('时间线里不出现像素：整页序列化后找不到图片的 base64', () => {
    const pixels = 'iVBORw0KGgo'.repeat(200)
    const page = projectHistoryPage(
      [{ role: 'user', timestamp: T0, content: [{ type: 'image', data: pixels, mimeType: 'image/png' }] }],
      null,
    )
    expect(page.attachments).toHaveLength(1)
    expect(JSON.stringify(page)).not.toContain(pixels.slice(0, 64))
  })

  test('mediaRef 收到的是 omp 的图片块本身（实现可以按块对象记住算过的地址）', () => {
    const block = { type: 'image', data: 'FFFF', mimeType: 'image/png' }
    const seen: unknown[] = []
    projectHistoryPage([{ role: 'user', timestamp: T0, content: [block] }], null, {
      mediaRef: (image) => {
        seen.push(image)
        return 'e'.repeat(64)
      },
    })
    expect(seen).toEqual([block])
    expect(seen[0]).toBe(block)
  })

  test('块没声明内容类型时按 png 兜底；空数据的图片块不是一张图', () => {
    const withDefault = projectHistoryPage(
      [{ role: 'user', timestamp: T0, content: [{ type: 'image', data: 'EEEE' }] }],
      null,
    )
    expect(withDefault.attachments[0]?.mediaType).toBe('image/png')

    const empty = projectHistoryPage(
      [{ role: 'user', timestamp: T0, content: [{ type: 'image', data: '', mimeType: 'image/png' }] }],
      null,
    )
    expect(empty.attachments).toEqual([])
  })

  test('图片块不占正文帧：同一格里的文字照常上屏', () => {
    const page = projectHistoryPage(
      [
        {
          role: 'user',
          timestamp: T0,
          content: [
            { type: 'text', text: '看图' },
            { type: 'image', data: 'AAAA', mimeType: 'image/png' },
          ],
        },
        assistant('看到了', 10),
      ],
      null,
    )
    expect(prompts(page)).toEqual(['看图'])
    expect(assistantTexts(page)).toEqual(['看到了'])
  })
})

describe('技能轮（legacy skill-turn.test.ts）', () => {
  const SKILL_BODY = '[IMPORTANT: User invoked the "ponytail" skill; follow its instructions. Full skill below.]'
  const skillMessage = (attribution?: string): OmpMessage => ({
    role: 'custom',
    customType: 'skill-prompt',
    ...(attribution === undefined ? {} : { attribution }),
    display: true,
    content: [{ type: 'text', text: SKILL_BODY }],
    details: { name: 'ponytail', path: 'C:/skills/ponytail/SKILL.md', args: '清理冗余代码', prompt: '清理冗余代码' },
    timestamp: T0,
  })

  test('技能那一轮带着 chip（origin.skillActivations），人的原话落回 prompt', () => {
    const page = projectHistoryPage([skillMessage('user'), assistant('做完了', 10)], null)
    const turn = page.items[0]
    expect(turn?.kind === 'turn' && turn.origin).toEqual({
      kind: 'user',
      skillActivations: [{ skillName: 'ponytail' }],
    })
    expect(prompts(page)).toEqual(['清理冗余代码'])
  })

  test('SKILL.md 的整份正文不上屏，助手那一趟照常画', () => {
    const page = projectHistoryPage([skillMessage('user'), assistant('做完了', 10)], null)
    expect(assistantTexts(page)).toEqual(['做完了'])
    for (const text of assistantTexts(page)) expect(text).not.toContain('User invoked the')
  })

  test('没有 attribution 的技能消息不算「人自己发起的技能轮」，不编 chip', () => {
    const page = projectHistoryPage([skillMessage(), assistant('做完了', 10)], null)
    const turn = page.items[0]
    expect(turn?.kind === 'turn' && turn.origin).toEqual({ kind: 'user' })
  })
})

describe('压缩标记（legacy compaction-events.test.ts）', () => {
  test('压缩那一条铺成一行 marker；第一句人话之前的归第 0 轮', () => {
    const page = projectHistoryPage(
      [{ role: 'compactionSummary', timestamp: T0, summary: '压好了' }, user('问题', 10), assistant('答', 20)],
      null,
    )
    const markers = page.items.filter((item) => item.kind === 'marker')
    expect(markers).toHaveLength(1)
    expect(markers[0]).toMatchObject({ marker: 'compaction', markerId: 'compaction-0-1' })
    expect(prompts(page)).toEqual(['问题'])
    expect(page.items.find((item) => item.kind === 'turn')).toMatchObject({ turnId: 't1' })
  })

  test('第二次压缩另起一行，两次压缩不是一行', () => {
    const page = projectHistoryPage(
      [
        { role: 'compactionSummary', timestamp: T0, summary: '第一次' },
        user('问题', 10),
        assistant('答', 20),
        { role: 'compactionSummary', timestamp: T0 + 30, summary: '第二次' },
        user('又问', 40),
        assistant('再答', 50),
      ],
      null,
    )
    const markers = page.items.filter((item) => item.kind === 'marker')
    expect(markers.map((marker) => marker.markerId)).toEqual(['compaction-0-1', 'compaction-1-1'])
    expect(markers.map((marker) => marker.payload)).toMatchObject([
      { state: 'completed', summary: '第一次' },
      { state: 'completed', summary: '第二次' },
    ])
  })

  test('agent 没给的数字不编：payload 里没有 tokensAfter，也就没有凭空报 0', () => {
    const page = projectHistoryPage([{ role: 'compactionSummary', timestamp: T0, summary: '压好了' }], null)
    const marker = page.items.find((item) => item.kind === 'marker')
    expect(marker?.kind === 'marker' && marker.payload).not.toHaveProperty('tokensBefore')
    expect(marker?.kind === 'marker' && marker.payload).not.toHaveProperty('tokensAfter')
  })

  test('摘要缺席时不编一句空摘要', () => {
    const page = projectHistoryPage([{ role: 'compactionSummary', timestamp: T0 }], null)
    const marker = page.items.find((item) => item.kind === 'marker')
    expect(marker?.kind === 'marker' && marker.payload).not.toHaveProperty('summary')
    expect(marker?.kind === 'marker' && marker.payload).toMatchObject({ state: 'completed' })
  })
})

describe('插话在历史里的形态（legacy interjection-layers.test.ts）', () => {
  test('折进上下文的插话是一句人话，自己开一轮', () => {
    const page = projectHistoryPage([user('第一轮', 0), assistant('答', 10), user('一句followUp', 20)], null)
    expect(prompts(page)).toEqual(['第一轮', '一句followUp'])
    const last = page.items.at(-1)
    expect(last?.kind === 'turn' && last.origin).toMatchObject({ kind: 'user' })
    expect(last?.kind === 'turn' && last.ordinal).toBe(2)
  })

  test('一轮从人话开始到下一句人话为止：模型跑几趟也只是一轮', () => {
    const page = projectHistoryPage(
      [
        user('问题', 0),
        assistant('先看看', 10),
        toolCall('c1', 'read', { path: 'a.ts' }, 20),
        toolResult('c1', '文件内容'),
        assistant('答案是 42', 30),
      ],
      null,
    )
    expect(page.items.filter((item) => item.kind === 'turn')).toHaveLength(1)
  })
})
