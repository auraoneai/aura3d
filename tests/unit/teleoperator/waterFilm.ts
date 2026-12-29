/**
 * The chase view of the wet avenue on the CPU: road, lane paint and the standing-water layer with the maths of
 * standingWater.ts, along the real hands-free drive. For the flash scanner and for finding where puddles are in view.
 * Left out: cars, houses, people, HUD, spray, bloom and the engine's tone mapping (a fixed scale stands in).
 */
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createTrafficContacts } from "../../../apps/showcase-teleoperator/src/collision";
import { SKY_LOOKS } from "../../../apps/showcase-teleoperator/src/look";
import { puddleDistance } from "../../../apps/showcase-teleoperator/src/puddles";
import { INTERSECTION_STRIDE_Z, SCENE_CAM_FOV_DEG, SCENE_CAM_POS, SCENE_CAM_TARGET, viewX } from "../../../apps/showcase-teleoperator/src/rules";
import { NO_INPUT, ROAD_USER_COUNT, createSim, roadUserFootprints } from "../../../apps/showcase-teleoperator/src/sim";
import { ONCOMING_WATER, mirroredStreet } from "../../../apps/showcase-teleoperator/src/standingWater";

type Rgb = [number, number, number];
const fract = (v: number): number => v - Math.floor(v), mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const encode = (v: number): number => Math.round(255 * Math.min(1, v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
export const hash = (x: number, y: number): number => { let a = fract(x * 0.1031), b = fract(y * 0.1031), c = a; const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fract((a + b) * c); };
export const noise = (x: number, y: number): number => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v); };

export interface Spot { readonly t: number; readonly x: number; readonly z: number; readonly speed: number }
export function drive(seconds: number, traffic?: { laneX: number; z: number; direction: number; speed: number; width: number; length: number }[][]): readonly Spot[] {
  const none = (): undefined => undefined;
  const contacts = createTrafficContacts(ROAD_USER_COUNT, { hitStop: { trigger: none, update: none, active: false }, shake: { add: none }, cue: none, cueName: "c", particles: none, fullSpeed: 20 } as never, { footprints: roadUserFootprints() });
  const sim = createSim(contacts as never, { level: "L5" } as never), out: Spot[] = [];
  for (let i = 0; i < seconds * 60; i++) { const p = sim.state.player; out.push({ t: i / 60, x: p.x, z: p.z, speed: p.speed }); traffic?.push(sim.state.users.map((u) => ({ laneX: u.laneX, z: u.z, direction: u.direction, speed: u.speed, width: u.width, length: u.length }))); sim.step(1 / 60, NO_INPUT); }
  return out;
}

/** The water at a street point seen from the eye: linear colour and cover, as the fragment shader returns them. */
export function waterAt(sky: "golden" | "night", px: number, pz: number, view: Rgb, seconds: number): readonly [number, number, number, number] {
  const m = mirroredStreet(SKY_LOOKS[sky]), ex = SCENE_CAM_POS[0] - view[0], ey = SCENE_CAM_POS[1] - view[1], ez = SCENE_CAM_POS[2] - view[2], away = Math.hypot(ex, ey, ez);
  const rim = puddleDistance(px, pz) + (noise(px * 4.3, pz * 4.3) - 0.5) * 0.1, shown = 1 - smooth(70, 105, away), damp = (1 - smooth(0.98, 1.3, rim)) * shown;
  if (damp < 0.01) return [0, 0, 0, 0];
  const water = 1 - smooth(0.94 - 0.003 * away, 1, rim);
  let nx = Math.sin(px * 3.1 + seconds * 0.9 + Math.sin(pz * 1.7)) * 0.012, nz = Math.sin(pz * 2.6 - seconds * 0.7 + Math.sin(px * 2.2)) * 0.012;
  const nl = Math.hypot(nx, 1, nz), ny = 1 / nl; nx /= nl; nz /= nl;
  const vx = ex / away, vy = ey / away, vz = ez / away, nv = nx * vx + ny * vy + nz * vz, rx = 2 * nv * nx - vx, ry = 2 * nv * ny - vy, rz = 2 * nv * nz - vz, up = Math.max(ry, 0);
  const side = rx < 0 ? -1 : 1, reach = (19.5 * side - px) / (Math.abs(rx) < 0.001 ? 0.001 * side : rx), wallY = ry * reach, wallZ = pz + rz * reach, roof = 7 + 6 * hash(Math.floor(wallZ / 17), side);
  const panes = smooth(0.3, 0.4, Math.abs(fract(wallY / 3.6) - 0.5)) * 0.5 + smooth(0.24, 0.32, Math.abs(fract(wallZ / 3.2) - 0.5)) * 0.5;
  const front = mix(0.8, 0.7 + 0.2 * panes, 1 - smooth(20, 70, reach)), house = (1 - smooth(roof - 0.6, roof + 0.6, wallY)) * (1 - smooth(110, 170, reach));
  let glow = 0;
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
    const tx = 10.8 * s - px, tz = (Math.floor(pz / 38) - i) * 38 - pz, along = Math.max(tx * rx + 6.25 * ry + tz * rz, 0);
    const across = Math.hypot(tx - rx * along, tz - rz * along) / (0.3 + 0.022 * along), high = (6.25 - ry * along) / (2 + 0.14 * along);
    if (along > 0.1) glow += Math.exp(-across * across - high * high);
  }
  const kept = px <= 0 ? mix(ONCOMING_WATER.keep, 1, smooth(ONCOMING_WATER.near, ONCOMING_WATER.far, away)) : 1;
  const fresnel = (1 - Math.min(1, Math.max(0, nv))) ** 5;
  const c = [0, 1, 2].map((k) => {
    const seen = mix(mix(mix(m.horizon[k]!, m.middle[k]!, smooth(0.06, 0.42, up)), m.top[k]!, smooth(0.38, 0.9, up)), m.front[k]! * front, house);
    return mix([0.012, 0.014, 0.018][k]!, kept * (seen * (0.6 + 0.35 * fresnel) + m.lamp[k]! * Math.min(glow, 1) * 0.9 + [0.006, 0.008, 0.01][k]!), water);
  }) as Rgb;
  return [...c, mix(0.5 * damp, 0.95 * shown, water)];
}

