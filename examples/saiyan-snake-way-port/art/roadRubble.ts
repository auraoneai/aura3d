/**
 * Loose stone on the serpent's back: drifts of canyon rubble banked against both kerbs, stones that shake loose ahead of
 * the runner and fall over the kerb towards the cloud sea, pebbles and dust that skitter along with his feet, a burst
 * where he lands, and the pieces of a barrier or arch he runs into.
 *
 * The road banks and rolls upside down, so everything lives in road coordinates (across, up, along) and is turned into
 * world space when it is drawn. Pieces are ballistic (examples/shared/ground-fx.ts), not a simulation. Reads the run
 * only; its random numbers are its own.
 *
 * Photosensitive safety: a drift passes each side of the camera at most twice a second (art/flashSafety.ts), and the
 * stone is close to the paving in brightness.
 */
import { geometry, instances, material, type AuraApp } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { GrainPool, PuffPool, lumpGeometry, puffGeometry, puffSpec, type GroundFxTier } from "../../shared/ground-fx";
import type { RoadSample } from "../road";
import { ROAD_LENGTH, SAMPLE_SPACING, type RunState } from "../sim";
import { createThinning, keepAmount, rushAmount, smooth01 } from "./flashSafety";
import { surfaceHeight } from "./grounding";

export interface RubbleBudget { readonly perDrift: number; readonly drifts: number; readonly stones: number; readonly puffs: number }
export const RUBBLE_BUDGETS: Readonly<Record<Exclude<GroundFxTier, "off">, RubbleBudget>> = {
  full: { perDrift: 40, drifts: 14, stones: 240, puffs: 56 },
  mobile: { perDrift: 20, drifts: 10, stones: 100, puffs: 24 },
  minimal: { perDrift: 10, drifts: 8, stones: 0, puffs: 0 }
};

/**
 * Metres between drifts; they alternate sides, so each side has one every `2 * DRIFT_SPACING`. At 12 m the drifts beside
 * the camera changed too often for stone much darker or paler than the paving.
 */
export const DRIFT_SPACING = 24;
const DRIFT_LENGTH = 7;
/** Rubble keeps this far (m) from the road's centre line: the outer lanes run at 2.3 m. */
export const LANE_CLEAR = 2.85;
/** The chase camera follows about this far (m) behind the runner, and no loose stone may look wider than this (radians) from it. */
const CAMERA_BACK = 6;
const LARGEST_LOOK = 0.035;
/** Pieces that leave the body fall this far below the road before they are gone. */
const ABYSS = -60;
/** Road entities that break into pieces when the runner hits them. */
const BREAKS: ReadonlySet<string> = new Set(["barrier", "arch"]);

const hash = (n: number): number => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** The road frame at one distance, read into fixed fields (no allocation). */
class RoadProbe {
  readonly p = new Float64Array(3);
  readonly r = new Float64Array(3);
  readonly u = new Float64Array(3);
  readonly f = new Float64Array(3);
  girth = 1;
  gap = false;
  private first: number;

  constructor(private readonly samples: readonly RoadSample[]) { this.first = samples[0]!.s; }

  at(s: number): this {
    const { samples } = this, x = Math.max(0, Math.min(samples.length - 1.001, (s - this.first) / SAMPLE_SPACING)), i = Math.floor(x), t = x - i, a = samples[i]!, b = samples[i + 1]!;
    for (let c = 0; c < 3; c++) {
      this.p[c] = a.p[c]! + (b.p[c]! - a.p[c]!) * t;
      this.r[c] = a.R[c]! + (b.R[c]! - a.R[c]!) * t;
      this.u[c] = a.U[c]! + (b.U[c]! - a.U[c]!) * t;
      this.f[c] = a.F[c]! + (b.F[c]! - a.F[c]!) * t;
    }
    this.girth = a.girth + (b.girth - a.girth) * t;
    this.gap = a.gap || b.gap;
    return this;
  }
}

