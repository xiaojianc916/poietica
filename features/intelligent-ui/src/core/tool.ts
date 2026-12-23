import type { AgentToolRegistry } from '@poietica/core-kernel'
import { z } from 'zod'
import {
  INTELLIGENT_UI_GUIDE_TOOL,
  INTELLIGENT_UI_PREVIEW_MAX_WIDTH,
  INTELLIGENT_UI_PREVIEW_MIN_WIDTH,
  INTELLIGENT_UI_PREVIEW_TOOL,
  INTELLIGENT_UI_TOOL,
  INTELLIGENT_UI_WIDE_WIDTH,
} from '../contract'
import { INTELLIGENT_UI_GUIDE } from './guide'
import { resolveViewSource } from './html-source'
import { type PreviewLook, previewSummary, renderViewPreview } from './preview'

export { INTELLIGENT_UI_GUIDE_TOOL, INTELLIGENT_UI_PREVIEW_TOOL, INTELLIGENT_UI_TOOL } from '../contract'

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
  'Show an interactive view (a live mini app) inline in your reply: design variants side by side, interactive charts,',
  'explorable data, calculators, simulations, parameter tweakers, diagrams with controls, or a small form that collects',
  'structured choices. The view can report what the user picked; you get it with their next message.',
  `Before the first ${INTELLIGENT_UI_TOOL} call in a conversation, call ${INTELLIGENT_UI_GUIDE_TOOL} once for the`,
  'environment, design system and bridge API.',
  `For a non-trivial view, call ${INTELLIGENT_UI_PREVIEW_TOOL} first to check the rendered screenshot and console output.`,
  'Pass inline html or a path to an .html file; local images referenced by path are inlined.',
  'The html is self-contained: scripts run, the network is blocked except bundled libraries and a few CDN origins.',
  'To show one existing image file in your reply, use show_image. To show a real running web page (e.g. a dev server),',
  'use the built-in browser (browser.open in eval) instead. Do not repeat the view in your reply.',
].join('\n')

const GUIDE_DESCRIPTION = [
  `Get the full guide for ${INTELLIGENT_UI_TOOL}: sandbox rules, bundled libraries, CSS variables and classes, layout`,
  'rules, local images, the window.poietica bridge (send, draft, open, state, tweak) and recipes. Call it once per',
  `conversation before your first view. ${INTELLIGENT_UI_PREVIEW_TOOL} checks a view before the user sees it.`,
].join('\n')

const PREVIEW_DESCRIPTION = [
  `Render a view offscreen and check it before calling ${INTELLIGENT_UI_TOOL}. Not shown to the user.`,
  'Returns a PNG screenshot you can inspect, the measured content height, and console output (including page errors).',
  'It uses the same sandbox, theme, base styles and bundled libraries as the final view. Use it for charts, diagrams,',
  'mockups and any non-trivial layout; fix problems and re-check, then call intelligent_ui.',
  'Pass the same html or path, bare and wide that you will pass to intelligent_ui.',
].join(' ')

export function registerIntelligentUiTools(d: {
  readonly tools: AgentToolRegistry
  readonly look: () => Promise<PreviewLook>
}): void {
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
    name: INTELLIGENT_UI_TOOL,
    label: '智能界面',
    description: DESCRIPTION,
    parameters: intelligentUiParams,
    approval: 'read',
    streamInput: true,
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
