/**
 * The real hands-free drive on the CPU, for the flash scanner: the game's autopilot, sim and chase camera through the game's
 * own city mesh and painted textures, drawn by a small rasteriser, then the post pass with the uniforms the game would send.
 * Left out: traffic, people, leaves, spray, reflections and the engine's tone mapping. `MEASURED` stands in for that.
 */
import { createCameraClearance } from "@aura3d/engine/game";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createAutopilot } from "../../../examples/drift-and-deliver-port/autopilot";
import { setChaseFraming, snapChase, stepChase } from "../../../examples/drift-and-deliver-port/chase";
import { buildCity, buildFurniture, buildPosts, buildProps, farCity, furnitureSolids } from "../../../examples/drift-and-deliver-port/city";
import { FACADE_CALM, SHIFT_WALLS, facadeEven, postWidth } from "../../../examples/drift-and-deliver-port/look";
import { paintRoadMarkings } from "../../../examples/drift-and-deliver-port/roadPaint";
import { createShift, stepShift } from "../../../examples/drift-and-deliver-port/shift";
import { createCar, stepCar, type Solid } from "../../../examples/drift-and-deliver-port/sim";
import { STREAKS, TurnCalm, boxGap, createStreakUniforms, turnCalmGain, writeStreakUniforms } from "../../../examples/drift-and-deliver-port/speedStreaks";
import { TILE_M, paintLaneMarkings, paintFacade, paintRoadTile, paintShopfront, type FacadeKind, type LanePaint } from "../../../examples/drift-and-deliver-port/textures";
import { WET_ASPHALT, WET_PAINT, wetRoad } from "../../../examples/drift-and-deliver-port/wet";
import { lookFrame } from "../../../examples/drift-and-deliver-port/daylight";
import { hexRgb } from "../../../examples/drift-and-deliver-port/mesh";
import { PHASES } from "../../../examples/drift-and-deliver-port/phases";
import { buildBlocks, buildBuildings, buildPickups, buildTraffic, buildingSolids, clearPickups, collectPickups, stepTraffic, trafficContact } from "../../../examples/drift-and-deliver-port/world";
import { decode, encode, facadeAverage, luma, mix, raster, smooth, type Rgb } from "./facadeFilm";

/** DRIVE_PORTRAIT=1, set before this module loads, films a 390 x 844 phone screen instead of 16:9. */
const PORTRAIT = process.env.DRIVE_PORTRAIT === "1";
export const W = PORTRAIT ? 66 : 128, H = PORTRAIT ? 143 : 72;
/** Samples a pixel, each way (DRIVE_SAMPLES): distant windows are smaller than a pixel. */
const SS = Number(process.env.DRIVE_SAMPLES ?? 2), RW = W * SS, RH = H * SS, FPS = 60, STEP = 1 / 60, FOOT = { halfW: 0.9954, halfD: 2.142 };
export interface Shot { readonly t: number; readonly pose: { readonly position: Rgb; readonly target: Rgb; readonly fov: number }; readonly car: { readonly x: number; readonly z: number; readonly heading: number; readonly speed: number } }

