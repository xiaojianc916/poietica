import { color } from '@poietica/design-system/nsh'
import type { JSX } from 'nsh'
import { effect, reduceMotion, signal, Text, View } from 'nsh'
import {
  TextView,
  type TextViewBlock,
  type TextViewCodeBlock,
  type TextViewDocument,
  type TextViewInline,
} from 'nsh/base'
import { planWave, WAVE, waveSettledAt } from './wave-plan'

/*
 * 流式回复的「批次波浪」原生版（原版 design-system/prose/wave/*）。
 *
 * 原版在 Streamdown 的 hast 上给新到的字打段标记，再用 Web Animations 把每段 opacity 0→1；这里用 TextView.parse
 * 读出同一份文档结构，再把每个新到的字符区间（planWave 同一组数）挂到原生 AnimatedValue 上。TextView 负责
 * 静态回复的完整 Markdown 能力；表格 / 图片 / 公式等复杂块在流式期间退回 TextView 直出，不拿未完成的字冒险。
 *
 * 每个段只改透明度，不改布局；淡完并回普通 span，长时间输出不会留下越来越多的动画节点。
 */

const BODY = 14
const BODY_LINE = 23.1
const MONO = 'Consolas, "SFMono-Regular", Menlo, "Liberation Mono", monospace'

interface FadeSegment {
  readonly from: number
  readonly to: number
  readonly start: number
}

interface InlineStyle {
  readonly bold?: boolean
  readonly italic?: boolean
  readonly underline?: boolean
  readonly strike?: boolean
  readonly code?: boolean
  readonly link?: boolean
  readonly color?: string
}

interface TextRun {
  readonly text: string
  readonly style: InlineStyle
}

interface TextChunk {
  readonly key: string
  readonly text: string
  readonly style: InlineStyle
  /** 当前可见度 0..1：原生 Text span 不认 AnimatedNode，用 30fps 的原生重绘改静态 rgba 的 alpha。 */
  readonly fade?: number
}

interface ListItemLayout {
  readonly key: string
  readonly marker: string
  readonly blocks: readonly LayoutBlock[]
}

type LayoutBlock =
  | {
      readonly key: string
      readonly kind: 'paragraph'
      readonly style: InlineStyle
      readonly chunks: readonly TextChunk[]
      readonly inList: boolean
    }
  | { readonly key: string; readonly kind: 'heading'; readonly level: number; readonly chunks: readonly TextChunk[] }
  | { readonly key: string; readonly kind: 'list'; readonly items: readonly ListItemLayout[] }
  | { readonly key: string; readonly kind: 'code'; readonly code: TextViewCodeBlock }
  | { readonly key: string; readonly kind: 'quote'; readonly blocks: readonly LayoutBlock[] }
  | { readonly key: string; readonly kind: 'rule' }

const EMPTY_STYLE: InlineStyle = {}

function parseDocument(markdown: string, streaming: boolean): TextViewDocument {
  return TextView.parse(markdown, { streaming })
}

const INLINE_FLAGS: Partial<Record<TextViewInline['type'], keyof InlineStyle>> = {
  strong: 'bold',
  emphasis: 'italic',
  strikethrough: 'strike',
  underline: 'underline',
}

/* 把行内树压平成带样式的文本段；遇到不适合手绘的节点就标 unsupported，整条回复退回 TextView。 */
function flattenInline(inlines: readonly TextViewInline[], style: InlineStyle, out: TextRun[]): boolean {
  for (const inline of inlines) {
    if (!flattenOne(inline, style, out)) return false
  }
  return true
}

function flattenOne(inline: TextViewInline, style: InlineStyle, out: TextRun[]): boolean {
  const type = inline.type
  if (type === 'text') {
    if (inline.text !== '') out.push({ text: inline.text, style })
    return true
  }
  if (type === 'break') {
    out.push({ text: '\n', style })
    return true
  }
  if (type === 'code') {
    out.push({ text: inline.code, style: { ...style, code: true } })
    return true
  }
  if (type === 'keyboard') {
    out.push({ text: inline.text, style: { ...style, code: true } })
    return true
  }
  return flattenWrapped(inline, style, out) ?? false
}

function flattenWrapped(inline: TextViewInline, style: InlineStyle, out: TextRun[]): boolean | undefined {
  const type = inline.type
  if (type === 'link') return flattenInline(inline.content, { ...style, link: true }, out)
  if (type === 'small') return flattenInline(inline.content, { ...style, small: true } as InlineStyle, out)
  if (type === 'superscript' || type === 'subscript') return flattenInline(inline.content, style, out)
  if (type === 'highlight' || type === 'textStyle') {
    const color = inline.color === undefined || inline.color === null ? {} : { color: inline.color }
    return flattenInline(inline.content, { ...style, ...color }, out)
  }
  const flag = INLINE_FLAGS[type]
  if (flag === undefined || !('content' in inline) || inline.content === undefined) return undefined
  return flattenInline(inline.content, { ...style, [flag]: true }, out)
}

