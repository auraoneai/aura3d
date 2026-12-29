// Aura FC 3D — the pitch wears: slide tackles tear long scars, hard kicks lift divots, and both throw what the venue is
// made of (sods and soil on grass, earth in the cage, sand in Lagos, crust in Uyuni, snow in Glacier).
//
// Scars are displaced strips laid over the pitch; sods and spray are ballistic (examples/shared/ground-fx.ts). None of it
// is a simulation. It reads the match state, draws its random numbers from its own seed and never writes anything back.
import { geometry, instances, material, type AuraApp, type AuraCustomGeometrySpec } from "@aura3d/engine";
import { createFbm2D, seededRandom } from "@aura3d/engine/procedural";
import { GrainPool, PuffPool, lumpGeometry, puffGeometry, puffSpec, type GroundFxTier } from "../../../../examples/shared/ground-fx";
import { PITCH_HX, PITCH_HZ } from "./dims";
import { hexToLinearRgb } from "./shaders";
import type { PlayerState, VenueId } from "./types";

type Rgb = readonly [number, number, number];

export interface ScarBudget { readonly scars: number; readonly sods: number; readonly puffs: number }
export const SCAR_BUDGETS: Readonly<Record<Exclude<GroundFxTier, "off">, ScarBudget>> = {
  full: { scars: 48, sods: 280, puffs: 72 },
  mobile: { scars: 24, sods: 120, puffs: 32 },
  minimal: { scars: 10, sods: 0, puffs: 0 }
};

interface VenueGround {
  /** Bottom of a scar, its raised rim, and the surface torn along with it. */
  readonly floor: string;
  readonly rim: string;
  readonly torn: string;
  /** Unlit tint of the spray, its strength, and how much of it there is next to solid lumps. */
  readonly spray: string;
  readonly sprayAlpha: number;
  readonly sprayShare: number;
  /** Running throws spray at every sprinting step (loose surfaces only). */
  readonly loose: boolean;
}

export const VENUE_GROUND: Readonly<Record<VenueId, VenueGround>> = {
  munich: { floor: "#1c1109", rim: "#4a3019", torn: "#256b2c", spray: "#5d6a58", sprayAlpha: 0.3, sprayShare: 0.5, loose: false },
  kyoto: { floor: "#15100d", rim: "#3b2c20", torn: "#26374a", spray: "#4c5468", sprayAlpha: 0.3, sprayShare: 0.5, loose: false },
  favela: { floor: "#3d2b1b", rim: "#a07c52", torn: "#8a7350", spray: "#8c6f4c", sprayAlpha: 0.5, sprayShare: 1.2, loose: true },
  lagos: { floor: "#9b7a48", rim: "#ecd29c", torn: "#d9bc82", spray: "#e0c48c", sprayAlpha: 0.55, sprayShare: 1.2, loose: true },
  uyuni: { floor: "#7d8493", rim: "#f6f7fa", torn: "#d5d8e0", spray: "#e6e8ee", sprayAlpha: 0.5, sprayShare: 1, loose: true },
  glacier: { floor: "#23455e", rim: "#e9f3fa", torn: "#b9d3e2", spray: "#a9bfcc", sprayAlpha: 0.7, sprayShare: 1.8, loose: true }
};

const GRID = { nu: 25, nv: 11 } as const;
/** Bottom of a scar (m): just above the painted lines, so a line crossing one is torn up too. */
const BOTTOM = 0.026;
const SPRINT = 5.4;

const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Every scar in one mesh; slot `i` owns a fixed run of vertices, so a new scar uploads only its own. */
export class ScarField {
  readonly perSlot = GRID.nu * GRID.nv;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  private readonly heights = new Float32Array(GRID.nu * GRID.nv);
  private readonly noise = createFbm2D(71, { octaves: 3, frequency: 1.9 });
  private next = 0;
  used = 0;

  constructor(readonly slots: number, private readonly floor: Rgb, private readonly rim: Rgb, private readonly torn: Rgb) {
    const n = slots * this.perSlot;
    this.positions = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.colors = new Float32Array(n * 4).fill(1);
    this.clear();
  }

  clear(): void {
    this.used = this.next = 0;
    for (let i = 0; i < this.positions.length; i += 3) { this.positions[i] = 0; this.positions[i + 1] = -30; this.positions[i + 2] = 0; this.normals[i] = 0; this.normals[i + 1] = 1; this.normals[i + 2] = 0; }
  }

  /** The next slot; a full field gives up its oldest scar. */
  open(): number {
    const slot = this.next;
    this.next = (slot + 1) % this.slots;
    this.used = Math.min(this.slots, this.used + 1);
    return slot;
  }