export const RUBBLE_NODE_IDS = ["serpent-rubble", "serpent-stones", "serpent-dust"] as const;
type RubbleNode = (typeof RUBBLE_NODE_IDS)[number];
type RubbleApp = { readonly nodes: Pick<AuraApp["nodes"], "has" | "add" | "remove">; readonly scene: unknown };
type Handle = ReturnType<NonNullable<AuraApp["nodes"]["add"]>>;
export type RubbleRun = Pick<RunState, "phase" | "s" | "laneX" | "speed" | "grounded" | "puff" | "stumble" | "ents">;

export class RoadRubble {
  /** Road-space pools: x across, y up, z = -distance along the road. */
  stones = new GrainPool(0);
  dust = new PuffPool(0);
  /** World matrices of the drifts, and how many pieces are placed. */
  drifts: Float32Array = new Float32Array(0);
  placed = 0;
  private readonly handles = new Map<RubbleNode, Handle>();
  private readonly probe: RoadProbe;
  private readonly thinning = createThinning(2 * DRIFT_SPACING);
  private stoneWorld: Float32Array = new Float32Array(0);
  private dustWorld: Float32Array = new Float32Array(0);
  private stoneTint: Float32Array = new Float32Array(0);
  private driftTint: Float32Array = new Float32Array(0);
  private random = seededRandom(6421);
  private budget: RubbleBudget = RUBBLE_BUDGETS.minimal;
  private share = 1;
  private scene: unknown = null;
  private firstDrift = Number.NaN;
  private level = 0;
  private shaken = Number.NaN;
  private lastS = Number.NaN;
  private stride = 0;
  private wasGrounded = true;
  private broken = new WeakSet<object>();

  constructor(private readonly app: RubbleApp, samples: readonly RoadSample[]) { this.probe = new RoadProbe(samples); }

  get mounted(): boolean { return this.scene !== null && this.scene === this.app.scene; }

  mount(tier: GroundFxTier, reducedMotion: boolean): void {
    this.dispose();
    const add = this.app.nodes?.add?.bind(this.app.nodes);
    if (tier === "off" || !add) return;
    const budget = this.budget = RUBBLE_BUDGETS[tier], rubble = budget.perDrift * budget.drifts;
    this.setReducedMotion(reducedMotion);
    this.random = seededRandom(6421);
    this.drifts = new Float32Array(rubble * 16);
    this.stones = new GrainPool(budget.stones, 13, 0.25);
    this.dust = new PuffPool(budget.puffs, 0.4, 0.8);
    this.stoneWorld = new Float32Array(budget.stones * 16);
    this.dustWorld = new Float32Array(budget.puffs * 12);
    this.stoneTint = tints(budget.stones, 900);
    const flat = { castShadow: false, receiveShadow: true, frustumCulled: false } as const;
    const put = (id: RubbleNode, node: { runtime(o: { id: string; mutable?: boolean }): unknown }): void => {
      if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
      this.handles.set(id, add(node.runtime({ id, mutable: true }) as Parameters<typeof add>[0]));
    };
    const stone = material.pbr({ color: "#ffffff", roughness: 0.96, metalness: 0 });
    const parked = (count: number) => Array.from({ length: count }, () => ({ position: [0, -500, 0] as [number, number, number], scale: 1e-4 }));
    const white = (count: number) => Array<string>(count).fill("#ffffff");
    // Drawn from the start, parked, so the loading screen compiles them.
    put("serpent-rubble", instances.custom(lumpGeometry(83, 0.75), { name: "serpent-rubble", material: stone, transforms: parked(rubble), colors: white(rubble), ...flat }));
    if (budget.stones > 0) put("serpent-stones", instances.custom(lumpGeometry(29), { name: "serpent-stones", material: stone, transforms: parked(budget.stones), colors: white(budget.stones), ...flat }));
    if (budget.puffs > 0) put("serpent-dust", geometry.custom(puffGeometry(this.dust), { name: "serpent-dust", material: material.custom(puffSpec([0.42, 0.39, 0.36])), ...flat, receiveShadow: false }));
    this.driftTint = tints(rubble, 0);
    this.scene = this.app.scene;
  }

