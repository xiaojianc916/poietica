/*
 * 流式文字的「批次波浪」节奏（与 design-system/prose/wave/wave-plan.ts 同一组数）：一批新到的字切成小段、
 * 每段错开起淡。回复正文与思考行共用这一份；QuickJS 没有 Intl.Segmenter 时退回逐码点切，emoji 不被拆开。
 */

export interface WaveOptions {
  readonly fadeMs: number
  readonly stepMs: number
  readonly spreadMs: number
  readonly minSegment: number
  readonly maxSegments: number
  readonly hugeBatch: number
  readonly hugeTail: number
  readonly settleMarginMs: number
}

export const WAVE: WaveOptions = {
  fadeMs: 320,
  stepMs: 30,
  spreadMs: 240,
  minSegment: 6,
  maxSegments: 24,
  hugeBatch: 1500,
  hugeTail: 600,
  settleMarginMs: 80,
}

export interface WaveSegment {
  readonly from: number
  readonly to: number
  readonly start: number
}

export interface WavePlan {
  readonly segments: readonly WaveSegment[]
  readonly cursor: number
  readonly busyUntil: number
}

function graphemeEdges(text: string, base: number): number[] {
  try {
    const Segmenter = (
      Intl as unknown as {
        Segmenter?: new (
          locale: string | undefined,
          options: { granularity: string },
        ) => { segment: (value: string) => Iterable<{ index: number }> }
      }
    ).Segmenter
    if (Segmenter !== undefined) {
      const segmenter = new Segmenter(undefined, { granularity: 'grapheme' })
      const edges: number[] = []
      for (const piece of segmenter.segment(text.slice(base))) edges.push(base + piece.index)
      edges.push(text.length)
      return edges
    }
  } catch {
    /* 某些运行时没带 Intl.Segmenter：下面的码点切法足够覆盖正常文本。 */
  }
  const edges: number[] = []
  let at = base
  for (const ch of text.slice(base)) {
    edges.push(at)
    at += ch.length
  }
  edges.push(text.length)
  return edges
}

export const waveSettledAt = (segment: WaveSegment, options: WaveOptions = WAVE): number =>
  segment.start + options.fadeMs + options.settleMarginMs

export function planWave(
  text: string,
  known: number,
  t: number,
  cursor: number,
  options: WaveOptions = WAVE,
): WavePlan {
  let edges = graphemeEdges(text, known)
  if (edges.length - 1 > options.hugeBatch) edges = edges.slice(edges.length - 1 - options.hugeTail)
  const count = edges.length - 1
  if (count <= 0) return { segments: [], cursor, busyUntil: 0 }
  const pieces = Math.min(options.maxSegments, Math.ceil(count / options.minSegment))
  const step = pieces > 1 ? Math.min(options.stepMs, options.spreadMs / (pieces - 1)) : 0
  const first = Math.min(Math.max(cursor, t), t + options.spreadMs)
  const segments: WaveSegment[] = []
  for (let j = 0; j < pieces; j += 1) {
    const from = edges[Math.floor((j * count) / pieces)]!
    const to = edges[Math.floor(((j + 1) * count) / pieces)]!
    if (to > from) segments.push({ from, to, start: first + j * step })
  }
  return {
    segments,
    cursor: first + pieces * step,
    busyUntil: first + (pieces - 1) * step + options.fadeMs + options.settleMarginMs,
  }
}
