/**
 * What a scene snapshot carries besides plain data, made portable for the render worker and rebuilt there:
 * - terrain records (`world.terrain`, `world.grass`), which live in a page-side registry keyed by id;
 * - height and moisture samplers of world nodes, sent as a sampled grid over the node's area;
 * - world records built from options (interactive grass, trails, paint, rain), rebuilt by the same builder;
 * - the authoring options `setText` reshapes a text node with;
 * - custom materials whose uniforms the page changes in place (`material.forceField().hit()`), tagged so writes can follow.
 */
import type { AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";
import { exportLiveText, importLiveText } from "../nodes/text3d.js";
import { AuraWorkerError } from "./workerError.js";
import { adoptTerrainRecord, terrainRecordFor, type TerrainRecord } from "../world/terrain.js";

type AnyNode = Record<string, unknown> & { readonly kind: string; readonly id?: string; readonly options?: Record<string, unknown> };
type Sampler = (x: number, z: number) => number;

const TERRAINS_KEY = "workerTerrains";
/** Key of a tagged custom material's uniform set. */
export const WORKER_UNIFORMS_KEY = "workerUniforms";
const LIVE_TEXT_KEY = "workerLiveText";
const GRID_KIND = "aura-worker-height-grid";
const SAMPLER_KEYS = ["heightAt", "moistureAt"] as const;
/** Grid spacing in metres, and the most samples per axis. */
const GRID_SPACING = 0.25;
const GRID_MAX = 257;

interface HeightGrid {
  readonly kind: typeof GRID_KIND;
  readonly min: readonly [number, number];
  readonly max: readonly [number, number];
  readonly columns: number;
  readonly rows: number;
  readonly values: Float32Array;
}

/** The world rectangle a node samples, from the same options its compile handler reads. */
function sampledArea(node: AnyNode): { readonly min: readonly [number, number]; readonly max: readonly [number, number] } {
  const options = node.options ?? {};
  const number = (value: unknown, fallback: number): number => typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const around = (x: number, z: number, halfX: number, halfZ = halfX) => ({ min: [x - halfX, z - halfZ], max: [x + halfX, z + halfZ] }) as const;
  if (node.kind === "pcg-biome-graph" || node.kind === "pcg") {
    const bounds = (options.bounds ?? { minX: -24, minZ: -24, maxX: 24, maxZ: 24 }) as { minX: number; minZ: number; maxX: number; maxZ: number };
    return { min: [bounds.minX, bounds.minZ], max: [bounds.maxX, bounds.maxZ] };
  }
  if (node.kind === "living-understory") {
    const area = options.area as readonly number[] | undefined;
    return around(0, 0, number(area?.[0], 40) / 2, number(area?.[1], 40) / 2);
  }
  if (node.kind === "interactive-grass") {
    const position = node.position as readonly number[] | undefined;
    return around(number(position?.[0], 0), number(position?.[2], 0), number(options.radius, 48) + 1);
  }
  const radius = number(options.radius, 0);
  return around(number(options.originX, 0), number(options.originZ, 0), Math.max(radius, options.worldExtent === undefined ? 18 : Math.min(number(options.worldExtent, 96), 96) / 2));
}

function sampleGrid(sampler: Sampler, area: ReturnType<typeof sampledArea>): HeightGrid {
  const count = (span: number): number => Math.max(2, Math.min(GRID_MAX, Math.ceil(span / GRID_SPACING) + 1));
  const { min, max } = area;
  const columns = count(max[0] - min[0]);
  const rows = count(max[1] - min[1]);
  const values = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    const z = min[1] + (max[1] - min[1]) * row / (rows - 1);
    for (let column = 0; column < columns; column += 1) {
      values[row * columns + column] = sampler(min[0] + (max[0] - min[0]) * column / (columns - 1), z);
    }
  }
  return { kind: GRID_KIND, min, max, columns, rows, values };
}

function gridSampler(grid: HeightGrid): Sampler {
  const { min, max, columns, rows, values } = grid;
  return (x, z) => {
    const u = Math.max(0, Math.min(columns - 1, (x - min[0]) / (max[0] - min[0] || 1) * (columns - 1)));
    const v = Math.max(0, Math.min(rows - 1, (z - min[1]) / (max[1] - min[1] || 1) * (rows - 1)));
    const column = Math.min(columns - 2, Math.floor(u));
    const row = Math.min(rows - 2, Math.floor(v));
    const fu = u - column;
    const fv = v - row;
    const at = row * columns + column;
    return (values[at]! * (1 - fu) + values[at + 1]! * fu) * (1 - fv) + (values[at + columns]! * (1 - fu) + values[at + columns + 1]! * fu) * fv;
  };
}

type MapNodes = (scene: AuraSceneSnapshot, visit: (node: AuraSceneNode) => AuraSceneNode) => AuraSceneSnapshot;