  /** Lays the scar of `slot` centred on (x, z) along the unit vector (fx, fz): `length` x `width` m with a rim up to `rimHeight` m. */
  cut(slot: number, x: number, z: number, fx: number, fz: number, length: number, width: number, rimHeight: number): void {
    const { nu, nv } = GRID, { heights, positions, normals, colors, noise } = this, base = slot * this.perSlot;
    const lx = length * 0.6, wx = width * 0.86, seed = slot * 5.3;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = (i / (nu - 1)) * 2 - 1, v = (j / (nv - 1)) * 2 - 1;
      const n = noise(u * length * 0.7 + seed, v * 1.2 - seed);
      // Opens towards the end the ground was thrown to; the noise keeps the outline ragged.
      const half = 0.4 + 0.1 * (u + 1) + 0.3 * n, d = Math.hypot(u * 0.93, (v / Math.max(0.2, half)) * 0.62) + 0.22 * n;
      // Most of the ground piles up at the far end; along the sides it breaks into lumps, so no even ring forms.
      const ridge = Math.exp(-(((d - 0.7) / 0.14) ** 2)) * (0.15 + 0.85 * smooth(-0.1, 0.8, u) + 0.6 * Math.max(0, n));
      heights[j * nu + i] = BOTTOM + rimHeight * ridge - 0.16 * smooth(0.8, 1, Math.max(Math.abs(u), Math.abs(v), d - 0.06));
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const v = j * nu + i, at = base + v, h = heights[v]!, l = Math.max(0, i - 1), r = Math.min(nu - 1, i + 1), b = Math.max(0, j - 1), f = Math.min(nv - 1, j + 1);
      const along = ((i / (nu - 1)) * 2 - 1) * lx, side = ((j / (nv - 1)) * 2 - 1) * wx;
      const gu = (heights[j * nu + r]! - heights[j * nu + l]!) / (((r - l) * 2 * lx) / (nu - 1)), gv = (heights[f * nu + i]! - heights[b * nu + i]!) / (((f - b) * 2 * wx) / (nv - 1));
      const nx = -(gu * fx - gv * fz), nz = -(gu * fz + gv * fx), k = 1 / Math.hypot(nx, 1, nz);
      positions[at * 3] = x + fx * along - fz * side; positions[at * 3 + 1] = h; positions[at * 3 + 2] = z + fz * along + fx * side;
      normals[at * 3] = nx * k; normals[at * 3 + 1] = k; normals[at * 3 + 2] = nz * k;
      const raised = smooth(BOTTOM + 0.004, BOTTOM + rimHeight * 0.6, h);
      // Shreds of the surface hang along the outside and lie scattered over the rim.
      const shred = Math.max(smooth(BOTTOM, BOTTOM - 0.03, h), raised * smooth(0.05, 0.3, noise(along * 2.6 + seed, side * 3.1)));
      for (let c = 0; c < 3; c++) {
        const soil = this.floor[c]! + (this.rim[c]! - this.floor[c]!) * raised;
        colors[at * 4 + c] = soil + (this.torn[c]! - soil) * shred;
      }
    }
  }

  geometry(): AuraCustomGeometrySpec {
    const { nu, nv } = GRID, indices = new Uint32Array(this.slots * (nu - 1) * (nv - 1) * 6), uvs = new Float32Array(this.slots * this.perSlot * 2);
    let at = 0;
    for (let s = 0; s < this.slots; s++) for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const v = s * this.perSlot + j * nu + i;
      uvs[v * 2] = i * 0.08; uvs[v * 2 + 1] = j * 0.08;
      if (i + 1 < nu && j + 1 < nv) { indices.set([v, v + nu, v + 1, v + 1, v + nu, v + nu + 1], at); at += 6; }
    }
    return geometry.dynamic({ positions: this.positions, normals: this.normals, uvs, colors: this.colors, indices });
  }
}

export const SCAR_NODE_IDS = ["fc-scars", "fc-sods", "fc-ground-spray"] as const;
type ScarNode = (typeof SCAR_NODE_IDS)[number];
type ScarApp = { readonly nodes: Pick<AuraApp["nodes"], "has" | "add" | "remove">; readonly scene: unknown };
type Handle = ReturnType<NonNullable<AuraApp["nodes"]["add"]>>;
type Runner = Pick<PlayerState, "id" | "x" | "z" | "vx" | "vz" | "slideT" | "slideDir">;
interface Track { slot: number; x0: number; z0: number; fx: number; fz: number; laid: number; x: number; z: number; stride: number }