/** The drive: one shot per fixed step. */
export function drive(seconds: number): readonly Shot[] {
  const blocks = buildBlocks(), walls = buildBuildings(blocks), solids: Solid[] = [...buildingSolids(walls), ...furnitureSolids(buildFurniture(blocks))];
  // main.ts pushes the eye in at a wall, which makes the courier fill a phone screen; the wide film has always gone without
  const clearance = PORTRAIT ? createCameraClearance() : null, blocked = (x: number, y: number, z: number): boolean => y < 0.3 || walls.some((b) => y < b.height + 0.3 && Math.abs(x - b.x) < b.hw + 0.65 && Math.abs(z - b.z) < b.hd + 0.65);
  const pickups = buildPickups(), traffic = buildTraffic(), car = createCar(), shift = createShift(180), pilot = createAutopilot(), shots: Shot[] = [];
  clearPickups(pickups, solids, 1.5);
  const state = { collected: 0, score: 0, combo: 0, comboTimer: 0, boost: car.boost };
  setChaseFraming("close");
  const view = () => ({ x: car.x, z: car.z, y: 0, heading: car.heading, speed: car.speed, boosting: car.boosting, shake: car.shake });
  const cam = snapChase(view());
  for (let i = 0; i < seconds * 60; i++) {
    stepCar(car, STEP, pilot.step(car, { job: shift.job, pickups, traffic }, STEP), solids.filter((s) => Math.abs(s.x - car.x) < 30 + s.hw && Math.abs(s.z - car.z) < 30 + s.hd), FOOT);
    stepTraffic(traffic, STEP);
    trafficContact(traffic, car);
    collectPickups(pickups, car, state);
    stepShift(shift, STEP, car, { combo: 0, collected: state.collected, total: pickups.length });
    stepChase(cam, view(), STEP);
    shots.push({ t: i * STEP, pose: { position: clearance ? clearance.update(STEP, { focus: [car.x, 1.4, car.z], eye: cam.eye, blocked }) : [...cam.eye], target: [...cam.look], fov: cam.fov }, car: { x: car.x, z: car.z, heading: car.heading, speed: car.speed } });
  }
  setChaseFraming("original");
  return shots;
}

/* ------------------------------------------------------------------ textures */

interface Mips { readonly size: readonly [number, number]; readonly levels: readonly { readonly w: number; readonly h: number; readonly data: Float32Array }[] }
const mips = (srgb: Float32Array, w: number, h: number): Mips => mipsOf(srgb.map((v) => decode(v)), w, h);
export function mipsOf(linear: Float32Array, w: number, h: number): Mips {
  const levels = [{ w, h, data: linear }];
  for (let l = levels[0]!; l.w > 1 && l.h > 1; l = levels[levels.length - 1]!) {
    const nw = l.w >> 1, nh = l.h >> 1, data = new Float32Array(nw * nh * 3);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let k = 0; k < 3; k++) data[(y * nw + x) * 3 + k] = (l.data[(y * 2 * l.w + x * 2) * 3 + k]! + l.data[(y * 2 * l.w + x * 2 + 1) * 3 + k]! + l.data[((y * 2 + 1) * l.w + x * 2) * 3 + k]! + l.data[((y * 2 + 1) * l.w + x * 2 + 1) * 3 + k]!) / 4;
    levels.push({ w: nw, h: nh, data });
  }
  return { size: [w, h], levels };
}
/** `texels`: base texels one pixel covers. */
function sample(m: Mips, u: number, v: number, texels: number, out: Rgb): void {
  const l = m.levels[Math.min(m.levels.length - 1, Math.max(0, Math.round(Math.log2(Math.max(1, texels)))))]!;
  const at = (Math.min(l.h - 1, Math.floor((v - Math.floor(v)) * l.h)) * l.w + Math.min(l.w - 1, Math.floor((u - Math.floor(u)) * l.w))) * 3;
  out[0] = l.data[at]!; out[1] = l.data[at + 1]!; out[2] = l.data[at + 2]!;
}

/** The route and camera of `shots`, driven at one steady speed (m/s), for at most `seconds`. */
export function steady(shots: readonly Shot[], speed: number, seconds = 6): readonly Shot[] {
  const run = [0], out: Shot[] = [], at = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  for (let i = 1; i < shots.length; i++) run.push(run[i - 1]! + Math.hypot(shots[i]!.car.x - shots[i - 1]!.car.x, shots[i]!.car.z - shots[i - 1]!.car.z));
  for (let i = 0, k = 0; i < seconds * FPS && (i * speed) / FPS < run.at(-1)!; i++) {
    const d = (i * speed) / FPS;
    while (k + 2 < run.length && run[k + 1]! <= d) k++;
    const a = shots[k]!, b = shots[k + 1]!, t = Math.min(1, Math.max(0, (d - run[k]!) / Math.max(1e-6, run[k + 1]! - run[k]!)));
    out.push({
      t: i / FPS, pose: { position: at(a.pose.position, b.pose.position, t), target: at(a.pose.target, b.pose.target, t), fov: mix(a.pose.fov, b.pose.fov, t) },
      car: { x: mix(a.car.x, b.car.x, t), z: mix(a.car.z, b.car.z, t), heading: mix(a.car.heading, b.car.heading, t), speed }
    });
  }
  return out;
}