  setReducedMotion(on: boolean): void { this.share = on ? 0.35 : 1; }

  dispose(): void {
    if (this.mounted) for (const id of this.handles.keys()) if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
    this.handles.clear();
    this.scene = null;
    this.restart();
  }

  /** A new run: nothing in the air, the drifts are laid again. */
  private restart(): void {
    this.stones.clear();
    this.dust.clear();
    this.broken = new WeakSet();
    this.firstDrift = this.shaken = this.lastS = Number.NaN;
    this.stride = 0;
    this.wasGrounded = true;
  }

  update(run: RubbleRun, dt: number): void {
    if (!this.mounted) return;
    if (run.s < this.lastS - 3 || run.s > this.lastS + 80) this.restart();
    const moved = Number.isNaN(this.lastS) ? 0 : run.s - this.lastS;
    this.lastS = run.s;
    this.lay(run, dt);
    if (this.stones.capacity === 0) return;
    if (run.phase === "run" && moved > 0) this.disturb(run, moved);
    this.wasGrounded = run.grounded;
    const step = Math.max(0, Math.min(0.05, dt));
    if (step === 0) return;
    if (this.stones.step(step, this.floor)) { this.drawStones(); this.handles.get("serpent-stones")?.setInstanceMatrices(this.stoneWorld, this.stones.capacity, this.stoneTint); }
    if (this.dust.step(step)) {
      this.drawDust();
      const node = this.handles.get("serpent-dust");
      node?.updateAttribute?.("position", { array: this.dustWorld, skipBoundsRefresh: true });
      node?.updateAttribute?.("normal", { array: this.dust.normals, skipBoundsRefresh: true });
    }
  }

  /** Where drift `j` lies along the road. */
  private driftAt(j: number): number { return (j + 0.35 * hash(j * 3 + 1)) * DRIFT_SPACING; }

  /** Lays the drifts around the runner; only when one leaves behind him or a surge thins them out. */
  private lay(run: RubbleRun, dt: number): void {
    const level = Math.round(this.thinning.step(run.speed, dt)), first = Math.floor((run.s - 8) / DRIFT_SPACING);
    if (first === this.firstDrift && level === this.level) return;
    this.firstDrift = first;
    this.level = level;
    const { budget, drifts, probe } = this;
    let n = 0;
    for (let k = 0; k < budget.drifts; k++) {
      const j = first + k, centre = this.driftAt(j);
      if (centre < 6 || centre > ROAD_LENGTH - 30 || keepAmount(Math.floor(j / 2), level) <= 0.5) continue;
      const side = j % 2 === 0 ? 1 : -1, amount = 0.5 + 0.5 * hash(j * 7 + 2);
      for (let i = 0; i < budget.perDrift * amount; i++) {
        const h = j * 131 + i * 17, along = (hash(h) + hash(h + 1) - 1) * DRIFT_LENGTH * 0.5, road = probe.at(centre + along);
        if (road.gap) continue;
        // Big stones lie against the kerb, small ones have rolled towards the lane.
        const out = Math.sqrt(hash(h + 2)), size = (0.12 + 0.62 * out * out * hash(h + 3)) * (1 - 0.5 * Math.abs(along) / DRIFT_LENGTH);
        const lat = side * Math.max(LANE_CLEAR + size * 0.5, road.girth * (3.0 + 1.0 * out));
        this.write(drifts, n++ * 16, lat, surfaceHeight(road.girth, lat) + size * 0.22, hash(h + 4) * 6.28, (hash(h + 5) - 0.5) * 0.9, size * (0.9 + 0.5 * hash(h + 6)), size * (0.7 + 0.4 * hash(h + 7)), size);
      }
    }
    this.placed = n;
    drifts.fill(0, n * 16);
    this.handles.get("serpent-rubble")?.setInstanceMatrices(drifts, drifts.length / 16, this.driftTint);
  }

