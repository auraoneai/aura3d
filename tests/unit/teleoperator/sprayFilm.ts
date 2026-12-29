/**
 * The hands-free drive with the car's own spray on the CPU, for the flash scanner: road, lane paint, puddles (waterFilm.ts),
 * mist, water fans and drops, with the pieces `createRoadSpray` really writes. Colours are matched to a GPU clip of the dusk
 * street in which a splash flashed (10.0 to 11.3 s). Left out: houses, traffic and its spray, people, HUD and rings.
 */
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { inPuddle } from "../../../apps/showcase-teleoperator/src/puddles";
import { createRoadSpray, type RoadSprayOptions } from "../../../apps/showcase-teleoperator/src/roadSpray";
import { CAR_DRAW_Z, INTERSECTION_STRIDE_Z, SCENE_CAM_FOV_DEG, SCENE_CAM_POS, SCENE_CAM_TARGET, viewX } from "../../../apps/showcase-teleoperator/src/rules";
import { FAN, fanTint } from "../../../apps/showcase-teleoperator/src/waterFan";
import { hash, noise, waterAt, type Spot } from "./waterFilm";

/** SPRAY_WIDTH=640 draws the size the flash check records, for looking at frames. */
export const W = Number(process.env.SPRAY_WIDTH ?? 160), H = (W * 9) / 16;
const tan = Math.tan((SCENE_CAM_FOV_DEG * Math.PI) / 360), dy = SCENE_CAM_TARGET[1] - SCENE_CAM_POS[1], dz = SCENE_CAM_TARGET[2] - SCENE_CAM_POS[2], len = Math.hypot(dy, dz), fy = dy / len, fz = dz / len;
const encode = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const fract = (v: number): number => v - Math.floor(v), clamp = (v: number): number => Math.min(1, Math.max(0, v));
interface Written { matrices?: Float32Array; colors?: Float32Array; position?: Float32Array; normal?: Float32Array; color?: Float32Array; at?: readonly number[]; fade?: number }

/** What reaches the screen of a water colour: the lit, tone-mapped fans and drops of the clip against their style colour. */
const LIT = 0.42;
/** Unlit colours reach the screen at this share (measured on the mist). */
const UNLIT = 0.78;
const smooth = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** The fragment shader of waterFan.ts: brightness and cover at (x, y) in -1..1 of a streak. */
export function streakAt(seed: number, row: number, rows: number, x: number, y: number, height: number, fade: number): readonly [number, number] {
  const high = 1 - row / (rows - 1), torn = noise(x * 2.6 + seed * 7.3, y * 1.1 + row * 3.7);
  const film = (1 - smooth(0.1, 1, Math.hypot(x, y))) * smooth(0.1, 0.8, torn) * mix(FAN.foot, FAN.rim, high);
  let drops = 0;
  for (let i = 0; i < 3; i++) {
    const kx = seed + i * 17.3, ky = row + i * 5.1, size = mix(0.07, 0.2, hash(kx + 11.9, ky + 11.9));
    drops = Math.max(drops, 1 - smooth(size * 0.4, size, Math.hypot(x - (hash(kx, ky) * 1.4 - 0.7), (y - (hash(kx + 31.7, ky + 31.7) * 1.4 - 0.7)) * 1.4)));
  }
  return [0.86 + 0.14 * torn, Math.max(film, drops * FAN.drops * smooth(0.1, 0.7, high)) * smooth(0, 0.2, height) * fade];
}
export type SprayLook = Omit<RoadSprayOptions, "id" | "tier" | "vehicles" | "inPuddle" | "mist">;
export interface SprayFilm { readonly violations: readonly string[]; readonly area: number; readonly splashes: readonly number[]; /** Mean share of the frame that a splash changes clearly, over its first 0.5 s. */ readonly seen: number }

/** `bright` scales the picture; `each` gets every frame. */
/** Road users for the traffic's own spray, one list per frame (the sim's `users`). */
export type Traffic = readonly (readonly { readonly laneX: number; readonly z: number; readonly direction: number; readonly speed: number; readonly width: number; readonly length: number }[])[];

