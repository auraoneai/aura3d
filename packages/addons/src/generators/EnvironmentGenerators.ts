/**
 * Opt-in, bounded procedural environment meshes. Parts are ordinary
 * `AuraCustomGeometrySpec`s and can be passed to `geometry.custom` or
 * `instances.custom`; the caller chooses the material for each named part.
 * The terrain heightfield can alternatively be passed to `world.terrain`.
 * These functions allocate CPU buffers only; ownership transfers to the caller.
 */
import { scatterInArea } from "@aura3d/engine/scatter";
import type { AuraCustomGeometrySpec, AuraTerrainOptions } from "@aura3d/engine";

export type GeneratorVec3 = readonly [number, number, number];

export interface GeneratorBudget {
  readonly maxVertices?: number;
  readonly maxTriangles?: number;
  readonly maxInstances?: number;
}

export interface GeneratedMesh {
  readonly materialSlot: string;
  readonly geometry: AuraCustomGeometrySpec;
}

export interface GeneratedPlacement {
  readonly id?: string;
  readonly position: GeneratorVec3;
  readonly yaw: number;
  readonly scale: number;
  readonly kind: string;
}

export interface GeneratedEnvironment {
  /** Geometry is already in world space; supply one material per slot. */
  readonly parts: readonly GeneratedMesh[];
  /** Placement metadata, useful for picking or replacing generated objects with assets. */
  readonly placements: readonly GeneratedPlacement[];
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly bounds: { readonly min: GeneratorVec3; readonly max: GeneratorVec3 } | null;
  readonly disposed: boolean;
  /** Releases references owned by the result. Existing caller-held buffers remain valid. */
  dispose(): void;
}

export interface TerrainGeneratorOptions {
  readonly seed?: number;
  readonly columns?: number;
  readonly rows?: number;
  readonly size?: readonly [number, number];
  readonly origin?: GeneratorVec3;
  readonly height?: number;
  readonly frequency?: number;
  readonly octaves?: number;
  /** Closed-boundary thermal diffusion passes (0–64). */
  readonly erosionIterations?: number;
  readonly budget?: GeneratorBudget;
}

export interface GeneratedTerrain extends GeneratedEnvironment {
  /** Deterministic grid revision, including world mapping and erosion settings. */
  readonly gridVersion: string;
  /** Row-major complementary weights at the mesh vertices. Returned arrays are snapshots. */
  readonly materialMasks: { readonly grass: Float32Array; readonly rock: Float32Array };
  /** Gradient magnitude (rise/run), interpolated from the mesh normal samples. */
  sampleSlope(x: number, z: number): number;
  /** Triangle-interpolated world Y for objects rooted on the rendered mesh. */
  surfaceAt(x: number, z: number): number;
  /** A snapshot of the generated field for the existing `world.terrain` builder. */
  readonly terrainOptions: AuraTerrainOptions;
  /** Bilinear, border-clamped sample in world coordinates; throws after disposal. */
  heightAt(x: number, z: number): number;
}

export interface TreeGeneratorOptions {
  readonly seed?: number;
  readonly height?: number;
  readonly crownRadius?: number;
  readonly trunkRadius?: number;
  /** Recursive depth excluding the trunk. */
  readonly branchLevels?: number;
  readonly branchesPerLevel?: number;
  /** Initial angle from the parent axis in radians. */
  readonly branchAngle?: number;
  readonly angleFalloff?: number;
  readonly lengthFalloff?: number;
  /** Ratio of tip radius to base radius, also inherited by the next level. */
  readonly taper?: number;
  /** Local length per bark texture repeat, independent of crown and cap UVs. */
  readonly barkRepeatLength?: number;
  readonly crown?: boolean;
  readonly radialSegments?: number;
  readonly budget?: GeneratorBudget;
}

interface ForestSettings extends TreeGeneratorOptions {
  readonly count?: number;
  readonly min?: readonly [number, number];
  readonly max?: readonly [number, number];
  readonly minDistance?: number;
  readonly ground?: (x: number, z: number) => number;
  /** Use the generated mesh surface instead of a custom height callback. */
  readonly terrain?: GeneratedTerrain;
  readonly maxSlope?: number;
  /** Return false to exclude a road, footprint or other masked region. */
  readonly placementMask?: (x: number, z: number) => boolean;
}

export interface ForestGeneratorOptions extends ForestSettings {
  readonly lodDistance?: never;
}

export interface CityGeneratorOptions {
  /** Perturb interior roads independently of lot shapes. Omit for a regular grid. */
  readonly streetSeed?: number;
  /** Vary glazing sill and crown independently of building volumes. */
  readonly facadeSeed?: number;
  /** Subdivisions along each axis of every block. Default 1. */
  readonly lotsPerSide?: number;
  readonly seed?: number;
  readonly columns?: number;
  readonly rows?: number;
  readonly blockSize?: number;
  readonly roadWidth?: number;
  readonly minHeight?: number;
  readonly maxHeight?: number;
  readonly budget?: GeneratorBudget;
}

const streetKinds = ["lamp", "bench", "bollard", "planter", "trashcan", "hydrant", "sidewalk", "streetTree", "trafficLight"] as const;
export type StreetAssetKind = typeof streetKinds[number];
export interface StreetAssetGeneratorOptions {
  readonly seed?: number;
  readonly path: readonly GeneratorVec3[];
  readonly spacing?: number;
  readonly offset?: number;
  readonly sides?: "left" | "right" | "both";
  readonly kinds?: readonly StreetAssetKind[];
  readonly budget?: GeneratorBudget;
}

type MutableVec3 = [number, number, number];
type Transform = { readonly position: GeneratorVec3; readonly yaw: number; readonly scale: number };
const IDENTITY: Transform = { position: [0, 0, 0], yaw: 0, scale: 1 };
const LIMIT_VERTICES = 1_000_000;
const LIMIT_TRIANGLES = 2_000_000;
const LIMIT_INSTANCES = 10_000;
const LIMIT_DIMENSION = 100_000;
const TAU = Math.PI * 2;

