import { describe, expect, test } from 'bun:test'
import { parseHtmlForm } from '@oh-my-pi/pi-coding-agent/tools/html-form/parse'
import { approvalDetailOf, approvalToolOf } from '../approval'
import { planInteraction, planOutcomeOf } from '../plan'
import { askQuestionsOf, askResultOf, formQuestionsOf, formResultOf } from '../questions'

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

const ASK_FORM_HTML = [
  '<form>',
  '<p>README 已改（旧包名分层表 → 现行 <code>api · ui · core-kernel</code>）。 <code>packages/product-model</code> 怎么处理？ </p>',
  '<fieldset>',
  '<legend>方案</legend>',
  '<label><input type="radio" name="plan" value="dissolve" checked> <b>按计划拆掉</b>: <code>index.ts</code>/<code>controls.ts</code> 并入 <code>modules/conversation</code>（24 处内部 import 改相对路径）；删包与全部登记。验证：refs + typecheck</label>',
  '<label><input type="radio" name="plan" value="keep"> <b>保留，只记录偏离</b>：零代码改动。</label>',
  '<label><input type="radio" name="plan" value="docs-only"> <b>只补计划文档</b>：把漏画的行补上。</label>',
  '</fieldset>',
  '</form>',
].join('')

describe('HTML 表单转问题', () => {
  test('字段带上字段之外的表单题干，选项显示完整标签而不是 value', () => {
    const form = parseHtmlForm(ASK_FORM_HTML)
    const asked = formQuestionsOf(form)

    expect(asked).toHaveLength(1)
    const question = asked[0]!
    expect(question.prompt).toBe('方案')
    expect(question.context).toBe(
      'README 已改（旧包名分层表 → 现行 api · ui · core-kernel）。 packages/product-model 怎么处理？',
    )
    expect(question.options.map((option) => option.id)).toEqual(['dissolve', 'keep', 'docs-only'])
    expect(question.options[0]?.label).toBe(
      '按计划拆掉: index.ts/controls.ts 并入 modules/conversation（24 处内部 import 改相对路径）；删包与全部登记。验证：refs + typecheck',
    )
    expect(question.options[1]?.label).toBe('保留，只记录偏离：零代码改动。')
    expect(question.options[2]?.label).toBe('只补计划文档：把漏画的行补上。')
    expect(question.options[0]?.description).toBeNull()
  })

  test('选中项仍按 value 折回表单数据', () => {
    const form = parseHtmlForm(ASK_FORM_HTML)

    expect(formResultOf(form, { answers: { plan: { selected: ['keep'], custom: null } } })).toEqual({ plan: 'keep' })
    expect(formResultOf(form, { answers: { plan: { selected: [], custom: '自定义方案' } } })).toEqual({
      plan: '自定义方案',
    })
  })

  test('文本字段同样带上字段之前的说明，字段无说明时为空', () => {
    const form = parseHtmlForm(
      '<form><p>先说明背景。</p><label>补充内容<input type="text" name="note"></label><label>另一个字段<input type="text" name="other"></label></form>',
    )
    const asked = formQuestionsOf(form)

    expect(asked.map((question) => ({ prompt: question.prompt, context: question.context }))).toEqual([
      { prompt: '补充内容', context: '先说明背景。' },
      { prompt: '另一个字段', context: '' },
    ])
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
  test('计划提交折成 plan 交互；答复折成批准 / 作废 / 让它改', () => {
    expect(planInteraction({ title: '重构输入层', planFilePath: 'local://input-plan.md', markdown: '# 计划' })).toEqual(
      {
        kind: 'plan',
        title: '重构输入层',
        planFilePath: 'local://input-plan.md',
        planMarkdown: '# 计划',
      },
    )
    expect(planOutcomeOf({ kind: 'plan', decision: 'approve', feedback: null })).toEqual({
      decision: 'approve',
      feedback: null,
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
