/**
 * Scene-compiler handlers for world systems whose drawing needs per-frame CPU work on GPU resources:
 *
 * - `interactive-grass` (`world.interactiveGrass`): one blade mesh around the node, shaded by a dual GLSL/WGSL
 *   material that samples the toroidal ground-memory state texture. Every frame the handler stamps the runtime nodes
 *   named in `trampleBy`, advances regrowth and wildfire (`handle.step`), and re-uploads the state texture when a
 *   cell changed, so blades bend around actors, stay mown and show scorch and flames.
 * - `living-tree` (`world.livingTree`): the species proxy mesh, deformed on the CPU each frame by the tree's
 *   three-tier wind and contact physics (`LivingTreePhysicsController`).
 * - `living-foliage-rustle` (`world.foliageRustle`): the target foliage mesh (or a shrub), bent by the rustle
 *   spring field as interactors pass through it.
 * - `aura-world-terrain-dem` (`world.terrainDem`): DEM elevation (tile, bytes or URL) decoded at compile time into
 *   a lit, biome-coloured heightfield mesh.
 *
 * Loaded lazily by `compiler/handlers.ts` (`ensureWorldSystemHandlers`), so apps that use none of these pay nothing.
 */

import {
  Geometry,
  IndexBuffer,
  PBRMaterial,
  VertexBuffer,
  VertexFormat,
  computeBounds,
  type RenderItem
} from "@aura3d/rendering";
import {
  bakeDemNormalAndSlopeMaps,
  generateBotanicalTreeProxyMesh,
  parseDemElevationTile,
  resampleDemGrid,
  type DemElevationTile,
  type FoliageRustleInteractor,
  type OctahedralMeshInput
} from "@aura3d/rendering/world";
import type { NodeHandler } from "../../contracts/compiler.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import type { AuraRuntimeNodeHandle, AuraVec3 } from "../nodes/types.js";
import { frameDelta, runtimeWorldPosition, visible, worldMatrixOf, type TimeTracker, type TransformNode } from "./worldHandlerShared.js";
import { createCustomShaderMaterial, type AuraCustomShaderMaterial } from "./customMaterial.js";
import { texture as textureNs, type TextureHandle } from "../nodes/texture.js";
import { interactiveGrassRecordFor, type AuraInteractiveGrassNode } from "../world/vegetation.js";
import {
  foliageRustleRecordFor,
  livingTreeRecordFor,
  type AuraFoliageRustleNode,
  type AuraWorldLivingTreeNode
} from "../world/livingWorlds.js";
import type { AuraDemTerrainSpec } from "../packs/directingPack.js";
import {
  INTERACTIVE_GRASS_FRAGMENT_GLSL,
  INTERACTIVE_GRASS_FRAGMENT_WGSL,
  INTERACTIVE_GRASS_VERTEX_GLSL,
  INTERACTIVE_GRASS_VERTEX_WGSL
} from "../world/interactiveGrassMaterial.js";

const OWNER = "prd10" as const;

/* ----------------------------------------------------------------- shared -- */

const P3N3C4 = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "normal", components: 3, offset: 12 },
  { semantic: "color", components: 4, offset: 24 }
]);

const P3N3U2 = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "normal", components: 3, offset: 12 },
  { semantic: "uv", components: 2, offset: 24 }
]);

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function pbrGeometry(positions: Float32Array, normals: Float32Array, colors: Float32Array, indices: ArrayLike<number>): Geometry {
  const count = positions.length / 3;
  const vb = new VertexBuffer(P3N3C4, count);
  const f = vb.floats;
  for (let i = 0; i < count; i += 1) {
    const o = i * 10;
    f[o] = positions[i * 3]!; f[o + 1] = positions[i * 3 + 1]!; f[o + 2] = positions[i * 3 + 2]!;
    f[o + 3] = normals[i * 3]!; f[o + 4] = normals[i * 3 + 1]!; f[o + 5] = normals[i * 3 + 2]!;
    f[o + 6] = colors[i * 4]!; f[o + 7] = colors[i * 4 + 1]!; f[o + 8] = colors[i * 4 + 2]!; f[o + 9] = colors[i * 4 + 3]!;
  }
  vb.markDirtyRange(0, vb.data.byteLength);
  return new Geometry(vb, new IndexBuffer(indices instanceof Uint32Array || indices instanceof Uint16Array ? indices : Array.from(indices), count), "triangles", computeBounds(vb));
}

