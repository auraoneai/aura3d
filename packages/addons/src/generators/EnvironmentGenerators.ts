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
  readonly position: GeneratorVec3;
  readonly yaw: number;
  readonly scale: number;
  readonly kind: string;
  /** Stable identity for generators that address individual objects, such as `street-3-left`. */
  readonly id?: string;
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
  readonly budget?: GeneratorBudget;
}

export interface GeneratedTerrain extends GeneratedEnvironment {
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
  readonly branchLevels?: number;
  readonly radialSegments?: number;
  readonly budget?: GeneratorBudget;
}

export interface ForestGeneratorOptions extends TreeGeneratorOptions {
  readonly count?: number;
  readonly min?: readonly [number, number];
  readonly max?: readonly [number, number];
  readonly minDistance?: number;
  readonly ground?: (x: number, z: number) => number;
}

export interface CityGeneratorOptions {
  readonly seed?: number;
  readonly columns?: number;
  readonly rows?: number;
  readonly blockSize?: number;
  readonly roadWidth?: number;
  readonly minHeight?: number;
  readonly maxHeight?: number;
  readonly budget?: GeneratorBudget;
}

/**
 * Street furniture kinds (three's `examples/jsm/misc/city` bench, streetlight, trash can, hydrant, sidewalk,
 * tree and traffic signal). Every kind stands on its placement origin, faces along the path, and shares
 * material slots by surface (`metal`, `wood`, `concrete`, `foliage`, ...).
 */
export type StreetAssetKind = "lamp" | "bench" | "bollard" | "planter" | "trashBin" | "hydrant" | "sidewalk" | "streetTree" | "trafficSignal";
const STREET_ASSET_KINDS: readonly StreetAssetKind[] = ["lamp", "bench", "bollard", "planter", "trashBin", "hydrant", "sidewalk", "streetTree", "trafficSignal"];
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
function branch(w: MeshWriter, start: GeneratorVec3, end: GeneratorVec3, r0: number, r1: number, segments: number, transform: Transform): void {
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
    w.vertex(add(end, mul(radial, r1)), normal, i / segments, 1, transform);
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
  const grid = heights;
  const sx = size[0] / (columns - 1), sz = size[1] / (rows - 1);
  for (let z = 0; z < rows; z += 1) for (let x = 0; x < columns; x += 1) {
    const left = Math.max(0, x - 1), right = Math.min(columns - 1, x + 1), down = Math.max(0, z - 1), up = Math.min(rows - 1, z + 1);
    const dx = (grid[z * columns + right]! - grid[z * columns + left]!) / ((right - left) * sx);
    const dz = (grid[up * columns + x]! - grid[down * columns + x]!) / ((up - down) * sz);
    mesh.vertex([origin[0] + x * sx, origin[1] + grid[z * columns + x]!, origin[2] + z * sz], unit([-dx, 1, -dz]), x / (columns - 1), z / (rows - 1), IDENTITY);
  }
  for (let z = 0; z < rows - 1; z += 1) for (let x = 0; x < columns - 1; x += 1) {
    const a = z * columns + x, b = a + 1, c = a + columns, d = c + 1;
    mesh.triangle(a, c, b); mesh.triangle(b, c, d);
  }
  const result = writer.result(() => { heights = null; });
  function getGrid(): Float32Array {
    if (!heights) throw new Error("Generated terrain is disposed.");
    return heights;
  }
  return {
    get parts() { return result.parts; }, get placements() { return result.placements; },
    get vertexCount() { return result.vertexCount; }, get triangleCount() { return result.triangleCount; },
    get bounds() { return result.bounds; }, get disposed() { return result.disposed; },
    get terrainOptions(): AuraTerrainOptions {
      return { height: { kind: "array", columns, rows, heights: new Float32Array(getGrid()) }, size, origin, layers: [{ name: "terrain" }] };
    },
    heightAt(x: number, z: number): number {
      numberIn(x, "x", -LIMIT_DIMENSION * 10, LIMIT_DIMENSION * 10); numberIn(z, "z", -LIMIT_DIMENSION * 10, LIMIT_DIMENSION * 10);
      const values = getGrid(), px = Math.max(0, Math.min(columns - 1, (x - origin[0]) / size[0] * (columns - 1))), pz = Math.max(0, Math.min(rows - 1, (z - origin[2]) / size[1] * (rows - 1)));
      const x0 = Math.floor(px), z0 = Math.floor(pz), x1 = Math.min(columns - 1, x0 + 1), z1 = Math.min(rows - 1, z0 + 1), fx = px - x0, fz = pz - z0;
      const h00 = values[z0 * columns + x0]!, h10 = values[z0 * columns + x1]!, h01 = values[z1 * columns + x0]!, h11 = values[z1 * columns + x1]!;
      return origin[1] + (h00 + (h10 - h00) * fx) * (1 - fz) + (h01 + (h11 - h01) * fx) * fz;
    },
    dispose() { result.dispose(); }
  };
}

