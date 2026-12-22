/**
 * Runtime behind the `instances.model` draw options: `lod`, `static`, `chunkSize`, `shadowLod`, `impostor` and
 * `maxInstancesPerDraw`. The production render input hands each frame's instance roots and per-mesh render
 * templates to `expandInstancedModelBatch`, which returns the render items to submit in place of the plain
 * one-draw-per-mesh instanced items.
 *
 * Per frame:
 * 1. Instances are grouped once into spatial chunks (`chunkSize` metres on world X/Z; one chunk without it). Each
 *    chunk is tested against the camera frustum; instances in a chunk outside the view keep their previous level and
 *    still feed the shadow passes (the renderer culls the chunk's draws from the colour pass by their bounds).
 * 2. Every instance in a visible chunk picks a level by its distance to the camera (`lod.levels[k].maxDistance`,
 *    with the `hysteresis` band). Beyond the last level an instance is drawn as an octahedral impostor card when
 *    `impostor` is set, and culled otherwise. With `static: true` the level is chosen per chunk (distance to the
 *    chunk's bounding sphere) and each (chunk, level) is one merged static mesh.
 * 3. Each (chunk, level, mesh) becomes an instanced item, split into draws of at most `maxInstancesPerDraw`.
 *    Instance matrices are rebuilt only when a bucket's membership changes; unchanged buckets keep the same
 *    array, marked static, so the renderer keeps its uploaded instance buffer.
 * 4. Shadows: `shadowLod: "lod1"` gives every item a coarser `shadowGeometry` (LOD 1 or the item's own level if
 *    coarser); `"impostor"` turns the mesh items' shadows off and adds caster-only impostor cards for the same
 *    instances; the impostor band always casts its atlas silhouette.
 *
 * Mesh levels come from the asset's `MSFT_lod` chain where it has one, else from vertex-clustered reductions of the
 * level-0 mesh (about half the triangles per level).
 */
import type { CollectedLight, EnvironmentLightingOptions, Geometry, RenderDevice, RenderItem } from "@aura3d/rendering";
import { registerFrameContributor, type FrameContributor } from "@aura3d/rendering/contracts";
import { InstanceLodGpu, instanceLodGpuUnsupported, type InstanceLodGpuBucket } from "./InstanceLodGpu.js";
import { OctahedralImpostorBaker } from "@aura3d/rendering/world";
import type { TypedGLBActor } from "../production-runtime/TypedGLBActor.js";
import { getTypedGLBActorLod, typedGLBActorLodRemap } from "../production-runtime/actor/TypedGLBActorLod.js";
import { clusteredLodGeometry, impostorMeshFromItems, isReducibleGeometry, mergeInstancedGeometry, sameVertexLayout } from "./InstanceLodGeometry.js";
import {
  createAssetInstanceImpostor,
  createBakedInstanceImpostor,
  impostorItem,
  type InstanceImpostorResources
} from "./InstanceImpostor.js";
import type { AuraCustomShaderMaterial } from "../agent-api/compiler/customMaterial.js";
import { createModelCustomMaterialTextureWork } from "../agent-api/compiler/customTextures.js";
import type { AuraAssetRef, AuraMaterialSpec } from "../agent-api/nodes/types.js";

/** Normalized `instances.model` draw options stamped on the model node as `instanceBatching`. */
export interface AuraInstanceBatchingSpec {
  readonly static?: boolean;
  readonly chunkSize?: number;
  readonly shadowLod?: "none" | "lod1" | "impostor";
  readonly impostor?: {
    readonly atlas: AuraAssetRef<"texture"> | "auto";
    readonly distance?: number;
    readonly views?: 64 | 144;
    readonly tileResolution?: number;
  };
  readonly maxInstancesPerDraw?: number;
}

export interface InstanceBatchLod {
  readonly levels: readonly { readonly maxDistance: number }[];
  readonly hysteresis?: number;
}

/** Last-frame counts for one `instances.model` batch (diagnostics and verification). */
export interface InstancedModelBatchStats {
  readonly name: string;
  readonly instances: number;
  readonly chunks: number;
  readonly visibleChunks: number;
  /** Instances drawn at each mesh level this frame (index = level). */
  readonly levels: readonly number[];
  readonly impostor: number;
  /** Instances beyond the last level with no impostor band, plus instances in chunks outside the view. */
  readonly culled: number;
  /** Shadow-casting draws submitted (mesh, merged and impostor). */
  readonly shadowCasters: number;
  readonly draws: number;
  readonly mergedGeometries: number;
  readonly impostorReady: boolean;
  /** Which path selected the levels: CPU per-instance buckets (both backends) or the WebGPU compute pass. */
  readonly path: "cpu" | "gpu";
}

export interface InstanceBatchFrameInput {
  readonly name: string;
  readonly actor: TypedGLBActor;
  readonly lod: InstanceBatchLod | undefined;
  readonly spec: AuraInstanceBatchingSpec;
  /** World-space instance root matrices, 16 floats each (node transform included). */
  readonly roots: Float32Array;
  /** Linear RGBA per instance. */
  readonly colors?: Float32Array;
  /** One decorated item per mesh (label, material, shadow flags, ...); its geometry is the level-0 mesh. */
  readonly templates: readonly RenderItem[];
  /** Mesh-local matrix per template (mesh placement inside the model). */
  readonly locals: readonly ArrayLike<number>[];
  readonly cameraPosition: readonly [number, number, number];
  readonly viewProjection: ArrayLike<number>;
  readonly lights: readonly CollectedLight[];
  readonly environment?: EnvironmentLightingOptions;
  /** Keep every instance instanced (no static merge), e.g. for wind sway. */
  readonly forceInstanced?: boolean;
  readonly warn: (message: string) => void;
  /** Loads `material.custom` asset textures (impostor atlas assets). */
  readonly loadTextures?: (material: AuraCustomShaderMaterial, spec: AuraMaterialSpec) => { readonly ready: Promise<void>; readonly warnings: readonly string[]; dispose(): void };
}

const STATIC_INSTANCE_TRANSFORMS = Symbol.for("aura3d.staticInstanceTransforms");
const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const DEFAULT_MAX_PER_DRAW = Infinity;
/** Merged static geometry cap per draw (vertices). */
const MAX_MERGED_VERTICES = 1 << 20;

