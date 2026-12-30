/**
 * What falls out of the sky: a drone that is shot down breaks up, trails smoke and drops ahead of the plane. Over the sea
 * it throws up a tall column of spray and its pieces float in a wide patch of white water; over land it throws dust and the
 * pieces settle.
 * Either way the hull burns on for a while under a dark plume that stays below the plane's height.
 * Spent cannon rounds leave a line of small splashes. Presentation only: it reads the sortie, never changes it, and has
 * its own random numbers. The paths are ballistic with drag, not a fluid or rigid-body solver.
 *
 * The plane passes 15 to 30 m up at 28 m/s, so everything is sized to read from there. Nothing here is lit from inside
 * or blinks (flash safety).
 */
import { geometry, instances, material, type AuraNodeInput, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { PuffPool, puffGeometry, puffSpec } from "../../../examples/shared/ground-fx";
import { WATER_STYLE, createSplashRuntime, type SplashRuntime, type SplashTier } from "../../../examples/shared/liquid-splash";
import { bakeBevelledBoxes } from "../../showcase-port-shared/bevelledBoxes";
import { linearRgb } from "../../showcase-port-shared/settlingDebris";
import { WhiteWater, whiteWaterGeometry, whiteWaterSpec } from "./whiteWater";

type Point = readonly [number, number, number];
export type NodeLookup = { get(id: string): AuraRuntimeNodeHandle | undefined };

export interface ImpactBudget {
  /** Pieces lying about at once, and pieces per drone. */
  readonly pieces: number;
  readonly perWreck: number;
  readonly spray: number;
  readonly smoke: number;
  readonly drops: number;
  /** Patches of white water at once. */
  readonly patches: number;
  readonly foam: number;
  /** Spent rounds tracked at once. */
  readonly rounds: number;
}
export const IMPACT_BUDGETS: Readonly<Record<SplashTier, ImpactBudget>> = {
  full: { pieces: 48, perWreck: 7, spray: 340, smoke: 180, drops: 90, patches: 20, foam: 130, rounds: 16 },
  small: { pieces: 24, perWreck: 5, spray: 130, smoke: 64, drops: 40, patches: 10, foam: 52, rounds: 8 },
  // Low quality and reduced motion: no spray or smoke; white water, a little foam and two pieces mark the spot.
  minimal: { pieces: 10, perWreck: 2, spray: 0, smoke: 0, drops: 0, patches: 4, foam: 12, rounds: 0 }
};

export const IMPACT_NODES = { wreck: "sea-wreckage", spray: "sea-spray", smoke: "sea-smoke", splash: "sea-splash", white: "sea-white-water" } as const;
/**
 * The blended nodes in drawing order, after the sea (one blended surface sorted by its centre). Never add an opaque one, such as the
 * drops or the wreckage: with a later opaque draw the renderer would have to move the sea into the opaque phase, and it
 * refuses to mount (RENDER_ORDER_PHASE_CONFLICT).
 */
const AFTER_SEA = [IMPACT_NODES.white, `${IMPACT_NODES.splash}-lace`, IMPACT_NODES.spray, IMPACT_NODES.smoke];
/** Foam and pieces ride above the swell (its crests reach about 0.4 m). */
const SEA_TOP = 0.35;
const GRAVITY = 9.81;
/** Heavier than air drag would leave it: a tall column is down again before the plane flies past it. */
const SPRAY_GRAVITY = 14;
/** Seconds a piece floats or lies before it sinks away, and how long that takes. */
export const WRECK_SECONDS = 16;
const SINK_SECONDS = 2;
const ROUND_DRAG = 0.9;
/** Speed a wreck keeps over the plane, so it comes down where the chase camera looks, not under the nose. */
const THROW_AHEAD = 25;
/** Inside LENS_CLEAR metres of the camera a piece shrinks, and inside LENS_HIDE it is gone. */
export const LENS_CLEAR = 14, LENS_HIDE = 5;
/** Metres behind the camera from which nothing of a piece or puff can show, and the length of a shadow per metre of height (sun 14 degrees up). */
export const BEHIND = 12, SHADOW_REACH = 4.1;
/** The same for a drop of water, much earlier: close by, a drop is a smooth grey plate and not water. */
export const DROP_CLEAR = 40, DROP_HIDE = 18;
/** A taller splash throws its drops higher, but above this splash height (m) not bigger. */
const DROP_GROWS_TO = 6;
/** Height (m) of the splash of a hull and of a panel. */
export const HULL_SPLASH = 24, PANEL_SPLASH = 6;
/** Over land the dust stays at the height it had: those wrecks come down right in front of the camera. */
const HIGHEST_DUST = 16;
/** Radius (m) of the white water per metre of splash height, and its height over the swell. */
const WHITE_REACH = 0.72, WHITE_TOP = 0.45;
/** Seconds the fallen hull goes on smoking, and between two puffs of it. */
const BURN_SECONDS = 11, BURN_GAP = 0.2;

/**
 * Size (m) and colour of a wreck's pieces, biggest first: the hull trails smoke and makes the big splash. About three times the size
 * of the drone's own parts: they are seen from 40 to 110 m away, where true ones are a few pixels.
 */
const HULL = linearRgb("#2c2e33"), PANEL = linearRgb("#e2611c"), METAL = linearRgb("#8b8f94");
const PARTS: readonly { readonly size: Point; readonly color: Point }[] = [
  { size: [6.2, 1.7, 3.8], color: HULL }, { size: [7.4, 0.7, 2.7], color: PANEL }, { size: [6.2, 0.65, 2.5], color: PANEL },
  { size: [4.8, 0.8, 1.4], color: METAL }, { size: [4, 0.7, 2.7], color: HULL }, { size: [4, 0.6, 2.2], color: PANEL }, { size: [3, 0.9, 2], color: METAL }
];

const FREE = 0, FALLING = 1, FLOATING = 2, LYING = 3;

export class SeaImpacts {
  readonly budget: ImpactBudget;
  readonly splash: SplashRuntime;
  readonly spray: PuffPool;
  readonly smoke: PuffPool;
  readonly white: WhiteWater;
  readonly matrices: Float32Array;
  readonly rgba: Float32Array;
  readonly state: Uint8Array;
  /** Splashes and dust bursts so far. */
  splashes = 0;
  private readonly at: Float32Array;
  private readonly v: Float32Array;
  /** Per piece: heading, tumble, tumble speed, age since it came to rest. */
  private readonly turn: Float32Array;
  private readonly part: Uint8Array;
  private readonly rounds: Float32Array;
  private random = seededRandom(77);
  private nextPiece = 0;
  private nextRound = 0;
  private live = 0;
  private liveRounds = 0;
  private smokeClock = 0;
  private burnClock = 0;
  private dirty = false;
  private shown = { wreck: true, spray: true, smoke: true, white: true };
  private mounted: unknown;
  /** Camera position: a piece that passes close to the lens shrinks away instead of filling the frame. */
  private eye: Point | null = null;
  /** Where the camera looks (unit length), or null: then everything alive is drawn. */
  private look: Point | null = null;
  private disposed = false;

  constructor(readonly tier: SplashTier, private readonly groundAt: (x: number, z: number) => number) {
    const b = this.budget = IMPACT_BUDGETS[tier];
    this.splash = createSplashRuntime({
      id: IMPACT_NODES.splash, tier, budget: { sheets: 0, drops: b.drops, rings: 0, foam: b.foam },
      style: { ...WATER_STYLE, foam: [0.7, 0.75, 0.78], drop: [0.66, 0.74, 0.78], gravity: SPRAY_GRAVITY }, heightAt: () => SEA_TOP
    });
    this.spray = new PuffPool(b.spray, SPRAY_GRAVITY, 0.1);
    this.smoke = new PuffPool(b.smoke, -0.8, 1.2);
    this.white = new WhiteWater(b.patches, WHITE_TOP);
    this.matrices = new Float32Array(b.pieces * 16);
    this.rgba = new Float32Array(b.pieces * 4).fill(1);
    this.state = new Uint8Array(b.pieces);
    this.at = new Float32Array(b.pieces * 3);
    this.v = new Float32Array(b.pieces * 3);
    this.turn = new Float32Array(b.pieces * 4);
    this.part = new Uint8Array(b.pieces);
    this.rounds = new Float32Array(b.rounds * 7);
    for (let i = 0; i < b.pieces; i++) this.write(i, 0);
  }

  get livePieces(): number { return this.live; }
  get active(): boolean { return this.live + this.liveRounds > 0 || this.spray.active || this.smoke.active || this.white.active || this.splash.field.active; }

  nodes(): AuraNodeInput[] {
    const loose = { castShadow: false, receiveShadow: false, frustumCulled: false } as const;
    const out: AuraNodeInput[] = [
      geometry.custom(whiteWaterGeometry(this.white), { ...loose, name: "white water", material: material.custom(whiteWaterSpec()) }).runtime({ id: IMPACT_NODES.white, mutable: true }),
      ...this.splash.nodes,
      instances.custom(bakeBevelledBoxes([{ size: [1, 1, 1] }], { width: 0.12 }), {
        ...loose, castShadow: true, receiveShadow: true, name: "drone wreckage", material: material.pbr({ name: "drone wreckage", color: "#ffffff", roughness: 0.5, metalness: 0.15 }),
        transforms: Array.from({ length: this.budget.pieces }, () => ({ position: [0, -90, 0] as [number, number, number], scale: 1e-4 })),
        colors: Array.from({ length: this.budget.pieces }, () => "#ffffff")
      }).runtime({ id: IMPACT_NODES.wreck, mutable: true })
    ];
    if (this.budget.spray > 0) out.push(geometry.custom(puffGeometry(this.spray), { ...loose, name: "sea spray", material: material.custom(puffSpec([0.6, 0.65, 0.69])) }).runtime({ id: IMPACT_NODES.spray, mutable: true }));
    if (this.budget.smoke > 0) out.push(geometry.custom(puffGeometry(this.smoke), { ...loose, name: "wreck smoke", material: material.custom(puffSpec([0.17, 0.145, 0.12])) }).runtime({ id: IMPACT_NODES.smoke, mutable: true }));
    return out;
  }

  /** A drone breaks up at `from` and falls along `heading` (the next gate: that is where the plane and its camera go). */
  wreck(from: Point, heading: Point, speed: number): void {
    if (this.disposed) return;
    const { random } = this, level = Math.hypot(heading[0], heading[2]) || 1, ahead = speed + THROW_AHEAD;
    const fx = heading[0] / level, fz = heading[2] / level;
    for (let k = 0; k < this.budget.perWreck; k++) {
      const i = this.nextPiece, p = i * 3, t = i * 4, loose = k === 0 ? 0 : 1, part = PARTS[k % PARTS.length]!;
      this.nextPiece = (i + 1) % this.budget.pieces;
      if (this.state[i] === FREE) this.live++;
      this.state[i] = FALLING;
      this.part[i] = k % PARTS.length;
      const side = (random() - 0.5) * 9 * loose, run = ahead * (1 - 0.16 * random() * loose);
      this.at[p] = from[0]; this.at[p + 1] = from[1]; this.at[p + 2] = from[2];
      this.v[p] = fx * run - fz * side; this.v[p + 1] = 2.5 + 3.5 * random() * loose; this.v[p + 2] = fz * run + fx * side;
      this.turn[t] = random() * Math.PI * 2; this.turn[t + 1] = random() * Math.PI * 2; this.turn[t + 2] = (random() - 0.5) * 12; this.turn[t + 3] = 0;
      this.rgba.set(part.color, i * 4);
      this.write(i, 1);
    }
  }

  /** A cannon round to follow past the end of its tracer. */
  round(from: Point, velocity: Point): void {
    if (this.disposed || this.budget.rounds === 0) return;
    const o = this.nextRound * 7;
    this.nextRound = (this.nextRound + 1) % this.budget.rounds;
    if (this.rounds[o + 6] === 0) this.liveRounds++;
    this.rounds[o] = from[0]; this.rounds[o + 1] = from[1]; this.rounds[o + 2] = from[2];
    this.rounds[o + 3] = velocity[0]; this.rounds[o + 4] = velocity[1]; this.rounds[o + 5] = velocity[2];
    this.rounds[o + 6] = 5;
  }

  /** Something meets the surface: a spray column `tall` metres high over water, dust over land. */
  hit(x: number, z: number, tall: number): void {
    if (this.disposed) return;
    const ground = this.groundAt(x, z), { random } = this, height = ground >= 0 ? Math.min(HIGHEST_DUST, tall) : tall;
    this.splashes++;
    if (ground >= 0) {
      const count = Math.min(this.budget.smoke, Math.round(2 + height));
      for (let k = 0; k < count; k++) {
        const a = random() * Math.PI * 2, out = height * (0.2 + 0.5 * random());
        this.smoke.emit(x, ground + height * 0.08, z, Math.cos(a) * out, height * (0.25 + 0.6 * random()), Math.sin(a) * out, height * 0.09, height * (0.2 + 0.16 * random()), 1.6 + 1.2 * random(), 0.6);
      }
      return;
    }
    const field = this.splash.field, up = Math.sqrt(2 * SPRAY_GRAVITY * height), scale = this.budget.spray / IMPACT_BUDGETS.full.spray;
    const puffs = Math.round((4 + height * 2.2) * scale);
    for (let k = 0; k < puffs; k++) {
      // A narrow jet in the middle and a lower, wider crown round it.
      const jet = k % 5 < 2, a = random() * Math.PI * 2, v = up * (jet ? 0.72 + 0.32 * random() : 0.35 + 0.35 * random()), out = height * (jet ? 0.05 : 0.2 + 0.14 * random());
      this.spray.emit(x, SEA_TOP, z, Math.cos(a) * out, v, Math.sin(a) * out, height * 0.05, height * (jet ? 0.17 : 0.25) * (0.8 + 0.5 * random()), (2 * v) / SPRAY_GRAVITY + 0.5, 0.85);
    }
    const drops = Math.round(Math.min(this.budget.drops * 0.3, height * 2.2));
    for (let k = 0; k < drops; k++) {
      const a = random() * Math.PI * 2, out = height * (0.2 + 0.3 * random());
      field.addDrop(x, SEA_TOP + 0.1, z, Math.cos(a) * out, up * (0.6 + 0.5 * random()), Math.sin(a) * out, Math.min(height, DROP_GROWS_TO) * (0.02 + 0.02 * random()), 0, SEA_TOP);
    }
    this.white.add(x, z, height * WHITE_REACH);
    const patches = Math.max(1, Math.round(this.budget.foam * Math.min(0.26, height * 0.02)));
    for (let k = 0; k < patches; k++) {
      const a = (k / patches) * Math.PI * 2 + random(), push = height * (0.25 + 0.95 * random());
      field.addFoam(x, SEA_TOP, z, Math.cos(a) * push, Math.sin(a) * push, height * (0.07 + 0.07 * random()), 5 + height * (0.3 + 0.3 * random()));
    }
  }

  step(dt: number): void {
    if (this.disposed || dt <= 0) return;
    const h = Math.min(0.05, dt);
    if (this.liveRounds > 0) this.stepRounds(h);
    if (this.live > 0) this.stepPieces(h);
  }

  private stepRounds(h: number): void {
    const r = this.rounds, keep = Math.exp(-ROUND_DRAG * h);
    for (let o = 0; o < r.length; o += 7) {
      if (r[o + 6]! <= 0) continue;
      r[o + 6] = r[o + 6]! - h;
      r[o + 3] = r[o + 3]! * keep; r[o + 4] = r[o + 4]! * keep - GRAVITY * 1.4 * h; r[o + 5] = r[o + 5]! * keep;
      const x = r[o] = r[o]! + r[o + 3]! * h, y = r[o + 1] = r[o + 1]! + r[o + 4]! * h, z = r[o + 2] = r[o + 2]! + r[o + 5]! * h;
      const down = y <= Math.max(0, this.groundAt(x, z));
      if (!down && r[o + 6]! > 0) continue;
      r[o + 6] = 0;
      this.liveRounds--;
      if (down) this.hit(x, z, 4.5);
    }
  }

  private stepPieces(h: number): void {
    this.smokeClock += h;
    const puff = this.smokeClock >= 0.07;
    if (puff) this.smokeClock = 0;
    this.burnClock += h;
    const burn = this.burnClock >= BURN_GAP;
    if (burn) this.burnClock = 0;
    for (let i = 0; i < this.state.length; i++) {
      const state = this.state[i], p = i * 3, t = i * 4;
      if (state === FREE) continue;
      if (state === FALLING) {
        this.v[p + 1] = this.v[p + 1]! - GRAVITY * h;
        for (let c = 0; c < 3; c++) this.at[p + c] = this.at[p + c]! + this.v[p + c]! * h;
        this.turn[t + 1] = this.turn[t + 1]! + this.turn[t + 2]! * h;
        const x = this.at[p]!, z = this.at[p + 2]!, ground = this.groundAt(x, z);
        if (puff && this.part[i] === 0) this.smoke.emit(x, this.at[p + 1]!, z, this.v[p]! * 0.35, 1, this.v[p + 2]! * 0.35, 0.9, 3, 1.4, 0.62);
        if (this.at[p + 1]! <= Math.max(0, ground)) {
          this.at[p + 1] = ground < 0 ? SEA_TOP : ground + PARTS[this.part[i]!]!.size[1] * 0.28;
          this.state[i] = ground < 0 ? FLOATING : LYING;
          // It keeps a little way on the water and stops dead on land.
          for (let c = 0; c < 3; c++) this.v[p + c] = ground < 0 ? this.v[p + c]! * 0.14 : 0;
          this.turn[t + 3] = 0;
          // The hull makes the big one; the first panels patter round it.
          if (this.part[i] === 0) this.hit(x, z, HULL_SPLASH);
          else if (this.part[i]! < 3) this.hit(x, z, PANEL_SPLASH);
        }
      } else {
        const age = this.turn[t + 3] = this.turn[t + 3]! + h, left = WRECK_SECONDS - age;
        if (left <= 0) { this.state[i] = FREE; this.live--; this.write(i, 0); continue; }
        if (burn && this.part[i] === 0 && age < BURN_SECONDS) this.smoke.emit(this.at[p]!, this.at[p + 1]! + 0.8, this.at[p + 2]!, (this.random() - 0.5) * 1.2, 4 + 1.5 * this.random(), (this.random() - 0.5) * 1.2, 1.6, 5.4, 3.2, 0.7);
        const flat = Math.round(this.turn[t + 1]! / Math.PI) * Math.PI, settle = 1 - Math.exp(-5 * h);
        if (state === FLOATING) {
          const slow = Math.exp(-1.1 * h);
          this.v[p] = this.v[p]! * slow; this.v[p + 2] = this.v[p + 2]! * slow;
          this.at[p] = this.at[p]! + this.v[p]! * h; this.at[p + 2] = this.at[p + 2]! + this.v[p + 2]! * h;
          this.at[p + 1] = SEA_TOP + Math.sin(age * 1.7 + i) * 0.14 - Math.max(0, 1 - left / SINK_SECONDS) * 1.6;
          this.turn[t] = this.turn[t]! + Math.sin(i) * 0.12 * h;
          this.turn[t + 1] = this.turn[t + 1]! + (flat + Math.sin(age * 1.3 + i * 2) * 0.16 - this.turn[t + 1]!) * settle;
        } else if (age < 1.5 || left < SINK_SECONDS) this.turn[t + 1] = this.turn[t + 1]! + (flat - this.turn[t + 1]!) * settle;
        else continue;
        this.write(i, Math.min(1, left / SINK_SECONDS));
        continue;
      }
      this.write(i, 1);
    }
  }

  /** Column-major heading (Y) x tumble (X) x size. */
  private write(i: number, scale: number): void {
    const m = this.matrices, o = i * 16, p = i * 3, t = i * 4, size = PARTS[this.part[i]!]!.size, k = Math.max(1e-4, scale);
    const cy = Math.cos(this.turn[t]!), sy = Math.sin(this.turn[t]!), cx = Math.cos(this.turn[t + 1]!), sx = Math.sin(this.turn[t + 1]!);
    const eye = this.eye, near = eye && scale > 0 ? Math.hypot(this.at[p]! - eye[0], this.at[p + 1]! - eye[1], this.at[p + 2]! - eye[2]) : 99;
    const lens = near >= LENS_CLEAR ? 1 : Math.max(1e-4, (near - LENS_HIDE) / (LENS_CLEAR - LENS_HIDE));
    const a = size[0] * k * lens, b = size[1] * k * lens, c = size[2] * k * lens;
    m[o] = cy * a; m[o + 1] = 0; m[o + 2] = -sy * a; m[o + 3] = 0;
    m[o + 4] = sy * sx * b; m[o + 5] = cx * b; m[o + 6] = cy * sx * b; m[o + 7] = 0;
    m[o + 8] = sy * cx * c; m[o + 9] = -sx * c; m[o + 10] = cy * cx * c; m[o + 11] = 0;
    m[o + 12] = this.at[p]!; m[o + 13] = this.at[p + 1]!; m[o + 14] = this.at[p + 2]!; m[o + 15] = 1;
    this.dirty = true;
  }

  /** Shrinks the drops near the camera. The splash has just written this frame's matrices, so this starts from full size every time. */
  private clearDrops(nodes: NodeLookup): void {
    const { eye, splash: { field } } = this, beads = nodes.get(`${IMPACT_NODES.splash}-beads`);
    if (!eye || !beads || field.liveDrops === 0) return;
    const m = field.dropMatrices;
    let near = false;
    for (let o = 0; o < m.length; o += 16) {
      const away = Math.hypot(m[o + 12]! - eye[0], m[o + 13]! - eye[1], m[o + 14]! - eye[2]);
      if (away >= DROP_CLEAR) continue;
      near = true;
      const keep = Math.max(1e-4, (away - DROP_HIDE) / (DROP_CLEAR - DROP_HIDE));
      for (let k = 0; k < 11; k++) m[o + k] = m[o + k]! * keep;
    }
    if (near) beads.setInstanceMatrices(m, this.budget.drops);
  }

  /** True when no piece, nor the shadow it throws, can reach the picture. */
  private wreckBehind(): boolean {
    const { eye, look, at, state } = this;
    if (!eye || !look) return false;
    for (let i = 0; i < state.length; i++) {
      if (state[i] === FREE) continue;
      const p = i * 3, y = at[p + 1]!;
      if ((at[p]! - eye[0]) * look[0] + (y - eye[1]) * look[1] + (at[p + 2]! - eye[2]) * look[2] > -BEHIND - SHADOW_REACH * Math.max(0, y)) return false;
    }
    return true;
  }

  /** True when every live puff is behind the camera. Puffs throw no shadow. */
  private puffsBehind({ positions, normals, capacity }: PuffPool): boolean {
    const { eye, look } = this;
    if (!eye || !look) return false;
    for (let o = 0; o < capacity * 12; o += 12) {
      if (normals[o + 2]! > 0 && (positions[o]! - eye[0]) * look[0] + (positions[o + 1]! - eye[1]) * look[1] + (positions[o + 2]! - eye[2]) * look[2] > -BEHIND) return false;
    }
    return true;
  }

  /**
   * Draws one display frame. While `warming` the empty nodes stay drawn, so their shaders compile behind the loading veil. With
   * `view`, the camera's pose, wreckage and puffs behind the camera are neither uploaded nor drawn.
   */
  frame(nodes: NodeLookup, dt: number, warming = false, eye?: Point, view?: { readonly position: ArrayLike<number>; readonly target: ArrayLike<number> }): void {
    if (this.disposed) return;
    this.eye = eye ?? null;
    const [lx, ly, lz] = view ? [0, 1, 2].map((k) => view.target[k]! - view.position[k]!) as [number, number, number] : [0, 0, 0], reach = Math.hypot(lx, ly, lz);
    this.look = reach > 0 ? [lx / reach, ly / reach, lz / reach] : null;
    this.step(dt);
    const wreck = nodes.get(IMPACT_NODES.wreck);
    if (wreck && wreck !== this.mounted) {
      // A remounted scene brings new, visible nodes.
      this.mounted = wreck;
      this.dirty = true;
      this.shown = { wreck: true, spray: true, smoke: true, white: true };
      AFTER_SEA.forEach((id, k) => { const node = nodes.get(id); if (node) node.renderOrder = 5 + k; });
    }
    if (!warming || this.splash.field.active) {
      this.splash.frame(nodes as Parameters<SplashRuntime["frame"]>[0], dt);
      this.clearDrops(nodes);
    }
    this.puffs(nodes, "spray", this.spray, dt, warming);
    this.puffs(nodes, "smoke", this.smoke, dt, warming);
    const white = nodes.get(IMPACT_NODES.white);
    if (this.white.step(Math.min(0.05, Math.max(0, dt)))) {
      white?.updateAttribute?.("position", { array: this.white.positions, skipBoundsRefresh: true });
      white?.updateAttribute?.("normal", { array: this.white.normals, skipBoundsRefresh: true });
    }
    this.show(white, "white", warming || this.white.active);
    const drawn = warming || (this.live > 0 && !this.wreckBehind());
    // Still dirty while hidden, so the frame that shows it again uploads it.
    if (wreck && this.dirty && (drawn || this.live === 0)) { this.dirty = false; wreck.setInstanceMatrices(this.matrices, this.budget.pieces, this.rgba); }
    this.show(wreck, "wreck", drawn);
  }

  private puffs(nodes: NodeLookup, key: "spray" | "smoke", pool: PuffPool, dt: number, warming: boolean): void {
    if (pool.capacity === 0) return;
    const node = nodes.get(IMPACT_NODES[key]);
    const changed = pool.step(Math.min(0.05, Math.max(0, dt))), hidden = !warming && pool.active && this.puffsBehind(pool);
    // A live pool changes every frame, so the frame that shows it again uploads it.
    if (changed && !hidden) {
      node?.updateAttribute?.("position", { array: pool.positions, skipBoundsRefresh: true });
      node?.updateAttribute?.("normal", { array: pool.normals, skipBoundsRefresh: true });
    }
    this.show(node, key, warming || (pool.active && !hidden));
  }

  private show(node: AuraRuntimeNodeHandle | undefined, key: keyof SeaImpacts["shown"], on: boolean): void {
    if (node && this.shown[key] !== on) node.setVisible(this.shown[key] = on);
  }

  /** A new patrol: an empty sky and sea. */
  clear(): void {
    this.state.fill(FREE);
    this.rounds.fill(0);
    this.live = this.liveRounds = this.nextPiece = this.nextRound = this.smokeClock = this.burnClock = this.splashes = 0;
    this.random = seededRandom(77);
    for (let i = 0; i < this.state.length; i++) this.write(i, 0);
    this.spray.clear();
    this.smoke.clear();
    this.white.clear();
    this.splash.field.clear();
  }

  dispose(): void { this.clear(); this.disposed = true; }
}