/** RGB (3 floats per vertex) or RGBA mesh colours as RGBA, defaulting to a foliage green. */
function rgbaColors(mesh: OctahedralMeshInput, count: number): Float32Array {
  const out = new Float32Array(count * 4);
  const src = mesh.colors;
  const stride = src && src.length >= count * 4 ? 4 : 3;
  for (let i = 0; i < count; i += 1) {
    out[i * 4] = src ? src[i * stride]! : 0.3;
    out[i * 4 + 1] = src ? src[i * stride + 1]! : 0.5;
    out[i * 4 + 2] = src ? src[i * stride + 2]! : 0.25;
    out[i * 4 + 3] = 1;
  }
  return out;
}

function meshNormals(mesh: OctahedralMeshInput, count: number): Float32Array {
  if (mesh.normals && mesh.normals.length >= count * 3) return Float32Array.from(mesh.normals.subarray(0, count * 3));
  const n = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) n[i * 3 + 1] = 1;
  return n;
}

/* ------------------------------------------------------- interactive grass -- */

interface GrassRecord {
  readonly geometry: Geometry;
  readonly material: AuraCustomShaderMaterial;
  readonly stateTexture: TextureHandle;
  readonly time: TimeTracker;
  readonly lastActor: Map<string, AuraVec3>;
  readonly label: string;
}

const grassRecords = new WeakMap<object, GrassRecord>();

/** Number of blades the mesh carries (the clipmap `count` capped so the static mesh stays under ~0.5M vertices). */
export const INTERACTIVE_GRASS_MESH_MAX_BLADES = 80_000;

/**
 * World-locked blade mesh: `count` blades scattered over a disc of `radius` around the node origin. Each blade has
 * five vertices (two segments and a tip); `uv.x` is a per-blade hash, `uv.y` the height fraction root to tip.
 */
export function buildInteractiveGrassBladeGeometry(options: {
  readonly count: number;
  readonly radius: number;
  readonly bladeHeight: readonly [number, number];
  readonly origin: readonly [number, number];
  readonly heightAt?: (x: number, z: number) => number;
  readonly seed?: number;
}): Geometry {
  const count = Math.max(1, Math.min(INTERACTIVE_GRASS_MESH_MAX_BLADES, Math.floor(options.count)));
  const vb = new VertexBuffer(P3N3U2, count * 5);
  const f = vb.floats;
  const indices = new Uint32Array(count * 9);
  const [hMin, hMax] = options.bladeHeight;
  const seed = options.seed ?? 17;
  for (let b = 0; b < count; b += 1) {
    const r = Math.sqrt(hash01(b * 3 + seed)) * options.radius;
    const a = hash01(b * 3 + 1 + seed) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = options.heightAt ? options.heightAt(x + options.origin[0], z + options.origin[1]) : 0;
    const yaw = hash01(b * 3 + 2 + seed) * Math.PI * 2;
    const h = hMin + (hMax - hMin) * hash01(b * 7 + 5 + seed);
    const w = 0.022 + 0.018 * hash01(b * 11 + 3 + seed);
    const lean = (hash01(b * 13 + 9 + seed) - 0.5) * 0.18;
    const rx = Math.cos(yaw), rz = Math.sin(yaw);
    const fx = -rz, fz = rx;
    const nLen = Math.hypot(fx * 0.7, 0.7, fz * 0.7) || 1;
    const normal = [(fx * 0.7) / nLen, 0.7 / nLen, (fz * 0.7) / nLen];
    const blade = hash01(b * 17 + 1 + seed);
    const rows: readonly (readonly [number, number])[] = [[0, 1], [0.45, 0.78], [1, 0]];
    let v = b * 5;
    for (let row = 0; row < rows.length; row += 1) {
      const [t, widthScale] = rows[row]!;
      const cx = x + fx * lean * t * t;
      const cz = z + fz * lean * t * t;
      const sides = row === 2 ? [0] : [-1, 1];
      for (const side of sides) {
        const o = v * 8;
        f[o] = cx + rx * w * widthScale * side; f[o + 1] = y + h * t; f[o + 2] = cz + rz * w * widthScale * side;
        f[o + 3] = normal[0]!; f[o + 4] = normal[1]!; f[o + 5] = normal[2]!;
        f[o + 6] = blade; f[o + 7] = t;
        v += 1;
      }
    }
    const base = b * 5;
    indices.set([base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4], b * 9);
  }
  vb.markDirtyRange(0, vb.data.byteLength);
  return new Geometry(vb, new IndexBuffer(indices, count * 5), "triangles", computeBounds(vb));
}

