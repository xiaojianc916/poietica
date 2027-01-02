import path from 'node:path'
import type {
  NetworkVerdict,
  PolicyAction,
  PolicyContext,
  PolicyDecision,
  PolicyPreset,
  ToolClassification,
} from '../../contract/policy/entities'

const CATEGORIES = new Map<string, ToolClassification>([
  ...['bash', 'shell'].map(
    (name) => [name, { category: 'exec' as const, risk: 'high' as const, checkpoint: true }] as const,
  ),
  ...['eval', 'python'].map(
    (name) => [name, { category: 'code.eval' as const, risk: 'high' as const, checkpoint: true }] as const,
  ),
  ...['edit', 'apply_patch', 'ast_edit', 'write', 'notebook'].map(
    (name) => [name, { category: 'file.write' as const, risk: 'medium' as const, checkpoint: true }] as const,
  ),
  ...['read', 'grep', 'glob', 'find'].map(
    (name) => [name, { category: 'file.read' as const, risk: 'low' as const, checkpoint: false }] as const,
  ),
  ...[
    'fetch',
    'search',
    'browser',
    'web_search',
    'generate_image',
    'browser_tabs',
    'browser_open',
    'browser_navigate',
    'browser_close_tab',
    'browser_snapshot',
    'browser_click',
    'browser_type',
    'browser_press',
    'browser_scroll',
    'browser_eval',
    'browser_wait',
  ].map((name) => [name, { category: 'network' as const, risk: 'medium' as const, checkpoint: false }] as const),
  ['task', { category: 'agent', risk: 'high', checkpoint: false }],
  ...[
    'todo',
    'plan',
    'ask',
    'retain',
    'recall',
    'reflect',
    'learn',
    'manage_skill',
    'wait',
    'goal',
    'think',
    'yield',
    'context_notes',
    'new_context',
    'tts',
  ].map((name) => [name, { category: 'meta' as const, risk: 'low' as const, checkpoint: false }] as const),
  ...['checkpoint', 'rewind'].map(
    (name) => [name, { category: 'file.write' as const, risk: 'medium' as const, checkpoint: true }] as const,
  ),
  ...['computer', 'debug', 'ida', 'github'].map(
    (name) => [name, { category: 'exec' as const, risk: 'high' as const, checkpoint: true }] as const,
  ),
  ...['security_scan', 'lsp'].map(
    (name) => [name, { category: 'file.read' as const, risk: 'low' as const, checkpoint: false }] as const,
  ),
])

