import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { ExtensionFactory, ToolCallEvent } from '@oh-my-pi/pi-coding-agent'
import type { ArpPolicyCheckParams, ArpPolicyDecision, ArpPolicyPreset } from '@poietica/runtime-protocol'

export interface PolicyApprovalRequest {
  readonly tool: string
  readonly detail: string
  readonly rule: string
  readonly reason: string
  readonly risk: 'low' | 'medium' | 'high'
  readonly category: string
}

export interface PolicyApprovalResult {
  readonly approved: boolean
  readonly session: boolean
}

type ToolCallResult = { block: true; reason: string } | undefined

export interface PolicyBridge {
  toolCall(event: ToolCallEvent, ctx: PolicyBridgeContext): Promise<ToolCallResult>
}

export interface PolicyBridgeContext {
  readonly cwd: string
  readonly sessionManager?: unknown
}

declare global {
  var __poieticaPolicyBridge: PolicyBridge | undefined
}

export interface PolicyGate {
  readonly extension: ExtensionFactory
  handle(event: ToolCallEvent, cwd: string): Promise<ToolCallResult>
  preset(): ArpPolicyPreset
  setPreset(preset: ArpPolicyPreset): void
  bindApproval(approval: (request: PolicyApprovalRequest) => Promise<PolicyApprovalResult>): void
  bindSession(identity: PolicySessionIdentity): void
  dispose(): void
}

export interface PolicySessionIdentity {
  readonly sessionId: string
  readonly sessionFile?: string
}

export interface PolicyGateLocation {
  readonly cwd: string
  readonly sessionId?: string
  readonly parentSession?: string
}

export interface CreatePolicyGateOptions {
  readonly sessionKey: string
  readonly preset: ArpPolicyPreset
  readonly cwd?: string
  readonly check: (request: ArpPolicyCheckParams) => Promise<ArpPolicyDecision>
  readonly approvalOf: (tool: string) => 'read' | 'write' | 'exec' | undefined
}

const RESTRICTIVENESS: Record<ArpPolicyPreset, number> = {
  ask: 1,
  'auto-edit': 2,
  'full-access': 3,
}

const gatesByCwd = new Map<string, Set<PolicyGate>>()
const gatesBySession = new Map<string, PolicyGate>()
let lastGate: PolicyGate | undefined

export function policyGateFor(location: PolicyGateLocation): PolicyGate | undefined {
  const own = location.sessionId === undefined ? undefined : gatesBySession.get(location.sessionId)
  if (own !== undefined) return own
  const parent = location.parentSession === undefined ? undefined : gatesBySession.get(location.parentSession)
  if (parent !== undefined) return parent
  const held = gatesByCwd.get(path.resolve(location.cwd))
  if (held === undefined || held.size === 0) return lastGate
  let strictest: PolicyGate | undefined
  for (const gate of held) {
    if (strictest === undefined || RESTRICTIVENESS[gate.preset()] < RESTRICTIVENESS[strictest.preset()]) {
      strictest = gate
    }
  }
  return strictest
}

function readIdentity(read: () => string | undefined): string | undefined {
  try {
    const value = read()
    return typeof value === 'string' && value !== '' ? value : undefined
  } catch {
    return undefined
  }
}

function locationOf(ctx: PolicyBridgeContext): PolicyGateLocation {
  const manager = ctx.sessionManager as
    { getSessionId?(): string; getHeader?(): { parentSession?: string } | undefined } | undefined
  const sessionId = readIdentity(() => manager?.getSessionId?.())
  const parentSession = readIdentity(() => manager?.getHeader?.()?.parentSession)
  return {
    cwd: ctx.cwd,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(parentSession === undefined ? {} : { parentSession }),
  }
}

export function installPolicyBridge(): void {
  globalThis.__poieticaPolicyBridge = {
    async toolCall(event, ctx) {
      const gate = policyGateFor(locationOf(ctx))
      if (gate === undefined) return { block: true, reason: '策略门尚未就绪' }
      return await gate.handle(event, ctx.cwd)
    },
  }
}

const EXTENSION_SOURCE = `export default function (pi) {
  pi.on("tool_call", async (event, ctx) => {
    const bridge = globalThis.__poieticaPolicyBridge;
    if (bridge === undefined) return { block: true, reason: "策略桥不可用" };
    return await bridge.toolCall(event, ctx);
  });
}
`

export function ensurePolicyExtensionFile(dir: string): string {
  const file = path.join(dir, 'poietica-policy.mjs')
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, EXTENSION_SOURCE, 'utf8')
  return file
}