function numberIn(value: number, name: string, min: number, max: number): number {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`${name} must be finite and in [${min}, ${max}].`);
  return value;
}
function integerIn(value: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`${name} must be an integer in [${min}, ${max}].`);
  return value;
}
function seedValue(seed: number | undefined): number {
  return integerIn(seed ?? 1, "seed", -0x80000000, 0xffffffff) >>> 0;
}
function point3(value: GeneratorVec3, name: string): GeneratorVec3 {
  if (!value || value.length !== 3) throw new RangeError(`${name} must contain three finite coordinates.`);
  return [numberIn(value[0], `${name}.x`, -LIMIT_DIMENSION, LIMIT_DIMENSION), numberIn(value[1], `${name}.y`, -LIMIT_DIMENSION, LIMIT_DIMENSION), numberIn(value[2], `${name}.z`, -LIMIT_DIMENSION, LIMIT_DIMENSION)];
}
function point2(value: readonly [number, number], name: string): readonly [number, number] {
  if (!value || value.length !== 2) throw new RangeError(`${name} must contain two finite coordinates.`);
  return [numberIn(value[0], `${name}.x`, -LIMIT_DIMENSION, LIMIT_DIMENSION), numberIn(value[1], `${name}.z`, -LIMIT_DIMENSION, LIMIT_DIMENSION)];
}

class ResourceBudget {
  readonly maxVertices: number;
  readonly maxTriangles: number;
  readonly maxInstances: number;
  vertices = 0;
  triangles = 0;
  constructor(input: GeneratorBudget = {}) {
    this.maxVertices = integerIn(input.maxVertices ?? 200_000, "maxVertices", 0, LIMIT_VERTICES);
    this.maxTriangles = integerIn(input.maxTriangles ?? 300_000, "maxTriangles", 0, LIMIT_TRIANGLES);
    this.maxInstances = integerIn(input.maxInstances ?? 1_000, "maxInstances", 0, LIMIT_INSTANCES);
  }
  claim(vertices: number, triangles: number): void {
    if (this.vertices + vertices > this.maxVertices || this.triangles + triangles > this.maxTriangles) {
      throw new RangeError(`Generator geometry budget exceeded (${this.vertices + vertices} vertices, ${this.triangles + triangles} triangles).`);
    }
    this.vertices += vertices;
    this.triangles += triangles;
  }
  instances(count: number): void {
    if (count > this.maxInstances) throw new RangeError(`Generator instance budget exceeded (${count} > ${this.maxInstances}).`);
  }
}

function add(a: GeneratorVec3, b: GeneratorVec3): MutableVec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function mul(a: GeneratorVec3, factor: number): MutableVec3 { return [a[0] * factor, a[1] * factor, a[2] * factor]; }
function cross(a: GeneratorVec3, b: GeneratorVec3): MutableVec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a: GeneratorVec3, b: GeneratorVec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function unit(a: GeneratorVec3): MutableVec3 {
  const length = Math.hypot(...a);
  if (!(length > 1e-10)) throw new RangeError("Cannot construct geometry from a zero-length direction.");
  return [a[0] / length, a[1] / length, a[2] / length];
}
function rotate(a: GeneratorVec3, yaw: number): MutableVec3 {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [c * a[0] + s * a[2], a[1], -s * a[0] + c * a[2]];
}
function randomStream(seed: number): () => number {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}

class MeshWriter {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  constructor(readonly budget: ResourceBudget) {}
  get count(): number { return this.positions.length / 3; }
  vertex(position: GeneratorVec3, normal: GeneratorVec3, u: number, v: number, transform: Transform): number {
    const p = add(transform.position, mul(rotate(position, transform.yaw), transform.scale));
    if (p.some((component) => !Number.isFinite(component) || Math.abs(component) > LIMIT_DIMENSION * 10)) throw new RangeError("Generated position exceeds the supported coordinate range.");
    const n = rotate(normal, transform.yaw);
    const index = this.count;
    this.positions.push(...p);
    this.normals.push(...n);
    this.uvs.push(u, v);
    return index;
  }
  triangle(a: number, b: number, c: number): void { this.indices.push(a, b, c); }
  finish(slot: string): GeneratedMesh | null {
    if (this.count === 0) return null;
    const positions = new Float32Array(this.positions);
    let min: MutableVec3 = [Infinity, Infinity, Infinity], max: MutableVec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = positions[i + axis]!;
        min[axis] = Math.min(min[axis]!, value);
        max[axis] = Math.max(max[axis]!, value);
      }
    }
    return {
      materialSlot: slot,
      geometry: {
        kind: "aura-custom-geometry",
        positions, normals: new Float32Array(this.normals), uvs: new Float32Array(this.uvs),
        indices: this.count <= 65535 ? new Uint16Array(this.indices) : new Uint32Array(this.indices),
        bounds: { min, max }
      }
    };
  }
}

class EnvironmentWriter {
  private readonly writers = new Map<string, MeshWriter>();
  readonly placements: GeneratedPlacement[] = [];
  constructor(readonly budget: ResourceBudget) {}
  part(slot: string): MeshWriter {
    let writer = this.writers.get(slot);
    if (!writer) { writer = new MeshWriter(this.budget); this.writers.set(slot, writer); }
    return writer;
  }
  result(onDispose?: () => void): GeneratedEnvironment {
    const parts = [...this.writers.entries()].map(([slot, writer]) => writer.finish(slot)).filter((part): part is GeneratedMesh => part !== null);
    let currentParts: readonly GeneratedMesh[] = parts;
    let currentPlacements: readonly GeneratedPlacement[] = [...this.placements];
    let disposed = false;
    let bounds: { min: GeneratorVec3; max: GeneratorVec3 } | null = null;
    for (const part of parts) {
      const b = part.geometry.bounds!;
      bounds = bounds === null ? { min: b.min, max: b.max } : {
        min: [Math.min(bounds.min[0], b.min[0]), Math.min(bounds.min[1], b.min[1]), Math.min(bounds.min[2], b.min[2])],
        max: [Math.max(bounds.max[0], b.max[0]), Math.max(bounds.max[1], b.max[1]), Math.max(bounds.max[2], b.max[2])]
      };
    }
    const vertexCount = this.budget.vertices, triangleCount = this.budget.triangles;
    return {
      get parts() { return currentParts; }, get placements() { return currentPlacements; },
      get vertexCount() { return disposed ? 0 : vertexCount; }, get triangleCount() { return disposed ? 0 : triangleCount; },
      get bounds() { return disposed ? null : bounds; }, get disposed() { return disposed; },
      dispose() { if (!disposed) { disposed = true; currentParts = []; currentPlacements = []; bounds = null; onDispose?.(); } }
    };
  }
}

