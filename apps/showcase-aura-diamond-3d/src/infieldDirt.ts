/**
 * Infield dirt that reacts: a bed of loose dirt under the batter's shoes, gouges with raised rims where the ball lands and
 * where players pull up, and the dirt they throw.
 *
 * - The bed at the plate is a real `physics.mpm` (wet sand) simulation on desktop WebGPU: the shoes are capsules inside the
 *   solver and the drawn surface is rebuilt from its particles. Elsewhere, and if the GPU solver does not start, the same
 *   surface is a height field that the shoes press down and pile up at the sides.
 * - Gouges are displaced meshes; clods and dust are ballistic (examples/shared/ground-fx.ts). Neither is a simulation.
 *
 * Presentation only: it reads positions the game already has, uses its own random numbers (never `G.rng`) and adds nothing
 * to the game's physics world.
 */
import { geometry, instances, material, physics, type AuraApp, type AuraCustomGeometrySpec } from "@aura3d/engine";
import { createFbm2D, seededRandom } from "@aura3d/engine/procedural";
import { GrainPool, PuffPool, lumpGeometry, puffGeometry, puffSpec, type GroundFxTier } from "../../../examples/shared/ground-fx";
import { MOUND_RADIUS, MOUND_Z, moundRise } from "./rules";

/** Corner radius of the plate bed, m. */
const CORNER = 0.42;
/** The home circle's clay cylinder (scene.ts): the bed samples the clay maps at the same place, so they run on across its edge. */
const HOME_CLAY = { z: 0.4, size: 7.4 } as const;

type Rgb = readonly [number, number, number];
type Point = readonly [number, number, number];

export interface DirtBudget {
  readonly grains: number;
  readonly puffs: number;
  readonly gouges: number;
  /** Vertices of the plate bed along x and z. */
  readonly bed: readonly [number, number];
  /** Grid cells of the `physics.mpm` bed, its substep ceiling, and most airborne particles drawn; null draws the height field. */
  readonly mpm: { readonly gridResolution: number; readonly substeps: number; readonly flying: number } | null;
}

export const DIRT_BUDGETS: Readonly<Record<Exclude<GroundFxTier, "off">, DirtBudget>> = {
  full: { grains: 260, puffs: 64, gouges: 28, bed: [45, 49], mpm: { gridResolution: 34, substeps: 12, flying: 400 } },
  mobile: { grains: 120, puffs: 30, gouges: 14, bed: [31, 33], mpm: null },
  minimal: { grains: 0, puffs: 0, gouges: 8, bed: [31, 33], mpm: null }
};

/**
 * The bed: left batter's box, on top of the home circle's clay (top at 0.048 m). The simulated layer reaches down to
 * `floor`, but nothing is drawn below `hollow`, where that clay would cover it.
 */
export const BED = { x: -0.97, z: 0.29, width: 1.3, depth: 1.42, floor: 0.005, hollow: 0.053, rest: 0.08, rim: 0.03, headroom: 0.6, chalkX: -1.15 } as const;
const SHOE = { radius: 0.066, half: 0.1, ahead: 0.06 } as const;
const GOUGE = { nu: 19, nv: 13 } as const;
/** Frames to wait for the GPU solver before the height field takes over. */
const GPU_WAIT = 240;

