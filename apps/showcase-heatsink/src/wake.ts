/**
 * Hover downwash: every drone parts what lies on the deck. On the wet circuits that is a thin film of water (two low
 * see-through ripples with fine spray along them), on Dustfall loose sand (two low ridges).
 *
 * Presentation only and not a solver: each wake is a ribbon over the drone's own recent lateral path, and the drops are
 * ballistic. Shape and texture stay behind the drone instead of scrolling with the road, and everything fades out before it
 * comes near the camera, so the wake adds no flashing and never covers the view.
 */
import { geometry, instances, game, material, type AuraMaterialSpec, type AuraNodeBuilder, type AuraRuntimeNodeHandle, type AuraSceneNode } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { lumpGeometry, type GroundFxTier } from "../../../examples/shared/ground-fx";
import { WGSL_CLIP, wgslStage } from "../../showcase-port-shared/wgsl-twins";
import { DRONE_ORDER } from "./data";
import { sunPosition, type CircuitLook } from "./look";
import { linearRgb } from "./shaders";
import type { TrackPose, TrackView } from "./track";

export const WAKE_IDS = { sheet: "td-hover-wake", spray: "td-hover-wake-spray" } as const;
export const WAKE_SLOTS = DRONE_ORDER.length;
/** Drones that draw a wake and drops alive at once, per tier. */
export const WAKE_BUDGETS: Readonly<Record<GroundFxTier, { readonly wakes: number; readonly spray: number }>> = {
  full: { wakes: WAKE_SLOTS, spray: 160 },
  mobile: { wakes: 3, spray: 48 },
  minimal: { wakes: 1, spray: 0 },
  off: { wakes: 0, spray: 0 }
};
/** Distances (m) behind the drone where the ribbon has a cross-section: dense where the ripples are highest. */
const ROWS = [0, 0.4, 0.9, 1.5, 2.2, 3, 3.9, 5, 6.3, 7.8, 9.5, 11.5, 13.7, 16, 18.5, 21] as const;
/** Cross-section: side, position (0 middle, 1 crest, 2 outer foot). */
const COLUMNS = [[-1, 2], [-1, 1], [-1, 0.5], [-1, 0], [1, 0], [1, 0.5], [1, 1], [1, 2]] as const;
const VERTICES = WAKE_SLOTS * ROWS.length * COLUMNS.length;
const PATH_STEP = 1.5, PATH = 40, LIFT = 0.07, JUMP = 24;
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

const TAIL = ROWS[ROWS.length - 1]!;
/** Half width (m) between the crests `q` metres behind the drone. */
export const wakeHalfWidth = (q: number): number => 0.8 + 0.6 * (1 - Math.exp(-q / 5));
/** Crest height (m) at full speed: ankle-high ripples that flatten out. */
export const wakeCrest = (q: number): number => 0.18 * smooth(0, 2.4, q) * (1 - 0.75 * smooth(4, 12, q)) * (1 - smooth(12, TAIL, q));
/** Fade at the drone and at the tail. */
export const wakeEnds = (q: number): number => smooth(0.2, 1.6, q) * (1 - smooth(9, TAIL, q));
/** 1 at the player's drone and ahead of it, 0 well before the chase camera (8.2 m behind the drone; +z in the view frame). */
export const clearOfCamera = (z: number): number => 1 - smooth(2, 3.7, z);
/** 0 while parked, 1 from 34 m/s; fades as the drone climbs away from the deck. */
export const wakePower = (speed: number, height: number): number => smooth(4, 34, speed) * (1 - 0.8 * smooth(2.6, 7, height));