export const interactiveGrassHandler: NodeHandler<{ readonly kind: "interactive-grass" }> = {
  kind: "interactive-grass",
  owner: OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraInteractiveGrassNode & TransformNode;
    const record = interactiveGrassRecordFor(node.id);
    if (!record) {
      throw new AuraRuntimeError("unknown-node-kind", `world.interactiveGrass "${node.id}": no grass simulation is registered for this id; build the node with world.interactiveGrass(...)`);
    }
    const options = node.options;
    const world = worldMatrixOf(node, undefined);
    const originX = world[12]!, originZ = world[14]!;
    record.state.recenter(originX, originZ);
    const geometry = buildInteractiveGrassBladeGeometry({
      count: options.count ?? 120_000,
      radius: options.radius ?? 48,
      bladeHeight: record.bladeHeightRange,
      origin: [originX, originZ],
      ...(options.heightAt ? { heightAt: options.heightAt } : {})
    });
    const stateTexture = textureNs.data({
      data: record.state.data,
      width: record.state.resolution,
      height: record.state.resolution,
      colorSpace: "linear"
    });
    stateTexture.wrapS = "repeat";
    stateTexture.wrapT = "repeat";
    stateTexture.minFilter = "linear";
    stateTexture.magFilter = "linear";
    const label = `world.interactive-grass.${node.id}`;
    const material = createCustomShaderMaterial({
      glsl: { vertex: INTERACTIVE_GRASS_VERTEX_GLSL, fragment: INTERACTIVE_GRASS_FRAGMENT_GLSL },
      wgsl: { vertex: INTERACTIVE_GRASS_VERTEX_WGSL, fragment: INTERACTIVE_GRASS_FRAGMENT_WGSL },
      uniforms: {
        grassState: { type: "texture2d", value: stateTexture },
        stateExtent: { type: "vec4", value: [...record.state.packUniforms()] },
        windParams: { type: "vec4", value: [record.windDirection[0], record.windDirection[1], record.windStrength, 0.18] },
        speciesParams: { type: "vec4", value: [record.wildflowerRatio, options.reeds ?? 0.03, record.bladeHeightRange[1], 0] },
        sunDir: { type: "vec3", value: [0.5, 0.72, 0.42] },
        sunColor: { type: "vec3", value: [1.0, 0.94, 0.82] },
        skyColor: { type: "vec3", value: [0.6, 0.76, 0.95] }
      },
      side: "double"
    }, label);
    grassRecords.set(rawNode, { geometry, material, stateTexture, time: { last: null }, lastActor: new Map(), label });
    out.feature("world.interactiveGrass");
  },
  update(rawNode, handle, ctx, out, timeMs) {
    const node = rawNode as unknown as AuraInteractiveGrassNode & TransformNode;
    const gpu = grassRecords.get(rawNode);
    const record = interactiveGrassRecordFor(node.id);
    if (!gpu || !record) return;
    const dt = frameDelta(gpu.time, timeMs);
    for (const id of node.options.trampleBy ?? []) {
      const p = runtimeWorldPosition(ctx, id);
      if (!p) continue;
      const previous = gpu.lastActor.get(id);
      const dx = previous ? p[0] - previous[0] : 0;
      const dz = previous ? p[2] - previous[2] : 0;
      const moved = Math.hypot(dx, dz);
      record.handle.stamp(p[0], p[2], node.options.trampleRadius ?? 0.8, moved > 1e-4 ? dx / moved : 0, moved > 1e-4 ? dz / moved : 0, 1);
      gpu.lastActor.set(id, [p[0], p[1], p[2]]);
    }
    if (dt > 0) record.handle.step(dt);
    if (record.state.consumeDirtyRect() !== null) gpu.stateTexture.needsUpdate = true;
    gpu.material.setParameter("u_stateExtent", [...record.state.packUniforms()]);
    if (!visible(node, handle)) return;
    out.addItems([{
      geometry: gpu.geometry,
      material: gpu.material,
      modelMatrix: worldMatrixOf(node, handle),
      castShadow: false,
      receiveShadow: true,
      frustumCulled: false,
      label: gpu.label
    } satisfies RenderItem]);
  },
  dispose(rawNode) {
    const gpu = grassRecords.get(rawNode);
    if (!gpu) return;
    gpu.geometry.dispose();
    gpu.material.dispose();
    gpu.stateTexture.dispose();
    grassRecords.delete(rawNode);
  }
};