const linear = (hex: string): Rgb => {
  const v = parseInt(hex.slice(1), 16), c = (n: number): number => { const s = (n & 255) / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return [c(v >> 16), c(v >> 8), c(v)];
};
const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Ground height and whether it is dirt, from the drawn field (scene.ts fieldInstanceTransforms). */
export function groundAt(x: number, z: number): { readonly y: number; readonly dirt: boolean } {
  const leg = 12.73;
  if (Math.hypot(x, z - 0.4) < 3.7) return { y: 0.048, dirt: true };
  if (Math.hypot(x, z - MOUND_Z) < MOUND_RADIUS) return { y: 0.014 + moundRise(x, z), dirt: true };
  for (const [bx, bz] of [[leg, -leg], [0, -2 * leg], [-leg, -leg]] as const) if (Math.hypot(x - bx, z - bz) < 2.3) return { y: 0.045, dirt: true };
  // The base paths are the four sides of a square standing on its corner.
  if (Math.abs(Math.abs(x) + Math.abs(z + leg) - leg) < 1.2 * Math.SQRT2) return { y: 0.045, dirt: true };
  if (Math.hypot(x, z + leg + 1.5) < 13) return { y: 0.037, dirt: true };
  return { y: -0.02, dirt: false };
}

/** What the bed needs from the solver. */
export interface BedParticles { readonly positions: Float32Array; readonly count: number }

/** Drawn surface of the plate bed: heights from the solver's particles, or pressed directly by `press`. */
export class PlateBed {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  private readonly nx: number;
  private readonly nz: number;
  private readonly rest: Float32Array;
  private readonly heights: Float32Array;
  /** 0 untouched, 1 dug over: fades the chalk line out for good. */
  private readonly worn: Float32Array;
  private readonly top: Float32Array;
  private readonly second: Float32Array;
  private readonly weight: Float32Array;
  private readonly sum: Float32Array;
  private readonly order: Float32Array;
  /** How far the solver's undisturbed surface lies from `rest`: a settled bed is not a dug-up one. */
  private settled = 0;

  constructor(size: readonly [number, number], private readonly clay: Rgb, private readonly chalk: Rgb) {
    const [nx, nz] = size, n = nx * nz, lumps = createFbm2D(17, { octaves: 3, frequency: 6 });
    this.nx = nx; this.nz = nz;
    this.positions = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.colors = new Float32Array(n * 4).fill(1);
    this.rest = new Float32Array(n);
    this.heights = new Float32Array(n);
    this.worn = new Float32Array(n);
    this.top = new Float32Array(n);
    this.second = new Float32Array(n);
    this.weight = new Float32Array(n);
    this.sum = new Float32Array(n);
    this.order = new Float32Array(n);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const v = j * nx + i, x = BED.x + (i / (nx - 1) - 0.5) * BED.width, z = BED.z + (j / (nz - 1) - 0.5) * BED.depth;
      this.positions[v * 3] = x;
      this.positions[v * 3 + 2] = z;
      this.rest[v] = Math.min(this.limit(x, z), BED.rest + 0.006 * lumps(x, z));
    }
    this.rake();
  }

  /** Level again, with a fresh chalk line. */
  rake(): void {
    this.heights.set(this.rest);
    this.worn.fill(0);
    this.settled = 0;
    this.finish();
  }

  heightAt(x: number, z: number): number {
    const i = Math.round(((x - BED.x) / BED.width + 0.5) * (this.nx - 1)), j = Math.round(((z - BED.z) / BED.depth + 0.5) * (this.nz - 1));
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return 0.048;
    return this.heights[j * this.nx + i]!;
  }

  /** Height-field path: a shoe at (x, z) pointing along (fx, fz) pushes the dirt aside; what it removes ends up beside it, 30% looser. */
  press(x: number, z: number, fx: number, fz: number, bottom: number): boolean {
    const { nx, nz, heights, positions } = this, reach = SHOE.radius * 2.6;
    let removed = 0, ring = 0;
    for (const pass of [0, 1]) for (let v = 0; v < nx * nz; v++) {
      const dx = positions[v * 3]! - x, dz = positions[v * 3 + 2]! - z;
      if (Math.abs(dx) > 0.4 || Math.abs(dz) > 0.4) continue;
      const along = Math.max(-SHOE.half, Math.min(SHOE.half, dx * fx + dz * fz)), d = Math.hypot(dx - along * fx, dz - along * fz);
      if (d < SHOE.radius) {
        const floor = Math.max(BED.hollow, bottom) + 0.02 * (d / SHOE.radius) ** 2;
        if (pass === 0 && heights[v]! > floor) { removed += heights[v]! - floor; heights[v] = floor; }
      } else if (d < reach) {
        const w = Math.sin(((d - SHOE.radius) / (reach - SHOE.radius)) * Math.PI);
        if (pass === 0) ring += w;
        else if (ring > 0) heights[v] = Math.min(this.limit(positions[v * 3]!, positions[v * 3 + 2]!), BED.rest + 0.06, heights[v]! + 1.3 * (removed / ring) * w);
      }
    }
    if (removed < 1e-4) return false;
    this.finish();
    return true;
  }

  /** Solver path: the average height of the top layer of particles over each vertex. */
  gather(particles: BedParticles, spacing: number): void {
    const { nx, nz, top, second, weight, sum, heights } = this, { positions, count } = particles;
    const cx = BED.width / (nx - 1), cz = BED.depth / (nz - 1), x0 = BED.x - BED.width / 2, z0 = BED.z - BED.depth / 2;
    const reach = Math.max(spacing * 1.55, Math.max(cx, cz) * 1.1), reach2 = reach * reach;
    top.fill(BED.floor); second.fill(BED.floor); weight.fill(0); sum.fill(0);
    for (const pass of [0, 1]) for (let p = 0; p < count; p++) {
      const px = positions[p * 3]!, py = positions[p * 3 + 1]!, pz = positions[p * 3 + 2]!;
      const i1 = Math.min(nx - 1, Math.floor((px + reach - x0) / cx)), j1 = Math.min(nz - 1, Math.floor((pz + reach - z0) / cz));
      for (let j = Math.max(0, Math.ceil((pz - reach - z0) / cz)); j <= j1; j++) for (let i = Math.max(0, Math.ceil((px - reach - x0) / cx)); i <= i1; i++) {
        const dx = x0 + i * cx - px, dz = z0 + j * cz - pz, d2 = dx * dx + dz * dz;
        if (d2 > reach2) continue;
        const v = j * nx + i;
        if (pass === 0) {
          if (py > top[v]!) { second[v] = top[v]!; top[v] = py; } else if (py > second[v]!) second[v] = py;
          continue;
        }
        // The second highest sets the layer, so one clod in the air does not lift the ground.
        const above = py - second[v]!;
        if (above > 0.5 * spacing || above < -0.9 * spacing) continue;
        const w = (1 - d2 / reach2) ** 2 + 1e-6;
        weight[v] = weight[v]! + w;
        sum[v] = sum[v]! + w * py;
      }
    }
    for (let v = 0; v < nx * nz; v++) {
      const seen = weight[v]! > 0 ? sum[v]! / weight[v]! + spacing * 0.45 : BED.floor;
      heights[v] = Math.min(this.limit(this.positions[v * 3]!, this.positions[v * 3 + 2]!), Math.max(BED.hollow, seen));
    }
    // One light blur takes the particle lattice out.
    top.set(heights);
    for (let j = 1; j + 1 < nz; j++) for (let i = 1; i + 1 < nx; i++) {
      const v = j * nx + i;
      heights[v] = top[v]! * 0.5 + (top[v - 1]! + top[v + 1]! + top[v - nx]! + top[v + nx]!) * 0.125;
    }
    // The median ignores the few vertices under and beside the shoes.
    for (let v = 0; v < nx * nz; v++) this.order[v] = heights[v]! - this.rest[v]!;
    this.order.sort();
    this.settled = this.order[(nx * nz) >> 1]!;
    this.finish();
  }

  geometry(): AuraCustomGeometrySpec {
    const { nx, nz } = this, uvs = new Float32Array(nx * nz * 2), indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
    let at = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const v = j * nx + i;
      uvs[v * 2] = 0.5 + (this.positions[v * 3 + 2]! - HOME_CLAY.z) / HOME_CLAY.size;
      uvs[v * 2 + 1] = 0.5 + this.positions[v * 3]! / HOME_CLAY.size;
      if (i + 1 < nx && j + 1 < nz) { indices.set([v, v + nx, v + 1, v + 1, v + nx, v + nx + 1], at); at += 6; }
    }
    return geometry.dynamic({ positions: this.positions, normals: this.normals, uvs, colors: this.colors, indices });
  }

  /** The edge dips under the clay along a rounded, uneven outline and rises gently, so the bed does not read as a square mat. */
  private limit(x: number, z: number): number {
    const qx = Math.abs(x - BED.x) - BED.width / 2 + CORNER, qz = Math.abs(z - BED.z) - BED.depth / 2 + CORNER;
    const inside = CORNER - Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) - Math.min(Math.max(qx, qz), 0);
    const ragged = 0.018 * (2 + Math.sin(x * 11 + z * 5) + Math.sin(z * 13 - x * 7));
    return BED.rim + 0.34 * Math.max(0, inside - ragged);
  }

  private finish(): void {
    const { nx, nz, heights, positions, normals, colors, worn, rest, clay, chalk } = this;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const v = j * nx + i, l = Math.max(0, i - 1), r = Math.min(nx - 1, i + 1), b = Math.max(0, j - 1), f = Math.min(nz - 1, j + 1), h = heights[v]!;
      const gx = (heights[j * nx + r]! - heights[j * nx + l]!) / ((r - l) * (BED.width / (nx - 1))), gz = (heights[f * nx + i]! - heights[b * nx + i]!) / ((f - b) * (BED.depth / (nz - 1)));
      const k = 1 / Math.hypot(gx, 1, gz), change = h - rest[v]! - this.settled;
      positions[v * 3 + 1] = h;
      normals[v * 3] = -gx * k; normals[v * 3 + 1] = k; normals[v * 3 + 2] = -gz * k;
      worn[v] = Math.max(worn[v]!, smooth(0.007, 0.02, Math.abs(change)));
      // Damp, dark dirt comes up from below; what lies on the rims dries paler.
      const shade = change < 0 ? mix(1, 0.4, smooth(0.005, 0.028, -change)) : mix(1, 1.28, smooth(0, 0.04, change));
      const line = (1 - smooth(0.03, 0.05, Math.abs(positions[v * 3]! - BED.chalkX))) * (1 - 0.88 * worn[v]!) * 0.92;
      for (let c = 0; c < 3; c++) colors[v * 4 + c] = mix(clay[c]! * shade, chalk[c]!, line);
    }
  }
}

