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

type GraphemeSegmenter = { segment: (value: string) => Iterable<{ index: number }> }

type SegmenterConstructor = new (locale: string | undefined, options: { granularity: string }) => GraphemeSegmenter

let cachedSegmenter: GraphemeSegmenter | null | undefined

function graphemeSegmenter(): GraphemeSegmenter | null {
  if (cachedSegmenter !== undefined) return cachedSegmenter
  try {
    const Segmenter = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter
    cachedSegmenter = Segmenter === undefined ? null : new Segmenter(undefined, { granularity: 'grapheme' })
  } catch {
    cachedSegmenter = null
  }
  return cachedSegmenter
}

function graphemeEdges(text: string, base: number): number[] {
  const segmenter = graphemeSegmenter()
  if (segmenter !== null) {
    const edges: number[] = []
    for (const piece of segmenter.segment(text.slice(base))) edges.push(base + piece.index)
    edges.push(text.length)
    return edges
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