function blockSupported(block: TextViewBlock): boolean {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
    case 'blockquote':
      return true
    case 'list':
      return block.items.every((item) => item.children.every(blockSupported))
    case 'codeBlock':
    case 'rule':
      return true
    default:
      return false
  }
}

function inlineSupported(inlines: readonly TextViewInline[]): boolean {
  const runs: TextRun[] = []
  return flattenInline(inlines, EMPTY_STYLE, runs)
}

function documentSupported(doc: TextViewDocument): boolean {
  const visit = (block: TextViewBlock): boolean => {
    if (!blockSupported(block)) return false
    if (block.type === 'paragraph' || block.type === 'heading') return inlineSupported(block.content)
    if (block.type === 'blockquote') return block.children.every(visit)
    if (block.type === 'list') return block.items.every((item) => item.children.every(visit))
    return true
  }
  return doc.blocks.every(visit)
}

/* 与 buildBlocks 的游标推进严格同一顺序：只数会画的字素，代码块 / 分隔线不参与波浪。 */
function pushFlatInlines(inlines: readonly TextViewInline[], parts: string[]): void {
  const runs: TextRun[] = []
  flattenInline(inlines, EMPTY_STYLE, runs)
  for (const run of runs) parts.push(run.text)
}

function collectFlatBlock(block: TextViewBlock, parts: string[]): void {
  if (block.type === 'paragraph' || block.type === 'heading') {
    pushFlatInlines(block.content, parts)
    return
  }
  if (block.type === 'blockquote') {
    for (const child of block.children) collectFlatBlock(child, parts)
    return
  }
  if (block.type !== 'list') return
  for (const item of block.items) for (const child of item.children) collectFlatBlock(child, parts)
}

function flatTextOf(doc: TextViewDocument): string {
  const parts: string[] = []
  for (const block of doc.blocks) collectFlatBlock(block, parts)
  return parts.join('')
}

function fadeAt(segment: FadeSegment, now: number): number {
  const t = Math.min(1, Math.max(0, (now - segment.start) / WAVE.fadeMs))
  return 1 - (1 - t) ** 3
}

function pushRunChunks(
  run: TextRun,
  runStart: number,
  runIndex: number,
  segments: readonly FadeSegment[],
  now: number,
  chunks: TextChunk[],
): void {
  const runEnd = runStart + run.text.length
  const cuts = new Set<number>([runStart, runEnd])
  for (const segment of segments) {
    if (segment.to <= runStart || segment.from >= runEnd) continue
    cuts.add(Math.max(runStart, segment.from))
    cuts.add(Math.min(runEnd, segment.to))
  }
  const edges = [...cuts].sort((a, b) => a - b)
  for (let i = 0; i + 1 < edges.length; i += 1) {
    const from = edges[i]!
    const to = edges[i + 1]!
    if (to <= from) continue
    const mid = (from + to) / 2
    const active = segments.find((segment) => segment.from <= mid && segment.to > mid)
    chunks.push({
      key: `${String(runIndex)}-${String(from)}-${String(to)}-${active === undefined ? 'plain' : String(active.from)}`,
      text: run.text.slice(from - runStart, to - runStart),
      style: run.style,
      ...(active === undefined ? {} : { fade: fadeAt(active, now) }),
    })
  }
}

function splitRuns(
  runs: readonly TextRun[],
  start: number,
  segments: readonly FadeSegment[],
  now: number,
): readonly TextChunk[] {
  const chunks: TextChunk[] = []
  let runStart = start
  for (let r = 0; r < runs.length; r += 1) {
    const run = runs[r]!
    pushRunChunks(run, runStart, r, segments, now, chunks)
    runStart += run.text.length
  }
  return chunks
}

interface BlockCursor {
  at: number
}

function layoutTextBlock(
  block: Extract<TextViewBlock, { readonly type: 'paragraph' | 'heading' }>,
  key: string,
  inList: boolean,
  cursor: BlockCursor,
  segments: readonly FadeSegment[],
  now: number,
): LayoutBlock {
  const runs: TextRun[] = []
  flattenInline(block.content, EMPTY_STYLE, runs)
  const chunks = splitRuns(runs, cursor.at, segments, now)
  cursor.at += runs.reduce((sum, run) => sum + run.text.length, 0)
  if (block.type === 'heading') {
    return { key: `${key}:${String(block.level)}`, kind: 'heading', level: block.level, chunks }
  }
  return { key, kind: 'paragraph', style: EMPTY_STYLE, chunks, inList }
}

