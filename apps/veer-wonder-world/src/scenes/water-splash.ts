// Washing water for the stories with a sink (the car wash and Momo's day): a smooth stream from the tap, water that
// rises in the basin, soft drops off the car, a puddle under it and suds that cling to it until the towel comes.
// Drops follow plain free-fall arcs and the rest is eased by hand: this is not a fluid simulation. Four pooled draws,
// all storage made once, hidden and free when nothing is wet. No clock and no chance: the stage's story time drives it.

import { geometry, instances, material, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import { latheGeometry } from "@aura3d/engine/procedural";
import { rotationMatrixZYX, type StagePose, type Vec3 } from "./motion.js";
import { PROCEDURAL_RIGS } from "./procedural-rigs/index.js";

export type SplashTier = "full" | "mobile" | "off";

export const SPLASH_BUDGETS: Readonly<Record<SplashTier, { readonly drops: number; readonly suds: number }>> = {
  full: { drops: 56, suds: 44 },
  mobile: { drops: 26, suds: 24 },
  off: { drops: 0, suds: 0 }
};

export function splashTier(options: { readonly reducedMotion: boolean; readonly mobile: boolean }): SplashTier {
  if (options.reducedMotion) return "off";
  return options.mobile ? "mobile" : "full";
}

export const SPLASH_IDS = {
  drops: "ww-splash-drops",
  suds: "ww-splash-suds",
  pools: "ww-splash-pools",
  stream: "ww-splash-stream"
} as const;

/** Gentler than real gravity, so drops stay slow enough for a small child to follow. */
export const SPLASH_GRAVITY = 4.6;
/** Seconds the tap runs for one wash. */
export const STREAM_SEC = 2.6;
const STREAM_EASE_SEC = 0.35;
const STREAM_RADIUS_M = 0.015;
/** Tap outlet, basin floor and full basin of the sink rig, in sink heights. */
const TAP = [0, 0.905, -0.015] as const;
const BASIN_EMPTY_Y = 0.7;
const BASIN_FULL_Y = 0.755;
const BASIN_RADIUS = 0.27;
/** Radius of the full puddle in car heights: it shows on every side of the car. */
const PUDDLE = [1.02, 0.78] as const;
const PARKED = 1e-4;
const DROP = 9; // x0 y0 z0 vx vy vz size age floor
const SUD = 5; // lx ly lz size delay

export interface SplashHandle {
  setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array): unknown;
  setPosition(x: number, y: number, z: number): unknown;
  setScale(scale: readonly [number, number, number]): unknown;
  setVisible(visible: boolean): unknown;
}

/** Points on the painted car body (in car heights) where suds sit: spread evenly by area, never underneath. */
export function sudsAnchors(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  const body = PROCEDURAL_RIGS.car.parts.find((part) => part.part === "body");
  const lobe = body?.lobes.find((entry) => entry.tintTarget === true);
  if (!lobe || count === 0) return out;
  const p: number[] = [];
  for (const entry of lobe.geometry.positions) {
    if (typeof entry === "number") p.push(entry);
    else p.push(...entry);
  }
  const index = lobe.geometry.indices ?? Array.from({ length: p.length / 3 }, (_, i) => i);
  const areas: number[] = [];
  let total = 0;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
    const u = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!] as const;
    const v = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const length = Math.hypot(n[0], n[1], n[2]);
    const height = (p[a + 1]! + p[b + 1]! + p[c + 1]!) / 3;
    total += length > 1e-9 && n[1] / length > -0.1 && height > 0.36 ? length : 0;
    areas.push(total);
  }
  for (let i = 0; i < count; i += 1) {
    const at = ((i + 0.5) / count) * total;
    const t = Math.max(0, areas.findIndex((sum) => sum >= at)) * 3;
    // A low-discrepancy point inside the triangle.
    let r = (0.5 + i * 0.7548777) % 1;
    let s = (0.5 + i * 0.5698403) % 1;
    if (r + s > 1) [r, s] = [1 - r, 1 - s];
    for (let axis = 0; axis < 3; axis += 1) {
      const a = p[index[t]! * 3 + axis]!;
      out[i * 3 + axis] = a + (p[index[t + 1]! * 3 + axis]! - a) * r + (p[index[t + 2]! * 3 + axis]! - a) * s;
    }
  }
  return out;
}

