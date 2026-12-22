import type { SessionConfigChoice } from './controls'

export interface ModelChoiceGroup {
  readonly key: string
  readonly label: string
  readonly choices: readonly SessionConfigChoice[]
}

const UPSTREAM_LABELS: Readonly<Record<string, string>> = {
  auto: 'Auto',
  workbuddy: 'WorkBuddy',
  'workbuddy-ai': 'WorkBuddy AI',
  zcode: 'ZCode',
  'qoder-cn': 'Qoder CN',
  'trae-cn': 'Trae CN',
}

const MAGPIE_SUFFIXES = new Set([
  'routing group',
  ...Object.keys(UPSTREAM_LABELS).map((key) => key.toLowerCase()),
  ...Object.values(UPSTREAM_LABELS).map((label) => label.toLowerCase()),
])

function providerAndModel(value: string): { readonly provider: string; readonly modelId: string } {
  const slash = value.indexOf('/')
  return slash > 0
    ? { provider: value.slice(0, slash), modelId: value.slice(slash + 1) }
    : { provider: value, modelId: '' }
}

function magpieLabel(label: string): string {
  const at = label.lastIndexOf(' · ')
  if (at <= 0) return label
  return MAGPIE_SUFFIXES.has(label.slice(at + 3).toLowerCase()) ? label.slice(0, at) : label
}

export function modelDisplayLabel(value: string, label: string): string {
  const { provider, modelId } = providerAndModel(value)
  return provider === 'magpie' && modelId.includes('/') ? magpieLabel(label) : label
}

export function modelChoiceGroups(choices: readonly SessionConfigChoice[]): readonly ModelChoiceGroup[] {
  const groups = new Map<string, { label: string; choices: SessionConfigChoice[] }>()
  for (const choice of choices) {
    const { provider, modelId } = providerAndModel(choice.value)
    const slash = provider === 'magpie' ? modelId.indexOf('/') : -1
    const upstream = slash > 0 ? modelId.slice(0, slash) : undefined
    const key = upstream === undefined ? provider : `magpie:${upstream}`
    const label = upstream === undefined ? provider : (UPSTREAM_LABELS[upstream] ?? upstream)
    const shown = upstream === undefined ? choice : { ...choice, label: modelDisplayLabel(choice.value, choice.label) }
    const held = groups.get(key)
    if (held === undefined) groups.set(key, { label, choices: [shown] })
    else held.choices.push(shown)
  }
  return [...groups].map(([key, group]) => ({ key, label: group.label, choices: group.choices }))
}