export function createPolicyGate(o: CreatePolicyGateOptions): PolicyGate {
  let preset = o.preset
  let policyEpoch = 0
  let approval: ((request: PolicyApprovalRequest) => Promise<PolicyApprovalResult>) | undefined
  const granted = new Map<string, number>()
  const bound = new Set<string>()

  const decide = async (event: ToolCallEvent, cwd: string): Promise<ArpPolicyDecision> => {
    if (granted.get(event.toolName) === policyEpoch) {
      return {
        action: 'allow',
        rule: 'runtime.session_grant',
        reason: '本会话已放行该工具',
        risk: 'low',
        category: 'meta',
        checkpoint: false,
      }
    }
    try {
      const approvalCategory = o.approvalOf(event.toolName)
      return await o.check({
        sessionKey: o.sessionKey,
        toolName: event.toolName,
        toolCallId: event.toolCallId,
        cwd,
        preset,
        ...(approvalCategory === undefined ? {} : { approval: approvalCategory }),
        input: Object.fromEntries(Object.entries(event.input)),
      })
    } catch (error) {
      return {
        action: 'deny',
        rule: 'policy.unavailable',
        reason: Error.isError(error) ? error.message : String(error),
        risk: 'high',
        category: 'unknown',
        checkpoint: false,
      }
    }
  }

  const ask = async (event: ToolCallEvent, decision: ArpPolicyDecision): Promise<ToolCallResult> => {
    if (approval === undefined) return { block: true, reason: '策略要求审批，但当前没有可用的交互界面' }
    const answer = await approval({
      tool: event.toolName,
      detail: describeToolCall(event),
      rule: decision.rule,
      reason: decision.reason,
      risk: decision.risk,
      category: decision.category,
    })
    if (!answer.approved) return { block: true, reason: `用户拒绝：${decision.reason}（${decision.rule}）` }
    if (answer.session) granted.set(event.toolName, policyEpoch)
    return
  }

  const handle = async (event: ToolCallEvent, cwd: string): Promise<ToolCallResult> => {
    const decision = await decide(event, cwd)
    if (decision.action === 'allow') return
    if (decision.action === 'deny') {
      return { block: true, reason: `策略拒绝：${decision.reason}（${decision.rule}）` }
    }
    return await ask(event, decision)
  }

  const gate: PolicyGate = {
    extension: (pi) => {
      pi.on('tool_call', async (event, ctx) => await handle(event, ctx.cwd))
    },
    handle,
    preset: () => preset,
    setPreset(next) {
      if (next === preset) return
      preset = next
      // 任何姿态变化都作废本会话已发放的授权：收紧时旧授权不得短路新策略，
      // 放宽后重新询问一次的成本远低于误放行。
      policyEpoch += 1
      granted.clear()
    },
    bindApproval(fn) {
      approval = fn
    },
    bindSession(identity) {
      bound.add(identity.sessionId)
      gatesBySession.set(identity.sessionId, gate)
      if (identity.sessionFile !== undefined) {
        bound.add(identity.sessionFile)
        gatesBySession.set(identity.sessionFile, gate)
      }
    },
    dispose() {
      for (const key of bound) {
        if (gatesBySession.get(key) === gate) gatesBySession.delete(key)
      }
      bound.clear()
      if (o.cwd === undefined) return
      const key = path.resolve(o.cwd)
      const held = gatesByCwd.get(key)
      held?.delete(gate)
      if (held?.size === 0) gatesByCwd.delete(key)
      if (lastGate === gate) lastGate = firstGate()
    },
  }
  if (o.cwd !== undefined) {
    const key = path.resolve(o.cwd)
    const held = gatesByCwd.getOrInsertComputed(key, () => new Set<PolicyGate>())
    held.add(gate)
    lastGate = gate
  }
  return gate
}

function firstGate(): PolicyGate | undefined {
  for (const held of gatesByCwd.values()) {
    const found = held.values().next()
    if (!found.done) return found.value
  }
  return undefined
}

function describeToolCall(event: ToolCallEvent): string {
  const input = Object.fromEntries(Object.entries(event.input))
  if (typeof input.command === 'string') return `Command: ${input.command}`
  const pathValue =
    typeof input.path === 'string'
      ? input.path
      : typeof input.filePath === 'string'
        ? input.filePath
        : typeof input.file_path === 'string'
          ? input.file_path
          : undefined
  if (pathValue !== undefined) return `Path: ${pathValue}`
  return JSON.stringify(input).slice(0, 2000)
}