const DANGEROUS: readonly { readonly pattern: RegExp; readonly action: PolicyAction; readonly rule: string }[] = [
  {
    pattern:
      /(?:^|[;&|\n]\s*)\s*(?:cmd(?:\.exe)?\s+\/c\s+|powershell(?:\.exe)?\s+-command\s+|pwsh\s+-command\s+)?["']?(?:format(?:\.com)?|diskpart|bcdedit)(?=\s|$)/im,
    action: 'deny',
    rule: 'command.system_destructive',
  },
  { pattern: /\brm\s+-[a-z]*r[a-z]*f|\brmdir\s+\/s|\bdel\s+\/[fsq]/i, action: 'ask', rule: 'command.recursive_delete' },
  { pattern: /\bgit\s+push\s+.*--force|\bgit\s+reset\s+--hard\b/i, action: 'ask', rule: 'command.git_destructive' },
  { pattern: /\breg\s+delete\b|\bshutdown\b|\breboot\b/i, action: 'deny', rule: 'command.system_mutation' },
  { pattern: /\b(curl|wget)\b[^|]*\|\s*(sh|bash|power(?:shell)?)/i, action: 'deny', rule: 'command.remote_pipe' },
]

const SAFE_COMMAND =
  /^(ls|dir|pwd|cd|git\s+(status|diff|log|show|branch|rev-parse)|rg|grep|cat|type|Get-Content|Get-ChildItem|where|which)(?=\s|$)/i

// 各 Shell 的命令连接、管道、重定向、命令替换与转义都能借安全前缀带出第二条命令。
// 只放行不含这些语法的单条命令；解析不确定时一律转审批。
const SHELL_CONTROL_SYNTAX = /[\r\n;&|<>\u0060^%]|\$\(|\$\{/

export function isSimpleReadOnlyCommand(command: string): boolean {
  const trimmed = command.trim()
  if (trimmed === '') return false
  return !SHELL_CONTROL_SYNTAX.test(trimmed) && SAFE_COMMAND.test(trimmed)
}

export function classifyTool(name: string): ToolClassification {
  const bare = name.replace(/^mcp__.*/, 'mcp').replace(/^plugin__.*/, 'plugin')
  const held = CATEGORIES.get(bare)
  if (held !== undefined) return held
  if (bare.startsWith('mcp')) return { category: 'mcp', risk: 'high', checkpoint: true }
  if (bare.startsWith('plugin')) return { category: 'plugin', risk: 'high', checkpoint: true }
  return { category: 'unknown', risk: 'high', checkpoint: true }
}

export function evaluatePolicy(preset: PolicyPreset, toolName: string, context: PolicyContext = {}): PolicyDecision {
  return evaluateClassification(preset, classifyTool(toolName), context)
}

export function evaluateClassification(
  preset: PolicyPreset,
  classification: ToolClassification,
  context: PolicyContext = {},
): PolicyDecision {
  const decision = (action: PolicyAction, rule: string, reason: string): PolicyDecision => ({
    action,
    rule,
    reason,
    preset,
    classification,
  })
  if (classification.category === 'meta') return decision('allow', 'meta.always', '元数据工具不改磁盘')
  if (classification.category === 'file.read') return decision('allow', 'file.read', '只读文件访问')
  if (classification.category === 'exec' || classification.category === 'code.eval') {
    return execDecision(preset, context, decision)
  }
  if (classification.category === 'file.write') return writeDecision(preset, context, decision)
  if (classification.category === 'network') return networkDecision(preset, context, decision)
  if (classification.category === 'agent') return agentDecision(decision)
  return otherDecision(preset, decision)
}

function execDecision(
  preset: PolicyPreset,
  context: PolicyContext,
  decision: (action: PolicyAction, rule: string, reason: string) => PolicyDecision,
): PolicyDecision {
  const command = context.command ?? ''
  const dangerous = DANGEROUS.find((entry) => entry.pattern.test(command))
  if (dangerous !== undefined && (dangerous.action === 'deny' || preset !== 'full-access')) {
    return decision(dangerous.action, dangerous.rule, '命中危险命令规则')
  }
  if (preset === 'full-access') return decision('allow', 'preset.full_access', '完全访问只拦系统级破坏')
  if (isSimpleReadOnlyCommand(command)) return decision('allow', 'command.safe', '只读命令')
  return decision('ask', 'command.unknown', '命令不在安全表内')
}

function writeDecision(
  preset: PolicyPreset,
  context: PolicyContext,
  decision: (action: PolicyAction, rule: string, reason: string) => PolicyDecision,
): PolicyDecision {
  if (preset === 'full-access') return decision('allow', 'preset.full_access', '完全访问')
  if (preset === 'ask') return decision('ask', 'preset.ask.write', '询问预设下写入要确认')
  const paths = context.paths ?? []
  if (paths.length === 0) return decision('ask', 'file.write.unknown_scope', '这次写入没有可判定的目标路径')
  const root = context.workspaceRoot
  if (root === undefined) return decision('ask', 'file.write.outside_workspace', '没有工作区根，无法确认写入范围')
  const outside = paths.some((entry) => {
    const relative = path.relative(path.resolve(root), path.resolve(root, entry))
    return relative !== '' && (relative.startsWith('..') || path.isAbsolute(relative))
  })
  if (outside) return decision('ask', 'file.write.outside_workspace', '目标在工作区之外')
  return decision('allow', 'file.write.workspace', '工作树内写入')
}

const NETWORK_HOSTS: Readonly<Record<PolicyPreset, readonly string[]>> = {
  ask: [],
  'auto-edit': [
    '*.github.com',
    'github.com',
    '*.githubusercontent.com',
    '*.npmjs.com',
    'registry.npmjs.org',
    '*.pypi.org',
    'files.pythonhosted.org',
    '*.microsoft.com',
    '*.windowsupdate.com',
  ],
  'full-access': [],
}

export function hostMatches(rule: string, host: string): boolean {
  const target = host.toLowerCase()
  const pattern = rule.toLowerCase().trim()
  if (pattern === '' || target === '') return false
  if (pattern === '*') return true
  if (pattern.startsWith('*.')) {
    const base = pattern.slice(2)
    return target === base || target.endsWith(`.${base}`)
  }
  if (pattern.startsWith('.')) {
    const base = pattern.slice(1)
    return target === base || target.endsWith(`.${base}`)
  }
  return target === pattern
}

export function hostOf(url: string): string | undefined {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    return parsed.hostname === '' ? undefined : parsed.hostname
  } catch {
    return undefined
  }
}

function networkDecision(
  preset: PolicyPreset,
  context: PolicyContext,
  decision: (action: PolicyAction, rule: string, reason: string) => PolicyDecision,
): PolicyDecision {
  const target = context.url
  if (target === undefined || target === '') {
    const action: PolicyAction = preset === 'full-access' ? 'allow' : 'ask'
    const rule = preset === 'full-access' ? 'preset.full_access' : 'preset.network_ask'
    const reason = preset === 'full-access' ? '完全访问' : '网络访问要确认'
    return withNetwork(decision(action, rule, reason), { action, rule, reason })
  }
  const host = hostOf(target)
  if (host === undefined) {
    return withNetwork(decision('ask', 'network.unparsed', '网络目标不是可判定的 http(s) 地址'), {
      action: 'ask',
      rule: 'network.unparsed',
      reason: '网络目标不是可判定的 http(s) 地址',
    })
  }
  const hit = NETWORK_HOSTS[preset].find((rule) => hostMatches(rule, host))
  if (hit !== undefined) {
    return withNetwork(decision('allow', 'network.allowlist', `命中出口白名单：${hit}`), {
      action: 'allow',
      rule: 'network.allowlist',
      reason: `命中出口白名单：${hit}`,
      host,
    })
  }
  const action: PolicyAction = preset === 'full-access' ? 'allow' : 'ask'
  const rule = preset === 'full-access' ? 'preset.full_access' : 'network.not_allowlisted'
  const reason = preset === 'full-access' ? '完全访问' : `目标不在出口白名单内：${host}`
  return withNetwork(decision(action, rule, reason), { action, rule, reason, host })
}

function withNetwork(decision: PolicyDecision, network: NetworkVerdict): PolicyDecision {
  return { ...decision, network }
}

function agentDecision(
  decision: (action: PolicyAction, rule: string, reason: string) => PolicyDecision,
): PolicyDecision {
  return decision('allow', 'agent.delegated', '子代理按它实际调用的工具裁决')
}

function otherDecision(
  preset: PolicyPreset,
  decision: (action: PolicyAction, rule: string, reason: string) => PolicyDecision,
): PolicyDecision {
  return preset === 'full-access'
    ? decision('allow', 'preset.full_access', '完全访问')
    : decision('ask', 'tool.unknown_high_risk', '未知或第三方工具按高风险询问')
}