const ease = (v: number): number => {
  const t = Math.min(1, Math.max(0, v));
  return t * t * (3 - 2 * t);
};

function writeBall(m: Float32Array, i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number): void {
  const o = i * 16;
  m[o] = Math.max(PARKED, sx);
  m[o + 5] = Math.max(PARKED, sy);
  m[o + 10] = Math.max(PARKED, sz);
  m[o + 12] = x;
  m[o + 13] = y;
  m[o + 14] = z;
  m[o + 15] = 1;
}

export class WaterSplash {
  readonly dropMatrices: Float32Array;
  readonly sudsMatrices: Float32Array;
  /** 0 is the puddle under the car, 1 the water in the basin. */
  readonly poolMatrices = new Float32Array(32);
  private readonly drops: Float32Array;
  private readonly suds: Float32Array;
  private readonly basis = new Float32Array(9);
  private nextDrop = 0;
  private liveDrops = 0;
  private seed = 1;
  private streamAge = Infinity;
  private streamLeft = 0;
  private sink: StagePose | null = null;
  private sinkHeight = 1;
  private basin = 0;
  private car: StagePose | null = null;
  private carHeight = 1;
  /** Where the car stood when it got wet: the puddle stays on the floor when the car bounces. */
  private readonly puddleAt = [0, 0, 0];
  private puddle = 0;
  private puddleGoal = 0;
  private sudsAge = 0;
  private sudsGoal = 0;
  private sudsPose = NaN;
  private shown = true;

  constructor(readonly tier: SplashTier) {
    const { drops, suds } = SPLASH_BUDGETS[tier];
    this.drops = new Float32Array(drops * DROP).fill(Infinity);
    this.dropMatrices = new Float32Array(drops * 16);
    this.sudsMatrices = new Float32Array(suds * 16);
    this.suds = new Float32Array(suds * SUD);
    const anchors = sudsAnchors(suds);
    for (let i = 0; i < suds; i += 1) {
      this.suds.set([anchors[i * 3]!, anchors[i * 3 + 1]!, anchors[i * 3 + 2]!, 0.075 + 0.075 * this.random(), 0.7 * this.random()], i * SUD);
    }
    this.park();
  }

  get active(): boolean {
    return this.liveDrops > 0 || this.streaming || this.basin > 0 || this.puddle > 0 || this.puddleGoal > 0 || this.sudsAge > 0 || this.sudsGoal > 0;
  }

  get streaming(): boolean {
    return this.streamAge < STREAM_SEC + STREAM_EASE_SEC;
  }

  /** How full the basin is, how wide the puddle is and how many suds have grown, 0..1. For tests. */
  get levels(): { readonly basin: number; readonly puddle: number; readonly suds: number; readonly drops: number } {
    return { basin: this.basin, puddle: this.puddle, suds: this.sudsAge, drops: this.liveDrops };
  }

  /** The tap runs. The pose is read again every frame, so the water stays with a sink that wobbles. */
  runTap(sink: StagePose, heightM: number): void {
    // One wash can name both the sink and the car: the tap is already running then.
    if (this.tier === "off" || this.streamAge < 0.25) return;
    this.sink = sink;
    this.sinkHeight = heightM;
    this.streamAge = 0;
    const y = sink.base[1] + BASIN_FULL_Y * heightM;
    const count = Math.round(SPLASH_BUDGETS[this.tier].drops * 0.3);
    for (let i = 0; i < count; i += 1) {
      const angle = this.random() * Math.PI * 2;
      const out = 0.1 + 0.16 * this.random();
      this.addDrop(sink.base[0], y, sink.base[2], Math.cos(angle) * out, 0.55 + 0.45 * this.random(), Math.sin(angle) * out, 0.014 + 0.012 * this.random(), -0.3 - (i / count) * (STREAM_SEC - 0.5), y - 0.01);
    }
  }