interface TreeSettings { readonly height: number; readonly crownRadius: number; readonly trunkRadius: number; readonly branchLevels: number; readonly radialSegments: number; }
function treeSettings(options: TreeGeneratorOptions): TreeSettings {
  return {
    height: numberIn(options.height ?? 6, "height", 0.01, 10_000),
    crownRadius: numberIn(options.crownRadius ?? 1.7, "crownRadius", 0.001, 10_000),
    trunkRadius: numberIn(options.trunkRadius ?? 0.22, "trunkRadius", 0.001, 1_000),
    branchLevels: integerIn(options.branchLevels ?? 3, "branchLevels", 1, 8),
    radialSegments: integerIn(options.radialSegments ?? 6, "radialSegments", 3, 24)
  };
}
function emitTree(writer: EnvironmentWriter, settings: TreeSettings, seed: number, transform: Transform): void {
  const { height, crownRadius, trunkRadius, branchLevels, radialSegments } = settings;
  const wood = writer.part("wood"), leaves = writer.part("foliage"), random = randomStream(seed);
  branch(wood, [0, 0, 0], [0, height * 0.86, 0], trunkRadius, trunkRadius * 0.25, radialSegments, transform);
  for (let level = 0; level < branchLevels; level += 1) {
    const fraction = (level + 1) / (branchLevels + 1), y = height * (0.34 + fraction * 0.46), spread = crownRadius * (1 - fraction * 0.35);
    const phase = random() * TAU;
    for (let i = 0; i < 3; i += 1) {
      const angle = phase + i * TAU / 3 + (random() - 0.5) * 0.25;
      const tip: GeneratorVec3 = [Math.cos(angle) * spread, y + height * (0.10 + random() * 0.04), Math.sin(angle) * spread];
      branch(wood, [0, y, 0], tip, trunkRadius * (0.4 - fraction * 0.15), trunkRadius * 0.08, radialSegments, transform);
      const r = crownRadius * (0.42 + random() * 0.12);
      foliage(leaves, tip, [r, r * 0.75, r], transform);
    }
  }
  foliage(leaves, [0, height * 0.88, 0], [crownRadius * 0.55, crownRadius * 0.65, crownRadius * 0.55], transform);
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

/** Seeded placement uses Aura3D's scatter planner; dense spacing can admit fewer than `count`. */
export function generateForest(options: ForestGeneratorOptions = {}): GeneratedEnvironment {
  const seed = seedValue(options.seed), settings = treeSettings(options), budget = new ResourceBudget(options.budget);
  const count = integerIn(options.count ?? 20, "count", 0, LIMIT_INSTANCES);
  budget.instances(count);
  const min = point2(options.min ?? [-20, -20], "min"), max = point2(options.max ?? [20, 20], "max");
  if (min[0] >= max[0] || min[1] >= max[1]) throw new RangeError("Forest bounds must have strictly increasing coordinates.");
  const minDistance = numberIn(options.minDistance ?? 0, "minDistance", 0, LIMIT_DIMENSION);
  if (options.ground !== undefined && typeof options.ground !== "function") throw new TypeError("ground must be a function.");
  const ground = options.ground === undefined ? undefined : (x: number, z: number) => numberIn(options.ground!(x, z), "ground height", -LIMIT_DIMENSION, LIMIT_DIMENSION);
  const points = scatterInArea({ area: { kind: "rect", min, max }, count, seed, minDistance, scale: [0.8, 1.2], ...(ground ? { ground } : {}) });
  const writer = new EnvironmentWriter(budget);
  points.forEach((point, index) => {
    const position = point3(point.position, "forest placement");
    emitTree(writer, settings, (seed + Math.imul(index + 1, 0x9e3779b9)) >>> 0, { position, yaw: point.yaw, scale: point.scale });
    writer.placements.push({ position, yaw: point.yaw, scale: point.scale, kind: "tree" });
  });
  return writer.result();
}

/** Construct a gridded street network with seeded building footprints and heights. */
export function generateCity(options: CityGeneratorOptions = {}): GeneratedEnvironment {
  const seed = seedValue(options.seed), columns = integerIn(options.columns ?? 4, "columns", 1, 100), rows = integerIn(options.rows ?? 4, "rows", 1, 100);
  const block = numberIn(options.blockSize ?? 20, "blockSize", 0.1, 10_000), road = numberIn(options.roadWidth ?? 6, "roadWidth", 0.1, 10_000);
  const minHeight = numberIn(options.minHeight ?? 5, "minHeight", 0.1, 10_000), maxHeight = numberIn(options.maxHeight ?? 30, "maxHeight", minHeight, 10_000);
  const width = columns * block + (columns + 1) * road, depth = rows * block + (rows + 1) * road;
  numberIn(width, "city width", 0.1, LIMIT_DIMENSION); numberIn(depth, "city depth", 0.1, LIMIT_DIMENSION);
  const budget = new ResourceBudget(options.budget); budget.instances(columns * rows);
  const writer = new EnvironmentWriter(budget), random = randomStream(seed);
  box(writer.part("road"), [0, -0.08, 0], [width, 0.16, depth], IDENTITY);
  for (let z = 0; z < rows; z += 1) for (let x = 0; x < columns; x += 1) {
    const cx = -width / 2 + road + block / 2 + x * (block + road), cz = -depth / 2 + road + block / 2 + z * (block + road);
    const height = minHeight + (maxHeight - minHeight) * random();
    const sx = block * (0.55 + random() * 0.2), sz = block * (0.55 + random() * 0.2);
    const bx = cx + (random() - 0.5) * (block - sx) * 0.5, bz = cz + (random() - 0.5) * (block - sz) * 0.5;
    box(writer.part("pavement"), [cx, 0.07, cz], [block, 0.14, block], IDENTITY);
    box(writer.part("building"), [bx, 0.14 + height / 2, bz], [sx, height, sz], IDENTITY);
    writer.placements.push({ position: [bx, 0.14, bz], yaw: 0, scale: 1, kind: "building" });
  }
  return writer.result();
}

function emitStreetAsset(writer: EnvironmentWriter, kind: StreetAssetKind, transform: Transform, spacing: number): void {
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
    case "bollard":
      branch(metal, [0, 0, 0], [0, 0.9, 0], 0.12, 0.10, 8, transform);
      break;
    case "planter":
      box(writer.part("planter"), [0, 0.30, 0], [0.75, 0.6, 0.75], transform);
      foliage(writer.part("foliage"), [0, 0.78, 0], [0.42, 0.46, 0.42], transform);
      break;
    case "trashBin":
      branch(writer.part("bin"), [0, 0, 0], [0, 0.82, 0], 0.26, 0.29, 12, transform);
      box(metal, [0, 0.86, 0], [0.62, 0.08, 0.62], transform);
      break;
    case "hydrant":
      branch(writer.part("hydrant"), [0, 0, 0], [0, 0.62, 0], 0.15, 0.13, 10, transform);
      branch(writer.part("hydrant"), [0, 0.62, 0], [0, 0.78, 0], 0.15, 0.06, 10, transform);
      branch(metal, [-0.24, 0.42, 0], [0.24, 0.42, 0], 0.05, 0.05, 8, transform);
      break;
    case "sidewalk":
      // One slab per spacing interval along the path so consecutive slabs tile without gaps.
      box(writer.part("concrete"), [0, 0.075, 0], [1.8, 0.15, spacing], transform);
      break;
    case "streetTree":
      branch(writer.part("bark"), [0, 0, 0], [0, 2.3, 0], 0.13, 0.08, 8, transform);
      foliage(writer.part("foliage"), [0, 3.0, 0], [1.0, 0.9, 1.0], transform);
      break;
    case "trafficSignal":
      branch(metal, [0, 0, 0], [0, 3.6, 0], 0.09, 0.07, 8, transform);
      branch(metal, [0, 3.5, 0], [1.6, 3.5, 0], 0.06, 0.05, 8, transform);
      box(writer.part("signal"), [1.45, 3.05, 0], [0.32, 0.9, 0.3], transform);
      break;
  }
}

