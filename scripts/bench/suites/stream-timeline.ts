import { TimelineChannel } from '@poietica/feature-conversation/testing'
import type { AgentEvent } from '@poietica/runtime/model'
import { fakeClock } from '@poietica/testing/core'
import type { BenchConfig, Scenario } from '../harness'

const AT = '2026-12-19T00:00:00.000Z'
const DELTA_TEXT = 'token '

function deltaEvent(offset: number): AgentEvent {
  return {
    type: 'item.delta',
    durability: 'ephemeral',
    schema: 1,
    at: AT,
    turnId: 't1',
    stepId: 't1.0',
    frameId: 'f1',
    channel: 'text',
    offset,
    text: DELTA_TEXT,
  }
}

function toolSnapshot(frameId: string, output: string): AgentEvent {
  return {
    type: 'item.started',
    durability: 'committed',
    schema: 1,
    at: AT,
    turnId: 't1',
    stepId: 't1.0',
    itemId: frameId,
    frame: {
      kind: 'tool',
      frameId,
      toolCallId: frameId,
      name: 'bash',
      state: 'running',
      input: { command: 'bun run all' },
      output,
    },
  } as AgentEvent
}

function simpleEvent(index: number): AgentEvent {
  return {
    type: 'item.started',
    durability: 'committed',
    schema: 1,
    at: AT,
    turnId: `t${index % 10}`,
    stepId: `t${index % 10}.0`,
    itemId: `f${index}`,
    frame: { kind: 'text', role: 'assistant', frameId: `f${index}`, text: `步骤 ${index}` },
  } as AgentEvent
}

function sampleOf(config: BenchConfig): number {
  return config.quick ? 3 : 6
}

export function streamTimelineScenarios(config: BenchConfig): Scenario[] {
  const samples = sampleOf(config)

  return [
    {
      suite: 'stream',
      id: 'timeline-delta-stream',
      title: '时间线文本增量合并',
      workload: '每批 16 条连续增量，合批冲刷',
      unit: '事件',
      iterations: config.quick ? 80 : 400,
      warmup: 1,
      samples,
      create() {
        const clock = fakeClock()
        let offset = 0
        const channel = new TimelineChannel(1, () => 2, clock, {
          events: () => undefined,
          reset: () => undefined,
        })
        return {
          run() {
            const batch: AgentEvent[] = []
            for (let index = 0; index < 16; index += 1) {
              batch.push(deltaEvent(offset))
              offset += DELTA_TEXT.length
            }
            channel.push(batch)
            channel.flush()
            return batch.length
          },
          dispose() {
            channel.dispose()
          },
        }
      },
    },
    {
      suite: 'stream',
      id: 'timeline-tool-snapshots',
      title: '运行中工具快照限流',
      workload: '每批 100 条同帧运行快照，100ms 合并窗口',
      unit: '快照',
      iterations: config.quick ? 30 : 120,
      warmup: 1,
      samples,
      create() {
        const clock = fakeClock()
        const channel = new TimelineChannel(1, () => 2, clock, {
          events: () => undefined,
          reset: () => undefined,
        })
        return {
          run() {
            for (let index = 0; index < 100; index += 1) {
              channel.push([toolSnapshot('tool.a', 'x'.repeat(index * 64))])
            }
            channel.flush()
            return 100
          },
          dispose() {
            channel.dispose()
          },
        }
      },
    },
    {
      suite: 'stream',
      id: 'timeline-catch-up',
      title: '时间线环形缓冲补发',
      workload: '2000 批历史事件全量补发',
      unit: '次补发',
      iterations: config.quick ? 5 : 20,
      warmup: 1,
      samples,
      create() {
        const clock = fakeClock()
        const channel = new TimelineChannel(7, () => 8, clock, {
          events: () => undefined,
          reset: () => undefined,
        })
        for (let batch = 0; batch < 2000; batch += 1) {
          channel.push([
            simpleEvent(batch * 4),
            simpleEvent(batch * 4 + 1),
            simpleEvent(batch * 4 + 2),
            simpleEvent(batch * 4 + 3),
          ])
          channel.flush()
        }
        return {
          run() {
            const caught = channel.catchUp(7, 0)
            if (!caught.complete || caught.batches.length !== 2000) {
              throw new Error(`补发结果异常：complete=${String(caught.complete)} batches=${caught.batches.length}`)
            }
            return 1
          },
          dispose() {
            channel.dispose()
          },
        }
      },
    },
  ]
}