function markStatic(array: Float32Array): Float32Array {
  Object.defineProperty(array, STATIC_INSTANCE_TRANSFORMS, { value: true, configurable: true });
  return array;
}

interface Chunk {
  readonly members: Uint32Array;
  readonly center: [number, number, number];
  readonly radius: number;
  visible: boolean;
  evaluated: boolean;
  /** Static: the chunk's level. */
  level: number;
  /** Per level: member instance indices (CPU path). */
  buckets: Uint32Array[];
  /** Bumps when bucket membership changes. */
  version: number;
}

interface MeshLevel {
  readonly geometry: Geometry;
  readonly template: number;
  readonly local: ArrayLike<number>;
  readonly material?: RenderItem["material"];
}

interface MergedPart {
  readonly geometry: Geometry;
  readonly color?: Float32Array;
  readonly identity?: Float32Array;
}

interface BatchState {
  roots: Float32Array;
  colors: Float32Array | undefined;
  instanceCenters: Float64Array;
  chunks: Chunk[];
  levelOf: Int16Array;
  thresholds: number[];
  hysteresis: number;
  /** level -> meshes drawn at that level */
  meshLevels: Map<number, MeshLevel[]>;
  shadowGeometry: Map<Geometry, Geometry>;
  composed: Map<string, ComposedBucket>;
  merged: Map<string, { readonly version: number; readonly items: readonly MergedPart[] }>;
  impostor: InstanceImpostorResources | undefined;
  impostorFailed: boolean;
  owned: Set<Geometry>;
  stats: InstancedModelBatchStats;
  templateGeometries: readonly Geometry[];
  modelRadius: number;
  modelCenter: [number, number, number];
  /** WebGPU device that drew this batch (seen by the frame contributor); enables the GPU-driven path. */
  gpuDevice?: RenderDevice;
  gpu?: { readonly signature: string; readonly runtime: InstanceLodGpu; readonly device: RenderDevice };
  gpuFailed?: boolean;
  gpuNoted?: boolean;
  allMembers?: Uint32Array;
}

const states = new WeakMap<object, BatchState>();
const statsByName = new Map<string, InstancedModelBatchStats>();

/** Last-frame stats of every live batch, keyed by node name. */
export function instancedModelBatchStats(): ReadonlyMap<string, InstancedModelBatchStats> {
  return statsByName;
}

/** Release the merged and reduced geometry and impostor resources of a batch. */
export function disposeInstancedModelBatch(key: object): void {
  const state = states.get(key);
  if (!state) return;
  states.delete(key);
  for (const geometry of state.owned) { try { geometry.dispose(); } catch { /* already released */ } }
  state.owned.clear();
  try { state.impostor?.dispose(); } catch { /* already released */ }
  try { state.gpu?.runtime.dispose(); } catch { /* device already lost */ }
  if (statsByName.get(state.stats.name) === state.stats) statsByName.delete(state.stats.name);
}

