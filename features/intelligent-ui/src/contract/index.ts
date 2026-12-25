import { defineContract, defineMethod } from '@poietica/contract-kit'
import { z } from 'zod'
import { intelligentUiErrors } from './errors'

export { intelligentUiErrors } from './errors'
export { exportFileNameOf } from './file-name'

export const INTELLIGENT_UI_LIBRARY_ORIGINS: readonly string[] = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://esm.sh',
]

export interface IntelligentUiLibrary {
  readonly name: string
  readonly version: string
  readonly file: string
  readonly global: string
  readonly license: string
  readonly asset: string
}

export const INTELLIGENT_UI_LIBRARIES: readonly IntelligentUiLibrary[] = [
  { name: 'd3', version: '7.9.2', file: 'dist/d3.min.js', global: 'd3', license: 'ISC', asset: 'd3-7.9.2.min.js' },
  {
    name: 'chart.js',
    version: '4.6.2',
    file: 'dist/chart.umd.min.js',
    global: 'Chart',
    license: 'MIT',
    asset: 'chart.js-4.6.2.umd.min.js',
  },
  {
    name: 'lucide',
    version: '1.84.0',
    file: 'dist/umd/lucide.min.js',
    global: 'lucide',
    license: 'ISC',
    asset: 'lucide-1.84.0.min.js',
  },
]

export function intelligentUiLibraryUrls(library: IntelligentUiLibrary): readonly string[] {
  const path = `${library.name}@${library.version}/${library.file}`
  return [`https://cdn.jsdelivr.net/npm/${path}`, `https://unpkg.com/${path}`]
}

export interface IntelligentUiRamp {
  readonly name: string
  /** 50 / 100 / 200 / 600 / 800 五档。 */
  readonly stops: readonly [string, string, string, string, string]
}

/**
 * 图示用的九条色阶：浅色主题取 50 填充、600 描边、800 标题、600 副标题，深色主题取 800 填充、200 描边、100 标题、200 副标题。
 * 外壳按此生成 c-{name} 类，指南按同一份数据生成色表，两边不会走样。
 */
export const INTELLIGENT_UI_RAMPS: readonly IntelligentUiRamp[] = [
  { name: 'gray', stops: ['#F1EFE8', '#D3D1C7', '#B4B2A9', '#5F5E5A', '#444441'] },
  { name: 'blue', stops: ['#E6F1FB', '#B5D4F4', '#85B7EB', '#185FA5', '#0C447C'] },
  { name: 'teal', stops: ['#E1F5EE', '#9FE1CB', '#5DCAA5', '#0F6E56', '#085041'] },
  { name: 'green', stops: ['#EAF3DE', '#C0DD97', '#97C459', '#3B6D11', '#27500A'] },
  { name: 'amber', stops: ['#FAEEDA', '#FAC775', '#EF9F27', '#854F0B', '#633806'] },
  { name: 'coral', stops: ['#FAECE7', '#F5C4B3', '#F0997B', '#993C1D', '#712B13'] },
  { name: 'red', stops: ['#FCEBEB', '#F7C1C1', '#F09595', '#A32D2D', '#791F1F'] },
  { name: 'pink', stops: ['#FBEAF0', '#F4C0D1', '#ED93B1', '#993556', '#72243E'] },
  { name: 'purple', stops: ['#EEEDFE', '#CECBF6', '#AFA9EC', '#534AB7', '#3C3489'] },
]

export const INTELLIGENT_UI_TOOL = 'intelligent_ui'
export const INTELLIGENT_UI_GUIDE_TOOL = 'intelligent_ui_guide'
export const INTELLIGENT_UI_PREVIEW_TOOL = 'intelligent_ui_preview'
export const INTELLIGENT_UI_CHART_TOOL = 'intelligent_ui_chart'

export const INTELLIGENT_UI_GUIDE_MODULES = ['diagram', 'chart', 'mockup', 'interactive', 'art'] as const
export type IntelligentUiGuideModule = (typeof INTELLIGENT_UI_GUIDE_MODULES)[number]

export const INTELLIGENT_UI_HTML_MAX = 512_000
export const INTELLIGENT_UI_PAGE_MAX = 25 * 1024 * 1024
export const INTELLIGENT_UI_IMAGE_MAX = 10 * 1024 * 1024

export const INTELLIGENT_UI_WIDE_WIDTH = 1100
export const INTELLIGENT_UI_PREVIEW_WIDTH = 728
export const INTELLIGENT_UI_PREVIEW_MIN_WIDTH = 240
export const INTELLIGENT_UI_PREVIEW_MAX_WIDTH = 1600
export const INTELLIGENT_UI_PREVIEW_MIN_HEIGHT = 80
export const INTELLIGENT_UI_PREVIEW_MAX_CAPTURE_HEIGHT = 4000
export const INTELLIGENT_UI_PREVIEW_TIMEOUT_MS = 15_000
export const INTELLIGENT_UI_HEIGHT_MAX = 20_000

