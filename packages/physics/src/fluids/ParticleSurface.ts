/**
 * Anisotropic particle-fluid surface field.
 *
 * Follows Yu & Turk 2013, "Reconstructing Surfaces of Particle-Based Fluids Using Anisotropic Kernels" (ACM TOG 32(1)).
 * Written after `anomalyco/bloodshot` (MIT, Copyright (c) 2026 Anomaly), `src/sim/fluid/surface_kernel.blood` and
 * `surface_aniso.blood`; re-implemented here, not copied.
 *
 * Each particle centre is smoothed toward its weighted neighbourhood mean, its neighbourhood covariance gives an
 * ellipsoid (flat along a free surface, round inside the bulk), and the ellipsoids are splatted into a dense
 * `(resolution + 1)^3` grid. `sample` reads that grid; values fall from `isoLevel` in empty
 * space through `0` at the surface, so the liquid is `< 0`.
 * The grid order and bounds match `extractMarchingCubesMesh` in `@aura3d/rendering`, which this package does not import.
 */

import type { PbfBounds } from "./PbfParticleFluids.js";

/** Options for {@link ParticleSurfaceField}. */
export interface ParticleSurfaceOptions {
  /** Grid cells on the longest axis, an integer in `[16, 96]` (default `48`). */
  readonly resolution?: number;
  /** Kernel radius `h` in world units. Builders default it to twice the particle spacing. */
  readonly smoothingRadius?: number;
  /** Normalised density of the surface, in `(0, 1]` (default `0.5`). */
  readonly isoLevel?: number;
  /** How far each centre moves toward its neighbourhood mean, in `[0, 1]` (default `0.9`). */
  readonly centerSmoothing?: number;
  /** Longest ellipsoid axis over the shortest, `>= 1` (default `4`; `1` gives spherical kernels). */
  readonly maxStretch?: number;
}

const MIN_RESOLUTION = 16;
const MAX_RESOLUTION = 96;
/** Neighbours (excluding the particle) needed before the covariance is trusted. */
const ANISOTROPY_MIN_NEIGHBORS = 12;
/** Kernel radius that sets the size of the fallback sphere for sparse particles, in units of `h`. */
const ISOLATED_RADIUS = 0.5;
/** Smallest fallback radius in grid cells: below it a lone droplet can fall between grid points and flicker as it moves. */
const ISOLATED_MIN_CELLS = 1.15;
/** Stored numbers per kernel: center xyz, G (6), weight, reach xyz. */
const KERNEL_STRIDE = 13;
/** Edge length in grid cells of the buckets that index the kernels for `evaluate`. */
const BUCKET_CELLS = 4;

