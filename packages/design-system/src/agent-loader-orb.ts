export type AgentLoaderState = 'thinking' | 'working' | 'waiting'

export interface AgentLoaderDot {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly radius: number
  readonly alpha: number
}

export const AGENT_LOADER_CANVAS = 20
export const AGENT_LOADER_STILL_TIME = 0.6

const HALF = AGENT_LOADER_CANVAS / 2
const TAU = Math.PI * 2
const RADIUS_SCALE = (AGENT_LOADER_CANVAS / 300) ** 0.6
const R_MIN = 0.3

// 几何取自 alma 的 thinking-orbs 0.2.0：20px 预设，thinking 为 solving（rubik），
// working 为 working（orbits），waiting 为 listening（wave）。
const THINKING_SPEED = 1.95
const WORKING_SPEED = 3.9
const WAITING_SPEED = 3.998

const RUBIK_LAT_RINGS = 4
const RUBIK_LON_DENSITY = 12
const RUBIK_MOVE_COUNT = 14
const RUBIK_R_BASE = 0.6 * 1.9
const RUBIK_R_DEPTH = 1.7 * 1.9
const RUBIK_R_ACTIVE = 0.3 * 1.9
const RUBIK_INK_FAR = 0.62
const RUBIK_INK_SPAN = 0.54
const RUBIK_ACTIVE_INK = 0.14
const RUBIK_STEP = 0.42
const RUBIK_PAUSE = 1.2
const RUBIK_SCRAMBLE_SECONDS = 2 * RUBIK_MOVE_COUNT * RUBIK_STEP

const ORBITS_COUNT = 3
const ORBITS_GHOSTS = 10
const ORBITS_PARTICLES = 3
const ORBITS_GHOST_RADIUS = 0.9 * 2.4
const ORBITS_GHOST_ALPHA = 0.5
const ORBITS_GHOST_INK = 0.72
const ORBITS_PARTICLE_RADIUS = 1.2 * 2.4
const ORBITS_PARTICLE_DEPTH_RADIUS = 1.6 * 2.4
const ORBITS_PARTICLE_INK = 0.3
const ORBITS_PARTICLE_DEPTH_INK = 0.22

const WAVE_RINGS = 5
const WAVE_LON_DENSITY = 13
const WAVE_RADIUS = HALF * 0.874
const WAVE_R_BASE = 0.6 * 1.6
const WAVE_R_DEPTH = 1.7 * 1.6
const WAVE_RING_LIFT = 0.105
const WAVE_INK_FAR = 0.66
const WAVE_INK_SPAN = 0.56
const WAVE_INK_BOOST = 0.1
const WAVE_RADIUS_BOOST = 0.4

type Project = (x: number, y: number, z: number) => readonly [number, number, number]

interface RubikMove {
  readonly axis: number
  readonly lo: number
  readonly hi: number
  readonly angle: number
}

interface RubikProgress {
  readonly amounts: readonly number[]
  readonly active: number
}