/* ------------------------------------------------------------------ the city */

interface City {
  readonly pos: Float32Array; readonly uv: Float32Array; readonly tint: Float32Array; readonly mat: Uint8Array; readonly normal: Float32Array;
  readonly cells: ReadonlyMap<string, readonly number[]>;
  readonly materials: readonly { readonly map: Mips | null; readonly glow: Mips | null; readonly mean: Rgb | null }[];
  readonly road: Mips;
  /** The merged far street furniture (city.ts `buildProps`): lamp and signal posts, trees and palms, without people. */
  readonly props: { readonly pos: Float32Array; readonly tint: Float32Array; readonly cells: ReadonlyMap<string, readonly number[]>; /** Place of the post a triangle belongs to, NaN for a tree. */ readonly at: Float32Array };
}
/** The wet road tile as the game paints it, or with another asphalt and lane paint. */
export function paintedRoad(asphalt: string = WET_ASPHALT, paint: LanePaint = WET_PAINT): Mips {
  const road = raster(1024, 1024);
  paintRoadTile(road.ctx, 1024);
  paintRoadMarkings(road.ctx, 1024);
  wetRoad(road.ctx as never, 1024, asphalt);
  paintLaneMarkings(road.ctx, 1024, paint);
  return mips(road.data, 1024, 1024);
}

let built: City | undefined;
export function city(): City {
  if (built) return built;
  const blocks = buildBlocks(), { chunks } = buildCity(blocks, buildBuildings(blocks)), materials: City["materials"][number][] = [], ids = new Map<string, number>();
  const material = (key: string): number => {
    let id = ids.get(key);
    if (id !== undefined) return id;
    id = materials.length;
    ids.set(key, id);
    if (key === "trim") materials.push({ map: null, glow: null, mean: null });
    else if (key === "shop") {
      const a = raster(512, 128), e = raster(512, 128);
      paintShopfront(a.ctx, e.ctx, 512, 128);
      materials.push({ map: mips(a.data, 512, 128), glow: mips(e.data, 512, 128), mean: null });
    } else {
      const [kind, v] = key.split(":") as [FacadeKind, string], hex = SHIFT_WALLS[kind][Number(v)]!, a = raster(), e = raster();
      paintFacade(kind, a.ctx, e.ctx, 256, { tower: 0, apartment: 1, brick: 2 }[kind] * 7 + Number(v) + 1, hex);
      materials.push({ map: mips(a.data, 256, 256), glow: mips(e.data, 256, 256), mean: facadeAverage(kind, hex) });
    }
    return id;
  };
  let total = 0;
  for (const c of chunks) for (const m of Object.values(c.meshes)) total += m.indices.length / 3;
  const pos = new Float32Array(total * 9), uv = new Float32Array(total * 6), tint = new Float32Array(total * 3), mat = new Uint8Array(total), normal = new Float32Array(total * 3), cells = new Map<string, number[]>();
  let t = 0;
  for (const c of chunks) for (const [key, m] of Object.entries(c.meshes)) {
    const id = m.indices.length ? material(key) : 0;
    for (let i = 0; i < m.indices.length; i += 3, t++) {
      for (let k = 0; k < 3; k++) {
        const v = m.indices[i + k]!;
        for (let a = 0; a < 3; a++) pos[t * 9 + k * 3 + a] = m.positions[v * 3 + a]!;
        uv[t * 6 + k * 2] = m.uvs[v * 2]!; uv[t * 6 + k * 2 + 1] = m.uvs[v * 2 + 1]!;
      }
      const v = m.indices[i]!;
      for (let a = 0; a < 3; a++) { tint[t * 3 + a] = m.colors[v * 4 + a]!; normal[t * 3 + a] = m.normals[v * 3 + a]!; }
      mat[t] = id;
      const cell = `${Math.round(pos[t * 9]! / 60)},${Math.round(pos[t * 9 + 2]! / 60)}`;
      (cells.get(cell) ?? cells.set(cell, []).get(cell)!).push(t);
    }
  }
  const furniture = buildFurniture(blocks), meshes = [buildPosts(furniture), buildProps(furniture, { pedestrians: true, posts: true })], n = meshes.reduce((a, m) => a + m.indices.length / 3, 0);
  const ppos = new Float32Array(n * 9), ptint = new Float32Array(n * 3), at = new Float32Array(n * 2).fill(Number.NaN), pcells = new Map<string, number[]>();
  let i = -1;
  for (const [kind, p] of meshes.entries()) for (let q = 0; q < p.indices.length; q += 3) {
    i++;
    if (kind === 0) { at[i * 2] = p.uvs[p.indices[q]! * 2]!; at[i * 2 + 1] = p.uvs[p.indices[q]! * 2 + 1]!; }
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) ppos[i * 9 + k * 3 + a] = p.positions[p.indices[q + k]! * 3 + a]!;
    for (let a = 0; a < 3; a++) ptint[i * 3 + a] = p.colors[p.indices[q]! * 4 + a]!;
    const cell = `${Math.round(ppos[i * 9]! / 60)},${Math.round(ppos[i * 9 + 2]! / 60)}`;
    (pcells.get(cell) ?? pcells.set(cell, []).get(cell)!).push(i);
  }
  return built = { pos, uv, tint, mat, normal, cells, materials, road: paintedRoad(), props: { pos: ppos, tint: ptint, cells: pcells, at } };
}