function nextPowerOfTwo(n: number): number {
  let p = 64;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Reusable chained spatial hash with one cell per kernel radius. Entries carry their exact cell, so two cells that share a
 * bucket never count a particle twice. Walk a cell with `head[slot(cx, cy, cz)]`, `next` and a check against `cells`.
 * @internal Shared by the fluid surface and whitewater; not exported from the package.
 */
export class ParticleNeighborHash {
  head: Int32Array;
  next: Int32Array;
  /** Integer cell xyz per particle. */
  cells: Int32Array;
  private mask: number;

  constructor(private readonly cellSize: number, capacity: number) {
    const size = nextPowerOfTwo(capacity * 2);
    this.mask = size - 1;
    this.head = new Int32Array(size).fill(-1);
    this.next = new Int32Array(capacity);
    this.cells = new Int32Array(capacity * 3);
  }

  slot(cx: number, cy: number, cz: number): number {
    return (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & this.mask;
  }

  build(positions: Float32Array, count: number): void {
    if (count > this.next.length) {
      const capacity = Math.max(count, this.next.length * 2);
      const size = nextPowerOfTwo(capacity * 2);
      this.mask = size - 1;
      this.head = new Int32Array(size);
      this.next = new Int32Array(capacity);
      this.cells = new Int32Array(capacity * 3);
    }
    const { head, next, cells } = this;
    const inv = 1 / this.cellSize;
    head.fill(-1);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const cx = Math.floor(positions[o]! * inv), cy = Math.floor(positions[o + 1]! * inv), cz = Math.floor(positions[o + 2]! * inv);
      cells[o] = cx; cells[o + 1] = cy; cells[o + 2] = cz;
      const bucket = this.slot(cx, cy, cz);
      next[i] = head[bucket]!;
      head[bucket] = i;
    }
  }
}

function swapEigenPair(values: Float64Array, vectors: Float64Array, a: number, b: number): void {
  const value = values[a]!;
  values[a] = values[b]!;
  values[b] = value;
  for (let k = 0; k < 3; k++) {
    const component = vectors[a * 3 + k]!;
    vectors[a * 3 + k] = vectors[b * 3 + k]!;
    vectors[b * 3 + k] = component;
  }
}

/**
 * Eigen-decomposition of the symmetric 3x3 matrix `m` (row-major, destroyed) by cyclic Jacobi rotations. Eigenvalues go to
 * `values` in descending order, clamped to `>= 0`, and their unit eigenvectors to `vectors` as consecutive xyz triples.
 */
function symmetricEigen3(m: Float64Array, values: Float64Array, vectors: Float64Array): void {
  vectors.fill(0);
  vectors[0] = 1; vectors[4] = 1; vectors[8] = 1;
  for (let sweep = 0; sweep < 12; sweep++) {
    const off = Math.abs(m[1]!) + Math.abs(m[2]!) + Math.abs(m[5]!);
    const diagonal = Math.abs(m[0]!) + Math.abs(m[4]!) + Math.abs(m[8]!);
    if (off <= 1e-12 * diagonal) break;
    for (let pair = 0; pair < 3; pair++) {
      const p = pair === 2 ? 1 : 0;
      const q = pair === 0 ? 1 : 2;
      const apq = m[p * 3 + q]!;
      if (apq === 0) continue;
      const theta = (m[q * 3 + q]! - m[p * 3 + p]!) / (2 * apq);
      const t = (theta < 0 ? -1 : 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      const r = 3 - p - q;
      const arp = m[r * 3 + p]!, arq = m[r * 3 + q]!;
      m[p * 3 + p] = m[p * 3 + p]! - t * apq;
      m[q * 3 + q] = m[q * 3 + q]! + t * apq;
      m[p * 3 + q] = 0;
      m[q * 3 + p] = 0;
      m[r * 3 + p] = c * arp - s * arq;
      m[p * 3 + r] = m[r * 3 + p]!;
      m[r * 3 + q] = s * arp + c * arq;
      m[q * 3 + r] = m[r * 3 + q]!;
      for (let k = 0; k < 3; k++) {
        const vp = vectors[p * 3 + k]!, vq = vectors[q * 3 + k]!;
        vectors[p * 3 + k] = c * vp - s * vq;
        vectors[q * 3 + k] = s * vp + c * vq;
      }
    }
  }
  for (let k = 0; k < 3; k++) values[k] = Math.max(0, m[k * 4]!);
  if (values[0]! < values[1]!) swapEigenPair(values, vectors, 0, 1);
  if (values[1]! < values[2]!) swapEigenPair(values, vectors, 1, 2);
  if (values[0]! < values[1]!) swapEigenPair(values, vectors, 0, 1);
}

/**
 * A liquid surface as a scalar field over a fixed cube. Call {@link ParticleSurfaceField.update} with the particle
 * positions, then pass {@link ParticleSurfaceField.sample}, `resolution`, `bounds` and iso level `0` to
 * `extractMarchingCubesMesh`. The cube is fixed from the solver bounds at construction, so the surface does not shimmer
 * as the fluid moves. All buffers are reused; they only grow when more particles arrive than ever before.
 */
export class ParticleSurfaceField {
  /** Cube containing the solver bounds padded by one kernel radius and one grid cell. */
  readonly bounds: PbfBounds;
  /** Grid cells along each axis of the cube. */
  readonly resolution: number;
  readonly smoothingRadius: number;
  readonly isoLevel: number;
  readonly centerSmoothing: number;
  readonly maxStretch: number;
  /**
   * Grid values, x fastest then y then z: `isoLevel * (1 - cbrt(density / isoLevel))`. Density falls off as the cube of a
   * kernel's `1 - q^2`, so its cube root is close to linear in distance and interpolation finds the surface accurately.
   */
  readonly values: Float32Array;
  /** Trilinear field value at a world point; `< 0` inside the liquid, `isoLevel` outside the grid. */
  readonly sample: (x: number, y: number, z: number) => number;
  /** {@link ParticleSurfaceField.sample} in grid coordinates: `0` to `resolution` on each axis. */
  readonly sampleGrid: (gx: number, gy: number, gz: number) => number;
  /** Particles splatted as ellipsoids in the latest update. */
  anisotropicCount = 0;
  /** Particles splatted as fallback spheres (fewer than 12 neighbours) in the latest update. */
  isotropicCount = 0;

  /** World-space gradient of the field at the last {@link ParticleSurfaceField.evaluate}; points out of the liquid. */
  readonly gradient = new Float64Array(3);

  private kernels = new Float64Array(0);
  private kernelCount = 0;
  /** Chained lists of kernel offsets per bucket, built on the first `evaluate` after an update. */
  private readonly bucketHead: Int32Array;
  private bucketNext = new Int32Array(0);
  private bucketKernel = new Int32Array(0);
  private bucketsReady = false;
  private readonly bucketStride: number;
  private readonly cell: number;
  private readonly invCell: number;
  private readonly minX: number;
  private readonly minY: number;
  private readonly minZ: number;
  private readonly hash: ParticleNeighborHash;
  /** Offset xyz and weight of each neighbour of the particle being processed. */
  private neighbors = new Float64Array(256);
  private readonly covariance = new Float64Array(9);
  private readonly eigenValues = new Float64Array(3);
  private readonly eigenVectors = new Float64Array(9);

  constructor(bounds: PbfBounds, options: ParticleSurfaceOptions & { readonly smoothingRadius: number }) {
    const resolution = options.resolution ?? 48;
    if (!Number.isInteger(resolution) || resolution < MIN_RESOLUTION || resolution > MAX_RESOLUTION) {
      throw new RangeError(`ParticleSurfaceField: resolution must be an integer in [${MIN_RESOLUTION}, ${MAX_RESOLUTION}], got ${String(resolution)}.`);
    }
    const h = options.smoothingRadius;
    if (!Number.isFinite(h) || h <= 0) throw new RangeError("ParticleSurfaceField: smoothingRadius must be positive and finite.");
    const isoLevel = options.isoLevel ?? 0.5;
    if (!Number.isFinite(isoLevel) || isoLevel <= 0 || isoLevel > 1) throw new RangeError("ParticleSurfaceField: isoLevel must be in (0, 1].");
    const centerSmoothing = options.centerSmoothing ?? 0.9;
    if (!Number.isFinite(centerSmoothing) || centerSmoothing < 0 || centerSmoothing > 1) {
      throw new RangeError("ParticleSurfaceField: centerSmoothing must be in [0, 1].");
    }
    const maxStretch = options.maxStretch ?? 4;
    if (!Number.isFinite(maxStretch) || maxStretch < 1) throw new RangeError("ParticleSurfaceField: maxStretch must be finite and >= 1.");
    for (let a = 0; a < 3; a++) {
      if (!Number.isFinite(bounds.min[a]!) || !Number.isFinite(bounds.max[a]!) || bounds.min[a]! >= bounds.max[a]!) {
        throw new RangeError("ParticleSurfaceField: bounds must be finite with min < max on every axis.");
      }
    }
    this.resolution = resolution;
    this.smoothingRadius = h;
    this.isoLevel = isoLevel;
    this.centerSmoothing = centerSmoothing;
    this.maxStretch = maxStretch;

    const extent = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]);
    // Particles stay inside the bounds, so their surface stays within about h of them. The outermost grid layer is never
    // written (see `splat`), which closes the mesh even for a kernel stretched further than that.
    const cell = (extent + 2 * h) / (resolution - 2);
    const half = cell * resolution * 0.5;
    const cx = (bounds.min[0] + bounds.max[0]) * 0.5, cy = (bounds.min[1] + bounds.max[1]) * 0.5, cz = (bounds.min[2] + bounds.max[2]) * 0.5;
    this.bounds = Object.freeze({
      min: Object.freeze([cx - half, cy - half, cz - half] as const),
      max: Object.freeze([cx + half, cy + half, cz + half] as const)
    });
    this.hash = new ParticleNeighborHash(h, 1024);
    this.cell = cell;
    this.invCell = 1 / cell;
    this.minX = cx - half;
    this.minY = cy - half;
    this.minZ = cz - half;
    this.bucketStride = Math.ceil(resolution / BUCKET_CELLS);
    this.bucketHead = new Int32Array(this.bucketStride ** 3);
    const stride = resolution + 1;
    this.values = new Float32Array(stride * stride * stride).fill(isoLevel);

    const values = this.values, invCell = this.invCell, minX = this.minX, minY = this.minY, minZ = this.minZ;
    const res = resolution, plane = stride * stride;
    this.sampleGrid = (gx: number, gy: number, gz: number): number => {
      const jx = gx | 0, jy = gy | 0, jz = gz | 0;
      if (jx === gx && jy === gy && jz === gz && jx >= 0 && jy >= 0 && jz >= 0 && jx <= res && jy <= res && jz <= res) {
        return values[jz * plane + jy * stride + jx]!;
      }
      if (!(Number.isFinite(gx) && Number.isFinite(gy) && Number.isFinite(gz))) return isoLevel;
      const fx = gx < 0 ? 0 : gx > res ? res : gx, fy = gy < 0 ? 0 : gy > res ? res : gy, fz = gz < 0 ? 0 : gz > res ? res : gz;
      let ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
      if (ix >= res) ix = res - 1;
      if (iy >= res) iy = res - 1;
      if (iz >= res) iz = res - 1;
      const tx = fx - ix, ty = fy - iy, tz = fz - iz;
      const i000 = iz * plane + iy * stride + ix;
      const i010 = i000 + stride, i001 = i000 + plane, i011 = i001 + stride;
      const c00 = values[i000]! + (values[i000 + 1]! - values[i000]!) * tx;
      const c10 = values[i010]! + (values[i010 + 1]! - values[i010]!) * tx;
      const c01 = values[i001]! + (values[i001 + 1]! - values[i001]!) * tx;
      const c11 = values[i011]! + (values[i011 + 1]! - values[i011]!) * tx;
      const c0 = c00 + (c10 - c00) * ty;
      const c1 = c01 + (c11 - c01) * ty;
      return c0 + (c1 - c0) * tz;
    };
    const sampleGrid = this.sampleGrid;
    this.sample = (x, y, z) => sampleGrid((x - minX) * invCell, (y - minY) * invCell, (z - minZ) * invCell);
  }

  /** Rebuild the grid from the first `count` xyz positions. */
  update(positions: Float32Array, count: number): void {
    if (!Number.isInteger(count) || count < 0) throw new RangeError("ParticleSurfaceField.update: count must be a non-negative integer.");
    const n = Math.min(count, Math.floor(positions.length / 3));
    const values = this.values, isoLevel = this.isoLevel;
    this.anisotropicCount = 0;
    this.isotropicCount = 0;
    this.kernelCount = 0;
    this.bucketsReady = false;
    if (n === 0) { values.fill(isoLevel); return; }
    values.fill(0);
    if (this.kernels.length < n * KERNEL_STRIDE) this.kernels = new Float64Array(n * KERNEL_STRIDE);
    // The surface radius of a lone particle under the paper's fallback kernel (radius r, weight 8). The kernel used here has
    // the same surface but reaches one cell past it, so every grid edge that crosses the surface has both ends inside the
    // kernel. With a shorter reach the outer end reads "empty" at any distance and the vertex lands off the sphere.
    const loneRadius = Math.max(ISOLATED_RADIUS * this.smoothingRadius, ISOLATED_MIN_CELLS * this.cell) * Math.sqrt(1 - Math.cbrt(isoLevel * ISOLATED_RADIUS ** 3));
    const loneReach = loneRadius + 1.05 * this.cell;
    const loneWeight = isoLevel / (1 - (loneRadius / loneReach) ** 2) ** 3;
    const h = this.smoothingRadius, invH = 1 / h, h2 = h * h;
    const hash = this.hash;
    hash.build(positions, n);
    const { head, next, cells } = hash;
    const lambda = this.centerSmoothing, minAxisRatio = 1 / this.maxStretch;
    const m = this.covariance, eigenValues = this.eigenValues, eigenVectors = this.eigenVectors;
    let neighbors = this.neighbors;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const px = positions[o]!, py = positions[o + 1]!, pz = positions[o + 2]!;
      if (!(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz))) continue;
      const bx = cells[o]!, by = cells[o + 1]!, bz = cells[o + 2]!;

      // Weighted mean offset (w = 1 - (d/h)^3, self included) and the density ratio that shares volume between kernels.
      let mx = 0, my = 0, mz = 0, wSum = 0, densityRatio = 0, found = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const cx = bx + dx, cy = by + dy, cz = bz + dz;
        for (let j = head[hash.slot(cx, cy, cz)]!; j !== -1; j = next[j]!) {
          const oj = j * 3;
          if (cells[oj] !== cx || cells[oj + 1] !== cy || cells[oj + 2] !== cz) continue;
          const rx = positions[oj]! - px, ry = positions[oj + 1]! - py, rz = positions[oj + 2]! - pz;
          const d2 = rx * rx + ry * ry + rz * rz;
          if (d2 >= h2) continue;
          const q = Math.sqrt(d2) * invH;
          const w = 1 - q * q * q;
          mx += w * rx; my += w * ry; mz += w * rz;
          wSum += w;
          const u = 1 - q * q;
          densityRatio += u * u * u;
          const slot = found * 4;
          if (slot === neighbors.length) {
            neighbors = new Float64Array(slot * 2);
            neighbors.set(this.neighbors);
            this.neighbors = neighbors;
          }
          neighbors[slot] = rx; neighbors[slot + 1] = ry; neighbors[slot + 2] = rz; neighbors[slot + 3] = w;
          found++;
        }
      }
      // The particle is its own neighbour, so both sums are at least 1.
      const invW = 1 / wSum;
      const meanX = mx * invW, meanY = my * invW, meanZ = mz * invW;
      const centerX = px + lambda * meanX, centerY = py + lambda * meanY, centerZ = pz + lambda * meanZ;
      const volume = 1 / densityRatio;

      // Kernel: q = G (x - center), weight (1 - |q|^2)^3. G and its world-axis reach are filled below.
      let g00 = 0, g01 = 0, g02 = 0, g11 = 0, g12 = 0, g22 = 0, ex = 0, ey = 0, ez = 0, weight = 0;
      let anisotropic = false;
      if (found > ANISOTROPY_MIN_NEIGHBORS) {
        // Weighted covariance around the mean, in units of h.
        let c00 = 0, c01 = 0, c02 = 0, c11 = 0, c12 = 0, c22 = 0;
        for (let k = 0; k < found; k++) {
          const slot = k * 4, w = neighbors[slot + 3]!;
          const ux = (neighbors[slot]! - meanX) * invH, uy = (neighbors[slot + 1]! - meanY) * invH, uz = (neighbors[slot + 2]! - meanZ) * invH;
          c00 += w * ux * ux; c01 += w * ux * uy; c02 += w * ux * uz;
          c11 += w * uy * uy; c12 += w * uy * uz; c22 += w * uz * uz;
        }
        m[0] = c00 * invW; m[1] = c01 * invW; m[2] = c02 * invW;
        m[3] = m[1]!; m[4] = c11 * invW; m[5] = c12 * invW;
        m[6] = m[2]!; m[7] = m[5]!; m[8] = c22 * invW;
        symmetricEigen3(m, eigenValues, eigenVectors);
        const s0 = Math.sqrt(eigenValues[0]!);
        if (s0 > 1e-12) {
          const floor = s0 * minAxisRatio;
          const s1 = Math.max(Math.sqrt(eigenValues[1]!), floor);
          const s2 = Math.max(Math.sqrt(eigenValues[2]!), floor);
          // Normalise by the geometric mean: the ellipsoid keeps the volume of a sphere of radius h.
          const geometric = Math.cbrt(s0 * s1 * s2);
          const axes0 = (h * s0) / geometric, axes1 = (h * s1) / geometric, axes2 = (h * s2) / geometric;
          for (let k = 0; k < 3; k++) {
            const a = k === 0 ? axes0 : k === 1 ? axes1 : axes2;
            const vx = eigenVectors[k * 3]!, vy = eigenVectors[k * 3 + 1]!, vz = eigenVectors[k * 3 + 2]!;
            const inv = 1 / a, a2 = a * a;
            g00 += inv * vx * vx; g01 += inv * vx * vy; g02 += inv * vx * vz;
            g11 += inv * vy * vy; g12 += inv * vy * vz; g22 += inv * vz * vz;
            ex += a2 * vx * vx; ey += a2 * vy * vy; ez += a2 * vz * vz;
          }
          ex = Math.sqrt(ex); ey = Math.sqrt(ey); ez = Math.sqrt(ez);
          weight = volume;
          anisotropic = true;
        }
      }
      if (!anisotropic) {
        g00 = 1 / loneReach; g11 = g00; g22 = g00;
        ex = loneReach; ey = loneReach; ez = loneReach;
        weight = volume * loneWeight;
        this.isotropicCount++;
      } else {
        this.anisotropicCount++;
      }
      const kernels = this.kernels, k = this.kernelCount++ * KERNEL_STRIDE;
      kernels[k] = centerX; kernels[k + 1] = centerY; kernels[k + 2] = centerZ;
      kernels[k + 3] = g00; kernels[k + 4] = g01; kernels[k + 5] = g02; kernels[k + 6] = g11; kernels[k + 7] = g12; kernels[k + 8] = g22;
      kernels[k + 9] = weight; kernels[k + 10] = ex; kernels[k + 11] = ey; kernels[k + 12] = ez;
      this.splat(centerX, centerY, centerZ, g00, g01, g02, g11, g12, g22, ex, ey, ez, weight);
    }
    const invIso = 1 / isoLevel;
    for (let i = 0; i < values.length; i++) {
      const density = values[i]!;
      values[i] = density === 0 ? isoLevel : isoLevel * (1 - Math.cbrt(density * invIso));
    }
  }

  /**
   * The field at a world point from the kernels themselves, with no grid in between; also sets {@link gradient}, which is
   * zero where no kernel reaches. Slower than `sample`, for drops the grid is too coarse to shape.
   */
  evaluate(x: number, y: number, z: number): number {
    if (!this.bucketsReady) this.buildBuckets();
    const { kernels, gradient, isoLevel } = this;
    let density = 0, gx = 0, gy = 0, gz = 0;
    for (let entry = this.bucketHead[this.bucketAt(x, y, z)]!; entry !== -1; entry = this.bucketNext[entry]!) {
      const k = this.bucketKernel[entry]!;
      const rx = x - kernels[k]!, ry = y - kernels[k + 1]!, rz = z - kernels[k + 2]!;
      const g00 = kernels[k + 3]!, g01 = kernels[k + 4]!, g02 = kernels[k + 5]!, g11 = kernels[k + 6]!, g12 = kernels[k + 7]!, g22 = kernels[k + 8]!;
      const qx = g00 * rx + g01 * ry + g02 * rz, qy = g01 * rx + g11 * ry + g12 * rz, qz = g02 * rx + g12 * ry + g22 * rz;
      const q2 = qx * qx + qy * qy + qz * qz;
      if (q2 >= 1) continue;
      const u = 1 - q2, wu2 = kernels[k + 9]! * u * u;
      density += wu2 * u;
      gx += wu2 * (g00 * qx + g01 * qy + g02 * qz);
      gy += wu2 * (g01 * qx + g11 * qy + g12 * qz);
      gz += wu2 * (g02 * qx + g12 * qy + g22 * qz);
    }
    const root = Math.cbrt(density / isoLevel);
    // The density's gradient is -6 times the sums above, and the cube root contributes 1 / (3 root^2).
    const scale = density > 0 ? 2 / (root * root) : 0;
    gradient[0] = gx * scale; gradient[1] = gy * scale; gradient[2] = gz * scale;
    return isoLevel * (1 - root);
  }

  private bucketCoordinate(offset: number): number {
    return Math.min(this.bucketStride - 1, Math.max(0, Math.floor((offset * this.invCell) / BUCKET_CELLS)));
  }

  private bucketAt(x: number, y: number, z: number): number {
    return (this.bucketCoordinate(z - this.minZ) * this.bucketStride + this.bucketCoordinate(y - this.minY)) * this.bucketStride + this.bucketCoordinate(x - this.minX);
  }

  /** List every kernel in each bucket its bounding box touches. */
  private buildBuckets(): void {
    const { kernels, bucketHead: head, bucketStride: stride } = this;
    head.fill(-1);
    let entries = 0;
    for (let k = 0; k < this.kernelCount * KERNEL_STRIDE; k += KERNEL_STRIDE) {
      const cx = kernels[k]! - this.minX, cy = kernels[k + 1]! - this.minY, cz = kernels[k + 2]! - this.minZ;
      const ex = kernels[k + 10]!, ey = kernels[k + 11]!, ez = kernels[k + 12]!;
      const x0 = this.bucketCoordinate(cx - ex), x1 = this.bucketCoordinate(cx + ex);
      const y0 = this.bucketCoordinate(cy - ey), y1 = this.bucketCoordinate(cy + ey);
      const z0 = this.bucketCoordinate(cz - ez), z1 = this.bucketCoordinate(cz + ez);
      const needed = entries + (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
      if (needed > this.bucketNext.length) {
        const next = new Int32Array(Math.max(needed, this.bucketNext.length * 2, 1024)), offsets = new Int32Array(next.length);
        next.set(this.bucketNext);
        offsets.set(this.bucketKernel);
        this.bucketNext = next;
        this.bucketKernel = offsets;
      }
      for (let bz = z0; bz <= z1; bz++) for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) {
        const bucket = (bz * stride + by) * stride + bx;
        this.bucketKernel[entries] = k;
        this.bucketNext[entries] = head[bucket]!;
        head[bucket] = entries++;
      }
    }
    this.bucketsReady = true;
  }

  /** Add one kernel's density to the grid. */
  private splat(
    cx: number, cy: number, cz: number,
    g00: number, g01: number, g02: number, g11: number, g12: number, g22: number,
    ex: number, ey: number, ez: number, weight: number
  ): void {
    const res = this.resolution, stride = res + 1, plane = stride * stride, cell = this.cell, invCell = this.invCell;
    const x0 = Math.max(1, Math.ceil((cx - ex - this.minX) * invCell)), x1 = Math.min(res - 1, Math.floor((cx + ex - this.minX) * invCell));
    const y0 = Math.max(1, Math.ceil((cy - ey - this.minY) * invCell)), y1 = Math.min(res - 1, Math.floor((cy + ey - this.minY) * invCell));
    const z0 = Math.max(1, Math.ceil((cz - ez - this.minZ) * invCell)), z1 = Math.min(res - 1, Math.floor((cz + ez - this.minZ) * invCell));
    if (x0 > x1 || y0 > y1 || z0 > z1) return;
    const values = this.values;
    for (let z = z0; z <= z1; z++) {
      const rz = this.minZ + z * cell - cz;
      for (let y = y0; y <= y1; y++) {
        const ry = this.minY + y * cell - cy;
        // q = G r; the y and z terms are constant along the row.
        const qx0 = g01 * ry + g02 * rz, qy0 = g11 * ry + g12 * rz, qz0 = g12 * ry + g22 * rz;
        const row = z * plane + y * stride;
        for (let x = x0; x <= x1; x++) {
          const rx = this.minX + x * cell - cx;
          const qx = g00 * rx + qx0, qy = g01 * rx + qy0, qz = g02 * rx + qz0;
          const q2 = qx * qx + qy * qy + qz * qz;
          if (q2 >= 1) continue;
          const u = 1 - q2;
          values[row + x] = values[row + x]! + weight * u * u * u;
        }
      }
    }
  }
}