function layoutList(
  block: Extract<TextViewBlock, { readonly type: 'list' }>,
  key: string,
  cursor: BlockCursor,
  segments: readonly FadeSegment[],
  now: number,
): LayoutBlock {
  const start = block.start ?? 1
  const items: ListItemLayout[] = block.items.map((item, j) => {
    const itemKey = `${key}.i${String(j)}`
    return {
      key: itemKey,
      marker: block.ordered === true ? `${String(start + j)}.` : '•',
      blocks: layoutBlocks(item.children, itemKey, true, cursor, segments, now),
    }
  })
  return { key, kind: 'list', items }
}

function layoutBlocks(
  blocks: readonly TextViewBlock[],
  path: string,
  inList: boolean,
  cursor: BlockCursor,
  segments: readonly FadeSegment[],
  now: number,
): LayoutBlock[] {
  const out: LayoutBlock[] = []
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!
    const key = `${path}.${String(i)}:${block.type}`
    if (block.type === 'paragraph' || block.type === 'heading') {
      out.push(layoutTextBlock(block, key, inList, cursor, segments, now))
    } else if (block.type === 'list') {
      out.push(layoutList(block, key, cursor, segments, now))
    } else if (block.type === 'codeBlock') {
      out.push({ key, kind: 'code', code: block })
    } else if (block.type === 'blockquote') {
      out.push({ key, kind: 'quote', blocks: layoutBlocks(block.children, key, inList, cursor, segments, now) })
    } else if (block.type === 'rule') {
      out.push({ key, kind: 'rule' })
    }
  }
  return out
}

function buildBlocks(doc: TextViewDocument, segments: readonly FadeSegment[], now: number): readonly LayoutBlock[] {
  return layoutBlocks(doc.blocks, 'b', false, { at: 0 }, segments, now)
}

function chunkStyle(chunk: TextChunk): Record<string, unknown> {
  const style = chunk.style
  const out: Record<string, unknown> = {}
  if (style.bold === true) out.fontWeight = '600'
  if (style.italic === true) out.fontStyle = 'italic'
  if (style.strike === true) out.textDecorationLine = 'line-through'
  if (style.underline === true) out.textDecorationLine = 'underline'
  let ink: string = color('cp-timeline-body-ink')
  if (style.link === true) {
    ink = color('cp-timeline-link-ink')
    out.textDecorationLine = 'underline'
  }
  if (style.color !== undefined) ink = style.color
  out.color = chunk.fade === undefined ? ink : withAlpha(ink, chunk.fade)
  if (style.code === true) {
    out.fontFamily = MONO
    out.fontSize = 12
    out.backgroundColor = color('cp-timeline-inline-code-surface')
    out.borderRadius = 4
    out.paddingHorizontal = 4
  }
  return out
}

/** 同一个 RGB、alpha 为 0 的起点：淡入只改可见度，不把字先染成另一种颜色。 */
function withAlpha(css: string, alpha: number): string {
  if (alpha >= 1) return css
  /* 令牌可能是 oklch / color-mix，不能按 hex 解析；整条声明混进透明是同色系降 alpha 的通用写法。 */
  return `color-mix(in srgb, ${css} ${(Math.max(0, alpha) * 100).toFixed(1)}%, transparent)`
}

function textOf(chunks: readonly TextChunk[], style: Record<string, unknown>): JSX.Element {
  return (
    <Text style={style}>
      {chunks.map((chunk) => (
        <Text style={chunkStyle(chunk)}>{chunk.text}</Text>
      ))}
    </Text>
  )
}

function renderBlock(value: LayoutBlock, renderCodeBlock: (code: TextViewCodeBlock) => JSX.Element): JSX.Element {
  if (value.kind === 'paragraph' || value.kind === 'heading') return renderTextBlock(value)
  if (value.kind === 'code') return <View style={{ marginTop: 9.8 }}>{renderCodeBlock(value.code)}</View>
  if (value.kind === 'rule') {
    return <View style={{ height: 1, marginTop: 9.8, backgroundColor: color('cp-hairline') }} />
  }
  if (value.kind === 'quote') {
    return (
      <View style={{ marginTop: 9.8, paddingLeft: 12.3, borderLeftWidth: 2, borderLeftColor: color('cp-hairline') }}>
        {renderBlocks(value.blocks, renderCodeBlock)}
      </View>
    )
  }
  return renderList(value.items, renderCodeBlock)
}

function renderTextBlock(value: Extract<LayoutBlock, { readonly kind: 'paragraph' | 'heading' }>): JSX.Element {
  if (value.kind === 'paragraph') {
    return textOf(value.chunks, {
      marginTop: value.inList ? 0 : 9.8,
      fontSize: BODY,
      lineHeight: BODY_LINE,
      color: color('cp-timeline-body-ink'),
    })
  }
  return textOf(value.chunks, {
    marginTop: 13.7,
    fontSize: value.level === 1 ? 17.23 : value.level === 2 ? 15.08 : BODY,
    lineHeight: value.level === 1 ? 21.5 : value.level === 2 ? 18.8 : 17.5,
    fontWeight: '600',
    color: color('cp-timeline-body-ink'),
  })
}