/* ------------------------------------------------------------------ one picture */

export interface Picture { readonly color: Float32Array; readonly depth: Float32Array; /** 1 where the courier is. */ readonly courier: Uint8Array }
/** Brings the wet road paint, the paving and the sky to the brightness read from GPU frames of build 67a155b49c (0.25, 0.27, 0.15). */
export const MEASURED = 1.15;
const DAY = 0.8, SKY: Rgb = [0.02, 0.13, 0.42];
/** A lit room behind a pane by day, at the brightness read from the same frames. */
const ROOM: Rgb = [0.27, 0.215, 0.14];
const skyline = (() => { const m = farCity(), pos = new Float32Array(m.indices.length * 3); m.indices.forEach((v, i) => { for (let a = 0; a < 3; a++) pos[i * 3 + a] = m.positions[v * 3 + a]!; }); return pos; })();
/** The skyline's middle tower tone in the light of the first hour. */
const SKYLINE = hexRgb("#7c96b4").map((v) => v * lookFrame(PHASES[0]!).far.farLight) as unknown as Rgb;
let far: Rgb = SKYLINE;
/** Colour of the skyline ring, to film it as it was. */
export const setSkyline = (c: Rgb = SKYLINE): void => { far = c; };
const lightOf = (nx: number, ny: number, nz: number): Rgb => {
  const ndl = Math.max(0, (nx * 0.42 + ny * 0.66 + nz * 0.62)), hemi = 0.5 + 0.5 * ny;
  return [0, 1, 2].map((k) => mix([0.22, 0.24, 0.28][k]!, [0.44, 0.52, 0.64][k]!, hemi) * DAY + [0.76, 0.74, 0.7][k]! * ndl * DAY + [0.06, 0.08, 0.11][k]!) as Rgb;
};
const OLD_POST = hexRgb("#3a3d44");
const thin = new Float32Array(9), zbuf = new Float32Array(RW * RH), tri = new Int32Array(RW * RH), us = new Float32Array(RW * RH), vs = new Float32Array(RW * RH);