function sameArray(a: Float32Array | undefined, b: Float32Array | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function columnScale(m: ArrayLike<number>, offset: number): number {
  return Math.max(
    Math.hypot(m[offset]!, m[offset + 1]!, m[offset + 2]!),
    Math.hypot(m[offset + 4]!, m[offset + 5]!, m[offset + 6]!),
    Math.hypot(m[offset + 8]!, m[offset + 9]!, m[offset + 10]!)
  );
}

function transformPoint(m: ArrayLike<number>, offset: number, p: readonly number[]): [number, number, number] {
  const x = p[0]!, y = p[1]!, z = p[2]!;
  return [
    m[offset]! * x + m[offset + 4]! * y + m[offset + 8]! * z + m[offset + 12]!,
    m[offset + 1]! * x + m[offset + 5]! * y + m[offset + 9]! * z + m[offset + 13]!,
    m[offset + 2]! * x + m[offset + 6]! * y + m[offset + 10]! * z + m[offset + 14]!
  ];
}

function modelSphere(templates: readonly RenderItem[], locals: readonly ArrayLike<number>[]): { center: [number, number, number]; radius: number } {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  templates.forEach((template, index) => {
    const bounds = template.geometry.bounds;
    const local = locals[index] ?? IDENTITY;
    for (let corner = 0; corner < 8; corner += 1) {
      const p = transformPoint(local, 0, [
        corner & 1 ? bounds.max[0] : bounds.min[0],
        corner & 2 ? bounds.max[1] : bounds.min[1],
        corner & 4 ? bounds.max[2] : bounds.min[2]
      ]);
      for (let axis = 0; axis < 3; axis += 1) { min[axis] = Math.min(min[axis]!, p[axis]!); max[axis] = Math.max(max[axis]!, p[axis]!); }
    }
  });
  if (!Number.isFinite(min[0]!)) return { center: [0, 0, 0], radius: 0.5 };
  const center: [number, number, number] = [(min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2];
  return { center, radius: Math.max(1e-3, Math.hypot(max[0]! - center[0], max[1]! - center[1], max[2]! - center[2])) };
}

function frustumPlanes(vp: ArrayLike<number>): Float64Array {
  const m = (c: number, r: number) => vp[c * 4 + r]!;
  const planes = new Float64Array(24);
  const rows = [0, 1, 2].map((r) => [m(0, r), m(1, r), m(2, r), m(3, r)]);
  const w = [m(0, 3), m(1, 3), m(2, 3), m(3, 3)];
  const sets = [
    w.map((v, i) => v + rows[0]![i]!), w.map((v, i) => v - rows[0]![i]!),
    w.map((v, i) => v + rows[1]![i]!), w.map((v, i) => v - rows[1]![i]!),
    w.map((v, i) => v + rows[2]![i]!), w.map((v, i) => v - rows[2]![i]!)
  ];
  sets.forEach((plane, index) => {
    const length = Math.hypot(plane[0]!, plane[1]!, plane[2]!) || 1;
    for (let c = 0; c < 4; c += 1) planes[index * 4 + c] = plane[c]! / length;
  });
  return planes;
}

function sphereVisible(planes: Float64Array, c: readonly number[], r: number): boolean {
  for (let p = 0; p < 6; p += 1) {
    const d = planes[p * 4]! * c[0]! + planes[p * 4 + 1]! * c[1]! + planes[p * 4 + 2]! * c[2]! + planes[p * 4 + 3]!;
    if (d < -r) return false;
  }
  return true;
}

/** Same rule as `selectAuraRootLodLevel`: level `thresholds.length` is the band beyond the last level. */
export function selectInstanceLevel(distance: number, thresholds: readonly number[], previous: number, hysteresis: number): number {
  const count = thresholds.length;
  if (previous < 0 || previous > count) {
    for (let k = 0; k < count; k += 1) if (distance <= thresholds[k]!) return k;
    return count;
  }
  let selected = previous;
  while (selected < count && distance > thresholds[selected]! + hysteresis) selected += 1;
  if (selected > previous) return selected;
  while (selected > 0 && distance < Math.max(0, thresholds[selected - 1]! - hysteresis)) selected -= 1;
  return selected;
}

function buildChunks(state: BatchState, chunkSize: number | undefined): Chunk[] {
  const count = state.roots.length / 16;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < count; i += 1) {
    const key = chunkSize ? `${Math.floor(state.instanceCenters[i * 3]! / chunkSize)},${Math.floor(state.instanceCenters[i * 3 + 2]! / chunkSize)}` : "all";
    let list = groups.get(key);
    if (!list) groups.set(key, list = []);
    list.push(i);
  }
  const chunks: Chunk[] = [];
  for (const members of groups.values()) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    let maxRadius = 0;
    for (const i of members) {
      for (let axis = 0; axis < 3; axis += 1) {
        const v = state.instanceCenters[i * 3 + axis]!;
        if (v < min[axis]!) min[axis] = v;
        if (v > max[axis]!) max[axis] = v;
      }
      maxRadius = Math.max(maxRadius, state.modelRadius * columnScale(state.roots, i * 16));
    }
    const center: [number, number, number] = [(min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2];
    chunks.push({
      members: Uint32Array.from(members),
      center,
      radius: Math.hypot(max[0]! - center[0], max[1]! - center[1], max[2]! - center[2]) + maxRadius,
      visible: true,
      evaluated: false,
      level: -1,
      buckets: [],
      version: 0
    });
  }
  return chunks;
}

function levelGeometry(actor: TypedGLBActor, base: Geometry, level: number, owned: Set<Geometry>): Geometry | null {
  if (level === 0) return base;
  const key = `${level}`;
  const perBase = reducedCache.get(base) ?? new Map<string, Geometry | null>();
  reducedCache.set(base, perBase);
  if (perBase.has(key)) return perBase.get(key)!;
  let result: Geometry | null;
  const remap = typedGLBActorLodRemap(actor, base, level);
  if (remap && level <= remap.levels) {
    result = remap.geometry;
  } else if (remap) {
    const coarsest = typedGLBActorLodRemap(actor, base, remap.levels)?.geometry ?? base;
    result = coarsest ? clusteredLodGeometry(coarsest, 0.5 ** (level - remap.levels)) : null;
  } else {
    result = isReducibleGeometry(base) ? clusteredLodGeometry(base, 0.5 ** level) : base;
  }
  // Reductions are owned by the batch; MSFT_lod level geometry belongs to the actor's pipeline.
  if (result && result !== base && (!remap || level > remap.levels)) owned.add(result);
  perBase.set(key, result);
  return result;
}

/** Reduced levels are shared by every batch drawing the same base geometry (same asset). */
const reducedCache = new WeakMap<Geometry, Map<string, Geometry | null>>();

function meshesAtLevel(state: BatchState, input: InstanceBatchFrameInput, level: number): MeshLevel[] {
  const cached = state.meshLevels.get(level);
  if (cached) return cached;
  const meshes: MeshLevel[] = [];
  input.templates.forEach((template, index) => {
    const geometry = levelGeometry(input.actor, template.geometry, level, state.owned);
    if (geometry) meshes.push({ geometry, template: index, local: input.locals[index] ?? IDENTITY });
    if (level > 0) {
      const remap = typedGLBActorLodRemap(input.actor, template.geometry, level);
      for (const extra of remap?.extra ?? []) {
        meshes.push({ geometry: extra.geometry, template: index, local: input.locals[index] ?? IDENTITY, ...(extra.material ? { material: extra.material } : {}) });
      }
    }
  });
  state.meshLevels.set(level, meshes);
  return meshes;
}

function shadowGeometryFor(state: BatchState, input: InstanceBatchFrameInput, mesh: MeshLevel, level: number): Geometry | undefined {
  // Only level 0 needs a stand-in: at LOD 1 or coarser the item's own geometry already is the LOD-1-or-coarser shadow.
  if (input.spec.shadowLod !== "lod1" || level >= 1) return undefined;
  const cached = state.shadowGeometry.get(mesh.geometry);
  if (cached) return cached === mesh.geometry ? undefined : cached;
  const lod1 = levelGeometry(input.actor, input.templates[mesh.template]!.geometry, 1, state.owned);
  let shadow: Geometry;
  if (lod1 && sameVertexLayout(lod1, mesh.geometry)) shadow = lod1;
  else {
    // An MSFT_lod level with another vertex layout: reduce the level-0 mesh instead, which keeps its layout.
    shadow = clusteredLodGeometry(mesh.geometry, 0.5);
    if (shadow !== mesh.geometry) state.owned.add(shadow);
  }
  state.shadowGeometry.set(mesh.geometry, shadow);
  return shadow === mesh.geometry ? undefined : shadow;
}

function composeInto(out: Float32Array, at: number, root: ArrayLike<number>, rootOffset: number, local: ArrayLike<number>): void {
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[at + c * 4 + r] = root[rootOffset + r]! * local[c * 4]! + root[rootOffset + 4 + r]! * local[c * 4 + 1]!
        + root[rootOffset + 8 + r]! * local[c * 4 + 2]! + root[rootOffset + 12 + r]! * local[c * 4 + 3]!;
    }
  }
}

interface ComposedBucket {
  readonly version: number;
  readonly transforms: Float32Array;
  readonly colors?: Float32Array;
  /** Stable per-draw views, so the renderer's instance upload cache sees the same arrays every frame. */
  readonly slices: Map<number, { readonly transforms: Float32Array; readonly colors?: Float32Array }>;
}

