import { describe, expect, test } from 'bun:test'
import { AGENT_LOADER_TIMINGS, type AgentLoaderEngine, createAgentLoaderEngine } from '../agent-loader-moon'

function advance(engine: AgentLoaderEngine, from: number, to: number, step = 16): number {
  let now = from
  while (now < to) {
    now = Math.min(to, now + step)
    engine.tick(now)
  }
  return now
}

function litFraction(angle: number): number {
  return (1 - Math.cos(angle)) / 2
}

describe('AgentLoader Moon 引擎', () => {
  test('Thinking 沿相位前进且导引环满亮，无自旋', () => {
    const engine = createAgentLoaderEngine('thinking')
    engine.sync('thinking', false, 0)
    const start = engine.view.phaseAngle
    advance(engine, 0, 500)
    expect(engine.view.phaseAngle).not.toBeCloseTo(start, 3)
    expect(engine.view.guideStrength).toBeCloseTo(1, 2)
    expect(engine.view.lightAngle).toBeCloseTo(0, 5)
    expect(engine.view.loaderOpacity).toBe(1)
  })

  test('Working 相位更快且光线方向旋转，脱离 Working 后回到竖直', () => {
    const thinking = createAgentLoaderEngine('thinking')
    thinking.sync('thinking', false, 0)
    advance(thinking, 0, 1000)

    const working = createAgentLoaderEngine('working')
    working.sync('working', false, 0)
    advance(working, 0, 1000)

    const thinkingDelta = (thinking.view.phaseAngle - Math.acos(1 - 2 * 0.27) + Math.PI * 4) % (Math.PI * 2)
    const workingDelta = (working.view.phaseAngle - Math.acos(1 - 2 * 0.27) + Math.PI * 4) % (Math.PI * 2)
    expect(workingDelta).toBeGreaterThan(thinkingDelta)
    expect(Math.abs(working.view.lightAngle)).toBeGreaterThan(0.5)

    const now = 1000
    working.sync('thinking', false, now)
    const end = advance(working, now, now + 1200)
    expect(end).toBeGreaterThan(now)
    expect(Math.abs(working.view.lightAngle - Math.round(working.view.lightAngle / Math.PI) * Math.PI)).toBeLessThan(
      0.02,
    )
  })

  test('Waiting 导引环变暗，相位在月牙到半月间呼吸', () => {
    const engine = createAgentLoaderEngine('waiting')
    engine.sync('waiting', false, 0)
    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    let now = 0
    for (let step = 0; step < 180; step += 1) {
      now += 16
      engine.tick(now)
      const fraction = litFraction(engine.view.phaseAngle)
      min = Math.min(min, fraction)
      max = Math.max(max, fraction)
    }
    expect(engine.view.guideStrength).toBeLessThan(0.8)
    expect(engine.view.guideStrength).toBeGreaterThan(0.55)
    expect(min).toBeLessThan(0.2)
    expect(max).toBeGreaterThan(0.34)
    expect(max).toBeLessThan(0.4)
  })

  test('Done 先淡出加载器再写出对勾，结束后停止逐帧', () => {
    const engine = createAgentLoaderEngine('thinking')
    engine.sync('thinking', false, 0)
    let now = advance(engine, 0, 200)
    engine.sync('done', false, now)
    expect(engine.view.markKind).toBe('tick')

    now = advance(engine, now, 200 + 200)
    expect(engine.view.loaderOpacity).toBeLessThan(0.25)
    expect(engine.view.markOpacity).toBe(1)
    expect(engine.view.markProgress).toBeGreaterThan(0)
    expect(engine.view.markProgress).toBeLessThan(1)

    now = advance(engine, now, 200 + 240)
    expect(engine.view.loaderOpacity).toBe(0)
    expect(engine.view.shakeX).toBe(0)

    now = advance(engine, now, 200 + AGENT_LOADER_TIMINGS.markDelayMs + AGENT_LOADER_TIMINGS.markWriteMs)
    expect(engine.view.markProgress).toBe(1)
    expect(engine.view.markOpacity).toBe(1)
    expect(engine.tick(now + 16)).toBe(false)
  })

  test('Error 交叉写完后横向抖动一次并在结束归零', () => {
    const engine = createAgentLoaderEngine('thinking')
    engine.sync('thinking', false, 0)
    engine.sync('error', false, 100)
    let now = advance(engine, 100, 100 + AGENT_LOADER_TIMINGS.markDelayMs + AGENT_LOADER_TIMINGS.markWriteMs + 40)
    expect(engine.view.markKind).toBe('cross')
    expect(engine.view.markProgress).toBe(1)
    expect(Math.abs(engine.view.shakeX)).toBeGreaterThan(0.5)

    const total =
      AGENT_LOADER_TIMINGS.markDelayMs + AGENT_LOADER_TIMINGS.markWriteMs + AGENT_LOADER_TIMINGS.shakeTotalMs
    now = advance(engine, now, 100 + total)
    expect(engine.view.shakeX).toBe(0)
    expect(engine.view.loaderOpacity).toBe(0)
    expect(engine.tick(now + 16)).toBe(false)
  })

  test('离开 Done 后标记 160ms 淡出、加载器 240ms 返回', () => {
    const engine = createAgentLoaderEngine('done')
    engine.sync('done', false, 0)
    advance(engine, 0, 600)
    expect(engine.view.markOpacity).toBe(1)

    engine.sync('thinking', false, 600)
    let now = advance(engine, 600, 600 + 80)
    expect(engine.view.loaderOpacity).toBeCloseTo(80 / 240, 1)
    expect(engine.view.markOpacity).toBeCloseTo(0.5, 1)

    now = advance(engine, now, 600 + 160)
    expect(engine.view.markOpacity).toBe(0)

    now = advance(engine, now, 600 + 240)
    expect(engine.view.loaderOpacity).toBe(1)
    expect(engine.view.markKind).toBeNull()
    expect(engine.tick(now + 16)).toBe(true)
  })

  test('减弱动态时固定形状、即刻显示标记且不排帧', () => {
    const engine = createAgentLoaderEngine('thinking')
    expect(engine.sync('thinking', true, 0)).toBe(false)
    expect(engine.view.phaseAngle).toBeCloseTo(Math.acos(1 - 2 * 0.27), 5)
    expect(engine.view.lightAngle).toBe(0)
    expect(engine.view.loaderOpacity).toBe(1)
    expect(engine.view.markKind).toBeNull()

    expect(engine.sync('waiting', true, 100)).toBe(false)
    expect(engine.view.guideStrength).toBeCloseTo(0.6, 5)

    expect(engine.sync('done', true, 200)).toBe(false)
    expect(engine.view.loaderOpacity).toBe(0)
    expect(engine.view.markKind).toBe('tick')
    expect(engine.view.markOpacity).toBe(1)
    expect(engine.view.markProgress).toBe(1)

    expect(engine.sync('error', true, 300)).toBe(false)
    expect(engine.view.markKind).toBe('cross')
    expect(engine.view.markOpacity).toBe(1)
    expect(engine.view.shakeX).toBe(0)
    expect(engine.tick(316)).toBe(false)
  })
})