/** Street furniture: left out, as the game draws it, or as it was: near black posts that do not thin near the camera. */
export type Props = "none" | "game" | "old";
export function picture({ pose, car }: Shot, calm = true, road: Mips = city().road, props: Props = "game"): Picture {
  const c = city(), [ex, ey, ez] = pose.position, tan = Math.tan((pose.fov * Math.PI) / 360), wide = W / H;
  let fx = pose.target[0]! - ex, fy = pose.target[1]! - ey, fz = pose.target[2]! - ez;
  const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
  const flat = Math.hypot(fx, fz), rx = -fz / flat, rz = fx / flat, ux = -fy * rz, uy = flat, uz = fy * rx;
  zbuf.fill(1e9); tri.fill(-1);
  const vx = new Float64Array(12), vy = new Float64Array(12), vz = new Float64Array(12), vu = new Float64Array(12), vv = new Float64Array(12);
  const draw = (p: ArrayLike<number>, o: number, uv: ArrayLike<number> | null, q: number, id: number): void => {
    let n = 0;
    const X = [0, 0, 0], Y = [0, 0, 0], Z = [0, 0, 0];
    for (let k = 0; k < 3; k++) { const x = p[o + k * 3]! - ex, y = p[o + k * 3 + 1]! - ey, z = p[o + k * 3 + 2]! - ez; X[k] = x * rx + z * rz; Y[k] = x * ux + y * uy + z * uz; Z[k] = x * fx + y * fy + z * fz; }
    if (Z[0]! < 0.2 && Z[1]! < 0.2 && Z[2]! < 0.2) return;
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3, inside = Z[k]! >= 0.2, uk = uv ? uv[q + k * 2]! : 0, vk = uv ? uv[q + k * 2 + 1]! : 0;
      if (inside) { vx[n] = X[k]!; vy[n] = Y[k]!; vz[n] = Z[k]!; vu[n] = uk; vv[n++] = vk; }
      if (inside !== Z[j]! >= 0.2) { const s = (0.2 - Z[k]!) / (Z[j]! - Z[k]!); vx[n] = mix(X[k]!, X[j]!, s); vy[n] = mix(Y[k]!, Y[j]!, s); vz[n] = 0.2; vu[n] = uv ? mix(uk, uv[q + j * 2]!, s) : 0; vv[n++] = uv ? mix(vk, uv[q + j * 2 + 1]!, s) : 0; }
    }
    for (let k = 0; k < n; k++) { vx[k] = (vx[k]! / vz[k]! / (tan * wide) + 1) * RW / 2; vy[k] = (1 - vy[k]! / vz[k]! / tan) * RH / 2; }
    for (let k = 1; k + 1 < n; k++) {
      const x0 = vx[0]!, y0 = vy[0]!, x1 = vx[k]!, y1 = vy[k]!, x2 = vx[k + 1]!, y2 = vy[k + 1]!, area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (area >= -1e-9) continue; // back faces (the screen's y runs down)
      const left = Math.max(0, Math.floor(Math.min(x0, x1, x2))), right = Math.min(RW - 1, Math.ceil(Math.max(x0, x1, x2))), top = Math.max(0, Math.floor(Math.min(y0, y1, y2))), bottom = Math.min(RH - 1, Math.ceil(Math.max(y0, y1, y2)));
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
        const px = x + 0.5, py = y + 0.5, b = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / area, d = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / area, a = 1 - b - d;
        if (a < 0 || b < 0 || d < 0) continue;
        const w = a / vz[0]! + b / vz[k]! + d / vz[k + 1]!, z = 1 / w, i = y * RW + x;
        if (z >= zbuf[i]!) continue;
        zbuf[i] = z; tri[i] = id;
        us[i] = (a * vu[0]! / vz[0]! + b * vu[k]! / vz[k]! + d * vu[k + 1]! / vz[k + 1]!) * z; vs[i] = (a * vv[0]! / vz[0]! + b * vv[k]! / vz[k]! + d * vv[k + 1]! / vz[k + 1]!) * z;
      }
    }
  };
  const ci = Math.round(ex / 60), cj = Math.round(ez / 60);
  for (let i = ci - 4; i <= ci + 4; i++) for (let j = cj - 4; j <= cj + 4; j++) {
    if ((i * 60 - ex) * fx + (j * 60 - ez) * fz < -45) continue;
    for (const t of c.cells.get(`${i},${j}`) ?? []) draw(c.pos, t * 9, c.uv, t * 6, t);
    if (props !== "none") for (const t of c.props.cells.get(`${i},${j}`) ?? []) {
      const x = c.props.at[t * 2]!, z = c.props.at[t * 2 + 1]!, share = Number.isNaN(x) || props === "old" ? 1 : postWidth(Math.hypot(x - ex, z - ez));
      if (share === 1) { draw(c.props.pos, t * 9, null, 0, -10 - t); continue; }
      if (share <= 0) continue;
      for (let k = 0; k < 9; k++) thin[k] = k % 3 === 1 ? c.props.pos[t * 9 + k]! : mix(k % 3 ? z : x, c.props.pos[t * 9 + k]!, share);
      draw(thin, 0, null, 0, -10 - t);
    }
  }
  for (let t = 0; t < skyline.length; t += 9) draw(skyline, t, null, 0, -5);
  // the courier: a box of its size, both windings so no face is lost
  const sn = Math.sin(car.heading), cs = Math.cos(car.heading), corner = (k: number): Rgb => { const a = (k & 1 ? 1 : -1) * FOOT.halfW, b = (k & 4 ? 1 : -1) * FOOT.halfD; return [car.x + a * cs + b * sn, k & 2 ? 1.75 : 0.1, car.z - a * sn + b * cs]; };
  for (const [a, b, d, e] of [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]] as const) for (const f of [[a, b, d], [a, d, e], [b, a, d], [d, a, e]] as const) draw(f.flatMap((k) => corner(k)), 0, null, 0, -2);

  const color = new Float32Array(W * H * 3), depth = new Float32Array(W * H).fill(1e9), courier = new Uint8Array(W * H), s: Rgb = [0, 0, 0], g: Rgb = [0, 0, 0], out: Rgb = [0, 0, 0], pixel = (2 * tan) / RH;
  for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
    const i = y * RW + x, o = Math.floor(y / SS) * W + Math.floor(x / SS), px = ((x + 0.5) / RW * 2 - 1) * tan * wide, py = (1 - (y + 0.5) / RH * 2) * tan;
    const dx = fx + rx * px + ux * py, dy = fy + uy * py, dz = fz + rz * px + uz * py;
    let z = zbuf[i]!, id = tri[i]!;
    const ground = dy < -1e-4 ? ey / -dy : 1e9;
    if (ground < z && ground < 400) { z = ground; id = -3; }
    if (id === -1) { out[0] = SKY[0]; out[1] = SKY[1]; out[2] = SKY[2]; }
    else if (id === -5) { out[0] = far[0]; out[1] = far[1]; out[2] = far[2]; }
    else if (id === -2) { out[0] = 0.12; out[1] = 0.42; out[2] = 0.38; courier[o] = 1; }
    else if (id <= -10) { const t = -10 - id, L = lightOf(0, 0.3, 0), was = props === "old" && !Number.isNaN(c.props.at[t * 2]!) ? OLD_POST : null; for (let k = 0; k < 3; k++) out[k] = (was ? was[k]! : c.props.tint[t * 3 + k]!) * L[k]!; }
    else if (id === -3) {
      const wx = ex + dx * z, wz = ez + dz * z, L = lightOf(0, 1, 0);
      sample(road, (wx + 30) / TILE_M, (wz + 30) / TILE_M, (z * pixel * 1024) / TILE_M / Math.max(0.12, Math.sqrt(-dy)), s);
      for (let k = 0; k < 3; k++) out[k] = s[k]! * L[k]!;
    } else {
      const m = c.materials[c.mat[id]!]!, nx = c.normal[id * 3]!, ny = c.normal[id * 3 + 1]!, nz = c.normal[id * 3 + 2]!, L = lightOf(nx, ny, nz), dist = z * Math.hypot(dx, dy, dz), facing = Math.max(0.12, Math.abs(dx * nx + dy * ny + dz * nz) / Math.hypot(dx, dy, dz));
      if (!m.map) for (let k = 0; k < 3; k++) out[k] = c.tint[id * 3 + k]! * L[k]!;
      else {
        // canvas textures are flipped on upload
        const u = us[i]!, v = 1 - vs[i]!, texels = (z * pixel * m.map.size[0]) / (m.mean ? 25.6 : 12.8) / Math.sqrt(facing);
        sample(m.map, u, v, texels, s); sample(m.glow!, u, v, texels, g);
        if (!m.mean) for (let k = 0; k < 3; k++) out[k] = s[k]! * L[k]! + 0.7 * g[k]!;
        else {
          const gx = u * 4, gy = vs[i]! * 4, qx = gx - Math.floor(gx), qy = gy - Math.floor(gy), em = Math.max(g[0], g[1], g[2]);
          const box = smooth(0.14, 0.2, qx) * (1 - smooth(0.8, 0.86, qx)) * smooth(0.16, 0.22, qy) * (1 - smooth(0.82, 0.88, qy)), pane = Math.min(1, Math.max(smooth(0.04, 0.16, em), box * (1 - smooth(0.14, 0.34, luma(s)))));
          const seed = Math.abs(Math.sin(Math.floor(gx) * 12.9898 + Math.floor(gy) * 78.233 + id * 0.01) * 43758.5453) % 1, lit = Math.max(smooth(0.05, 0.18, em), seed > 0.62 ? 1 : 0), fres = (0.1 + 0.68 * (1 - facing) ** 4) * mix(0.68, 0.36, lit);
          const near = calm ? FACADE_CALM.share * (1 - smooth(FACADE_CALM.near, FACADE_CALM.far, dist)) : 0, base = m.mean.map((a, k) => a * L[k]!) as Rgb, grey = luma(base), even = facadeEven(m.mean, dist);
          for (let k = 0; k < 3; k++) out[k] = mix(mix(s[k]! * L[k]!, mix(mix([0.03, 0.045, 0.07][k]!, ROOM[k]!, lit), [0.34, 0.48, 0.66][k]!, fres), pane), mix(base[k]!, grey, FACADE_CALM.desaturate), near) * even;
        }
      }
    }
    depth[o] = Math.min(depth[o]!, z);
    for (let k = 0; k < 3; k++) color[o * 3 + k]! += out[k]! / (SS * SS);
  }
  return { color, depth, courier };
}

