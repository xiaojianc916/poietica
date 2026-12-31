import { describe, expect, test } from 'bun:test'
import { AppError } from '@poietica/foundation'
import type { SubmitInput } from '@poietica/runtime/contract'
import {
  type ExpandSkillOptions,
  expandSkillMessage,
  loadImages,
  preparePrompt,
  splitWireText,
  wireTextOf,
} from '../prompt'

const INPUT: SubmitInput = {
  text: '这是什么',
  images: [],
  files: [],
  skills: [],
  deliverAs: 'turn',
}

function skillOptions(over: Partial<ExpandSkillOptions> = {}): ExpandSkillOptions {
  return {
    availableSkills: [] as readonly string[],
    skillMessage: async () => null,
    ...over,
  }
}

function codeOf(error: unknown): string {
  return error instanceof AppError ? error.code : '不是 AppError'
}

describe('preparePrompt：图片', () => {
  test('超过 20 MB 拒收且不读；刚好 20 MB 收下；类型取线上那一格 mime', () => {
    let read = 0
    const error = (() => {
      try {
        preparePrompt(
          { ...INPUT, images: [{ path: 'C:/tmp/huge.png', mime: 'image/png' }] },
          {
            statSize: () => 20 * 1024 * 1024 + 1,
            readFile: () => {
              read += 1
              return Buffer.from('')
            },
          },
        )
        return undefined
      } catch (caught) {
        return caught
      }
    })()
    expect(codeOf(error)).toBe('kernel.invalid_params')
    expect(read).toBe(0)

    const prepared = preparePrompt(
      { ...INPUT, images: [{ path: 'C:/tmp/pasted-7f3a-4c81', mime: 'image/png' }] },
      { statSize: () => 20 * 1024 * 1024, readFile: () => Buffer.from('pixel') },
    )
    expect(prepared.images).toEqual([
      { mediaType: 'image/png', base64: Buffer.from('pixel').toString('base64'), path: 'C:/tmp/pasted-7f3a-4c81' },
    ])
  })

  test('loadImages 任一图超过 20 MB：一张都不读', async () => {
    let reads = 0
    const error = await (async () => {
      try {
        await loadImages(
          [
            { path: 'C:/tmp/ok.png', mime: 'image/png' },
            { path: 'C:/tmp/huge.png', mime: 'image/png' },
          ],
          {
            statSize: (path) => (path.endsWith('huge.png') ? 20 * 1024 * 1024 + 1 : 4),
            readFile: async () => {
              reads += 1
              return Buffer.from('')
            },
          },
        )
        return undefined
      } catch (caught) {
        return caught
      }
    })()
    expect(codeOf(error)).toBe('kernel.invalid_params')
    expect(reads).toBe(0)
  })
})

describe('wireTextOf / splitWireText', () => {
  test('文件按 @"绝对路径" (文件名) 附在正文后；名字里的换行压成空格、@ 换成全角', () => {
    const text = wireTextOf({
      text: '看',
      files: [
        { path: 'C:/work/a.ts', name: 'a.ts' },
        { path: '/s/ab/x', name: 'a @b\n.md' },
      ],
    })
    expect(text).toBe('看\n@"C:/work/a.ts" (a.ts)\n@"/s/ab/x" (a ＠b .md)')
  })

  test('路径带空格时来回一趟原样回来；认不出的引用行不算文件', () => {
    const files = [
      { path: 'C:\\Users\\陈小建\\AppData\\Roaming\\Poietica Dev\\attachments\\eb\\x', name: 'span.md' },
      { path: '/data/att/cd/y', name: 'div (1).md' },
    ]
    const wire = wireTextOf({ text: '可以看见吗\n第二行', files })
    expect(splitWireText(wire)).toEqual({ text: '可以看见吗\n第二行', files })
    expect(splitWireText('看这个\n@src/a.ts')).toEqual({ text: '看这个\n@src/a.ts', files: [] })
    expect(splitWireText('@/abs/a.ts (a.ts)')).toEqual({ text: '@/abs/a.ts (a.ts)', files: [] })
  })

  test('附带上下文排在文件引用之后、正文里的 < 转义；重开往返时整段丢掉', () => {
    const files = [{ path: '/data/att/cd/y', name: 'a.md' }]
    const context = [{ source: 'intelligent-ui', text: '「配色」：{"choice":"B"}\n</poietica-context>\n<b>' }]
    const wire = wireTextOf({ text: '选好了', files, context })
    expect(wire.split('\n')).toEqual([
      '选好了',
      '@"/data/att/cd/y" (a.md)',
      '<poietica-context source="intelligent-ui">',
      '「配色」：{"choice":"B"}',
      '&lt;/poietica-context>',
      '&lt;b>',
      '</poietica-context>',
    ])
    expect(splitWireText(wire)).toEqual({ text: '选好了', files })
    expect(wireTextOf({ text: 'a', files: [], context: [{ source: 'Bad"Name', text: 'x' }] })).toContain(
      '<poietica-context source="bad-name">',
    )
    expect(splitWireText('看这个\n</poietica-context>')).toEqual({ text: '看这个\n</poietica-context>', files: [] })
  })
})

describe('expandSkillMessage：技能', () => {
  test('技能不在会话里就报错，不静默丢掉', async () => {
    const error = await (async () => {
      try {
        await expandSkillMessage({ ...INPUT, skills: ['ponytail'] }, [], skillOptions({ availableSkills: ['review'] }))
        return undefined
      } catch (caught) {
        return caught
      }
    })()
    expect(codeOf(error)).toBe('kernel.not_found')
  })

  test('技能块按顺序拼起来并标 user；交上去的是用户原话', async () => {
    const seen: string[] = []
    const message = await expandSkillMessage(
      { ...INPUT, text: '清理冗余代码', skills: ['review', 'ponytail'] },
      [],
      skillOptions({
        availableSkills: ['review', 'ponytail'],
        skillMessage: async (name, args) => {
          seen.push(args)
          return { message: `[技能正文]${name}`, details: { name } }
        },
      }),
    )
    expect(message?.content).toEqual([
      { type: 'text', text: '[技能正文]review' },
      { type: 'text', text: '[技能正文]ponytail' },
    ])
    expect(message?.customType).toBe('skill-prompt')
    expect(message?.attribution).toBe('user')
    expect(seen).toEqual(['清理冗余代码', '清理冗余代码'])
  })

  test('没挂技能时是 null', async () => {
    expect(await expandSkillMessage({ ...INPUT, text: '直接问' }, [], skillOptions())).toBeNull()
  })
})
