import type { CanvasRenderingContext2D, CanvasSize } from 'nsh'
import type { AnimProp, AnimSpec, EmotionRaw, PoseSpec, SequenceSpec } from './emotions'
import type { EyeRing, RingPoint, ShapeKey } from './rings'

export interface BodyPose {
  x: number
  y: number
  scale: number
  rotate: number
  color: string
  breathe: number
  ribbons: number
  confetti: number
  sketch: number
  zzz: number
  orbit: number
  yaw: number
}

export interface EyePose {
  x: number
  y: number
  scaleX: number
  scaleY: number
  rotate: number
  open: number
  color: string
  lookX: number
  lookY: number
  ring?: EyeRing | undefined
}

export interface Pose {
  body: BodyPose
  left: EyePose
  right: EyePose
}

export interface Spring {
  x: number
  v: number
  t: number
}

export interface RendererOptions {
  readonly shape?: ShapeKey | undefined
  readonly lite?: boolean | undefined
  readonly viewSize?: number | undefined
}

export interface RendererHandle {
  readonly applyPose: (pose: Pose) => void
  readonly burst: (count: number) => void
  readonly destroy: () => void
  readonly draw: (cx: CanvasRenderingContext2D, size: CanvasSize) => void
}

export interface EngineLogger {
  readonly warn: (message: string, ...rest: readonly unknown[]) => void
  readonly error: (message: string, ...rest: readonly unknown[]) => void
}

export interface IdlePolicy {
  standbyAfter: number
  sleepAfter: number
  standbyId: string
  sleepId: string
  wakeId?: string
}

export interface EngineOptions {
  readonly emotion?: string | undefined
  readonly autostart?: boolean | undefined
  readonly idle?: boolean | IdlePolicy | undefined
  readonly lite?: boolean | undefined
  readonly eyeScale?: number | undefined
  readonly fallbackId?: string | undefined
  readonly shape?: ShapeKey | undefined
  readonly viewSize?: number | undefined
  readonly logger?: EngineLogger | undefined
  readonly onFrame?: (() => void) | undefined
}

export interface PoseFrame {
  at: number
  pose: Pose
}

export interface SequenceDef {
  frames: PoseFrame[]
  settle: 'base' | 'hold' | { next: string }
}

export interface SequenceState {
  frames: PoseFrame[]
  settle: 'base' | 'hold' | { next: string }
  done: boolean
}

export interface EmotionDef {
  id: string
  name: string
  group: string
  desc: string
  en: { name: string; desc: string } | null
  gaze: boolean
  transition: number
  pool: number[]
  poolMs: [number, number]
  poolSpeed: number
  blinkMs: [number, number] | null
  openness: number
  antics: boolean
  base: Pose
  anims: AnimSpec[]
  sequence: SequenceDef | null
  raw: EmotionRaw
}

export interface BlinkKey {
  at: number
  v: number
}

export type { AnimProp, AnimSpec, EmotionRaw, PoseSpec, SequenceSpec }
export type NumericPosePart = Record<string, number | string | undefined>
export type { EyeRing, RingPoint, ShapeKey }
