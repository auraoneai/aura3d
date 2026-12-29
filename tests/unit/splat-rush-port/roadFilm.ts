import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { PaintBlobs, PAINT_BUDGETS, RoadDebris, type PanelBreak } from "../../../examples/shared/road-fx";

/**
 * Runs the thrown paint and the broken blocks through the scanner of "aura3d film qa", drawn as plain discs on a flat road
 * from the chase camera. It covers these effects alone, not the finished picture.
 */
const W = 160, H = 90, FPS = 60, EYE = { y: 5.4, z: 9 }, PITCH = Math.atan2(5.4, 19), FOCAL = H / 2 / Math.tan((55 / 2) * (Math.PI / 180));
type Rgb = readonly [number, number, number];
const code = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const project = (x: number, y: number, z: number) => {
  const dy = y - EYE.y, dz = EYE.z - z, depth = dz * Math.cos(PITCH) - dy * Math.sin(PITCH), up = dy * Math.cos(PITCH) + dz * Math.sin(PITCH);
  return { depth, sx: W / 2 + (FOCAL * x) / depth, sy: H / 2 - (FOCAL * up) / depth };
};

export function film(road: Rgb, trail: Rgb | null, seconds: number, draw: (frame: number, disc: (m: Float32Array, i: number, rgb: Rgb) => void) => void) {
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3);
  const put = (x: number, y: number, c: Rgb): void => { const o = (y * W + x) * 3; rgb[o] = code(c[0]); rgb[o + 1] = code(c[1]); rgb[o + 2] = code(c[2]); };
  for (let f = 0; f < seconds * FPS; f++) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const angle = PITCH + Math.atan2(y + 0.5 - H / 2, FOCAL), ground = EYE.y / Math.tan(Math.max(0.02, angle)), wx = ((x + 0.5 - W / 2) / FOCAL) * Math.hypot(ground, EYE.y) * Math.cos(angle - PITCH);
      put(x, y, trail && EYE.z - ground > 0 && Math.abs(wx) < 1.4 ? trail : road);
    }
    draw(f, (m, i, c) => {
      const o = i * 16, p = project(m[o + 12]!, m[o + 13]!, m[o + 14]!);
      if (p.depth < 1) return;
      const rx = (FOCAL * Math.hypot(m[o]!, m[o + 1]!, m[o + 2]!)) / 2 / p.depth, ry = (FOCAL * Math.max(Math.hypot(m[o + 4]!, m[o + 5]!, m[o + 6]!), 0.4 * Math.hypot(m[o + 8]!, m[o + 9]!, m[o + 10]!))) / 2 / p.depth;
      for (let y = Math.max(0, Math.floor(p.sy - ry)); y <= Math.min(H - 1, p.sy + ry); y++) for (let x = Math.max(0, Math.floor(p.sx - rx)); x <= Math.min(W - 1, p.sx + rx); x++) {
        if (((x + 0.5 - p.sx) / Math.max(0.5, rx)) ** 2 + ((y + 0.5 - p.sy) / Math.max(0.5, ry)) ** 2 <= 1) put(x, y, c);
      }
    });
    scanner.push(rgb);
  }
  return scanner.finish("effect");
}

export const paintFilm = (road: Rgb, paint: Rgb, speed: number, every: number) => {
  const blobs = new PaintBlobs(PAINT_BUDGETS.full.blobs, 4, 0.05);
  let travelled = 0, since = 9;
  return film(road, paint, 6, (f, disc) => {
    travelled += speed / FPS; since += 1 / FPS;
    if (f % Math.round(every * FPS) === 0) { blobs.hit({ x: 0, y: 0.6, road: -travelled, rgb: paint, speed }, PAINT_BUDGETS.full.perHit, false, since >= 1.5); if (since >= 1.5) since = 0; }
    blobs.step(1 / FPS, travelled);
    for (let i = 0; i < blobs.capacity; i++) disc(blobs.matrices, i, [blobs.rgba[i * 4]!, blobs.rgba[i * 4 + 1]!, blobs.rgba[i * 4 + 2]!]);
  });
};

export const breakFilm = (road: Rgb, panels: readonly Omit<PanelBreak, "speed">[], speed: number, every: number) => {
  let matrices: Float32Array = new Float32Array(0), rgba: Float32Array | undefined, travelled = 0, n = 0;
  const node = { setInstanceMatrices: (m: Float32Array, _n: number, c?: Float32Array) => { matrices = m; rgba = c; }, setVisible: () => undefined };
  const debris = new RoadDebris({ tier: "full", resolve: () => node, halfRoad: 4, seed: 9, reducedMotion: () => false });
  return film(road, null, 6, (f, disc) => {
    travelled += speed / FPS;
    if (f % Math.round(every * FPS) === 0) debris.breakPanel({ ...panels[n++ % panels.length]!, speed });
    debris.step(1 / FPS, travelled);
    for (let i = 0; i < matrices.length / 16; i++) disc(matrices, i, [rgba![i * 4]!, rgba![i * 4 + 1]!, rgba![i * 4 + 2]!]);
  });
};