function box(w: MeshWriter, center: GeneratorVec3, size: GeneratorVec3, transform: Transform): void {
  w.budget.claim(24, 12);
  const [x, y, z] = center, [a, b, c] = mul(size, 0.5);
  const faces: readonly { readonly n: GeneratorVec3; readonly p: readonly GeneratorVec3[] }[] = [
    { n: [1, 0, 0], p: [[x+a,y-b,z-c],[x+a,y+b,z-c],[x+a,y+b,z+c],[x+a,y-b,z+c]] },
    { n: [-1, 0, 0], p: [[x-a,y-b,z+c],[x-a,y+b,z+c],[x-a,y+b,z-c],[x-a,y-b,z-c]] },
    { n: [0, 1, 0], p: [[x-a,y+b,z-c],[x-a,y+b,z+c],[x+a,y+b,z+c],[x+a,y+b,z-c]] },
    { n: [0, -1, 0], p: [[x-a,y-b,z+c],[x-a,y-b,z-c],[x+a,y-b,z-c],[x+a,y-b,z+c]] },
    { n: [0, 0, 1], p: [[x+a,y-b,z+c],[x+a,y+b,z+c],[x-a,y+b,z+c],[x-a,y-b,z+c]] },
    { n: [0, 0, -1], p: [[x-a,y-b,z-c],[x-a,y+b,z-c],[x+a,y+b,z-c],[x+a,y-b,z-c]] }
  ];
  for (const face of faces) {
    const base = w.count;
    face.p.forEach((p, i) => w.vertex(p, face.n, i === 2 || i === 3 ? 1 : 0, i === 1 || i === 2 ? 1 : 0, transform));
    w.triangle(base, base + 1, base + 2); w.triangle(base, base + 2, base + 3);
  }
}

/** Tapered, capped branch with smooth side normals and separately normaled caps. */
function branch(w: MeshWriter, start: GeneratorVec3, end: GeneratorVec3, r0: number, r1: number, segments: number, transform: Transform, barkRepeatLength?: number): void {
  const direction: GeneratorVec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  const length = Math.hypot(...direction), axis = unit(direction);
  const right = unit(cross(Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], axis));
  const up = cross(axis, right);
  w.budget.claim((segments + 1) * 2 + (segments + 2) * 2, segments * 4);
  const side = w.count;
  for (let i = 0; i <= segments; i += 1) {
    const theta = i / segments * TAU;
    const radial = add(mul(right, Math.cos(theta)), mul(up, Math.sin(theta)));
    const normal = unit(add(radial, mul(axis, (r0 - r1) / length)));
    w.vertex(add(start, mul(radial, r0)), normal, i / segments, 0, transform);
    w.vertex(add(end, mul(radial, r1)), normal, i / segments, barkRepeatLength ? length / barkRepeatLength : 1, transform);
  }
  for (let i = 0; i < segments; i += 1) {
    const k = side + i * 2;
    w.triangle(k, k + 2, k + 3); w.triangle(k, k + 3, k + 1);
  }
  for (const top of [false, true]) {
    const center = top ? end : start, radius = top ? r1 : r0, normal = mul(axis, top ? 1 : -1), base = w.count;
    w.vertex(center, normal, 0.5, 0.5, transform);
    for (let i = 0; i <= segments; i += 1) {
      const theta = i / segments * TAU, cosine = Math.cos(theta), sine = Math.sin(theta);
      w.vertex(add(center, mul(add(mul(right, cosine), mul(up, sine)), radius)), normal, 0.5 + cosine * 0.5, 0.5 + sine * 0.5, transform);
    }
    for (let i = 0; i < segments; i += 1) {
      if (top) w.triangle(base, base + i + 1, base + i + 2);
      else w.triangle(base, base + i + 2, base + i + 1);
    }
  }
}

/** A faceted, ellipsoidal leaf cluster with independent flat normals. */
function foliage(w: MeshWriter, center: GeneratorVec3, size: GeneratorVec3, transform: Transform): void {
  const p: GeneratorVec3[] = [
    [center[0], center[1] + size[1], center[2]], [center[0], center[1] - size[1], center[2]],
    [center[0] + size[0], center[1], center[2]], [center[0], center[1], center[2] + size[2]],
    [center[0] - size[0], center[1], center[2]], [center[0], center[1], center[2] - size[2]]
  ];
  w.budget.claim(24, 8);
  for (let i = 0; i < 4; i += 1) for (const apex of [0, 1]) {
    const a = p[apex]!, b = p[2 + i]!, c = p[2 + ((i + 1) % 4)]!;
    let normal = unit(cross([b[0]-a[0], b[1]-a[1], b[2]-a[2]], [c[0]-a[0], c[1]-a[1], c[2]-a[2]]));
    const centroid: GeneratorVec3 = [(a[0]+b[0]+c[0])/3-center[0], (a[1]+b[1]+c[1])/3-center[1], (a[2]+b[2]+c[2])/3-center[2]];
    const flip = dot(normal, centroid) < 0;
    if (flip) normal = mul(normal, -1);
    const base = w.count;
    w.vertex(a, normal, 0.5, 1, transform); w.vertex(b, normal, 0, 0, transform); w.vertex(c, normal, 1, 0, transform);
    if (flip) w.triangle(base, base + 2, base + 1); else w.triangle(base, base + 1, base + 2);
  }
}

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 0x1f123bb5) ^ Math.imul(y, 0x5f356495) ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * sx) * (1 - sz) + (c + (d - c) * sx) * sz;
}

