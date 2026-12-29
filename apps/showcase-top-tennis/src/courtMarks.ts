/**
 * What a rally leaves on the court: ball skids, slide scuffs with a pushed-up lip, footprints, and the clay, turf or sand
 * thrown by a slide or a bounce.
 *
 * Presentation only and not a solver: marks are flat quads whose lip is shaded as relief, and thrown bits are ballistic. The
 * layer reads the match state and never writes it. Marks lie still, so they cannot flash.
 */
import { geometry, instances, material, type AuraApp } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { COURT_X, COURT_Z } from "../../../examples/aura-slam/view/constants";
import { GrainPool, PuffPool, lumpGeometry, puffGeometry, puffSpec, type GroundFxTier } from "../../../examples/shared/ground-fx";
import { WGSL_CLIP, WGSL_ENVIRONMENT_FOG, WGSL_MATH, WGSL_NOISE, wgslStage } from "../../showcase-port-shared/wgsl-twins";
import { hexToLinearRgb, type CustomMaterialSpec } from "./slamShaders";

export const MARK_IDS = { marks: "slam-court-marks", puffs: "slam-court-puffs", bits: "slam-court-bits" } as const;
export const MARK_BUDGETS: Readonly<Record<GroundFxTier, { readonly marks: number; readonly puffs: number; readonly bits: number }>> = {
  full: { marks: 240, puffs: 72, bits: 120 },
  mobile: { marks: 120, puffs: 24, bits: 36 },
  minimal: { marks: 60, puffs: 0, bits: 0 },
  off: { marks: 0, puffs: 0, bits: 0 }
};

export interface MarkLook {
  /** Scraped middle and pushed-up lip. */
  readonly cut: string;
  readonly lip: string;
  readonly cutAlpha: number;
  readonly lipAlpha: number;
  /** Colour of the thrown bits and puffs; `thrown` 0..1 is how much flies. */
  readonly bits: string;
  readonly thrown: number;
  /** Colour of a ball mark where it differs from a scuff (felt on acrylic). */
  readonly ball?: string;
  /** Metres between shoe marks while running; 0 for none. */
  readonly stride: number;
  /**
   * Hard courts: a slide leaves one short rubber scuff instead of a long furrow. Half length and half width (m), strength, the
   * running speed (m/s) and the pause (s) it takes, and how far (m) scuffs keep from each other, so they never pile up.
   */
  readonly scuff?: { readonly long: number; readonly wide: number; readonly alpha: number; readonly from: number; readonly pause: number; readonly apart: number };
  /** Seconds a mark stays; Infinity keeps it until the match ends or the pool is full. */
  readonly seconds: number;
}
export const MARK_LOOKS: Readonly<Record<string, MarkLook>> = {
  clay: { cut: "#84381d", lip: "#eaa678", cutAlpha: 0.78, lipAlpha: 0.9, bits: "#c9764c", thrown: 1, stride: 0.95, seconds: Infinity },
  grass: { cut: "#8d7443", lip: "#b9c98a", cutAlpha: 0.72, lipAlpha: 0.6, bits: "#6f8a45", thrown: 0.8, stride: 0, seconds: Infinity },
  beach: { cut: "#d8c398", lip: "#f3e4c2", cutAlpha: 0.6, lipAlpha: 0.9, bits: "#e2cda2", thrown: 0.9, stride: 0.95, seconds: 45 },
  desert: { cut: "#cfa677", lip: "#eccb9c", cutAlpha: 0.55, lipAlpha: 0.85, bits: "#d3ab7c", thrown: 0.8, stride: 0.95, seconds: 45 },
  moon: { cut: "#8f949b", lip: "#c9ced5", cutAlpha: 0.5, lipAlpha: 0.8, bits: "#a4a9b0", thrown: 0.7, stride: 0.95, seconds: 60 },
  // New York is what a first visitor sees: black rubber from the shoes, pale felt from the ball
  hard: { cut: "#081019", lip: "#a9c6d8", ball: "#e6f0cf", cutAlpha: 0.84, lipAlpha: 0.1, bits: "#d5e2ea", thrown: 0.25, stride: 0, scuff: { long: 0.28, wide: 0.085, alpha: 0.72, from: 3.2, pause: 1.2, apart: 0.9 }, seconds: 60 }
};
export const markLook = (venue: string): MarkLook => MARK_LOOKS[venue] ?? MARK_LOOKS.hard!;