const NOISE_GLSL = `float wkHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float wkNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wkHash(i), wkHash(i + vec2(1.0, 0.0)), f.x), mix(wkHash(i + vec2(0.0, 1.0)), wkHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;
/** The normal attribute carries direction times strength. */
const WAKE_VERTEX_GLSL = `out vec3 vWkWorld;
out vec3 vWkNormal;
out vec3 vWkData;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  float strength = length(normal);
  vWkWorld = world.xyz;
  vWkNormal = normal / max(strength, 0.0001);
  vWkData = vec3(uv, strength);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const WAKE_FRAGMENT_GLSL = `in vec3 vWkWorld;
in vec3 vWkNormal;
in vec3 vWkData;
out vec4 outColor;
${NOISE_GLSL}
void main() {
  float across = abs(vWkData.x);
  float streak = wkNoise(vec2(vWkData.x * 7.0 + 40.0, vWkData.y * 0.5)) * 0.6 + wkNoise(vec2(vWkData.x * 17.0 + 90.0, vWkData.y * 1.1)) * 0.4;
  float edge = across + (streak - 0.5) * 0.22;
  float crest = smoothstep(0.7, 0.94, edge) * (1.0 - smoothstep(1.04, 1.42, edge));
  float middle = 1.0 - smoothstep(0.6, 0.86, edge);
  vec3 N = normalize(vWkNormal);
  float light = 0.42 + 0.58 * max(dot(N, u_sun), 0.0);
  vec3 thrown = u_tint * light * (0.86 + 0.28 * streak);
  float eye = length(cameraPosition - vWkWorld);
  float alpha = max(crest * u_body, middle * u_clear) * min(vWkData.z, 1.0) * smoothstep(4.2, 6.0, eye) * (1.0 - smoothstep(110.0, 190.0, eye));
  if (alpha < 0.01) discard;
  outColor = vec4(mix(u_bed, thrown, crest / max(crest + middle, 0.001)), alpha);
}`;
const WAKE_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WakeVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) data: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> WakeVarying {
  var out: WakeVarying;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let strength = length(a_normal);
  out.world = world.xyz;
  out.normal = a_normal / max(strength, 0.0001);
  out.data = vec3<f32>(a_uv, strength);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}`);
const WAKE_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
fn wkHash(q: vec2<f32>) -> f32 { var p = fract(q * vec2<f32>(0.1031, 0.1130)); p = p + vec2<f32>(dot(p, p.yx + vec2<f32>(33.33))); return fract((p.x + p.y) * p.x); }
fn wkNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(wkHash(i), wkHash(i + vec2<f32>(1.0, 0.0)), f.x), mix(wkHash(i + vec2<f32>(0.0, 1.0)), wkHash(i + vec2<f32>(1.0, 1.0)), f.x), f.y);
}
@fragment fn fs_main(@location(0) vWkWorld: vec3<f32>, @location(1) vWkNormal: vec3<f32>, @location(2) vWkData: vec3<f32>) -> @location(0) vec4<f32> {
  let across = abs(vWkData.x);
  let streak = wkNoise(vec2<f32>(vWkData.x * 7.0 + 40.0, vWkData.y * 0.5)) * 0.6 + wkNoise(vec2<f32>(vWkData.x * 17.0 + 90.0, vWkData.y * 1.1)) * 0.4;
  let edge = across + (streak - 0.5) * 0.22;
  let crest = smoothstep(0.7, 0.94, edge) * (1.0 - smoothstep(1.04, 1.42, edge));
  let middle = 1.0 - smoothstep(0.6, 0.86, edge);
  let N = normalize(vWkNormal);
  let light = 0.42 + 0.58 * max(dot(N, aura.u_sun), 0.0);
  let thrown = aura.u_tint * light * (0.86 + 0.28 * streak);
  let eye = length(aura.u_cameraPosition - vWkWorld);
  let alpha = max(crest * aura.u_body, middle * aura.u_clear) * min(vWkData.z, 1.0) * smoothstep(4.2, 6.0, eye) * (1.0 - smoothstep(110.0, 190.0, eye));
  if (alpha < 0.01) { discard; }
  return vec4<f32>(mix(aura.u_bed, thrown, vec3<f32>(crest / max(crest + middle, 0.001))), alpha);
}`);