/**
 * Generate seeded street furniture on one or both sides of a world-space
 * polyline. Spacing is measured along the polyline; zero-horizontal-length
 * segments are rejected because their left/right direction is undefined.
 * Each placement carries a stable `id` (`street-<row>-<left|right>`) that is
 * identical for the same seed, path and spacing.
 *
 * @example
 * const street = generateStreetAssets({
 *   seed: 4, path: [[0, 0, 0], [0, 0, 40], [20, 0, 60]], spacing: 8,
 *   kinds: ["lamp", "bench", "trashBin", "hydrant", "streetTree", "trafficSignal", "sidewalk"]
 * });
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
  if (!Array.isArray(kinds) || kinds.length < 1 || kinds.length > 128 || kinds.some((kind) => !STREET_ASSET_KINDS.includes(kind))) {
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
  const writer = new EnvironmentWriter(budget), random = randomStream(seed);
  let segment = 0;
  for (let row = 0; row < rowCount; row += 1) {
    const distance = (row + 0.5) * spacing;
    while (segment < lengths.length - 1 && distance > cumulative[segment + 1]!) segment += 1;
    const a = path[segment]!, b = path[segment + 1]!, t = (distance - cumulative[segment]!) / lengths[segment]!;
    const dx = b[0] - a[0], dz = b[2] - a[2], horizontal = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    for (const sign of sideSigns) {
      const position: GeneratorVec3 = [a[0] + (b[0] - a[0]) * t + sign * dz / horizontal * offset, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t - sign * dx / horizontal * offset];
      const kind = kinds[Math.floor(random() * kinds.length)]!;
      const transform = { position, yaw: yaw + (sign < 0 ? Math.PI : 0), scale: 1 };
      emitStreetAsset(writer, kind, transform, spacing);
      writer.placements.push({ ...transform, kind, id: `street-${row}-${sign < 0 ? "left" : "right"}` });
    }
  }
  return writer.result();
}

export interface RollerCoasterOptions {
  /** World-space control points of the track centre line, joined by a uniform Catmull-Rom spline. */
  readonly points: readonly GeneratorVec3[];
  /** Join the last point back to the first. Default true. */
  readonly closed?: boolean;
  /** Distance between the two rail centre lines. Default 1. */
  readonly gauge?: number;
  readonly railRadius?: number;
  /** Arc-length samples along the track. Default 256. */
  readonly steps?: number;
  readonly radialSegments?: number;
  readonly tieSpacing?: number;
  readonly supportSpacing?: number;
  readonly supportRadius?: number;
  /** Ground height under the track; supports run from it to the track. Default 0. */
  readonly terrainHeight?: (x: number, z: number) => number;
  readonly budget?: GeneratorBudget;
}

