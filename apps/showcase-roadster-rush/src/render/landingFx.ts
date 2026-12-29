/**
 * What a hard landing throws up: white-hot sparks from the underbody, chips of road that bounce and come to rest, and a
 * skirt of dust to either side. A wreck throws more of the same.
 *
 * Everything keeps part of the car's speed. Pieces left standing at 60 m/s would pass the chase camera within a tenth of a
 * second; thrown forward they stay beside the car, fall back and tumble past. Ballistic arcs with bounces, not a solver:
 * nothing collides with the game. World metres in, drawn through the frame's camera offset. Seeded, pooled, silent when idle.
 */
import { geometry, instances, material, type AuraNodeBuilder, type AuraRuntimeNodeHandle, type AuraSceneNode } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { SettlingDebris, settlingDebrisNode } from "../../../showcase-port-shared/settlingDebris";
import { PuffPool, puffGeometry, puffSpec } from "../../../../examples/shared/ground-fx";
import type { SplashTier } from "../../../../examples/shared/liquid-splash";

export const LANDING_BUDGETS: Readonly<Record<SplashTier, { readonly sparks: number; readonly chips: number; readonly puffs: number }>> = {
  full: { sparks: 140, chips: 48, puffs: 28 },
  small: { sparks: 64, chips: 20, puffs: 12 },
  // Low quality and reduced motion: nothing is thrown.
  minimal: { sparks: 0, chips: 0, puffs: 0 }
};

/** Seconds between two bursts: at most two bright moments a second, under the three-flash limit (WCAG 2.3.1). */
export const LANDING_REARM = 0.55;
/** Inner face of the barriers, metres from the centre line: chips bounce off it. */
const WALL_X = 10.1;
const GRAVITY = 16;
/** x y z vx vy vz age life floor size */
const STRIDE = 10;

/** Sparks as streaks along their motion relative to the camera, which rides with the car. */
export class SparkPool {
  readonly matrices: Float32Array;
  private readonly s: Float32Array;
  private next = 0;
  private alive = 0;

  constructor(readonly capacity: number) {
    this.matrices = new Float32Array(capacity * 16);
    this.s = new Float32Array(capacity * STRIDE);
    for (let i = 0; i < capacity; i++) this.hide(i);
  }

  get count(): number { return this.alive; }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, floor: number, size: number): void {
    if (this.capacity === 0) return;
    const o = this.next * STRIDE;
    this.next = (this.next + 1) % this.capacity;
    if (this.s[o + 7] === 0) this.alive++;
    this.s[o] = x; this.s[o + 1] = y; this.s[o + 2] = z; this.s[o + 3] = vx; this.s[o + 4] = vy; this.s[o + 5] = vz;
    this.s[o + 6] = 0; this.s[o + 7] = life; this.s[o + 8] = floor; this.s[o + 9] = size;
  }

  /** `cameraVz` is the camera's own speed along z; the offset maps world metres to the drawn scene; the lens sits at `lensZ` there. */
  step(dt: number, cameraVz: number, ox: number, oy: number, oz: number, lensZ: number): void {
    const { s } = this, keep = Math.exp(-0.9 * dt);
    for (let i = 0; i < this.capacity; i++) {
      const o = i * STRIDE, life = s[o + 7]!;
      if (life === 0) continue;
      const age = (s[o + 6] = s[o + 6]! + dt);
      if (age >= life) { s[o + 7] = 0; this.alive--; this.hide(i); continue; }
      s[o + 4] = s[o + 4]! - GRAVITY * dt;
      s[o + 3] = s[o + 3]! * keep;
      s[o + 5] = s[o + 5]! * keep;
      const x = (s[o] = s[o]! + s[o + 3]! * dt), z = (s[o + 2] = s[o + 2]! + s[o + 5]! * dt);
      let y = s[o + 1]! + s[o + 4]! * dt;
      if (y < s[o + 8]!) { y = s[o + 8]!; s[o + 4] = Math.abs(s[o + 4]!) * 0.45; }
      s[o + 1] = y;
      const rx = s[o + 3]!, ry = s[o + 4]!, rz = s[o + 5]! - cameraVz, speed = Math.hypot(rx, ry, rz) || 1;
      // a streak at the lens would cover the picture
      const near = Math.min(1, Math.max(0, (lensZ - (z + oz) - 1.2) / 2.2));
      const thick = s[o + 9]! * Math.min(1, (1 - age / life) * 1.8) * near;
      this.write(i, x + ox, y + oy, z + oz, rx / speed, ry / speed, rz / speed, Math.max(1e-4, thick), Math.max(1e-4, Math.min(0.75, 0.08 + speed * 0.03) * near));
    }
  }

  clear(): void {
    this.s.fill(0);
    this.alive = this.next = 0;
    for (let i = 0; i < this.capacity; i++) this.hide(i);
  }

  /** Unit box with its long side (z) along the unit vector (ax, ay, az). */
  private write(i: number, x: number, y: number, z: number, ax: number, ay: number, az: number, thick: number, long: number): void {
    const m = this.matrices, o = i * 16, flat = Math.hypot(ax, az), bx = flat > 1e-3 ? az / flat : 1, bz = flat > 1e-3 ? -ax / flat : 0;
    m[o] = bx * thick; m[o + 1] = 0; m[o + 2] = bz * thick; m[o + 3] = 0;
    m[o + 4] = ay * bz * thick; m[o + 5] = (az * bx - ax * bz) * thick; m[o + 6] = -ay * bx * thick; m[o + 7] = 0;
    m[o + 8] = ax * long; m[o + 9] = ay * long; m[o + 10] = az * long; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
  }

  private hide(i: number): void {
    const o = i * 16;
    this.matrices.fill(0, o, o + 16);
    this.matrices[o] = this.matrices[o + 5] = this.matrices[o + 10] = 1e-4;
    this.matrices[o + 13] = -999;
    this.matrices[o + 15] = 1;
  }
}

