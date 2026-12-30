/**
 * What play leaves on the court. Dry courts: rubber scuffs from both shoes and a cloud of dust where a jumper lands or a
 * player stops or cuts hard, faint shoe prints behind runners, a little dust under the ball. The wet court (Shanghai): rings, drops and a thrown sheet of
 * water instead. Presentation only: it watches the drawn state (positions and speeds), never changes it, and has its own
 * random numbers. Dust and drops follow ballistic paths with drag; nothing here is a fluid or granular solver.
 *
 * Flash safety: nothing glows or blinks, the dust is thin, and the ball marks at most twice a second.
 */
import { geometry, instances, material, type AuraNodeInput, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { PuffPool, puffGeometry, puffSpec } from "../../../examples/shared/ground-fx";
import { WGSL_CLIP, WGSL_INSTANCE_INPUTS, wgslStage } from "../../../examples/shared/wgsl-twins";
import { WATER_STYLE, createSplashRuntime, type SplashRuntime, type SplashTier } from "../../../examples/shared/liquid-splash";
import { linearRgb } from "../../showcase-port-shared/settlingDebris";

export interface CourtMarkBudget { readonly prints: number; readonly scuffs: number; readonly dust: number; readonly drops: number; readonly rings: number; readonly foam: number; readonly sheets: number }
export const COURT_MARK_BUDGETS: Readonly<Record<SplashTier, CourtMarkBudget>> = {
  full: { prints: 220, scuffs: 40, dust: 96, drops: 110, rings: 40, foam: 40, sheets: 2 },
  small: { prints: 90, scuffs: 24, dust: 40, drops: 48, rings: 18, foam: 18, sheets: 1 },
  // Low quality and reduced motion: marks on the floor only, nothing thrown.
  minimal: { prints: 40, scuffs: 14, dust: 0, drops: 0, rings: 8, foam: 6, sheets: 0 }
};
export const COURT_MARK_NODES = { prints: "court-shoe-prints", scuffs: "court-scuffs", dust: "court-chalk-dust", splash: "court-splash" } as const;

export const PRINT_SECONDS = 20;
const FADE_SECONDS = 5;
/** Above the painted lines (their tops are at 0.024). */
const FLOOR_Y = 0.028;
/** Metres between two prints of a runner, and the slowest run that leaves any. */
const STRIDE = 1.2, RUN_SPEED = 2.2;
/** Change of velocity (m/s) that counts as a hard stop, start or cut. */
const HARD_TURN = 2.9;
/** A move longer than this in one frame is a new check or a rematch, not a step. */
const TELEPORT = 0.9;
export const BALL_GAP_SECONDS = 0.5;
const WARM_FRAMES = 40;

export interface MarkBody { readonly x: number; readonly y: number; readonly z: number; readonly vx: number; readonly vz: number }
export interface MarkBall { readonly x: number; readonly y: number; readonly z: number }
export type MarkNodes = { get(id: string): AuraRuntimeNodeHandle | undefined };

interface Watch { x: number; z: number; y: number; sx: number; sz: number; air: number; run: number; side: number; cut: number; seen: boolean }

/** One rubber streak: centre line (x, z) in metres, half width, strength. */
interface Streak { readonly line: readonly (readonly [number, number])[]; readonly half: number; readonly strength: number }
/**
 * Unbroken ribbons lying on the floor. uv is the place across and along the streak, normal.x its strength; the shader rounds
 * the edges and ends off, so no polygon edge shows.
 */
export function streakGeometry(streaks: readonly Streak[]) {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (const { line, half, strength } of streaks) {
    line.forEach(([x, z], k) => {
      const a = line[Math.max(0, k - 1)]!, b = line[Math.min(line.length - 1, k + 1)]!, long = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = ((b[1] - a[1]) / long) * half, nz = (-(b[0] - a[0]) / long) * half;
      const v = positions.length / 3, along = k / (line.length - 1);
      positions.push(x - nx, 0, z - nz, x + nx, 0, z + nz);
      normals.push(strength, 0, 0, strength, 0, 0);
      uvs.push(0, along, 1, along);
      if (k + 1 < line.length) indices.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    });
  }
  return geometry.define({ positions, normals, uvs, indices });
}
const bend = (x: number, z0: number, z1: number, curve: number): [number, number][] => Array.from({ length: 9 }, (_, k) => { const t = k / 8; return [x + curve * t * t, z0 + (z1 - z0) * t]; });
/** Both shoes sliding to a halt at the origin, running along +z. A landing leaves the same pair, shorter and wider. */
export const SCUFF_STREAKS: readonly Streak[] = [
  { line: bend(-0.2, -1.75, 0.15, 0.14), half: 0.13, strength: 1 }, { line: bend(0.18, -1.2, 0.4, 0.18), half: 0.13, strength: 0.9 }
];
/** One whole sole, a unit long. */
export const SOLE_STREAKS: readonly Streak[] = [{ line: [[0, -0.5], [0, 0], [0, 0.5]], half: 0.24, strength: 1 }];

const MARK_VERTEX = /* glsl */ `
out vec2 vAt;
out vec4 vInk;
void main() {
  vAt = uv;
  vInk = vec4(instanceColor.rgb, instanceColor.a * normal.x);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const MARK_FRAGMENT = /* glsl */ `
in vec2 vAt;
in vec4 vInk;
out vec4 outColor;
void main() {
  float across = vAt.x * 2.0 - 1.0;
  float soft = 1.0 - across * across;
  float a = vInk.a * soft * soft * smoothstep(0.0, 0.3, vAt.y) * (1.0 - smoothstep(0.7, 1.0, vAt.y));
  if (a < 0.004) discard;
  outColor = vec4(vInk.rgb, a);
}`;
const MARK_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct MarkVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) at: vec2<f32>,
  @location(1) ink: vec4<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  ${WGSL_INSTANCE_INPUTS},
  @location(12) a_instanceColor: vec4<f32>
) -> MarkVarying {
  var out: MarkVarying;
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  out.at = a_uv;
  out.ink = vec4<f32>(a_instanceColor.rgb, a_instanceColor.a * a_normal.x);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * inst * vec4<f32>(a_position, 1.0));
  return out;
}`);
const MARK_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) at: vec2<f32>, @location(1) ink: vec4<f32>) -> @location(0) vec4<f32> {
  let across = at.x * 2.0 - 1.0;
  let soft = 1.0 - across * across;
  let a = ink.a * soft * soft * smoothstep(0.0, 0.3, at.y) * (1.0 - smoothstep(0.7, 1.0, at.y));
  if (a < 0.004) { discard; }
  return vec4<f32>(ink.rgb, a);
}`);
export const markSpec = (): Parameters<typeof material.custom>[0] => ({
  glsl: { vertex: MARK_VERTEX, fragment: MARK_FRAGMENT },
  wgsl: { vertex: MARK_VERTEX_WGSL, fragment: MARK_FRAGMENT_WGSL },
  side: "double",
  transparent: true,
  depthWrite: false
});

/** Rubber is darker than a bright floor; on a dark floor a scuff shows pale. */
export function scuffColor(floor: readonly number[]): readonly [number, number, number] {
  return 0.2126 * floor[0]! + 0.7152 * floor[1]! + 0.0722 * floor[2]! > 0.06 ? [0.022, 0.016, 0.014] : [0.3, 0.32, 0.36];
}

/** Flat marks that fade out: matrices and linear RGBA of one instanced node. */
class FlatMarks {
  readonly matrices: Float32Array;
  readonly rgba: Float32Array;
  private readonly left: Float32Array;
  private readonly alpha: Float32Array;
  private next = 0;
  private clock = 0;
  live = 0;
  dirty = true;

  constructor(readonly capacity: number) {
    this.matrices = new Float32Array(capacity * 16);
    this.rgba = new Float32Array(capacity * 4);
    this.left = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.clear();
  }

  clear(): void {
    this.left.fill(0);
    this.matrices.fill(0);
    this.live = this.next = 0;
    this.dirty = true;
    for (let i = 0; i < this.capacity; i++) { const o = i * 16; this.matrices[o] = this.matrices[o + 5] = this.matrices[o + 10] = 1e-4; this.matrices[o + 13] = -80; this.matrices[o + 15] = 1; }
  }

  put(x: number, z: number, yaw: number, wide: number, long: number, alpha: number, color: readonly number[]): void {
    if (this.capacity === 0) return;
    const i = this.next, o = i * 16, m = this.matrices, c = Math.cos(yaw), s = Math.sin(yaw);
    this.next = (i + 1) % this.capacity;
    if (this.left[i]! <= 0) this.live++;
    this.left[i] = PRINT_SECONDS;
    this.alpha[i] = alpha;
    m[o] = c * wide; m[o + 1] = 0; m[o + 2] = -s * wide; m[o + 5] = 1; m[o + 8] = s * long; m[o + 9] = 0; m[o + 10] = c * long;
    // A hair apart, so overlapping marks do not fight for the same depth.
    m[o + 12] = x; m[o + 13] = FLOOR_Y + (i % 8) * 0.0004; m[o + 14] = z;
    this.rgba[i * 4] = color[0]!; this.rgba[i * 4 + 1] = color[1]!; this.rgba[i * 4 + 2] = color[2]!; this.rgba[i * 4 + 3] = alpha;
    this.dirty = true;
  }

  step(dt: number): void {
    if (this.live === 0) return;
    // Fading in steps of a tenth of a second is smooth enough over five seconds.
    this.clock += dt;
    if (this.clock < 0.1) return;
    const h = this.clock;
    this.clock = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.left[i]! <= 0) continue;
      const left = this.left[i] = Math.max(0, this.left[i]! - h);
      if (left < FADE_SECONDS) { this.rgba[i * 4 + 3] = this.alpha[i]! * (left / FADE_SECONDS); this.dirty = true; }
      if (left === 0) { this.live--; this.matrices[i * 16 + 13] = -80; }
    }
  }
}

export class CourtMarks {
  readonly budget: CourtMarkBudget;
  readonly prints: FlatMarks;
  readonly scuffs: FlatMarks;
  readonly dust: PuffPool;
  splash: SplashRuntime | null = null;
  /** Landings, cuts and ball bounces marked since the last clear. */
  events = 0;
  private wet = false;
  private mounted = false;
  private ink: readonly number[] = scuffColor([1, 1, 1]);
  private readonly watch: Watch[] = [];
  private readonly ball = { y: 0, fell: 0, top: 0, wait: 0, seen: false };
  private random = seededRandom(91);
  private warm = 0;
  private readonly shown = new Map<string, boolean>();
  private disposed = false;

  constructor(readonly tier: SplashTier) {
    const b = this.budget = COURT_MARK_BUDGETS[tier];
    this.prints = new FlatMarks(b.prints);
    this.scuffs = new FlatMarks(b.scuffs);
    this.dust = new PuffPool(b.dust, 0.9, 2.4);
  }

  /** Nodes for a freshly built court; earlier marks are gone. Dust is tinted by the floor. */
  mount(court: { readonly wet: boolean; readonly floor: string }): AuraNodeInput[] {
    this.wet = court.wet;
    this.mounted = true;
    this.splash = null;
    this.warm = WARM_FRAMES;
    this.shown.clear();
    this.clear();
    const floor = linearRgb(court.floor), flat = { castShadow: false, receiveShadow: false, frustumCulled: false } as const;
    if (court.wet) {
      const { drops, rings, foam, sheets } = this.budget;
      this.splash = createSplashRuntime({
        id: COURT_MARK_NODES.splash, tier: this.tier, budget: { drops, rings, foam, sheets }, heightAt: () => 0.012,
        style: { ...WATER_STYLE, sheet: [0.3, 0.45, 0.58], drop: [0.5, 0.66, 0.78], foam: [0.5, 0.64, 0.74], sheetAlpha: 0.5, dropSize: [0.02, 0.055] }
      });
      return [...this.splash.nodes];
    }
    this.ink = scuffColor(floor);
    const rubber = material.custom(markSpec());
    const marks = (id: string, name: string, shape: ReturnType<typeof streakGeometry>, count: number): AuraNodeInput => instances.custom(shape, {
      ...flat, name, material: rubber, transforms: Array.from({ length: count }, () => ({ position: [0, -80, 0] as [number, number, number], scale: 1e-4 })), colors: Array.from({ length: count }, () => "#ffffff")
    }).runtime({ id, mutable: true });
    const out = [marks(COURT_MARK_NODES.prints, "shoe prints", streakGeometry(SOLE_STREAKS), this.budget.prints), marks(COURT_MARK_NODES.scuffs, "shoe scuffs", streakGeometry(SCUFF_STREAKS), this.budget.scuffs)];
    if (this.budget.dust > 0) {
      const tint = floor.map((v) => v * 0.25 + 0.42) as [number, number, number];
      out.push(geometry.custom(puffGeometry(this.dust), { ...flat, name: "chalk dust", material: material.custom(puffSpec(tint)) }).runtime({ id: COURT_MARK_NODES.dust, mutable: true }));
    }
    return out;
  }

  /** A court without marks (the 4.6 look). */
  unmount(): void { this.clear(); this.mounted = false; this.splash = null; }

  /** A new match: a swept court. */
  clear(): void {
    this.prints.clear();
    this.scuffs.clear();
    this.dust.clear();
    this.splash?.field.clear();
    this.watch.length = 0;
    this.ball.seen = false;
    this.ball.wait = 0;
    this.events = 0;
    this.random = seededRandom(91);
  }

  dispose(): void { this.unmount(); this.disposed = true; }

  get active(): boolean { return this.prints.live + this.scuffs.live > 0 || this.dust.active || (this.splash?.field.active ?? false); }

  /** Reads one display frame of play. */
  observe(bodies: readonly MarkBody[], ball: MarkBall, dt: number): void {
    if (!this.mounted || this.disposed || dt <= 0) return;
    for (let i = 0; i < bodies.length; i++) this.body(i, bodies[i]!, dt);
    this.bounce(ball, dt);
  }

  private body(i: number, b: MarkBody, dt: number): void {
    const w = this.watch[i] ??= { x: 0, z: 0, y: 0, sx: 0, sz: 0, air: 0, run: 0, side: 1, cut: 0, seen: false };
    const step = Math.hypot(b.x - w.x, b.z - w.z);
    if (!w.seen || step > TELEPORT) {
      w.seen = true; w.x = b.x; w.z = b.z; w.y = b.y; w.sx = b.vx; w.sz = b.vz; w.air = w.run = 0; w.cut = 0.5;
      return;
    }
    const speed = Math.hypot(b.vx, b.vz);
    w.x = b.x; w.z = b.z;
    w.cut = Math.max(0, w.cut - dt);
    w.air = Math.max(w.air, b.y);
    if (b.y <= 0.02) {
      if (w.air > 0.25) this.land(b.x, b.z, Math.min(1, w.air / 1.1));
      w.air = 0;
      // A cut: the speed has left its own recent average.
      const turn = Math.hypot(b.vx - w.sx, b.vz - w.sz);
      if (turn > HARD_TURN && w.cut === 0) {
        // Out of a run the shoes slide the old way; from a stand they push off the new way.
        const ran = Math.hypot(w.sx, w.sz) > 1;
        w.cut = 1.2;
        this.skid(b.x, b.z, ran ? w.sx : b.vx, ran ? w.sz : b.vz, turn);
      }
      if (speed > RUN_SPEED) {
        w.run += step;
        if (w.run >= STRIDE) { w.run %= STRIDE; w.side = -w.side; this.stepMark(b, speed, w.side); }
      } else w.run = STRIDE * 0.6;
    }
    const follow = 1 - Math.exp(-6 * dt);
    w.sx += (b.vx - w.sx) * follow;
    w.sz += (b.vz - w.sz) * follow;
    w.y = b.y;
  }

  private stepMark(b: MarkBody, speed: number, side: number): void {
    const fx = b.vx / speed, fz = b.vz / speed, x = b.x - fz * 0.11 * side, z = b.z + fx * 0.11 * side, { random } = this;
    if (this.splash) {
      const f = this.splash.field;
      f.addRing(x, 0, z, 0.05, 0.36, 0.9);
      for (let k = 0; k < 2; k++) f.addDrop(x, 0.03, z, fx * speed * 0.35 + (random() - 0.5) * 1.2, 0.9 + random(), fz * speed * 0.35 + (random() - 0.5) * 1.2, 0.022 + 0.018 * random(), 0, 0);
      return;
    }
    this.prints.put(x, z, Math.atan2(fx, fz), 0.36, 0.36, 0.07 + 0.03 * random(), this.ink);
  }

  /** A jumper comes down; `weight` 1 is a dunk. */
  private land(x: number, z: number, weight: number): void {
    this.events++;
    if (this.splash) {
      this.splash.field.throwUp({ x, y: 0.012, z, strength: 0.14 + 0.36 * weight, radius: 0.24, sheet: weight > 0.55 });
      return;
    }
    this.scuffs.put(x, z, this.random() * 6.28, 1.4, 0.55 + 0.2 * weight, 0.6 + 0.2 * weight, this.ink);
    this.puff(x, z, Math.round(8 + 16 * weight), 0.55 + 0.4 * weight, 0, 0);
  }

  private skid(x: number, z: number, vx: number, vz: number, turn: number): void {
    this.events++;
    if (this.splash) {
      this.splash.field.throwUp({ x, y: 0.012, z, strength: 0.16, radius: 0.16, pushX: vx * 0.25, pushZ: vz * 0.25, arc: 2.4, sheet: false });
      return;
    }
    this.scuffs.put(x, z, Math.atan2(vx, vz), 1, 1, 0.75, this.ink);
    this.puff(x, z, Math.min(12, Math.round(6 + turn)), 0.62, vx * 0.4, vz * 0.4);
  }

  private bounce(ball: MarkBall, dt: number): void {
    const b = this.ball;
    b.wait = Math.max(0, b.wait - dt);
    if (!b.seen) { b.seen = true; b.y = b.top = ball.y; b.fell = 0; return; }
    const dy = ball.y - b.y;
    if (dy < -1e-4) b.fell = b.top - ball.y;
    else if (dy > 1e-4) {
      // It has just turned round near the floor.
      if (b.fell > 0.3 && b.y < 0.36 && b.wait === 0) { b.wait = BALL_GAP_SECONDS; this.ballMark(ball.x, ball.z, Math.min(1, b.fell / 2.6)); }
      b.top = ball.y;
      b.fell = 0;
    }
    b.y = ball.y;
  }

  private ballMark(x: number, z: number, drop: number): void {
    this.events++;
    if (this.splash) { this.splash.field.throwUp({ x, y: 0.012, z, strength: 0.13 + 0.25 * drop, radius: 0.12, sheet: false }); return; }
    // A dribble leaves nothing: single small puffs read as specks.
    if (drop > 0.45) this.puff(x, z, Math.round(3 + 6 * drop), 0.25 + 0.25 * drop, 0, 0);
  }

  private puff(x: number, z: number, count: number, size: number, pushX: number, pushZ: number): void {
    const { random } = this, scale = this.budget.dust / COURT_MARK_BUDGETS.full.dust, n = Math.ceil(count * scale);
    for (let k = 0; k < n; k++) {
      const a = random() * 6.28, out = size * (2.2 + 3.4 * random());
      this.dust.emit(x, 0.06, z, Math.sin(a) * out + pushX, size * (1.4 + 2.4 * random()), Math.cos(a) * out + pushZ, size * 0.4, size * (0.95 + 0.6 * random()), 1.3 + 0.9 * random(), 0.46 + 0.14 * random());
    }
  }

  /** Moves the marks by one display frame and writes them. While `warming` the empty nodes stay drawn so their shaders compile. */
  frame(nodes: MarkNodes, dt: number, warming: boolean): void {
    if (!this.mounted || this.disposed) return;
    const h = Math.min(0.05, Math.max(0, dt));
    if (!warming && this.warm > 0) this.warm--;
    const hold = warming || this.warm > 0;
    if (this.splash) {
      if (!hold || this.splash.field.active) this.splash.frame(nodes as Parameters<SplashRuntime["frame"]>[0], h);
      return;
    }
    this.flat(nodes, COURT_MARK_NODES.prints, this.prints, h, hold);
    this.flat(nodes, COURT_MARK_NODES.scuffs, this.scuffs, h, hold);
    if (this.dust.capacity === 0) return;
    const node = nodes.get(COURT_MARK_NODES.dust);
    if (this.dust.step(h)) {
      node?.updateAttribute?.("position", { array: this.dust.positions, skipBoundsRefresh: true });
      node?.updateAttribute?.("normal", { array: this.dust.normals, skipBoundsRefresh: true });
    }
    if (node) this.show(node, COURT_MARK_NODES.dust, hold || this.dust.active);
  }

  private flat(nodes: MarkNodes, id: string, marks: FlatMarks, dt: number, hold: boolean): void {
    marks.step(dt);
    const node = nodes.get(id);
    if (!node) return;
    if (marks.dirty) { marks.dirty = false; node.setInstanceMatrices(marks.matrices, marks.capacity, marks.rgba); }
    this.show(node, id, hold || marks.live > 0);
  }

  private show(node: AuraRuntimeNodeHandle, id: string, on: boolean): void {
    if ((this.shown.get(id) ?? true) === on) return;
    this.shown.set(id, on);
    node.setVisible(on);
  }
}
