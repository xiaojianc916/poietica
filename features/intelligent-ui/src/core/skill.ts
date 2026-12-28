import type { BuiltinSkillSpec } from '@poietica/core-kernel'
import { INTELLIGENT_UI_GUIDE_MODULES } from '../contract'
import { intelligentUiGuideBody, intelligentUiGuideModules } from './guide'

export const INTELLIGENT_UI_SKILL_NAME = 'intelligent-ui'

const DESCRIPTION = [
  'Render an interactive view (a live mini app) inline in your reply: design variants side by side, interactive charts,',
  'explorable data, calculators, simulations, parameter tweakers, diagrams with controls, or a small form that collects',
  'structured choices.',
  'MUST use when seeing or touching something beats reading about it, or when data has a trend or comparison that a chart',
  'or diagram explains better than prose.',
  'Triggers: "visualize", "show me a chart", "diagram", "flowchart", "mockup", "prototype", "interactive",',
  '"dashboard", "calculator", "compare variants", "explain how X works".',
  'NOT for plain text, short lists or a single static table (write Markdown), one existing image file (use show-image),',
  'or a running web page (use the browser).',
].join(' ')

export function intelligentUiSkill(): BuiltinSkillSpec {
  const modules = intelligentUiGuideModules()
  const files: Record<string, string> = {}
  for (const module of INTELLIGENT_UI_GUIDE_MODULES) {
    files[`references/${module}.md`] = modules[module]
  }
  return {
    name: INTELLIGENT_UI_SKILL_NAME,
    description: DESCRIPTION,
    body: intelligentUiGuideBody(),
    files,
  }
}