/* ------------------------------------------------- deforming foliage mesh -- */

interface DeformingMesh {
  readonly rest: Float32Array;
  readonly normals: Float32Array;
  readonly heightFrac: Float32Array;
  /** Box index per vertex (8 vertices per proxy box; box 0 is the trunk). */
  readonly part: Uint16Array;
  readonly geometry: Geometry;
  readonly material: PBRMaterial;
  readonly time: TimeTracker;
  readonly label: string;
  elapsed: number;
}

function createDeformingMesh(mesh: OctahedralMeshInput, label: string): DeformingMesh {
  const count = Math.floor(mesh.positions.length / 3);
  const rest = Float32Array.from(mesh.positions.subarray(0, count * 3));
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < count; i += 1) {
    minY = Math.min(minY, rest[i * 3 + 1]!);
    maxY = Math.max(maxY, rest[i * 3 + 1]!);
  }
  const span = Math.max(1e-3, maxY - minY);
  const heightFrac = new Float32Array(count);
  const part = new Uint16Array(count);
  for (let i = 0; i < count; i += 1) {
    heightFrac[i] = (rest[i * 3 + 1]! - minY) / span;
    part[i] = Math.floor(i / 8);
  }
  const normals = meshNormals(mesh, count);
  const geometry = pbrGeometry(rest, normals, rgbaColors(mesh, count), mesh.indices);
  const material = new PBRMaterial({ name: `${label}.mat`, baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.82, vertexColors: "on", renderState: { cullMode: "none" } });
  return { rest, normals, heightFrac, part, geometry, material, time: { last: null }, label, elapsed: 0 };
}

function writeDeformed(target: DeformingMesh, displace: (vertex: number, out: number[]) => void): void {
  const vb = target.geometry.vertexBuffer;
  const f = vb.floats;
  const d = [0, 0, 0];
  for (let i = 0; i < target.heightFrac.length; i += 1) {
    d[0] = 0; d[1] = 0; d[2] = 0;
    displace(i, d);
    const o = i * 10;
    f[o] = target.rest[i * 3]! + d[0]!; f[o + 1] = target.rest[i * 3 + 1]! + d[1]!; f[o + 2] = target.rest[i * 3 + 2]! + d[2]!;
  }
  vb.markDirtyRange(0, vb.data.byteLength);
}

function foliageItem(node: TransformNode, handle: AuraRuntimeNodeHandle | undefined, mesh: DeformingMesh): RenderItem {
  return {
    geometry: mesh.geometry,
    material: mesh.material,
    modelMatrix: worldMatrixOf(node, handle),
    castShadow: true,
    receiveShadow: true,
    frustumCulled: false,
    label: mesh.label
  };
}

/* ------------------------------------------------------------- living tree -- */