/** Gouges in one mesh: slot `i` owns a fixed run of vertices, so a new one uploads only its own. */
export class GougeField {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly perSlot = GOUGE.nu * GOUGE.nv;
  used = 0;
  private next = 0;
  private readonly noise = createFbm2D(43, { octaves: 3, frequency: 2.6 });

  constructor(readonly slots: number, private readonly clay: Rgb) {
    const n = slots * this.perSlot;
    this.positions = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.colors = new Float32Array(n * 4).fill(1);
    this.clear();
  }

  clear(): void {
    this.used = this.next = 0;
    for (let i = 0; i < this.positions.length; i += 3) { this.positions[i] = 0; this.positions[i + 1] = -30; this.positions[i + 2] = 0; this.normals[i + 1] = 1; }
  }

  /**
   * Cuts a gouge `length` x `width` m along (fx, fz) and returns its slot. The middle is scraped to dark, damp dirt at ground
   * level, the sides and the far end carry a rim up to `rim` m high, and the skirt runs into the ground.
   */
  cut(x: number, z: number, fx: number, fz: number, length: number, width: number, rim: number): number {
    const slot = this.next, base = slot * this.perSlot, { nu, nv } = GOUGE, lx = length * 0.78, wx = width * 0.86, seed = slot * 3.7 + this.used;
    this.next = (slot + 1) % this.slots;
    this.used++;
    const height = (u: number, v: number): number => {
      const n = this.noise(u * 1.3 + seed, v * 1.3 - seed);
      // u runs along the gouge from -1 to 1; it opens toward the end the dirt was thrown to.
      const half = 0.36 + 0.13 * (u + 1) + 0.1 * n, d = Math.hypot(u > 0 ? u * 0.95 : u, v / Math.max(0.2, half) * 0.62) + 0.07 * n;
      const ridge = Math.exp(-(((d - 0.72) / 0.13) ** 2)) * (0.45 + 0.55 * smooth(-0.8, 0.7, u)) * (1 + 0.5 * n);
      return 0.007 + rim * ridge - 0.05 * smooth(0.8, 1, Math.max(Math.abs(u), Math.abs(v), d - 0.06));
    };
    const e = 0.05;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = (i / (nu - 1)) * 2 - 1, v = (j / (nv - 1)) * 2 - 1, at = base + j * nu + i, h = height(u, v);
      const px = x + fx * u * lx - fz * v * wx, pz = z + fz * u * lx + fx * v * wx;
      const gu = (height(u + e, v) - height(u - e, v)) / (2 * e * lx), gv = (height(u, v + e) - height(u, v - e)) / (2 * e * wx);
      const nx = -(gu * fx - gv * fz), nz = -(gu * fz + gv * fx), k = 1 / Math.hypot(nx, 1, nz);
      this.positions[at * 3] = px; this.positions[at * 3 + 1] = groundAt(px, pz).y + h; this.positions[at * 3 + 2] = pz;
      this.normals[at * 3] = nx * k; this.normals[at * 3 + 1] = k; this.normals[at * 3 + 2] = nz * k;
      const shade = mix(0.4, 1.26, smooth(0.012, rim * 0.62, h));
      for (let c = 0; c < 3; c++) this.colors[at * 4 + c] = this.clay[c]! * shade;
    }
    return slot;
  }

  geometry(): AuraCustomGeometrySpec {
    const { nu, nv } = GOUGE, indices = new Uint32Array(this.slots * (nu - 1) * (nv - 1) * 6), uvs = new Float32Array(this.slots * this.perSlot * 2);
    let at = 0;
    for (let s = 0; s < this.slots; s++) for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const v = s * this.perSlot + j * nu + i;
      uvs[v * 2] = i * 0.08; uvs[v * 2 + 1] = j * 0.08;
      if (i + 1 < nu && j + 1 < nv) { indices.set([v, v + nu, v + 1, v + 1, v + nu, v + nu + 1], at); at += 6; }
    }
    return geometry.dynamic({ positions: this.positions, normals: this.normals, uvs, colors: this.colors, indices });
  }
}

