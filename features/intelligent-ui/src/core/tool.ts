import type { AgentToolRegistry } from '@poietica/core-kernel'
import { z } from 'zod'
import {
  INTELLIGENT_UI_CHART_TOOL,
  INTELLIGENT_UI_PREVIEW_MAX_WIDTH,
  INTELLIGENT_UI_PREVIEW_MIN_WIDTH,
  INTELLIGENT_UI_PREVIEW_TOOL,
  INTELLIGENT_UI_TOOL,
  INTELLIGENT_UI_WIDE_WIDTH,
} from '../contract'
import { type ChartParams, chartHtml, chartParams } from './chart'
import { resolveViewSource } from './html-source'
import { type PreviewLook, previewSummary, renderViewPreview } from './preview'
import { INTELLIGENT_UI_SKILL_NAME } from './skill'

export { INTELLIGENT_UI_CHART_TOOL, INTELLIGENT_UI_PREVIEW_TOOL, INTELLIGENT_UI_TOOL } from '../contract'

const sourceParams = {
  html: z
    .string()
    .optional()
    .describe('Self-contained HTML (a full document or a fragment) with inline CSS and JS. Scripts run.'),
  path: z
    .string()
    .optional()
    .describe('Path to an .html or .htm file, relative to the working directory or absolute. Alternative to html.'),
}

const intelligentUiParams = z
  .object({
    title: z
      .string()
      .min(1)
      .max(80)
      .describe('Short title, e.g. "Input box: 3 variants". Shown while loading and used as the accessible name.'),
    wide: z
      .boolean()
      .optional()
      .describe(
        `Lay the view out at desktop width (${String(INTELLIGENT_UI_WIDE_WIDTH)}px) and scale it down to fit the chat column. Only for full-screen app mockups.`,
      ),
    bare: z
      .boolean()
      .optional()
      .describe('Skip the app look (pre-styled elements and classes). Use when imitating another product.'),
    ...sourceParams,
  })
  .refine((value) => (value.html !== undefined) !== (value.path !== undefined), {
    message: 'html 与 path 必须二选一',
    path: ['html'],
  })

const previewParams = z
  .object({
    bare: z.boolean().optional().describe('Preview with the app look skipped, matching intelligent_ui bare: true.'),
    wide: z.boolean().optional().describe('Preview at desktop width, matching intelligent_ui wide: true.'),
    width: z
      .number()
      .int()
      .min(INTELLIGENT_UI_PREVIEW_MIN_WIDTH)
      .max(INTELLIGENT_UI_PREVIEW_MAX_WIDTH)
      .optional()
      .describe(
        `Viewport width in CSS pixels, ${String(INTELLIGENT_UI_PREVIEW_MIN_WIDTH)} to ${String(INTELLIGENT_UI_PREVIEW_MAX_WIDTH)}. Default 728, or ${String(INTELLIGENT_UI_WIDE_WIDTH)} with wide: true.`,
      ),
    ...sourceParams,
  })
  .refine((value) => (value.html !== undefined) !== (value.path !== undefined), {
    message: 'html 与 path 必须二选一',
    path: ['html'],
  })

type IntelligentUiParams = z.output<typeof intelligentUiParams>
type PreviewParams = z.output<typeof previewParams>

const DESCRIPTION = [
  'Render a live interactive view inline in your reply.',
  `Read skill://${INTELLIGENT_UI_SKILL_NAME} first, then the matching skill://${INTELLIGENT_UI_SKILL_NAME}/references/<module>.md before building.`,
  `Check non-trivial views with ${INTELLIGENT_UI_PREVIEW_TOOL} before showing them; for a plain chart from numbers use ${INTELLIGENT_UI_CHART_TOOL}.`,
  'Do not repeat the view in your reply.',
].join(' ')

const PREVIEW_DESCRIPTION = [
  'Render a view offscreen and return a PNG screenshot, measured content height and console output.',
  'Not shown to the user.',
  `Read skill://${INTELLIGENT_UI_SKILL_NAME} before using.`,
  `Pass the same html or path, bare and wide that you will pass to ${INTELLIGENT_UI_TOOL}.`,
].join(' ')

const CHART_DESCRIPTION = [
  'Draw a themed bar, horizontal bar, line, area, pie or donut chart inline from numbers you already have.',
  `Read skill://${INTELLIGENT_UI_SKILL_NAME} before using.`,
  `Use ${INTELLIGENT_UI_TOOL} when the chart needs annotations, mixed axes, live controls or a layout around it.`,
  'Do not repeat the chart data in your reply.',
].join(' ')

export function registerIntelligentUiTools(d: {
  readonly tools: AgentToolRegistry
  readonly look: () => Promise<PreviewLook>
}): void {
  d.tools.register({
    name: INTELLIGENT_UI_PREVIEW_TOOL,
    label: '智能界面预检',
    description: PREVIEW_DESCRIPTION,
    parameters: previewParams,
    approval: 'read',
    async execute(params: PreviewParams, ctx) {
      const source = await resolveViewSource(params, ctx.cwd)
      const look = await d.look()
      const preview = await renderViewPreview({
        html: source.html,
        bare: params.bare === true,
        wide: params.wide === true,
        ...(params.width === undefined ? {} : { width: params.width }),
        look,
      })
      return {
        text: previewSummary(preview),
        images: [{ data: preview.pngBase64, mimeType: 'image/png' }],
        details: {
          width: preview.width,
          contentHeight: preview.contentHeight,
          capturedHeight: preview.capturedHeight,
          consoleMessages: preview.consoleMessages,
        },
      }
    },
  })
  d.tools.register({
    name: INTELLIGENT_UI_CHART_TOOL,
    label: '智能图表',
    description: CHART_DESCRIPTION,
    parameters: chartParams,
    approval: 'read',
    async execute(params: ChartParams) {
      return {
        text: `Chart "${params.title}" is now shown to the user. Do not repeat its data or describe it in your reply.`,
        details: { source: 'html', html: chartHtml(params), chart: true },
      }
    },
  })
  d.tools.register({
    name: INTELLIGENT_UI_TOOL,
    label: '智能界面',
    description: DESCRIPTION,
    parameters: intelligentUiParams,
    approval: 'read',
    async execute(params: IntelligentUiParams, ctx) {
      const source = await resolveViewSource(params, ctx.cwd)
      return {
        text: `View "${params.title}" is now shown to the user. Do not repeat or describe the view in your reply.`,
        details: {
          source: source.source,
          ...(params.wide === true ? { wide: true } : {}),
          ...(source.source === 'path' || source.resolved ? { html: source.html } : {}),
        },
      }
    },
  })
}