/** Transfer each interior edge once. Equal opposite flux, with no exterior sinks. */
function erodeGrid(grid: Float32Array, columns: number, rows: number, iterations: number): void {
  if (!iterations) return;
  const current = new Float64Array(grid), delta = new Float64Array(grid.length);
  function transfer(a: number, b: number): void {
    const flux = (current[a]! - current[b]!) / 8;
    delta[a] = delta[a]! - flux;
    delta[b] = delta[b]! + flux;
  }
  for (let pass = 0; pass < iterations; pass++) {
    delta.fill(0);
    for (let z = 0; z < rows; z++) for (let x = 0; x < columns; x++) {
      const i = z * columns + x;
      if (x + 1 < columns) transfer(i, i + 1);
      if (z + 1 < rows) transfer(i, i + columns);
    }
    for (let i = 0; i < current.length; i++) current[i] = current[i]! + delta[i]!;
  }
  grid.set(current);
}

/** Generate a grid mesh and the same height array accepted by `world.terrain`. */
export function generateTerrain(options: TerrainGeneratorOptions = {}): GeneratedTerrain {
  const seed = seedValue(options.seed);
  const columns = integerIn(options.columns ?? 48, "columns", 2, 1024), rows = integerIn(options.rows ?? 48, "rows", 2, 1024);
  const size = point2(options.size ?? [40, 40], "size");
  numberIn(size[0], "size.x", 0.001, LIMIT_DIMENSION); numberIn(size[1], "size.z", 0.001, LIMIT_DIMENSION);
  const origin = point3(options.origin ?? [-size[0] / 2, 0, -size[1] / 2], "origin");
  const amplitude = numberIn(options.height ?? 6, "height", 0, LIMIT_DIMENSION);
  const frequency = numberIn(options.frequency ?? 3, "frequency", 0.001, 128);
  const octaves = integerIn(options.octaves ?? 4, "octaves", 1, 8);
  const budget = new ResourceBudget(options.budget), writer = new EnvironmentWriter(budget), mesh = writer.part("terrain");
  budget.claim(columns * rows, (columns - 1) * (rows - 1) * 2);
  let heights: Float32Array | null = new Float32Array(columns * rows);
  for (let z = 0; z < rows; z += 1) for (let x = 0; x < columns; x += 1) {
    let weight = 1, totalWeight = 0, sum = 0, scale = frequency;
    for (let octave = 0; octave < octaves; octave += 1) {
      sum += noise(x / (columns - 1) * scale, z / (rows - 1) * scale, (seed + Math.imul(octave, 0x9e3779b9)) >>> 0) * weight;
      totalWeight += weight; weight *= 0.5; scale *= 2;
    }
    heights[z * columns + x] = (sum / totalWeight - 0.5) * amplitude;
  }
  const iterations = integerIn(options.erosionIterations ?? 0, "erosionIterations", 0, 64);
  const gridVersion = ["terrain-v1", seed, columns, rows, ...size, ...origin, amplitude, frequency, octaves, iterations].join("/");
  const grid = heights;
  erodeGrid(grid, columns, rows, iterations);
  let slopes: Float32Array | null = new Float32Array(grid.length);
  const sx = size[0] / (columns - 1), sz = size[1] / (rows - 1);
  for (let z = 0; z < rows; z += 1) for (let x = 0; x < columns; x += 1) {
    const left = Math.max(0, x - 1), right = Math.min(columns - 1, x + 1), down = Math.max(0, z - 1), up = Math.min(rows - 1, z + 1);
    const dx = (grid[z * columns + right]! - grid[z * columns + left]!) / ((right - left) * sx);
    const dz = (grid[up * columns + x]! - grid[down * columns + x]!) / ((up - down) * sz);
    slopes[z * columns + x] = Math.hypot(dx, dz);
    mesh.vertex([origin[0] + x * sx, origin[1] + grid[z * columns + x]!, origin[2] + z * sz], unit([-dx, 1, -dz]), x / (columns - 1), z / (rows - 1), IDENTITY);
  }
  for (let z = 0; z < rows - 1; z += 1) for (let x = 0; x < columns - 1; x += 1) {
    const a = z * columns + x, b = a + 1, c = a + columns, d = c + 1;
    mesh.triangle(a, c, b); mesh.triangle(b, c, d);
  }
  const result = writer.result(() => { heights = slopes = null; });
  function getGrid(): Float32Array {
    if (!heights) throw new Error("Generated terrain is disposed.");
    return heights;
  }
  function sample(values: Float32Array, x: number, z: number, triangles = false): number {
    numberIn(x, "x", -LIMIT_DIMENSION * 10, LIMIT_DIMENSION * 10); numberIn(z, "z", -LIMIT_DIMENSION * 10, LIMIT_DIMENSION * 10);
    const px = Math.max(0, Math.min(columns - 1, (x - origin[0]) / size[0] * (columns - 1))), pz = Math.max(0, Math.min(rows - 1, (z - origin[2]) / size[1] * (rows - 1)));
    const x0 = Math.floor(px), z0 = Math.floor(pz), x1 = Math.min(columns - 1, x0 + 1), z1 = Math.min(rows - 1, z0 + 1), fx = px - x0, fz = pz - z0;
    const h00 = values[z0 * columns + x0]!, h10 = values[z0 * columns + x1]!, h01 = values[z1 * columns + x0]!, h11 = values[z1 * columns + x1]!;
    if (triangles) return fx + fz <= 1
      ? h00 + (h10 - h00) * fx + (h01 - h00) * fz
      : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
    return (h00 + (h10 - h00) * fx) * (1 - fz) + (h01 + (h11 - h01) * fx) * fz;
  }
  return {
    get parts() { return result.parts; }, get placements() { return result.placements; },
    get vertexCount() { return result.vertexCount; }, get triangleCount() { return result.triangleCount; },
    get bounds() { return result.bounds; }, get disposed() { return result.disposed; },
    get terrainOptions(): AuraTerrainOptions {
      return { height: { kind: "array", columns, rows, heights: new Float32Array(getGrid()) }, size, origin, layers: [{ name: "terrain" }] };
    },
    gridVersion,
    get materialMasks() {
      if (!slopes) throw new Error("Generated terrain is disposed.");
      // A 45-degree slope is entirely rock.
      const rock = slopes.map(slope => Math.min(1, slope));
      return { rock, grass: rock.map(weight => 1 - weight) };
    },
    sampleSlope(x, z) {
      if (!slopes) throw new Error("Generated terrain is disposed.");
      return sample(slopes, x, z);
    },
    heightAt(x, z) { return origin[1] + sample(getGrid(), x, z); },
    surfaceAt(x, z) { return origin[1] + sample(getGrid(), x, z, true); },
    dispose() { result.dispose(); }
  };
}