/** Pale foam lines round a dark parted middle on the wet circuits, so the wake shows on dark road and in the bright sheen; sand on Dustfall. */
export function wakeMaterial(look: CircuitLook): AuraMaterialSpec {
  const sand = look.weather === "dust", sun = sunPosition(look.key.elevationDeg, look.key.azimuthDeg), l = Math.hypot(sun[0], sun[1], sun[2]) || 1;
  return material.custom({
    glsl: { vertex: WAKE_VERTEX_GLSL, fragment: WAKE_FRAGMENT_GLSL },
    wgsl: { vertex: WAKE_VERTEX_WGSL, fragment: WAKE_FRAGMENT_WGSL },
    uniforms: {
      u_tint: { type: "vec3", value: linearRgb(sand ? "#c08d5e" : "#b3cadb") },
      u_bed: { type: "vec3", value: linearRgb(sand ? "#2c2422" : "#0d1017") },
      u_sun: { type: "vec3", value: [sun[0] / l, sun[1] / l, sun[2] / l] },
      u_body: { type: "f32", value: sand ? 0.75 : 0.7 },
      u_clear: { type: "f32", value: sand ? 0.45 : 0.55 }
    },
    side: "double",
    transparent: true,
    depthWrite: false
  });
}

function wakeArrays() {
  const w = COLUMNS.length, quads = WAKE_SLOTS * (ROWS.length - 1) * (w - 1), indices = new Uint32Array(quads * 6);
  for (let s = 0, k = 0; s < WAKE_SLOTS; s++) for (let r = 0; r < ROWS.length - 1; r++) for (let c = 0; c < w - 1; c++) {
    const a = (s * ROWS.length + r) * w + c, b = a + w;
    for (const v of [a, a + 1, b, a + 1, b + 1, b]) indices[k++] = v;
  }
  return { positions: new Float32Array(VERTICES * 3), normals: new Float32Array(VERTICES * 3), uvs: new Float32Array(VERTICES * 2), indices };
}

export function wakeNodes(look: CircuitLook): AuraNodeBuilder<AuraSceneNode>[] {
  const flat = { castShadow: false, receiveShadow: false, frustumCulled: false } as const, sand = look.weather === "dust";
  return [
    geometry.custom(geometry.dynamic(wakeArrays()), { name: WAKE_IDS.sheet, material: wakeMaterial(look), ...flat }).runtime(game.runtimeNode(WAKE_IDS.sheet)),
    instances.custom(lumpGeometry(43), {
      name: WAKE_IDS.spray,
      material: material.pbr({ color: sand ? "#a87a50" : "#9fb2c2", roughness: sand ? 0.95 : 0.3, metalness: 0, clearcoat: 0, sheen: 0 }),
      transforms: Array.from({ length: WAKE_BUDGETS.full.spray }, () => ({ position: [0, -60, 0] as [number, number, number], scale: 0.0001 })),
      ...flat
    }).runtime(game.runtimeNode(WAKE_IDS.spray))
  ];
}

export interface WakeDrone {
  /** Which racer uses this slot: another one starts a new wake. */
  readonly owner: number;
  /** Race distance and lateral position as drawn. */
  readonly s: number;
  readonly x: number;
  readonly height: number;
  /** Metres per second. */
  readonly speed: number;
  readonly boosting: boolean;
}

/** Per drop: distance, lateral, height, their velocities, size. */
const DROP = 7;

export class HoverWake {
  readonly mesh = wakeArrays();
  readonly matrices = new Float32Array(WAKE_BUDGETS.full.spray * 16);
  private readonly pathX = new Float32Array(WAKE_SLOTS * PATH);
  private readonly pathK = new Int32Array(WAKE_SLOTS * PATH).fill(-1 << 30);
  private readonly lastS = new Float64Array(WAKE_SLOTS).fill(NaN);
  private readonly owner = new Int32Array(WAKE_SLOTS).fill(-1);
  private readonly owed = new Float32Array(WAKE_SLOTS);
  private readonly drops = new Float64Array(WAKE_BUDGETS.full.spray * DROP);
  private readonly pose: TrackPose = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly tile: TrackPose = { x: 0, y: 0, z: 0, heading: 0 };
  private random = seededRandom(977);
  private next = 0;
  private drawn = 0;
  private sheet: AuraRuntimeNodeHandle | null = null;
  private spray: AuraRuntimeNodeHandle | null = null;
  private sheetOn = false;
  private sprayOn = false;
  dropCount = 0;

  constructor(readonly tier: GroundFxTier) {}

  /** Takes the nodes of the current scene; call again after every scene change. */
  bind(require: (id: string) => AuraRuntimeNodeHandle): void {
    this.sheet = require(WAKE_IDS.sheet).setVisible(false);
    this.spray = require(WAKE_IDS.spray).setVisible(false);
    this.sheetOn = this.sprayOn = false;
    this.reset();
  }

