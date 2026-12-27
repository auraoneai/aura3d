// The drawn surface of a bed: a height map read from the solver's particles, so ruts and berms take light and shadow.
import { BED_DEPTH, BED_SIZE, type BedMaterial } from "./layout";

export type Rgb = readonly [number, number, number];
/** Linear RGB. The surface material is white, so these are the bed colours. */
export const materialColors: Readonly<Record<BedMaterial, Rgb>> = {
  sand: [0.47, 0.3, 0.135],
  "wet-sand": [0.155, 0.092, 0.044],
  snow: [0.7, 0.76, 0.84],
  mud: [0.085, 0.05, 0.028]
};

/** The surface meets the timber edging here and rises from it no steeper than loose material can stand. */
const EDGE_HEIGHT = 0.012;
const REPOSE = 0.7;
/** Top of the timber edging, its width, and how far past it spilled grains lie. */
const TIMBER = { top: 0.02, width: 0.12, spill: 0.16 } as const;
/** Grains faster than this are in the air; slower ones lie on something. */
const FLYING_SPEED = 0.45;

const smoothstep = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Share of the particles on top of a bed that are drawn as separate grains. */
const RESTING_SHARE = 0.06;

/** Fixed random number in [0, 1) for a particle. Particles are numbered row by row, so the bits need thorough mixing. */
export function grainDice(particle: number): number {
  let h = Math.imul(particle + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface SkinParticles {
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly materialIds: Uint8Array;
  readonly count: number;
}

export interface BedSkinOptions {
  readonly x: number;
  readonly z: number;
  readonly size: readonly [number, number];
  /** Particle spacing at rest. */
  readonly spacing: number;
  /** Colour by solver material id. */
  readonly colorOf: (materialId: number) => Rgb;
  /** Solver ids of the bed's main material and of the one layered with it. */
  readonly baseId: number;
  readonly otherId: number;
}

export class BedSkin {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  private readonly nx: number;
  private readonly nz: number;
  /** Highest and second highest particle over each vertex. One stray grain must not lift the surface. */
  private readonly first: Float32Array;
  private readonly second: Float32Array;
  /** Sums of one weighted average per vertex: weight, height and the share of the layered material. */
  private readonly weight: Float32Array;
  private readonly share: Float32Array;
  private readonly heights: Float32Array;
  private readonly scratch: Float32Array;

  constructor(private readonly options: BedSkinOptions) {
    const [nx, nz] = options.size;
    this.nx = nx;
    this.nz = nz;
    const n = nx * nz;
    this.positions = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.colors = new Float32Array(n * 4).fill(1);
    this.uvs = new Float32Array(n * 2);
    this.first = new Float32Array(n);
    this.second = new Float32Array(n);
    this.weight = new Float32Array(n);
    this.share = new Float32Array(n);
    this.heights = new Float32Array(n);
    this.scratch = new Float32Array(n);
    this.indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
    let at = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const v = j * nx + i;
      this.positions[v * 3] = options.x + (i / (nx - 1) - 0.5) * BED_SIZE.x;
      this.positions[v * 3 + 2] = options.z + (j / (nz - 1) - 0.5) * BED_SIZE.z;
      this.normals[v * 3 + 1] = 1;
      this.colors.set(options.colorOf(options.baseId), v * 4);
      this.uvs[v * 2] = (i / (nx - 1)) * BED_SIZE.x;
      this.uvs[v * 2 + 1] = (j / (nz - 1)) * BED_SIZE.z;
      if (i + 1 < nx && j + 1 < nz) {
        this.indices.set([v, v + nx, v + 1, v + 1, v + nx, v + nx + 1], at);
        at += 6;
      }
    }
  }

  heightAt(i: number, j: number): number {
    return this.positions[(j * this.nx + i) * 3 + 1]!;
  }

  /** Highest the surface may stand at a world point: level with the timber at the edge of the bed. */
  limitAt(x: number, z: number): number {
    const inside = Math.min(BED_SIZE.x / 2 - Math.abs(x - this.options.x), BED_SIZE.z / 2 - Math.abs(z - this.options.z));
    return EDGE_HEIGHT + REPOSE * Math.max(0, inside);
  }

  /** Surface height at the vertex nearest to a world point. */
  surfaceAt(x: number, z: number): number {
    const i = Math.round(((x - this.options.x) / BED_SIZE.x + 0.5) * (this.nx - 1)), j = Math.round(((z - this.options.z) / BED_SIZE.z + 0.5) * (this.nz - 1));
    return this.heightAt(Math.min(this.nx - 1, Math.max(0, i)), Math.min(this.nz - 1, Math.max(0, j)));
  }

  /**
   * Individual grains as instance matrices and linear colours: those thrown up by the dozer while `moving`, and a few
   * of those on top. None hangs in the air: a slow grain lies on the drawn surface, and material the simulation
   * box holds up against its invisible walls lies on the timber or the ground beside it. Returns how many were written.
   */
  writeGrains(particles: SkinParticles, matrices: Float32Array, rgba: Float32Array, capacity: number, moving: boolean): number {
    const { spacing, colorOf } = this.options;
    let written = 0;
    for (let p = 0; p < particles.count && written < capacity; p++) {
      let x = particles.positions[p * 3]!, y = particles.positions[p * 3 + 1]!, z = particles.positions[p * 3 + 2]!;
      const surface = this.surfaceAt(x, z), above = y - surface, dice = grainDice(p);
      if (above < -0.55 * spacing) continue;
      const size = spacing * (0.34 + 0.5 * ((dice * 37) % 1)), rest = size * 0.3;
      const toX = BED_SIZE.x / 2 - Math.abs(x - this.options.x), toZ = BED_SIZE.z / 2 - Math.abs(z - this.options.z), inside = Math.min(toX, toZ);
      const flying = moving && inside > 0.3 && above > 0.7 * spacing
        && Math.hypot(particles.velocities[p * 3]!, particles.velocities[p * 3 + 1]!, particles.velocities[p * 3 + 2]!) > FLYING_SPEED;
      if (!flying) {
        if (dice > RESTING_SHARE) continue;
        if (inside < 0.2 && above > 2 * spacing) {
          // Over the edge: on the timber, or a little way past it.
          const out = TIMBER.width * 0.15 + ((dice * 83) % 1) * (TIMBER.width + TIMBER.spill);
          if (toX < toZ) x = this.options.x + Math.sign(x - this.options.x) * (BED_SIZE.x / 2 + out);
          else z = this.options.z + Math.sign(z - this.options.z) * (BED_SIZE.z / 2 + out);
          y = (out < TIMBER.width ? TIMBER.top : 0) + rest;
        } else y = surface + rest;
      }
      const turn = dice * 97, c = Math.cos(turn) * size, s = Math.sin(turn) * size;
      matrices.set([c, 0, -s, 0, 0, size * 0.8, 0, 0, s, 0, c, 0, x, y, z, 1], written * 16);
      const color = colorOf(particles.materialIds[p]!), shade = 0.82 + 0.36 * ((dice * 11) % 1);
      rgba[written * 4] = color[0] * shade;
      rgba[written * 4 + 1] = color[1] * shade;
      rgba[written * 4 + 2] = color[2] * shade;
      rgba[written * 4 + 3] = 1;
      written += 1;
    }
    return written;
  }

  /**
   * Rebuild the surface. The first pass finds the top layer over each vertex; the second averages the particles of that
   * layer, so the result does not show the particle lattice. `blend` below 1 eases towards the new heights.
   */
  update(particles: SkinParticles, blend = 1): void {
    const { nx, nz, first, second, weight, share, heights, positions, colors } = this;
    const { x, z, spacing, colorOf, baseId, otherId } = this.options;
    const cellX = BED_SIZE.x / (nx - 1), cellZ = BED_SIZE.z / (nz - 1);
    const minX = x - BED_SIZE.x / 2, minZ = z - BED_SIZE.z / 2;
    const floor = -BED_DEPTH;
    const reach = Math.max(spacing * 1.55, Math.max(cellX, cellZ) * 1.1), reach2 = reach * reach;
    first.fill(floor);
    second.fill(floor);
    weight.fill(0);
    share.fill(0);
    heights.fill(0);
    for (const pass of [0, 1]) for (let p = 0; p < particles.count; p++) {
      const px = particles.positions[p * 3]!, py = particles.positions[p * 3 + 1]!, pz = particles.positions[p * 3 + 2]!;
      // Buried particles cannot be in the top layer.
      if (py < this.surfaceAt(px, pz) - 3 * spacing) continue;
      const other = particles.materialIds[p] === baseId ? 0 : 1;
      const i0 = Math.max(0, Math.ceil((px - reach - minX) / cellX)), i1 = Math.min(nx - 1, Math.floor((px + reach - minX) / cellX));
      const j0 = Math.max(0, Math.ceil((pz - reach - minZ) / cellZ)), j1 = Math.min(nz - 1, Math.floor((pz + reach - minZ) / cellZ));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const dx = minX + i * cellX - px, dz = minZ + j * cellZ - pz, d2 = dx * dx + dz * dz;
        if (d2 > reach2) continue;
        const v = j * nx + i;
        if (pass === 0) {
          if (py > first[v]!) {
            second[v] = first[v]!;
            first[v] = py;
          } else if (py > second[v]!) second[v] = py;
          continue;
        }
        // The second highest sets the layer: one stray grain above it must not lift the surface.
        const above = py - second[v]!;
        if (above > 0.5 * spacing || above < -0.9 * spacing) continue;
        const k = 1 - d2 / reach2, w = k * k + 1e-6;
        weight[v] = weight[v]! + w;
        heights[v] = heights[v]! + w * py;
        share[v] = share[v]! + w * other;
      }
    }
    for (let v = 0; v < nx * nz; v++) {
      const w = weight[v]!;
      heights[v] = (w > 0 ? heights[v]! / w : floor) + spacing * 0.45;
      share[v] = w > 0 ? share[v]! / w : 0;
    }
    this.smooth(heights);
    const base = colorOf(baseId), layered = colorOf(otherId);
    for (let v = 0; v < nx * nz; v++) {
      const height = Math.min(heights[v]!, this.limitAt(positions[v * 3]!, positions[v * 3 + 2]!));
      const y = positions[v * 3 + 1]! + (height - positions[v * 3 + 1]!) * blend;
      positions[v * 3 + 1] = y;
      // Pressed and freshly cut material is darker than the loose surface, which is itself a little uneven.
      const shade = (1 - 0.34 * Math.min(1, Math.max(0, -y / 0.14))) * (0.94 + 0.12 * ((Math.imul(v + 1, 0x9e3779b1) >>> 0) / 4294967296));
      // Keep the line between two materials crisp on a coarse grid.
      const mix = smoothstep(0.3, 0.7, share[v]!);
      for (let c = 0; c < 3; c++) {
        const target = (base[c]! + (layered[c]! - base[c]!) * mix) * shade;
        colors[v * 4 + c] = colors[v * 4 + c]! + (target - colors[v * 4 + c]!) * blend;
      }
    }
    this.updateNormals(cellX, cellZ);
  }

  /** One 3x3 blur over the grid. */
  private smooth(values: Float32Array): void {
    const { nx, nz, scratch } = this;
    scratch.set(values);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let sum = 0, total = 0;
      for (let b = Math.max(0, j - 1); b <= Math.min(nz - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) {
        const w = (a === i ? 2 : 1) * (b === j ? 2 : 1);
        sum += scratch[b * nx + a]! * w;
        total += w;
      }
      values[j * nx + i] = sum / total;
    }
  }

  private updateNormals(cellX: number, cellZ: number): void {
    const { nx, nz, positions, normals } = this;
    const y = (i: number, j: number): number => positions[(j * nx + i) * 3 + 1]!;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = Math.max(0, i - 1), b = Math.min(nx - 1, i + 1), c = Math.max(0, j - 1), d = Math.min(nz - 1, j + 1);
      const gx = (y(b, j) - y(a, j)) / ((b - a) * cellX), gz = (y(i, d) - y(i, c)) / ((d - c) * cellZ);
      const k = 1 / Math.hypot(gx, 1, gz), o = (j * nx + i) * 3;
      normals[o] = -gx * k;
      normals[o + 1] = k;
      normals[o + 2] = -gz * k;
    }
  }
}