export interface GeneratedRollerCoaster extends GeneratedEnvironment {
  /** Rail centre lines as xyz triplets, `steps + 1` points each; a closed track ends where it starts. */
  readonly rails: readonly [Float32Array, Float32Array];
  /** Arc length of the centre line. */
  readonly length: number;
}

function catmullRom(points: readonly GeneratorVec3[], closed: boolean, t: number): { readonly point: MutableVec3; readonly tangent: MutableVec3 } {
  const n = points.length, segments = closed ? n : n - 1;
  const i = Math.min(Math.floor(t), segments - 1), f = t - i;
  const get = (k: number): GeneratorVec3 => points[closed ? ((k % n) + n) % n : Math.max(0, Math.min(n - 1, k))]!;
  const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
  const point: MutableVec3 = [0, 0, 0], tangent: MutableVec3 = [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    const a = p0[axis]!, b = p1[axis]!, c = p2[axis]!, d = p3[axis]!;
    const c1 = -a + c, c2 = 2 * a - 5 * b + 4 * c - d, c3 = -a + 3 * b - 3 * c + d;
    point[axis] = 0.5 * (2 * b + c1 * f + c2 * f * f + c3 * f * f * f);
    tangent[axis] = 0.5 * (c1 + 2 * c2 * f + 3 * c3 * f * f);
  }
  return { point, tangent };
}