/** Below the tops of the painted lines, above the court and the mow stripes. */
const MARK_Y = 0.0135;
const BALL = 0, SLIDE = 1, FOOT = 2;

/* normal = (long axis x, opacity, long axis z); uv = whole numbers (seed, kind) plus the corner in 0.1..0.9 */
const VERTEX_GLSL = /* glsl */ `
out vec3 vWorld;
out vec3 vAxis;
out vec2 vMark;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vAxis = normal;
  vMark = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;
const FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
in vec3 vWorld;
in vec3 vAxis;
in vec2 vMark;
out vec4 outColor;
float mkHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float mkNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mkHash(i), mkHash(i + vec2(1.0, 0.0)), f.x), mix(mkHash(i + vec2(0.0, 1.0)), mkHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 id = floor(vMark), p = (fract(vMark) - 0.5) / 0.4;
  float slide = step(0.5, id.y) * (1.0 - step(1.5, id.y));
  float rough = mkNoise(vWorld.xz * 17.0 + id.x * 5.0) - 0.5;
  float drag = mkNoise(vec2(p.x * 1.6 + id.x * 7.0, p.y * 9.0)) - 0.5;
  // distance to the edge of the mark: an oval, or for a slide a strip that starts thin and ends in a lip
  float oval = length(p) + rough * 0.22;
  float strip = max(abs(p.y) / mix(0.55, 1.0, smoothstep(-1.0, 0.1, p.x)), abs(p.x + 0.04)) + rough * 0.16 + drag * 0.2;
  float r = mix(oval, strip, slide);
  float cut = (1.0 - smoothstep(0.52, 0.7, r)) * mix(1.0, 0.72 + 0.8 * drag, slide);
  float front = mix(0.45, 1.0, smoothstep(-0.2, 0.8, p.x));
  float lip = smoothstep(0.52, 0.72, r) * (1.0 - smoothstep(0.8, 0.98, r)) * front;
  vec2 along = normalize(vAxis.xz + vec2(1e-5, 0.0)), outward = normalize(along * p.x + vec2(-along.y, along.x) * p.y + vec2(1e-5));
  float slope = (smoothstep(0.66, 0.82, r) * 2.0 - 1.0) * lip * 0.85;
  vec3 N = normalize(vec3(outward.x * slope, 1.0, outward.y * slope));
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDir);
  float shadow = a3dSunShadowAuto(vWorld, vec3(0.0, 1.0, 0.0));
  float alpha = max(cut * markAlpha.x, lip * markAlpha.y) * vAxis.y;
  if (alpha < 0.01) discard;
  vec3 albedo = mix(mix(ballColor, cutColor, step(0.5, id.y)), lipColor, lip / max(cut + lip, 0.001)) * (0.9 + 0.3 * rough);
  vec3 ambientFill = markAlpha.z > 0.5 ? vec3(0.24, 0.30, 0.42) : vec3(0.32, 0.37, 0.45);
  vec3 direct = sunColor * (markAlpha.z > 0.5 ? 0.94 : 1.08) * (0.34 + 0.66 * max(dot(N, L), 0.0)) * shadow;
  outColor = vec4(albedo * (ambientFill * 0.58 + direct), alpha);
}`;
const VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct MarkVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) axis: vec3<f32>,
  @location(2) mark: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> MarkVarying {
  var out: MarkVarying;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.axis = a_normal;
  out.mark = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);
const FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG, "#include <a3d_scene>", "#include <a3d_shadow>"], /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vAxis: vec3<f32>, @location(2) vMark: vec2<f32>, @builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
  let id = floor(vMark);
  let p = (fract(vMark) - vec2<f32>(0.5)) / 0.4;
  let slide = step(0.5, id.y) * (1.0 - step(1.5, id.y));
  let rough = a3dValueNoise2(vWorld.xz * 17.0 + vec2<f32>(id.x * 5.0)) - 0.5;
  let drag = a3dValueNoise2(vec2<f32>(p.x * 1.6 + id.x * 7.0, p.y * 9.0)) - 0.5;
  let oval = length(p) + rough * 0.22;
  let strip = max(abs(p.y) / mix(0.55, 1.0, smoothstep(-1.0, 0.1, p.x)), abs(p.x + 0.04)) + rough * 0.16 + drag * 0.2;
  let r = mix(oval, strip, slide);
  let cut = (1.0 - smoothstep(0.52, 0.7, r)) * mix(1.0, 0.72 + 0.8 * drag, slide);
  let front = mix(0.45, 1.0, smoothstep(-0.2, 0.8, p.x));
  let lip = smoothstep(0.52, 0.72, r) * (1.0 - smoothstep(0.8, 0.98, r)) * front;
  let along = normalize(vAxis.xz + vec2<f32>(1e-5, 0.0));
  let outward = normalize(along * p.x + vec2<f32>(-along.y, along.x) * p.y + vec2<f32>(1e-5));
  let slope = (smoothstep(0.66, 0.82, r) * 2.0 - 1.0) * lip * 0.85;
  let N = normalize(vec3<f32>(outward.x * slope, 1.0, outward.y * slope));
  let L = a3dSafeNormalize3(select(aura.u_sunDir, aura.u_a3dSunDirection, length(aura.u_a3dSunDirection) > 0.1), vec3<f32>(0.0, 1.0, 0.0));
  let shadow = a3dSunShadowPx(vWorld, vec3<f32>(0.0, 1.0, 0.0), L, fragCoord.xy);
  let alpha = max(cut * aura.u_markAlpha.x, lip * aura.u_markAlpha.y) * vAxis.y;
  if (alpha < 0.01) { discard; }
  let albedo = mix(mix(aura.u_ballColor, aura.u_cutColor, vec3<f32>(step(0.5, id.y))), aura.u_lipColor, vec3<f32>(lip / max(cut + lip, 0.001))) * (0.9 + 0.3 * rough);
  let ambientFill = select(vec3<f32>(0.32, 0.37, 0.45), vec3<f32>(0.24, 0.30, 0.42), aura.u_markAlpha.z > 0.5);
  let direct = aura.u_sunColor * select(1.08, 0.94, aura.u_markAlpha.z > 0.5) * (0.34 + 0.66 * max(dot(N, L), 0.0)) * shadow;
  return vec4<f32>(a3dApplyEnvironmentFog(albedo * (ambientFill * 0.58 + direct), vWorld, fragCoord.xy), alpha);
}`);

export interface MarkLight { readonly sunDir: readonly [number, number, number]; readonly sunHex: string; readonly isNight: boolean }
export const courtMarksSpec = (venue: string, light: MarkLight): CustomMaterialSpec => {
  const look = markLook(venue);
  return {
    glsl: { vertex: VERTEX_GLSL, fragment: FRAGMENT_GLSL },
    wgsl: { vertex: VERTEX_WGSL, fragment: FRAGMENT_WGSL },
    uniforms: {
      cutColor: { type: "color3", value: hexToLinearRgb(look.cut) },
      ballColor: { type: "color3", value: hexToLinearRgb(look.ball ?? look.cut) },
      lipColor: { type: "color3", value: hexToLinearRgb(look.lip) },
      sunDir: { type: "vec3", value: [...light.sunDir] },
      sunColor: { type: "color3", value: hexToLinearRgb(light.sunHex) },
      markAlpha: { type: "vec3", value: [look.cutAlpha, look.lipAlpha, light.isNight ? 1 : 0] }
    },
    receiveShadow: true,
    fog: true,
    transparent: true,
    depthWrite: false,
    side: "double"
  };
};

interface MarkActor { readonly x?: number; readonly y?: number }
export interface MarkState {
  readonly mode?: string;
  readonly player?: MarkActor;
  readonly ai?: MarkActor;
  readonly ball?: { readonly vx?: number; readonly vy?: number };
  readonly marks?: readonly unknown[];
  readonly score?: { readonly playerGames?: number; readonly aiGames?: number };
}
/** A drawn step faster than this (m/s) is a change of ends or a reset, not running. */
const TELEPORT = 13, BRAKE_FROM = 2.4;
const flat = () => 0;

export class CourtMarks {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly puffs: PuffPool;
  readonly bits: GrainPool;
  private readonly rgba: Float32Array;
  private readonly born: Float64Array;
  private readonly capacity: number;
  /** Per player: last x, z, smoothed velocity x, z, wait before the next slide, metres since the last footprint, foot. */
  private readonly feet = [new Float64Array(7), new Float64Array(7)] as const;
  private readonly shown = new Map<string, boolean>();
  private random = seededRandom(1877);
  private venue = "";
  private look = markLook("hard");
  private next = 0;
  private clock = 0;
  private sweep = 0;
  private ballKey = "";
  private games = 0;
  private dirty = false;
  count = 0;
  slides = 0;

  constructor(readonly tier: GroundFxTier, private readonly reducedMotion: () => boolean = () => false) {
    const budget = MARK_BUDGETS[tier];
    this.capacity = budget.marks;
    this.positions = new Float32Array(budget.marks * 12);
    this.normals = new Float32Array(budget.marks * 12);
    this.uvs = new Float32Array(budget.marks * 8);
    this.born = new Float64Array(budget.marks).fill(-1);
    this.puffs = new PuffPool(budget.puffs, 0.5, 2.4);
    this.bits = new GrainPool(budget.bits, 9.8, 0.6);
    this.rgba = new Float32Array(budget.bits * 4).fill(1);
    this.feet.forEach((f) => f.fill(NaN, 0, 2));
  }

  /** Adds the layer to a live app. */
  mount(app: AuraApp, venue: string, light: MarkLight): void {
    if (this.capacity === 0 || !app.nodes.add) return;
    const plain = { castShadow: false, frustumCulled: false } as const, indices = new Uint32Array(this.capacity * 6);
    for (let i = 0; i < this.capacity; i++) indices.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4, i * 4 + 3, i * 4 + 2], i * 6);
    this.setVenue(venue);
    app.nodes.add(geometry.custom(geometry.dynamic({ positions: this.positions, normals: this.normals, uvs: this.uvs, indices }), { name: MARK_IDS.marks, material: material.custom(courtMarksSpec(venue, light)), receiveShadow: true, ...plain }).runtime({ id: MARK_IDS.marks, mutable: true }));
    if (this.puffs.capacity > 0) app.nodes.add(geometry.custom(puffGeometry(this.puffs), { name: MARK_IDS.puffs, material: material.custom(puffSpec(hexToLinearRgb(this.look.bits))), receiveShadow: false, ...plain }).runtime({ id: MARK_IDS.puffs, mutable: true }));
    if (this.bits.capacity > 0) app.nodes.add(instances.custom(lumpGeometry(61), {
      name: MARK_IDS.bits, material: material.pbr({ color: "#ffffff", roughness: 0.95 }), receiveShadow: true, ...plain,
      transforms: Array.from({ length: this.bits.capacity }, () => ({ position: [0, -20, 0] as [number, number, number], scale: 0.0001 })),
      colors: Array.from({ length: this.bits.capacity }, () => "#ffffff")
    }).runtime({ id: MARK_IDS.bits }));
  }

  /** New venue: a clean court in that surface's colours. */
  relight(app: AuraApp, venue: string, light: MarkLight): void {
    if (this.capacity === 0) return;
    if (venue !== this.venue) { this.setVenue(venue); this.clear(); }
    app.nodes.get(MARK_IDS.marks)?.setMaterial(material.custom(courtMarksSpec(venue, light)));
    app.nodes.get(MARK_IDS.puffs)?.setUniform?.("puffTint", hexToLinearRgb(this.look.bits));
  }

  clear(): void {
    this.normals.fill(0); this.born.fill(-1);
    this.count = this.next = this.slides = 0;
    this.puffs.clear(); this.bits.clear();
    this.random = seededRandom(1877);
    this.feet.forEach((f) => { f.fill(0); f.fill(NaN, 0, 2); });
    this.dirty = true;
  }

  update(app: AuraApp, state: MarkState, dtIn: number): void {
    if (this.capacity === 0) return;
    const dt = Math.max(0, Math.min(0.05, dtIn || 0)), games = (state.score?.playerGames ?? 0) + (state.score?.aiGames ?? 0);
    this.clock += dt;
    if ((state.mode === "menu" || games < this.games) && this.count > 0) this.clear();
    this.games = games;
    if (state.mode === "playing" && dt > 0) {
      this.run(0, state.player, dt);
      this.run(1, state.ai, dt);
      this.bounce(state);
    }
    if (this.look.seconds !== Infinity && this.count > 0 && this.clock - this.sweep > 0.25) this.fade();
    const marks = this.show(app, MARK_IDS.marks, this.count > 0);
    if (this.dirty) {
      this.dirty = false;
      marks?.updateAttribute?.("position", { array: this.positions, skipBoundsRefresh: true });
      marks?.updateAttribute?.("normal", { array: this.normals, skipBoundsRefresh: true });
      marks?.updateAttribute?.("uv", { array: this.uvs, skipBoundsRefresh: true });
    }
    const puffs = this.show(app, MARK_IDS.puffs, this.puffs.active), bits = this.show(app, MARK_IDS.bits, this.bits.active);
    if (this.puffs.step(dt)) {
      puffs?.updateAttribute?.("position", { array: this.puffs.positions, skipBoundsRefresh: true });
      puffs?.updateAttribute?.("normal", { array: this.puffs.normals, skipBoundsRefresh: true });
    }
    if (this.bits.step(dt, flat)) bits?.setInstanceMatrices(this.bits.matrices, this.bits.capacity, this.rgba);
  }

  private setVenue(venue: string): void {
    this.venue = venue;
    this.look = markLook(venue);
    const [r, g, b] = hexToLinearRgb(this.look.bits);
    for (let i = 0; i < this.bits.capacity; i++) { this.rgba[i * 4] = r; this.rgba[i * 4 + 1] = g; this.rgba[i * 4 + 2] = b; }
  }

  private show(app: AuraApp, id: string, on: boolean) {
    const node = app.nodes.get(id);
    if (node && this.shown.get(id) !== on) { node.setVisible(on); this.shown.set(id, on); }
    return node;
  }

  /** Slides and footprints from the drawn path of one athlete. */
  private run(who: 0 | 1, actor: MarkActor | undefined, dt: number): void {
    const f = this.feet[who], x = Number(actor?.x) * COURT_X, z = Number(actor?.y) * COURT_Z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const vx = (x - f[0]!) / dt, vz = (z - f[1]!) / dt, now = Math.hypot(vx, vz);
    f[0] = x; f[1] = z;
    f[4] = Math.max(0, f[4]! - dt);
    if (!(now < TELEPORT)) { f[2] = f[3] = 0; return; }
    const before = Math.hypot(f[2]!, f[3]!), kept = before > 0.01 ? (vx * f[2]! + vz * f[3]!) / before : 0;
    // The foot plants when the run loses a third of its speed, or turns, within the smoothing time of about 0.1 s.
    const scuff = this.look.scuff;
    if (before > (scuff?.from ?? BRAKE_FROM) && kept < before * 0.62 && f[4] === 0) {
      this.slide(x, z, f[2]! / before, f[3]! / before, before);
      f[4] = scuff?.pause ?? 0.45;
    }
    const k = 1 - Math.exp(-dt / 0.1);
    f[2] = f[2]! + (vx - f[2]!) * k; f[3] = f[3]! + (vz - f[3]!) * k;
    if (this.look.stride === 0 || now < 1) return;
    f[5] = f[5]! + now * dt;
    if (f[5]! > this.look.stride) {
      f[5] = 0; f[6] = 1 - f[6]!;
      const side = f[6]! > 0 ? 0.17 : -0.17, dx = vx / now, dz = vz / now;
      this.stamp(x - dz * side, z + dx * side, dx, dz, 0.24, 0.13, FOOT, 0.62);
    }
  }

  private slide(x: number, z: number, dx: number, dz: number, speed: number): void {
    const scuff = this.look.scuff, long = Math.min(1.25, 0.42 + speed * 0.13), side = this.random() < 0.5 ? -1 : 1;
    if (scuff) {
      const sx = x - dz * 0.2 * side, sz = z + dx * 0.2 * side;
      if (this.scuffNear(sx, sz, scuff.apart)) return;
      this.slides++;
      this.stamp(sx, sz, dx, dz, scuff.long, scuff.wide, SLIDE, scuff.alpha);
      this.toss(sx, sz, dx, dz, 9, 14, 1.2 + speed * 0.3);
      return;
    }
    this.slides++;
    this.stamp(x + dx * long * 0.35 - dz * 0.2 * side, z + dz * long * 0.35 + dx * 0.2 * side, dx, dz, long, 0.25, SLIDE, 1);
    this.stamp(x - dx * long * 0.2 + dz * 0.24 * side, z - dz * long * 0.2 - dx * 0.24 * side, dx, dz, long * 0.55, 0.17, SLIDE, 0.85);
    this.toss(x + dx * long * 0.9, z + dz * long * 0.9, dx, dz, 9, 14, 1.2 + speed * 0.3);
  }

  /** Whether a scuff that is still there lies closer than `apart` metres. */
  private scuffNear(x: number, z: number, apart: number): boolean {
    for (let i = 0; i < this.capacity; i++) {
      if (this.born[i]! < 0 || Math.floor(this.uvs[i * 8 + 1]!) !== SLIDE) continue;
      const o = i * 12;
      if (Math.hypot((this.positions[o]! + this.positions[o + 6]!) / 2 - x, (this.positions[o + 2]! + this.positions[o + 8]!) / 2 - z) < apart) return true;
    }
    return false;
  }

  private bounce(state: MarkState): void {
    const list = state.marks, mark = (list && list.length > 0 ? list[list.length - 1] : undefined) as { x?: number; y?: number; life?: number } | undefined;
    if (!mark || !Number.isFinite(mark.x) || !Number.isFinite(mark.y) || !((mark.life ?? 0) > 3.5)) return;
    const key = mark.x + ":" + mark.y;
    if (key === this.ballKey) return;
    this.ballKey = key;
    const vx = Number(state.ball?.vx ?? 0) * COURT_X, vz = Number(state.ball?.vy ?? 0) * COURT_Z, v = Math.hypot(vx, vz), dx = v > 0.01 ? vx / v : 0, dz = v > 0.01 ? vz / v : 1;
    this.stamp(mark.x! * COURT_X, mark.y! * COURT_Z, dx, dz, 0.24 + Math.min(0.16, v * 0.01), 0.15, BALL, 1);
    this.toss(mark.x! * COURT_X, mark.y! * COURT_Z, dx, dz, 5, 6, 1.6);
  }

  /** Clay, turf or sand leaving the ground forwards and up. */
  private toss(x: number, z: number, dx: number, dz: number, puffs: number, bits: number, push: number): void {
    const random = this.random, amount = this.look.thrown * (this.reducedMotion() ? 0.35 : 1);
    for (let i = 0, n = Math.round(puffs * amount); i < n; i++) {
      const s = (random() - 0.5) * 1.6, go = push * (0.3 + 0.6 * random());
      this.puffs.emit(x - dz * s * 0.2, 0.08, z + dx * s * 0.2, dx * go - dz * s, 0.5 + 0.9 * random(), dz * go + dx * s, 0.2, 0.75 + 0.6 * random(), 0.7 + 0.5 * random(), 0.5);
    }
    for (let i = 0, n = Math.round(bits * amount); i < n; i++) {
      const s = (random() - 0.5) * 2.4, go = push * (0.4 + 0.9 * random());
      this.bits.emit(x, 0.05, z, dx * go - dz * s, 1.2 + 1.8 * random(), dz * go + dx * s, 0.035 + 0.05 * random(), 2 + 3 * random());
    }
  }

  private stamp(x: number, z: number, dx: number, dz: number, halfLong: number, halfWide: number, kind: number, alpha: number): void {
    const i = this.next, seed = (this.slides * 5 + i * 3) % 13;
    this.next = (i + 1) % this.capacity;
    if (this.born[i]! < 0) this.count++;
    this.born[i] = this.clock;
    for (let c = 0; c < 4; c++) {
      const a = c === 1 || c === 2 ? 1 : -1, b = c >= 2 ? 1 : -1, o = (i * 4 + c) * 3, u = (i * 4 + c) * 2;
      this.positions[o] = x + dx * a * halfLong - dz * b * halfWide; this.positions[o + 1] = MARK_Y; this.positions[o + 2] = z + dz * a * halfLong + dx * b * halfWide;
      this.normals[o] = dx; this.normals[o + 1] = alpha; this.normals[o + 2] = dz;
      this.uvs[u] = seed + 0.5 + a * 0.4; this.uvs[u + 1] = kind + 0.5 + b * 0.4;
    }
    this.dirty = true;
  }

  /** Four times a second: marks on swept courts lose strength over their last third. */
  private fade(): void {
    const step = this.clock - this.sweep, life = this.look.seconds;
    this.sweep = this.clock;
    for (let i = 0; i < this.capacity; i++) {
      if (this.born[i]! < 0) continue;
      const left = life - (this.clock - this.born[i]!);
      if (left > life / 3) continue;
      const keep = left <= 0 ? 0 : Math.max(0, 1 - step / (left + step));
      for (let c = 0; c < 4; c++) this.normals[(i * 4 + c) * 3 + 1] = this.normals[(i * 4 + c) * 3 + 1]! * keep;
      if (left <= 0) { this.born[i] = -1; this.count--; }
      this.dirty = true;
    }
  }
}