type Nodes = { get(id: string): AuraRuntimeNodeHandle | undefined };
export interface LandingFrame {
  readonly dt: number;
  /** Forward speed of the car and its camera, m/s (forward is -z). */
  readonly speed: number;
  /** World metres to drawn metres. */
  readonly offset: readonly [number, number, number];
  /** Drawn z of the camera. */
  readonly lensZ: number;
}

export interface LandingFx {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  /** Bursts thrown since the start or the last `clear`, for tests. */
  readonly bursts: number;
  readonly active: boolean;
  /** The car touched down at (x, y, z), `y` being the surface it landed on. Returns false when it came too soon after the last. */
  land(x: number, y: number, z: number, speed: number, airSeconds: number): boolean;
  wreck(x: number, y: number, z: number, speed: number): void;
  frame(nodes: Nodes, frame: LandingFrame): void;
  clear(): void;
  dispose(): void;
}

const CHIP = [0.3, 0.3, 0.33] as const;
/** Ember orange, not white-hot: dozens of near-white streaks crossing dark road flash (WCAG 2.3.1). */
export const SPARK_GLOW = { color: "#6e4526", emissive: "#ff9a3c", emissiveIntensity: 0.6 } as const;

export function createLandingFx(tier: SplashTier, limit: () => number = () => 1, seed = 5309): LandingFx {
  const budget = LANDING_BUDGETS[tier], ids = { sparks: "apex-landing-sparks", chips: "apex-landing-chips", dust: "apex-landing-dust" } as const;
  const sparks = new SparkPool(budget.sparks), puffs = new PuffPool(budget.puffs, 1.2, 1.6);
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];
  const parked = (n: number) => Array.from({ length: n }, () => ({ position: [0, -999, 0] as [number, number, number], scale: 1e-4 }));
  if (budget.sparks > 0) nodes.push(
    instances.box({ name: ids.sparks, size: 1, material: material.emissive(SPARK_GLOW), castShadow: false, receiveShadow: false, frustumCulled: false, transforms: parked(budget.sparks) }).runtime({ id: ids.sparks, mutable: true }),
    settlingDebrisNode(ids.chips, budget.chips, material.pbr({ color: "#ffffff", roughness: 0.92, metalness: 0 }), false).runtime({ id: ids.chips, mutable: true }),
    geometry.custom(puffGeometry(puffs), { name: ids.dust, material: material.custom(puffSpec([0.2, 0.2, 0.24])), castShadow: false, receiveShadow: false, frustumCulled: false }).runtime({ id: ids.dust, mutable: true })
  );

  // The chips live in world metres; a resting chip still moves on screen, so what the pool last wrote is redrawn every frame.
  let chipMatrices: Float32Array | undefined, chipColors: Float32Array | undefined;
  const drawn = new Float32Array(budget.chips * 16);
  const chips = new SettlingDebris({
    capacity: Math.max(1, budget.chips), limit: () => budget.chips * Math.min(1, Math.max(0, limit())), seed,
    resolve: () => ({ setInstanceMatrices: (m, _count, rgba) => { chipMatrices = m; chipColors = rgba; }, setVisible: () => undefined }),
    groundAt: (x) => (Math.abs(x) < WALL_X + 0.5 ? 0 : null), blocked: (x) => Math.abs(x) > WALL_X
  });
  chips.gravity = GRAVITY;

  let random = seededRandom(seed), rest = 0, bursts = 0, disposed = false, shown = true;
  const between = (a: number, b: number): number => a + (b - a) * random();
  const share = (n: number): number => Math.round(n * Math.min(1, Math.max(0, limit())));

  const throwUp = (x: number, y: number, z: number, speed: number, strength: number): void => {
    for (let i = share(budget.sparks * Math.min(1, 0.55 * strength)); i > 0; i--) {
      const side = random() < 0.5 ? -1 : 1, axle = random() < 0.65 ? 1.35 : -1.3;
      sparks.emit(x + side * between(0.55, 0.95), y + 0.08, z + axle, side * between(1.5, 8.5) * strength, between(1.2, 6.4) * strength, -speed * between(0.72, 1.02) + between(0, 3), between(0.35, 0.85), y + 0.03, between(0.022, 0.042));
    }
    const count = Math.round(budget.chips * Math.min(0.5, 0.3 * strength));
    for (const side of [-1, 1]) chips.burst({
      at: [x + side * 0.95, y + 0.12, z + 0.9], count: Math.ceil(count / 2), direction: [side * 0.05, 0.075, -1], speed: [speed * 0.82, speed * 0.98],
      spread: Math.min(0.5, 2.6 / Math.max(6, speed)), size: [0.09, 0.26], color: CHIP, seconds: 3
    });
    for (let i = share(budget.puffs * Math.min(0.5, 0.35 * strength)); i > 0; i--) {
      const side = i % 2 === 0 ? -1 : 1;
      puffs.emit(x + side * between(0.8, 1.2), y + 0.15, z + between(-1.4, 1.6), side * between(2.5, 6), between(0.5, 1.6), -speed * between(0.8, 0.98), 0.5, between(1.5, 2.6), between(0.4, 0.75), between(0.18, 0.32));
    }
    bursts++;
  };

  return {
    nodes,
    get bursts() { return bursts; },
    get active() { return sparks.count > 0 || puffs.active || chips.live > 0; },
    land(x, y, z, speed, airSeconds) {
      if (disposed || budget.sparks === 0 || rest > 0) return false;
      rest = LANDING_REARM;
      throwUp(x, y, z, speed, Math.min(1.25, 0.6 + airSeconds * 0.35));
      return true;
    },
    wreck(x, y, z, speed) {
      if (disposed || budget.sparks === 0) return;
      rest = LANDING_REARM;
      throwUp(x, y, z, speed, 1.6);
    },
    frame(target, { dt, speed, offset, lensZ }) {
      if (disposed || budget.sparks === 0) return;
      const step = Math.min(0.05, Math.max(0, dt)), [ox, oy, oz] = offset;
      rest = Math.max(0, rest - step);
      const live = sparks.count > 0 || puffs.active || chips.live > 0;
      if (!live && !shown) return;
      const nodeSparks = target.get(ids.sparks), nodeChips = target.get(ids.chips), nodeDust = target.get(ids.dust);
      if (!nodeSparks || !nodeChips || !nodeDust) return;
      sparks.step(step, -speed, ox, oy, oz, lensZ);
      chips.step(step);
      puffs.step(step);
      nodeSparks.setInstanceMatrices(sparks.matrices, budget.sparks);
      if (chipMatrices) {
        drawn.set(chipMatrices);
        for (let o = 12; o < drawn.length; o += 16) { drawn[o] = drawn[o]! + ox; drawn[o + 1] = drawn[o + 1]! + oy; drawn[o + 2] = drawn[o + 2]! + oz; }
        nodeChips.setInstanceMatrices(drawn, budget.chips, chipColors);
      }
      nodeDust.setPosition(ox, oy, oz);
      nodeDust.updateAttribute?.("position", { array: puffs.positions, skipBoundsRefresh: true });
      nodeDust.updateAttribute?.("normal", { array: puffs.normals, skipBoundsRefresh: true });
      if (live !== shown) {
        shown = live;
        for (const node of [nodeSparks, nodeChips, nodeDust]) node.setVisible(live);
      }
    },
    clear() {
      sparks.clear();
      puffs.clear();
      chips.clear();
      random = seededRandom(seed);
      rest = bursts = 0;
      shown = true;
    },
    dispose() {
      disposed = true;
      sparks.clear();
      puffs.clear();
      chips.dispose();
    }
  };
}
