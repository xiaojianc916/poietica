/* 吉祥物渲染层：姿态在 applyPose 里投影并更新粒子状态，draw 把结果画到 nsh Canvas。
 * 几何、采样、彩带与撒花算法沿用原版 emotion-ball 的 ball 实现；整段移植保留原函数边界，复杂度上限见 biome.json overrides。 */

import { type CanvasRenderingContext2D, type CanvasSize, Path2D, token } from 'nsh'
import { clamp, rand } from './math'
import type { EyeRing, RingPoint, ShapeKey } from './rings'
import { EB_RINGS } from './rings'
import type { EyePose, Pose, RendererHandle, RendererOptions } from './types'

const RD = EB_RINGS
const EXPR = RD.EXPRESSIONS
const HEAD_C = RD.HEAD_C
const EYE_HALF = RD.EYE_HALF
const STAR_GOLD = RD.STAR_GOLD
const TAU = Math.PI * 2
const ZZZ_FILL = '#A8A296'
const CONFETTI_COLORS = ['#f9705c', '#5b95f0', '#3fbe86', '#f5b13f', '#9a72ee', '#35c3bd']

const STAR_PATH = ((): string => {
  const pts: string[] = []
  for (let e = 0; e < 10; e++) {
    const a = -Math.PI / 2 + (e * Math.PI) / 5
    const r = e % 2 === 0 ? 1 : 0.42
    pts.push(`${(Math.cos(a) * r).toFixed(3)} ${(Math.sin(a) * r).toFixed(3)}`)
  }
  return `M${pts.join('L')}Z`
})()

interface TrailPlane {
  tilt: number
  roll: number
}

interface Orbit {
  lam: number
  lamVel: number
  tilt: number
  roll: number
  rad: number
  radVel: number
  follow: number
  carry: number
  arc: number
}

interface OrbitSample {
  x: number
  y: number
  z: number
  l: number
}

interface Trail {
  o: Orbit
  r: number
  life: number
  ret: number
  hist: OrbitSample[]
  orbitMode: boolean
  hue: number
  hueSpan: number
  hueVel: number
  back: Path2D | null
  front: Path2D | null
  opacity: number
  stops: string[]
  x1: number
  y1: number
  x2: number
  y2: number
}

interface TrailConfig {
  o: Orbit
  r: number
  hue: number
  orbit?: boolean
}

interface ConfettiPiece {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  r: number
  rot: number
  vr: number
  stretch: number
  kind: 'star' | 'round' | 'rect'
  color: string
  opacity: number
  size: number
}

type FrontItem =
  { readonly kind: 'trail'; readonly trail: Trail } | { readonly kind: 'confetti'; readonly piece: ConfettiPiece }

interface EyeFrame {
  path: Path2D
  ring: EyeRing
  c: RingPoint
  visible: boolean
  tx: number
  ty: number
  rot: number
  sx: number
  sy: number
  baseX: number
  baseY: number
}

interface ZzzFrame {
  opacity: number
  size: number
  x: number
  y: number
  rotate: number
}

function r2(v: number): number {
  return Math.round(v * 100) / 100
}

function ringPath(ring: readonly RingPoint[]): string {
  let s = 'M'
  for (let i = 0; i < ring.length; i++) {
    s += `${(i ? 'L' : '') + ring[i]![0].toFixed(2)} ${ring[i]![1].toFixed(2)}`
  }
  return `${s}Z`
}

function centroid(ring: readonly RingPoint[]): RingPoint {
  let x = 0,
    y = 0
  for (let i = 0; i < ring.length; i++) {
    x += ring[i]![0]
    y += ring[i]![1]
  }
  return [x / ring.length, y / ring.length]
}

function hslColor(hue: number, span: number, frac: number): string {
  const value = hue + frac * span
  return `hsl(${(((value % 360) + 360) % 360).toFixed(0)} 56% ${(56 + 11 * frac).toFixed(0)}%)`
}