  /** Water on the car: drops come off the roof all round for a moment and a puddle spreads. Any suds rinse away. */
  wetCar(car: StagePose, heightM: number): void {
    if (this.tier === "off") return;
    this.car = car;
    this.carHeight = heightM;
    this.puddleAt.splice(0, 3, car.base[0], car.base[1], car.base[2]);
    this.puddleGoal = 1;
    this.sudsGoal = 0;
    const count = Math.round(SPLASH_BUDGETS[this.tier].drops * 0.7);
    for (let i = 0; i < count; i += 1) {
      const angle = ((i * 0.618034) % 1) * Math.PI * 2;
      const from = 0.24 * heightM;
      const out = 0.42 + 0.4 * this.random();
      this.addDrop(
        car.base[0] + Math.cos(angle) * from, car.base[1] + heightM * 0.98, car.base[2] + Math.sin(angle) * from,
        Math.cos(angle) * out, 0.75 + 0.6 * this.random(), Math.sin(angle) * out,
        0.022 + 0.024 * this.random() ** 2, (-i / count) * 1.3, car.base[1] + 0.012
      );
    }
  }

  /** The sponge: suds grow on the paint, a few at a time, and stay. */
  soapCar(car: StagePose, heightM: number): void {
    if (this.tier === "off") return;
    this.car = car;
    this.carHeight = heightM;
    this.sudsGoal = 1;
    this.sudsPose = NaN;
  }

  /** The towel: suds and puddle shrink away. */
  dryCar(): void {
    this.sudsGoal = 0;
    this.puddleGoal = 0;
  }

  /** Everything gone at once: a new scene, or reduced motion switched on. */
  clear(): void {
    this.drops.fill(Infinity);
    this.liveDrops = 0;
    this.streamAge = Infinity;
    this.basin = this.puddle = this.puddleGoal = this.sudsAge = this.sudsGoal = 0;
    this.sink = this.car = null;
    this.park();
  }

  /** Moves the water on by `dt` and writes it. `sink` and `car` are the poses just drawn. Returns at once when dry. */
  frame(resolve: (id: string) => SplashHandle | undefined, dt: number, sink: StagePose | undefined, car: StagePose | undefined): void {
    if (this.tier === "off") return;
    if (!this.active) {
      // The first frame of a scene (dt 0) draws the parked nodes once, so their shaders compile behind the veil.
      if (this.shown && dt > 0) {
        this.write(resolve);
        this.show(resolve, false);
      }
      return;
    }
    if (sink) this.sink = sink;
    if (car) this.car = car;
    this.stepDrops(dt);
    this.streamAge += dt;
    this.basin = this.toward(this.basin, this.streamAge < STREAM_SEC ? 1 : 0, dt / 1.6);
    this.puddle = this.toward(this.puddle, this.puddleGoal, dt / 1.8);
    this.sudsAge = this.toward(this.sudsAge, this.sudsGoal, dt / 1.5);
    this.placePools();
    this.placeSuds();
    this.placeStream();
    if (!this.shown) this.show(resolve, true);
    this.write(resolve);
  }

  private random(): number {
    this.seed = (this.seed * 1664525 + 1013904223) % 2147483648;
    return this.seed / 2147483648;
  }

  private toward(value: number, goal: number, step: number): number {
    return value < goal ? Math.min(goal, value + step) : Math.max(goal, value - step);
  }

  private addDrop(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, age: number, floor: number): void {
    const o = this.nextDrop * DROP;
    const d = this.drops;
    this.nextDrop = (this.nextDrop + 1) % SPLASH_BUDGETS[this.tier].drops;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz; d[o + 6] = size; d[o + 7] = age; d[o + 8] = floor;
    this.liveDrops += 1;
  }

  private stepDrops(dt: number): void {
    const d = this.drops;
    let live = 0;
    for (let i = 0; i * DROP < d.length; i += 1) {
      const o = i * DROP;
      if (d[o + 7] === Infinity) continue;
      const t = (d[o + 7] = d[o + 7]! + dt);
      if (t < 0) {
        live += 1;
        continue;
      }
      // Solved exactly for its age, so a slow device shows the same arc as a fast one.
      const y = d[o + 1]! + d[o + 4]! * t - 0.5 * SPLASH_GRAVITY * t * t;
      if (y <= d[o + 8]!) {
        d[o + 7] = Infinity;
        writeBall(this.dropMatrices, i, 0, -10, 0, 0, 0, 0);
        continue;
      }
      live += 1;
      const size = d[o + 6]! * ease(t / 0.12);
      const stretch = 1 + Math.min(0.35, Math.abs(d[o + 4]! - SPLASH_GRAVITY * t) * 0.14);
      writeBall(this.dropMatrices, i, d[o]! + d[o + 3]! * t, y, d[o + 2]! + d[o + 5]! * t, size, size * stretch, size);
    }
    this.liveDrops = live;
  }