const treeMeshes = new WeakMap<object, DeformingMesh>();

export const livingTreeHandler: NodeHandler<{ readonly kind: "living-tree" }> = {
  kind: "living-tree",
  owner: OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldLivingTreeNode;
    const record = livingTreeRecordFor(node.id);
    const mesh = record?.mesh ?? generateBotanicalTreeProxyMesh(node.species, node.options.seed ?? 42);
    treeMeshes.set(rawNode, createDeformingMesh(mesh, `world.living-tree.${node.id}`));
    out.feature("world.livingTree");
  },
  update(rawNode, handle, ctx, out, timeMs) {
    const node = rawNode as unknown as AuraWorldLivingTreeNode & TransformNode;
    const mesh = treeMeshes.get(rawNode);
    if (!mesh) return;
    const record = livingTreeRecordFor(node.id);
    const physics = record?.physics ?? null;
    const dt = frameDelta(mesh.time, timeMs);
    mesh.elapsed += dt;
    if (physics) {
      const interactors: FoliageRustleInteractor[] = [];
      for (const id of node.options.interactors ?? []) {
        const p = runtimeWorldPosition(ctx, id);
        if (p) interactors.push({ id, position: p });
      }
      const wind = record?.wind ?? [2.4, 0.8];
      physics.step(dt, wind, interactors);
      writeDeformed(mesh, (i, d) => {
        const part = mesh.part[i]!;
        const leaf = part === 0 ? 0 : 1;
        const disp = physics.evaluateVertexDisplacement(mesh.heightFrac[i]!, Math.max(0, part - 1), leaf);
        d[0] = disp[0]; d[1] = disp[1]; d[2] = disp[2];
      });
    }
    if (visible(node, handle)) out.addItems([foliageItem(node, handle, mesh)]);
  },
  dispose(rawNode) {
    const mesh = treeMeshes.get(rawNode);
    if (!mesh) return;
    mesh.geometry.dispose();
    mesh.material.dispose();
    treeMeshes.delete(rawNode);
  }
};

/* --------------------------------------------------------- foliage rustle -- */

const rustleMeshes = new WeakMap<object, DeformingMesh>();

export const foliageRustleHandler: NodeHandler<{ readonly kind: "living-foliage-rustle" }> = {
  kind: "living-foliage-rustle",
  owner: OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraFoliageRustleNode;
    const record = foliageRustleRecordFor(node.id);
    const mesh = record?.mesh ?? generateBotanicalTreeProxyMesh("bush", 7);
    rustleMeshes.set(rawNode, createDeformingMesh(mesh, `world.foliage-rustle.${node.id}`));
    out.feature("world.foliageRustle");
  },
  update(rawNode, handle, ctx, out, timeMs) {
    const node = rawNode as unknown as AuraFoliageRustleNode & TransformNode;
    const mesh = rustleMeshes.get(rawNode);
    const record = foliageRustleRecordFor(node.id);
    if (!mesh || !record) return;
    const dt = frameDelta(mesh.time, timeMs);
    mesh.elapsed += dt;
    const world = worldMatrixOf(node, handle);
    const anchor: AuraVec3 = [world[12]!, world[13]!, world[14]!];
    const tracked = record.trackedInteractors;
    if (tracked.length > 0) {
      const live: FoliageRustleInteractor[] = [];
      for (const id of tracked) {
        const p = runtimeWorldPosition(ctx, id);
        if (p) live.push({ id, position: p });
      }
      record.field.setInteractors([...record.staticInteractors, ...live]);
    }
    const sample = record.field.step(dt, anchor);
    const t = mesh.elapsed;
    writeDeformed(mesh, (i, d) => {
      const h = mesh.heightFrac[i]!;
      const bend = h * h;
      const jitter = mesh.part[i]! === 0 ? 0 : Math.sin(t * 13.0 + i * 1.7) * 0.035 * sample.rustleIntensity * h;
      d[0] = sample.bend[0] * bend * 0.6 + jitter;
      d[1] = -0.08 * (sample.bend[0] * sample.bend[0] + sample.bend[1] * sample.bend[1]) * bend;
      d[2] = sample.bend[1] * bend * 0.6 + jitter * 0.7;
    });
    if (visible(node, handle)) out.addItems([foliageItem(node, handle, mesh)]);
  },
  dispose(rawNode) {
    const mesh = rustleMeshes.get(rawNode);
    if (!mesh) return;
    mesh.geometry.dispose();
    mesh.material.dispose();
    rustleMeshes.delete(rawNode);
  }
};