/** An axis-aligned box in the (a, b, c) basis, wound outward. */
function orientedBox(w: MeshWriter, center: GeneratorVec3, axes: readonly GeneratorVec3[], half: GeneratorVec3): void {
  w.budget.claim(24, 12);
  for (let face = 0; face < 6; face += 1) {
    const axis = face >> 1, sign = face & 1 ? -1 : 1, normal = mul(axes[axis]!, sign);
    const b = mul(axes[(axis + 1) % 3]!, half[(axis + 1) % 3]!), c = mul(axes[(axis + 2) % 3]!, half[(axis + 2) % 3]!);
    const middle = add(center, mul(normal, half[axis]!));
    const corners = [add(middle, mul(add(b, c), -1)), add(middle, add(b, mul(c, -1))), add(middle, add(b, c)), add(middle, add(mul(b, -1), c))];
    const outward = dot(cross(b, c), normal) > 0, base = w.count;
    corners.forEach((p, i) => w.vertex(p, normal, i === 1 || i === 2 ? 1 : 0, i >= 2 ? 1 : 0, IDENTITY));
    if (outward) { w.triangle(base, base + 1, base + 2); w.triangle(base, base + 2, base + 3); }
    else { w.triangle(base, base + 2, base + 1); w.triangle(base, base + 3, base + 2); }
  }
}

/**
 * Procedural roller coaster (three's `examples/jsm/misc/RollerCoaster.js` track, lift and support kit):
 * two tubular rails at a constant gauge along an arc-length-sampled spline, cross ties, and vertical
 * supports from the terrain to the track. Rails share the `rail` slot, ties `tie` and supports `support`.
 *
 * @example
 * const coaster = generateRollerCoaster({
 *   points: [[0, 4, 0], [20, 9, 0], [20, 3, 20], [0, 6, 20]],
 *   terrainHeight: (x, z) => terrain.heightAt(x, z)
 * });
 */