function composedFor(state: BatchState, key: string, version: number, members: Uint32Array, local: ArrayLike<number>): ComposedBucket {
  const cached = state.composed.get(key);
  if (cached && cached.version === version) return cached;
  const transforms = new Float32Array(members.length * 16);
  for (let i = 0; i < members.length; i += 1) composeInto(transforms, i * 16, state.roots, members[i]! * 16, local);
  let colors: Float32Array | undefined;
  if (state.colors) {
    colors = new Float32Array(members.length * 4);
    for (let i = 0; i < members.length; i += 1) colors.set(state.colors.subarray(members[i]! * 4, members[i]! * 4 + 4), i * 4);
  }
  const entry: ComposedBucket = { version, transforms: markStatic(transforms), ...(colors ? { colors } : {}), slices: new Map() };
  state.composed.set(key, entry);
  return entry;
}

function sliceOf(bucket: ComposedBucket, start: number, end: number): { readonly transforms: Float32Array; readonly colors?: Float32Array } {
  if (start === 0 && end * 16 === bucket.transforms.length) return bucket;
  let slice = bucket.slices.get(start);
  if (!slice) {
    slice = {
      transforms: markStatic(bucket.transforms.subarray(start * 16, end * 16)),
      ...(bucket.colors ? { colors: bucket.colors.subarray(start * 4, end * 4) } : {})
    };
    bucket.slices.set(start, slice);
  }
  return slice;
}

function splitRanges(count: number, maxPerDraw: number): [number, number][] {
  if (!(maxPerDraw < count)) return [[0, count]];
  const ranges: [number, number][] = [];
  for (let start = 0; start < count; start += maxPerDraw) ranges.push([start, Math.min(count, start + maxPerDraw)]);
  return ranges;
}

function ensureImpostor(state: BatchState, input: InstanceBatchFrameInput): InstanceImpostorResources | undefined {
  if (state.impostor || state.impostorFailed) return state.impostor;
  const wantsImpostor = input.spec.impostor !== undefined || input.spec.shadowLod === "impostor";
  if (!wantsImpostor) return undefined;
  const atlas = input.spec.impostor?.atlas ?? "auto";
  if (atlas !== "auto") {
    const load = input.loadTextures ?? ((material: AuraCustomShaderMaterial, spec: AuraMaterialSpec) => createModelCustomMaterialTextureWork(input.name, material, spec, atlas.request ? { request: atlas.request } : {}));
    const created = createAssetInstanceImpostor(atlas, input.name, load);
    if (!("error" in created)) { state.impostor = created; return created; }
    input.warn(`IMPOSTOR_ATLAS_METADATA_INVALID: instances.model "${input.name}": ${created.error}; baking the impostor from the mesh instead.`);
  }
  const items = input.templates.map((template, index) => ({ geometry: template.geometry, material: template.material, modelMatrix: input.locals[index] ?? IDENTITY, ...(template.geometryMatrix ? { geometryMatrix: template.geometryMatrix } : {}) }));
  const mesh = impostorMeshFromItems(items);
  if (!mesh) {
    state.impostorFailed = true;
    input.warn(`IMPOSTOR_BAKE_UNAVAILABLE: instances.model "${input.name}" has no triangle mesh to bake an impostor from; the impostor band draws the coarsest mesh level instead.`);
    return undefined;
  }
  const baker = new OctahedralImpostorBaker({ views: input.spec.impostor?.views ?? 64, tileResolution: input.spec.impostor?.tileResolution ?? 32, mipLevels: 1, coverageMips: false });
  state.impostor = createBakedInstanceImpostor(baker.bake(mesh), input.name);
  return state.impostor;
}

function impostorLighting(input: InstanceBatchFrameInput): { sunDirection: [number, number, number]; sunColor: [number, number, number]; skyColor: [number, number, number] } {
  const sun = input.lights.find((light) => light.kind === "directional");
  const sunDirection: [number, number, number] = sun ? [-sun.direction[0], -sun.direction[1], -sun.direction[2]] : [0.46, 0.78, 0.42];
  const length = Math.hypot(...sunDirection) || 1;
  // PBR direct diffuse is albedo / pi * irradiance; the card shades albedo * sunColor * N.L.
  const sunColor: [number, number, number] = sun ? [sun.color[0] * sun.intensity / Math.PI, sun.color[1] * sun.intensity / Math.PI, sun.color[2] * sun.intensity / Math.PI] : [0, 0, 0];
  const env = input.environment;
  const ambient = env ? env.intensity * (env.environmentMapIntensity ?? 1) : 0.3;
  const skyColor: [number, number, number] = env ? [env.color[0] * ambient, env.color[1] * ambient, env.color[2] * ambient] : [0.3, 0.3, 0.3];
  return { sunDirection: [sunDirection[0] / length, sunDirection[1] / length, sunDirection[2] / length], sunColor, skyColor };
}

/**
 * The render items for one `instances.model` batch this frame. `key` identifies the batch across frames (its
 * runtime entry); state such as chunking, reduced levels, merged meshes and the impostor atlas lives under it.
 */
