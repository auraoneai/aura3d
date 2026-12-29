import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { ROCK_CALM, ROCK_LAYERS } from "../../../apps/showcase-heatsink-port/src/shaders";
import { LOOKS } from "../../../apps/showcase-heatsink-port/src/art/look";
import { GROUND_AMBIENT, SKY_AMBIENT, SUN_COLOR, SUN_DIR } from "../../../apps/showcase-heatsink-port/src/materials";

/**
 * TERRAIN_FRAGMENT evaluated on the CPU for one flat rock surface that passes the chase camera, checked by the scanner of
 * "aura3d film qa". Fog, cast shadows, glow pools, reflections and the post stack are left out; `gain` stands for exposure.
 * It measures the rock's own strata, bumps and crevices, not the finished picture.
 */
export type Calm = { readonly near: number; readonly far: number; readonly noise: number; readonly macro: number; readonly fine: number; readonly bump: number; /** brightness step of the painted layers */ readonly layers: number };
type V3 = readonly [number, number, number];

const W = 128, H = 72, FPS = 60;
const fract = (v: number): number => v - Math.floor(v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const unit = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function hash21(x: number, y: number): number { let a = fract(x * 123.34), b = fract(y * 456.21); const d = a * (a + 45.32) + b * (b + 45.32); a += d; b += d; return fract(a * b); }
function noise2(x: number, y: number): number {
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  return mix(mix(hash21(i, j), hash21(i + 1, j), u), mix(hash21(i, j + 1), hash21(i + 1, j + 1), u), v);
}
function hash31(x: number, y: number, z: number): number { let a = fract(x * 127.1), b = fract(y * 311.7), c = fract(z * 74.7); const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fract((a + b) * c); }
function noise3(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = x - i, g = y - j, h = z - k, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), w = h * h * (3 - 2 * h);
  const at = (a: number, b: number, c: number): number => hash31(i + a, j + b, k + c);
  return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v), mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w);
}
function fbm3(x: number, y: number, z: number): number { let a = 0.5, s = 0; for (let i = 0; i < 4; i++) { s += a * noise3(x, y, z); x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; z = z * 2.03 + 23.4; a *= 0.5; } return s; }
function ridged(x: number, y: number): number { let a = 0.5, s = 0; for (let i = 0; i < 3; i++) { s += a * (1 - Math.abs(noise2(x, y) * 2 - 1)); x = x * 2.07 + 11.3; y = y * 2.07 + 11.3; a *= 0.5; } return s * 1.15; }
function hexRock(x: number, y: number): number {
  const turned = (h: number, k: number, ox: number, oy: number): number => { const a = h * 6.2831853, c = Math.cos(a), s = Math.sin(a); return ridged((c * x + s * y) * k + h * ox, (-s * x + c * y) * k + h * oy); };
  const h = hash21(Math.floor(x * 0.065), Math.floor(y * 0.065)), h2 = hash21(Math.floor(x * 0.065 + 0.5) + 13.7, Math.floor(y * 0.065 + 0.5) + 5.1);
  const w = smooth(0.15, 0.95, Math.max(Math.abs(fract(x * 0.065) - 0.5), Math.abs(fract(y * 0.065) - 0.5)) * 2);
  return mix(turned(h, 0.095, 19.3, 7.7), turned(h2, 0.145, 11.1, 23.9), w * 0.55);
}

interface Rock { layer: number; h0: number; macro: number; shelf: number; fine: number; relief: number }
function rockAt(p: V3, n: V3, near: number, calm: Calm): Rock {
  const b = n.map((v) => v ** 4), sum = b[0]! + b[1]! + b[2]! + 1e-5;
  let h0 = ((b[0]! > 0.001 ? b[0]! * hexRock(p[2], p[1] * 1.35) : 0) + (b[1]! > 0.001 ? b[1]! * hexRock(p[0], p[2]) : 0) + (b[2]! > 0.001 ? b[2]! * hexRock(p[0], p[1] * 1.35) : 0)) / sum;
  const raw = h0, y = p[1] + fbm3(p[0] * 0.014, p[1] * 0.014, p[2] * 0.014) * 16;
  const layer = Math.max(-1, Math.min(1, 0.5 * Math.sin(y * 0.92 + raw * 2.4) + 0.32 * Math.sin(y * 2.75 + raw * 4.2) + 1.1 * (raw - 0.55)));
  h0 = mix(h0, 0.55, calm.noise * near);
  const macro = mix(0.5 + 0.5 * Math.sin(y * 0.28 + Math.sin(y * 0.11) * 1.8), 0.5, calm.macro * near);
  const shelf = mix(0.5 + 0.5 * Math.sin(y * 0.92 + h0 * 2.4), 0.5, calm.fine * near), fine = mix(0.5 + 0.5 * Math.sin(y * 2.75 + h0 * 4.2), 0.5, calm.fine * near);
  return { layer, h0, macro, shelf, fine, relief: h0 * 0.58 + shelf * 0.28 + fine * 0.14 };
}