export function generateRollerCoaster(options: RollerCoasterOptions): GeneratedRollerCoaster {
  const closed = options.closed ?? true;
  if (!Array.isArray(options.points) || options.points.length < (closed ? 3 : 2) || options.points.length > 4096) throw new RangeError(`points must contain ${closed ? 3 : 2} to 4096 coordinates.`);
  const points = options.points.map((p, i) => point3(p, `points[${i}]`));
  points.forEach((p, i) => {
    if (!closed && i === points.length - 1) return;
    const q = points[(i + 1) % points.length]!;
    if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-6) throw new RangeError("Consecutive roller coaster points must be distinct.");
  });
  const gauge = numberIn(options.gauge ?? 1, "gauge", 0.05, 100), railRadius = numberIn(options.railRadius ?? 0.06, "railRadius", 0.001, gauge / 2);
  const steps = integerIn(options.steps ?? 256, "steps", 8, 20_000), radial = integerIn(options.radialSegments ?? 8, "radialSegments", 3, 64);
  const tieSpacing = numberIn(options.tieSpacing ?? 1.5, "tieSpacing", 0.1, 1_000), supportSpacing = numberIn(options.supportSpacing ?? 6, "supportSpacing", 0.5, 10_000);
  const supportRadius = numberIn(options.supportRadius ?? 0.12, "supportRadius", 0.01, 10), terrain = options.terrainHeight ?? (() => 0);
  const budget = new ResourceBudget(options.budget), writer = new EnvironmentWriter(budget);
  const spans = closed ? points.length : points.length - 1, dense = steps * 8;
  const cumulative = new Float64Array(dense + 1);
  let previous = catmullRom(points, closed, 0).point;
  for (let j = 1; j <= dense; j += 1) {
    const current = catmullRom(points, closed, j / dense * spans).point;
    cumulative[j] = cumulative[j - 1]! + Math.hypot(current[0] - previous[0], current[1] - previous[1], current[2] - previous[2]);
    previous = current;
  }
  const length = cumulative[dense]!;
  const centres: MutableVec3[] = [], frames: { readonly t: MutableVec3; readonly l: MutableVec3; readonly u: MutableVec3 }[] = [];
  let lastLateral: MutableVec3 = [1, 0, 0];
  for (let k = 0, j = 0; k <= steps; k += 1) {
    const target = k / steps * length;
    while (j < dense - 1 && cumulative[j + 1]! < target) j += 1;
    const span = cumulative[j + 1]! - cumulative[j]!, f = span > 0 ? Math.min(1, Math.max(0, (target - cumulative[j]!) / span)) : 0;
    const sample = catmullRom(points, closed, (j + f) / dense * spans), t = unit(sample.tangent);
    const side = cross(t, [0, 1, 0]);
    const l = Math.hypot(...side) > 1e-6 ? unit(side) : lastLateral;
    lastLateral = l;
    centres.push(sample.point); frames.push({ t, l, u: cross(l, t) });
  }
  if (closed) { centres[steps] = centres[0]!; frames[steps] = frames[0]!; }
  const rails: [Float32Array, Float32Array] = [new Float32Array((steps + 1) * 3), new Float32Array((steps + 1) * 3)];
  const rail = writer.part("rail");
  rails.forEach((line, side) => {
    budget.claim((steps + 1) * (radial + 1), steps * radial * 2);
    const base = rail.count, offset = (side === 0 ? -0.5 : 0.5) * gauge;
    for (let k = 0; k <= steps; k += 1) {
      const centre = add(centres[k]!, mul(frames[k]!.l, offset));
      line.set(centre, k * 3);
      for (let j = 0; j <= radial; j += 1) {
        const theta = j / radial * TAU, direction = add(mul(frames[k]!.l, Math.cos(theta)), mul(frames[k]!.u, Math.sin(theta)));
        rail.vertex(add(centre, mul(direction, railRadius)), direction, j / radial, k / steps * length, IDENTITY);
      }
    }
    for (let k = 0; k < steps; k += 1) for (let j = 0; j < radial; j += 1) {
      const a = base + k * (radial + 1) + j, b = a + 1, c = a + radial + 1, d = c + 1;
      rail.triangle(a, c, b); rail.triangle(b, c, d);
    }
  });
  const sampleAt = (distance: number): number => Math.min(steps, Math.round(distance / length * steps));
  const ties = Math.max(1, Math.floor(length / tieSpacing)), tie = writer.part("tie");
  for (let i = 0; i < ties; i += 1) {
    const k = sampleAt((i + 0.5) * tieSpacing), frame = frames[k]!;
    orientedBox(tie, add(centres[k]!, mul(frame.u, -(railRadius + 0.05))), [frame.l, frame.u, frame.t], [gauge / 2 + 0.2, 0.05, 0.1]);
  }
  const supports = Math.max(1, Math.floor(length / supportSpacing)), support = writer.part("support");
  budget.instances(supports);
  for (let i = 0; i < supports; i += 1) {
    const centre = centres[sampleAt((i + 0.5) * supportSpacing)]!;
    const ground = numberIn(terrain(centre[0], centre[2]), "terrainHeight", -LIMIT_DIMENSION, LIMIT_DIMENSION), top = centre[1] - railRadius - 0.12;
    if (top - ground < 0.3) continue;
    branch(support, [centre[0], ground, centre[2]], [centre[0], top, centre[2]], supportRadius, supportRadius * 0.8, 8, IDENTITY);
    writer.placements.push({ position: [centre[0], ground, centre[2]], yaw: 0, scale: 1, kind: "support", id: `support-${i}` });
  }
  return Object.assign(writer.result(), { rails: rails as readonly [Float32Array, Float32Array], length });
}