type Mpm = ReturnType<typeof physics.mpm>;
/** Bed simulation: exactly the drawn patch. Exported so a unit test can run the same bed on the CPU solver. */
export function createPlateSim(gridResolution: number, cpuParticleCap = 1): { readonly sim: Mpm; readonly counts: readonly [number, number, number]; readonly spacing: number } {
  const dx = Math.max(BED.width, BED.depth) / (gridResolution - 4), spacing = dx / 2;
  // Loose fill settles to about 78% of its height.
  const counts = [Math.floor(BED.width / spacing), Math.max(3, Math.round((BED.rest - BED.floor) / 0.78 / spacing)), Math.floor(BED.depth / spacing)] as const;
  const sim = physics.mpm({
    name: "Plate dirt simulation", material: "wet-sand", particles: counts[0] * counts[1] * counts[2], cpuParticleCap, gridResolution, substeps: "auto", autoStep: false,
    bounds: { min: [BED.x - BED.width / 2, BED.floor - 0.002, BED.z - BED.depth / 2], max: [BED.x + BED.width / 2, BED.headroom, BED.z + BED.depth / 2] }
  });
  return { sim, counts, spacing };
}
export function fillPlate({ sim, counts, spacing }: ReturnType<typeof createPlateSim>): number {
  sim.solver.clear();
  return sim.solver.emitBlock([BED.x, BED.floor + (counts[1] * spacing) / 2, BED.z], counts, spacing);
}

