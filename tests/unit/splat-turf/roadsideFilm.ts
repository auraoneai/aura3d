import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { EDGE_X, roadsidePropPose } from "../../../apps/showcase-splat-turf/src/world";
import { addScenery } from "../../../apps/showcase-splat-turf/src/scenery";
import type { Batch } from "../../../examples/shared/runner-kit/index";

/**
 * Draws the real lamp, pennant and island meshes from the chase camera at a road speed and runs them through the scanner of
 * "aura3d film qa": flat colours, clouds, deck and dark kerb behind them, no motion smear, so it errs on the strict side.
 */
const W = 192, H = 108, FPS = 60, SEGMENTS = 220;
const PITCH = Math.atan2(4.5, 19), C = Math.cos(PITCH), S = Math.sin(PITCH), FOCAL = H / 2 / Math.tan((55 / 2) * (Math.PI / 180));
const byte = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const CLOUD = [205, 215, 226], DECK = [203, 190, 172], KERB = [62, 44, 98];

export function roadsideFilm(speed: number, seconds: number, only: readonly string[] = ["posts", "bulbs", "pennants", "islets"]): { readonly area: number; readonly seconds: number } {
  const batches = new Map<string, Batch>(), handle = new Proxy({}, { get: () => () => handle }) as never;
  const scenery = addScenery({ add: () => undefined } as never, (id, batch) => { batches.set(id, batch); }, {} as never, SEGMENTS, EDGE_X);
  const scanner = new FilmScanner(W, H, FPS), rgb = new Uint8Array(W * H * 3), depth = new Float32Array(W * H), base = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const up = (H / 2 - y - 0.5) / FOCAL, down = S - up * C, d = down > 1e-3 ? 5 / down : 1e4, wx = Math.abs(((x + 0.5 - W / 2) / FOCAL) * d);
    base.set(wx < EDGE_X - 0.15 ? DECK : wx < EDGE_X + 0.2 ? KERB : CLOUD, (y * W + x) * 3);
  }
  const rows = Array.from({ length: SEGMENTS }, () => -1);
  const p = new Float32Array(9);
  for (let f = 0; f < seconds * FPS; f++) {
    const distance = 200 + (speed * f) / FPS;
    for (let i = 0; i < SEGMENTS; i++) {
      let row = i;
      while (row < distance - 20) row += SEGMENTS;
      if (rows[i] === row) continue;
      rows[i] = row;
      scenery.placeSegment(i, row);
      for (const side of [0, 1]) { const prop = roadsidePropPose(row, side); if (prop) scenery.placeIslet(row, side, prop.x, prop.sc); }
    }
    scenery.update(() => handle, distance, distance, f / FPS, false);
    rgb.set(base); depth.fill(1e9);
    for (const id of only) {
      const { positions, tones, mesh } = batches.get(id)!;
      for (let t = 0; t < mesh.indices.length; t += 3) {
        let seen = true;
        for (let k = 0; k < 3; k++) {
          const v = mesh.indices[t + k]! * 3, y = positions[v + 1]! - 5, z = 9 - positions[v + 2]! - distance, d = z * C - y * S;
          if (d < 0.5 || d > 70) { seen = false; break; }
          p[k * 3] = W / 2 + (FOCAL * positions[v]!) / d; p[k * 3 + 1] = H / 2 - (FOCAL * (y * C + z * S)) / d; p[k * 3 + 2] = d;
        }
        if (!seen) continue;
        const [ax, ay, ad, bx, by, bd, cx, cy, cd] = p as unknown as number[], area = (bx! - ax!) * (cy! - ay!) - (by! - ay!) * (cx! - ax!);
        if (Math.abs(area) < 1e-6) continue;
        const tone = mesh.indices[t]! * 3;
        for (let y = Math.max(0, Math.ceil(Math.min(ay!, by!, cy!) - 0.5)); y < Math.min(H, Math.max(ay!, by!, cy!) + 0.5); y++) for (let x = Math.max(0, Math.ceil(Math.min(ax!, bx!, cx!) - 0.5)); x < Math.min(W, Math.max(ax!, bx!, cx!) + 0.5); x++) {
          const u = ((bx! - x - 0.5) * (cy! - y - 0.5) - (by! - y - 0.5) * (cx! - x - 0.5)) / area, v = ((cx! - x - 0.5) * (ay! - y - 0.5) - (cy! - y - 0.5) * (ax! - x - 0.5)) / area, w = 1 - u - v;
          if (u < 0 || v < 0 || w < 0) continue;
          const at = y * W + x, d = u * ad! + v * bd! + w * cd!;
          if (d >= depth[at]!) continue;
          depth[at] = d;
          for (let k = 0; k < 3; k++) rgb[at * 3 + k] = byte(tones![tone + k]! * 0.85);
        }
      }
    }
    scanner.push(rgb);
  }
  const spans = scanner.finish("roadside").flash.spans.filter((s) => s.kind === "general");
  return { area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), seconds: spans.filter((s) => s.violation).reduce((sum, s) => sum + (s.endFrame - s.startFrame + 1) / FPS, 0) };
}
