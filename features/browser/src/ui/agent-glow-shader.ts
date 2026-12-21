export const AGENT_GLOW_DEFAULTS = Object.freeze({
  intensity: 75,
  hueWidth: 60,
  textGuard: 55,
})

export const AGENT_GLOW_LOOP_SECONDS = 33.6

export const AGENT_GLOW_SHADER = `
struct Uniforms {
  clock: f32,
  hover: f32,
  intensity: f32,
  hueWidth: f32,
  textGuard: f32,
  dark: f32,
  keepCount: f32,
  pointer: vec4f,
  keep0: vec4f,
  keep1: vec4f,
  keep2: vec4f,
  keep3: vec4f,
  keep4: vec4f,
  keep5: vec4f,
  stainCol: vec4f,
  hueA: vec4f,
  hueB: vec4f,
  brightCol: vec4f,
}

const PI: f32 = 3.141592653589793;
const HALF_PI: f32 = 1.5707963267948966;
const K_DEPTH: f32 = 18.0;

fn turn(n: f32) -> f32 {
  return 2.0 * PI * n * uniforms.clock;
}

fn breath(n: f32, phase: f32) -> f32 {
  return 0.5 + 0.5 * sin(turn(n) + phase);
}

fn depthAt(x: f32, y: f32, w: f32, h: f32) -> f32 {
  let s = exp(-x / K_DEPTH) + exp(-(w - x) / K_DEPTH) + exp(-y / K_DEPTH) + exp(-(h - y) / K_DEPTH);
  return max(-K_DEPTH * log(s), 0.0);
}

fn perimeterPoint(s: f32, w: f32, h: f32) -> vec2f {
  let total = max(2.0 * w + 2.0 * h, 1e-6);
  var t = s - floor(s / total) * total;
  if (t < w) {
    return vec2f(t, 0.0);
  }
  t = t - w;
  if (t < h) {
    return vec2f(w, t);
  }
  t = t - h;
  if (t < w) {
    return vec2f(w - t, h);
  }
  t = t - w;
  return vec2f(0.0, h - t);
}

fn perimeterLength(w: f32, h: f32) -> f32 {
  return 2.0 * w + 2.0 * h;
}

struct GlowField {
  stain: f32,
  hue: f32,
  bright: f32,
  comets: f32,
  hueCol: vec3f,
  depth: f32,
}

fn glowAt(x: f32, y: f32, w: f32, h: f32, hueW: f32) -> GlowField {
  let d = depthAt(x, y, w, h);
  let frontS = 22.0 * sin(0.009 * x + turn(3.0)) * cos(0.007 * y - turn(2.0) + 0.6);
  let stain = exp(-max(d - 10.0 - frontS, 0.0) / (1.6 * hueW)) * (0.8 + 0.2 * breath(4.0, 0.0));
  let frontH = 18.0 * sin(0.017 * x - turn(7.0) + 1.3) + 12.0 * sin(0.021 * y + turn(9.0));
  let hue = exp(-max(d - 4.0 - frontH, 0.0) / hueW) * (0.6 + 0.4 * sin(0.008 * x + 0.005 * y + turn(5.0))) * (0.85 + 0.15 * breath(6.0, 1.0));
  let side = smoothstep(-0.22, 0.22, sin(0.006 * x - 0.004 * y + turn(3.0)) + 0.4 * sin(0.011 * y + turn(4.0)));
  let hueCol = mix(uniforms.hueA.rgb, uniforms.hueB.rgb, side);
  let frontB = 9.0 * sin(0.03 * x + turn(13.0)) + 7.0 * sin(0.034 * y - turn(11.0));
  let f1 = 0.5 + 0.5 * sin(0.012 * x - 0.006 * y - turn(8.0) + 0.7);
  let f2 = 0.5 + 0.5 * sin(0.014 * y + 0.004 * x + turn(6.0) + 2.0);
  let field = 0.75 * f1 * f1 + 0.5 * f2 * f2;
  let bright = exp(-max(d - 2.0 - frontB, 0.0) / (0.4 * hueW)) * field * (0.7 + 0.3 * breath(10.0, 2.0));
  let perim = perimeterLength(w, h);
  let c0 = perimeterPoint(fract(uniforms.clock * 6.0) * perim, w, h);
  let c1 = perimeterPoint(fract(uniforms.clock * 6.0 + 0.5) * perim, w, h);
  let g0 = exp(-pow(distance(vec2f(x, y), c0) / 120.0, 2.0));
  let g1 = exp(-pow(distance(vec2f(x, y), c1) / 120.0, 2.0));
  let comets = (g0 + g1) * exp(-d / (0.8 * hueW));
  return GlowField(stain, hue, bright, comets, hueCol, d);
}

fn bayer8(cell: vec2f) -> f32 {
  let x = u32(max(cell.x, 0.0)) & 7u;
  let y = u32(max(cell.y, 0.0)) & 7u;
  var idx = 0u;
  for (var i = 0u; i < 3u; i = i + 1u) {
    let xb = (x >> i) & 1u;
    let yb = (y >> i) & 1u;
    idx = idx | (((xb ^ yb) << (2u * i + 1u)) | (yb << (2u * i)));
  }
  return (f32(idx) + 0.5) / 64.0;
}

fn boxGuard(p: vec2f, r: vec4f) -> f32 {
  let c = r.xy + r.zw * 0.5;
  let hh = max(r.zw * 0.5, vec2f(0.0));
  let d = abs(p - c) - hh;
  let sd = length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
  return 1.0 - smoothstep(-8.0, 64.0, sd);
}

fn guardAt(p: vec2f) -> f32 {
  var g = 0.0;
  if (uniforms.keepCount > 0.5) { g = max(g, boxGuard(p, uniforms.keep0)); }
  if (uniforms.keepCount > 1.5) { g = max(g, boxGuard(p, uniforms.keep1)); }
  if (uniforms.keepCount > 2.5) { g = max(g, boxGuard(p, uniforms.keep2)); }
  if (uniforms.keepCount > 3.5) { g = max(g, boxGuard(p, uniforms.keep3)); }
  if (uniforms.keepCount > 4.5) { g = max(g, boxGuard(p, uniforms.keep4)); }
  if (uniforms.keepCount > 5.5) { g = max(g, boxGuard(p, uniforms.keep5)); }
  return g;
}

fn shade(uv: vec2f) -> vec4f {
  let W = nsh.size.x;
  let H = nsh.size.y;
  if (W <= 0.0 || H <= 0.0) {
    return vec4f(0.0);
  }
  let lp = uv * nsh.size;
  let hover = uniforms.hover;
  let intensity = uniforms.intensity;
  let hueW = max(uniforms.hueWidth, 1.0);
  let textGuard = uniforms.textGuard;
  let midHue = mix(uniforms.hueA.rgb, uniforms.hueB.rgb, 0.5);

  let hasPtr = uniforms.pointer.z > 0.5;
  let ptrLocal = uniforms.pointer.xy;
  let ptrDist = select(0.0, distance(lp, ptrLocal), hasPtr);
  var facing = 0.0;
  if (hasPtr) {
    let fd = ptrDist / max(0.45 * max(W, H), 1.0);
    facing = exp(-fd * fd);
  }

  let glow = glowAt(lp.x, lp.y, W, H, hueW);
  let low = 0.8 + 0.4 * smoothstep(-0.4, 1.0, (lp.y - H * 0.5) / (H * 0.5));
  let guard = guardAt(lp);
  let gf = 1.0 - textGuard * guard;
  let stainG = 1.0 - textGuard * guard * 0.4;
  let pixelG = 1.0 - textGuard * guard * 0.6;
  let cometCol = mix(glow.hueCol, vec3f(1.0), 0.3);
  let lightVec = (glow.hueCol * glow.hue * 0.55 + uniforms.brightCol.rgb * glow.bright * 0.55 + cometCol * glow.comets * 0.5) * low * gf * hover * intensity;
  let stainF = clamp(glow.stain * stainG * hover * intensity, 0.0, 1.0);

  let sheenWave = 0.5 + 0.5 * sin(0.02 * lp.x + 0.013 * lp.y - turn(12.0));
  let sheen = exp(-glow.depth / 7.0) * (0.45 + 0.55 * sheenWave * sheenWave + 1.2 * glow.comets) * (0.8 + 0.2 * breath(14.0, 0.4));
  let white = sheen * (0.35 + 0.5 * facing) * hover * gf * intensity;

  let cellSize = select(3.5, 5.0, uniforms.dark > 0.5);
  let cell = floor(lp / cellSize);
  let pc = (cell + vec2f(0.5)) * cellSize;
  let gp = glowAt(pc.x, pc.y, W, H, hueW);
  let bayer = bayer8(cell);
  let levelDark = clamp(0.55 * gp.hue + 0.9 * gp.bright + 0.8 * gp.comets - 0.12, 0.0, 1.0);
  let litDark = select(0.0, 1.0, levelDark > bayer + 0.02);
  let levelLight = clamp(0.35 * gp.hue + 1.1 * gp.bright + 0.8 * gp.comets - 0.34, 0.0, 1.0);
  let litLight = select(0.0, 1.0, levelLight > bayer + 0.02);
  let f = fract(lp / cellSize) - vec2f(0.5);
  let edgeDist = max(abs(f.x), abs(f.y)) * cellSize;
  let halfCell = 0.35 * cellSize;
  let pxAa = 0.6 / max(nsh.scale, 1.0);
  let sq = 1.0 - smoothstep(halfCell - pxAa, halfCell + pxAa, edgeDist);
  let pixelDarkA = 0.22 * litDark * sq * pixelG * hover * intensity;
  let pixelLightA = 0.16 * litLight * sq * pixelG * hover * intensity;
  let pixelDarkCol = mix(gp.hueCol, vec3f(1.0), 0.45);
  let pixelLightCol = gp.hueCol * 0.85;

  let addLight = vec3f(1.0) - exp(-lightVec * 1.15);
  let darkAdd = addLight + vec3f(white) + pixelDarkCol * pixelDarkA;
  let darkAddA = clamp(max(darkAdd.r, max(darkAdd.g, darkAdd.b)), 0.0, 1.0);
  var dm = uniforms.stainCol.rgb * (stainF * 0.85);
  dm = dm * (1.0 - darkAddA) + darkAdd;
  var dA = stainF * 0.85;
  dA = dA * (1.0 - darkAddA) + darkAddA;

  var lpAcc = midHue * (stainF * 0.22);
  var laAcc = stainF * 0.22;
  let peak = max(lightVec.r, max(lightVec.g, lightVec.b));
  let tintA = (1.0 - exp(-peak * 1.8)) * 0.86;
  let tint = lightVec / max(peak, 1e-5);
  lpAcc = lpAcc * (1.0 - tintA) + tint * tintA;
  laAcc = laAcc * (1.0 - tintA) + tintA;
  lpAcc = lpAcc * (1.0 - pixelLightA) + pixelLightCol * pixelLightA;
  laAcc = laAcc * (1.0 - pixelLightA) + pixelLightA;
  let whiteA = clamp(white * 0.45, 0.0, 1.0);
  lpAcc = lpAcc * (1.0 - whiteA) + vec3f(whiteA);
  laAcc = laAcc * (1.0 - whiteA) + whiteA;

  let dk = clamp(uniforms.dark, 0.0, 1.0);
  let premul = mix(lpAcc, dm, dk);
  let alpha = clamp(mix(laAcc, dA, dk), 0.0, 1.0);
  let color = premul / max(alpha, 1e-4);
  return vec4f(clamp(color, vec3f(0.0), vec3f(1.0)), alpha);
}
`
