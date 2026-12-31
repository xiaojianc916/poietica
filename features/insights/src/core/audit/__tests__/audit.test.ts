import { describe, expect, test } from 'bun:test'
import { createCoreHarness } from '@poietica/core-kernel/testing'
import { journalModule } from '@poietica/feature-conversation/core'
import { JournalServiceToken } from '@poietica/feature-conversation/services'
import type { AgentEvent } from '@poietica/runtime/model'
import { fakeClock } from '@poietica/testing/core'
import { createFakeEngine } from '@poietica/testing/runtime'
import { auditContract } from '../../../contract/audit'
import audit from '../index'

const AT = '2026-11-15T10:00:00.000Z'

function decided(patch: Partial<Extract<AgentEvent, { type: 'policy.decided' }>> = {}): AgentEvent {
  return {
    type: 'policy.decided',
    schema: 1,
    at: AT,
    durability: 'committed',
    toolName: 'bash',
    category: 'exec',
    action: 'ask',
    rule: 'command.unknown',
    reason: '命令不在安全表内',
    preset: 'auto-edit',
    risk: 'high',
    workspaceRoot: 'D:/ws',
    ...patch,
  }
}

function toolNameOf(event: unknown): string | undefined {
  if (event === null || typeof event !== 'object' || !('toolName' in event)) return undefined
  const value = event.toolName
  return typeof value === 'string' ? value : undefined
}

async function harness() {
  const clock = fakeClock()
  const h = await createCoreHarness({ modules: [journalModule, audit], engine: createFakeEngine({ clock }), clock })
  const write = (threadId: string, events: readonly AgentEvent[]): void => {
    h.kernel.services.get(JournalServiceToken).append(threadId, 'main', events)
  }
  return { h, write, client: h.client(auditContract) }
}

describe('audit.query', () => {
  test('按类别读 Journal 事实，不另存副本', async () => {
    const { h, write, client } = await harness()
    const event = decided()
    write('t1', [event])

    const all = await client.call('audit.query', { threadId: 't1' })
    expect(all.entries).toHaveLength(1)
    expect(all.entries[0]).toMatchObject({ type: 'policy.decided', at: AT, threadId: 't1', event })

    const approvals = await client.call('audit.query', { threadId: 't1', kinds: ['approval'] })
    expect(approvals.entries).toEqual([])

    const exported = await client.call('audit.export', { threadId: 't1' })
    expect(exported.count).toBe(1)
    expect(JSON.parse(exported.json)).toMatchObject({ threadId: 't1', entries: [{ type: 'policy.decided' }] })
    await h.dispose()
  })

  test('不给 threadId 就是跨线程：两条线程的裁决一起回来', async () => {
    const { h, write, client } = await harness()
    write('t1', [decided()])
    write('t2', [decided({ toolName: 'apply_patch', category: 'file.write', risk: 'medium' })])

    const all = await client.call('audit.query', {})
    expect(all.entries).toHaveLength(2)
    expect(new Set(all.entries.map((entry) => entry.threadId))).toEqual(new Set(['t1', 't2']))

    const scoped = await client.call('audit.query', { threadId: 't2' })
    expect(scoped.entries).toHaveLength(1)
    expect(scoped.entries[0]?.threadId).toBe('t2')
    await h.dispose()
  })

  test('按工具筛：只留这一把工具的裁决，别的类别不会被一并带出来', async () => {
    const { h, write, client } = await harness()
    write('t1', [
      decided(),
      decided({ toolName: 'apply_patch', category: 'file.write', risk: 'medium' }),
      {
        type: 'checkpoint.created',
        schema: 1,
        at: AT,
        durability: 'committed',
        checkpointId: 'c1',
        workspaceRoot: 'D:/ws',
        reason: 'turn_start',
      },
    ])

    const bash = await client.call('audit.query', { tool: 'bash' })
    expect(bash.entries.map((entry) => entry.type)).toEqual(['policy.decided'])
    expect(toolNameOf(bash.entries[0]?.event)).toBe('bash')
    await h.dispose()
  })

  test('按风险等级与工作区筛', async () => {
    const { h, write, client } = await harness()
    write('t1', [
      decided(),
      decided({ toolName: 'read', category: 'file.read', risk: 'low' }),
      decided({ toolName: 'write', category: 'file.write', risk: 'medium', workspaceRoot: 'D:/other' }),
    ])

    const high = await client.call('audit.query', { risk: 'high' })
    expect(high.entries).toHaveLength(1)
    expect(toolNameOf(high.entries[0]?.event)).toBe('bash')

    const elsewhere = await client.call('audit.query', { workspaceRoot: 'D:/other' })
    expect(elsewhere.entries).toHaveLength(1)
    expect(toolNameOf(elsewhere.entries[0]?.event)).toBe('write')
    await h.dispose()
  })
})