export type CityPrototypeKind = "car" | "pedestrian" | "skyscraper";
const CITY_PROTOTYPE_KINDS: readonly CityPrototypeKind[] = ["car", "pedestrian", "skyscraper"];

/** One reusable city object in local space, standing on the origin and facing +Z. */
export interface CityPrototype {
  readonly kind: CityPrototypeKind;
  readonly parts: readonly GeneratedMesh[];
}

/**
 * Car, person and skyscraper prototypes (three's `examples/jsm/misc/city` Car, Person and Skyscraper) with
 * one part per material slot, for instancing through {@link CityInstanceAllocator}.
 */
export function createCityPrototypes(): Readonly<Record<CityPrototypeKind, CityPrototype>> {
  const build = (kind: CityPrototypeKind, emit: (writer: EnvironmentWriter) => void): CityPrototype => {
    const writer = new EnvironmentWriter(new ResourceBudget());
    emit(writer);
    return Object.freeze({ kind, parts: writer.result().parts });
  };
  return Object.freeze({
    car: build("car", (w) => {
      box(w.part("carBody"), [0, 0.55, 0], [1.8, 0.6, 4.2], IDENTITY);
      box(w.part("glass"), [0, 1.12, -0.2], [1.6, 0.55, 2.2], IDENTITY);
      for (const [x, z] of [[-0.8, 1.35], [0.8, 1.35], [-0.8, -1.35], [0.8, -1.35]] as const) {
        branch(w.part("tire"), [x - 0.12, 0.35, z], [x + 0.12, 0.35, z], 0.35, 0.35, 12, IDENTITY);
      }
    }),
    pedestrian: build("pedestrian", (w) => {
      branch(w.part("clothing"), [0, 0, 0], [0, 1.45, 0], 0.18, 0.22, 10, IDENTITY);
      foliage(w.part("skin"), [0, 1.62, 0], [0.12, 0.14, 0.12], IDENTITY);
    }),
    skyscraper: build("skyscraper", (w) => {
      box(w.part("facade"), [0, 20, 0], [12, 40, 12], IDENTITY);
      for (let floor = 1; floor < 10; floor += 1) box(w.part("glass"), [0, floor * 4, 0], [12.1, 1.6, 12.1], IDENTITY);
      box(w.part("roof"), [0, 40.4, 0], [8, 0.8, 8], IDENTITY);
    })
  });
}

export interface CityInstance {
  readonly id: number;
  readonly kind: CityPrototypeKind;
  readonly position: GeneratorVec3;
  readonly yaw: number;
  readonly scale: number;
}