/* ------------------------------------------------------------ DEM terrain -- */

interface DemRecord {
  readonly geometry: Geometry;
  readonly material: PBRMaterial;
  readonly label: string;
}

const demRecords = new WeakMap<object, DemRecord>();

/** Largest grid side the DEM mesh uses; bigger tiles are resampled down to it. */
export const DEM_TERRAIN_MAX_GRID = 257;

type Rgb = readonly [number, number, number];
const DEM_PALETTES: Readonly<Record<string, readonly [Rgb, Rgb, Rgb, Rgb]>> = {
  // [low, mid, high, cliff], sRGB display values (written to the vertices as linear)
  temperate: [[0.16, 0.3, 0.1], [0.3, 0.38, 0.16], [0.9, 0.92, 0.95], [0.38, 0.35, 0.32]],
  alpine: [[0.22, 0.32, 0.16], [0.42, 0.4, 0.36], [0.94, 0.95, 0.98], [0.34, 0.33, 0.33]],
  coastal: [[0.76, 0.69, 0.5], [0.22, 0.36, 0.14], [0.45, 0.42, 0.36], [0.42, 0.38, 0.33]],
  desert: [[0.8, 0.62, 0.4], [0.72, 0.5, 0.32], [0.6, 0.42, 0.3], [0.5, 0.36, 0.27]],
  none: [[0.5, 0.5, 0.5], [0.6, 0.6, 0.6], [0.75, 0.75, 0.75], [0.45, 0.45, 0.45]]
};

const srgbChannelToLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

