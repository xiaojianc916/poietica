/* 吉祥物驱动层：表情注册、rAF 状态机、动画原语、注视 / 眨眼 / 自旋 / 巡演。
 * 坐标与算法沿用原版 emotion-ball 引擎，渲染经 renderer 交给 nsh Canvas；整段移植保留原函数边界，复杂度上限见 biome.json overrides。 */

import type { CanvasRenderingContext2D, CanvasSize } from 'nsh'
import { EMOTION_GROUPS, EMOTION_SEED } from './emotions'
import { clamp, rand } from './math'
import { createRenderer } from './renderer'
import type { EyeRing, RingPoint } from './rings'
import { EB_RINGS } from './rings'
import type {
  AnimSpec,
  BlinkKey,
  BodyPose,
  EmotionDef,
  EmotionRaw,
  EngineLogger,
  EngineOptions,
  EyePose,
  IdlePolicy,
  NumericPosePart,
  Pose,
  PoseFrame,
  PoseSpec,
  RendererHandle,
  SequenceState,
  Spring,
} from './types'

const RD = EB_RINGS
const EXPR = RD.EXPRESSIONS
const TAU = Math.PI * 2
const FALLBACK_ID = '02'

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

function spring(v0: number): Spring {
  return { x: v0, v: 0, t: v0 }
}

function springStep(s: Spring, w: number, z: number, dt: number): void {
  s.v += (-2 * z * w * s.v - w * w * (s.x - s.t)) * dt
  s.x += s.v * dt
  if (!Number.isFinite(s.x) || !Number.isFinite(s.v)) {
    s.x = s.t
    s.v = 0
  }
}

function lerpRing(a: EyeRing, b: EyeRing, t: number): EyeRing {
  const out: RingPoint[] = new Array(a.length)
  for (let i = 0; i < a.length; i++) {
    const pa = a[i]!,
      pb = b[i]!
    out[i] = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t]
  }
  return out
}

