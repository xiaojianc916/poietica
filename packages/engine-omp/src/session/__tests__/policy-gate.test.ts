import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ExtensionFactory, ToolCallEvent } from '@oh-my-pi/pi-coding-agent'
import type { ArpPolicyCheckParams, ArpPolicyDecision } from '@poietica/runtime-protocol'
import { createPolicyGate, ensurePolicyExtensionFile, type PolicyApprovalRequest, policyGateFor } from '../policy-gate'

type Handler = (event: ToolCallEvent, ctx: { cwd: string }) => Promise<{ block?: boolean; reason?: string } | undefined>

const BASH = { toolName: 'bash', toolCallId: 'call-1', input: { command: 'ls' } } as ToolCallEvent
const ASK_DECISION: ArpPolicyDecision = {
  action: 'ask',
  rule: 'command.unknown',
  reason: '命令不在安全表内',
  risk: 'high',
  category: 'exec',
  checkpoint: true,
}

function harness(options?: {
  readonly decision?: ArpPolicyDecision
  readonly checkThrows?: boolean
  readonly approved?: boolean
  readonly session?: boolean
  readonly approval?: 'read' | 'write' | 'exec'
}) {
  const requests: ArpPolicyCheckParams[] = []
  const approvals: PolicyApprovalRequest[] = []
  let handler: Handler | undefined
  const gate = createPolicyGate({
    sessionKey: 'thread-1',
    preset: 'ask',
    approvalOf: () => options?.approval,
    check: async (request) => {
      requests.push(request)
      if (options?.checkThrows === true) throw new Error('core offline')
      return (
        options?.decision ?? {
          action: 'allow',
          rule: 'test.allow',
          reason: 'ok',
          risk: 'low',
          category: 'meta',
          checkpoint: false,
        }
      )
    },
  })
  gate.bindApproval(async (request) => {
    approvals.push(request)
    return { approved: options?.approved ?? true, session: options?.session ?? false }
  })
  gate.extension({
    on: (event: string, fn: Handler) => {
      if (event === 'tool_call') handler = fn
    },
  } as unknown as Parameters<ExtensionFactory>[0])
  return { gate, requests, approvals, run: (event: ToolCallEvent = BASH) => handler!(event, { cwd: 'D:/ws' }) }
}

describe('policy gate', () => {
  test('allow 直接放行，并把档位与原始入参交给 Core', async () => {
    const h = harness()
    expect(await h.run()).toBeUndefined()
    expect(h.requests).toHaveLength(1)
    expect(h.requests[0]).toMatchObject({
      sessionKey: 'thread-1',
      toolName: 'bash',
      toolCallId: 'call-1',
      cwd: 'D:/ws',
      preset: 'ask',
      input: { command: 'ls' },
    })
  })

  test('deny 拦下工具，原因里带规则码', async () => {
    const h = harness({
      decision: {
        action: 'deny',
        rule: 'command.system_destructive',
        reason: '命中危险命令规则',
        risk: 'high',
        category: 'exec',
        checkpoint: true,
      },
    })
    const result = await h.run()
    expect(result?.block).toBe(true)
    expect(result?.reason).toContain('命中危险命令规则')
    expect(result?.reason).toContain('command.system_destructive')
  })

  test('ask 批准后放行，审批卡片拿到工具名与具体命令', async () => {
    const h = harness({ decision: ASK_DECISION })
    expect(await h.run()).toBeUndefined()
    expect(h.approvals).toEqual([
      {
        tool: 'bash',
        detail: 'Command: ls',
        rule: 'command.unknown',
        reason: '命令不在安全表内',
        risk: 'high',
        category: 'exec',
      },
    ])
  })

  test('ask 拒绝后拦下', async () => {
    const h = harness({
      decision: ASK_DECISION,
      approved: false,
    })
    const result = await h.run()
    expect(result?.block).toBe(true)
    expect(result?.reason).toContain('命令不在安全表内')
    expect(result?.reason).toContain('command.unknown')
  })

  test('选了本会话放行后，下一次不再问 Core，也不再审批', async () => {
    const h = harness({
      decision: ASK_DECISION,
      session: true,
    })
    expect(await h.run()).toBeUndefined()
    expect(await h.run()).toBeUndefined()
    expect(h.requests).toHaveLength(1)
    expect(h.approvals).toHaveLength(1)
  })

  test('姿态变化后旧的本会话授权失效，重新询问 Core 与用户', async () => {
    const h = harness({ decision: ASK_DECISION, session: true })
    expect(await h.run()).toBeUndefined()
    expect(h.requests).toHaveLength(1)

    h.gate.setPreset('full-access')
    expect(await h.run()).toBeUndefined()
    expect(h.requests).toHaveLength(2)
    expect(h.requests[1]?.preset).toBe('full-access')

    h.gate.setPreset('ask')
    expect(await h.run()).toBeUndefined()
    expect(h.requests).toHaveLength(3)
    expect(h.approvals).toHaveLength(3)
  })

  test('产品工具把自报的能力等级一起交给 Core', async () => {
    const h = harness({ approval: 'write' })
    expect(await h.run()).toBeUndefined()
    expect(h.requests[0]?.approval).toBe('write')
  })

  test('Core 不可用时 fail closed', async () => {
    const h = harness({ checkThrows: true })
    const result = await h.run()
    expect(result?.block).toBe(true)
    expect(result?.reason).toContain('core offline')
    expect(result?.reason).toContain('policy.unavailable')
  })

  test('setPreset 改的是下一次请求的档位', async () => {
    const h = harness()
    h.gate.setPreset('full-access')
    await h.run()
    expect(h.requests[0]?.preset).toBe('full-access')
  })
})