type TreeSettings = Required<Omit<TreeGeneratorOptions, "seed" | "budget">>;
function treeSettings(options: TreeGeneratorOptions): TreeSettings {
  return {
    height: numberIn(options.height ?? 6, "height", 0.01, 10_000),
    crownRadius: numberIn(options.crownRadius ?? 1.7, "crownRadius", 0.001, 10_000),
    trunkRadius: numberIn(options.trunkRadius ?? 0.22, "trunkRadius", 0.001, 1_000),
    branchLevels: integerIn(options.branchLevels ?? 3, "branchLevels", 1, 8),
    radialSegments: integerIn(options.radialSegments ?? 6, "radialSegments", 3, 24),
    branchesPerLevel: integerIn(options.branchesPerLevel ?? 3, "branchesPerLevel", 1, 6),
    branchAngle: numberIn(options.branchAngle ?? 1, "branchAngle", 0.01, Math.PI / 2),
    angleFalloff: numberIn(options.angleFalloff ?? 0.6, "angleFalloff", 0.1, 1),
    lengthFalloff: numberIn(options.lengthFalloff ?? 0.65, "lengthFalloff", 0.25, 1),
    taper: numberIn(options.taper ?? 0.55, "taper", 0.25, 1),
    barkRepeatLength: numberIn(options.barkRepeatLength ?? 1, "barkRepeatLength", 0.001, LIMIT_DIMENSION),
    crown: options.crown ?? true
  };
}
function emitTree(writer: EnvironmentWriter, settings: TreeSettings, seed: number, transform: Transform): void {
  const { height, crownRadius, trunkRadius, branchLevels, radialSegments, branchesPerLevel, taper } = settings;
  const wood = writer.part("wood"), random = randomStream(seed);
  const trunkTip: GeneratorVec3 = [0, height * 0.86, 0];
  branch(wood, [0, 0, 0], trunkTip, trunkRadius, trunkRadius * taper, radialSegments, transform, settings.barkRepeatLength);

  function children(root: GeneratorVec3, axis: GeneratorVec3, depth: number, angle: number, length: number, radius: number): void {
    const right = unit(cross(Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], axis));
    const up = cross(axis, right), phase = random() * TAU;
    for (let i = 0; i < branchesPerLevel; i++) {
      const azimuth = phase + i * TAU / branchesPerLevel;
      const radial = add(mul(right, Math.cos(azimuth)), mul(up, Math.sin(azimuth)));
      const direction = add(mul(axis, Math.cos(angle)), mul(radial, Math.sin(angle)));
      const start = depth === 1 ? mul(trunkTip, 0.46 + 0.4 * i / branchesPerLevel) : root;
      const tip = add(start, mul(direction, length));
      // branch() splits the bark seam and gives both end caps independent UV islands.
      branch(wood, start, tip, radius, radius * taper, radialSegments, transform, settings.barkRepeatLength);
      if (depth < branchLevels) {
        children(tip, direction, depth + 1, angle * settings.angleFalloff, length * settings.lengthFalloff, radius * taper);
      } else if (settings.crown) {
        const r = crownRadius * 0.42;
        foliage(writer.part("foliage"), tip, [r, r * 0.75, r], transform);
      }
    }
  }
  children(trunkTip, [0, 1, 0], 1, settings.branchAngle, crownRadius * 0.7, trunkRadius * taper);
  if (settings.crown) foliage(writer.part("foliage"), trunkTip, [crownRadius * 0.55, crownRadius * 0.65, crownRadius * 0.55], transform);
}

/** Generate a branching tree with independently materialable wood and foliage. */
export function generateTree(options: TreeGeneratorOptions = {}): GeneratedEnvironment {
  const seed = seedValue(options.seed), settings = treeSettings(options), budget = new ResourceBudget(options.budget);
  budget.instances(1);
  const writer = new EnvironmentWriter(budget);
  emitTree(writer, settings, seed, IDENTITY);
  writer.placements.push({ position: [0, 0, 0], yaw: 0, scale: 1, kind: "tree" });
  return writer.result();
}

export interface ForestLodOptions extends ForestSettings {
  /** Enable shared prototypes. Distance to each tree base in world units. */
  readonly lodDistance: number;
  /** Matrix payload budget for this forest tile, including both bark and canopy draws. */
  readonly maxInstanceBytes?: number;
}

export interface ForestTransform {
  readonly id: string;
  readonly position: GeneratorVec3;
  readonly rotation: GeneratorVec3;
  readonly scale: GeneratorVec3;
}

export interface ForestBatch extends GeneratedMesh {
  readonly lod: "fixed" | "near" | "far";
  /** Pass these directly to instances.custom. The id tracks each transform across batches. */
  readonly transforms: readonly ForestTransform[];
}

export interface InstancedForest {
  readonly placements: readonly GeneratedPlacement[];
  readonly gridVersion: string | undefined;
  readonly instanceBytes: number;
  readonly prototypeVertexCount: number;
  readonly disposed: boolean;
  /** One persistent trunk batch, and at most two foliage batches. */
  batchesForCamera(cameraPosition: GeneratorVec3): readonly ForestBatch[];
  dispose(): void;
}

