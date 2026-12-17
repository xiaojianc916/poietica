import type { AgentToolRegistry } from '@poietica/core-kernel'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { z } from 'zod'
import { INTELLIGENT_UI_HTML_MAX, INTELLIGENT_UI_WIDE_WIDTH } from '../contract'
import { INTELLIGENT_UI_GUIDE } from './guide'

export const INTELLIGENT_UI_TOOL = 'intelligent_ui'
export const INTELLIGENT_UI_GUIDE_TOOL = 'intelligent_ui_guide'

const intelligentUiParams = z.object({
  title: z
    .string()
    .min(1)
    .max(80)
    .describe('Short title, e.g. "Input box: 3 variants". Shown while loading and used as the accessible name.'),
  wide: z
    .boolean()
    .optional()
    .describe(
      `Lay the view out at desktop width (${INTELLIGENT_UI_WIDE_WIDTH}px) and scale it down to fit the chat column. Only for full-screen app mockups.`,
    ),
  bare: z
    .boolean()
    .optional()
    .describe('Skip the app look (pre-styled elements and classes). Use when imitating another product.'),
  html: z.string().describe('Self-contained HTML (a full document or a fragment) with inline CSS and JS. Scripts run.'),
})

type IntelligentUiParams = z.output<typeof intelligentUiParams>

const DESCRIPTION = [
  'Show an interactive view (a live mini app) inline in your reply: design variants side by side, interactive charts,',
  'explorable data, calculators, simulations, parameter tweakers, diagrams with controls, or a small form that collects',
  'structured choices. The view can report what the user picked; you get it with their next message.',
  `Before the first ${INTELLIGENT_UI_TOOL} call in a conversation, call ${INTELLIGENT_UI_GUIDE_TOOL} once for the`,
  'environment, design system and bridge API. The html is self-contained: scripts run, the network is blocked except a',
  'few library CDNs. To show a real running web page (e.g. a dev server), use the built-in browser (browser.open in',
  'eval) instead. Do not repeat the view in your reply.',
].join('\n')

const GUIDE_DESCRIPTION = [
  `Get the full guide for ${INTELLIGENT_UI_TOOL}: sandbox rules, bundled libraries, CSS variables and classes, the`,
  'window.poietica bridge (send, draft, open, state, tweak) and recipes. Call it once per conversation before your first view.',
].join('\n')

export function registerIntelligentUiTools(d: { readonly tools: AgentToolRegistry }): void {
  d.tools.register({
    name: INTELLIGENT_UI_GUIDE_TOOL,
    label: '智能界面指南',
    description: GUIDE_DESCRIPTION,
    parameters: z.object({}),
    approval: 'read',
    async execute() {
      return { text: INTELLIGENT_UI_GUIDE }
    },
  })
  d.tools.register({
    name: INTELLIGENT_UI_TOOL,
    label: '智能界面',
    description: DESCRIPTION,
    parameters: intelligentUiParams,
    approval: 'read',
    streamInput: true,
    async execute(params: IntelligentUiParams) {
      if (params.html.trim() === '') {
        throw new AppError(SystemErrorCode.invalidParams, 'intelligent_ui 的 html 不能为空')
      }
      if (params.html.length > INTELLIGENT_UI_HTML_MAX) {
        throw new AppError(
          SystemErrorCode.invalidParams,
          `界面 HTML 太大：${Math.ceil(params.html.length / 1024)} KB，上限 ${INTELLIGENT_UI_HTML_MAX / 1024} KB。拆成几个界面`,
        )
      }
      return {
        text: `View "${params.title}" is now shown to the user.`,
        details: { source: 'html', ...(params.wide === true ? { wide: true } : {}) },
      }
    },
  })
}