describe('策略门注册表与文件扩展', () => {
  const allow = async (): Promise<ArpPolicyDecision> => ({
    action: 'allow',
    rule: 'test',
    reason: '',
    risk: 'low',
    category: 'meta',
    checkpoint: false,
  })

  test('同 cwd 多条线程各走各的门；认不出的会话才退回最严格的那道', () => {
    const lenient = createPolicyGate({
      sessionKey: 'a',
      preset: 'full-access',
      cwd: 'D:/ws',
      check: allow,
      approvalOf: () => undefined,
    })
    const strict = createPolicyGate({
      sessionKey: 'b',
      preset: 'ask',
      cwd: 'D:/ws',
      check: allow,
      approvalOf: () => undefined,
    })
    lenient.bindSession({ sessionId: 'session-a', sessionFile: 'D:/s/a.jsonl' })
    strict.bindSession({ sessionId: 'session-b', sessionFile: 'D:/s/b.jsonl' })

    expect(policyGateFor({ cwd: 'D:/ws', sessionId: 'session-a' })).toBe(lenient)
    expect(policyGateFor({ cwd: 'D:/ws', sessionId: 'session-b' })).toBe(strict)
    expect(policyGateFor({ cwd: 'D:/sub', parentSession: 'D:/s/a.jsonl' })).toBe(lenient)
    expect(policyGateFor({ cwd: 'D:/ws' })).toBe(strict)
    expect(policyGateFor({ cwd: 'D:/elsewhere' })).toBe(strict)

    lenient.dispose()
    expect(policyGateFor({ cwd: 'D:/ws', sessionId: 'session-a' })).toBe(strict)
    strict.dispose()
  })

  test('文件扩展是稳定的 mjs，加载后经进程内桥转发 tool_call', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'poietica-policy-'))
    const seen: { event: ToolCallEvent; cwd: string }[] = []
    const previous = globalThis.__poieticaPolicyBridge
    globalThis.__poieticaPolicyBridge = {
      toolCall: async (event, ctx) => {
        seen.push({ event, cwd: ctx.cwd })
        return { block: true, reason: '由桥拦下' }
      },
    }
    try {
      const file = ensurePolicyExtensionFile(dir)
      expect(path.basename(file)).toBe('poietica-policy.mjs')
      const loaded = (await import(pathToFileURL(file).href)) as {
        default: (pi: { on: (event: string, fn: Handler) => void }) => void
      }
      const handlers = new Map<string, Handler>()
      loaded.default({ on: (event, fn) => handlers.set(event, fn) })
      const handler = handlers.get('tool_call')
      expect(handler).toBeDefined()
      expect(await handler?.(BASH, { cwd: 'D:/ws' })).toEqual({ block: true, reason: '由桥拦下' })
      expect(seen).toEqual([{ event: BASH, cwd: 'D:/ws' }])
    } finally {
      globalThis.__poieticaPolicyBridge = previous
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