  /** What this frame of the run knocks loose. */
  private disturb(run: RubbleRun, moved: number): void {
    const calm = 1 - rushAmount(run.speed), { random } = this;
    // Drifts ahead give way as the footfalls come near.
    const near = Math.floor((run.s + 12 + 0.45 * run.speed) / DRIFT_SPACING);
    if (Number.isNaN(this.shaken)) this.shaken = near;
    while (this.shaken < near) {
      const j = ++this.shaken, at = this.driftAt(j), side = j % 2 === 0 ? 1 : -1;
      if (at < 6 || at > ROAD_LENGTH - 30 || keepAmount(Math.floor(j / 2), this.level) <= 0.5 || this.probe.at(at).gap) continue;
      const kerb = side * 4.3 * this.probe.girth;
      for (let k = this.count(12); k > 0; k--) this.throwStone(at + (random() - 0.5) * 4, kerb, 1.5 * this.probe.girth, side * (0.8 + 2.6 * random()), 1.6 + 2.6 * random(), (random() - 0.3) * 2, 0.16 + 0.34 * random() ** 1.5, 0.5);
      for (let k = this.count(3); k > 0; k--) this.dust.emit(kerb, 1.6 * this.probe.girth, -(at + (random() - 0.5) * 3), side * (0.6 + random()), 0.7, 0, 0.8, 2.2 + 1.2 * random(), 1.1 + 0.6 * random(), 0.34);
    }
    for (const ent of run.ents) {
      if (!ent.hit || !BREAKS.has(ent.type) || this.broken.has(ent)) continue;
      this.broken.add(ent);
      this.shatter(ent.s, run);
    }
    if (!run.grounded || run.puff > 0) { this.stride = 0; return; }
    if (!this.wasGrounded) this.burst(run, 22, 1);
    this.stride += moved;
    if (this.stride < 2.2 || calm <= 0.05) return;
    this.stride %= 2.2;
    this.burst(run, 3 * calm, 0.55);
  }

  /** Loose stone under the runner's feet: it is knocked along with him, so it stays in view before it falls behind. */
  private burst(run: RubbleRun, amount: number, force: number): void {
    const { random } = this, h = surfaceHeight(this.probe.at(run.s).girth, run.laneX);
    if (this.probe.gap) return;
    for (let k = this.count(amount); k > 0; k--) {
      const side = random() < 0.5 ? -1 : 1;
      this.throwStone(run.s + (random() - 0.2) * 0.8, run.laneX + side * 0.3 * random(), h + 0.1, side * (0.5 + 3 * random()) * force, (2 + 3.4 * random()) * force, run.speed * (0.72 + 0.36 * random()), 0.06 + 0.13 * random(), 1.2);
    }
    for (let k = this.count(amount * 0.3); k > 0; k--) {
      const side = random() < 0.5 ? -1 : 1;
      this.dust.emit(run.laneX + side * 0.4, h + 0.25, -run.s, side * (0.5 + 1.6 * random()) * force, 0.8 * force, -run.speed * (0.7 + 0.2 * random()), 0.5, 1.4 + 1.3 * force * random(), 0.6 + 0.5 * random(), 0.2);
    }
  }

  private shatter(s: number, run: RubbleRun): void {
    const { random } = this, h = surfaceHeight(this.probe.at(s).girth, run.laneX);
    for (let k = this.count(38); k > 0; k--) this.throwStone(s + (random() - 0.5) * 0.8, run.laneX + (random() - 0.5) * 2.6, h + 0.2 + 1.7 * random(), (random() - 0.5) * 8, 1.5 + 4.5 * random(), run.speed * (0.4 + 0.75 * random()), 0.14 + 0.4 * random() ** 1.6, 2.5);
    for (let k = this.count(7); k > 0; k--) this.dust.emit(run.laneX + (random() - 0.5) * 2, h + 0.8, -s, (random() - 0.5) * 3, 0.9, -run.speed * (0.5 + 0.4 * random()), 1, 2.6 + 1.6 * random(), 0.9 + 0.5 * random(), 0.45);
  }

