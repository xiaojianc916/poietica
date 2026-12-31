import { describe, expect, test } from 'bun:test'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import type { EngineSessionEvent } from '@poietica/runtime/contract'
import { readSetting } from '../../settings-access'
import { applyPosture, grantToolForSession } from '../posture'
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
  test('会话自己选出模型与档位：控件表报会话此刻的值，静态回退只补缺失项', () => {
    const live = sessionOf({
      spec: { ...SPEC, thinking: 'low' },
      liveModel: () => ({ provider: 'deepseek', id: 'chat' }),
      liveThinking: () => 'max',
    })
    expect(live.controls().model.current).toEqual({ provider: 'deepseek', id: 'chat' })
    expect(live.controls().model.choices.map((c) => c.label)).toEqual(['deepseek/chat'])
    expect(live.controls().thinking.current).toBe('max')

    const fallback = new OmpSession(
      hostOf({
        spec: { ...SPEC, model: { provider: 'anthropic', id: 'claude-opus-4-5' }, thinking: null },
        liveModel: () => null,
        liveThinking: () => null,
        thinkingChoices: () => [],
        thinkingFallback: () => ['low', 'high', 'max'],
        defaultThinking: () => 'high',
      }),
      { sessionId: 's1', sessionFile: 'f1' },
    )
    expect(fallback.controls().model.current).toEqual({ provider: 'anthropic', id: 'claude-opus-4-5' })
    expect(fallback.controls().thinking.current).toBe('high')
    expect(fallback.controls().thinking.choices.map((c) => c.id)).toEqual(['low', 'high', 'max'])
  })

  test('每一种控件变化都 emit 一次 controls，值也真的改了', async () => {
    const session = sessionOf()
    const seen = controlsOf(session)

    await session.setModel({ provider: 'a', id: 'b' })
    expect(seen.at(-1)?.controls.model.current).toEqual({ provider: 'a', id: 'b' })

    await session.setThinking('max')
    expect(seen.at(-1)?.controls.thinking.current).toBe('max')

    await session.setPosture('full-access')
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

  test('setModel 与 setThinking 真的下发到会话，不是只改本地那一格', async () => {
    const models: { provider: string; id: string }[] = []
    const levels: string[] = []
    const session = sessionOf({
      setModelOnSession: async (model) => {
        models.push(model)
      },
      setThinkingOnSession: (level) => {
        levels.push(level)
      },
    })
    await session.setModel({ provider: 'deepseek', id: 'v4-flash' })
    await session.setThinking('max')
    expect(models).toEqual([{ provider: 'deepseek', id: 'v4-flash' }])
    expect(levels).toEqual(['max'])
  })

  test('姿态的写入落在会话设置上，且映射到 omp 的 approvalMode', async () => {
    const settings = Settings.isolated()
    const session = sessionOf({ setApprovalMode: (posture) => applyPosture(settings, posture) })
    await session.setPosture('auto-edit')
    expect(readSetting(settings, 'tools.approvalMode')).toBe('write')
    expect(session.controls().posture).toBe('auto-edit')
  })

  test('姿态收紧时不再沿用上一档按会话放行的工具', async () => {
    const settings = Settings.isolated()
    const session = sessionOf({ setApprovalMode: (posture) => applyPosture(settings, posture) })
    grantToolForSession(settings, 'run_command')
    expect(readSetting(settings, 'tools.approval')).toMatchObject({ run_command: 'allow' })

    await session.setPosture('ask')

    const approval = readSetting(settings, 'tools.approval')
    const allowed = approval !== null && typeof approval === 'object' ? Object.keys(approval) : []
    expect(allowed).not.toContain('run_command')
    expect(readSetting(settings, 'tools.approvalMode')).toBe('always-ask')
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