/** Page side: replace what cannot be cloned in world nodes. Returns the scene itself when nothing needed it. */
export function exportWorldNodes(scene: AuraSceneSnapshot, mapNodes: MapNodes): AuraSceneSnapshot {
  const terrains = new Map<string, TerrainRecord>();
  const mapped = mapNodes(scene, (entry) => {
    const node = entry as unknown as AnyNode;
    const options = node.options;
    if (entry.kind === "primitive" && entry.text3D) {
      const live = exportLiveText(entry.text3D);
      return live ? { ...entry, [LIVE_TEXT_KEY]: live } as unknown as AuraSceneNode : entry;
    }
    if (node.kind === "terrain") {
      const record = terrainRecordFor(node.id!);
      if (record) terrains.set(node.id!, record);
      return entry;
    }
    if (!options || typeof options !== "object") return entry;
    let next: Record<string, unknown> | undefined;
    const terrain = options.terrain as { readonly id?: string } | undefined;
    if (terrain && typeof terrain === "object" && typeof terrain.id === "string") {
      const record = terrainRecordFor(terrain.id);
      if (record) terrains.set(terrain.id, record);
      next = { ...options, terrain: { id: terrain.id } };
    }
    for (const key of SAMPLER_KEYS) {
      const sampler = options[key];
      if (typeof sampler === "function") next = { ...(next ?? options), [key]: sampleGrid(sampler as Sampler, sampledArea(node)) };
    }
    return next ? { ...node, options: next } as unknown as AuraSceneNode : entry;
  });
  return terrains.size ? { ...mapped, [TERRAINS_KEY]: [...terrains.values()] } as AuraSceneSnapshot : mapped;
}

const isGrid = (value: unknown): value is HeightGrid => (value as HeightGrid | undefined)?.kind === GRID_KIND;

/** Builders that register the record their compile handler needs, by node kind. */
const RECORD_BUILDERS: Readonly<Record<string, () => Promise<{ readonly has: (id: string) => boolean; readonly build: (options: never) => unknown }>>> = {
  "interactive-grass": async () => { const m = await import("../world/vegetation.js"); return { has: (id) => m.interactiveGrassRecordFor(id) !== null, build: m.worldInteractiveGrass }; },
  groundTrail: async () => { const m = await import("../world/trails.js"); return { has: (id) => m.groundTrailRecordFor(id) !== null, build: m.worldGroundTrail }; },
  paintSurface: async () => { const m = await import("../world/trails.js"); return { has: (id) => m.paintSurfaceRecordFor(id) !== null, build: m.worldPaintSurface }; },
  tireTrails: async () => { const m = await import("../world/trails.js"); return { has: (id) => m.tireTrailsRecordFor(id) !== null, build: m.effectsTireTrails }; },
  volumetricTornado: async () => { const m = await import("../world/weatherSystems.js"); return { has: (id) => m.tornadoRecordFor(id) !== null, build: m.effectsTornado }; },
  occludedRain: async () => { const m = await import("../world/weatherSystems.js"); return { has: (id) => m.occludedRainRecordFor(id) !== null, build: m.weatherRainOccluded }; },
  "living-tree": async () => { const m = await import("../world/livingWorlds.js"); return { has: (id) => m.livingTreeRecordFor(id) !== null, build: m.worldLivingTree }; }
};

/** Worker side of {@link exportWorldNodes}: samplers become functions again and every referenced record exists. */
export async function importWorldNodes(scene: AuraSceneSnapshot, mapNodes: MapNodes): Promise<AuraSceneSnapshot> {
  const { [TERRAINS_KEY]: terrains, ...rest } = scene as unknown as Record<string, unknown>;
  for (const record of (terrains as readonly TerrainRecord[] | undefined) ?? []) adoptTerrainRecord(record);
  const pending: Promise<void>[] = [];
  const mapped = mapNodes((terrains ? rest : scene) as unknown as AuraSceneSnapshot, (entry) => {
    const node = entry as unknown as AnyNode;
    const options = node.options;
    const live = node[LIVE_TEXT_KEY] as ReturnType<typeof exportLiveText>;
    if (live && entry.kind === "primitive" && entry.text3D) {
      importLiveText(entry.text3D, live);
      const { [LIVE_TEXT_KEY]: _live, ...rest } = node;
      return rest as unknown as AuraSceneNode;
    }
    let next: Record<string, unknown> | undefined;
    if (options && typeof options === "object") {
      for (const key of SAMPLER_KEYS) {
        const grid = options[key];
        if (isGrid(grid)) next = { ...(next ?? options), [key]: gridSampler(grid) };
      }
    }
    const load = RECORD_BUILDERS[node.kind];
    if (load && node.id) {
      const id = node.id;
      const built = { ...(next ?? options), id };
      pending.push(load().then(({ has, build }) => { if (!has(id)) build(built as never); }));
    }
    return next ? { ...node, options: next } as unknown as AuraSceneNode : entry;
  });
  await Promise.all(pending);
  return mapped;
}

