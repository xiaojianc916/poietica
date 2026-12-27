import { describe, expect, test } from 'bun:test'
import { approvalDetailOf, approvalToolOf } from '../approval'
import { planInteraction, planOutcomeOf } from '../plan'
import { askQuestionsOf, askResultOf } from '../questions'

function submitOf(result: ReturnType<typeof askResultOf>) {
  if (result === undefined) throw new Error('应当得到答复，实际是「没答」')
  if (result.kind !== 'submit') throw new Error(`应当得到 submit 答复，实际是 ${result.kind}`)
  return result
}

const UPSTREAM = [
  {
    id: 'q1',
    question: '走哪条路？',
    header: '路线',
    options: [
      { label: '甲路', description: '稳妥' },
      { label: '乙路', preview: '一段富文本预览' },
    ],
    multi: false,
    recommended: 1,
  },
  {
    id: 'q2',
    question: '要不要额外手段？',
    options: [{ label: '要' }, { label: '不要' }],
    multi: true,
  },
]

describe('题组折叠', () => {
  test('认得出的题组折成产品形状，号由这里签发', () => {
    const asked = askQuestionsOf(UPSTREAM)

    expect(asked).toHaveLength(2)
    expect(asked[0]).toMatchObject({
      id: 'q1',
      prompt: '走哪条路？',
      header: '路线',
      multiple: false,
      allowCustom: true,
    })
    expect(asked[0]?.options).toEqual([
      { id: 'o0', label: '甲路', description: '稳妥' },
      { id: 'o1', label: '乙路', description: null },
    ])
    expect(asked[1]).toMatchObject({ id: 'q2', multiple: true })
    expect(asked[1]?.header).toBeUndefined()
  })

  test('认不出的东西如实丢掉，不编一道空题', () => {
    expect(askQuestionsOf([])).toEqual([])
    expect(askQuestionsOf([{ id: 'x' }])).toEqual([])
    expect(askQuestionsOf([{ question: '有题没 id' }])).toHaveLength(1)
    expect(askQuestionsOf([null, 'not an object', 3])).toEqual([])
    expect(askQuestionsOf([{ id: 'q0', question: '选一个', options: [{ label: '甲' }] }])).toHaveLength(1)
  })

  test('认不出的选项被丢掉，号上不留洞', () => {
    const asked = askQuestionsOf([
      {
        id: 'q1',
        question: '题',
        options: [{ description: '没有标签' }, 'not an object', { label: '好' }],
      },
    ])

    expect(asked[0]?.options).toEqual([{ id: 'o0', label: '好', description: null }])
  })
})

describe('答复翻译', () => {
  test('单选题的答复折回上游的标签，而不是我们的号', () => {
    const asked = askQuestionsOf(UPSTREAM)
    const payload = askResultOf(asked, {
      answers: {
        q1: { selected: ['o1'], custom: null },
        q2: { selected: ['o0'], custom: null },
      },
    })

    expect(payload).toEqual({
      kind: 'submit',
      results: [
        {
          id: 'q1',
          question: '走哪条路？',
          options: ['甲路', '乙路'],
          multi: false,
          selectedOptions: ['乙路'],
        },
        {
          id: 'q2',
          question: '要不要额外手段？',
          options: ['要', '不要'],
          multi: true,
          selectedOptions: ['要'],
        },
      ],
    })
  })

  test('自己写的答案与勾选的标签同行', () => {
    const asked = askQuestionsOf(UPSTREAM)
    const payload = askResultOf(asked, {
      answers: {
        q1: { selected: ['o0'], custom: '都不满意' },
        q2: { selected: [], custom: null },
      },
    })

    expect(submitOf(payload).results[0]).toMatchObject({ selectedOptions: ['甲路'], customInput: '都不满意' })
    expect(submitOf(payload).results[1]).toMatchObject({ selectedOptions: [] })
  })

  test('整组备注只出现一次，挂在第一题上', () => {
    const asked = askQuestionsOf(UPSTREAM)
    const payload = askResultOf(asked, {
      answers: { q1: { selected: ['o0'], custom: null }, q2: { selected: [], custom: null } },
      note: '  整体一句话  ',
    })

    expect(submitOf(payload).results[0]?.note).toBe('整体一句话')
    expect(submitOf(payload).results[1]?.note).toBeUndefined()
  })

  test('没答就是 undefined，上游把它读成取消', () => {
    const asked = askQuestionsOf(UPSTREAM)

    expect(askResultOf(asked, { answers: {} })).toBeUndefined()
    expect(askResultOf(asked, null)).toBeUndefined()
    expect(askResultOf(asked, { answers: { q1: { selected: ['o0'], custom: null } } })).toBeUndefined()
    expect(
      askResultOf(asked, {
        answers: { q1: { selected: ['不存在'], custom: null }, q2: { selected: [], custom: null } },
      }),
    ).toBeUndefined()
  })
})