export function expandInstancedModelBatch(key: object, input: InstanceBatchFrameInput): RenderItem[] {
  const count = input.roots.length / 16;
  let state = states.get(key);
  const lod = input.lod;
  const impostorOn = input.spec.impostor !== undefined;
  if (!state || !sameArray(state.roots, input.roots) || !sameArray(state.colors, input.colors) || state.templateGeometries.length !== input.templates.length
      || state.templateGeometries.some((geometry, index) => geometry !== input.templates[index]!.geometry)) {
    if (state) {
      try { state.gpu?.runtime.dispose(); } catch { /* device already lost */ }
      // Keep reduced levels and the impostor across instance edits; drop merged and composed buffers.
      for (const entry of state.merged.values()) for (const merged of entry.items) { state.owned.delete(merged.geometry); merged.geometry.dispose(); }
    }
    // Per-instance LOD replaces the actor-wide MSFT_lod selection: keep the actor's own draw at level 0.
    if (lod) getTypedGLBActorLod(input.actor)?.setLevel(0);
    const sphere = modelSphere(input.templates, input.locals);
    const centers = new Float64Array(count * 3);
    for (let i = 0; i < count; i += 1) centers.set(transformPoint(input.roots, i * 16, sphere.center), i * 3);
    const averageScale = count ? Array.from({ length: count }, (_, i) => columnScale(input.roots, i * 16)).reduce((a, b) => a + b, 0) / count : 1;
    const thresholds = lod ? lod.levels.map((level) => level.maxDistance)
      : [impostorOn ? input.spec.impostor!.distance ?? sphere.radius * averageScale * 10 : Infinity];
    const previous = state;
    state = {
      roots: input.roots,
      colors: input.colors,
      instanceCenters: centers,
      chunks: [],
      levelOf: new Int16Array(count).fill(-1),
      thresholds,
      hysteresis: lod?.hysteresis ?? (lod ? 0 : thresholds[0]! * 0.05),
      meshLevels: previous?.meshLevels ?? new Map(),
      shadowGeometry: previous?.shadowGeometry ?? new Map(),
      composed: new Map(),
      merged: new Map(),
      impostor: previous?.impostor,
      impostorFailed: previous?.impostorFailed ?? false,
      owned: previous?.owned ?? new Set(),
      stats: previous?.stats ?? emptyStats(input.name),
      ...(previous?.gpuDevice ? { gpuDevice: previous.gpuDevice } : {}),
      templateGeometries: input.templates.map((template) => template.geometry),
      modelRadius: sphere.radius,
      modelCenter: sphere.center
    };
    if (!previous || previous.templateGeometries.some((geometry, index) => geometry !== input.templates[index]?.geometry)) {
      state.meshLevels = new Map();
      state.shadowGeometry = new Map();
    }
    state.chunks = buildChunks(state, input.spec.chunkSize);
    states.set(key, state);
  }
  const levelCount = state.thresholds.length;
  const planes = frustumPlanes(input.viewProjection);
  const camera = input.cameraPosition;
  const merge = input.spec.static === true && !input.forceInstanced;
  const impostor = impostorOn || input.spec.shadowLod === "impostor" ? ensureImpostor(state, input) : undefined;
  if (impostor) impostor.setLighting(impostorLighting(input));
  const impostorDrawable = impostor !== undefined && impostor.ready;
  for (const warning of impostor?.warnings ?? []) input.warn(warning);

  if (!merge) {
    const gpuItems = gpuBatchItems(state, input, key, impostorOn, impostorDrawable);
    if (gpuItems) return gpuItems;
  }

  // 1-2: visibility and level selection.
  let visibleChunks = 0;
  for (const chunk of state.chunks) {
    chunk.visible = sphereVisible(planes, chunk.center, chunk.radius);
    if (chunk.visible) visibleChunks += 1;
    if (!chunk.visible && chunk.evaluated) continue;
    if (merge) {
      const distance = Math.max(0, Math.hypot(chunk.center[0] - camera[0], chunk.center[1] - camera[1], chunk.center[2] - camera[2]) - chunk.radius);
      const next = selectInstanceLevel(distance, state.thresholds, chunk.level, state.hysteresis);
      if (next !== chunk.level || !chunk.evaluated) { chunk.level = next; chunk.version += 1; }
      chunk.evaluated = true;
      continue;
    }
    let changed = !chunk.evaluated;
    for (let i = 0; i < chunk.members.length; i += 1) {
      const index = chunk.members[i]!;
      const cx = state.instanceCenters[index * 3]! - camera[0], cy = state.instanceCenters[index * 3 + 1]! - camera[1], cz = state.instanceCenters[index * 3 + 2]! - camera[2];
      const next = selectInstanceLevel(Math.hypot(cx, cy, cz), state.thresholds, state.levelOf[index]!, state.hysteresis);
      if (next !== state.levelOf[index]) { state.levelOf[index] = next; changed = true; }
    }
    if (changed) {
      const lists: number[][] = Array.from({ length: levelCount + 1 }, () => []);
      for (let i = 0; i < chunk.members.length; i += 1) lists[state.levelOf[chunk.members[i]!]!]!.push(chunk.members[i]!);
      chunk.buckets = lists.map((list) => Uint32Array.from(list));
      chunk.version += 1;
    }
    chunk.evaluated = true;
  }

  // 3-4: items.
  const out: RenderItem[] = [];
  const levelCounts = new Array<number>(levelCount).fill(0);
  let impostorCount = 0, culled = 0, shadowCasters = 0;
  const maxPerDraw = input.spec.maxInstancesPerDraw ?? DEFAULT_MAX_PER_DRAW;
  const shadowLod = input.spec.shadowLod ?? "none";
  state.chunks.forEach((chunk, chunkIndex) => {
    if (!chunk.visible) culled += chunk.members.length;
    const buckets: Uint32Array[] = merge
      ? Array.from({ length: levelCount + 1 }, (_, level) => level === chunk.level ? chunk.members : new Uint32Array(0))
      : chunk.buckets;
    for (let level = 0; level <= levelCount; level += 1) {
      const members = buckets[level];
      if (!members || members.length === 0) continue;
      const impostorBand = level === levelCount;
      if (impostorBand && !impostorOn) { if (chunk.visible) culled += members.length; continue; }
      if (chunk.visible) {
        if (impostorBand) impostorCount += members.length;
        else levelCounts[level] += members.length;
      }
      if (impostorBand && impostorDrawable) {
        const roots = composedFor(state, `imp:${chunkIndex}`, chunk.version, members, IDENTITY);
        for (const [start, end] of splitRanges(members.length, maxPerDraw)) {
          const castShadow = input.templates.some((template) => template.castShadow !== false);
          if (castShadow) shadowCasters += 1;
          out.push(impostorItem(input.templates[0] ?? {}, impostor!.cardGeometry, impostor!.cardMaterial, sliceOf(roots, start, end).transforms,
            `instances:${input.name}:impostor:c${chunkIndex}:${start}`, castShadow));
        }
        continue;
      }
      // Mesh levels; an impostor band that is not ready yet draws the coarsest mesh level instead.
      const meshLevel = impostorBand ? levelCount - 1 : level;
      const meshes = meshesAtLevel(state, input, meshLevel);
      if (merge) {
        meshes.forEach((mesh, meshIndex) => {
          const template = input.templates[mesh.template]!;
          const mergedKey = `${chunkIndex}:${meshLevel}:${meshIndex}`;
          let merged = state!.merged.get(mergedKey);
          if (!merged || merged.version !== chunk.version) {
            if (merged) for (const old of merged.items) { state!.owned.delete(old.geometry); old.geometry.dispose(); }
            merged = { version: chunk.version, items: buildMerged(state!, members, mesh, template) };
            state!.merged.set(mergedKey, merged);
          }
          const shadow = shadowLod === "lod1" && meshLevel === 0 ? mergedShadow(state!, input, chunkIndex, chunk.version, members, mesh, template) : undefined;
          merged.items.forEach((part, partIndex) => {
            const castShadow = template.castShadow !== false && shadowLod !== "impostor";
            if (castShadow) shadowCasters += 1;
            out.push({
              ...template,
              ...(mesh.material ? { material: mesh.material } : {}),
              geometry: part.geometry,
              // Every draw of a batch shares its template's object key; temporal history needs one per drawn set.
              temporalObjectKey: part.geometry,
              modelMatrix: IDENTITY,
              ...(part.color && part.identity ? { instanceTransforms: part.identity, instanceColors: part.color } : {}),
              ...(shadow?.[partIndex] ? { shadowGeometry: shadow[partIndex] } : {}),
              castShadow,
              lodLevel: meshLevel,
              label: `${template.label ?? "instances"}:static:c${chunkIndex}:lod${meshLevel}:${meshIndex}:${partIndex}`
            } as RenderItem);
          });
        });
      } else {
        meshes.forEach((mesh, meshIndex) => {
          const template = input.templates[mesh.template]!;
          const composed = composedFor(state!, `${chunkIndex}:${level}:${meshIndex}`, chunk.version, members, mesh.local);
          const shadowGeometry = shadowGeometryFor(state!, input, mesh, meshLevel);
          for (const [start, end] of splitRanges(members.length, maxPerDraw)) {
            const castShadow = template.castShadow !== false && shadowLod !== "impostor";
            if (castShadow) shadowCasters += 1;
            out.push({
              ...template,
              ...(mesh.material ? { material: mesh.material } : {}),
              geometry: mesh.geometry,
              modelMatrix: IDENTITY,
              ...(() => { const slice = sliceOf(composed, start, end); return { instanceTransforms: slice.transforms, temporalObjectKey: slice.transforms, ...(slice.colors ? { instanceColors: slice.colors } : {}) }; })(),
              ...(shadowGeometry ? { shadowGeometry } : {}),
              castShadow,
              lodLevel: meshLevel,
              label: `${template.label ?? "instances"}:lod${meshLevel}:c${chunkIndex}:${meshIndex}:${start}`
            } as RenderItem);
          }
        });
      }
      // shadowLod "impostor": caster-only cards for the mesh-band instances.
      if (shadowLod === "impostor" && impostorDrawable && input.templates.some((template) => template.castShadow !== false)) {
        const roots = composedFor(state, `shadow:${chunkIndex}:${level}`, chunk.version, members, IDENTITY);
        for (const [start, end] of splitRanges(members.length, maxPerDraw)) {
          shadowCasters += 1;
          out.push(impostorItem(input.templates[0] ?? {}, impostor!.proxyGeometry, impostor!.proxyMaterial, sliceOf(roots, start, end).transforms,
            `instances:${input.name}:impostor-shadow:c${chunkIndex}:lod${level}:${start}`, true));
        }
      }
    }
  });
  const stats: InstancedModelBatchStats = {
    name: input.name,
    instances: count,
    chunks: state.chunks.length,
    visibleChunks,
    levels: levelCounts,
    impostor: impostorCount,
    culled,
    shadowCasters,
    draws: out.length,
    mergedGeometries: [...state.merged.values()].reduce((sum, entry) => sum + entry.items.length, 0),
    impostorReady: impostorDrawable,
    path: "cpu"
  };
  state.stats = stats;
  statsByName.set(input.name, stats);
  // Lets the frame contributor see which device draws this batch (the GPU-driven path starts on the next frame).
  if (!merge && !state.gpuDevice && !state.gpuFailed) for (const item of out) (item as unknown as Record<symbol, unknown>)[GPU_BATCH] = { key };
  return out;
}