/* ------------------------------------------------------------------ the passes */

/** The game's own streak pass (speedStreaks.ts) with its own uniforms; `mixShare` tries another strength. */
export function streak({ color }: Picture, u: ReturnType<typeof createStreakUniforms>, mixShare: number = STREAKS.mix): Float32Array {
  const out = color.slice(), [tx, ty, tz, strength] = u.u_travel, tan = u.u_lens[0], lx = tan * u.u_lens[1];
  const gap = (x: number, y: number): number => boxGap((x - u.u_hero[0]) / u.u_hero[2], (y - u.u_hero[1]) / u.u_hero[3]);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = (i - x) / W, px = ((x + 0.5) / W * 2 - 1) * lx, py = (1 - (y + 0.5) / H * 2) * tan, ax = px * tz - tx, ay = py * tz - ty;
    const amount = (strength / STREAKS.mix) * mixShare * smooth(STREAKS.inner, STREAKS.outer, Math.hypot(ax, ay) / (2 * tan)) * smooth(STREAKS.sharp, STREAKS.rim, gap(px, py));
    if (amount <= 0.002) continue;
    const sum: Rgb = [0, 0, 0], grain = (52.9829189 * ((x * 0.06711056 + y * 0.00583715) % 1)) % 1;
    let total = 0;
    for (let n = 0; n < 12; n++) {
      const s = ((n + grain) / 12 - 0.5) * STREAKS.length, qx = px + ax * s, qy = py + ay * s, w = 0.02 + smooth(STREAKS.sharp, 1.02, gap(qx, qy));
      const j = Math.min(H - 1, Math.max(0, Math.floor((1 - qy / tan) / 2 * H))) * W + Math.min(W - 1, Math.max(0, Math.floor((qx / lx + 1) / 2 * W)));
      for (let k = 0; k < 3; k++) sum[k]! += Math.min(2, color[j * 3 + k]!) * w;
      total += w;
    }
    const rgb = sum.map((c, k) => mix(color[i * 3 + k]!, c / total, amount)) as Rgb, grey = luma(rgb), excess = Math.max(0, rgb[0] - STREAKS.redShare * (rgb[0] + rgb[1] + rgb[2]));
    const cap = (excess / (excess + (3 * STREAKS.redShare - 1) * grey + 1e-5)) * Math.min(1, amount * 3);
    for (let k = 0; k < 3; k++) out[i * 3 + k] = mix(rgb[k]!, grey, cap);
  }
  return out;
}