  reset(): void {
    this.pathK.fill(-1 << 30); this.lastS.fill(NaN); this.owner.fill(-1); this.owed.fill(0);
    this.drops.fill(0); this.dropCount = 0; this.next = 0;
    this.random = seededRandom(977);
    if (this.sheetOn) { this.sheetOn = false; this.sheet?.setVisible(false); }
    if (this.sprayOn) { this.sprayOn = false; this.spray?.setVisible(false); }
  }

  /** `drones[i]` null leaves slot i empty. Slot 0 is the player. `seconds` only moves the slow swell and flow of the water. */
  update(track: TrackView, drones: readonly (WakeDrone | null)[], dt: number, seconds: number, reducedMotion: boolean): void {
    const budget = WAKE_BUDGETS[this.tier];
    if (budget.wakes === 0) return;
    const step = Math.max(0, Math.min(0.1, dt)), here = track.progress;
    let shown = 0;
    for (let i = 0; i < WAKE_SLOTS; i++) {
      const d = drones[i] ?? null;
      const power = d && shown < budget.wakes ? wakePower(d.speed, d.height) : 0;
      if (d) this.follow(i, d); else { this.owner[i] = -1; this.lastS[i] = NaN; }
      if (d && power > 0.02 && d.s - here > -14 && d.s - here < 190) {
        this.write(track, i, d, power * (d.boosting ? 1.2 : 1), seconds, reducedMotion ? 0.35 : 1);
        shown++;
        if (budget.spray > 0 && !reducedMotion && d.s - here < 60) this.throwDrops(i, d, power, step, budget.spray);
      } else if (this.drawn & (1 << i)) this.erase(i);
    }
    if (this.sheetOn !== shown > 0) { this.sheetOn = shown > 0; this.sheet?.setVisible(this.sheetOn); }
    if (shown > 0) {
      this.sheet?.updateAttribute?.("position", { array: this.mesh.positions, skipBoundsRefresh: true });
      this.sheet?.updateAttribute?.("normal", { array: this.mesh.normals, skipBoundsRefresh: true });
      this.sheet?.updateAttribute?.("uv", { array: this.mesh.uvs, skipBoundsRefresh: true });
    }
    if (this.dropCount > 0) this.moveDrops(track, step);
    if (this.sprayOn !== this.dropCount > 0) { this.sprayOn = this.dropCount > 0; this.spray?.setVisible(this.sprayOn); }
  }

  /** Remembers the lateral position at every 1.5 m of the way. */
  private follow(i: number, d: WakeDrone): void {
    const last = this.lastS[i]!, fresh = this.owner[i] !== d.owner || !(Math.abs(d.s - last) < JUMP);
    if (fresh) { this.owner[i] = d.owner; this.pathK.fill(-1 << 30, i * PATH, (i + 1) * PATH); }
    const to = Math.floor(d.s / PATH_STEP), from = fresh ? to : Math.floor(last / PATH_STEP) + 1;
    for (let k = from; k <= to; k++) { const at = i * PATH + (((k % PATH) + PATH) % PATH); this.pathK[at] = k; this.pathX[at] = d.x; }
    this.lastS[i] = d.s;
  }

