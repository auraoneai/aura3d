// Particle budgets by backend. MPM runs on the GPU with WebGPU and on the CPU otherwise; the fluid is always CPU work.
import { BED_DEPTH, BED_SIZE } from "./layout";

export type TierId = "full" | "mobile" | "fallback";

export interface YardBudget {
  readonly id: TierId;
  /** MPM grid cells along the bed's long side, including the solver's four-cell halo. */
  readonly gridResolution: number;
  /**
   * Ceiling of the solver's automatic substeps, whose own is 32. Below about 5 on the GPU grids the material gains energy
   * and swells out of its bed; above 6 a frame costs more without looking better.
   */
  readonly substeps: number;
  /** Beds stepped in one frame. The dozer is in at most two at once; the rest are asleep or settling. */
  readonly bedsPerFrame: number;
  /** Vertices of the drawn bed surface along x and z. */
  readonly skin: readonly [number, number];
  /** Soft-edged sun shadows (48 taps a pixel against 9) and the size of the shadow map. */
  readonly softShadows: boolean;
  readonly shadowMap: 1024 | 2048;
  /** Most foam patches drawn on the tank. */
  readonly foam: number;
  /** Most separate grains drawn per bed. */
  readonly grains: number;
  readonly water: { readonly particles: number; readonly smoothingRadius: number; readonly surfaceRadius: number; readonly resolution: number; readonly updatesPerSecond: number };
  readonly spray: number;
  readonly pixelRatio: number;
}

const tiers: Readonly<Record<TierId, YardBudget>> = {
  full: { id: "full", gridResolution: 34, substeps: 6, bedsPerFrame: 2, skin: [71, 51], softShadows: true, shadowMap: 2048, foam: 200, grains: 1500, water: { particles: 460, smoothingRadius: 0.21, surfaceRadius: 0.18, resolution: 36, updatesPerSecond: 24 }, spray: 2400, pixelRatio: 1.75 },
  mobile: { id: "mobile", gridResolution: 26, substeps: 6, bedsPerFrame: 2, skin: [57, 41], softShadows: false, shadowMap: 1024, foam: 120, grains: 600, water: { particles: 340, smoothingRadius: 0.22, surfaceRadius: 0.19, resolution: 28, updatesPerSecond: 15 }, spray: 1200, pixelRatio: 1.5 },
  fallback: { id: "fallback", gridResolution: 19, substeps: 3, bedsPerFrame: 1, skin: [57, 41], softShadows: false, shadowMap: 2048, foam: 90, grains: 400, water: { particles: 300, smoothingRadius: 0.23, surfaceRadius: 0.2, resolution: 30, updatesPerSecond: 15 }, spray: 500, pixelRatio: 1.25 }
};

export function chooseBudget(options: { readonly webgpu: boolean; readonly smallScreen: boolean }): YardBudget {
  return options.webgpu ? tiers[options.smallScreen ? "mobile" : "full"] : tiers.fallback;
}

/** Grid cell of a bed simulation, the way the solver derives it from its longest side. */
export function cellSize(budget: YardBudget): number {
  return BED_SIZE.x / (budget.gridResolution - 4);
}

/**
 * Longest substep per metre of grid cell, 10% under what mud, the first material to fail, was measured to hold. Driven over
 * for 24 s on the CPU solver it holds at 0.0357 s/m, starts to gain energy at 0.0393 s/m and stands up in spikes at 0.05 s/m.
 */
const SUBSTEP_PER_METRE = 0.032;

/** Most time the beds may advance in one frame with `substeps` substeps. A slower display runs the yard in slow motion. */
export function longestStep(budget: YardBudget, substeps: number): number {
  return substeps * cellSize(budget) * SUBSTEP_PER_METRE;
}

export interface BedFill { readonly counts: readonly [number, number, number]; readonly spacing: number; readonly total: number }

/** Lattice that fills a bed to the yard surface at the solver's rest density (eight particles per cell). */
export function bedFill(budget: YardBudget): BedFill {
  const spacing = cellSize(budget) / 2;
  const counts = [Math.floor(BED_SIZE.x / spacing), Math.max(3, Math.round(BED_DEPTH / spacing)), Math.floor(BED_SIZE.z / spacing)] as const;
  return { counts, spacing, total: counts[0] * counts[1] * counts[2] };
}

/** Loose heaps on top of a bed's fill, so there is something to push. The wet sand gets cut blocks, which keep their shape. */
export const HEAPS = [{ x: -0.55, z: -0.42, radius: 0.2 }, { x: 0.35, z: 0.45, radius: 0.24 }, { x: 0.85, z: -0.3, radius: 0.17 }] as const;

/** Particle capacity of one bed: the fill plus its heaps. */
export function bedParticles(budget: YardBudget): number {
  const { total, spacing } = bedFill(budget);
  return total + HEAPS.reduce((sum, { radius }) => sum + Math.ceil((2 * radius / spacing + 1) ** 3), 0);
}

/** The solver can leak through anything thinner than about 1.5 cells, so thin colliders grow on a coarse grid. */
export function solidThickness(budget: YardBudget, drawn: number): number {
  return Math.max(drawn, cellSize(budget) * 1.6);
}
export const bladeThickness = (budget: YardBudget): number => solidThickness(budget, 0.14);