function makeForestTile(writer: EnvironmentWriter, settings: TreeSettings, seed: number, distance: number,
  maxBytes: number, gridVersion: string | undefined): InstancedForest {
  const bytes = writer.placements.length * 16 * Float32Array.BYTES_PER_ELEMENT * (settings.crown ? 2 : 1);
  if (bytes > maxBytes) throw new RangeError("Forest instance byte budget exceeded.");
  if (writer.placements.length) {
    emitTree(writer, settings, seed, IDENTITY);
    if (settings.crown) {
      const { crownRadius: r, height: h } = settings;
      foliage(writer.part("far"), [0, h * 0.7, 0], [r * 1.35, h * 0.3 + r * 0.4, r * 1.35], IDENTITY);
    }
  }
  let transforms: ForestTransform[] = writer.placements.map(({ id, position, yaw, scale }) =>
    ({ id: id!, position, rotation: [0, yaw, 0], scale: [scale, scale, scale] }));
  let wood: ForestBatch | undefined;
  const result = writer.result(() => { wood = undefined; transforms = []; });
  if (result.parts[0]) wood = { ...result.parts[0], lod: "fixed", transforms };
  return {
    get placements() { return result.placements; },
    gridVersion,
    get instanceBytes() { return result.disposed ? 0 : bytes; },
    get prototypeVertexCount() { return result.vertexCount; },
    get disposed() { return result.disposed; },
    batchesForCamera(cameraPosition) {
      if (result.disposed) throw new Error("Generated forest is disposed.");
      const [x, y, z] = point3(cameraPosition, "cameraPosition");
      if (!wood) return [];
      const batches = [wood];
      if (result.parts.length === 1) return batches;
      const near: ForestTransform[] = [], far: ForestTransform[] = [];
      for (const transform of transforms) {
        const [px, py, pz] = transform.position;
        const d2 = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
        (d2 <= distance * distance ? near : far).push(transform);
      }
      if (near.length) batches.push({ ...result.parts[1]!, lod: "near", transforms: near });
      if (far.length) batches.push({ materialSlot: "foliage", geometry: result.parts[2]!.geometry, lod: "far", transforms: far });
      return batches;
    },
    dispose() { result.dispose(); }
  };
}

/** Seeded placement uses Aura3D's scatter planner; dense spacing can admit fewer than count.
 * Supply lodDistance for instanced camera batches or omit it for legacy world-space meshes. */
export function generateForest(options: ForestLodOptions): InstancedForest;
export function generateForest(options?: ForestGeneratorOptions): GeneratedEnvironment;
export function generateForest(options: ForestGeneratorOptions | ForestLodOptions = {}): GeneratedEnvironment | InstancedForest {
  const seed = seedValue(options.seed), settings = treeSettings(options), budget = new ResourceBudget(options.budget);
  const count = integerIn(options.count ?? 20, "count", 0, LIMIT_INSTANCES);
  budget.instances(count);
  const terrain = options.terrain;
  if (terrain?.disposed) throw new Error("Generated terrain is disposed.");
  if (terrain && options.ground) throw new Error("Choose either terrain or ground.");
  const bounds = terrain?.bounds;
  const min = point2(options.min ?? (bounds ? [bounds.min[0], bounds.min[2]] : [-20, -20]), "min");
  const max = point2(options.max ?? (bounds ? [bounds.max[0], bounds.max[2]] : [20, 20]), "max");
  if (min[0] >= max[0] || min[1] >= max[1]) throw new RangeError("Forest bounds must have strictly increasing coordinates.");
  const minDistance = numberIn(options.minDistance ?? 0, "minDistance", 0, LIMIT_DIMENSION);
  if (options.ground !== undefined && typeof options.ground !== "function") throw new TypeError("ground must be a function.");
  const ground = terrain?.surfaceAt ?? options.ground;
  const slope = options.maxSlope === undefined ? undefined : numberIn(options.maxSlope, "maxSlope", 0, Number.MAX_VALUE);
  if (slope !== undefined && !ground) throw new Error("maxSlope requires terrain or ground.");
  const points = scatterInArea({
    area: { kind: "rect", min, max }, count, seed, minDistance, scale: [0.8, 1.2],
    ...(ground ? { ground: (x: number, z: number) => numberIn(ground(x, z), "ground height", -LIMIT_DIMENSION, LIMIT_DIMENSION) } : {}),
    ...(!terrain && slope !== undefined ? { maxSlope: slope } : {}),
    accept({ position: [x, , z] }) {
      if (bounds && (x < bounds.min[0] || x > bounds.max[0] || z < bounds.min[2] || z > bounds.max[2])) return false;
      if (terrain && slope !== undefined && terrain.sampleSlope(x, z) > slope) return false;
      return options.placementMask?.(x, z) ?? true;
    }
  });
  const writer = new EnvironmentWriter(budget);
  points.forEach((point, index) => {
    const position = point3(point.position, "forest placement");
    const id = `tree/${seed}/${min.join(",")}/${max.join(",")}/${index}`;
    writer.placements.push({ id, position, yaw: point.yaw, scale: point.scale, kind: "tree" });
  });
  if (options.lodDistance !== undefined) {
    const distance = numberIn(options.lodDistance, "lodDistance", 0, LIMIT_DIMENSION);
    const maxBytes = integerIn(options.maxInstanceBytes ?? 128 * LIMIT_INSTANCES, "maxInstanceBytes", 0, 128 * LIMIT_INSTANCES);
    return makeForestTile(writer, settings, seed, distance, maxBytes, terrain?.gridVersion);
  }
  writer.placements.forEach((placement, index) => {
    emitTree(writer, settings, (seed + Math.imul(index + 1, 0x9e3779b9)) >>> 0, placement);
  });
  return writer.result();
}

export interface CityBoxTransform {
  readonly position: GeneratorVec3;
  readonly scale: GeneratorVec3;
}

export interface CityLot extends GeneratedPlacement {
  readonly id: string;
  readonly kind: "building";
  /** Lot extent on the pavement in X and Z. */
  readonly min: readonly [number, number];
  readonly max: readonly [number, number];
  /** Centered unit-box transforms, suitable for instances.box({ transforms }). */
  readonly building: CityBoxTransform;
  readonly glazing: CityBoxTransform;
}

export interface GeneratedCity extends GeneratedEnvironment {
  readonly placements: readonly CityLot[];
}

// A road starts at each entry. Only interior roads move, preserving total
// dimensions, minimum block clearance and the requested road width.
function streetStarts(count: number, block: number, road: number, span: number, random?: () => number): number[] {
  return Array.from({ length: count + 1 }, (_, index) => {
    const shift = random && index > 0 && index < count ? (random() - 0.5) * block * 0.4 : 0;
    return -span / 2 + index * (block + road) + shift;
  });
}