export type PassName = "none" | "streaks";
export interface DriveResult { /** Largest share of a window that flashes too often; the limit is 0.25. */ readonly area: number; readonly violations: readonly string[]; /** Share of the fine detail left in turns, 1 for the untouched picture. */ readonly turning: number }

/** Scans the drive bare and with the pass. `scale` stands in for the tone mapping. */
export async function scanDrive(shots: readonly Shot[], o: { readonly mixShare?: number; readonly scale?: number; readonly bare?: boolean; readonly props?: Props; readonly road?: Mips; /** false: without the calm in turns on an upright screen. */ readonly turnCalm?: boolean; readonly onFrame?: (before: Picture, after: Float32Array) => void } = {}): Promise<Record<PassName, DriveResult>> {
  const values = createStreakUniforms(), scale = o.scale ?? MEASURED, bytes = new Uint8Array(W * H * 3), scanners = { none: new FilmScanner(W, H, FPS), streaks: new FilmScanner(W, H, FPS) };
  const edges = (c: Float32Array): number => { let e = 0; for (let y = 0; y < H; y++) for (let x = 1; x < W; x++) { const i = (y * W + x) * 3; e += Math.abs(c[i + 1]! - c[i - 2]!); } return e; };
  const push = (name: PassName, c: Float32Array): void => { for (let i = 0; i < bytes.length; i++) bytes[i] = encode(c[i]! * scale); scanners[name].push(bytes); };
  const turn = new TurnCalm();
  let left = 0, all = 0;
  for (const [n, shot] of shots.entries()) {
    if (n % 60 === 0) await new Promise((next) => setImmediate(next)); // the test worker has to answer its runner
    writeStreakUniforms({ eye: shot.pose.position, look: shot.pose.target, fovDeg: shot.pose.fov, aspect: W / H, car: shot.car }, values);
    const before = picture(shot, true, o.road ?? city().road, o.props ?? "game"), after = streak(before, values, o.mixShare), calm = turn.step(shot.pose.position, shot.pose.target, W / H, 1 / FPS);
    if (calm > 0 && o.turnCalm !== false) for (let i = 0; i < after.length; i += 3) { const gain = turnCalmGain(luma([after[i]!, after[i + 1]!, after[i + 2]!]), calm); for (let k = 0; k < 3; k++) after[i + k] = after[i + k]! * gain; }
    if (n > 0 && Math.abs(shot.car.heading - shots[n - 1]!.car.heading) * FPS > 0.6) { left += edges(after); all += edges(before.color); }
    if (o.bare) push("none", before.color);
    push("streaks", after);
    o.onFrame?.(before, after);
  }
  const result = (name: PassName, turning: number): DriveResult => {
    const spans = name === "none" && !o.bare ? [] : scanners[name].finish(name).flash.spans;
    return { turning, area: Math.max(0, ...spans.map((s) => s.peakAreaFraction)), violations: spans.filter((s) => s.violation)
      .map((s) => `${s.kind} ${(s.startFrame / FPS).toFixed(1)}-${(s.endFrame / FPS).toFixed(1)} s, ${s.peakFlashesPerSecond}/s, area ${s.peakAreaFraction}`) };
  };
  return { none: result("none", 1), streaks: result("streaks", all ? left / all : 1) };
}