export function createRenderer(opts: RendererOptions = {}): RendererHandle & {
  readonly draw: (cx: CanvasRenderingContext2D, size: CanvasSize) => void
} {
  const lite = opts.lite === true
  const viewSize = opts.viewSize ?? 144
  const shape = (opts.shape ? RD.SHAPES[opts.shape as ShapeKey] : undefined) ?? RD.SHAPES.blob
  const face = shape.face
  const headRing = shape.ring
  const headPath = new Path2D(ringPath(headRing))

  let minY = 1e9,
    maxY = -1e9,
    minX = 1e9,
    maxX = -1e9
  for (const pt of headRing) {
    if (pt[0] < minX) minX = pt[0]
    if (pt[0] > maxX) maxX = pt[0]
    if (pt[1] < minY) minY = pt[1]
    if (pt[1] > maxY) maxY = pt[1]
  }
  const silMinY = minY,
    silMaxY = maxY
  const SIL_STEP = 2
  const silRows: Array<[number, number]> = []

  function scanRow(y: number): [number, number] {
    let lo = 1e9,
      hi = -1e9
    for (let e = 0; e < headRing.length; e++) {
      const a = headRing[e]!,
        b = headRing[(e + 1) % headRing.length]!
      const y0 = a[1],
        y1 = b[1]
      if ((y0 <= y && y1 >= y) || (y1 <= y && y0 >= y)) {
        const t = y1 === y0 ? 0 : (y - y0) / (y1 - y0)
        const x = a[0] + (b[0] - a[0]) * t
        if (x < lo) lo = x
        if (x > hi) hi = x
      }
    }
    return lo > hi ? [HEAD_C - 4, HEAD_C + 4] : [lo, hi]
  }

  for (let r = 0; r < Math.ceil((silMaxY - silMinY) / SIL_STEP) + 1; r++) {
    silRows.push(scanRow(silMinY + r * SIL_STEP))
  }

  function silAt(y: number): [number, number] {
    const r = Math.round((clamp(y, silMinY, silMaxY) - silMinY) / SIL_STEP)
    return silRows[clamp(r, 0, silRows.length - 1)]!
  }

  const gradCx = minX + 0.38 * (maxX - minX)
  const gradCy = minY + 0.32 * (maxY - minY)
  const gradR = 0.75 * Math.max(maxX - minX, maxY - minY)

  const BASE_C: readonly [RingPoint, RingPoint] = [centroid(EXPR[0]![0]), centroid(EXPR[0]![1])]

  function buildEye(k: 0 | 1): EyeFrame {
    const ring = EXPR[0]![k]
    return {
      path: new Path2D(ringPath(ring)),
      ring,
      c: BASE_C[k],
      visible: true,
      tx: HEAD_C,
      ty: HEAD_C,
      rot: 0,
      sx: 1,
      sy: 1,
      baseX: HEAD_C,
      baseY: HEAD_C,
    }
  }

  const eyeL = buildEye(0)
  const eyeR = buildEye(1)
  const body = { x: HEAD_C, y: HEAD_C, rotate: 0, scale: 1 }
  const zzzFrames: ZzzFrame[] = [
    { opacity: 0, size: 12, x: 0, y: 0, rotate: 0 },
    { opacity: 0, size: 12, x: 0, y: 0, rotate: 0 },
    { opacity: 0, size: 12, x: 0, y: 0, rotate: 0 },
  ]

  const trails: Trail[] = []
  let planes: TrailPlane[] = []
  let planeG = 4
  let baseHue = 0
  let spawnAt: number[] = []
  let spawnCount = 0
  let wasFast = false
  let prevYaw = 0
  let prevNow = 0
  let orbitNextAt = 0
  const confPieces: ConfettiPiece[] = []
  const frontItems: FrontItem[] = []

  function makePlanes(): void {
    planes = []
    const n = Math.random() < 0.45 ? 2 : 3
    const roll0 = rand(-0.9, 0.9)
    for (let pi = 0; pi < n; pi++) {
      planes.push({ tilt: rand(0.16, 0.72), roll: roll0 + pi * (Math.PI / n) + rand(-0.15, 0.15) })
    }
    planeG = Math.round(rand(4, 6))
    baseHue = rand(0, 360)
    spawnCount = 0
  }

  function orbitPoint(o: Orbit, lam: number): OrbitSample {
    const hx = o.rad * Math.sin(lam)
    const hy = -o.rad * Math.cos(lam) * Math.sin(o.tilt)
    const ca = Math.cos(o.roll),
      sa = Math.sin(o.roll)
    return {
      x: HEAD_C + hx * ca - hy * sa,
      y: HEAD_C + hx * sa + hy * ca,
      z: Math.cos(lam) * Math.cos(o.tilt),
      l: lam,
    }
  }

  function createTrail(cfg: TrailConfig): void {
    if (trails.length > 8) return
    const trail: Trail = {
      o: cfg.o,
      r: cfg.r,
      life: 0,
      ret: 0,
      hist: [],
      orbitMode: cfg.orbit === true,
      hue: cfg.hue,
      hueSpan: rand(45, 95) * (Math.random() < 0.5 ? 1 : -1),
      hueVel: rand(18, 42) * (Math.random() < 0.5 ? 1 : -1),
      back: null,
      front: null,
      opacity: 0,
      stops: [],
      x1: 0,
      y1: 0,
      x2: 0,
      y2: 0,
    }
    trails.push(trail)
    frontItems.push({ kind: 'trail', trail })
  }

  function spawnTrail(lam0: number, dir: number): void {
    const pl = planes[spawnCount % planes.length]!
    const tierStep = 38 / Math.max(planeG - 1, 1)
    const rw = planeG <= 3 ? rand(8, 10.5) : planeG === 4 ? rand(6.6, 8.6) : rand(5.6, 7.4)
    createTrail({
      o: {
        lam: lam0,
        lamVel: dir * rand(0.5, 1.1),
        tilt: pl.tilt + rand(-0.04, 0.04),
        roll: pl.roll + rand(-0.05, 0.05),
        rad: 116 + spawnCount * tierStep + rand(-1.5, 1.5),
        radVel: rand(0, 2.5),
        follow: rand(0.74, 0.94),
        carry: 0,
        arc: rand(2.2, 3.4),
      },
      r: rw,
      hue: baseHue + (360 * spawnCount) / Math.max(planeG, 1) + rand(-14, 14),
    })
    spawnCount++
  }

  function spawnOrbit(index: number): void {
    createTrail({
      orbit: true,
      o: {
        lam: rand(0, TAU),
        lamVel: (Math.random() < 0.5 ? -1 : 1) * rand(1.7, 2.3),
        tilt: rand(0.1, 0.22),
        roll: rand(-0.12, 0.12),
        rad: 124 + index * 16,
        radVel: 0,
        follow: 0.8,
        carry: 0,
        arc: rand(2.4, 3.2),
      },
      r: rand(5.5, 7),
      hue: rand(0, 360),
    })
  }

  function buildTrail(pts: readonly OrbitSample[], width: number): { front: string; back: string } {
    const n = pts.length
    const nx: number[] = [],
      ny: number[] = []
    for (let e = 0; e < n; e++) {
      const p0 = pts[e > 0 ? e - 1 : 0]!,
        p1 = pts[e < n - 1 ? e + 1 : n - 1]!
      let dx = p1.x - p0.x,
        dy = p1.y - p0.y
      const h = Math.hypot(dx, dy) || 1
      dx /= h
      dy /= h
      const d = (width * (0.5 + (e / (n - 1)) * 0.5)) / 2
      nx.push(-dy * d)
      ny.push(dx * d)
    }
    function cap(index: number): string {
      const hw = Math.max(Math.hypot(nx[index]!, ny[index]!), 0.2)
      return `A${r2(hw)} ${r2(hw)} 0 0 0 `
    }
    function seg(a: number, b: number): string {
      let s = ''
      for (let k = a; k <= b; k++) s += `${(k === a ? 'M' : 'L') + r2(pts[k]!.x + nx[k]!)} ${r2(pts[k]!.y + ny[k]!)}`
      s += b === n - 1 ? cap(b) : 'L'
      for (let k = b; k >= a; k--) s += `${(k === b ? '' : 'L') + r2(pts[k]!.x - nx[k]!)} ${r2(pts[k]!.y - ny[k]!)}`
      if (a === 0) s += `${cap(0) + r2(pts[0]!.x + nx[0]!)} ${r2(pts[0]!.y + ny[0]!)}`
      return `${s}Z`
    }
    let front = '',
      back = '',
      d0 = 0
    while (d0 < n) {
      const isF = pts[d0]!.z >= 0
      let i2 = d0
      while (i2 + 1 < n && pts[i2 + 1]!.z >= 0 === isF) i2++
      const a2 = Math.max(d0 - 1, 0),
        b2 = Math.min(i2 + 1, n - 1)
      if (b2 > a2) {
        const str = seg(a2, b2)
        if (isF) front += str
        else back += str
      }
      d0 = i2 + 1
    }
    return { front, back }
  }

  function removeTrail(trail: Trail): void {
    const ti = trails.indexOf(trail)
    if (ti >= 0) trails.splice(ti, 1)
    const fi = frontItems.findIndex((item) => item.kind === 'trail' && item.trail === trail)
    if (fi >= 0) frontItems.splice(fi, 1)
  }

  function burst(count: number): void {
    if (lite) return
    const total = count || 20
    for (let i = 0; i < total && confPieces.length < 60; i++) {
      const ang = (i / total) * TAU + rand(-0.35, 0.35)
      const spd = rand(170, 360)
      const star = Math.random() < 0.18
      const round = !star && Math.random() < 0.3
      const kind = star ? 'star' : round ? 'round' : 'rect'
      const color = star
        ? STAR_GOLD
        : (CONFETTI_COLORS[(Math.random() * CONFETTI_COLORS.length) | 0] ?? CONFETTI_COLORS[0]!)
      const piece: ConfettiPiece = {
        x: HEAD_C + Math.cos(ang) * rand(96, 116),
        y: HEAD_C + Math.sin(ang) * rand(96, 116),
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - rand(20, 75),
        life: 0,
        max: rand(0.45, 0.85),
        r: star ? rand(4, 7) : rand(3.5, 8),
        rot: rand(0, 360),
        vr: rand(-260, 260),
        stretch: kind === 'rect' ? 1.9 : 1,
        kind,
        color,
        opacity: 0,
        size: 0,
      }
      confPieces.push(piece)
      frontItems.push({ kind: 'confetti', piece })
    }
  }

  function setBodyTransform(b: Pose['body']): void {
    body.x = HEAD_C + b.x
    body.y = HEAD_C + b.y
    body.rotate = b.rotate || 0
    body.scale = b.scale
  }

  function setEye(eye: EyeFrame, pose: EyePose, k: 0 | 1, yaw: number): void {
    const ring = pose.ring
    if (ring && ring !== eye.ring) {
      eye.ring = ring
      eye.path = new Path2D(ringPath(ring))
      eye.c = centroid(ring)
    }
    const base = eye.c || BASE_C[k]
    const open = clamp(pose.open, 0.02, 2.4)
    const sy = clamp(pose.scaleY * open * face.eye, 0.02, 2.4)
    const sxBase = pose.scaleX * face.eye

    const halfH = EYE_HALF * sy + 2
    let ey0 = HEAD_C + face.y + (base[1] - HEAD_C) * face.sy + pose.y + pose.lookY
    ey0 = clamp(ey0, silMinY + halfH, silMaxY - halfH)

    const sil = silAt(ey0)
    const cx0 = (sil[0] + sil[1]) / 2
    const hw = Math.max((sil[1] - sil[0]) / 2, 12)

    const ox = face.x + (base[0] - HEAD_C) * face.sx + pose.x + pose.lookX
    const theta = clamp(ox / hw, -1.15, 1.15)
    const total = theta + (yaw || 0)
    const cn = Math.cos(total)
    if (cn <= 0.02) {
      eye.visible = false
      return
    }
    eye.visible = true
    const ex = cx0 + hw * Math.sin(total) * 0.985
    const dyN = (ey0 - HEAD_C) / 130
    const fy = Math.sqrt(1 - dyN * dyN * 0.22)
    eye.tx = ex
    eye.ty = ey0
    eye.rot = pose.rotate
    eye.sx = sxBase * cn
    eye.sy = sy * fy
    eye.baseX = base[0]
    eye.baseY = base[1]
  }

  function updateZzz(now: number, zzz: number): void {
    const on = zzz > 0
    for (let z = 0; z < zzzFrames.length; z++) {
      const frame = zzzFrames[z]!
      if (!on) {
        frame.opacity = 0
        continue
      }
      const zp = (now * 0.00033 + z / 3) % 1
      frame.opacity = (zp < 0.18 ? zp / 0.18 : 1 - (zp - 0.18) / 0.82) * 0.8 * zzz
      frame.size = 12 + zp * 11
      frame.x = 180 + zp * 34 + 4 * Math.sin(zp * 9)
      frame.y = 48 - zp * 42
      frame.rotate = -10 + zp * 14
    }
  }

  function updateSpin(now: number, dt: number, yaw: number): { fast: boolean; dir: number; dYaw: number; vel: number } {
    let dYaw = yaw - prevYaw
    if (!Number.isFinite(dYaw) || Math.abs(dYaw) > 1.2) dYaw = 0
    prevYaw = yaw
    const vel = dYaw / dt
    const fast = Math.abs(vel) >= 0.9
    const dir = vel >= 0 ? 1 : -1

    if (fast && !wasFast) {
      makePlanes()
      spawnAt = []
      for (let q = 0; q < planeG; q++) spawnAt.push(now + q * rand(55, 105))
    }
    if (!fast) spawnAt.length = 0
    wasFast = fast
    if (Math.abs(vel) >= 5) {
      while (spawnAt.length && now >= spawnAt[0]!) {
        spawnAt.shift()
        spawnTrail(yaw - rand(0, 0.18) * dir, dir)
      }
    }
    return { fast, dir, dYaw, vel }
  }

  function refillOrbit(now: number, orbit: number): boolean {
    const want = (orbit || 0) > 0
    if (want && now >= orbitNextAt) {
      let count = 0
      for (const trail of trails) if (trail.orbitMode) count++
      if (count < 2) spawnOrbit(count)
      orbitNextAt = now + 700
    }
    return want
  }

  function advanceTrailHistory(o: Orbit, trail: Trail, dir: number): void {
    const hist = trail.hist
    const lastL = hist.length ? hist[hist.length - 1]!.l : o.lam - 0.001 * dir
    const dl = o.lam - lastL
    const steps = Math.min(Math.ceil(Math.abs(dl) / 0.09), 24)
    for (let st = 1; st <= steps; st++) hist.push(orbitPoint(o, lastL + (dl * st) / steps))
    if (!hist.length) hist.push(orbitPoint(o, o.lam))

    const span = o.arc * (1 - trail.ret * trail.ret * (3 - 2 * trail.ret))
    while (hist.length > 2 && Math.abs(o.lam - hist[0]!.l) > span) hist.shift()
    const over = Math.abs(o.lam - hist[0]!.l) - span
    if (hist.length >= 2 && over > 0) {
      const tl = hist[0]!.l + (o.lam - hist[0]!.l >= 0 ? 1 : -1) * over
      hist[0] = orbitPoint(o, tl)
    }
    if (hist.length > 48) hist.splice(0, hist.length - 48)
  }

  function paintTrailGradient(trail: Trail, hist: OrbitSample[]): void {
    const hue = trail.hue + trail.hueVel * trail.life
    const stops: string[] = []
    for (let si = 0; si < 5; si++) {
      const frac = si / 4
      stops.push(hslColor(hue, trail.hueSpan, frac))
    }
    trail.stops = stops
    const tail = hist[0]!,
      head = hist[hist.length - 1]!
    trail.x1 = tail.x
    trail.y1 = tail.y
    trail.x2 = head.x
    trail.y2 = head.y
  }

  function updateTrails(dt: number, fast: boolean, dir: number, dYaw: number, vel: number, orbitWant: boolean): void {
    for (let ti = trails.length - 1; ti >= 0; ti--) {
      const rb = trails[ti]!
      rb.life += dt
      const retract = rb.orbitMode ? !orbitWant : !fast || rb.life > 5
      rb.ret = clamp(rb.ret + (retract ? dt / 0.5 : -dt / 0.35), 0, 1)
      if (retract && rb.ret >= 1) {
        removeTrail(rb)
        continue
      }
      const o = rb.o
      if (rb.orbitMode) {
        o.lam += o.lamVel * dt + dYaw * o.follow
      } else if (fast) {
        o.carry = vel * o.follow
        o.lam += dYaw * o.follow + o.lamVel * dt
      } else {
        o.lam += (o.carry + o.lamVel) * dt
        o.carry *= Math.exp(-2.6 * dt)
        o.lamVel *= Math.exp(-2.6 * dt)
      }
      o.rad += o.radVel * dt

      advanceTrailHistory(o, rb, dir)
      const hist = rb.hist
      const zHead = Math.cos(o.lam) * Math.cos(o.tilt)
      const pz = 0.72 + 0.28 * clamp(zHead, 0, 1)
      let grow = Math.min(rb.life / 0.34, 1)
      grow = grow * grow * (3 - 2 * grow)
      const width = rb.r * pz * 1.7 * grow * (1 - 0.72 * rb.ret * rb.ret)
      const fade = Math.min(rb.life / 0.26, 1)

      if (hist.length < 2 || width < 0.5) {
        rb.back = null
        rb.front = null
        rb.opacity = 0
        continue
      }
      const dstr = buildTrail(hist, width)
      rb.back = dstr.back === '' ? null : new Path2D(dstr.back)
      rb.front = dstr.front === '' ? null : new Path2D(dstr.front)
      rb.opacity = fade
      paintTrailGradient(rb, hist)
    }
  }

  function updateConfetti(dt: number): void {
    for (let ci = confPieces.length - 1; ci >= 0; ci--) {
      const pc = confPieces[ci]!
      pc.life += dt
      if (pc.life >= pc.max) {
        confPieces.splice(ci, 1)
        const fi = frontItems.findIndex((item) => item.kind === 'confetti' && item.piece === pc)
        if (fi >= 0) frontItems.splice(fi, 1)
        continue
      }
      pc.x += pc.vx * dt
      pc.y += pc.vy * dt
      const drag = 0.94 ** (60 * dt)
      pc.vx *= drag
      pc.vy = pc.vy * drag + 40 * dt
      pc.rot += pc.vr * dt
      const u = pc.life / pc.max
      const fd = u < 0.1 ? u / 0.1 : (1 - (u - 0.1) / 0.9) ** 1.7
      pc.opacity = fd
      pc.size = Math.max(pc.r * (1 - 0.4 * u), 0.5)
    }
  }

  function applyPose(pose: Pose): void {
    const b = pose.body
    const now = performance.now()
    setBodyTransform(b)
    setEye(eyeL, pose.left, 0, b.yaw || 0)
    setEye(eyeR, pose.right, 1, b.yaw || 0)
    if (lite) return

    const dt = prevNow ? clamp((now - prevNow) / 1000, 0.001, 0.05) : 1 / 60
    prevNow = now
    updateZzz(now, b.zzz)
    const spin = updateSpin(now, dt, b.yaw || 0)
    const orbitWant = refillOrbit(now, b.orbit)
    updateTrails(dt, spin.fast, spin.dir, spin.dYaw, spin.vel, orbitWant)
    updateConfetti(dt)
  }

  function drawTrail(cx: CanvasRenderingContext2D, trail: Trail, path: Path2D | null): void {
    if (path === null || trail.opacity <= 0) return
    const grad = cx.createLinearGradient(trail.x1, trail.y1, trail.x2, trail.y2)
    const last = trail.stops.length - 1
    for (let i = 0; i < trail.stops.length; i++) {
      grad.addColorStop(i / last, trail.stops[i]!)
    }
    cx.globalAlpha = trail.opacity
    cx.fillStyle = grad
    cx.fill(path)
    cx.globalAlpha = 1
  }

  function drawConfetti(cx: CanvasRenderingContext2D, piece: ConfettiPiece): void {
    if (piece.opacity <= 0) return
    cx.save()
    cx.translate(piece.x, piece.y)
    cx.rotate((piece.rot * Math.PI) / 180)
    cx.scale(piece.size, piece.size * piece.stretch)
    cx.globalAlpha = piece.opacity
    cx.fillStyle = piece.color
    if (piece.kind === 'star') {
      cx.fill(new Path2D(STAR_PATH))
    } else if (piece.kind === 'round') {
      cx.beginPath()
      cx.arc(0, 0, 1, 0, TAU)
      cx.fill()
    } else {
      cx.beginPath()
      cx.roundRect(-0.5, -0.5, 1, 1, 0.24)
      cx.fill()
    }
    cx.restore()
  }

  function drawEye(cx: CanvasRenderingContext2D, eye: EyeFrame, eyeColor: string): void {
    if (!eye.visible) return
    cx.save()
    cx.translate(eye.tx, eye.ty)
    if (eye.rot) cx.rotate((eye.rot * Math.PI) / 180)
    cx.scale(eye.sx, eye.sy)
    cx.translate(-eye.baseX, -eye.baseY)
    cx.fillStyle = eyeColor
    cx.fill(eye.path)
    cx.restore()
  }

  function draw(cx: CanvasRenderingContext2D, size: CanvasSize): void {
    const bodyHi = token('cp-mascot-body-highlight')
    const bodyBase = token('cp-mascot-body')
    const bodyShade = token('cp-mascot-body-shade')
    const eyeColor = token('cp-mascot-eye')

    cx.clearRect(0, 0, size.width, size.height)
    /* 彩带与撒花会超出 viewBox，按固定主体尺寸居中绘制，画布多出的区域作为出血区避免裁切。 */
    const scale = viewSize / 259
    const offX = (size.width - viewSize) / 2
    const offY = (size.height - viewSize) / 2
    cx.save()
    cx.translate(offX, offY)
    cx.scale(scale, scale)
    cx.translate(15, 15)

    if (!lite) {
      for (const trail of trails) drawTrail(cx, trail, trail.back)
    }

    cx.save()
    cx.translate(body.x, body.y)
    cx.rotate((body.rotate * Math.PI) / 180)
    cx.scale(body.scale, body.scale)
    cx.translate(-HEAD_C, -HEAD_C)
    const grad = cx.createRadialGradient(gradCx, gradCy, 0, gradCx, gradCy, gradR)
    grad.addColorStop(0, bodyHi)
    grad.addColorStop(0.62, bodyBase)
    grad.addColorStop(1, bodyShade)
    cx.fillStyle = grad
    cx.fill(headPath)
    drawEye(cx, eyeL, eyeColor)
    drawEye(cx, eyeR, eyeColor)
    cx.restore()

    if (!lite) {
      cx.textAlign = 'center'
      cx.textBaseline = 'alphabetic'
      cx.fillStyle = ZZZ_FILL
      for (const frame of zzzFrames) {
        if (frame.opacity <= 0) continue
        cx.save()
        cx.translate(frame.x, frame.y)
        cx.rotate((frame.rotate * Math.PI) / 180)
        cx.globalAlpha = frame.opacity
        cx.font = `italic 700 ${frame.size.toFixed(1)}px 'Space Grotesk', 'Noto Sans SC', sans-serif`
        cx.fillText('z', 0, 0)
        cx.restore()
      }
      for (const item of frontItems) {
        if (item.kind === 'trail') drawTrail(cx, item.trail, item.trail.front)
        else drawConfetti(cx, item.piece)
      }
    }
    cx.restore()
  }

  return {
    applyPose,
    burst,
    destroy(): void {
      trails.length = 0
      confPieces.length = 0
      frontItems.length = 0
    },
    draw,
  }
}
