const ROLE_TEXT: Readonly<Record<string, { readonly name: string; readonly description: string }>> = {
  default: { name: '默认', description: '新对话使用的模型' },
  smol: { name: '快速', description: '简单、要求速度的任务' },
  slow: { name: '深度思考', description: '复杂问题与深度推理' },
  vision: { name: '视觉', description: '对话模型不支持图片时，用它读图' },
  plan: { name: '规划', description: '规划模式下撰写方案' },
  commit: { name: '提交', description: '生成提交信息与变更摘要' },
  tiny: { name: '微型', description: '生成对话标题等后台小任务' },
  memory: { name: '记忆', description: '整理与总结记忆' },
  task: { name: '子任务', description: '子代理执行任务' },
  advisor: { name: '顾问', description: '复核方案、给出第二意见' },
  widget: { name: '任务小组件', description: '撰写后台作业的小组件规格' },
  image: { name: '图像生成', description: '生成图片' },
  web: { name: '联网搜索', description: '搜索网页' },
  speech: { name: '语音合成', description: '朗读文本' },
  dictation: { name: '语音转写', description: '把语音转成文字' },
  judge: { name: '评判', description: '是非、分类等结构化判断' },
}

export function roleTextOf(
  role: string,
  builtinName: boolean,
): { readonly name: string | null; readonly description: string | null } {
  const text = Object.hasOwn(ROLE_TEXT, role) ? ROLE_TEXT[role] : undefined
  return { name: builtinName ? (text?.name ?? null) : null, description: text?.description ?? null }
}

type Follow =
  { readonly kind: 'role'; readonly role: string; readonly configuredOnly: boolean } | { readonly kind: 'conversation' }

const ROLE_FOLLOWS: Readonly<Record<string, Follow>> = {
  smol: { kind: 'role', role: 'default', configuredOnly: true },
  slow: { kind: 'role', role: 'default', configuredOnly: true },
  vision: { kind: 'role', role: 'default', configuredOnly: false },
  commit: { kind: 'role', role: 'smol', configuredOnly: false },
  tiny: { kind: 'role', role: 'smol', configuredOnly: false },
  memory: { kind: 'role', role: 'tiny', configuredOnly: false },
  advisor: { kind: 'role', role: 'slow', configuredOnly: true },
  widget: { kind: 'role', role: 'smol', configuredOnly: false },
  plan: { kind: 'conversation' },
  task: { kind: 'conversation' },
}

export type RoleFallback =
  | { readonly kind: 'role'; readonly role: string }
  | { readonly kind: 'conversation' }
  | { readonly kind: 'auto'; readonly model: string | null }

export function roleFallbackOf(
  role: string,
  isConfigured: (role: string) => boolean,
  autoPick: () => string | null,
): RoleFallback {
  const follow = Object.hasOwn(ROLE_FOLLOWS, role) ? ROLE_FOLLOWS[role] : undefined
  if (follow?.kind === 'conversation') return { kind: 'conversation' }
  if (follow !== undefined && (!follow.configuredOnly || isConfigured(follow.role))) {
    return { kind: 'role', role: follow.role }
  }
  return { kind: 'auto', model: autoPick() }
}