/** One draw: a prototype part instanced over every live instance of that prototype, in ascending ID order. */
export interface CityInstanceBatch {
  readonly kind: CityPrototypeKind;
  readonly materialSlot: string;
  readonly geometry: AuraCustomGeometrySpec;
  readonly ids: Uint32Array;
  /** Column-major 4x4 world matrices, 16 floats per instance. */
  readonly matrices: Float32Array;
}

/**
 * Allocates city instances with stable numeric IDs that are never reused, and groups them into one batch
 * per prototype material slot. A render pass therefore issues `batches().length` draws however many
 * instances exist; editing or removing an instance never changes another instance's ID.
 *
 * @example
 * const city = new CityInstanceAllocator();
 * const car = city.add("car", { position: [4, 0, 10], yaw: Math.PI / 2 });
 * city.update(car, { position: [6, 0, 10] });
 * const draws = city.batches(); // one { geometry, matrices, ids } per prototype material slot
 */
export class CityInstanceAllocator {
  private readonly instances = new Map<number, CityInstance>();
  private nextId = 1;

  constructor(
    readonly prototypes: Readonly<Record<CityPrototypeKind, CityPrototype>> = createCityPrototypes(),
    readonly maxInstances = LIMIT_INSTANCES
  ) {
    integerIn(maxInstances, "maxInstances", 0, LIMIT_INSTANCES);
  }

  get size(): number { return this.instances.size; }

  add(kind: CityPrototypeKind, placement: { readonly position: GeneratorVec3; readonly yaw?: number; readonly scale?: number }): number {
    if (!CITY_PROTOTYPE_KINDS.includes(kind)) throw new RangeError(`Unknown city prototype "${String(kind)}".`);
    if (this.instances.size >= this.maxInstances) throw new RangeError(`City instance budget exceeded (${this.maxInstances}).`);
    const id = this.nextId++;
    this.instances.set(id, this.validated(id, kind, placement.position, placement.yaw ?? 0, placement.scale ?? 1));
    return id;
  }

  update(id: number, patch: { readonly position?: GeneratorVec3; readonly yaw?: number; readonly scale?: number }): void {
    const current = this.instances.get(id);
    if (!current) throw new RangeError(`Unknown city instance ${id}.`);
    this.instances.set(id, this.validated(id, current.kind, patch.position ?? current.position, patch.yaw ?? current.yaw, patch.scale ?? current.scale));
  }

  remove(id: number): boolean { return this.instances.delete(id); }

  get(id: number): CityInstance | undefined { return this.instances.get(id); }

  batches(): CityInstanceBatch[] {
    const out: CityInstanceBatch[] = [];
    for (const kind of CITY_PROTOTYPE_KINDS) {
      const live = [...this.instances.values()].filter((instance) => instance.kind === kind).sort((a, b) => a.id - b.id);
      if (live.length === 0) continue;
      const ids = Uint32Array.from(live, (instance) => instance.id), matrices = new Float32Array(live.length * 16);
      live.forEach((instance, i) => {
        const c = Math.cos(instance.yaw) * instance.scale, s = Math.sin(instance.yaw) * instance.scale, [x, y, z] = instance.position;
        matrices.set([c, 0, -s, 0, 0, instance.scale, 0, 0, s, 0, c, 0, x, y, z, 1], i * 16);
      });
      for (const part of this.prototypes[kind].parts) out.push({ kind, materialSlot: part.materialSlot, geometry: part.geometry, ids, matrices });
    }
    return out;
  }

  /** Draw calls for `passes` render passes: one per live prototype material slot per pass. */
  drawCount(passes = 1): number { return this.batches().length * integerIn(passes, "passes", 0, 64); }

  private validated(id: number, kind: CityPrototypeKind, position: GeneratorVec3, yaw: number, scale: number): CityInstance {
    return Object.freeze({ id, kind, position: point3(position, "position"), yaw: numberIn(yaw, "yaw", -1e6, 1e6), scale: numberIn(scale, "scale", 1e-4, 1e4) });
  }
}