  private placePools(): void {
    if (this.puddle > 0) {
      const grown = ease(this.puddle);
      writeBall(this.poolMatrices, 0, this.puddleAt[0]!, this.puddleAt[1]! + 0.007, this.puddleAt[2]!, PUDDLE[0] * this.carHeight * grown, 0.016 * Math.min(1, grown * 2), PUDDLE[1] * this.carHeight * grown);
    } else writeBall(this.poolMatrices, 0, 0, -10, 0, 0, 0, 0);
    const sink = this.sink;
    if (sink && this.basin > 0) {
      const h = this.sinkHeight;
      const level = ease(this.basin);
      const radius = BASIN_RADIUS * h * (0.7 + 0.3 * level);
      writeBall(this.poolMatrices, 1, sink.base[0], sink.base[1] + h * (BASIN_EMPTY_Y + (BASIN_FULL_Y - BASIN_EMPTY_Y) * level), sink.base[2], radius, 0.012, radius * 0.8);
    } else writeBall(this.poolMatrices, 1, 0, -10, 0, 0, 0, 0);
  }

  private placeSuds(): void {
    const car = this.car;
    if (!car) return;
    const [rx, ry, rz] = car.rotation;
    // A settled car with settled suds needs no new matrices.
    const pose = car.base[0] + car.base[1] * 3 + car.base[2] * 7 + rx * 11 + ry * 13 + rz * 17 + car.scale[1] * 19 + this.sudsAge * 23;
    if (pose === this.sudsPose) return;
    this.sudsPose = pose;
    this.basis.set(rotationMatrixZYX(car.rotation));
    const b = this.basis;
    const h = this.carHeight;
    for (let i = 0; i * SUD < this.suds.length; i += 1) {
      const o = i * SUD;
      const x = this.suds[o]! * h * car.scale[0];
      const y = this.suds[o + 1]! * h * car.scale[1];
      const z = this.suds[o + 2]! * h * car.scale[2];
      const size = this.suds[o + 3]! * h * 1.5 * ease((this.sudsAge - this.suds[o + 4]!) / 0.3);
      writeBall(
        this.sudsMatrices, i,
        car.base[0] + b[0]! * x + b[1]! * y + b[2]! * z,
        size > 0 ? car.base[1] + b[3]! * x + b[4]! * y + b[5]! * z : -10,
        car.base[2] + b[6]! * x + b[7]! * y + b[8]! * z,
        size, size * 0.82, size
      );
    }
  }

  private readonly streamAt: [number, number, number] = [0, -10, 0];
  private readonly streamScale: [number, number, number] = [PARKED, PARKED, PARKED];

  private placeStream(): void {
    const sink = this.sink;
    this.streamLeft = 0;
    if (sink && this.streaming) {
      const h = this.sinkHeight;
      const top = sink.base[1] + TAP[1] * h;
      const fall = (TAP[1] - BASIN_EMPTY_Y - (BASIN_FULL_Y - BASIN_EMPTY_Y) * ease(this.basin)) * h;
      // The water's front falls into the basin first; when the tap closes, its tail follows.
      const front = ease(this.streamAge / STREAM_EASE_SEC);
      const tail = ease((this.streamAge - STREAM_SEC) / STREAM_EASE_SEC);
      this.streamLeft = fall * (front - tail);
      this.streamAt[0] = sink.base[0];
      this.streamAt[1] = top - fall * tail;
      this.streamAt[2] = sink.base[2] + TAP[2] * h;
      const width = STREAM_RADIUS_M * (1 + 0.05 * Math.sin(this.streamAge * 7));
      this.streamScale[0] = this.streamScale[2] = width;
    } else this.streamAt[1] = -10;
    this.streamScale[1] = Math.max(PARKED, this.streamLeft);
  }

