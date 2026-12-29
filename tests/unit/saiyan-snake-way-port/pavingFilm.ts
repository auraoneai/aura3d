import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { stoneLight } from "../../../examples/saiyan-snake-way-port/art/paving";
import { flowAmount, rushAmount, smooth01 } from "../../../examples/saiyan-snake-way-port/art/flashSafety";
import { CHASE_CAMERA } from "../../../examples/saiyan-snake-way-port/world";

type Rgb = readonly [number, number, number];
/** Colour of the road at x across and s along (m); `px` is the size of a pixel there, `near` the 0..1 calming by distance. */
export type Stone = (x: number, s: number, px: readonly [number, number], near: number, speed: number) => Rgb;
const linear = (hex: string): Rgb => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as unknown as Rgb;
export const JADE = linear("#78dec4"), GOLD = linear("#f4c254");
/** The near road without stonework as displayed, read from the brighter of the two real-GPU pictures. */
export const PLAIN: Rgb = [0.55, 0.6, 0.63];
/** Brightness of the cloud bank beside the road, from the same picture. */
const CLOUDS: Rgb = [0.355, 0.355, 0.355];
const lum = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

export const calmStones: Stone = (x, s, px, near, speed) => stoneLight(PLAIN, x, s, px, near * flowAmount(speed), rushAmount(speed), JADE, GOLD);
/** The paving of the live site: dark jade joints at full strength, bond rows every 1.6 m. The control that must fail. */
export const liveStones: Stone = (x, s, px) => {
  const row = Math.floor(s / 1.6), u = (((x / 0.8 + (row % 2) * 0.5) % 1) + 1) % 1, v = s / 1.6 - row, away = Math.min(Math.min(u, 1 - u) * 0.8, Math.min(v, 1 - v) * 1.6);
  const joint = 1 - smooth01(0.02, 0.08 + Math.max(px[0], px[1]), away), dark = Math.abs(x) < 3.7 ? joint : 0;
  return PLAIN.map((c, i) => c + (JADE[i]! * 0.48 - c) * dark) as unknown as Rgb;
};

export interface PavingFilm { readonly passed: boolean; readonly peak: number; /** Largest brightness change of one scanner cell within a second. */ readonly swing: number }

/** One picture of the straight road from the chase camera, linear RGB, row by row from the top. */
export function pavingFrame(stone: Stone, W: number, H: number, at: number, lane: number, speed: number, out: Float32Array, beside: Rgb = CLOUDS): void {
  const pitch = Math.atan2(CHASE_CAMERA.rise - CHASE_CAMERA.aim, CHASE_CAMERA.ahead + CHASE_CAMERA.backBase), t = Math.tan((31 * Math.PI) / 180), c = Math.cos(pitch), n = Math.sin(pitch);
  for (let y = 0; y < H; y++) {
    const up = (1 - ((y + 0.5) / H) * 2) * t, down = n - up * c, k = down > 0.004 ? CHASE_CAMERA.rise / down : 0, z = (c + up * n) * k, dist = Math.hypot(z, CHASE_CAMERA.rise);
    const px = [(k * 2 * t) / H, (k * k * 2 * t) / H / CHASE_CAMERA.rise] as const, near = 1 - smooth01(13, 30, dist);
    for (let x = 0; x < W; x++) {
      const across = (((x + 0.5) / W) * 2 - 1) * t * (W / H) * k + lane, rgb = k > 0 && k < 150 && Math.abs(across) < 5.4 ? stone(across, at - CHASE_CAMERA.backBase + z, px, near, speed) : beside;
      out.set(rgb, (y * W + x) * 3);
    }
  }
}

/**
 * Two seconds at `speed` through the scanner of "aura3d film qa"; `weave` changes lanes without a pause. `beside` is the colour
 * next to the road: give it the plain road's own, and only the stonework can change the picture, not the moving road edge.
 */
export function pavingFilm(stone: Stone, speed: number, weave: boolean, beside: Rgb = CLOUDS): PavingFilm {
  const W = 192, H = 108, FPS = 60, CELLS = [32, 24] as const, scanner = new FilmScanner(W, H, FPS), light = new Float32Array(W * H * 3), rgb = new Uint8Array(W * H * 3), history: Float32Array[] = [];
  let lane = 0, swing = 0;
  for (let f = 0; f < 120; f++) {
    const target = weave ? [0, 2.3, 0, -2.3][Math.floor(f / 15) % 4]! : 0;
    lane += (target - lane) * (1 - Math.exp(-10 / FPS));
    pavingFrame(stone, W, H, 40 + (f * speed) / FPS, lane, speed, light, beside);
    const cells = new Float32Array(CELLS[0] * CELLS[1]), count = new Uint16Array(cells.length);
    for (let i = 0; i < W * H; i++) {
      const cell = Math.floor((Math.floor(i / W) * CELLS[1]) / H) * CELLS[0] + Math.floor(((i % W) * CELLS[0]) / W);
      cells[cell]! += lum([light[i * 3]!, light[i * 3 + 1]!, light[i * 3 + 2]!]); count[cell]!++;
      for (let k = 0; k < 3; k++) { const v = Math.min(1, light[i * 3 + k]!); rgb[i * 3 + k] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); }
    }
    history.push(cells.map((v, i) => v / count[i]!));
    scanner.push(rgb);
  }
  for (let i = 0; i < CELLS[0] * CELLS[1]; i++) {
    let low = Infinity, high = -Infinity;
    for (const cells of history.slice(60)) { low = Math.min(low, cells[i]!); high = Math.max(high, cells[i]!); }
    swing = Math.max(swing, high - low);
  }
  const report = scanner.finish("paving");
  return { passed: report.passed, peak: report.flash.peakGeneral, swing };
}