export const INTELLIGENT_UI_MODEL_STATE_MAX = 4096
export const INTELLIGENT_UI_VIEW_STATE_MAX = 12_288
export const INTELLIGENT_UI_TWEAKS_STATE_MAX = 4096

export const INTELLIGENT_UI_TWEAK_GROUPS_MAX = 8
export const INTELLIGENT_UI_TWEAK_CONTROLS_MAX = 12
export const INTELLIGENT_UI_TWEAK_OPTIONS_MAX = 12

export const INTELLIGENT_UI_CHART_CATEGORIES_MAX = 60
export const INTELLIGENT_UI_CHART_SERIES_MAX = 6

export const INTELLIGENT_UI_TOKEN_NAMES: readonly string[] = [
  '--color-text',
  '--color-text-muted',
  '--color-text-subtle',
  '--color-surface',
  '--color-surface-raised',
  '--color-surface-sunken',
  '--color-border',
  '--color-border-strong',
  '--color-hover',
  '--color-accent',
  '--color-accent-text',
  '--color-link',
  '--color-focus',
  '--color-success',
  '--color-warning',
  '--color-danger',
  '--color-info',
  '--color-chart-1',
  '--color-chart-2',
  '--color-chart-3',
  '--color-chart-4',
  '--color-chart-5',
  '--color-chart-6',
  '--font-sans',
  '--font-mono',
  '--text-base',
  '--radius-sm',
  '--radius',
  '--radius-lg',
  '--shadow-sm',
  '--shadow',
]

export const INTELLIGENT_UI_RAMP_CLASS_NAMES: readonly string[] = INTELLIGENT_UI_RAMPS.map((ramp) => `c-${ramp.name}`)

export const INTELLIGENT_UI_CLASS_NAMES: readonly string[] = [
  'iu-stack',
  'iu-row',
  'iu-grid',
  'iu-card',
  'iu-muted',
  'iu-stat',
  'iu-stat-label',
  'iu-stat-value',
  'iu-badge',
  'iu-tabs',
  'iu-controls',
  'iu-ghost',
  'iu-danger',
  'iu-success',
  'iu-warning',
]

function isJsonText(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

const StateText = (max: number) => z.string().max(max).refine(isJsonText, { message: '必须是 JSON 文本' }).nullable()

export const IntelligentUiState = z.object({
  model: StateText(INTELLIGENT_UI_MODEL_STATE_MAX),
  view: StateText(INTELLIGENT_UI_VIEW_STATE_MAX),
  tweaks: StateText(INTELLIGENT_UI_TWEAKS_STATE_MAX),
})
export type IntelligentUiState = z.infer<typeof IntelligentUiState>

const CallRef = z.object({ threadId: z.string().min(1), callId: z.string().min(1).max(200) })

const Rect = z.object({
  x: z.number().min(-20_000).max(20_000),
  y: z.number().min(-20_000).max(20_000),
  width: z.number().positive().max(20_000),
  height: z.number().positive().max(20_000),
})

export const intelligentUiContract = defineContract({
  id: 'intelligent-ui',
  namespaces: ['intelligentUi'],
  methods: [
    defineMethod({
      name: 'intelligentUi.getState',
      owner: 'core',
      params: CallRef,
      result: z.object({ state: IntelligentUiState.nullable() }),
      description:
        '读回一次界面调用的状态（卡片挂载时用；没写过或线程已删除均为 null，后者是刻意语义：卡片卸载后仍可读，行会随 threadRemoved 清掉）',
    }),
    defineMethod({
      name: 'intelligentUi.setState',
      owner: 'core',
      params: CallRef.extend({ title: z.string().min(1).max(80), ...IntelligentUiState.shape }),
      result: z.object({}),
      description: '写入一次界面调用的状态；model 或 tweaks 变了的那份等下一句话交给模型',
    }),
    defineMethod({
      name: 'intelligentUi.look',
      owner: 'host',
      callers: ['core'],
      params: z.object({}),
      result: z.object({ css: z.string(), theme: z.enum(['light', 'dark']) }),
      description: '预检渲染前取当前主题与设计令牌 CSS（Core 调 Host）',
    }),
    defineMethod({
      name: 'intelligentUi.copyImage',
      owner: 'host',
      params: z.object({ rect: Rect }),
      result: z.object({}),
      description: '把主窗口里这块矩形（界面所在的位置）截下来放进剪贴板',
    }),
    defineMethod({
      name: 'intelligentUi.exportHtml',
      owner: 'host',
      params: z.object({
        path: z.string().min(1),
        title: z.string().min(1).max(80),
        html: z.string().max(INTELLIGENT_UI_HTML_MAX),
        bare: z.boolean(),
        wide: z.boolean(),
        css: z.string().max(16_384),
        theme: z.enum(['light', 'dark']),
        state: IntelligentUiState,
      }),
      result: z.object({ path: z.string().nullable() }),
      timeoutMs: 0,
      description: '把界面导出成一个独立的 HTML 文件（随包库内嵌、状态带上）；用户取消保存为 null',
    }),
  ],
  notifications: [],
  errors: intelligentUiErrors,
})