function cityPlan(options: CityGeneratorOptions) {
  const seed = seedValue(options.seed);
  const street = options.streetSeed === undefined ? undefined : randomStream(seedValue(options.streetSeed));
  const facadeSeed = seedValue(options.facadeSeed ?? (seed ^ 0x51ed270b));
  const columns = integerIn(options.columns ?? 4, "columns", 1, 100), rows = integerIn(options.rows ?? 4, "rows", 1, 100);
  const divisions = integerIn(options.lotsPerSide ?? 1, "lotsPerSide", 1, 100);
  const block = numberIn(options.blockSize ?? 20, "blockSize", 0.1, 10_000), road = numberIn(options.roadWidth ?? 6, "roadWidth", 0.1, 10_000);
  const minHeight = numberIn(options.minHeight ?? 5, "minHeight", 0.1, 10_000), maxHeight = numberIn(options.maxHeight ?? 30, "maxHeight", minHeight, 10_000);
  const width = columns * block + (columns + 1) * road, depth = rows * block + (rows + 1) * road;
  numberIn(width, "city width", 0.1, LIMIT_DIMENSION); numberIn(depth, "city depth", 0.1, LIMIT_DIMENSION);
  const budget = new ResourceBudget(options.budget);
  budget.instances(columns * rows * divisions * divisions);
  const xs = streetStarts(columns, block, road, width, street);
  const zs = streetStarts(rows, block, road, depth, street);
  const lots: CityLot[] = [];
  for (let z = 0; z < rows; z++) for (let x = 0; x < columns; x++) {
    const dx = (xs[x + 1]! - xs[x]! - road) / divisions;
    const dz = (zs[z + 1]! - zs[z]! - road) / divisions;
    for (let j = 0; j < divisions; j++) for (let i = 0; i < divisions; i++) {
      // Key streams by address so adding lots in one block cannot advance another.
      const key = Math.imul(((z * 100 + x) * 100 + j) * 100 + i + 1, 0x9e3779b9);
      const random = randomStream(seed ^ key), facade = randomStream(facadeSeed ^ key);
      const left = xs[x]! + road + i * dx, back = zs[z]! + road + j * dz;
      const height = minHeight + (maxHeight - minHeight) * random();
      const sx = dx * (0.55 + random() * 0.2), sz = dz * (0.55 + random() * 0.2);
      const bx = left + dx / 2 + (random() - 0.5) * (dx - sx) * 0.5;
      const bz = back + dz / 2 + (random() - 0.5) * (dz - sz) * 0.5;
      const sill = 0.12 + facade() * 0.18, crown = 0.05 + facade() * 0.15;
      lots.push({
        id: `lot:${x}:${z}:${i}:${j}`, min: [left, back], max: [left + dx, back + dz],
        kind: "building", position: [bx, 0.14, bz], yaw: 0, scale: 1,
        building: { position: [bx, 0.14 + height / 2, bz], scale: [sx, height, sz] },
        glazing: {
          position: [bx, 0.14 + height * (1 + sill - crown) / 2, bz],
          scale: [sx * 1.02, height * (1 - sill - crown), sz * 1.02]
        }
      });
    }
  }
  return { lots, xs, zs, road, width, depth, budget };
}

/** Plan instanced lots without allocating any mesh buffers. */
export function generateCityLots(options: CityGeneratorOptions = {}): readonly CityLot[] {
  return cityPlan(options).lots;
}

/** The merged mesh and instance planner share the exact same lot transforms. */
export function generateCity(options: CityGeneratorOptions = {}): GeneratedCity {
  const { lots, xs, zs, road, width, budget } = cityPlan(options);
  const writer = new EnvironmentWriter(budget);
  for (const z of zs) box(writer.part("road"), [0, -0.08, z + road / 2], [width, 0.16, road], IDENTITY);
  for (let z = 0; z < zs.length - 1; z++) {
    const length = zs[z + 1]! - zs[z]! - road, cz = zs[z]! + road + length / 2;
    for (const x of xs) box(writer.part("road"), [x + road / 2, -0.08, cz], [road, 0.16, length], IDENTITY);
    for (let x = 0; x < xs.length - 1; x++) {
      const span = xs[x + 1]! - xs[x]! - road;
      box(writer.part("pavement"), [xs[x]! + road + span / 2, 0.07, cz], [span, 0.14, length], IDENTITY);
    }
  }
  for (const lot of lots) {
    box(writer.part("building"), lot.building.position, lot.building.scale, IDENTITY);
    box(writer.part("glazing"), lot.glazing.position, lot.glazing.scale, IDENTITY);
    writer.placements.push(lot);
  }
  return writer.result() as GeneratedCity;
}

function emitStreetAsset(writer: EnvironmentWriter, kind: StreetAssetKind, transform: Transform): void {
  const metal = writer.part("metal");
  switch (kind) {
    case "lamp":
      branch(metal, [0, 0, 0], [0, 3.4, 0], 0.10, 0.07, 8, transform);
      branch(metal, [0, 3.4, 0], [0.55, 3.4, 0], 0.07, 0.06, 8, transform);
      box(writer.part("lamp"), [0.55, 3.35, 0], [0.45, 0.16, 0.3], transform);
      break;
    case "bench":
      box(metal, [-0.55, 0.25, 0], [0.12, 0.5, 0.5], transform);
      box(metal, [0.55, 0.25, 0], [0.12, 0.5, 0.5], transform);
      box(writer.part("wood"), [0, 0.52, 0], [1.45, 0.12, 0.58], transform);
      box(writer.part("wood"), [0, 0.91, -0.25], [1.45, 0.66, 0.1], transform);
      break;
    case "trashcan":
      branch(metal, [0, 0, 0], [0, 0.88, 0], 0.25, 0.31, 12, transform);
      branch(metal, [0, 0.87, 0], [0, 0.96, 0], 0.34, 0.31, 12, transform);
      branch(writer.part("opening"), [0, 0.96, 0], [0, 0.965, 0], 0.21, 0.21, 12, transform);
      break;
    case "hydrant": {
      const paint = writer.part("hydrant");
      branch(metal, [0, 0, 0], [0, 0.08, 0], 0.21, 0.21, 10, transform);
      branch(paint, [0, 0.08, 0], [0, 0.72, 0], 0.16, 0.15, 10, transform);
      branch(paint, [0, 0.72, 0], [0, 0.87, 0], 0.19, 0.09, 10, transform);
      branch(metal, [-0.27, 0.52, 0], [0.27, 0.52, 0], 0.09, 0.09, 8, transform);
      branch(metal, [0, 0.38, 0.1], [0, 0.38, 0.23], 0.1, 0.1, 8, transform);
      break;
    }
    case "sidewalk":
      box(writer.part("pavement"), [0, 0.07, 0], [1.8, 0.14, 2], transform);
      box(writer.part("curb"), [-0.98, 0.09, 0], [0.16, 0.18, 2], transform);
      break;
    case "streetTree":
      branch(writer.part("wood"), [0, 0, 0], [0, 2.5, 0], 0.16, 0.09, 8, transform);
      foliage(writer.part("foliage"), [0, 3, 0], [1.2, 1.55, 1.2], transform);
      foliage(writer.part("foliage"), [0.52, 2.7, 0.1], [0.75, 0.95, 0.9], transform);
      break;
    case "trafficLight":
      branch(metal, [0, 0, 0], [0, 2.6, 0], 0.085, 0.07, 8, transform);
      box(metal, [0, 3, 0], [0.45, 1.25, 0.35], transform);
      for (const [index, color] of ["red", "amber", "green"].entries()) {
        const y = 3.38 - index * 0.38;
        branch(writer.part(color), [0, y, 0.17], [0, y, 0.21], 0.14, 0.14, 12, transform);
        box(metal, [0, y + 0.16, 0.26], [0.36, 0.035, 0.2], transform);
      }
      break;
    case "bollard":
      branch(metal, [0, 0, 0], [0, 0.9, 0], 0.12, 0.10, 8, transform);
      break;
    case "planter":
      box(writer.part("planter"), [0, 0.30, 0], [0.75, 0.6, 0.75], transform);
      foliage(writer.part("foliage"), [0, 0.78, 0], [0.42, 0.46, 0.42], transform);
      break;
  }
}