function mix3(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

async function resolveDemTile(spec: AuraDemTerrainSpec): Promise<DemElevationTile> {
  const source = spec.dem as unknown;
  const bounds = spec.boundsMeters ? { boundsMeters: spec.boundsMeters } : {};
  if (source instanceof Uint8Array || source instanceof ArrayBuffer) return parseDemElevationTile(source, bounds);
  if (source && typeof source === "object" && "elevations" in source) return source as DemElevationTile;
  const url = typeof source === "string" ? source : (source as { readonly url?: string } | null)?.url;
  if (typeof url !== "string" || url.length === 0) {
    throw new AuraRuntimeError("missing-asset", "world.terrainDem: `dem` must be a DemElevationTile, DEM bytes, a URL or a typed asset ref");
  }
  if (typeof fetch !== "function") throw new AuraRuntimeError("missing-asset", `world.terrainDem: cannot load "${url}" here (no fetch); pass the DEM bytes or a DemElevationTile as \`dem\``);
  const response = await fetch(url);
  if (!response.ok) throw new AuraRuntimeError("missing-asset", `world.terrainDem: loading "${url}" failed with HTTP ${response.status}`);
  return parseDemElevationTile(new Uint8Array(await response.arrayBuffer()), bounds);
}

/**
 * Heightfield mesh for a DEM tile: one vertex per (resampled) elevation sample, centred on the node origin,
 * `y = (elevation - minElevation) * verticalExaggeration`, normals from the baked DEM normal map and vertex colours
 * from the auto-biome palette by normalized elevation and slope.
 */
export function buildDemTerrainGeometry(input: DemElevationTile, spec: Pick<AuraDemTerrainSpec, "verticalExaggeration" | "resample" | "targetResolution" | "autoBiome">): Geometry {
  let tile = input;
  const target = spec.targetResolution;
  if (target) tile = resampleDemGrid(tile, Math.min(target[0], DEM_TERRAIN_MAX_GRID), Math.min(target[1], DEM_TERRAIN_MAX_GRID), spec.resample);
  else if (tile.width > DEM_TERRAIN_MAX_GRID || tile.height > DEM_TERRAIN_MAX_GRID) {
    tile = resampleDemGrid(tile, Math.min(tile.width, DEM_TERRAIN_MAX_GRID), Math.min(tile.height, DEM_TERRAIN_MAX_GRID), spec.resample);
  }
  const exaggeration = spec.verticalExaggeration;
  const baked = bakeDemNormalAndSlopeMaps(tile, exaggeration);
  const { width, height } = tile;
  const [sizeX, sizeZ] = tile.boundsMeters;
  const span = Math.max(1e-3, tile.maxElevation - tile.minElevation);
  const palette = DEM_PALETTES[spec.autoBiome] ?? DEM_PALETTES.temperate!;
  const count = width * height;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 4);
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const i = row * width + col;
      const raw = tile.elevations[i]!;
      const elevation = Number.isFinite(raw) && raw !== tile.noDataValue ? raw : tile.minElevation;
      positions[i * 3] = (col / (width - 1) - 0.5) * sizeX;
      positions[i * 3 + 1] = (elevation - tile.minElevation) * exaggeration;
      positions[i * 3 + 2] = (row / (height - 1) - 0.5) * sizeZ;
      normals.set([baked.normals[i * 3]!, baked.normals[i * 3 + 1]!, baked.normals[i * 3 + 2]!], i * 3);
      const e = clamp01((elevation - tile.minElevation) / span);
      // Rock shows from 30 degrees and is all there is past 55 (slopeMask is the angle over 90 degrees).
      const s = clamp01((baked.slopeMask[i]! * 90 - 30) / 25);
      const slope = s * s * (3 - 2 * s);
      let c = e < 0.5 ? mix3(palette[0], palette[1], e / 0.5) : mix3(palette[1], palette[2], clamp01((e - 0.62) / 0.3));
      c = mix3(c, palette[3], slope);
      colors.set([srgbChannelToLinear(c[0]), srgbChannelToLinear(c[1]), srgbChannelToLinear(c[2]), 1], i * 4);
    }
  }
  const indices = new Uint32Array((width - 1) * (height - 1) * 6);
  let k = 0;
  for (let row = 0; row < height - 1; row += 1) {
    for (let col = 0; col < width - 1; col += 1) {
      const a = row * width + col, b = a + 1, c = a + width, d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  return pbrGeometry(positions, normals, colors, indices);
}

export const demTerrainHandler: NodeHandler<{ readonly kind: "aura-world-terrain-dem" }> = {
  kind: "aura-world-terrain-dem",
  owner: OWNER,
  async compile(rawNode, _ctx, out) {
    const spec = rawNode as unknown as AuraDemTerrainSpec & { readonly name?: string };
    const tile = await resolveDemTile(spec);
    const geometry = buildDemTerrainGeometry(tile, spec);
    const material = new PBRMaterial({ name: "world.terrain-dem.mat", baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.92, vertexColors: "on" });
    demRecords.set(rawNode, { geometry, material, label: `world.terrain-dem.${spec.name ?? tile.source}` });
    out.feature("world.terrainDem");
  },
  update(rawNode, handle, _ctx, out) {
    const record = demRecords.get(rawNode);
    const node = rawNode as unknown as TransformNode;
    if (!record || !visible(node, handle)) return;
    out.addItems([{
      geometry: record.geometry,
      material: record.material,
      modelMatrix: worldMatrixOf(node, handle),
      castShadow: true,
      receiveShadow: true,
      label: record.label
    } satisfies RenderItem]);
  },
  dispose(rawNode) {
    const record = demRecords.get(rawNode);
    if (!record) return;
    record.geometry.dispose();
    record.material.dispose();
    demRecords.delete(rawNode);
  }
};

export const worldSystemNodeHandlers = {
  "interactive-grass": interactiveGrassHandler,
  "living-tree": livingTreeHandler,
  "living-foliage-rustle": foliageRustleHandler,
  "aura-world-terrain-dem": demTerrainHandler
} as const;