type Collider = Parameters<Mpm["solver"]["setColliders"]>[0][number];
interface Shoe { x: number; y: number; z: number; vx: number; vy: number; vz: number; seen: boolean; low: number }
interface Runner { x: number; z: number; peak: number; stride: number; skid: boolean; fx: number; fz: number }

export const DIRT_NODE_IDS = ["diamond-dirt-bed", "diamond-dirt-gouges", "diamond-dirt-clods", "diamond-dirt-dust", "diamond-dirt-flying", "diamond-dirt-sim"] as const;
type DirtNode = (typeof DIRT_NODE_IDS)[number];
type DirtApp = { readonly nodes: Pick<AuraApp["nodes"], "has" | "add" | "remove">; readonly scene: unknown };
type Handle = ReturnType<NonNullable<AuraApp["nodes"]["add"]>>;

export interface DirtPark { readonly clay: string; readonly chalk: string; readonly night: boolean; readonly gravity: number;
  /** The infield clay's own surface (scene.ts), drawn on the bed too. */
  readonly surface?: Omit<NonNullable<Parameters<typeof material.physical>[0]>, "color">;
}

export class InfieldDirt {
  bed!: PlateBed;
  gouges!: GougeField;
  clods!: GrainPool;
  dust!: PuffPool;
  private readonly random = seededRandom(9127);
  private readonly handles = new Map<DirtNode, Handle>();
  private readonly runners = new Map<string, Runner>();
  private readonly shoes: readonly [Shoe, Shoe] = [0, 1].map(() => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, seen: false, low: Infinity })) as unknown as [Shoe, Shoe];
  private budget: DirtBudget = DIRT_BUDGETS.minimal;
  private share = 1;
  private scene: unknown = null;
  private sim: ReturnType<typeof createPlateSim> | null = null;
  private simulated = false;
  private waited = 0;
  private awake = 0;
  private landed = -1;
  private flying = new Float32Array(0);
  private flyingShown = false;

  constructor(private readonly app: DirtApp) {}

  /** True while the bed is stepped by `physics.mpm` on the GPU (false: the height field). */
  get simulating(): boolean { return this.simulated; }
  get mounted(): boolean { return this.scene !== null && this.scene === this.app.scene; }

  mount(park: DirtPark, tier: GroundFxTier, reducedMotion: boolean): void {
    this.dispose();
    const add = this.app.nodes.add?.bind(this.app.nodes);
    if (tier === "off" || !add) return;
    const budget = this.budget = DIRT_BUDGETS[tier], clay = linear(park.clay), chalk = linear(park.chalk);
    this.share = reducedMotion ? 0.4 : 1;
    this.bed = new PlateBed(budget.bed, clay, chalk);
    this.gouges = new GougeField(budget.gouges, clay);
    this.clods = new GrainPool(budget.grains, park.gravity, park.gravity < 3 ? 0 : 0.35);
    this.dust = new PuffPool(budget.puffs, park.gravity * 0.05);
    // Gouges and clods are as matte as the clay around them.
    const matte = park.surface?.specularIntensity === undefined ? {} : { specularIntensity: park.surface.specularIntensity };
    const surface = material.pbr({ ...matte, color: "#ffffff", vertexColors: "on", roughness: 0.93, normal: material.proceduralTextures.soil({ scale: 5, strength: 0.5 }) });
    const bedSurface = park.surface ? material.physical({ ...park.surface, color: "#ffffff", vertexColors: "on" }) : surface;
    const lump = material.pbr({ ...matte, color: park.clay, roughness: 0.95 });
    const light = park.night ? 0.75 : 1.3, still = (n: number) => Array.from({ length: n }, () => ({ position: [0, -60, 0] as const, scale: 0.0001 }));
    const put = (id: DirtNode, node: { runtime(o: { id: string; mutable?: boolean }): unknown }): Handle => {
      if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
      const handle = add(node.runtime({ id, mutable: true }) as Parameters<typeof add>[0]);
      this.handles.set(id, handle);
      return handle;
    };
    const flat = { castShadow: false, receiveShadow: true, frustumCulled: false } as const;
    put("diamond-dirt-bed", geometry.custom(this.bed.geometry(), { name: "diamond-dirt-bed", material: bedSurface, ...flat }));
    put("diamond-dirt-gouges", geometry.custom(this.gouges.geometry(), { name: "diamond-dirt-gouges", material: surface, ...flat }));
    // Drawn from the start, empty, so the loading screen's warm-up compiles them.
    if (budget.grains > 0) put("diamond-dirt-clods", instances.custom(lumpGeometry(11), { name: "diamond-dirt-clods", material: lump, transforms: still(budget.grains), ...flat }));
    if (budget.puffs > 0) put("diamond-dirt-dust", geometry.custom(puffGeometry(this.dust), { name: "diamond-dirt-dust", material: material.custom(puffSpec([clay[0] * light, clay[1] * light, clay[2] * light])), ...flat, receiveShadow: false }));
    if (budget.mpm) {
      this.sim = createPlateSim(budget.mpm.gridResolution);
      // Its particles are drawn as the bed's surface, never as points.
      this.sim.sim.solver.disableGpuDisplay();
      put("diamond-dirt-sim", this.sim.sim).setVisible(false);
      this.flying = new Float32Array(budget.mpm.flying * 16);
      put("diamond-dirt-flying", instances.custom(lumpGeometry(23), { name: "diamond-dirt-flying", material: lump, transforms: still(budget.mpm.flying), ...flat }));
    }
    this.scene = this.app.scene;
  }

  dispose(): void {
    if (this.sim) { this.sim.sim.solver.detachWebGpuDevice(); this.sim.sim.solver.clear(); }
    if (this.mounted) for (const id of this.handles.keys()) if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
    this.handles.clear();
    this.runners.clear();
    this.sim = null;
    this.simulated = this.flyingShown = false;
    this.waited = this.awake = 0;
    this.landed = -1;
    this.scene = null;
    for (const shoe of this.shoes) { shoe.seen = false; shoe.low = Infinity; }
  }

  /** The ground crew: a level bed, a new chalk line and no gouges. Called for each half inning and each match. */
  rake(): void {
    if (!this.mounted) return;
    this.gouges.clear();
    this.upload("diamond-dirt-gouges", this.gouges);
    this.clods.clear();
    this.dust.clear();
    this.bed.rake();
    this.upload("diamond-dirt-bed", this.bed);
    if (this.simulated) { fillPlate(this.sim!); this.awake = 1; }
    for (const shoe of this.shoes) shoe.seen = false;
  }

  /** A batted ball hits the ground at velocity (vx, vy, vz). */
  landing(x: number, z: number, vx: number, vy: number, vz: number): void {
    if (!this.mounted) return;
    const flat = Math.hypot(vx, vz) || 1, fx = vx / flat, fz = vz / flat, hard = Math.min(1, Math.hypot(vx, vy, vz) / 34), { dirt } = groundAt(x, z);
    const size = dirt ? 1 : 0.6;
    this.gouge(x + fx * 0.25 * size, z + fz * 0.25 * size, fx, fz, (0.75 + 0.75 * hard) * size, (0.55 + 0.3 * hard) * size, (0.055 + 0.045 * hard) * size);
    this.spray(x, z, fx, fz, 2 + 4.5 * hard, 2.2 + 3.2 * hard, Math.round(46 * size), 0.55);
  }

  /** Follow one player over the ground: sprinting steps kick dirt up, and pulling up cuts a skid. */
  player(id: string, x: number, z: number, visible: boolean, dt: number): void {
    if (!this.mounted || dt <= 0) return;
    let run = this.runners.get(id);
    if (!run) this.runners.set(id, run = { x, z, peak: 0, stride: 0, skid: false, fx: 0, fz: 1 });
    const dx = x - run.x, dz = z - run.z, moved = Math.hypot(dx, dz), speed = moved / dt;
    run.x = x; run.z = z;
    // Hidden, or placed somewhere else at once.
    if (!visible || moved > 3) { run.peak = 0; run.skid = false; return; }
    if (moved > 1e-4 && speed > 1) { run.fx = dx / moved; run.fz = dz / moved; }
    run.peak = Math.max(run.peak, speed);
    if (run.peak < 3.5) return;
    if (!run.skid && speed < run.peak * 0.5) {
      run.skid = true;
      if (groundAt(x, z).dirt) {
        this.gouge(x + run.fx * 0.55, z + run.fz * 0.55, run.fx, run.fz, 1.9, 0.62, 0.075);
        this.spray(x + run.fx * 0.3, z + run.fz * 0.3, run.fx, run.fz, 2.6, 2.1, 34, 0.6);
      }
    }
    if (speed < 0.6) { run.peak = 0; run.skid = false; return; }
    run.stride += moved;
    if (run.stride < (run.skid ? 0.22 : 1.15)) return;
    run.stride = 0;
    if (groundAt(x, z).dirt) this.spray(x, z, run.skid ? run.fx : -run.fx, run.skid ? run.fz : -run.fz, 1.5, run.skid ? 1.5 : 1.9, run.skid ? 7 : 5, 0.34);
  }

  /** The back foot turns under a swing: loose dirt jumps out of the bed. */
  swing(x: number, z: number, yaw: number): void {
    if (!this.mounted) return;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    if (this.simulated) { this.sim!.sim.solver.applyImpulse([x, 0.07, z], 0.15, [-fx * 0.7, 1.5, -fz * 0.7]); this.awake = Math.max(this.awake, 1.2); }
    this.spray(x, z, -fx, -fz, 1.3, 1.9, 26, 0.42);
  }

  /** Where the batter's ankles are, and which way he faces; null while he is not at the plate. */
  batter(ankles: readonly [Point, Point] | null, yaw: number, dt: number): void {
    if (!this.mounted || dt <= 0) return;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let near = false, pressed = false;
    for (const i of [0, 1] as const) {
      const shoe = this.shoes[i], at = ankles?.[i];
      if (!at || Math.abs(at[0] - BED.x) > BED.width / 2 + 0.2 || Math.abs(at[2] - BED.z) > BED.depth / 2 + 0.2) { shoe.seen = false; continue; }
      shoe.low = Math.min(shoe.low, at[1]);
      const x = at[0] + fx * SHOE.ahead, z = at[2] + fz * SHOE.ahead, y = 0.02 + SHOE.radius + Math.max(0, at[1] - shoe.low);
      const jump = !shoe.seen || Math.hypot(x - shoe.x, z - shoe.z) > 0.6;
      shoe.vx = jump ? 0 : (x - shoe.x) / dt; shoe.vy = jump ? 0 : (y - shoe.y) / dt; shoe.vz = jump ? 0 : (z - shoe.z) / dt;
      if (jump || Math.hypot(shoe.vx, shoe.vy, shoe.vz) > 0.22) this.awake = Math.max(this.awake, 0.9);
      shoe.x = x; shoe.y = y; shoe.z = z; shoe.seen = near = true;
      if (!this.simulated && this.awake > 0) pressed = this.bed.press(x, z, fx, fz, y - SHOE.radius) || pressed;
    }
    if (pressed) this.upload("diamond-dirt-bed", this.bed);
    if (!this.simulated || (!near && this.awake <= 0)) return;
    // Capsules lie along the shoe: turn the solver's Y axis onto (fx, 0, fz).
    const rotation = [fz * Math.SQRT1_2, 0, -fx * Math.SQRT1_2, Math.SQRT1_2] as const, colliders: Collider[] = [];
    for (const s of this.shoes) if (s.seen) colliders.push({ shape: "capsule", position: [s.x, s.y, s.z], rotation, dimensions: [SHOE.radius, SHOE.half, 0], linearVelocity: [s.vx, s.vy, s.vz], friction: 0.7 });
    this.sim!.sim.solver.setColliders(colliders);
  }

  update(dt: number): void {
    if (!this.mounted) return;
    const step = Math.max(0, Math.min(0.05, dt));
    this.startSim();
    if (this.simulated) this.stepSim(step);
    this.awake = Math.max(0, this.awake - step);
    if (this.clods?.step(step, this.floor)) this.handles.get("diamond-dirt-clods")?.setInstanceMatrices(this.clods.matrices, this.clods.capacity);
    if (this.dust?.step(step)) {
      const node = this.handles.get("diamond-dirt-dust");
      node?.updateAttribute?.("position", { array: this.dust.positions, skipBoundsRefresh: true });
      node?.updateAttribute?.("normal", { array: this.dust.normals, skipBoundsRefresh: true });
    }
  }

  private readonly floor = (x: number, z: number): number => Math.abs(x - BED.x) < BED.width / 2 && Math.abs(z - BED.z) < BED.depth / 2 ? this.bed.heightAt(x, z) : groundAt(x, z).y;

  /** The app gives the solver its GPU device a frame or two after mounting; without one the height field stays. */
  private startSim(): void {
    if (!this.sim || this.simulated || this.waited > GPU_WAIT) return;
    const { solver } = this.sim.sim;
    if (solver.backend === "webgpu") {
      solver.setSolverBudget({ substeps: this.budget.mpm!.substeps });
      fillPlate(this.sim);
      this.simulated = true;
      this.awake = 1;
    } else this.waited++;
  }

  private stepSim(dt: number): void {
    const { sim: { solver }, spacing } = this.sim!;
    // A lost device drops the solver to its one-particle CPU cap: the height field takes over from the last surface.
    if (solver.backend !== "webgpu") { this.simulated = false; this.waited = GPU_WAIT + 1; this.hideFlying(); return; }
    if (this.awake > 0 && dt > 0) solver.step(dt);
    if (solver.gpuReadbacksLanded === this.landed) return;
    this.landed = solver.gpuReadbacksLanded;
    this.bed.gather(solver, spacing);
    this.upload("diamond-dirt-bed", this.bed);
    const { positions, velocities, count } = solver, m = this.flying, most = m.length / 16;
    let n = 0;
    for (let p = 0; p < count && n < most; p++) {
      const y = positions[p * 3 + 1]!;
      if (y < BED.rest + spacing) continue;
      const x = positions[p * 3]!, z = positions[p * 3 + 2]!;
      if (y < this.bed.heightAt(x, z) + spacing || Math.hypot(velocities[p * 3]!, velocities[p * 3 + 1]!, velocities[p * 3 + 2]!) < 0.3) continue;
      const s = spacing * (1.1 + ((p * 37) % 11) * 0.09), c = Math.cos(p) * s, d = Math.sin(p) * s, o = n * 16;
      m[o] = c; m[o + 1] = 0; m[o + 2] = -d; m[o + 3] = 0; m[o + 4] = 0; m[o + 5] = s; m[o + 6] = 0; m[o + 7] = 0;
      m[o + 8] = d; m[o + 9] = 0; m[o + 10] = c; m[o + 11] = 0; m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
      n++;
    }
    if (n === 0) { this.hideFlying(); return; }
    m.fill(0, n * 16);
    this.handles.get("diamond-dirt-flying")?.setInstanceMatrices(m, most);
    this.flyingShown = true;
  }

  private hideFlying(): void {
    if (!this.flyingShown) return;
    this.flyingShown = false;
    this.flying.fill(0);
    this.handles.get("diamond-dirt-flying")?.setInstanceMatrices(this.flying, this.flying.length / 16);
  }

  private gouge(x: number, z: number, fx: number, fz: number, length: number, width: number, rim: number): void {
    const slot = this.gouges.cut(x, z, fx, fz, length, width, rim), offset = slot * this.gouges.perSlot, end = offset + this.gouges.perSlot, node = this.handles.get("diamond-dirt-gouges");
    node?.updateAttribute?.("position", { array: this.gouges.positions.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
    node?.updateAttribute?.("normal", { array: this.gouges.normals.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
    node?.updateAttribute?.("color", { array: this.gouges.colors.subarray(offset * 4, end * 4), offset, skipBoundsRefresh: true });
  }

  /** Clods and dust thrown along (fx, fz) from the ground at (x, z). */
  private spray(x: number, z: number, fx: number, fz: number, out: number, up: number, count: number, alpha: number): void {
    const { random } = this, y = groundAt(x, z).y + 0.05;
    for (let k = Math.ceil(count * this.share * Math.min(1, this.budget.grains / 200)); k > 0; k--) {
      const spread = (random() - 0.5) * 1.5, c = Math.cos(spread), s = Math.sin(spread), v = out * (0.25 + 0.9 * random()), dx = fx * c - fz * s, dz = fz * c + fx * s;
      this.clods.emit(x + (random() - 0.5) * 0.3, y, z + (random() - 0.5) * 0.3, dx * v, up * (0.4 + 0.75 * random()), dz * v, 0.03 + 0.085 * random() ** 2, 1.5 + 3 * random());
      if (k % 5 === 0) this.dust.emit(x + dx * 0.15, y + 0.08, z + dz * 0.15, dx * v * 0.75, up * (0.25 + 0.35 * random()), dz * v * 0.75, 0.3, 1 + 0.9 * random(), 0.7 + 0.7 * random(), alpha);
    }
  }

  private upload(id: DirtNode, mesh: { readonly positions: Float32Array; readonly normals: Float32Array; readonly colors: Float32Array }): void {
    const node = this.handles.get(id);
    node?.updateAttribute?.("position", { array: mesh.positions, skipBoundsRefresh: true });
    node?.updateAttribute?.("normal", { array: mesh.normals, skipBoundsRefresh: true });
    node?.updateAttribute?.("color", { array: mesh.colors, skipBoundsRefresh: true });
  }
}