const look = LOOKS.twilight, sun = unit(SUN_DIR as V3), flatSun = unit([sun[0], 0, sun[2]]);
/** Relative luminance of the lit rock. `n` and two unit tangents span the surface; `foot` is the size of a pixel on it. */
function shade(p: V3, eye: V3, n: V3, tu: V3, tv: V3, foot: number, calm: Calm): number {
  const d = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
  const near = 1 - smooth(calm.near, calm.far, d), rock = rockAt(p, n, near, calm);
  const along = (t: V3): number => (rockAt([p[0] + t[0] * foot, p[1] + t[1] * foot, p[2] + t[2] * foot], n, near, calm).relief - rock.relief) / foot;
  const k = 6.2 * (1 - smooth(55, 290, d)) * (1 - calm.bump * near), gu = k * along(tu), gv = k * along(tv);
  const N = unit([n[0] - gu * tu[0] - gv * tv[0], n[1] - gu * tu[1] - gv * tv[1], n[2] - gu * tu[2] - gv * tv[2]]);
  const variety = fbm3(p[0] * 0.019 + 4.1, p[1] * 0.019 + 1.3, p[2] * 0.019 + 8.7);
  const a = smooth(0.18, 0.72, rock.h0 * 0.65 + rock.macro * 0.35), b = smooth(0.32, 0.84, rock.macro * 0.55 + variety * 0.45) * 0.78, c = smooth(0.58, 0.92, rock.shelf) * (0.45 + 0.55 * smooth(0.3, 0.8, n[1]));
  const tint = Math.min(1.25, Math.max(0.52, (look.lit.rockTint[0] * 0.299 + look.lit.rockTint[1] * 0.587 + look.lit.rockTint[2] * 0.114) * 1.35));
  const grain = (0.76 + 0.34 * rock.fine) * (0.88 + 0.24 * noise2(p[0] * 1.6 + p[1] * 0.85, p[2] * 1.6)) * tint;
  const cavity = smooth(0.24, 0.78, rock.relief), slope = (1 - Math.min(1, Math.max(0, n[1]))) ** 1.6;
  const V = unit([eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]]), rim = (1 - Math.min(1, Math.max(0, dot(N, V)))) ** 2.8, warm = Math.max(0, dot(N, sun));
  const bounce = Math.max(dot(N, flatSun), 0) * (1 - Math.abs(N[1])) + 0.25 * Math.max(-N[1], 0), top = Math.max(N[1], 0), up = N[1] * 0.5 + 0.5;
  const weights = [0.2126, 0.7152, 0.0722], palette = [[0.16, 0.56, 0.76, 0.88], [0.08, 0.19, 0.34, 0.54], [0.09, 0.11, 0.15, 0.26]];
  const haze = (1 - smooth(0, 48, Math.max(p[1] + 12, 0))) * 0.18;
  let light = 0;
  for (let i = 0; i < 3; i++) {
    const [w, x, y, z] = palette[i]! as [number, number, number, number], albedo = mix(mix(mix(w, x, a), y, b), z, c) * grain;
    const lit = albedo * (mix(GROUND_AMBIENT[i]!, SKY_AMBIENT[i]!, up) * look.shade.ambientGain + SUN_COLOR[i]! * warm * look.shade.sunGain + look.lit.bounce[i]! * bounce + look.lit.topFill[i]! * top) * look.lit.scale;
    light += weights[i]! * (lit * 1.32 * (0.68 + 0.44 * cavity) + [0.98, 0.44, 0.14][i]! * warm * (0.28 + rim * 0.72) * (0.35 + 0.65 * slope) + [0.1, 0.22, 0.36][i]! * rim * slope * (1 - warm) * 0.45 + [0.62, 0.24, 0.09][i]! * haze);
  }
  return light * (1 + calm.layers * rock.layer * near);
}

export const CALM: Calm = { ...ROCK_CALM, layers: ROCK_LAYERS.light };
/** The shader before this change (build 5eebf38f82). */
export const BEFORE: Calm = { near: 70, far: 230, noise: 0, macro: 0, fine: 0.75, bump: 0, layers: 0 };

export interface Pass { readonly surface: "wall" | "ground"; readonly side: 1 | -1; readonly speed: number; readonly seconds: number; readonly gain: number; readonly start: number }

/** Films the surface: a wall 34 m beside the road (the closest a rock may stand), or the shoulder 5 m below the camera. */
export function rockFilm(calm: Calm, pass: Pass) {
  const scanner = new FilmScanner(W, H, FPS), frame = new Uint8Array(W * H * 3), code = new Uint8Array(1025);
  for (let i = 0; i <= 1024; i++) { const v = i / 1024; code[i] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); }
  const tan = Math.tan((74 * Math.PI) / 360), wall = pass.surface === "wall", n: V3 = wall ? [-pass.side, 0, 0] : [0, 1, 0], tu: V3 = [0, 0, 1], tv: V3 = wall ? [0, 1, 0] : [1, 0, 0], first = new Float32Array(W * H);
  let sum = 0, count = 0, swing = 0;
  for (let f = 0; f < pass.seconds * FPS; f++) {
    const eye: V3 = [0, 6, pass.start + (f * pass.speed) / FPS];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = ((x + 0.5) / W * 2 - 1) * tan * (W / H), dy = (1 - ((y + 0.5) / H) * 2) * tan, o = (y * W + x) * 3;
      const t = wall ? (34 * pass.side) / dx : -5 / dy;
      let light = 0.1;
      if (t > 0.5 && t < 400) {
        const p: V3 = [eye[0] + dx * t, eye[1] + dy * t, eye[2] + t];
        light = Math.min(1, shade(p, eye, n, tu, tv, Math.max(0.02, (t * tan * 2) / H), calm) * pass.gain);
        if (f % 6 === 0) { sum += light; count++; swing += Math.abs(light - first[y * W + x]!); first[y * W + x] = light; }
      }
      frame[o] = frame[o + 1] = frame[o + 2] = code[Math.round(light * 1024)]!;
    }
    scanner.push(frame);
  }
  const report = scanner.finish("rock"), bad = report.flash.spans.filter((s) => s.violation);
  return { flagged: bad.reduce((s, b) => s + b.endFrame - b.startFrame + 1, 0) / FPS, peak: report.flash.peakGeneral, area: Math.max(0, ...report.flash.spans.map((s) => s.peakAreaFraction)), mean: sum / Math.max(1, count), swing: swing / Math.max(1, count) };
}
