import { seededRandom } from "@aura3d/engine/procedural";
import { FilmScanner } from "../../../../packages/aura3d-cli/src/film-qa/scanner";
import { PAD_CENTER, RING_GATES, worldHeight } from "../../src/gameplay/course-data";
import { FLIGHT_DT } from "../../src/gameplay/flight";
import { PatrolSortie } from "../../src/gameplay/sortie";
import { patrolPoseFor } from "../../src/scene";
import { SeaImpacts } from "../../src/seaImpacts";
import { FOAM_NEAR } from "../../src/whiteWater";

/**
 * Films the autoplay patrol without a GPU: the real flight, chase camera and impacts over a plain sea and sky, in display
 * colours sampled from a GPU picture. No cliffs, waves, lighting, sparks or post effects, so a pass here is not a pass of the game.
 */
type V = [number, number, number];
const NEAR: V = [1, 88, 141], FAR: V = [177, 209, 223], SKY: V = [190, 200, 215], FOAM: V = [186, 196, 202], SPRAY: V = [200, 208, 213], SMOKE: V = [112, 104, 95], PLANE: V = [150, 125, 110];
const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const linear = (code: number): number => { const c = code / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const display = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const LINEAR = Float64Array.from({ length: 256 }, (_, i) => linear(i));

export interface SeaFrame { readonly second: number; readonly rgb: Uint8Array; /** Share of the picture that spray, white water and wreckage cover. */ readonly cover: number; /** Width of what they cover, as a share of the picture's. */ readonly width: number }

export async function seaFilm(from: number, to: number, width = 160, height = 120, each?: (frame: SeaFrame) => void) {
  const sortie = await PatrolSortie.createAsync(1), fx = new SeaImpacts("full", worldHeight), film = new FilmScanner(width, height, 30), rgb = new Uint8Array(width * height * 3), depth = new Float32Array(width * height), mark = new Uint8Array(width * height);
  const random = seededRandom(5), lumps = Array.from({ length: 13 }, () => random()), frames: { second: number; cover: number; width: number }[] = [];
  const nodes = { get: () => undefined };
  for (let i = 0; i * FLIGHT_DT < to && sortie.active; i++) {
    for (const event of sortie.step({} as never, false, true).events) {
      if (event.type !== "drone-down") continue;
      const gate = RING_GATES[sortie.rings.nextRing]?.position ?? PAD_CENTER;
      fx.wreck(event.at, [gate[0] - event.at[0], 0, gate[2] - event.at[2]], sortie.flight.speed);
    }
    const { position: eye, target, fov } = patrolPoseFor(sortie.flight as never) as unknown as { position: V; target: V; fov: number };
    fx.frame(nodes as never, FLIGHT_DT, false, eye);
    const second = i * FLIGHT_DT;
    if (second < from || i % 2) continue;
    const tan = Math.tan((fov * Math.PI) / 360), aspect = width / height, f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]], l = Math.hypot(f[0]!, f[1]!, f[2]!);
    const fw: V = [f[0]! / l, f[1]! / l, f[2]! / l], flat = Math.hypot(fw[0], fw[2]), rt: V = [-fw[2] / flat, 0, fw[0] / flat], up: V = [-fw[1] * rt[2], flat, fw[1] * rt[0]];
    mark.fill(0);
    const paint = (o: number, c: V, a: number, seen: boolean): void => {
      for (let k = 0; k < 3; k++) { const at = o * 3 + k; rgb[at] = display(LINEAR[rgb[at]!]! * (1 - a) + LINEAR[c[k]!]! * a); }
      if (seen && a > 0.3) mark[o] = 1;
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const a = (((x + 0.5) / width) * 2 - 1) * tan * aspect, b = (1 - ((y + 0.5) / height) * 2) * tan, o = y * width + x;
      const ray: V = [fw[0] + rt[0] * a + up[0] * b, fw[1] + up[1] * b, fw[2] + rt[2] * a + up[2] * b], t = ray[1] < -1e-3 ? -eye[1] / ray[1] : Infinity;
      depth[o] = t;
      const far = smooth(30, 500, t);
      for (let k = 0; k < 3; k++) rgb[o * 3 + k] = t === Infinity ? SKY[k]! : NEAR[k]! + (FAR[k]! - NEAR[k]!) * far;
      if (t > 400) continue;
      const wx = eye[0] + ray[0] * t, wz = eye[2] + ray[2] * t;
      for (let q = 0; q < fx.white.capacity; q++) {
        const n = q * 12, strength = fx.white.normals[n]!;
        if (strength <= 0) continue;
        const half = (fx.white.positions[n + 3]! - fx.white.positions[n]!) / 2, r = Math.hypot(wx - fx.white.positions[n]! - half, wz - fx.white.positions[n + 2]! - half) / half;
        // The shader's ragged rim and lace, each at its average.
        if (r < 1) paint(o, FOAM, (1 - smooth(0.5, 0.86, r)) * (1 - (0.12 + 0.63 * fx.white.normals[n + 2]!) * 0.5) * strength * 0.86 * (FOAM_NEAR.least + (1 - FOAM_NEAR.least) * smooth(FOAM_NEAR.thin, FOAM_NEAR.full, t)), true);
      }
    }
    const disc = (x: number, y: number, z: number, hx: number, hy: number, c: V, alpha: number, soft: boolean, seen: boolean): void => {
      const e = [x - eye[0], y - eye[1], z - eye[2]], d = e[0]! * fw[0] + e[1]! * fw[1] + e[2]! * fw[2];
      if (d < 1 || alpha < 0.01) return;
      const cx = ((1 + (e[0]! * rt[0] + e[2]! * rt[2]) / d / tan / aspect) * width) / 2, cy = ((1 - (e[0]! * up[0] + e[1]! * up[1] + e[2]! * up[2]) / d / tan) * height) / 2, w = ((hx / d / tan / aspect) * width) / 2, h = ((hy / d / tan) * height) / 2;
      for (let j = Math.max(0, Math.ceil(cy - h - 0.5)); j <= Math.min(height - 1, cy + h - 0.5); j++) for (let i2 = Math.max(0, Math.ceil(cx - w - 0.5)); i2 <= Math.min(width - 1, cx + w - 0.5); i2++) {
        const r = Math.hypot((i2 + 0.5 - cx) / w, (j + 0.5 - cy) / h), o = j * width + i2;
        if (r < 1 && d < depth[o]! + 3) paint(o, c, soft ? alpha * (1 - smooth(0.25, 1, r)) : alpha, seen);
      }
    };
    for (const [pool, c, seen] of [[fx.spray, SPRAY, true], [fx.smoke, SMOKE, false]] as const) for (let q = 0; q < pool.capacity; q++) {
      const n = q * 12, half = Math.abs(pool.normals[n]!);
      if (pool.normals[n + 2]! > 0) disc(pool.positions[n]!, pool.positions[n + 1]!, pool.positions[n + 2]!, half * (0.85 + 0.2 * lumps[q % 13]!), half, c, pool.normals[n + 2]!, true, seen);
    }
    for (let q = 0; q < fx.budget.pieces; q++) {
      const m = q * 16, M = fx.matrices, half = (a: number): number => (Math.abs(M[m]! * a) || 0);
      if (fx.state[q] === 0 || half(1) < 1e-3 && Math.abs(M[m + 8]!) < 1e-3) continue;
      const c = [0, 1, 2].map((k) => display(fx.rgba[q * 4 + k]! * 0.8)) as V;
      const across = [0, 4, 8].reduce((sum, k) => sum + Math.abs(M[m + k]! * rt[0] + M[m + k + 2]! * rt[2]), 0) / 2, tall = [0, 4, 8].reduce((sum, k) => sum + Math.abs(M[m + k]! * up[0] + M[m + k + 1]! * up[1] + M[m + k + 2]! * up[2]), 0) / 2;
      disc(M[m + 12]!, M[m + 13]!, M[m + 14]!, across, tall, c, 1, false, true);
    }
    const p = sortie.flight.position;
    disc(p[0], p[1], p[2], 1.9, 0.5, PLANE, 1, false, false);
    let count = 0, left = width, right = -1;
    for (let o = 0; o < mark.length; o++) if (mark[o]) { count++; const x = o % width; left = Math.min(left, x); right = Math.max(right, x); }
    const frame = { second, cover: count / mark.length, width: right < left ? 0 : (right - left + 1) / width };
    frames.push(frame);
    film.push(rgb);
    each?.({ ...frame, rgb });
  }
  const { flash } = film.finish("patrol");
  return { frames, spans: flash.spans.filter((span) => span.violation), area: Math.max(0, ...flash.spans.map((span) => span.peakAreaFraction)) };
}
