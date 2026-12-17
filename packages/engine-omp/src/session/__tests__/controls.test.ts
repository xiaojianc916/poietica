import { describe, expect, test } from 'bun:test'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import type { EngineSessionEvent } from '@poietica/runtime-protocol'
import { readSetting } from '../../settings-access'
import { applyPosture } from '../posture'
import { OmpSession, type OmpSessionHost } from '../session'
import { hostOf, SPEC } from './host-fixture'

function sessionOf(over: Partial<OmpSessionHost> = {}): OmpSession {
  return new OmpSession(hostOf(over), { sessionId: 's1', sessionFile: 'f1' })
}

type ControlsEvent = Extract<EngineSessionEvent, { type: 'controls' }>

function controlsOf(session: OmpSession): ControlsEvent[] {
  const seen: ControlsEvent[] = []
  session.subscribe((event) => {
    if (event.type === 'controls') seen.push(event)
  })
  return seen
}

describe('OmpSession 的控件', () => {
  test('控件形状完整：模型、思考、姿态、计划模式、目标、上下文都在', () => {
    expect(sessionOf().controls()).toEqual({
      model: { current: null, choices: [] },
      thinking: { current: null, choices: [] },
      posture: 'ask',
      planMode: false,
      goal: null,
      goalSnapshot: null,
      available: { plan: true, goal: true },
      context: null,
    })
  })

  test('agent 没报名单时退回当前这一条，label 走 host 给的写法（不是 provider/id）', () => {
    const session = new OmpSession(
      hostOf({
        spec: { ...SPEC, model: { provider: 'deepseek', id: 'v4-pro' } },
        modelLabel: () => 'DeepSeek V4 Pro',
      }),
      { sessionId: 's1', sessionFile: 'f1' },
    )
    expect(session.controls().model).toEqual({
      current: { provider: 'deepseek', id: 'v4-pro' },
      choices: [
        { ref: { provider: 'deepseek', id: 'v4-pro' }, label: 'DeepSeek V4 Pro', reasoning: true, images: true },
      ],
    })
  })

  test('候选来自 agent 的清单：label 用模型名（不是 provider/id）', () => {
    const session = sessionOf({
      liveModel: () => ({ provider: 'deepseek', id: 'v4-pro' }),
      modelChoices: () => [
        { ref: { provider: 'deepseek', id: 'v4-pro' }, label: 'DeepSeek V4 Pro', reasoning: true, images: true },
        { ref: { provider: 'deepseek', id: 'v4-flash' }, label: 'DeepSeek V4 Flash', reasoning: true, images: true },
      ],
    })
    expect(session.controls().model.choices.map((c) => c.label)).toEqual(['DeepSeek V4 Pro', 'DeepSeek V4 Flash'])
  })

  test('当前模型不在候选清单里时补一条在最前（会话自己挑的模型也要画得出来）', () => {
    const session = sessionOf({
      liveModel: () => ({ provider: 'custom', id: 'local-model' }),
      modelChoices: () => [
        { ref: { provider: 'deepseek', id: 'v4-pro' }, label: 'DeepSeek V4 Pro', reasoning: true, images: true },
      ],
      modelLabel: () => '本地模型',
    })
    expect(session.controls().model.choices).toEqual([
      { ref: { provider: 'custom', id: 'local-model' }, label: '本地模型', reasoning: true, images: true },
      { ref: { provider: 'deepseek', id: 'v4-pro' }, label: 'DeepSeek V4 Pro', reasoning: true, images: true },
    ])
  })

  test('思考档位的候选是该模型自己的梯子，不是写死的四档表', () => {
    const session = new OmpSession(
      hostOf({
        spec: { ...SPEC, thinking: 'high' },
        thinkingChoices: () => ['minimal', 'high', 'max'],
      }),
      { sessionId: 's1', sessionFile: 'f1' },
    )
    expect(session.controls().thinking).toEqual({
      current: 'high',
      choices: [
        { id: 'minimal', label: 'minimal' },
        { id: 'high', label: 'high' },
        { id: 'max', label: 'max' },
      ],
    })
  })

  test('梯子为空（不思考的模型）时候选是空表，不编四档', () => {
    const session = new OmpSession(hostOf({ spec: { ...SPEC, thinking: 'high' } }), {
      sessionId: 's1',
      sessionFile: 'f1',
    })
    expect(session.controls().thinking).toEqual({ current: 'high', choices: [] })
  })

  test('会话没报梯子时退回模型静态梯子与默认档，卡片一开始就画得出思考强度', () => {
    const session = new OmpSession(
      hostOf({
        spec: { ...SPEC, model: { provider: 'deepseek', id: 'v4-pro' }, thinking: null },
        liveThinking: () => null,
        thinkingChoices: () => [],
        thinkingFallback: () => ['low', 'high', 'max'],
        defaultThinking: () => 'high',
      }),
      { sessionId: 's1', sessionFile: 'f1' },
    )
    expect(session.controls().thinking).toEqual({
      current: 'high',
      choices: [
        { id: 'low', label: 'low' },
        { id: 'high', label: 'high' },
        { id: 'max', label: 'max' },
      ],
    })
  })

  test('会话报出的梯子优先于静态回退（两条来源都要认）', () => {
    const session = sessionOf({
      thinkingChoices: () => ['minimal', 'max'],
      thinkingFallback: () => ['low', 'high', 'max'],
      defaultThinking: () => 'high',
    })
    expect(session.controls().thinking.choices).toEqual([
      { id: 'minimal', label: 'minimal' },
      { id: 'max', label: 'max' },
    ])
  })

  test('会话自己选出了模型：控件表报的是它，不是构造时那份 null', () => {
    const session = sessionOf({ liveModel: () => ({ provider: 'deepseek', id: 'chat' }) })
    expect(session.controls().model).toEqual({
      current: { provider: 'deepseek', id: 'chat' },
      choices: [{ ref: { provider: 'deepseek', id: 'chat' }, label: 'deepseek/chat', reasoning: true, images: true }],
    })
  })

  test('会话自己改过档位：控件表报的是会话此刻的档，不是最初要的那一档', () => {
    const session = sessionOf({ spec: { ...SPEC, thinking: 'low' }, liveThinking: () => 'max' })
    expect(session.controls().thinking.current).toBe('max')
  })

  test('会话还没报出模型时退回构造时那一份（两条来源都要认）', () => {
    const session = new OmpSession(
      hostOf({
        spec: { ...SPEC, model: { provider: 'anthropic', id: 'claude-opus-4-5' } },
        liveModel: () => null,
      }),
      { sessionId: 's1', sessionFile: 'f1' },
    )
    expect(session.controls().model.current).toEqual({ provider: 'anthropic', id: 'claude-opus-4-5' })
  })

  test('每一种控件变化都 emit 一次 controls，值也真的改了', async () => {
    const session = sessionOf()
    const seen = controlsOf(session)

    await session.setModel({ provider: 'a', id: 'b' })
    expect(seen.at(-1)?.controls.model.current).toEqual({ provider: 'a', id: 'b' })

    session.setThinking('max')
    expect(seen.at(-1)?.controls.thinking.current).toBe('max')

    session.setPosture('full-access')
    expect(seen.at(-1)?.controls.posture).toBe('full-access')

    await session.setPlanMode(true)
    expect(seen.at(-1)?.controls.planMode).toBe(true)

    await session.setGoal('把测试迁完')
    expect(seen.at(-1)?.controls.goal).toBe('把测试迁完')

    expect(seen).toHaveLength(5)
  })

  test('setPlanMode(false) 先把还在等的计划卡片按 dismiss 兑现', async () => {
    const host = hostOf()
    const session = new OmpSession(host, { sessionId: 's1', sessionFile: 'f1' })
    const asked = host.broker.ask({
      kind: 'plan',
      title: '重构输入层',
      planFilePath: 'local://x-plan.md',
      planMarkdown: '# 计划',
    })
    expect(session.interactions()).toHaveLength(1)

    await session.setPlanMode(false)

    expect(await asked).toEqual({ kind: 'dismiss' })
    expect(session.interactions()).toHaveLength(0)
  })

  test('setModel 真的下发到会话，不是只改本地那一格', async () => {
    const applied: { provider: string; id: string }[] = []
    const session = sessionOf({
      setModelOnSession: async (model) => {
        applied.push(model)
      },
    })
    await session.setModel({ provider: 'deepseek', id: 'v4-flash' })
    expect(applied).toEqual([{ provider: 'deepseek', id: 'v4-flash' }])
  })

  test('setThinking 真的下发到会话，不是只改本地那一格', () => {
    const applied: string[] = []
    const session = sessionOf({
      setThinkingOnSession: (level) => {
        applied.push(level)
      },
    })
    session.setThinking('max')
    expect(applied).toEqual(['max'])
  })

  test('姿态的写入落在会话设置上，且映射到 omp 的 approvalMode', () => {
    const settings = Settings.isolated()
    const session = sessionOf({ setApprovalMode: (posture) => applyPosture(settings, posture) })
    session.setPosture('auto-edit')
    expect(readSetting(settings, 'tools.approvalMode')).toBe('write')
    expect(session.controls().posture).toBe('auto-edit')
  })
})

describe('一轮的终局在控件上是空闲', () => {
  test('submit 之后是 running，agent_end 收轮之后回到 idle', async () => {
    const session = sessionOf()
    await session.submit({ text: '你好', images: [], files: [], skills: [], deliverAs: 'turn' })
    expect(session.state()).toBe('running')
    session.finishTurn()
    expect(session.state()).toBe('idle')
  })
})