function emptyStats(name: string): InstancedModelBatchStats {
  return { name, instances: 0, chunks: 0, visibleChunks: 0, levels: [], impostor: 0, culled: 0, shadowCasters: 0, draws: 0, mergedGeometries: 0, impostorReady: false, path: "cpu" };
}

function colorKey(colors: Float32Array | undefined, index: number): string {
  if (!colors) return "";
  return `${colors[index * 4]},${colors[index * 4 + 1]},${colors[index * 4 + 2]},${colors[index * 4 + 3]}`;
}

/** Merge a chunk's instances of one mesh: one geometry per distinct instance colour, each capped in vertices. */
function buildMerged(state: BatchState, members: Uint32Array, mesh: MeshLevel, template: RenderItem, perGeometryVertices?: number): MergedPart[] {
  const groups = new Map<string, number[]>();
  for (const index of members) {
    const key = colorKey(state.colors, index);
    let list = groups.get(key);
    if (!list) groups.set(key, list = []);
    list.push(index);
  }
  const perGeometry = Math.max(1, Math.floor(MAX_MERGED_VERTICES / Math.max(1, perGeometryVertices ?? mesh.geometry.vertexBuffer.vertexCount)));
  const out: MergedPart[] = [];
  for (const [key, list] of groups) {
    for (let start = 0; start < list.length; start += perGeometry) {
      const slice = list.slice(start, start + perGeometry);
      const matrices = new Float32Array(slice.length * 16);
      slice.forEach((index, i) => composeInto(matrices, i * 16, state.roots, index * 16, mesh.local));
      const geometry = isReducibleGeometry(mesh.geometry) ? mergeInstancedGeometry(mesh.geometry, matrices, template.geometryMatrix) : undefined;
      if (!geometry) continue;
      state.owned.add(geometry);
      const color = key && state.colors ? Float32Array.from(state.colors.subarray(slice[0]! * 4, slice[0]! * 4 + 4)) : undefined;
      out.push({ geometry, ...(color ? { color, identity: markStatic(new Float32Array(IDENTITY)) } : {}) });
    }
  }
  return out;
}