export interface WetPicture { readonly bytes: Uint8Array; /** Share of the frame that is water, and of that what neither the car nor the HUD covers. */ readonly water: number; readonly clear: number }
/** The HUD of a 16:9 desktop frame, as fractions of the frame: left, top, right, bottom. */
const HUD = [[0, 0.58, 0.15, 1], [0, 0.84, 0.54, 1], [0.83, 0.7, 1, 1], [0.34, 0, 0.66, 0.3]] as const;
const covers = (x: number, y: number, carX: number): boolean => HUD.some(([l, t, r, b]) => x > l && x < r && y > t && y < b) || (Math.abs(x - 0.5 - carX * 0.0665) < 0.08 && y > 0.52 && y < 0.84);
export function wetPicture(sky: "golden" | "night", spot: Spot, W: number, H: number, scale = 1, wet = true): WetPicture {
  const bytes = new Uint8Array(W * H * 3), tan = Math.tan((SCENE_CAM_FOV_DEG * Math.PI) / 360), dy = SCENE_CAM_TARGET[1] - SCENE_CAM_POS[1], dz = SCENE_CAM_TARGET[2] - SCENE_CAM_POS[2], l = Math.hypot(dy, dz), fy = dy / l, fz = dz / l;
  const road: Rgb = sky === "night" ? [0.022, 0.028, 0.04] : [0.065, 0.085, 0.11], air: Rgb = sky === "night" ? [0.02, 0.03, 0.05] : [0.3, 0.24, 0.2], S = 2;
  let covered = 0, clear = 0;
  for (let i = 0; i < W * H; i++) {
    const sum: Rgb = [0, 0, 0];
    for (let q = 0; q < S * S; q++) {
      const px = (((i % W) + ((q % S) + 0.5) / S) / W * 2 - 1) * tan * W / H, py = (1 - (Math.floor(i / W) + (Math.floor(q / S) + 0.5) / S) / H * 2) * tan, ry = fy - py * fz, rz = fz + py * fy;
      let c = air;
      if (ry < -0.004) {
        const t = SCENE_CAM_POS[1] / -ry, vx = px * t, vz = SCENE_CAM_POS[2] + rz * t, x = vx - viewX(0, spot.x), z = vz + spot.z, off = z - INTERSECTION_STRIDE_Z * Math.floor(z / INTERSECTION_STRIDE_Z + 0.5);
        c = Math.abs(x) > 10.8 ? (sky === "night" ? [0.04, 0.04, 0.05] : [0.2, 0.17, 0.17]) : Math.abs(x) < 0.25 && Math.abs(x) > 0.1 ? [0.5, 0.32, 0.08] : Math.abs(Math.abs(x) - 5.4) < 0.08 && fract(z / 14) < 0.3 ? [0.75, 0.78, 0.82] : Math.abs(Math.abs(off) - 8.2) < 1.1 ? [0.75, 0.78, 0.82] : road;
        if (wet && t < 120 && Math.abs(x) < 10.7) { const [r, g, b, a] = waterAt(sky, x, z, [vx, 0, vz], spot.t); if (a > 0.6) { covered++; if (!covers((i % W) / W, Math.floor(i / W) / H, spot.x + viewX(0, spot.x))) clear++; } c = [mix(c[0], r, a), mix(c[1], g, a), mix(c[2], b, a)]; }
      }
      for (let k = 0; k < 3; k++) sum[k]! += c[k]! / (S * S);
    }
    for (let k = 0; k < 3; k++) bytes[i * 3 + k] = encode(sum[k]! * scale);
  }
  return { bytes, water: covered / (W * H * S * S), clear: clear / (W * H * S * S) };
}

export async function flashes(sky: "golden" | "night", spots: readonly Spot[], scale: number, wet = true): Promise<readonly string[]> {
  const W = 128, H = 72, scanner = new FilmScanner(W, H, 60);
  for (const [n, s] of spots.entries()) {
    if (n % 60 === 0) await new Promise((next) => setImmediate(next)); // the test worker has to answer its runner
    scanner.push(wetPicture(sky, s, W, H, scale, wet).bytes);
  }
  return scanner.finish(sky).flash.spans.filter((s) => s.violation).map((s) => `${s.kind} ${(s.startFrame / 60).toFixed(1)}-${(s.endFrame / 60).toFixed(1)} s, ${s.peakFlashesPerSecond}/s, area ${s.peakAreaFraction}`);
}