export class TurfScars {
  field: ScarField | null = null;
  sods = new GrainPool(0);
  puffs = new PuffPool(0);
  private readonly handles = new Map<ScarNode, Handle>();
  private readonly tracks = new Map<string, Track>();
  private random = seededRandom(5150);
  private sodColors = new Float32Array(0);
  private ground: VenueGround = VENUE_GROUND.munich;
  private share = 1;
  private scene: unknown = null;

  constructor(private readonly app: ScarApp) {}

  get mounted(): boolean { return this.scene !== null && this.scene === this.app.scene; }

  /** Adds the nodes to the current scene. Call it before the venue's programs are warmed, and again after every rebuild. */
  mount(venue: VenueId, tier: GroundFxTier, reducedMotion: boolean): void {
    this.dispose();
    const add = this.app.nodes.add?.bind(this.app.nodes);
    if (tier === "off" || !add) return;
    const budget = SCAR_BUDGETS[tier], ground = this.ground = VENUE_GROUND[venue];
    const rim = hexToLinearRgb(ground.rim), torn = hexToLinearRgb(ground.torn);
    this.share = reducedMotion ? 0.35 : 1;
    this.random = seededRandom(5150);
    this.field = new ScarField(budget.scars, hexToLinearRgb(ground.floor), rim, torn);
    this.sods = new GrainPool(budget.sods, 9.8, 0.5);
    this.puffs = new PuffPool(budget.puffs, 1.1, 2.1);
    this.sodColors = new Float32Array(budget.sods * 4).fill(1);
    for (let i = 0; i < budget.sods; i++) for (let c = 0; c < 3; c++) this.sodColors[i * 4 + c] = (i % 5 < 2 ? torn : rim)[c]! * (0.75 + 0.06 * (i % 7));
    const flat = { castShadow: false, receiveShadow: true, frustumCulled: false } as const;
    const put = (id: ScarNode, node: { runtime(o: { id: string; mutable?: boolean }): unknown }): void => {
      if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
      this.handles.set(id, add(node.runtime({ id, mutable: true }) as Parameters<typeof add>[0]));
    };
    put("fc-scars", geometry.custom(this.field.geometry(), { name: "fc-scars", material: material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 1, specularIntensity: 0.1 }), ...flat }));
    // Drawn from the start, empty, so the venue's warm-up compiles them.
    if (budget.sods > 0) put("fc-sods", instances.custom(lumpGeometry(31, 0.6), {
      name: "fc-sods", material: material.pbr({ color: "#ffffff", roughness: 1, specularIntensity: 0.1 }),
      transforms: Array.from({ length: budget.sods }, () => ({ position: [0, -60, 0] as const, scale: 0.0001 })), colors: Array.from({ length: budget.sods }, () => "#ffffff"), ...flat
    }));
    if (budget.puffs > 0) put("fc-ground-spray", geometry.custom(puffGeometry(this.puffs), { name: "fc-ground-spray", material: material.custom(puffSpec(hexToLinearRgb(ground.spray))), ...flat, receiveShadow: false }));
    this.scene = this.app.scene;
  }

  dispose(): void {
    if (this.mounted) for (const id of this.handles.keys()) if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
    this.handles.clear();
    this.tracks.clear();
    this.field = null;
    this.scene = null;
  }

  /** The ground staff: a fresh pitch for a new match. */
  repair(): void {
    if (!this.mounted || !this.field) return;
    this.tracks.clear();
    this.sods.clear();
    this.puffs.clear();
    if (this.field.used === 0) return;
    this.field.clear();
    this.upload(0, this.field.slots);
  }

  /** A struck ball: the boot takes a divot that flies the way the ball went. `power` 0..1. */
  kick(x: number, z: number, vx: number, vz: number, power: number): void {
    const { field } = this;
    if (!this.mounted || !field || !this.inside(x, z)) return;
    const flat = Math.hypot(vx, vz);
    if (flat < 0.5) return;
    const fx = vx / flat, fz = vz / flat, hard = Math.max(0, Math.min(1, power)), slot = field.open();
    field.cut(slot, x - fx * 0.1, z - fz * 0.1, fx, fz, 0.8 + 1.0 * hard, 0.3 + 0.22 * hard, 0.05 + 0.05 * hard);
    this.upload(slot, 1);
    this.throwGround(x, z, fx, fz, 2.4 + 3.4 * hard, 2 + 2.4 * hard, Math.round(12 + 26 * hard), 0.45);
  }

  /** Follows one athlete: a slide opens a scar behind him as he goes, and sprinting on a loose surface kicks it up. */
  player(p: Runner): void {
    const { field } = this;
    if (!this.mounted || !field) return;
    let track = this.tracks.get(p.id);
    if (!track) this.tracks.set(p.id, track = { slot: -1, x0: 0, z0: 0, fx: 0, fz: 0, laid: 0, x: p.x, z: p.z, stride: 0 });
    const moved = Math.hypot(p.x - track.x, p.z - track.z);
    track.x = p.x; track.z = p.z;
    // Put back in position for a restart.
    if (moved > 2) { track.slot = -1; track.stride = 0; return; }
    if (p.slideT > 0 && this.inside(p.x, p.z)) {
      if (track.slot < 0) {
        const l = Math.hypot(p.slideDir[0], p.slideDir[1]) || 1;
        track.slot = field.open(); track.x0 = p.x; track.z0 = p.z; track.laid = 0;
        track.fx = p.slideDir[0] / l; track.fz = p.slideDir[1] / l;
      }
      const length = (p.x - track.x0) * track.fx + (p.z - track.z0) * track.fz;
      if (length - track.laid < 0.28) return;
      track.laid = length;
      field.cut(track.slot, track.x0 + track.fx * length * 0.5, track.z0 + track.fz * length * 0.5, track.fx, track.fz, length + 0.5, 0.95, 0.085);
      this.upload(track.slot, 1);
      this.throwGround(p.x + track.fx * 0.4, p.z + track.fz * 0.4, track.fx, track.fz, 3.4, 2.1, 12, 0.85);
      return;
    }
    track.slot = -1;
    if (!this.ground.loose || Math.hypot(p.vx, p.vz) < SPRINT) { track.stride = 0; return; }
    track.stride += moved;
    if (track.stride < 1.5) return;
    track.stride = 0;
    const speed = Math.hypot(p.vx, p.vz);
    this.throwGround(p.x, p.z, -p.vx / speed, -p.vz / speed, 1.1, 1.3, 5, 0.5);
  }

  update(dt: number): void {
    if (!this.mounted) return;
    const step = Math.max(0, Math.min(0.05, dt));
    if (step === 0) return;
    if (this.sods.step(step, this.level)) this.handles.get("fc-sods")?.setInstanceMatrices(this.sods.matrices, this.sods.capacity, this.sodColors);
    if (this.puffs.step(step)) {
      const node = this.handles.get("fc-ground-spray");
      node?.updateAttribute?.("position", { array: this.puffs.positions, skipBoundsRefresh: true });
      node?.updateAttribute?.("normal", { array: this.puffs.normals, skipBoundsRefresh: true });
    }
  }

  private readonly level = (): number => 0.004;

  private inside(x: number, z: number): boolean { return Math.abs(x) < PITCH_HX + 2 && Math.abs(z) < PITCH_HZ + 2; }

  private throwGround(x: number, z: number, fx: number, fz: number, out: number, up: number, count: number, spread: number): void {
    const { random, ground } = this, scale = this.share * Math.min(1, this.sods.capacity / 220);
    for (let k = Math.ceil(count * scale); k > 0; k--) {
      const a = (random() - 0.5) * 2 * spread, c = Math.cos(a), s = Math.sin(a), v = out * (0.3 + 0.9 * random()), dx = fx * c - fz * s, dz = fz * c + fx * s;
      // Mostly crumbs, now and then a whole sod.
      const size = random() < 0.12 ? 0.2 + 0.12 * random() : 0.05 + 0.1 * random() ** 2;
      this.sods.emit(x + (random() - 0.5) * 0.35, 0.08, z + (random() - 0.5) * 0.35, dx * v, up * (0.4 + 0.8 * random()), dz * v, size, 4 + 5 * random());
    }
    for (let k = Math.ceil(count * 0.28 * scale * ground.sprayShare); k > 0; k--) {
      const a = (random() - 0.5) * 2 * spread, c = Math.cos(a), s = Math.sin(a), v = out * (0.4 + 0.6 * random());
      this.puffs.emit(x, 0.16, z, (fx * c - fz * s) * v, up * (0.35 + 0.4 * random()), (fz * c + fx * s) * v, 0.35, 1.1 + 0.9 * random(), 0.6 + 0.6 * random(), ground.sprayAlpha);
    }
  }

  private upload(slot: number, count: number): void {
    const field = this.field!, offset = slot * field.perSlot, end = offset + count * field.perSlot, node = this.handles.get("fc-scars");
    node?.updateAttribute?.("position", { array: field.positions.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
    node?.updateAttribute?.("normal", { array: field.normals.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
    node?.updateAttribute?.("color", { array: field.colors.subarray(offset * 4, end * 4), offset, skipBoundsRefresh: true });
  }
}