const BOUNCE_SEGS = [
  { h: 48, d: 0.5 },
  { h: 28, d: 0.382 },
  { h: 14, d: 0.27 },
  { h: 6, d: 0.177 },
]
const BOUNCE_TOTAL = BOUNCE_SEGS.reduce((s, q) => s + q.d, 0)

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = `${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`
  const n = parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`
}

function lerpColor(a: string, b: string, t: number): string {
  if (a === b) return b
  const A = hexToRgb(a),
    B = hexToRgb(b)
  return rgbToHex(lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t))
}

const DEFAULT_BODY: BodyPose = {
  x: 0,
  y: 0,
  scale: 1,
  rotate: 0,
  color: '#F3F0EA',
  breathe: 0.01,
  ribbons: 0,
  confetti: 0,
  sketch: 0,
  zzz: 0,
  orbit: 0,
  yaw: 0,
}
const DEFAULT_EYE: EyePose = {
  x: 0,
  y: 0,
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
  open: 1,
  color: '#1A1A1A',
  lookX: 0,
  lookY: 0,
}

const PARTS = ['body', 'left', 'right'] as const

function defaultPose(): Pose {
  return {
    body: Object.assign({}, DEFAULT_BODY),
    left: Object.assign({}, DEFAULT_EYE),
    right: Object.assign({}, DEFAULT_EYE),
  }
}

function clonePose(p: Pose): Pose {
  return {
    body: Object.assign({}, p.body),
    left: Object.assign({}, p.left),
    right: Object.assign({}, p.right),
  }
}

function applySpec(pose: Pose, spec: PoseSpec | null | undefined): Pose {
  if (!spec) return pose
  if (spec.body) Object.assign(pose.body, spec.body)
  const e = spec.eyes
  if (e) {
    if (e.both) {
      Object.assign(pose.left, e.both)
      Object.assign(pose.right, e.both)
    }
    if (e.left) Object.assign(pose.left, e.left)
    if (e.right) Object.assign(pose.right, e.right)
  }
  return pose
}

function num(v: number | string | undefined): number {
  return typeof v === 'number' ? v : 0
}

function fieldsOf(part: BodyPose | EyePose): NumericPosePart {
  return part as unknown as NumericPosePart
}

function lerpPoseField(po: NumericPosePart, pa: NumericPosePart, pb: NumericPosePart, k: string, t: number): void {
  const vb = pb[k]
  if (typeof vb === 'number') {
    const from = pa[k]
    po[k] = lerp(typeof from === 'number' ? from : vb, vb, t)
  } else if (k === 'color') {
    const from = pa[k]
    po[k] = lerpColor(typeof from === 'string' ? from : String(vb), String(vb), t)
  } else {
    po[k] = vb
  }
}

function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const out = defaultPose()
  for (const part of PARTS) {
    const pa = fieldsOf(a[part])
    const pb = fieldsOf(b[part])
    const po = fieldsOf(out[part])
    for (const k of Object.keys(pb)) {
      lerpPoseField(po, pa, pb, k, t)
    }
  }
  return out
}

const ANIM_TYPES: Record<string, (a: AnimSpec, t: number, eng?: Engine) => number> = {
  sine: (a, t) => (a.amp ?? 0) * Math.sin((TAU * t) / (a.period || 2000) + (a.phase || 0)),
  pulse: (a, t) => (a.amp ?? 0) * 0.5 * (1 - Math.cos((TAU * t) / (a.period || 1000) + (a.phase || 0))),
  jitter: (a, t, eng) => {
    const s = (t / 1000) * (a.speed || 8)
    const seed = eng ? eng.seed : 0
    let v =
      ((Math.sin(s * 3.1 + seed) + Math.sin(s * 5.7 + seed * 2.3) + Math.sin(s * 9.3 + seed * 4.1)) / 3) * (a.amp ?? 0)
    if (a.decay) v *= clamp(1 - t / a.decay, 0, 1)
    return v
  },
  scan: (a, t) => {
    const per = a.period || 800
    const p = ((t + (a.phaseMs || 0)) % per) / per
    const tri = p < 0.5 ? p * 4 - 1 : 3 - p * 4
    return (a.amp ?? 0) * tri
  },
  glance: (a, t) => {
    const per = a.period || 3600
    const ph = TAU * (((t + (a.phaseMs || 0)) % per) / per) + (a.phase || 0)
    return (a.amp ?? 0) * Math.tanh(2.8 * Math.sin(ph))
  },
  blink: (a, t, eng) => {
    const interval = a.interval || 3800,
      dur = a.dur || 200
    const p = (t + (a.phaseMs || 0) + (eng ? eng.seed * 97 : 0)) % interval
    if (p >= dur) return 0
    return -(a.depth == null ? 1 : a.depth) * Math.sin(Math.PI * (p / dur))
  },
}

function animTargets(pose: Pose, a: AnimSpec, isBody: boolean): NumericPosePart[] {
  return a.target === 'eyes'
    ? [fieldsOf(pose.left), fieldsOf(pose.right)]
    : isBody
      ? [fieldsOf(pose.body)]
      : a.target === 'left'
        ? [fieldsOf(pose.left)]
        : a.target === 'right'
          ? [fieldsOf(pose.right)]
          : []
}

function applyAnimValue(tg: NumericPosePart, prop: AnimSpec['prop'], isBody: boolean, v: number): void {
  if (prop === 'scale') {
    if (isBody) tg.scale = num(tg.scale) + v
    else {
      tg.scaleX = num(tg.scaleX) + v
      tg.scaleY = num(tg.scaleY) + v
    }
  } else if (prop !== undefined) {
    tg[prop] = num(tg[prop]) + v
  }
}

function applyAnim(pose: Pose, a: AnimSpec, t: number, eng: Engine): void {
  const fn = ANIM_TYPES[a.type]
  if (!fn) return
  const v = fn(a, t, eng)
  const isBody = a.target === 'body'
  const targets = animTargets(pose, a, isBody)
  for (const tg of targets) {
    applyAnimValue(tg, a.prop, isBody, v)
  }
}

const GROUPS = EMOTION_GROUPS.slice()
const registry = new Map<string, EmotionDef>()
const order: string[] = []

function normalize(raw: EmotionRaw): EmotionDef {
  const base = applySpec(defaultPose(), raw)
  let pool = (raw.pool ?? [0, 8]).filter((i: number) => i >= 0 && i < EXPR.length)
  if (!pool.length) pool = [0]
  const def: EmotionDef = {
    id: raw.id,
    name: raw.name,
    group: raw.group,
    desc: raw.desc ?? '',
    en: raw.en ?? null,
    gaze: raw.gaze !== false,
    transition: raw.transition != null ? raw.transition : 500,
    pool,
    poolMs: (raw.poolMs ?? [9000, 16000]) as [number, number],
    poolSpeed: raw.poolSpeed || 6,
    blinkMs: (raw.blinkMs !== undefined ? raw.blinkMs : [6000, 14000]) as [number, number] | null,
    openness: raw.openness != null ? raw.openness : 1,
    antics: !!raw.antics,
    base,
    anims: (raw.anims ?? []).map((a: AnimSpec) => ({ ...a })),
    sequence: null,
    raw,
  }
  if (raw.sequence) {
    const frames = raw.sequence.frames
      .map((f: PoseSpec & { at?: number | undefined }) => ({ at: f.at || 0, pose: applySpec(clonePose(base), f) }))
      .sort((x: PoseFrame, y: PoseFrame) => x.at - y.at)
    def.sequence = { frames, settle: raw.sequence.settle || 'base' }
  }
  return def
}

function register(raw: EmotionRaw): void {
  const def = normalize(raw)
  if (!registry.has(def.id)) order.push(def.id)
  registry.set(def.id, def)
}

for (const raw of EMOTION_SEED) register(raw)

export const config = {
  get: (id: string): EmotionDef | null => registry.get(id) ?? null,
  list: (group?: string): EmotionDef[] => {
    const defs: EmotionDef[] = []
    for (const id of order) {
      const def = registry.get(id)
      if (def !== undefined && (group === undefined || def.group === group)) defs.push(def)
    }
    return defs
  },
  groups: () => GROUPS.map((g) => ({ key: g.key, name: g.name, en: g.en || g.name })),
}

const silentLogger: EngineLogger = { warn: () => {}, error: () => {} }

const ticker = {
  set: new Set<Engine>(),
  raf: 0,
  add(e: Engine): void {
    this.set.add(e)
    if (!this.raf) this.raf = requestAnimationFrame(ticker.loop)
  },
  remove(e: Engine): void {
    this.set.delete(e)
  },
  loop(now: number): void {
    ticker.raf = 0
    ticker.set.forEach((e) => {
      e.tick(now)
    })
    if (ticker.set.size) ticker.raf = requestAnimationFrame(ticker.loop)
  },
}

export class Engine {
  private readonly _renderer: RendererHandle
  private readonly _seed: number
  private readonly _gaze: { x: number; y: number; tx: number; ty: number }
  private readonly _eyeScale: number
  private _lastTick: number
  private _spin: Spring | null
  private _ringSrc: [EyeRing, EyeRing]
  private _ringDst: [EyeRing, EyeRing]
  private _ringCur: [EyeRing, EyeRing]
  private readonly _ringSpring: Spring
  private _ringSpeed: number
  private _exprIdx: number
  private _poolPos: number
  private _poolNext: number
  private readonly _open: Spring
  private _blinkQ: BlinkKey[]
  private _blinkNext: number
  private _anticNext: number
  private _bounceAt: number
  private _def: EmotionDef | null
  private _lastPose: Pose | null
  private _prevPose: Pose | null
  private _transStart: number
  private _transDur: number
  private _emoStart: number
  private _seq: SequenceState | null
  private _active: boolean
  private _touring: boolean
  private _tourTimer: ReturnType<typeof setInterval> | 0
  private readonly _fallbackId: string
  private _idle: IdlePolicy | null
  private _lastActivity: number
  private _dt = 1 / 60
  private readonly _logger: EngineLogger
  private readonly _onFrame: (() => void) | undefined

  get seed(): number {
    return this._seed
  }

  constructor(opts: EngineOptions = {}) {
    this._renderer = createRenderer({
      shape: opts.shape,
      lite: opts.lite != null ? opts.lite : opts.autostart === false,
      viewSize: opts.viewSize,
    })
    this._seed = Math.random() * 100
    this._gaze = { x: 0, y: 0, tx: 0, ty: 0 }
    this._eyeScale = opts.eyeScale || 1
    this._lastTick = 0
    this._spin = null

    this._ringSrc = [EXPR[0]![0], EXPR[0]![1]]
    this._ringDst = [EXPR[0]![0], EXPR[0]![1]]
    this._ringCur = this._ringDst
    this._ringSpring = spring(1)
    this._ringSpeed = 7
    this._exprIdx = 0
    this._poolPos = 0
    this._poolNext = 0
    this._open = spring(1)
    this._blinkQ = []
    this._blinkNext = Infinity
    this._anticNext = 0
    this._bounceAt = -1

    this._def = null
    this._lastPose = null
    this._prevPose = null
    this._transStart = 0
    this._transDur = 0
    this._emoStart = 0
    this._seq = null
    this._active = false
    this._touring = false
    this._tourTimer = 0
    this._fallbackId = opts.fallbackId || FALLBACK_ID
    this._logger = opts.logger ?? silentLogger
    this._onFrame = opts.onFrame
    this._lastActivity = performance.now()
    this._idle = opts.idle
      ? {
          standbyAfter: 60000,
          sleepAfter: 180000,
          standbyId: '02',
          sleepId: '00',
          wakeId: '01',
          ...(opts.idle === true ? {} : opts.idle),
        }
      : null

    this.setEmotion(opts.emotion || this._fallbackId, true)
    if (opts.autostart !== false) this.setActive(true)
    else this.renderStatic()
  }

  get emotionId(): string | null {
    return this._def ? this._def.id : null
  }

  get touring(): boolean {
    return this._touring
  }

  private _resolveDef(id: string): EmotionDef | null {
    const def = config.get(id)
    if (def) return def
    this._logger.warn(`[EmotionBall] 未知表情 ID "${id}"，回退到待机 (${this._fallbackId})`)
    return config.get(this._fallbackId)
  }

  private _beginTransition(def: EmotionDef, now: number): void {
    this._prevPose = this._lastPose ? clonePose(this._lastPose) : null
    this._def = def
    this._emoStart = now
    this._transStart = now
    this._transDur = this._prevPose ? def.transition : 0
    this._seq = def.sequence ? { frames: def.sequence.frames, settle: def.sequence.settle, done: false } : null
  }

  private _scheduleBlinkPool(def: EmotionDef, now: number, prevId: string | null): void {
    this._poolPos = 0
    this._setExpr(def.pool[0]!, def.poolSpeed >= 10 ? 10 : 8)
    this._poolNext = now + rand(def.poolMs[0], def.poolMs[1])
    if (prevId !== null && prevId !== def.id && def.blinkMs) this._blinkNow(now)
    this._blinkNext = def.blinkMs ? now + rand(def.blinkMs[0], def.blinkMs[1]) : Infinity
    this._anticNext = now + rand(2500, 5000)
  }

  private _entryFx(def: EmotionDef): void {
    const fx = def.base.body
    if (fx.ribbons > 0) this.spin(fx.ribbons >= 1 ? 2 : 1)
    if (fx.confetti > 0) this.burst(20)
  }

  setEmotion(id: string, auto = false): boolean {
    const def = this._resolveDef(id)
    if (!def) return false
    const now = performance.now()
    const prevId = this._def ? this._def.id : null
    if (!auto) this._lastActivity = now
    this._beginTransition(def, now)
    this._scheduleBlinkPool(def, now, prevId)
    if (this._active) this._entryFx(def)
    if (!this._active) this.renderStatic()
    return true
  }

  startTour(ids: readonly string[], interval?: number): void {
    this.stopTour()
    if (!ids?.length) return
    const gap = interval || 2500
    this._touring = true
    let i = 0
    this.setEmotion(ids[0]!, true)
    this._tourTimer = setInterval(() => {
      i = (i + 1) % ids.length
      this.setEmotion(ids[i]!, true)
    }, gap)
  }

  stopTour(): void {
    if (this._tourTimer) {
      clearInterval(this._tourTimer)
      this._tourTimer = 0
    }
    this._touring = false
    this._lastActivity = performance.now()
  }

  resetIdle(): this {
    this._lastActivity = performance.now()
    if (this._idle && this.emotionId === this._idle.sleepId) {
      this.setEmotion(this._idle.wakeId ?? this._idle.standbyId, true)
    }
    return this
  }

  setGaze(nx: number, ny: number): this {
    this._gaze.tx = clamp(nx, -1, 1) * 24
    this._gaze.ty = clamp(ny, -1, 1) * 15
    return this
  }

  clearGaze(): this {
    this._gaze.tx = 0
    this._gaze.ty = 0
    return this
  }

  spin(turns?: number, dir?: number): this {
    if (this._spin) return this
    const d = dir || (Math.random() < 0.5 ? -1 : 1)
    this._spin = { x: 0, v: 0, t: Math.max(1, Math.round(turns || 1)) * TAU * d }
    return this
  }

  burst(count?: number): this {
    this._renderer.burst(count ?? 0)
    return this
  }

  bounce(): this {
    if (this._bounceAt < 0) this._bounceAt = performance.now()
    return this
  }

  private _setExpr(index: number, speed?: number): void {
    if (index === this._exprIdx && this._ringSpring.x >= 0.999) return
    const s = clamp(this._ringSpring.x, 0, 1)
    this._ringSrc = [lerpRing(this._ringSrc[0], this._ringDst[0], s), lerpRing(this._ringSrc[1], this._ringDst[1], s)]
    this._ringDst = [EXPR[index]![0], EXPR[index]![1]]
    this._ringSpring.x = 0
    this._ringSpring.v = 0
    this._ringSpring.t = 1
    this._ringSpeed = speed || 7
    this._exprIdx = index
  }

  private _blinkNow(t: number): void {
    this._blinkQ.push({ at: t, v: 0.05 }, { at: t + 70, v: 0.05 }, { at: t + 150, v: 1.08 }, { at: t + 300, v: 1 })
    if (Math.random() < 0.14) {
      this._blinkQ.push({ at: t + 370, v: 0.05 }, { at: t + 480, v: 1 })
    }
  }

  setActive(on: boolean): void {
    if (on === this._active) return
    this._active = on
    if (on) ticker.add(this)
    else ticker.remove(this)
  }

  renderStatic(): void {
    this._transDur = 0
    this._ringSpring.x = 1
    this._ringSpring.v = 0
    this._open.x = this._def ? this._def.openness : 1
    this._open.v = 0
    const seq = this._seq
    this._seq = null
    this.tick(performance.now())
    this._seq = seq
  }

  destroy(): void {
    this.stopTour()
    this.setActive(false)
    this._renderer.destroy()
  }

  tick(now: number): void {
    this._dt = this._lastTick ? clamp((now - this._lastTick) / 1000, 0.001, 0.05) : 1 / 60
    this._lastTick = now
    if (this._idle && !this._touring) this._checkIdle(now)
    const pose = this._compose(now, 0)
    this._renderer.applyPose(pose)
    this._lastPose = pose
    this._onFrame?.()
  }

  private _checkIdle(now: number): void {
    const idle = this._idle
    if (!idle) return
    const elapsed = now - this._lastActivity
    const current = this.emotionId
    if (elapsed >= idle.sleepAfter) {
      if (current !== idle.sleepId) this.setEmotion(idle.sleepId, true)
    } else if (elapsed >= idle.standbyAfter) {
      if (current !== idle.standbyId && current !== idle.sleepId) this.setEmotion(idle.standbyId, true)
    }
  }

  paint(cx: CanvasRenderingContext2D, size: CanvasSize): void {
    this._renderer.draw(cx, size)
  }

  private _compose(now: number, depth: number): Pose {
    const def = this._def
    if (!def) return defaultPose()
    const t = now - this._emoStart
    let pose: Pose

    if (this._seq) {
      const res = this._seqPose(t, now)
      if (res === 'switch') {
        return depth < 4 ? this._compose(now, depth + 1) : clonePose(this._def?.base ?? def.base)
      }
      pose = res ?? clonePose(def.base)
    } else {
      pose = clonePose(def.base)
    }

    this._applyAnims(pose, def, now, t)

    const dt = this._dt || 1 / 60
    this._advanceSchedules(now, def)
    this._stepSprings(dt)
    pose.body.yaw = this._spin ? this._spin.x : 0

    this._applyBounce(now, pose)
    this._composeRing(pose)
    this._composeGaze(pose, def, now, dt)
    this._finishEyes(pose)

    const tt = now - this._transStart
    if (this._transDur > 0 && tt < this._transDur && this._prevPose) {
      pose = lerpPose(this._prevPose, pose, easeInOutCubic(tt / this._transDur))
    }
    return pose
  }

  private _applyAnims(pose: Pose, def: EmotionDef, now: number, t: number): void {
    const br = pose.body.breathe || 0
    if (br) {
      const ph = (TAU * now) / 3600
      pose.body.scale += br * Math.sin(ph)
      pose.body.y += br * 55 * Math.sin(ph + 0.6)
    }
    for (const anim of def.anims) applyAnim(pose, anim, t, this)
  }

  private _composeRing(pose: Pose): void {
    if (this._ringSpring.x < 0.999 || this._ringSpring.v > 0.001 || this._ringSpring.v < -0.001) {
      const rs = clamp(this._ringSpring.x, 0, 1.35)
      this._ringCur = [
        lerpRing(this._ringSrc[0], this._ringDst[0], rs),
        lerpRing(this._ringSrc[1], this._ringDst[1], rs),
      ]
    } else if (this._ringCur !== this._ringDst) {
      this._ringCur = this._ringDst
    }
    pose.left.ring = this._ringCur[0]
    pose.right.ring = this._ringCur[1]
  }

  private _composeGaze(pose: Pose, def: EmotionDef, now: number, dt: number): void {
    const k = 1 - Math.exp(-5.66 * dt)
    const gx = def.gaze !== false ? this._gaze.tx : 0
    const gy = def.gaze !== false ? this._gaze.ty : 0
    this._gaze.x += (gx - this._gaze.x) * k
    this._gaze.y += (gy - this._gaze.y) * k
    pose.left.lookX += this._gaze.x
    pose.right.lookX += this._gaze.x
    pose.left.lookY += this._gaze.y
    pose.right.lookY += this._gaze.y

    if (def.gaze !== false) {
      pose.body.x += this._gaze.x * 0.22
      pose.body.y += this._gaze.y * 0.14
      pose.body.rotate += this._gaze.x * 0.11
      const w = now / 1000
      pose.left.lookX += 1.4 * Math.sin(0.42 * w) + 0.5 * Math.sin(1.0 * w)
      pose.right.lookX += 1.4 * Math.sin(0.42 * w + 1) + 0.5 * Math.sin(1.0 * w + 2)
      pose.left.lookY += 0.9 * Math.sin(0.58 * w)
      pose.right.lookY += 0.9 * Math.sin(0.58 * w + 1)
    }
  }

  private _finishEyes(pose: Pose): void {
    if (this._eyeScale !== 1) {
      pose.left.scaleX *= this._eyeScale
      pose.left.scaleY *= this._eyeScale
      pose.right.scaleX *= this._eyeScale
      pose.right.scaleY *= this._eyeScale
    }
    const openS = clamp(this._open.x, 0.02, 1.5)
    pose.left.open = clamp(pose.left.open, 0, 1.3) * openS
    pose.right.open = clamp(pose.right.open, 0, 1.3) * openS
    pose.left.scaleX = Math.max(pose.left.scaleX, 0.05)
    pose.left.scaleY = Math.max(pose.left.scaleY, 0.05)
    pose.right.scaleX = Math.max(pose.right.scaleX, 0.05)
    pose.right.scaleY = Math.max(pose.right.scaleY, 0.05)
  }

  private _advanceSchedules(now: number, def: EmotionDef): void {
    if (this._active && now >= this._poolNext) {
      if (def.pool.length > 1) {
        this._poolPos = (this._poolPos + 1 + Math.floor(rand(0, def.pool.length - 1))) % def.pool.length
        this._setExpr(def.pool[this._poolPos]!, def.poolSpeed)
      }
      this._poolNext = now + rand(def.poolMs[0], def.poolMs[1])
    }

    if (this._active && def.blinkMs && now >= this._blinkNext) {
      this._blinkNow(now)
      this._blinkNext = now + rand(def.blinkMs[0], def.blinkMs[1])
    }
    let openKey: number | null = null
    while (this._blinkQ.length && now >= this._blinkQ[0]!.at) {
      openKey = this._blinkQ[0]!.v
      this._blinkQ.shift()
    }
    this._open.t = openKey !== null ? openKey : this._blinkQ.length ? this._open.t : def.openness

    if (this._active && def.antics && now >= this._anticNext) {
      if (!this._spin && this._bounceAt < 0) {
        const pick = Math.random()
        if (pick < 0.45) this.spin(1)
        else if (pick < 0.8) this.bounce()
        else this._blinkNow(now)
      }
      this._anticNext = now + rand(9000, 18000)
    }
  }

  private _stepSprings(dt: number): void {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)))
    const j = dt / steps
    for (let si = 0; si < steps; si++) {
      springStep(this._ringSpring, this._ringSpeed, 1, j)
      springStep(this._open, 26, 1, j)
      if (this._spin) {
        springStep(this._spin, 6.2, 1, j)
        if (Math.abs(this._spin.t - this._spin.x) < 0.01 && Math.abs(this._spin.v) < 0.05) {
          this._spin = null
        }
      }
    }
  }

  private _applyBounce(now: number, pose: Pose): void {
    if (this._bounceAt >= 0) {
      const be = (now - this._bounceAt) / 1000
      if (be >= BOUNCE_TOTAL) {
        this._bounceAt = -1
      } else {
        let acc = 0,
          bi = 0
        while (bi < BOUNCE_SEGS.length && be >= acc + BOUNCE_SEGS[bi]!.d) {
          acc += BOUNCE_SEGS[bi]!.d
          bi++
        }
        const seg = BOUNCE_SEGS[Math.min(bi, BOUNCE_SEGS.length - 1)]!
        const bn = (be - acc) / seg.d
        pose.body.y += -4 * seg.h * bn * (1 - bn)
      }
    }
  }

  private _seqPose(t: number, now: number): Pose | 'switch' | null {
    const seq = this._seq
    if (!seq || seq.frames.length === 0) return null
    const frames = seq.frames
    const last = frames[frames.length - 1]!

    if (t >= last.at) {
      if (!seq.done) {
        seq.done = true
        const s = seq.settle
        if (s === 'base') {
          this._prevPose = this._lastPose ? clonePose(this._lastPose) : clonePose(last.pose)
          this._transStart = now
          this._transDur = this._def?.transition || 500
          this._seq = null
          return null
        }
        if (typeof s === 'object' && s.next) {
          this.setEmotion(s.next, true)
          return 'switch'
        }
      }
      return clonePose(last.pose)
    }

    const first = frames[0]!
    if (t <= first.at) return clonePose(first.pose)
    for (let i = 0; i < frames.length - 1; i++) {
      const a = frames[i]!,
        b = frames[i + 1]!
      if (t >= a.at && t < b.at) {
        const k = easeInOutCubic((t - a.at) / (b.at - a.at))
        return lerpPose(a.pose, b.pose, k)
      }
    }
    return clonePose(last.pose)
  }
}

export function createEngine(opts?: EngineOptions): Engine {
  return new Engine(opts)
}
