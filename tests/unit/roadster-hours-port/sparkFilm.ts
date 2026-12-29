import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { RUSH_METRES, RUSH_TAPS, createGroundRushFrame, groundRushFrame } from "../../../examples/roadster-hours-port/art/groundRush";
import type { PlumeStyle } from "../../../examples/roadster-hours-port/materials";

/**
 * Two seconds of boost sparks behind the roadster at top speed on a dark road, as WebGL2 draws them: the maths of PLUME_VERTEX and
 * PLUME_FRAGMENT on the CPU, then the ground smear of art/groundRush.ts, then the scanner of "aura3d film qa". No tone mapping,
 * bloom or scenery, so it compares sparks with each other; the GPU gave about twice its area.
 */
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const fract = (v: number): number => v - Math.floor(v), ph1 = (x: number): number => fract(Math.sin(x * 91.3458) * 47453.5453);
const encode = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const light = (c: ArrayLike<number>, o = 0): number => 0.2126 * c[o]! + 0.7152 * c[o + 1]! + 0.0722 * c[o + 2]!;

export interface SparkFilm { readonly area: number; readonly peak: number; /** Mean light the sparks add to a frame. */ readonly glow: number }

export function sparkFilm(style: PlumeStyle, near: readonly [number, number]): SparkFilm {
  const W = 320, H = 180, FPS = 57, SPEED = 74, FOV = 66, eye = [0, 2.65, 8.5] as const, look = [0, 0.45, -11.5] as const;
  let state = 99;
  const random = (): number => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296, seeds = Array.from({ length: 160 }, () => [random(), random(), random()] as const);
  const l = Math.hypot(look[1] - eye[1], look[2] - eye[2]), fy = (look[1] - eye[1]) / l, fz = (look[2] - eye[2]) / l, half = Math.tan((FOV * Math.PI) / 360);
  const rush = groundRushFrame(createGroundRushFrame(), { eye, look, up: [0, 1, 0], fov: FOV, aspect: W / H }, [0, 0, -1], [0, 0.6, 0], 3.1, SPEED);
  const car = (u: number, v: number): number => Math.sqrt(Math.hypot(((u - rush.car[0]) / rush.car[2]) ** 2, ((v - rush.car[1]) / rush.car[3]) ** 2));
  const scanner = new FilmScanner(W, H, FPS), bytes = new Uint8Array(W * H * 3), plain = new Float32Array(W * H * 3), shown = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = (((x + 0.5) / W) * 2 - 1) * half * (W / H), down = fy - fz * (1 - ((y + 0.5) / H) * 2) * half, k = down < 0 ? -eye[1] / down : 0;
    plain.set(k > 0 && k < 400 ? (Math.abs(sx * k) < 5.5 ? [0.018, 0.03, 0.1] : [0.17, 0.2, 0.2]) : [0.1, 0.16, 0.3], (y * W + x) * 3);
  }
  let glow = 0;
  for (let f = 0; f < 2 * FPS; f++) {
    shown.set(plain);
    for (const s of seeds) {
      const life = style.life[0] + (style.life[1] - style.life[0]) * s[0], turns = ((20 + f / FPS) * (0.75 + 0.5 * s[1])) / life + s[2] * 7, cycle = Math.floor(turns), ph = fract(turns), age = ph * life;
      const r = [ph1(s[0] * 13 + cycle * 1.31), ph1(s[1] * 17 + cycle * 2.17), ph1(s[2] * 19 + cycle * 3.07)] as const;
      const x = (r[0] - 0.5) * (style.width + age * style.spread * 2) + (ph1(r[0] * 5) - 0.5) * age * style.spread, y = 0.28 + age * style.lift + r[2] * 0.35 - eye[1];
      const z = 2.1 + SPEED * age * style.trail + (r[1] - 0.2) * 1.2 + (ph1(r[2] * 7) - 0.5) * age * style.spread - eye[2], depth = y * fy + z * fz;
      if (depth < 0.1) continue;
      const cx = ((x / depth / half / (W / H) + 1) / 2) * W, cy = ((1 - (z * fy - y * fz) / depth / half) / 2) * H;
      const radius = Math.min((220 * H) / 360, Math.max(1, ((style.size[0] + (style.size[1] - style.size[0]) * ph) * (0.7 + 0.6 * r[1]) * H * 0.5) / half / depth)) / 2;
      const power = Math.max(0, 1 - ph) ** 1.4 * smooth(0, 0.06, ph) * smooth(near[0], near[1], depth) * (0.8 + 0.5 * (1 - ph) * style.glow);
      for (let py = Math.max(0, Math.floor(cy - radius)); py <= Math.min(H - 1, cy + radius); py++) for (let px = Math.max(0, Math.floor(cx - radius)); px <= Math.min(W - 1, cx + radius); px++) {
        const d = ((px + 0.5 - cx) / radius) ** 2 + ((py + 0.5 - cy) / radius) ** 2;
        if (d < 1) for (let c = 0; c < 3; c++) shown[(py * W + px) * 3 + c]! += style.color[c]! * power * (1 - d) ** 2;
      }
    }
    for (let i = 0; i < shown.length; i++) shown[i] = Math.min(1, shown[i]!);
    for (let i = 0; i < shown.length; i += 3) glow += (light(shown, i) - light(plain, i)) / (W * H * 2 * FPS);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W, v = 1 - (y + 0.5) / H, o = (y * W + x) * 3, below = rush.vanish[1] - v, ground = smooth(0, 0.05, below), side = smooth(0.3, 0.6, Math.hypot((u - rush.vanish[0]) * 1.6, below)) * (1 - ground);
      let amount = Math.max(ground, side) * smooth(0.72, 0.9, car(u, v)) * rush.strength;
      const metres = rush.ground / Math.max(below, 0.001), sum = [0, 0, 0];
      let total = 0;
      for (let i = 0; i < RUSH_TAPS && amount > 0.002; i++) {
        const t = (i + 0.5) / RUSH_TAPS, k = (1 - 0.2 * t) * (1 - ground) + (metres / (metres + RUSH_METRES * t)) * ground, clamp = (q: number): number => Math.min(0.999, Math.max(0.001, q));
        const tu = clamp(rush.vanish[0] + (u - rush.vanish[0]) * k), tv = clamp(rush.vanish[1] + (v - rush.vanish[1]) * k), j = (Math.min(H - 1, Math.floor((1 - tv) * H)) * W + Math.floor(tu * W)) * 3, w = smooth(1, 1.3, car(tu, tv)) + 1e-4;
        for (let c = 0; c < 3; c++) sum[c]! += shown[j + c]! * w;
        total += w;
      }
      amount *= smooth(0.02, 0.3, total / RUSH_TAPS);
      const luma = light(sum) / Math.max(total, 1e-4), shoulder = 1 + ((luma > 0.1 ? (0.1 + 0.15 * (1 - Math.exp(-(luma - 0.1) / 0.15))) / luma : 1) - 1) * ground;
      for (let c = 0; c < 3; c++) bytes[o + c] = encode(shown[o + c]! * (1 - amount) + (amount > 0 ? (sum[c]! / total) * shoulder * amount : 0));
    }
    scanner.push(bytes);
  }
  const spans = scanner.finish("sparks").flash.spans;
  return { area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), peak: Math.max(0, ...spans.map((s) => s.peakFlashesPerSecond)), glow };
}