  private write(track: TrackView, i: number, d: WakeDrone, power: number, seconds: number, tall: number): void {
    const { positions, normals, uvs } = this.mesh, w = COLUMNS.length, pose = this.pose, flow = (seconds % 600) * 1.2 - i * 37;
    this.drawn |= 1 << i;
    let x = d.x, alive = true;
    for (let r = 0; r < ROWS.length; r++) {
      const q = ROWS[r]!, s = d.s - q, k = Math.floor(s / PATH_STEP), at = i * PATH + (((k % PATH) + PATH) % PATH);
      if (q > PATH_STEP) { if (this.pathK[at] === k) x += (this.pathX[at]! - x) * 0.85; else alive = false; }
      track.place(s - track.progress, x, 0, pose);
      // the drawn deck is made of level 12 m tiles: stay on top of the one under this row
      track.place(Math.floor(s / 12) * 12 + 6 - track.progress, x, 0, this.tile);
      const y = Math.max(pose.y, this.tile.y) + LIFT, c = Math.cos(pose.heading), n = Math.sin(pose.heading);
      const half = wakeHalfWidth(q), wall = wakeCrest(q) * power * tall, strength = alive ? power * wakeEnds(q) * clearOfCamera(pose.z) : 0;
      for (let v = 0; v < w; v++) {
        const [side, place] = COLUMNS[v]!, o = ((i * ROWS.length + r) * w + v) * 3;
        const swell = 1 + 0.16 * Math.sin(q * 1.15 - seconds * 2.1 + side * 1.3 + i * 2.2);
        const offset = side * half * (place <= 1 ? place : 1.12 + 0.35 * wall), rise = place === 1 ? wall * swell : place === 0.5 ? wall * 0.12 : 0;
        // inner faces look back at the middle, outer faces away from it
        const tilt = place === 0 ? 0 : (place < 1 ? -side : side) * Math.min(1.1, wall * 6), l = strength / Math.hypot(1, tilt);
        positions[o] = pose.x + c * offset; positions[o + 1] = y + rise; positions[o + 2] = pose.z + n * offset;
        normals[o] = c * tilt * l; normals[o + 1] = l; normals[o + 2] = n * tilt * l;
        const u = (o / 3) * 2;
        uvs[u] = side * place; uvs[u + 1] = q - flow;
      }
    }
  }

  private erase(i: number): void {
    const from = i * ROWS.length * COLUMNS.length * 3;
    this.mesh.normals.fill(0, from, from + ROWS.length * COLUMNS.length * 3);
    this.drawn &= ~(1 << i);
  }

  private throwDrops(i: number, d: WakeDrone, power: number, dt: number, capacity: number): void {
    const random = this.random, D = this.drops;
    this.owed[i] = Math.min(6, this.owed[i]! + dt * power * (i === 0 ? 120 : 34));
    while (this.owed[i]! >= 1) {
      this.owed[i] = this.owed[i]! - 1;
      const o = this.next * DROP, side = random() < 0.5 ? -1 : 1, q = 0.6 + 2.2 * random();
      this.next = (this.next + 1) % capacity;
      if (D[o + 6]! === 0) this.dropCount++;
      D[o] = d.s - q; D[o + 1] = d.x + side * wakeHalfWidth(q); D[o + 2] = 0.06 + 0.06 * random();
      D[o + 3] = d.speed * (0.94 + 0.05 * random()); D[o + 4] = side * (0.6 + 1.6 * random()); D[o + 5] = 0.9 + 1.5 * random();
      D[o + 6] = 0.026 + 0.034 * random();
    }
  }

  private moveDrops(track: TrackView, dt: number): void {
    const D = this.drops, M = this.matrices, pose = this.pose, capacity = WAKE_BUDGETS.full.spray;
    for (let i = 0; i < capacity; i++) {
      const o = i * DROP, m = i * 16;
      let size = D[o + 6]!;
      if (size > 0) {
        D[o + 5] = D[o + 5]! - 9.8 * dt;
        D[o] = D[o]! + D[o + 3]! * dt; D[o + 1] = D[o + 1]! + D[o + 4]! * dt; D[o + 2] = D[o + 2]! + D[o + 5]! * dt;
        if (D[o + 2]! < 0.05) { D[o + 6] = size = 0; this.dropCount--; }
      }
      if (size > 0) { track.place(D[o]! - track.progress, D[o + 1]!, D[o + 2]!, pose); size *= clearOfCamera(pose.z); }
      const c = Math.cos(pose.heading) * size, n = Math.sin(pose.heading) * size;
      M[m] = c; M[m + 1] = 0; M[m + 2] = n; M[m + 3] = 0; M[m + 4] = 0; M[m + 5] = size; M[m + 6] = 0; M[m + 7] = 0;
      M[m + 8] = -n * 2; M[m + 9] = 0; M[m + 10] = c * 2; M[m + 11] = 0;
      M[m + 12] = size > 0 ? pose.x : 0; M[m + 13] = size > 0 ? pose.y : -60; M[m + 14] = size > 0 ? pose.z : 0; M[m + 15] = 1;
    }
    this.spray?.setInstanceMatrices(M, capacity);
  }
}