export async function sprayFilm(spots: readonly Spot[], look: SprayLook, o: { readonly bright?: number; readonly from?: number; readonly splash?: boolean; /** Leaves out drops and foam. */ readonly fansOnly?: boolean; readonly traffic?: Traffic; readonly each?: (bytes: Uint8Array, t: number) => void } = {}): Promise<SprayFilm> {
  const spray = createRoadSpray({ id: "film", tier: "full", vehicles: 1 + (o.traffic?.[0]?.length ?? 0), inPuddle, mist: [0.46, 0.45, 0.47], ...look }), written = new Map<string, Written>(), slot = (id: string): Written => { let w = written.get(id); if (!w) written.set(id, w = {}); return w; };
  const nodes = { get: (id: string) => ({ setVisible() {}, setUniform: (name: string, value: number) => { if (name === "fanFade") slot(id).fade = value; }, setPosition: (...at: number[]) => { slot(id).at = at; }, setInstanceMatrices: (m: Float32Array, _n: number, c?: Float32Array) => { const w = slot(id); w.matrices = m; w.colors = c; }, updateAttribute: (name: "position" | "normal" | "color", u: { array: Float32Array }) => { slot(id)[name] = u.array; } }) } as never;
  const scanner = new FilmScanner(W, H, 60), bytes = new Uint8Array(W * H * 3), picture = new Float32Array(W * H * 3), times: number[] = [];
  let changed = 0, counted = 0;
  for (const [n, s] of spots.entries()) {
    if (n % 60 === 0) await new Promise((next) => setImmediate(next)); // the test worker has to answer its runner
    const before = spray.splashes;
    spray.vehicle(0, 1 / 60, s.x, s.z + CAR_DRAW_Z, 0, -1, s.speed, 1.83, 3.9);
    o.traffic?.[n]?.forEach((u, i) => { const vz = u.z - s.z; spray.vehicle(1 + i, 1 / 60, u.laneX, u.z, 0, -u.direction, u.speed, u.width, u.length, vz < 18 && vz > -220 ? Math.min(1, Math.max(0, 1 + vz / 60)) : 0); });
    spray.frame(nodes, 1 / 60);
    if (spray.splashes > before) times.push(s.t); // the traffic's count too: a splash anywhere
    if (s.t < (o.from ?? 0)) continue;
    const ox = viewX(0, s.x);
    for (let i = 0; i < W * H; i++) {
      const px = (((i % W) + 0.5) / W * 2 - 1) * tan * W / H, py = (1 - (Math.floor(i / W) + 0.5) / H * 2) * tan, ry = fy - py * fz, rz = fz + py * fy;
      let c: number[] = [0.12, 0.14, 0.15];
      if (ry < -0.004) {
        const t = SCENE_CAM_POS[1] / -ry, vx = px * t, vz = SCENE_CAM_POS[2] + rz * t, x = vx - ox, z = vz + s.z, off = z - INTERSECTION_STRIDE_Z * Math.floor(z / INTERSECTION_STRIDE_Z + 0.5), blur = 0.01 * t;
        const line = (at: number, half: number): number => clamp((half - Math.abs(Math.abs(x) - at)) / blur + 0.5) * Math.min(1, (2 * half) / blur);
        const over = (rgb: readonly number[], a: number): void => { c = c.map((v, k) => v + (rgb[k]! - v) * a); };
        c = Math.abs(x) > 10.8 ? [0.2, 0.15, 0.13] : [0.018, 0.026, 0.038];
        over([0.55, 0.34, 0.12], line(0.18, 0.055)); over([0.28, 0.17, 0.05], Math.max(line(2.6, 0.045), line(3.8, 0.045)));
        over([0.7, 0.72, 0.75], Math.max(fract(z / 14) < 0.3 ? line(5.4, 0.07) : 0, Math.abs(Math.abs(off) - 8.2) < 1.1 && Math.abs(x) < 9.8 ? 1 : 0));
        if (t < 120 && Math.abs(x) < 10.7) { const [r, g, b, a] = waterAt("golden", x, z, [vx, 0, vz], s.t); over([r * 1.35, g * 1.35, b * 1.35], a); }
      }
      picture.set(c, i * 3);
    }
    const project = (x: number, y: number, z: number): readonly [number, number, number] => { const Y = y - SCENE_CAM_POS[1], Z = z - s.z - SCENE_CAM_POS[2], d = Y * fy + Z * fz; return [((x + ox) / d / (tan * W / H) + 1) * W / 2, (1 - (Z * fy - Y * fz) / d / tan) * H / 2, d]; };
    const blend = (i: number, rgb: readonly number[], a: number): void => { for (let k = 0; k < 3; k++) picture[i * 3 + k] = picture[i * 3 + k]! + (rgb[k]! - picture[i * 3 + k]!) * a; };
    /** A box or disc by the share of each pixel it covers, so small drops do not flicker in and out of the grid. */
    const spot = (x: number, y: number, z: number, hx: number, hy: number, rgb: readonly number[], a: number, soft: boolean): void => {
      const [u, v, d] = project(x, y, z);
      if (d < 0.4) return;
      const kx = hx / d / tan * H / 2, ky = hy / d / tan * H / 2;
      for (let j = Math.max(0, Math.floor(v - ky)); j < Math.min(H, v + ky); j++) for (let i = Math.max(0, Math.floor(u - kx)); i < Math.min(W, u + kx); i++) {
        const cover = soft ? 1 - clamp((Math.hypot((i + 0.5 - u) / kx, (j + 0.5 - v) / ky) - 0.25) / 0.75) : 0.785 * (Math.min(i + 1, u + kx) - Math.max(i, u - kx)) * (Math.min(j + 1, v + ky) - Math.max(j, v - ky));
        if (cover > 0) blend(j * W + i, rgb, a * Math.min(1, cover));
      }
    };
    const bare = picture.slice(), mist = written.get("film-mist");
    if (o.splash !== false) for (const [id, w] of written) {
      if (id === "film-mist" || id.endsWith("rings") || (o.fansOnly && !id.includes("sheet"))) continue;
      if (id.includes("sheet") && w.fade !== undefined && w.position && w.normal) {
        if (!w.at || w.at[1]! < -100 || w.fade < 0.01) continue;
        const [ax, ay, az] = w.at as [number, number, number], P = w.position, N = w.normal, rows = 6, index = Number(id.slice(id.lastIndexOf("-") + 1)), tint = fanTint([0.46 * UNLIT, 0.45 * UNLIT, 0.47 * UNLIT]);
        for (let i = 0; i * 12 < P.length; i++) {
          const o = i * 12, y = P[o + 1]!, [u, v, d] = project(P[o]! + ax, y + ay, P[o + 2]! + az);
          if (d < 1.2) continue;
          // the axis on screen, in metres; the quad's other axis stands square to it
          const [u2, v2] = project(P[o]! + ax + N[o]! * 0.2, y + ay + N[o + 1]! * 0.2, P[o + 2]! + az + N[o + 2]! * 0.2), metre = H / 2 / d / tan, sx = (u2 - u) / metre / 0.2, sy = (v2 - v) / metre / 0.2, sl = Math.hypot(sx, sy) || 1, ux = sx / sl, uy = sy / sl, long = Math.max(sl, FAN.width), reach = Math.hypot(long, FAN.width) * metre;
          const near = smooth(1.2, 3, d);
          for (let q = Math.max(0, Math.floor(v - reach)); q < Math.min(H, v + reach); q++) for (let p = Math.max(0, Math.floor(u - reach)); p < Math.min(W, u + reach); p++) {
            const mx = (p + 0.5 - u) / metre, my = (q + 0.5 - v) / metre, y1 = (mx * ux + my * uy) / long, x1 = (mx * uy - my * ux) / FAN.width;
            if (Math.abs(x1) > 1 || Math.abs(y1) > 1) continue;
            const [tone, cover] = streakAt(Math.floor(i / rows) + index * 40, i % rows, rows, x1, y1, y - my, w.fade * near);
            if (cover > 0.004) blend(q * W + p, tint.map((k) => k * tone), cover);
          }
        }
        continue;
      }
      if (w.position && w.color && w.at && w.at[1]! > -100) {
        const rows = 6, P = w.position, C = w.color, columns = P.length / 3 / rows - 1, [ax, ay, az] = w.at as [number, number, number];
        for (let c = 0; c < columns; c++) for (let r = 0; r + 1 < rows; r++) {
          const q = [c * rows + r, c * rows + r + 1, (c + 1) * rows + r, (c + 1) * rows + r + 1], a = q.reduce((t, v) => t + C[v * 4 + 3]!, 0) / 4;
          if (a < 0.01) continue;
          const g = q.map((v) => project(P[v * 3]! + ax, P[v * 3 + 1]! + ay, P[v * 3 + 2]! + az)), rgb = [0, 1, 2].map((k) => LIT * q.reduce((t, v) => t + C[v * 4 + k]!, 0) / 4);
          if (g.some((v) => v[2] < 0.4)) continue;
          for (const [i0, i1, i2] of [[0, 1, 2], [1, 3, 2]] as const) {
            const A = g[i0]!, B = g[i1]!, Q = g[i2]!, area = (B[0] - A[0]) * (Q[1] - A[1]) - (Q[0] - A[0]) * (B[1] - A[1]);
            if (Math.abs(area) < 1e-6) continue;
            for (let y = Math.max(0, Math.ceil(Math.min(A[1], B[1], Q[1]) - 0.5)); y <= Math.min(H - 1, Math.max(A[1], B[1], Q[1]) - 0.5); y++) for (let x = Math.max(0, Math.ceil(Math.min(A[0], B[0], Q[0]) - 0.5)); x <= Math.min(W - 1, Math.max(A[0], B[0], Q[0]) - 0.5); x++) {
              const w1 = ((x + 0.5 - A[0]) * (Q[1] - A[1]) - (Q[0] - A[0]) * (y + 0.5 - A[1])) / area, w2 = ((B[0] - A[0]) * (y + 0.5 - A[1]) - (x + 0.5 - A[0]) * (B[1] - A[1])) / area;
              if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) blend(y * W + x, rgb, a);
            }
          }
        }
      } else if (w.matrices) for (let q = 0; q < w.matrices.length; q += 16) {
        const m = w.matrices, y = m[q + 13]!;
        if (y < -50) continue;
        const size = Math.hypot(m[q]!, m[q + 1]!, m[q + 2]!), foam = id.endsWith("lace"), tone = foam ? [0.92, 0.98, 1] : look.style?.drop ?? [0.78, 0.94, 1];
        spot(m[q + 12]!, y, m[q + 14]!, size * 0.5, size * (foam ? 0.2 : 0.5), tone.map((v) => v * LIT), foam ? 0.5 * w.colors![q / 4 + 3]! : 1, false);
      }
    }
    if (times.length > 0 && s.t - times[times.length - 1]! < 0.5) { counted++; for (let i = 0; i < W * H; i++) if ([0, 1, 2].some((k) => Math.abs(encode(picture[i * 3 + k]!) - encode(bare[i * 3 + k]!)) > 25)) changed++; }
    if (mist?.normal && mist.position) for (let q = 0; q < mist.normal.length; q += 12) if (mist.normal[q + 2]! > 0.01) spot(mist.position[q]!, mist.position[q + 1]!, mist.position[q + 2]!, Math.abs(mist.normal[q]!), Math.abs(mist.normal[q]!), [0.36, 0.35, 0.37], mist.normal[q + 2]!, true);
    const [cx, cy, cd] = project(s.x, 0.85, s.z + CAR_DRAW_Z + 1.9), kx = 0.92 / cd / tan * H / 2, ky = 0.8 / cd / tan * H / 2;
    for (let y = Math.max(0, Math.round(cy - ky)); y < Math.min(H, cy + ky); y++) for (let x = Math.max(0, Math.round(cx - kx)); x < Math.min(W, cx + kx); x++) picture.set([0.06, 0.05, 0.05], (y * W + x) * 3);
    for (let i = 0; i < bytes.length; i++) bytes[i] = encode(picture[i]! * (o.bright ?? 1));
    scanner.push(bytes);
    o.each?.(bytes, s.t);
  }
  const from = o.from ?? 0, spans = scanner.finish("spray").flash.spans;
  return {
    violations: spans.filter((v) => v.violation).map((v) => `${(from + v.startFrame / 60).toFixed(1)}-${(from + v.endFrame / 60).toFixed(1)} s, ${v.peakFlashesPerSecond}/s, area ${v.peakAreaFraction.toFixed(2)}, box ${Object.values(v.box).map((q) => (q * 640) / W).join(",")}`),
    area: Math.max(0, ...spans.map((v) => v.peakAreaFraction)), splashes: times, seen: counted ? changed / counted / (W * H) : 0
  };
}
