/**
 * What play leaves on the court. Dry courts: chalky shoe prints behind runners, a scuff and a cloud of dust where a
 * jumper lands, a player cuts hard or the ball bounces. The wet court (Shanghai): rings, drops and a thrown sheet of
 * water instead. Presentation only: it watches the drawn state (positions and speeds), never changes it, and has its own
 * random numbers. Dust and drops follow ballistic paths with drag; nothing here is a fluid or granular solver.
 *
 * Flash safety: nothing glows or blinks, the dust is thin, and the ball marks at most twice a second.
 */
import { geometry, instances, material, type AuraNodeInput, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { PuffPool, puffGeometry, puffSpec } from "../../../examples/shared/ground-fx";
import { WATER_STYLE, createSplashRuntime, type SplashRuntime, type SplashTier } from "../../../examples/shared/liquid-splash";
import { linearRgb } from "../../showcase-port-shared/settlingDebris";

export interface CourtMarkBudget { readonly prints: number; readonly scuffs: number; readonly dust: number; readonly drops: number; readonly rings: number; readonly foam: number; readonly sheets: number }
export const COURT_MARK_BUDGETS: Readonly<Record<SplashTier, CourtMarkBudget>> = {
  full: { prints: 220, scuffs: 24, dust: 96, drops: 110, rings: 40, foam: 40, sheets: 2 },
  small: { prints: 90, scuffs: 12, dust: 40, drops: 48, rings: 18, foam: 18, sheets: 1 },
  // Low quality and reduced motion: marks on the floor only, nothing thrown.
  minimal: { prints: 40, scuffs: 6, dust: 0, drops: 0, rings: 8, foam: 6, sheets: 0 }
};
export const COURT_MARK_NODES = { prints: "court-shoe-prints", scuffs: "court-scuffs", dust: "court-chalk-dust", splash: "court-splash" } as const;

export const PRINT_SECONDS = 14;
const FADE_SECONDS = 5;
/** Above the painted lines (their tops are at 0.024). */
const FLOOR_Y = 0.028;
/** Metres between two prints of a runner, and the slowest run that leaves any. */
const STRIDE = 1.2, RUN_SPEED = 2.2;
/** A move longer than this in one frame is a new check or a rematch, not a step. */
const TELEPORT = 0.9;
export const BALL_GAP_SECONDS = 0.5;
const WARM_FRAMES = 40;

export interface MarkBody { readonly x: number; readonly y: number; readonly z: number; readonly vx: number; readonly vz: number }
export interface MarkBall { readonly x: number; readonly y: number; readonly z: number }
export type MarkNodes = { get(id: string): AuraRuntimeNodeHandle | undefined };

interface Watch { x: number; z: number; y: number; sx: number; sz: number; air: number; run: number; side: number; cut: number; seen: boolean }

/** Flat ellipses (x, z, half sizes, turn), facing up. */
function blobs(list: readonly (readonly [number, number, number, number, number])[]) {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  for (const [x, z, rx, rz, turn] of list) {
    const centre = positions.length / 3, c = Math.cos(turn), s = Math.sin(turn);
    positions.push(x, 0, z);
    normals.push(0, 1, 0);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2, u = Math.cos(a) * rx, v = Math.sin(a) * rz;
      positions.push(x + u * c + v * s, 0, z - u * s + v * c);
      normals.push(0, 1, 0);
      indices.push(centre, centre + 1 + ((k + 1) % 10), centre + 1 + k);
    }
  }
  return geometry.define({ positions, normals, indices });
}
/** A sneaker sole one unit long: tread bars across the forefoot and the heel. */
const soleGeometry = () => blobs([[0, 0.4, 0.13, 0.045, 0], [0, 0.29, 0.17, 0.045, 0], [0, 0.18, 0.185, 0.045, 0], [0, 0.07, 0.17, 0.045, 0], [0, -0.22, 0.12, 0.045, 0], [0, -0.32, 0.135, 0.045, 0], [0, -0.42, 0.11, 0.04, 0]]);
/** Streaks thrown outwards from a landing, about one unit in radius. */
function scuffGeometry() {
  const random = seededRandom(5);
  return blobs(Array.from({ length: 22 }, (_, i) => {
    const a = (i / 22) * Math.PI * 2 + random() * 0.25, r = 0.3 + 0.62 * random();
    return [Math.sin(a) * r, Math.cos(a) * r, 0.018 + 0.03 * random(), 0.07 + 0.15 * random(), a] as const;
  }));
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

  put(x: number, z: number, yaw: number, size: number, alpha: number, color: readonly number[]): void {
    if (this.capacity === 0) return;
    const i = this.next, o = i * 16, m = this.matrices, c = Math.cos(yaw) * size, s = Math.sin(yaw) * size;
    this.next = (i + 1) % this.capacity;
    if (this.left[i]! <= 0) this.live++;
    this.left[i] = PRINT_SECONDS;
    this.alpha[i] = alpha;
    m[o] = c; m[o + 1] = 0; m[o + 2] = -s; m[o + 5] = 1; m[o + 8] = s; m[o + 9] = 0; m[o + 10] = c;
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
  private chalk: readonly number[] = [0.8, 0.76, 0.7];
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

  /** Nodes for a freshly built court; earlier marks are gone. Dust and marks are chalk tinted by the floor. */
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
    this.chalk = floor.map((v) => v * 0.2 + 0.68);
    const chalk = material.pbr({ name: "court chalk", color: "#ffffff", roughness: 0.95, metalness: 0, alphaMode: "blend", opacity: 0.99, depthWrite: false });
    const marks = (id: string, name: string, shape: ReturnType<typeof soleGeometry>, count: number): AuraNodeInput => instances.custom(shape, {
      ...flat, name, material: chalk, transforms: Array.from({ length: count }, () => ({ position: [0, -80, 0] as [number, number, number], scale: 1e-4 })), colors: Array.from({ length: count }, () => "#ffffff")
    }).runtime({ id, mutable: true });
    const out = [marks(COURT_MARK_NODES.prints, "shoe prints", soleGeometry(), this.budget.prints), marks(COURT_MARK_NODES.scuffs, "landing scuffs", scuffGeometry(), this.budget.scuffs)];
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
      if (turn > 3.4 && w.cut === 0) { w.cut = 0.8; this.skid(b.x, b.z, w.sx, w.sz, turn); }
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
    this.prints.put(x, z, Math.atan2(fx, fz), 0.36, 0.3 + 0.12 * random(), this.chalk);
    if (speed > 4) this.puff(x, z, 1, 0.16, fx * -0.5, fz * -0.5);
  }

  /** A jumper comes down; `weight` 1 is a dunk. */
  private land(x: number, z: number, weight: number): void {
    this.events++;
    if (this.splash) {
      this.splash.field.throwUp({ x, y: 0.012, z, strength: 0.14 + 0.36 * weight, radius: 0.24, sheet: weight > 0.55 });
      return;
    }
    this.scuffs.put(x, z, this.random() * 6.28, 0.5 + 0.75 * weight, 0.34 + 0.2 * weight, this.chalk);
    this.puff(x, z, Math.round(5 + 13 * weight), 0.24 + 0.24 * weight, 0, 0);
  }

  private skid(x: number, z: number, vx: number, vz: number, turn: number): void {
    this.events++;
    if (this.splash) {
      this.splash.field.throwUp({ x, y: 0.012, z, strength: 0.16, radius: 0.16, pushX: vx * 0.25, pushZ: vz * 0.25, arc: 2.4, sheet: false });
      return;
    }
    this.scuffs.put(x, z, Math.atan2(vx, vz), 0.42, 0.34, this.chalk);
    this.puff(x, z, Math.min(7, Math.round(2 + turn)), 0.24, vx * 0.35, vz * 0.35);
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
    this.scuffs.put(x, z, this.random() * 6.28, 0.2 + 0.22 * drop, 0.3, this.chalk);
    this.puff(x, z, Math.round(2 + 6 * drop), 0.14 + 0.16 * drop, 0, 0);
  }

  private puff(x: number, z: number, count: number, size: number, pushX: number, pushZ: number): void {
    const { random } = this, scale = this.budget.dust / COURT_MARK_BUDGETS.full.dust, n = Math.ceil(count * scale);
    for (let k = 0; k < n; k++) {
      const a = random() * 6.28, out = size * (2.2 + 3.4 * random());
      this.dust.emit(x, 0.06, z, Math.sin(a) * out + pushX, size * (1.4 + 2.4 * random()), Math.cos(a) * out + pushZ, size * 0.4, size * (0.95 + 0.6 * random()), 0.8 + 0.7 * random(), 0.24 + 0.1 * random());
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