  private park(): void {
    for (let i = 0; i < this.dropMatrices.length / 16; i += 1) writeBall(this.dropMatrices, i, 0, -10, 0, 0, 0, 0);
    for (let i = 0; i < this.sudsMatrices.length / 16; i += 1) writeBall(this.sudsMatrices, i, 0, -10, 0, 0, 0, 0);
    for (let i = 0; i < 2; i += 1) writeBall(this.poolMatrices, i, 0, -10, 0, 0, 0, 0);
    this.streamAt[1] = -10;
    this.sudsPose = NaN;
    this.shown = true;
  }

  private show(resolve: (id: string) => SplashHandle | undefined, on: boolean): void {
    this.shown = on;
    resolve(SPLASH_IDS.drops)?.setVisible(on);
    resolve(SPLASH_IDS.suds)?.setVisible(on);
    resolve(SPLASH_IDS.pools)?.setVisible(on);
    resolve(SPLASH_IDS.stream)?.setVisible(on);
  }

  private write(resolve: (id: string) => SplashHandle | undefined): void {
    const { drops, suds } = SPLASH_BUDGETS[this.tier];
    resolve(SPLASH_IDS.drops)?.setInstanceMatrices(this.dropMatrices, drops);
    resolve(SPLASH_IDS.suds)?.setInstanceMatrices(this.sudsMatrices, suds);
    resolve(SPLASH_IDS.pools)?.setInstanceMatrices(this.poolMatrices, 2);
    const stream = resolve(SPLASH_IDS.stream);
    stream?.setPosition(this.streamAt[0], this.streamAt[1], this.streamAt[2]);
    stream?.setScale(this.streamScale);
  }
}

/** The four nodes, parked out of sight. None in the off tier. */
export function buildSplashNodes(tier: SplashTier): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const { drops, suds } = SPLASH_BUDGETS[tier];
  if (drops === 0) return [];
  const at: Vec3 = [0, -10, 0];
  const parked = (count: number) => Array.from({ length: count }, () => ({ position: at, scale: PARKED }));
  const shared = { castShadow: false, receiveShadow: false, frustumCulled: false } as const;
  const water = material.pbr({ color: "#A9DDF5", roughness: 0.08, metallic: 0, opacity: 0.72, alphaMode: "blend", depthWrite: false });
  const detail = tier === "full" ? { widthSegments: 12, heightSegments: 8 } : { widthSegments: 8, heightSegments: 6 };
  // A rounded lens: a flat pool with a soft raised edge that catches the light.
  const lens = latheGeometry({ profile: [[0, 0], [1, 0], [0.99, 0.55], [0.93, 1], [0.8, 0.86], [0, 0.8]], segments: tier === "full" ? 48 : 28 });
  // Hangs down from its origin and narrows as it falls.
  const jet = latheGeometry({ profile: [[0, -1], [0.7, -1], [0.72, -0.7], [0.8, -0.35], [1, 0], [0, 0]], segments: tier === "full" ? 14 : 10 });
  return [
    instances
      .sphere({ ...shared, name: SPLASH_IDS.drops, size: 1, params: detail, material: material.pbr({ color: "#C6EBFA", roughness: 0.06, metallic: 0 }), transforms: parked(drops) })
      .runtime({ id: SPLASH_IDS.drops, tags: ["water"], mutable: true }),
    instances
      .sphere({ ...shared, receiveShadow: true, name: SPLASH_IDS.suds, size: 1, params: detail, material: material.pbr({ color: "#FAFDFF", roughness: 0.42, metallic: 0 }), transforms: parked(suds) })
      .runtime({ id: SPLASH_IDS.suds, tags: ["water"], mutable: true }),
    instances
      .custom(lens, { ...shared, name: SPLASH_IDS.pools, material: water, transforms: parked(2) })
      .runtime({ id: SPLASH_IDS.pools, tags: ["water"], mutable: true }),
    geometry
      .custom(jet, { ...shared, name: SPLASH_IDS.stream, material: water })
      .position(at)
      .scale([PARKED, PARKED, PARKED])
      .runtime({ id: SPLASH_IDS.stream, tags: ["water"], mutable: true })
  ];
}

/** Only stories with a sink wash anything. */
export function storyHasWater(story: { readonly props: readonly { readonly asset: string }[] }): boolean {
  return story.props.some((prop) => prop.asset === "sink");
}