function mergedShadow(state: BatchState, input: InstanceBatchFrameInput, chunkIndex: number, version: number, members: Uint32Array, mesh: MeshLevel, template: RenderItem): (Geometry | undefined)[] | undefined {
  const lod1 = levelGeometry(input.actor, input.templates[mesh.template]!.geometry, 1, state.owned);
  if (!lod1 || lod1 === mesh.geometry) return undefined;
  const key = `shadow:${chunkIndex}:${mesh.template}`;
  let merged = state.merged.get(key);
  if (!merged || merged.version !== version) {
    if (merged) for (const old of merged.items) { state.owned.delete(old.geometry); old.geometry.dispose(); }
    // Same grouping as the visible merge (same colour groups and per-geometry instance split), so parts line up.
    merged = { version, items: buildMerged(state, members, { ...mesh, geometry: lod1 }, template, mesh.geometry.vertexBuffer.vertexCount) };
    state.merged.set(key, merged);
  }
  return merged.items.map((item) => item.geometry);
}


// ------------------------------------------------------------------ WebGPU GPU-driven path

const GPU_BATCH = Symbol.for("aura3d.instancesModel.gpuBatch");

interface GpuBatchTag {
  readonly key: object;
  readonly job?: { readonly gpu: InstanceLodGpu; readonly device: RenderDevice; readonly eye: readonly [number, number, number] };
}

interface GpuDrawSpec {
  readonly geometry: Geometry;
  readonly shadowGeometry?: Geometry;
  readonly material?: RenderItem["material"];
  readonly template: RenderItem;
  readonly local: ArrayLike<number>;
  readonly color: number;
  readonly shadow?: number;
  readonly lodLevel?: number;
  readonly label: string;
}

function indexCountOf(geometry: Geometry): number {
  return geometry.indexBuffer?.count ?? geometry.vertexBuffer.vertexCount;
}

function determinantSign(m: ArrayLike<number>, o: number): number {
  const a = m[o]!, b = m[o + 1]!, c = m[o + 2]!, d = m[o + 4]!, e = m[o + 5]!, f = m[o + 6]!, g = m[o + 8]!, h = m[o + 9]!, i = m[o + 10]!;
  return Math.sign(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g));
}

function uniformHandedness(roots: Float32Array): boolean {
  const first = determinantSign(roots, 0);
  for (let o = 16; o < roots.length; o += 16) if (determinantSign(roots, o) !== first) return false;
  return true;
}

function gpuPlan(state: BatchState, input: InstanceBatchFrameInput, impostorOn: boolean, impostorDrawable: boolean): { readonly buckets: InstanceLodGpuBucket[]; readonly draws: GpuDrawSpec[]; readonly signature: string } {
  const levelCount = state.thresholds.length;
  const shadowLod = input.spec.shadowLod ?? "none";
  const buckets: InstanceLodGpuBucket[] = [];
  const draws: GpuDrawSpec[] = [];
  const bucket = (minLevel: number, maxLevel: number, local: ArrayLike<number>, needsView: boolean, geometry: Geometry): number => {
    buckets.push({ minLevel, maxLevel, local, needsView, indexCount: indexCountOf(geometry) });
    return buckets.length - 1;
  };
  for (let level = 0; level < levelCount; level += 1) {
    // The far band without a drawable impostor draws the coarsest mesh, like the CPU path.
    const maxLevel = level === levelCount - 1 && impostorOn && !impostorDrawable ? levelCount : level;
    meshesAtLevel(state, input, level).forEach((mesh, meshIndex) => {
      const template = input.templates[mesh.template]!;
      const shadowGeometry = shadowGeometryFor(state, input, mesh, level);
      const casts = template.castShadow !== false && shadowLod !== "impostor";
      draws.push({
        geometry: mesh.geometry,
        ...(shadowGeometry ? { shadowGeometry } : {}),
        ...(mesh.material ? { material: mesh.material } : {}),
        template,
        local: mesh.local,
        color: bucket(level, maxLevel, mesh.local, true, mesh.geometry),
        ...(casts ? { shadow: bucket(level, maxLevel, mesh.local, false, shadowGeometry ?? mesh.geometry) } : {}),
        lodLevel: level,
        label: `${template.label ?? "instances"}:gpu:lod${level}:${meshIndex}`
      });
    });
  }
  const impostor = state.impostor;
  const template0 = input.templates[0];
  if (impostor && impostorDrawable && template0) {
    const casts = input.templates.some((template) => template.castShadow !== false);
    if (impostorOn) {
      draws.push({
        geometry: impostor.cardGeometry, material: impostor.cardMaterial, template: template0, local: IDENTITY,
        color: bucket(levelCount, levelCount, IDENTITY, true, impostor.cardGeometry),
        ...(casts ? { shadow: bucket(levelCount, levelCount, IDENTITY, false, impostor.cardGeometry) } : {}),
        label: `instances:${input.name}:impostor:gpu`
      });
    }
    if (shadowLod === "impostor" && casts) {
      const proxy = bucket(0, levelCount - 1, IDENTITY, false, impostor.proxyGeometry);
      draws.push({ geometry: impostor.proxyGeometry, material: impostor.proxyMaterial, template: template0, local: IDENTITY, color: proxy, shadow: proxy, label: `instances:${input.name}:impostor-shadow:gpu` });
    }
  }
  const signature = JSON.stringify([buckets.map((b) => [b.minLevel, b.maxLevel, b.needsView, b.indexCount, Array.from(b.local)]), input.spec.maxInstancesPerDraw ?? null, state.thresholds, state.hysteresis]);
  return { buckets, draws, signature };
}

function chunkLayout(state: BatchState): { readonly chunkOf: Uint32Array; readonly spheres: Float32Array } {
  const chunkOf = new Uint32Array(state.roots.length / 16);
  const spheres = new Float32Array(state.chunks.length * 4);
  state.chunks.forEach((chunk, index) => {
    for (const member of chunk.members) chunkOf[member] = index;
    spheres.set([chunk.center[0], chunk.center[1], chunk.center[2], chunk.radius], index * 4);
  });
  return { chunkOf, spheres };
}