function renderBlocks(
  blocks: readonly LayoutBlock[],
  renderCodeBlock: (code: TextViewCodeBlock) => JSX.Element,
): JSX.Element[] {
  return blocks.map((child) => renderBlock(child, renderCodeBlock))
}

function renderList(
  items: readonly ListItemLayout[],
  renderCodeBlock: (code: TextViewCodeBlock) => JSX.Element,
): JSX.Element {
  return (
    <View style={{ marginTop: 9.8, gap: 9.8 }}>
      {items.map((item) => (
        <View style={{ flexDirection: 'row' }}>
          <Text
            style={{
              width: 24,
              paddingRight: 8,
              textAlign: 'right',
              fontSize: BODY,
              lineHeight: BODY_LINE,
              color: color('cp-timeline-quiet-text'),
            }}
          >
            {item.marker}
          </Text>
          <View style={{ flex: 1, minWidth: 0 }}>{renderBlocks(item.blocks, renderCodeBlock)}</View>
        </View>
      ))}
    </View>
  )
}

export interface StreamingProseProps {
  readonly text: string
  readonly streaming: boolean
  readonly renderCodeBlock: (code: TextViewCodeBlock) => JSX.Element
  readonly onImagePress?: (src: string) => void
}

export function StreamingProse(props: StreamingProseProps) {
  const parsed = signal<{ readonly doc: TextViewDocument; readonly fallback: boolean } | null>(null)
  const segments = signal<readonly FadeSegment[]>([])
  const tick = signal(0)
  let initialized = false
  let knownFlat = ''
  let cursor = 0
  let fadeClock = 0
  let activeSegments: FadeSegment[] = []
  let ticker: ReturnType<typeof setInterval> | null = null

  const stopTicker = (): void => {
    if (ticker !== null) {
      clearInterval(ticker)
      ticker = null
    }
  }

  const clearFade = (): void => {
    stopTicker()
    fadeClock = 0
    activeSegments = []
    segments.set([])
  }

  const pump = (): void => {
    fadeClock += 33
    const held = activeSegments.filter((segment) => fadeClock < waveSettledAt(segment, WAVE))
    if (held.length !== activeSegments.length) {
      activeSegments = held
      segments.set(held)
    }
    tick.update((value) => value + 1)
    if (activeSegments.length === 0) stopTicker()
  }

  const startTicker = (): void => {
    if (ticker !== null) return
    ticker = setInterval(pump, 33)
  }

  const appendWave = (flat: string): void => {
    const now = Date.now()
    const plan = planWave(flat, knownFlat.length, now, cursor, WAVE)
    cursor = plan.cursor
    for (const segment of plan.segments) {
      const delay = Math.max(0, segment.start - now)
      activeSegments = [...activeSegments, { from: segment.from, to: segment.to, start: fadeClock + delay }]
    }
    segments.set(activeSegments)
    tick.update((value) => value + 1)
    startTicker()
    knownFlat = flat
  }

  const ingest = (markdown: string, streaming: boolean): void => {
    const doc = parseDocument(markdown, streaming)
    const fallback = !documentSupported(doc)
    parsed.set({ doc, fallback })
    if (fallback) {
      clearFade()
      return
    }
    const flat = flatTextOf(doc)
    if (!initialized) {
      initialized = true
      knownFlat = flat
      return
    }
    if (reduceMotion()) {
      knownFlat = flat
      clearFade()
      return
    }
    if (flat === knownFlat) return
    let common = 0
    while (common < knownFlat.length && common < flat.length && knownFlat[common] === flat[common]) common += 1
    if (common < knownFlat.length) {
      clearFade()
      knownFlat = flat.slice(0, common)
      cursor = 0
    }
    if (flat.length > knownFlat.length) {
      appendWave(flat)
    }
  }

  effect(() => {
    ingest(props.text, props.streaming)
  })

  effect(() => () => {
    stopTicker()
  })

  const layout = () => {
    const value = parsed()
    if (value === null || value.fallback) return []
    void tick()
    return buildBlocks(value.doc, segments(), fadeClock)
  }

  return (
    <If
      when={parsed()?.fallback === true}
      else={<View testID="streaming-prose">{layout().map((block) => renderBlock(block, props.renderCodeBlock))}</View>}
    >
      <TextView
        markdown={props.text}
        selectable
        options={{ streaming: props.streaming }}
        renderCodeBlock={props.renderCodeBlock}
        onImagePress={(event) => props.onImagePress?.(event.image.src)}
        styles={{ root: { fontSize: BODY, lineHeight: BODY_LINE, color: color('cp-timeline-body-ink') } }}
      />
    </If>
  )
}