interface RubikPoint {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly touched: boolean
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function hash(a: number, b: number): number {
  const value = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453
  return value - Math.floor(value)
}

function projection(yaw: number, pitch: number, scale: number): Project {
  const sinYaw = Math.sin(yaw)
  const cosYaw = Math.cos(yaw)
  const sinPitch = Math.sin(pitch)
  const cosPitch = Math.cos(pitch)
  return (x, y, z) => {
    const right = x * cosYaw + z * sinYaw
    const forward = -x * sinYaw + z * cosYaw
    const up = y * cosPitch - forward * sinPitch
    const depth = y * sinPitch + forward * cosPitch
    return [HALF + right * scale, HALF - up * scale, depth]
  }
}

function createDot(x: number, y: number, z: number, radius: number, ink: number, opacity = 1): AgentLoaderDot {
  return { x, y, z, radius: Math.max(R_MIN, radius), alpha: clamp01(ink) * opacity }
}

const RUBIK_MOVES: readonly RubikMove[] = Array.from({ length: RUBIK_MOVE_COUNT }, (_, index) => {
  const axis = Math.min(2, Math.floor(hash(index, 2.3) * 3))
  const lo = -1 + 0.5 * Math.min(3, Math.floor(hash(index, 5.9) * 4))
  const direction = hash(index, 7.7) < 0.5 ? 1 : -1
  return { axis, lo, hi: lo + 0.5, angle: (direction * Math.PI) / 2 }
})

function rubikProgress(time: number): RubikProgress {
  const span = RUBIK_SCRAMBLE_SECONDS + RUBIK_PAUSE
  let elapsed = time % span
  if (elapsed < 0) elapsed += span
  const amounts = new Array<number>(RUBIK_MOVE_COUNT).fill(0)
  if (elapsed >= RUBIK_SCRAMBLE_SECONDS) return { amounts, active: -1 }
  const step = Math.floor(elapsed / RUBIK_STEP)
  const within = (elapsed - step * RUBIK_STEP) / RUBIK_STEP
  const eased = 1 - (1 - Math.min(1, within / 0.7)) ** 3
  if (step < RUBIK_MOVE_COUNT) {
    amounts.fill(1, 0, step)
    amounts[step] = eased
    return { amounts, active: step }
  }
  const move = 2 * RUBIK_MOVE_COUNT - 1 - step
  amounts.fill(1, 0, move)
  amounts[move] = 1 - eased
  return { amounts, active: move }
}

function rotateSlab(x: number, y: number, z: number, axis: number, angle: number): readonly [number, number, number] {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  if (axis === 0) return [x, y * cos - z * sin, y * sin + z * cos]
  if (axis === 1) return [x * cos + z * sin, y, -x * sin + z * cos]
  return [x * cos - y * sin, x * sin + y * cos, z]
}

function rubikScramble(x: number, y: number, z: number, progress: RubikProgress): RubikPoint {
  let px = x
  let py = y
  let pz = z
  let touched = false
  for (const [index, move] of RUBIK_MOVES.entries()) {
    const amount = progress.amounts[index] ?? 0
    if (amount <= 0) continue
    const slab = move.axis === 0 ? px : move.axis === 1 ? py : pz
    if (slab < move.lo || slab >= move.hi) continue
    if (index === progress.active) touched = true
    const rotated = rotateSlab(px, py, pz, move.axis, move.angle * amount)
    px = rotated[0]
    py = rotated[1]
    pz = rotated[2]
  }
  return { x: px, y: py, z: pz, touched }
}

function rubikDots(time: number): AgentLoaderDot[] {
  const project = projection(time * 0.55, 0.35 + 0.1 * Math.sin(time * 0.9), HALF * 0.82)
  const progress = rubikProgress(time)
  const dots: AgentLoaderDot[] = []
  for (let ring = 0; ring <= RUBIK_LAT_RINGS; ring += 1) {
    const latitude = -Math.PI / 2 + (ring / RUBIK_LAT_RINGS) * Math.PI
    const cosLat = Math.cos(latitude)
    const sinLat = Math.sin(latitude)
    const count = Math.max(1, Math.round(Math.abs(cosLat) * RUBIK_LON_DENSITY))
    for (let point = 0; point < count; point += 1) {
      const longitude = (point / count) * TAU
      const scrambled = rubikScramble(cosLat * Math.cos(longitude), sinLat, cosLat * Math.sin(longitude), progress)
      const [x, y, z] = project(scrambled.x, scrambled.y, scrambled.z)
      const depth = (z + 1) / 2
      const radius = (RUBIK_R_BASE + RUBIK_R_DEPTH * depth + (scrambled.touched ? RUBIK_R_ACTIVE : 0)) * RADIUS_SCALE
      const ink = 1 - (RUBIK_INK_FAR - RUBIK_INK_SPAN * depth - (scrambled.touched ? RUBIK_ACTIVE_INK : 0))
      dots.push(createDot(x, y, z, radius, ink))
    }
  }
  return dots
}

function orbitsDots(time: number): AgentLoaderDot[] {
  const project = projection(time * 0.12, 0.3, 1)
  const dots: AgentLoaderDot[] = []
  for (let orbit = 0; orbit < ORBITS_COUNT; orbit += 1) {
    const radiusMix = hash(orbit, 1.7)
    const tiltMix = hash(orbit, 5.2)
    const phaseMix = hash(orbit, 8.9)
    const orbitRadius = HALF * 0.82 * (0.45 + 0.52 * radiusMix)
    const node = radiusMix * TAU
    const polar = Math.acos(2 * tiltMix - 1)
    const px = Math.sin(polar) * Math.cos(node)
    const py = Math.cos(polar)
    const pz = Math.sin(polar) * Math.sin(node)
    let ux = -py
    let uy = px
    const length = Math.max(1e-6, Math.sqrt(ux * ux + uy * uy))
    ux /= length
    uy /= length
    const vx = -pz * uy
    const vy = pz * ux
    const vz = px * uy - py * ux
    const speed = (0.25 + 0.55 * phaseMix) * (phaseMix > 0.5 ? 1 : -1)
    const at = (angle: number): readonly [number, number, number] => {
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      return project((ux * cos + vx * sin) * orbitRadius, (uy * cos + vy * sin) * orbitRadius, vz * sin * orbitRadius)
    }
    for (let ghost = 0; ghost < ORBITS_GHOSTS; ghost += 1) {
      const [x, y, z] = at((ghost / ORBITS_GHOSTS) * TAU)
      const depth = (z / orbitRadius + 1) / 2
      dots.push(
        createDot(
          x,
          y,
          z,
          ORBITS_GHOST_RADIUS * RADIUS_SCALE,
          1 - ORBITS_GHOST_INK,
          ORBITS_GHOST_ALPHA * (0.4 + 0.6 * depth),
        ),
      )
    }
    for (let particle = 0; particle < ORBITS_PARTICLES; particle += 1) {
      const angle = time * speed + (particle / ORBITS_PARTICLES) * TAU + tiltMix * 6
      const [x, y, z] = at(angle)
      const depth = (z / orbitRadius + 1) / 2
      const radius = (ORBITS_PARTICLE_RADIUS + ORBITS_PARTICLE_DEPTH_RADIUS * depth) * RADIUS_SCALE
      const ink = 1 - (ORBITS_PARTICLE_INK - ORBITS_PARTICLE_DEPTH_INK * depth)
      dots.push(createDot(x, y, z, radius, ink))
    }
  }
  return dots
}

function waveDots(time: number): AgentLoaderDot[] {
  const project = projection(time * 0.18, 0.38, 1)
  const dots: AgentLoaderDot[] = []
  for (let ring = 0; ring <= WAVE_RINGS; ring += 1) {
    const latitude = -Math.PI / 2 + (ring / WAVE_RINGS) * Math.PI
    const cosLat = Math.cos(latitude)
    const sinLat = Math.sin(latitude)
    const swell = 0.62 * Math.sin(time * 2.1 - ring * 0.52) + 0.38 * Math.sin(time * 1.27 + ring * 0.83)
    const ringRadius = WAVE_RADIUS * (0.88 + WAVE_RING_LIFT * swell)
    const count = Math.max(1, Math.round(Math.abs(cosLat) * WAVE_LON_DENSITY))
    for (let point = 0; point < count; point += 1) {
      const angle = (point / count) * TAU
      const [x, y, z] = project(
        cosLat * Math.cos(angle) * ringRadius,
        sinLat * ringRadius,
        cosLat * Math.sin(angle) * ringRadius,
      )
      const depth = (z / WAVE_RADIUS + 1) / 2
      const boost = Math.max(0, swell)
      const radius = (WAVE_R_BASE + WAVE_R_DEPTH * depth) * (1 + WAVE_RADIUS_BOOST * boost) * RADIUS_SCALE
      const ink = 1 - (WAVE_INK_FAR - WAVE_INK_SPAN * depth - WAVE_INK_BOOST * boost)
      dots.push(createDot(x, y, z, radius, ink))
    }
  }
  return dots
}

export function agentLoaderSpeed(state: AgentLoaderState): number {
  if (state === 'thinking') return THINKING_SPEED
  if (state === 'working') return WORKING_SPEED
  return WAITING_SPEED
}

export function agentLoaderDots(state: AgentLoaderState, time: number): AgentLoaderDot[] {
  if (state === 'working') return orbitsDots(time)
  if (state === 'waiting') return waveDots(time)
  return rubikDots(time)
}