function gpuBatchItems(state: BatchState, input: InstanceBatchFrameInput, key: object, impostorOn: boolean, impostorDrawable: boolean): RenderItem[] | undefined {
  const device = state.gpuDevice;
  if (!device || state.gpuFailed) return undefined;
  if ((device as { readonly contextLost?: boolean }).contextLost) {
    // A lost device: back to the CPU path; the contributor re-arms GPU mode on the restored device.
    try { state.gpu?.runtime.dispose(); } catch { /* lost */ }
    state.gpu = undefined;
    state.gpuDevice = undefined;
    return undefined;
  }
  if (!uniformHandedness(state.roots)) return undefined;
  const plan = gpuPlan(state, input, impostorOn, impostorDrawable);
  if (!state.gpu || state.gpu.signature !== plan.signature || state.gpu.device !== device) {
    try { state.gpu?.runtime.dispose(); } catch { /* lost */ }
    state.gpu = undefined;
    const { chunkOf, spheres } = chunkLayout(state);
    const setup = {
      roots: state.roots, ...(state.colors ? { colors: state.colors } : {}), chunkOf, chunkSpheres: spheres,
      modelCenter: state.modelCenter, modelRadius: state.modelRadius, thresholds: state.thresholds, hysteresis: state.hysteresis,
      buckets: plan.buckets, maxPerDraw: input.spec.maxInstancesPerDraw ?? Infinity
    };
    const reason = instanceLodGpuUnsupported(device, setup);
    if (reason) {
      state.gpuFailed = true;
      if (!state.gpuNoted) { state.gpuNoted = true; input.warn(`INSTANCE_LOD_GPU_PATH_UNAVAILABLE: instances.model "${input.name}" selects LOD on the CPU on this WebGPU device (${reason}).`); }
      return undefined;
    }
    try {
      state.gpu = { signature: plan.signature, runtime: new InstanceLodGpu(device, setup), device };
    } catch (error) {
      state.gpuFailed = true;
      input.warn(`INSTANCE_LOD_GPU_PATH_UNAVAILABLE: instances.model "${input.name}" selects LOD on the CPU: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }
  const gpu = state.gpu.runtime;
  const tag: GpuBatchTag = { key, job: { gpu, device, eye: [input.cameraPosition[0], input.cameraPosition[1], input.cameraPosition[2]] } };
  const allMembers = state.allMembers ??= Uint32Array.from({ length: state.roots.length / 16 }, (_, i) => i);
  const out: RenderItem[] = [];
  for (const spec of plan.draws) {
    const colorDraws = gpu.draws.filter((draw) => draw.bucket === spec.color);
    const shadowDraws = spec.shadow === undefined ? undefined : gpu.draws.filter((draw) => draw.bucket === spec.shadow);
    // The full instance list keeps bounds, counts and every non-WebGPU consumer correct.
    const full = composedFor(state, `gpu:${Array.from(spec.local).join(",")}`, 0, allMembers, spec.local);
    colorDraws.forEach((draw, split) => {
      const shadowDraw = shadowDraws?.[split];
      const item = {
        ...spec.template,
        ...(spec.material ? { material: spec.material } : {}),
        geometry: spec.geometry,
        modelMatrix: IDENTITY,
        instanceTransforms: full.transforms,
        temporalObjectKey: full.transforms,
        ...(full.colors ? { instanceColors: full.colors } : { instanceColors: undefined }),
        ...(spec.shadowGeometry ? { shadowGeometry: spec.shadowGeometry } : {}),
        gpuInstances: {
          device, matrices: draw.matrices, colors: draw.colors, indirect: draw.indirect,
          ...(shadowDraw ? { shadow: { matrices: shadowDraw.matrices, colors: shadowDraw.colors, indirect: shadowDraw.indirect } } : {})
        },
        castShadow: shadowDraw !== undefined,
        receiveShadow: spec.label.includes(":impostor") ? false : spec.template.receiveShadow,
        // The compute pass culls per instance and per chunk for every view.
        frustumCulled: false,
        ...(spec.lodLevel !== undefined ? { lodLevel: spec.lodLevel } : {}),
        label: `${spec.label}:${split}`
      } as RenderItem;
      (item as unknown as Record<symbol, unknown>)[GPU_BATCH] = tag;
      out.push(item);
    });
  }
  const stats: InstancedModelBatchStats = {
    name: input.name, instances: state.roots.length / 16, chunks: state.chunks.length, visibleChunks: -1, levels: [], impostor: -1, culled: -1,
    shadowCasters: out.filter((item) => item.castShadow).length, draws: out.length, mergedGeometries: 0, impostorReady: impostorDrawable, path: "gpu"
  };
  state.stats = stats;
  statsByName.set(input.name, stats);
  return out;
}

/**
 * Frame contributor of the GPU-driven path: on a WebGPU device it records which device draws each batch (switching
 * the batch to the GPU path on the next frame) and, for every view, dispatches each GPU batch's cull pass with the
 * view's frustum before the view's draws.
 */
export const INSTANCE_LOD_GPU_CONTRIBUTOR: FrameContributor = {
  id: "prd05.instanceLodGpu",
  owner: "prd05",
  flag: "A3D_QR_ASSETS_LOD",
  phases: ["collect"],
  order: 5,
  collect(items, ctx) {
    if (ctx.device.kind !== "webgpu") return items;
    const dispatched = new Set<InstanceLodGpu>();
    const viewProjection = ctx.rasterViewProjectionMatrix ?? ctx.camera?.viewProjectionMatrix;
    for (const item of items) {
      const tag = (item as unknown as Record<symbol, GpuBatchTag | undefined>)[GPU_BATCH];
      if (!tag) continue;
      if (tag.job) {
        if (tag.job.device !== ctx.device || dispatched.has(tag.job.gpu) || !viewProjection) continue;
        dispatched.add(tag.job.gpu);
        tag.job.gpu.dispatch(tag.job.eye, viewProjection);
        continue;
      }
      const state = states.get(tag.key);
      if (state && !state.gpuDevice && !state.gpuFailed) state.gpuDevice = ctx.device;
    }
    return items;
  }
};

let releaseGpuContributor: (() => void) | undefined;
releaseGpuContributor ??= registerFrameContributor(INSTANCE_LOD_GPU_CONTRIBUTOR);
void releaseGpuContributor;