/** Reusable local-space prototype with its base at zero and the same slots as the road generator. */
export function generateStreetAsset(kind: StreetAssetKind, budget?: GeneratorBudget): GeneratedEnvironment {
  if (!streetKinds.includes(kind)) throw new RangeError("Unsupported street asset kind.");
  const writer = new EnvironmentWriter(new ResourceBudget(budget));
  writer.budget.instances(1);
  emitStreetAsset(writer, kind, IDENTITY);
  writer.placements.push({ ...IDENTITY, kind, id: kind });
  return writer.result();
}

// Sample without replacement within each cycle. A single side rendered
// separately must retain the same IDs, transforms and asset choices.
function streetSequence(kinds: readonly StreetAssetKind[], seed: number): () => StreetAssetKind {
  const random = randomStream(seed);
  let remaining: StreetAssetKind[] = [];
  return () => {
    if (!remaining.length) remaining = [...kinds];
    return remaining.splice(Math.floor(random() * remaining.length), 1)[0]!;
  };
}

/**
 * Generate seeded street furniture on one or both sides of a world-space
 * polyline. Spacing is measured along the polyline; zero-horizontal-length
 * segments are rejected because their left/right direction is undefined.
 */
export function generateStreetAssets(options: StreetAssetGeneratorOptions): GeneratedEnvironment {
  if (!options || !Array.isArray(options.path) || options.path.length < 2 || options.path.length > LIMIT_INSTANCES + 1) {
    throw new RangeError(`path must contain 2..${LIMIT_INSTANCES + 1} points.`);
  }
  const seed = seedValue(options.seed), spacing = numberIn(options.spacing ?? 12, "spacing", 0.01, LIMIT_DIMENSION);
  const offset = numberIn(options.offset ?? 3, "offset", 0, LIMIT_DIMENSION);
  const sides = options.sides ?? "both";
  if (sides !== "left" && sides !== "right" && sides !== "both") throw new RangeError("sides must be left, right or both.");
  const kinds = options.kinds ?? ["lamp", "bench", "bollard", "planter"];
  if (!Array.isArray(kinds) || kinds.length < 1 || kinds.length > 128 || kinds.some((kind) => !streetKinds.includes(kind))) {
    throw new RangeError("kinds must contain one or more supported street asset kinds.");
  }
  const path = options.path.map((point, i) => point3(point, `path[${i}]`));
  const lengths: number[] = [], cumulative = [0];
  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i]!, b = path[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    if (Math.hypot(dx, dz) < 1e-8) throw new RangeError(`path segment ${i} has no horizontal direction.`);
    const length = Math.hypot(dx, dy, dz);
    lengths.push(length); cumulative.push(cumulative[i]! + length);
  }
  const total = cumulative[cumulative.length - 1]!, rowCount = Math.max(0, Math.ceil(total / spacing - 0.5));
  const sideSigns = sides === "both" ? [-1, 1] : [sides === "left" ? -1 : 1];
  const budget = new ResourceBudget(options.budget); budget.instances(rowCount * sideSigns.length);
  const writer = new EnvironmentWriter(budget);
  const left = streetSequence(kinds, seed), right = streetSequence(kinds, seed ^ 0x9e3779b9);
  let segment = 0;
  for (let row = 0; row < rowCount; row += 1) {
    const distance = (row + 0.5) * spacing;
    while (segment < lengths.length - 1 && distance > cumulative[segment + 1]!) segment += 1;
    const a = path[segment]!, b = path[segment + 1]!, t = (distance - cumulative[segment]!) / lengths[segment]!;
    const dx = b[0] - a[0], dz = b[2] - a[2], horizontal = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    for (const sign of sideSigns) {
      const position: GeneratorVec3 = [a[0] + (b[0] - a[0]) * t + sign * dz / horizontal * offset, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t - sign * dx / horizontal * offset];
      const kind = sign < 0 ? left() : right();
      const id = `street:${sign < 0 ? "left" : "right"}:${row}`;
      // Bench front is +Z, luminaire arm is +X and curb is -X.
      const angle = kind === "bench" ? -sign * Math.PI / 2
        : kind === "lamp" ? (sign > 0 ? Math.PI : 0)
        : sign < 0 ? Math.PI : 0;
      const transform = { position, yaw: yaw + angle, scale: 1 };
      emitStreetAsset(writer, kind, transform);
      writer.placements.push({ ...transform, kind, id });
    }
  }
  return writer.result();
}