const ASKED = askQuestionsOf([
  { id: 'q0', question: '选一个', options: [{ label: '甲' }, { label: '乙' }], multi: false },
])

describe('答复往返（迁移自 answer-parity）', () => {
  test('每一种答复形状都是这里读得懂的', () => {
    expect(
      submitOf(askResultOf(ASKED, JSON.parse('{"answers":{"q0":{"selected":["o1"],"custom":null}}}'))).results[0],
    ).toMatchObject({
      selectedOptions: ['乙'],
    })
    expect(
      submitOf(askResultOf(ASKED, JSON.parse('{"answers":{"q0":{"selected":["o0","o1"],"custom":null}}}'))).results[0],
    ).toMatchObject({
      selectedOptions: ['甲', '乙'],
    })
    expect(
      submitOf(askResultOf(ASKED, JSON.parse('{"answers":{"q0":{"selected":[],"custom":"都不合适"}}}'))).results[0],
    ).toMatchObject({
      selectedOptions: [],
      customInput: '都不合适',
    })
    expect(
      submitOf(askResultOf(ASKED, JSON.parse('{"answers":{"q0":{"selected":["o0"],"custom":"再加一点"}}}'))).results[0],
    ).toMatchObject({
      selectedOptions: ['甲'],
      customInput: '再加一点',
    })
    expect(
      submitOf(askResultOf(ASKED, JSON.parse('{"answers":{"q0":{"selected":[],"custom":null}}}'))).results[0],
    ).toMatchObject({
      selectedOptions: [],
    })
    expect(
      submitOf(
        askResultOf(ASKED, JSON.parse('{"answers":{"q0":{"selected":["o0"],"custom":null}},"note":"整组一句话"}')),
      ).results[0]?.note,
    ).toBe('整组一句话')
    expect(
      submitOf(askResultOf(ASKED, JSON.parse('{"answers":{"q0":{"selected":["o0"],"custom":null}},"method":"click"}')))
        .results[0]?.id,
    ).toBe('q0')
  })

  test('撤下整组就是空答案表，含义是「没答」', () => {
    expect(askResultOf(ASKED, JSON.parse('{"answers":{}}'))).toBeUndefined()
  })

  test('题里从没给过的选项号被拒绝，不替人猜', () => {
    expect(askResultOf(ASKED, JSON.parse('{"answers":{"q0":{"selected":["o9"],"custom":null}}}'))).toBeUndefined()
  })
})

const APPROVAL_TITLE = ['Allow tool: bash', 'Command: rm -rf build'].join('\n')

describe('授权文案的识别（approve 入口）', () => {
  test('工具名与将要做的事各归各格', () => {
    expect(approvalToolOf(APPROVAL_TITLE)).toBe('bash')
    expect(approvalDetailOf(APPROVAL_TITLE)).toBe('Command: rm -rf build')
  })

  test('认不出工具名就是不认，不编一个', () => {
    expect(approvalToolOf('Allow tool:')).toBeNull()
    expect(approvalToolOf('Allow tool:   ')).toBeNull()
    expect(approvalToolOf('计划待批准：重构输入层')).toBeNull()
  })

  test('没有细节那一行就不印，不编一句', () => {
    expect(approvalDetailOf('Allow tool: read')).toBeNull()
  })
})

describe('计划（12 页 §8.5）', () => {
  test('计划提交折成 plan 交互，正文原样带上', () => {
    expect(planInteraction({ title: '重构输入层', planFilePath: 'local://input-plan.md', markdown: '# 计划' })).toEqual(
      {
        kind: 'plan',
        title: '重构输入层',
        planFilePath: 'local://input-plan.md',
        planMarkdown: '# 计划',
      },
    )
  })

  test('答复折成批准 / 作废 / 让它改', () => {
    expect(planOutcomeOf({ kind: 'plan', decision: 'approve', feedback: null })).toEqual({
      decision: 'approve',
      feedback: null,
    })
    expect(planOutcomeOf({ kind: 'plan', decision: 'reject', feedback: '方向不对' })).toEqual({
      decision: 'reject',
      feedback: '方向不对',
    })
    expect(planOutcomeOf({ kind: 'plan', decision: 'revise', feedback: '  补上回滚方案  ' })).toEqual({
      decision: 'revise',
      feedback: '补上回滚方案',
    })
    expect(planOutcomeOf({ kind: 'plan', decision: 'revise', feedback: '   ' })).toEqual({
      decision: 'reject',
      feedback: null,
    })
    expect(planOutcomeOf({ kind: 'dismiss' })).toEqual({ decision: 'reject', feedback: null })
  })
})