  private count(amount: number): number { return Math.round(amount * this.share * Math.min(1, this.stones.capacity / 200) + this.random() - 0.5); }

  private throwStone(s: number, lat: number, h: number, across: number, up: number, along: number, size: number, rest: number): void {
    this.stones.emit(lat, h, -s, across, up, -along, size, rest);
  }

  /** Height of the ground under a loose piece: the body's back, or nothing past its flanks and in the gaps. */
  private readonly floor = (lat: number, z: number): number => {
    const road = this.probe.at(-z);
    return road.gap ? ABYSS : Math.max(ABYSS, surfaceHeight(road.girth, lat));
  };

  private drawStones(): void {
    const { matrices, capacity } = this.stones, out = this.stoneWorld, { probe } = this;
    for (let i = 0; i < capacity; i++) {
      const o = i * 16;
      out[o + 15] = 1;
      if (matrices[o + 4] === 0 && matrices[o + 5] === 0) { out.fill(0, o, o + 12); continue; }
      const { p, r, u, f } = probe.at(-matrices[o + 14]!);
      // A stone flying close to the camera would fill the view: its size there is capped, and behind the runner it shrinks away.
      const ahead = -matrices[o + 14]! - this.lastS, size = Math.hypot(matrices[o]!, matrices[o + 1]!, matrices[o + 2]!);
      const near = smooth01(-3.5, -0.5, ahead) * Math.min(1, (LARGEST_LOOK * Math.max(1, ahead + CAMERA_BACK)) / Math.max(1e-4, size));
      for (let c = 0; c < 3; c++) {
        for (let k = 0; k < 12; k += 4) out[o + k + c] = (r[c]! * matrices[o + k]! + u[c]! * matrices[o + k + 1]! - f[c]! * matrices[o + k + 2]!) * near;
        out[o + 12 + c] = p[c]! + r[c]! * matrices[o + 12]! + u[c]! * matrices[o + 13]!;
      }
    }
  }

  private drawDust(): void {
    const { positions, capacity } = this.dust, out = this.dustWorld;
    for (let i = 0; i < capacity; i++) {
      const o = i * 12, { p, r, u } = this.probe.at(-positions[o + 2]!);
      for (let v = 0; v < 4; v++) for (let c = 0; c < 3; c++) out[o + v * 3 + c] = p[c]! + r[c]! * positions[o]! + u[c]! * positions[o + 1]!;
    }
  }

  /** One resting stone at the probe's place on the road: turned by `yaw`, tipped by `tilt`, sized per axis. */
  private write(out: Float32Array, o: number, lat: number, h: number, yaw: number, tilt: number, a: number, b: number, c: number): void {
    const { p, r, u, f } = this.probe, cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
    for (let k = 0; k < 3; k++) {
      const back = -f[k]!;
      out[o + k] = (ct * cy * r[k]! + st * cy * u[k]! - sy * back) * a;
      out[o + 4 + k] = (-st * r[k]! + ct * u[k]!) * b;
      out[o + 8 + k] = (ct * sy * r[k]! + st * sy * u[k]! + cy * back) * c;
      out[o + 12 + k] = p[k]! + r[k]! * lat + u[k]! * h;
    }
    out[o + 3] = out[o + 7] = out[o + 11] = 0;
    out[o + 15] = 1;
  }
}

/** Warm sandstone, pale marble and a little jade, all near the paving's own brightness (linear RGB). */
function tints(count: number, seed: number): Float32Array {
  const palette = [[0.5, 0.42, 0.34], [0.56, 0.52, 0.47], [0.44, 0.39, 0.35], [0.4, 0.5, 0.45]] as const, out = new Float32Array(count * 4).fill(1);
  for (let i = 0; i < count; i++) {
    const c = palette[Math.floor(hash(seed + i * 5) ** 1.4 * palette.length)]!, shade = 0.82 + 0.3 * hash(seed + i * 5 + 2);
    for (let k = 0; k < 3; k++) out[i * 4 + k] = c[k]! * shade;
  }
  return out;
}