/** Worker side: replay a page call on a world record's handle (`onWorldRecordCall`). */
export async function loadWorldRecordHandles(): Promise<(id: string, method: string, args: readonly unknown[]) => void> {
  const [vegetation, trails] = await Promise.all([import("../world/vegetation.js"), import("../world/trails.js")]);
  return (id, method, args) => {
    const record = vegetation.interactiveGrassRecordFor(id) ?? trails.groundTrailRecordFor(id) ?? trails.paintSurfaceRecordFor(id) ?? trails.tireTrailsRecordFor(id);
    const run = (record?.handle as unknown as Record<string, unknown> | undefined)?.[method];
    if (typeof run !== "function") throw new AuraWorkerError(`World record ${id} has no ${method}() in the render worker.`, "invalid-patch", "recoverable");
    (run as (...values: unknown[]) => unknown)(...args);
  };
}

// ── Custom material uniforms written in place on the page ────────────────────

type Uniforms = Record<string, { readonly type?: string; readonly value?: unknown }>;
interface TaggedUniforms { readonly tag: number; readonly uniforms: Uniforms; seen: Map<string, unknown> }

/** Page side: tags per uniform set object, stable for its lifetime, so a scene sent twice names it alike. */
const uniformTags = new WeakMap<object, number>();
let nextUniformTag = 0;
export function workerUniformTag(uniforms: object): number {
  let tag = uniformTags.get(uniforms);
  if (tag === undefined) uniformTags.set(uniforms, tag = ++nextUniformTag);
  return tag;
}

const isPlainUniformValue = (value: unknown): boolean => typeof value === "number" || typeof value === "boolean"
  || (Array.isArray(value) && value.every((item) => typeof item === "number" || Array.isArray(item))) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
const copyValue = (value: unknown): unknown => Array.isArray(value) ? value.map(copyValue)
  : ArrayBuffer.isView(value) ? (value as Float32Array).slice() : value;
const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const left = a as ArrayLike<unknown>;
  const right = b as ArrayLike<unknown>;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) if (!sameValue(left[i], right[i])) return false;
  return true;
};

/** Page side: the uniform sets of the custom materials in `root`, and what the worker last received of them. */
export function collectWorkerUniforms(root: unknown, into: Map<object, TaggedUniforms> = new Map()): Map<object, TaggedUniforms> {
  const seen = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== "object" || seen.has(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) continue;
    seen.add(value);
    if ((value as { readonly kind?: unknown }).kind === "aura-texture-ref") continue;
    const uniforms = (value as { readonly uniforms?: Uniforms }).uniforms;
    if (uniforms && typeof uniforms === "object" && !Array.isArray(uniforms) && !into.has(uniforms)) {
      const values = new Map<string, unknown>();
      for (const key of Object.keys(uniforms)) if (isPlainUniformValue(uniforms[key]?.value)) values.set(key, copyValue(uniforms[key]!.value));
      into.set(uniforms, { tag: workerUniformTag(uniforms), uniforms, seen: values });
    }
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) continue;
    for (const key of Object.keys(value)) stack.push((value as Record<string, unknown>)[key]);
  }
  return into;
}

/** The values written since the last call, per tag. */
export function changedWorkerUniforms(sets: Iterable<TaggedUniforms>): { readonly uniforms: number; readonly values: Readonly<Record<string, unknown>> }[] {
  const changes: { uniforms: number; values: Record<string, unknown> }[] = [];
  for (const set of sets) {
    let values: Record<string, unknown> | undefined;
    for (const key in set.uniforms) {
      const value = set.uniforms[key]?.value;
      if (sameValue(value, set.seen.get(key)) || !isPlainUniformValue(value)) continue;
      const copy = copyValue(value);
      set.seen.set(key, copy);
      (values ??= {})[key] = copy;
    }
    if (values) changes.push({ uniforms: set.tag, values });
  }
  return changes;
}

/** Worker side: index the tagged uniform sets of a scene (or an added node) and remove the tags. */
export function indexWorkerUniforms(root: unknown, index: Map<number, Uniforms>): void {
  const seen = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length) {
    const value = stack.pop() as Record<string, unknown> | undefined;
    if (!value || typeof value !== "object" || seen.has(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) continue;
    seen.add(value);
    const tag = value[WORKER_UNIFORMS_KEY];
    if (typeof tag === "number") {
      index.set(tag, value.uniforms as Uniforms);
      delete value[WORKER_UNIFORMS_KEY];
    }
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) continue;
    for (const key of Object.keys(value)) stack.push(value[key]);
  }
}

/** Worker side: write changed values as the page did (each uniform entry is replaced, the set object stays). */
export function applyWorkerUniforms(index: ReadonlyMap<number, Uniforms>, tag: number, values: Readonly<Record<string, unknown>>): void {
  const uniforms = index.get(tag);
  if (!uniforms) return; // the material left the scene
  for (const [key, value] of Object.entries(values)) uniforms[key] = { ...uniforms[key], value };
}
