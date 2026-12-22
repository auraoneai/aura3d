/**
 * Aura3D 6.4.2 (WP-16) — Public Pure Builders for 1-Quad Parallax Interior Rooms,
 * Procedural Cities & WFC Blocks, Banked Multi-Lane Spline Roads/Bridges,
 * Binary OSM City Streaming, Procedural Hanging Neon Signs & LED Billboards.
 *
 * Pure, deterministic, zero top-level side effects, zero Three.js.
 */

import type {
  AuraAssetRef,
  AuraColor,
  AuraCustomMaterialSpec,
  AuraCustomUniformSpec,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraSceneNode,
  AuraTextureRef,
  AuraVec3
} from "../nodes/types.js";
import { geometry as geometryNodes } from "../nodes/geometry.js";
import { group } from "../nodes/groups.js";
import { material } from "../nodes/material.js";
import { instances } from "../nodes/instances.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import type { AuraWorldNodeBase } from "./types.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";
import { assertPureCustomMaterialSpec, parsePureAuraColorLinear } from "../sceneMathCore.js";
import {
  DEFAULT_CITY_BLOCK_WFC_TILES,
  DEFAULT_URBAN_FACADE_WFC_TILES,
  LED_BILLBOARD_GLSL,
  LED_BILLBOARD_WGSL,
  NeonFlickerController,
  OSM_CITY_MAGIC,
  OSM_CITY_VERSION,
  OsmCityChunkStreamer,
  PARALLAX_ROOM_GLSL,
  PARALLAX_ROOM_WGSL,
  buildRoadSplineGeometry,
  createLedBillboardShaderSpec,
  createNeonSignSpec,
  createParallaxRoomShaderSpec,
  decodeOsmCityBinary,
  encodeOsmCityBinary,
  evaluateNeonFlicker,
  extractOsmFrustumPlanes,
  generateProceduralCity,
  intersectParallaxRoomRay,
  selectParallaxRoomCell,
  solveWfcGrid,
  testOsmAabbAgainstFrustum,
  type CityRoadStyle,
  type LedBillboardOptions,
  type LedBillboardShaderSpec,
  type NeonColorInput,
  type NeonFlickerMode,
  type NeonFlickerSample,
  type NeonLtcTubeLightDescriptor,
  type NeonSignOptions,
  type NeonSignSpec,
  type OsmCityChunkBatch,
  type OsmCityDataset,
  type OsmCityStreamerOptions,
  type OsmCityStreamerStats,
  type OsmFrustumPlane,
  type ParallaxRoomAtlasCell,
  type ParallaxRoomOptions,
  type ParallaxRoomRayHit,
  type ParallaxRoomShaderSpec,
  type ProceduralCityLayout,
  type ProceduralCityOptions,
  type RoadBridgeSpan,
  type RoadSplineGeometryResult,
  type RoadSplineOptions,
  type StreetlightTransform,
  type TrafficLaneSpline,
  type WfcGridOptions,
  type WfcGridResult
} from "@aura3d/rendering/world";

export {
  DEFAULT_CITY_BLOCK_WFC_TILES,
  DEFAULT_URBAN_FACADE_WFC_TILES,
  LED_BILLBOARD_GLSL,
  LED_BILLBOARD_WGSL,
  NeonFlickerController,
  OSM_CITY_MAGIC,
  OSM_CITY_VERSION,
  OsmCityChunkStreamer,
  PARALLAX_ROOM_GLSL,
  PARALLAX_ROOM_WGSL,
  buildRoadSplineGeometry,
  createLedBillboardShaderSpec,
  createNeonSignSpec,
  createParallaxRoomShaderSpec,
  decodeOsmCityBinary,
  encodeOsmCityBinary,
  evaluateNeonFlicker,
  extractOsmFrustumPlanes,
  generateProceduralCity,
  intersectParallaxRoomRay,
  selectParallaxRoomCell,
  solveWfcGrid,
  testOsmAabbAgainstFrustum
};

export type {
  CityRoadStyle,
  LedBillboardOptions,
  LedBillboardShaderSpec,
  NeonColorInput,
  NeonFlickerMode,
  NeonFlickerSample,
  NeonLtcTubeLightDescriptor,
  NeonSignOptions,
  NeonSignSpec,
  OsmCityChunkBatch,
  OsmCityDataset,
  OsmCityStreamerOptions,
  OsmCityStreamerStats,
  OsmFrustumPlane,
  ParallaxRoomAtlasCell,
  ParallaxRoomOptions,
  ParallaxRoomRayHit,
  ParallaxRoomShaderSpec,
  ProceduralCityLayout,
  ProceduralCityOptions,
  RoadBridgeSpan,
  RoadSplineGeometryResult,
  RoadSplineOptions,
  StreetlightTransform,
  TrafficLaneSpline,
  WfcGridOptions,
  WfcGridResult
};

/* -------------------------------------------------------------------------- */
/* Public Option & Builder Types (PRD Section 3 Package 15)                   */
/* -------------------------------------------------------------------------- */

export interface AuraParallaxRoomOptions extends Omit<ParallaxRoomOptions, "hasAtlas"> {
  /** Optional 4×4 (or custom `grid`) room atlas texture bound as `u_atlas`. */
  readonly atlas?: AuraTextureRef | AuraAssetRef<"texture">;
}

export interface AuraCityOptions extends AuraWorldNodeBase, ProceduralCityOptions {
  readonly id?: string;
  readonly position?: AuraVec3;
}

export interface AuraCityNode extends AuraWorldNodeBase {
  readonly kind: "procedural-city";
  readonly id: string;
  readonly options: AuraCityOptions;
  readonly position?: AuraVec3;
}

export interface AuraCityHandle {
  readonly id: string;
  readonly seed: number;
  readonly size: number;
  readonly roadStyle: CityRoadStyle;
  readonly layout: ProceduralCityLayout;
  readonly interiorMaterial: AuraMaterialSpec | null;
}

/**
 * `world.city(...)`: `scene().add(city)` mounts the generated city as ordinary meshes (road decks, curbed sidewalks and
 * block plazas, extruded buildings with parallax-interior glass facades and roofs, arched bridges with piers and the
 * elevated highway loop), about eight draws in total. `.layout` and `.handle` stay available for gameplay queries.
 */
export type AuraCityBuilder = AuraWorldNodeBuilder<AuraCityNode, AuraGroupNode> & {
  readonly handle: AuraCityHandle;
  readonly layout: ProceduralCityLayout;
};

export interface AuraRoadSplineOptions extends AuraWorldNodeBase, Omit<RoadSplineOptions, "points"> {
  readonly id?: string;
  readonly points: readonly AuraVec3[];
  readonly position?: AuraVec3;
  /** Road deck surface when mounted with `scene().add` (default dark asphalt PBR). */
  readonly roadMaterial?: AuraMaterialSpec;
  /** Guardrail surface when mounted with `scene().add` (default galvanised steel PBR). */
  readonly guardrailMaterial?: AuraMaterialSpec;
  /** Bridge pier surface when mounted with `scene().add` (default concrete PBR). */
  readonly pierMaterial?: AuraMaterialSpec;
}

export interface AuraRoadSplineNode extends AuraWorldNodeBase {
  readonly kind: "road-spline";
  readonly id: string;
  readonly options: AuraRoadSplineOptions;
  readonly position?: AuraVec3;
}

export interface AuraRoadSplineHandle {
  readonly id: string;
  readonly lanes: number;
  readonly width: number;
  readonly totalLength: number;
  readonly geometry: RoadSplineGeometryResult;
  readonly bridges: readonly RoadBridgeSpan[];
  readonly streetlights: readonly StreetlightTransform[];
  readonly laneGraph: readonly TrafficLaneSpline[];
}

/**
 * `world.roadSpline(...)`: `scene().add(road)` mounts the road deck, guardrails and bridge piers as custom-geometry
 * meshes; `.geometry` and `.handle` (lane graph, streetlight transforms) stay available.
 */
export type AuraRoadSplineBuilder = AuraWorldNodeBuilder<AuraRoadSplineNode, AuraGroupNode> & {
  readonly handle: AuraRoadSplineHandle;
  readonly geometry: RoadSplineGeometryResult;
};

export type AuraOsmCitySource = AuraAssetRef | string | Uint8Array | ArrayBuffer;

export interface AuraOsmCityOptions extends AuraWorldNodeBase {
  readonly id?: string;
  /** Enable 1-quad parallax interior rooms on extruded facades (default `true`). */
  readonly interiors?: boolean;
  /** Stream and instance street trees stored in the binary package (default `true`). */
  readonly trees?: boolean;
  /** Spatial chunk size in metres (default `128`). */
  readonly chunkSizeMeters?: number;
  /** LRU resident chunk budget (default `64`). */
  readonly maxResidentChunks?: number;
  /** Maximum draw distance in metres (default `1500`). */
  readonly maxDrawDistance?: number;
  readonly position?: AuraVec3;
}

export interface AuraOsmCityNode extends AuraWorldNodeBase {
  readonly kind: "osm-city";
  readonly id: string;
  readonly assetUrl: string | null;
  readonly options: AuraOsmCityOptions;
  readonly position?: AuraVec3;
}

export interface AuraOsmCityHandle {
  readonly id: string;
  readonly assetUrl: string | null;
  readonly interiors: boolean;
  readonly trees: boolean;
  readonly streamer: OsmCityChunkStreamer | null;
  readonly interiorMaterial: AuraMaterialSpec | null;
  /** Decode an `AOSM` binary buffer and construct a live frustum-culled `OsmCityChunkStreamer`. */
  mountBinary(buffer: Uint8Array | ArrayBuffer): OsmCityChunkStreamer;
}

/**
 * `world.osmCity(...)`: `scene().add(city)` mounts the decoded `AOSM` dataset as meshes (extruded footprints with
 * parallax-interior or tinted facades, flat or hipped roofs, instanced street trees). Rendering never fetches: pass the
 * bytes to `world.osmCity(bytes)` or call `handle.mountBinary(bytes)` before adding a URL-sourced city.
 */
export type AuraOsmCityBuilder = AuraWorldNodeBuilder<AuraOsmCityNode, AuraGroupNode> & {
  readonly handle: AuraOsmCityHandle;
};

export interface AuraNeonSignOptions extends AuraWorldNodeBase, Omit<NeonSignOptions, "color"> {
  readonly id?: string;
  readonly color?: AuraColor | readonly [number, number, number];
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface AuraNeonSignNode extends AuraWorldNodeBase {
  readonly kind: "neon-sign";
  readonly id: string;
  readonly options: AuraNeonSignOptions;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface AuraNeonSignHandle {
  readonly id: string;
  readonly spec: NeonSignSpec;
  readonly tubeLight: NeonLtcTubeLightDescriptor | null;
  sampleFlicker(timeSeconds: number): NeonFlickerSample;
}

export type AuraNeonSignBuilder = AuraWorldNodeBuilder<AuraNeonSignNode> & {
  readonly handle: AuraNeonSignHandle;
  readonly spec: NeonSignSpec;
};

export interface AuraLedBillboardOptions extends Omit<LedBillboardOptions, "hasAtlas" | "accentColor"> {
  /** Optional texture atlas / live billboard canvas bound as `u_atlas`. */
  readonly atlas?: AuraTextureRef | AuraAssetRef<"texture">;
  /** Accent colour when synthesizing procedural billboard graphics (default `"#00e5ff"`). */
  readonly accentColor?: AuraColor | readonly [number, number, number];
}

/* -------------------------------------------------------------------------- */
/* Internal Pure Helpers                                                      */
/* -------------------------------------------------------------------------- */

function resolveLinearColor(
  color: AuraColor | readonly [number, number, number] | undefined
): NeonColorInput | undefined {
  if (color === undefined) return undefined;
  if (Array.isArray(color) && color.length === 3) {
    return color as readonly [number, number, number];
  }
  const [r, g, b] = parsePureAuraColorLinear(color as AuraColor);
  return [r, g, b] as const;
}

function lowerUrbanUniforms(
  specUniforms: Readonly<Record<string, { readonly type: string; readonly value: number | boolean | readonly number[] }>>,
  atlas?: AuraTextureRef | AuraAssetRef<"texture">
): Record<string, AuraCustomUniformSpec> {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(specUniforms)) {
    uniforms[name] = {
      type: u.type,
      value: Array.isArray(u.value) ? [...u.value] : u.value
    } as AuraCustomUniformSpec;
  }
  if (atlas !== undefined) {
    uniforms.u_atlas = { type: "texture2d", value: atlas } as AuraCustomUniformSpec;
  }
  return uniforms;
}

function sanitizeIdFragment(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 32) : "urban";
}


/* -------------------------------------------------------------------------- */
/* Scene lowering (city & OSM city → custom-geometry meshes)                  */
/* -------------------------------------------------------------------------- */

type Xyz = readonly [number, number, number];
type Xz = readonly [number, number];

/** Growable indexed triangle mesh; triangles are wound so their face normal matches the intended normal. */
class UrbanMesh {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  get vertexCount(): number { return this.positions.length / 3; }
  get triangleCount(): number { return this.indices.length / 3; }

  vertex(p: Xyz, n: Xyz, uv: Xz, color: Xyz): number {
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.uvs.push(uv[0], uv[1]);
    this.colors.push(color[0], color[1], color[2], 1);
    return this.vertexCount - 1;
  }

  /** Triangle `a, b, c`, flipped when its geometric normal faces away from `n`. */
  tri(a: number, b: number, c: number, n: Xyz): void {
    const P = this.positions;
    const ux = P[b * 3]! - P[a * 3]!, uy = P[b * 3 + 1]! - P[a * 3 + 1]!, uz = P[b * 3 + 2]! - P[a * 3 + 2]!;
    const vx = P[c * 3]! - P[a * 3]!, vy = P[c * 3 + 1]! - P[a * 3 + 1]!, vz = P[c * 3 + 2]! - P[a * 3 + 2]!;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * n[0] + cy * n[1] + cz * n[2] < 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }

  /** Planar quad `p0 p1 p2 p3` (in perimeter order) facing `n`. */
  quad(p: readonly [Xyz, Xyz, Xyz, Xyz], n: Xyz, uv: readonly [Xz, Xz, Xz, Xz], color: Xyz): void {
    const i = p.map((q, k) => this.vertex(q, n, uv[k]!, color));
    this.tri(i[0]!, i[1]!, i[2]!, n);
    this.tri(i[0]!, i[2]!, i[3]!, n);
  }

  /** Axis box rotated by `yaw` about Y, centred at `c` with half extents `h`. */
  box(c: Xyz, h: Xyz, yaw: number, color: Xyz): void {
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const at = (x: number, y: number, z: number): Xyz => [c[0] + x * cs + z * sn, c[1] + y, c[2] - x * sn + z * cs];
    const dir = (x: number, y: number, z: number): Xyz => [x * cs + z * sn, y, -x * sn + z * cs];
    const [hx, hy, hz] = h;
    const uv: readonly [Xz, Xz, Xz, Xz] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    this.quad([at(-hx, -hy, hz), at(hx, -hy, hz), at(hx, hy, hz), at(-hx, hy, hz)], dir(0, 0, 1), uv, color);
    this.quad([at(hx, -hy, -hz), at(-hx, -hy, -hz), at(-hx, hy, -hz), at(hx, hy, -hz)], dir(0, 0, -1), uv, color);
    this.quad([at(hx, -hy, hz), at(hx, -hy, -hz), at(hx, hy, -hz), at(hx, hy, hz)], dir(1, 0, 0), uv, color);
    this.quad([at(-hx, -hy, -hz), at(-hx, -hy, hz), at(-hx, hy, hz), at(-hx, hy, -hz)], dir(-1, 0, 0), uv, color);
    this.quad([at(-hx, hy, hz), at(hx, hy, hz), at(hx, hy, -hz), at(-hx, hy, -hz)], [0, 1, 0], uv, color);
    this.quad([at(-hx, -hy, -hz), at(hx, -hy, -hz), at(hx, -hy, hz), at(-hx, -hy, hz)], [0, -1, 0], uv, color);
  }

  node(name: string, surface: AuraMaterialSpec, castShadow = true): AuraSceneNode | null {
    if (this.triangleCount === 0) return null;
    const spec = geometryNodes.define({
      positions: Float32Array.from(this.positions),
      normals: Float32Array.from(this.normals),
      uvs: Float32Array.from(this.uvs),
      colors: Float32Array.from(this.colors),
      indices: Uint32Array.from(this.indices)
    });
    return geometryNodes.custom(spec, { name, material: surface, castShadow, receiveShadow: true }).toJSON();
  }
}

function signedAreaXz(ring: readonly Xz[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a * 0.5;
}

/** Drop repeated and closing vertices; returns the ring counter-clockwise in (x, z) (positive signed area). */
function cleanRing(raw: readonly Xz[]): Xz[] {
  const ring: Xz[] = [];
  for (const p of raw) {
    const last = ring[ring.length - 1];
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (last && Math.abs(last[0] - p[0]) < 1e-6 && Math.abs(last[1] - p[1]) < 1e-6) continue;
    ring.push([p[0], p[1]]);
  }
  if (ring.length > 1) {
    const a = ring[0]!, b = ring[ring.length - 1]!;
    if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) ring.pop();
  }
  return signedAreaXz(ring) < 0 ? ring.reverse() : ring;
}

/** Ear-clipping triangulation of a simple counter-clockwise (x, z) ring; returns index triples into `ring`. */
export function triangulateUrbanFootprint(ring: readonly Xz[]): number[] {
  const n = ring.length;
  if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const cross = (a: Xz, b: Xz, c: Xz): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p: Xz, a: Xz, b: Xz, c: Xz): boolean =>
    cross(a, b, p) >= -1e-9 && cross(b, c, p) >= -1e-9 && cross(c, a, p) >= -1e-9;
  let guard = n * n + 8;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let k = 0; k < idx.length; k += 1) {
      const i0 = idx[(k + idx.length - 1) % idx.length]!, i1 = idx[k]!, i2 = idx[(k + 1) % idx.length]!;
      const a = ring[i0]!, b = ring[i1]!, c = ring[i2]!;
      if (cross(a, b, c) <= 1e-12) continue;
      let blocked = false;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        if (inside(ring[j]!, a, b, c)) { blocked = true; break; }
      }
      if (blocked) continue;
      out.push(i0, i1, i2);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break; // degenerate/self-intersecting input: fan the rest
  }
  for (let k = 1; k + 1 < idx.length; k += 1) out.push(idx[0]!, idx[k]!, idx[k + 1]!);
  return out;
}

/** Flat cap of `ring` at height `y` facing `ny` (+1 up, -1 down). */
function addCap(mesh: UrbanMesh, ring: readonly Xz[], y: number, ny: 1 | -1, color: Xyz, uvScale = 0.1): void {
  const n: Xyz = [0, ny, 0];
  const base = ring.map((p) => mesh.vertex([p[0], y, p[1]], n, [p[0] * uvScale, p[1] * uvScale], color));
  const tris = triangulateUrbanFootprint(ring);
  for (let t = 0; t < tris.length; t += 3) mesh.tri(base[tris[t]!]!, base[tris[t + 1]!]!, base[tris[t + 2]!]!, n);
}

/**
 * Outward walls of a counter-clockwise ring from `y0` to `y1`. UVs tile one unit per `bay` metres along the wall and
 * per `storey` metres up it, the room grid the parallax interior material expects (`fract(uv)` is one room).
 */
function addWalls(mesh: UrbanMesh, ring: readonly Xz[], y0: number, y1: number, color: Xyz, bay: number, storey: number): void {
  let run = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const n: Xyz = [dz / len, 0, -dx / len];
    const u0 = run / bay, u1 = (run + len) / bay;
    const v0 = 0, v1 = (y1 - y0) / storey;
    mesh.quad([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], n, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], color);
    run += len;
  }
}

function isConvexRing(ring: readonly Xz[]): boolean {
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!, c = ring[(i + 2) % ring.length]!;
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < -1e-9) return false;
  }
  return true;
}

/** Hipped roof: every eave edge rises to the footprint centroid (convex footprints only). */
function addHipRoof(mesh: UrbanMesh, ring: readonly Xz[], y: number, rise: number, color: Xyz): void {
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p[0]; cz += p[1]; }
  cx /= ring.length; cz /= ring.length;
  const apex: Xyz = [cx, y + rise, cz];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const pa: Xyz = [a[0], y, a[1]], pb: Xyz = [b[0], y, b[1]];
    const ux = pb[0] - pa[0], uy = 0, uz = pb[2] - pa[2];
    const vx = apex[0] - pa[0], vy = rise, vz = apex[2] - pa[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.hypot(nx, ny, nz) || 1;
    const n: Xyz = [nx / l, ny / l, nz / l];
    mesh.tri(mesh.vertex(pa, n, [0, 0], color), mesh.vertex(pb, n, [1, 0], color), mesh.vertex(apex, n, [0.5, 1], color), n);
  }
}

/** Flat ribbon of `width` along a polyline at `lift` above it, facing up. */
function addRibbon(mesh: UrbanMesh, line: readonly Xyz[], width: number, lift: number, color: Xyz): void {
  if (line.length < 2) return;
  let total = 0;
  const lengths = [0];
  for (let i = 1; i < line.length; i += 1) {
    total += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![2] - line[i - 1]![2]);
    lengths.push(total);
  }
  const half = width * 0.5;
  let prevL = -1, prevR = -1;
  for (let i = 0; i < line.length; i += 1) {
    const p = line[i]!;
    const q = line[Math.min(i + 1, line.length - 1)]!, o = line[Math.max(i - 1, 0)]!;
    const tx = q[0] - o[0], tz = q[2] - o[2];
    const tl = Math.hypot(tx, tz) || 1;
    const sx = -tz / tl * half, sz = tx / tl * half;
    const y = p[1] + lift;
    const v = lengths[i]! / Math.max(width, 1e-3);
    const l = mesh.vertex([p[0] + sx, y, p[2] + sz], [0, 1, 0], [0, v], color);
    const r = mesh.vertex([p[0] - sx, y, p[2] - sz], [0, 1, 0], [1, v], color);
    if (prevL >= 0) {
      mesh.tri(prevL, prevR, r, [0, 1, 0]);
      mesh.tri(prevL, r, l, [0, 1, 0]);
    }
    prevL = l; prevR = r;
  }
}

const rgb = (hex: string): Xyz => {
  const [r, g, b] = parsePureAuraColorLinear(hex as AuraColor);
  return [r, g, b];
};

const DISTRICT_TINT: Readonly<Record<string, string>> = {
  downtown: "#8e9aa6", commercial: "#b59f86", residential: "#c9b49a", industrial: "#8a857c", park: "#6f8a5c"
};

const ARCHETYPE_TINT: Readonly<Record<string, string>> = {
  residential: "#c8b29a", commercial: "#b8a48c", office: "#9aa6b2", industrial: "#8c877e",
  civic: "#d2c8b6", historic: "#b68a6a", mixed: "#b0a698", tower: "#8f9cab"
};

const TREE_CROWN_TINT: Readonly<Record<string, string>> = {
  oak: "#3f6b2e", plane: "#4d7a34", linden: "#557f36", maple: "#6a7f2c", birch: "#7a9a48",
  pine: "#2c5132", palm: "#5c8a3a", cherry: "#c98aa0"
};

/** Group transform fields a descriptor carries (from options or chained `position` / `rotate` / `scale`). */
function urbanTransformOf(descriptor: object): { position?: AuraVec3; rotation?: AuraVec3; scale?: number | AuraVec3 } {
  const { position, rotation, scale } = descriptor as { position?: AuraVec3; rotation?: AuraVec3; scale?: number | AuraVec3 };
  return {
    ...(position !== undefined ? { position } : {}),
    ...(rotation !== undefined ? { rotation } : {}),
    ...(scale !== undefined ? { scale } : {})
  };
}

function pushNode(nodes: AuraSceneNode[], node: AuraSceneNode | null): void {
  if (node) nodes.push(node);
}

/** City layout → ground, roads, sidewalks, building facades and roofs, bridges and the highway loop. */
function cityMeshNodes(id: string, layout: ProceduralCityLayout, interiorMaterial: AuraMaterialSpec | null): AuraSceneNode[] {
  const nodes: AuraSceneNode[] = [];
  const b = layout.bounds;
  const margin = 12;
  const ground = new UrbanMesh();
  ground.quad(
    [[b.minX - margin, -0.02, b.minZ - margin], [b.maxX + margin, -0.02, b.minZ - margin], [b.maxX + margin, -0.02, b.maxZ + margin], [b.minX - margin, -0.02, b.maxZ + margin]],
    [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], rgb("#4b4f47")
  );
  pushNode(nodes, ground.node(`${id}-ground`, material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.95 }), false));

  // Roads follow their centerline; a bridge's arch and the ramps up to the canal crossing are already in it.
  const bridgeBySegment = new Map(layout.bridges.map((bridge) => [bridge.roadSegmentId, bridge] as const));
  const roads = new UrbanMesh();
  const bridgeStructure = new UrbanMesh();
  const asphalt = rgb("#ffffff");
  for (const road of layout.roadSegments) {
    const bridge = bridgeBySegment.get(road.id);
    const width = road.width + (road.kind === "arterial" ? 0.4 : 0);
    const line = smoothRoadProfile(road.centerline);
    // Crossing streets overlap at intersections, so the wider road lies a little lower than the narrower one.
    addRibbon(roads, line, width, road.lanes > 2 ? 0.02 : 0.035, asphalt);
    if (line.some((p) => p[1] > 1)) addElevatedDeck(bridgeStructure, line, width, bridge?.piers);
  }
  pushNode(nodes, roads.node(`${id}-roads`, material.pbr({ color: "#2e3236", roughness: 0.86 }), false));
  pushNode(nodes, bridgeStructure.node(`${id}-bridges`, material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.88 })));

  // Sidewalk ring tops, curb faces and the raised block plaza the lots stand on.
  const sidewalks = new UrbanMesh();
  const concrete = rgb("#b9b6ae");
  const plaza = rgb("#8f8c84");
  for (const walk of layout.sidewalks) {
    const outer = cleanRing(walk.outerRing);
    const inner = cleanRing(walk.innerRing);
    const h = walk.curbHeight;
    if (outer.length < 3) continue;
    addWalls(sidewalks, outer, 0, h, concrete, 1, 1);
    if (inner.length === outer.length) {
      for (let i = 0; i < outer.length; i += 1) {
        const o0 = outer[i]!, o1 = outer[(i + 1) % outer.length]!, i0 = inner[i]!, i1 = inner[(i + 1) % inner.length]!;
        sidewalks.quad([[o0[0], h, o0[1]], [o1[0], h, o1[1]], [i1[0], h, i1[1]], [i0[0], h, i0[1]]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], concrete);
      }
      addCap(sidewalks, inner, h - 0.005, 1, plaza);
    } else {
      addCap(sidewalks, outer, h, 1, concrete);
    }
  }
  pushNode(nodes, sidewalks.node(`${id}-sidewalks`, material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.9 }), false));

  // Buildings: one facade mesh (parallax interiors when enabled) and one roof mesh.
  const facades = new UrbanMesh();
  const roofs = new UrbanMesh();
  for (const lot of layout.lots) {
    const ring = cleanRing(lot.footprint);
    if (ring.length < 3 || !(lot.height > 0)) continue;
    const base = lot.center[1];
    const top = base + lot.height;
    const storey = lot.height / Math.max(1, lot.floors);
    const tint = rgb(DISTRICT_TINT[lot.district] ?? "#b0a698");
    addWalls(facades, ring, base, top, tint, 3.2, storey);
    addCap(roofs, ring, top, 1, [tint[0] * 0.55, tint[1] * 0.55, tint[2] * 0.55]);
    // Roof plant/parapet block so skylines read at a distance.
    const plant = Math.min(lot.width, lot.depth) * 0.22;
    if (plant > 0.6) roofs.box([lot.center[0], top + plant * 0.4, lot.center[2]], [plant, plant * 0.4, plant * 0.8], lot.yawRad, rgb("#6f7276"));
  }
  const facadeMaterial = interiorMaterial ?? material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.7 });
  pushNode(nodes, facades.node(`${id}-facades`, facadeMaterial));
  pushNode(nodes, roofs.node(`${id}-roofs`, material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.8 })));

  if (layout.highwayLoop) nodes.push(...roadSplineMeshNodes(`${id}-highway`, layout.highwayLoop, { points: [] }));
  return nodes;
}

/** A straight road's centerline with its height resampled as ramp plus arch, so the deck bends smoothly. */
function smoothRoadProfile(line: readonly Xyz[]): readonly Xyz[] {
  const first = line[0], last = line[line.length - 1];
  if (!first || !last) return line;
  const middle = line[Math.floor(line.length / 2)]!;
  const arch = middle[1] - (first[1] + last[1]) * 0.5;
  if (Math.abs(arch) < 1e-6) return line;
  const steps = 16;
  return Array.from({ length: steps + 1 }, (_, i): Xyz => {
    const t = i / steps;
    return [first[0] + (last[0] - first[0]) * t, first[1] + (last[1] - first[1]) * t + Math.sin(Math.PI * t) * arch, first[2] + (last[2] - first[2]) * t];
  });
}

/** Slab under an elevated road (kerb strips, sides and underside following its profile) plus box piers to the ground. */
function addElevatedDeck(mesh: UrbanMesh, line: readonly Xyz[], width: number, piers: readonly Xyz[] | undefined): void {
  const thickness = 0.7, shoulder = 0.35;
  const first = line[0]!, last = line[line.length - 1]!;
  const dx = last[0] - first[0], dz = last[2] - first[2];
  const span = Math.hypot(dx, dz);
  if (span < 1e-3) return;
  const nx = -dz / span, nz = dx / span;
  const concrete = rgb("#9a9a94"), pierTint = rgb("#8b8b85");
  const half = width * 0.5 + shoulder;
  const at = (p: Xyz, lateral: number, down: number): Xyz => [p[0] + nx * lateral, p[1] - down, p[2] + nz * lateral];
  const uv: readonly [Xz, Xz, Xz, Xz] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i]!, b = line[i + 1]!;
    for (const side of [1, -1] as const) {
      // Kerb strip beside the asphalt, then the slab's side.
      mesh.quad([at(a, side * width * 0.5, -0.015), at(b, side * width * 0.5, -0.015), at(b, side * half, -0.015), at(a, side * half, -0.015)], [0, 1, 0], uv, concrete);
      mesh.quad([at(a, side * half, -0.015), at(b, side * half, -0.015), at(b, side * half, thickness), at(a, side * half, thickness)], [nx * side, 0, nz * side], uv, concrete);
    }
    mesh.quad([at(a, -half, thickness), at(b, -half, thickness), at(b, half, thickness), at(a, half, thickness)], [0, -1, 0], uv, concrete);
  }
  const heightAt = (x: number, z: number): number => {
    const f = Math.max(0, Math.min(1, ((x - first[0]) * dx + (z - first[2]) * dz) / (span * span))) * (line.length - 1);
    const i = Math.min(line.length - 2, Math.floor(f));
    return line[i]![1] + (line[i + 1]![1] - line[i]![1]) * (f - i);
  };
  const yaw = Math.atan2(dx, dz);
  const feet = piers ?? [0.25, 0.75].map((t): Xyz => [first[0] + dx * t, 0, first[2] + dz * t]);
  for (const pier of feet) {
    const top = heightAt(pier[0], pier[2]) - thickness + 0.05;
    if (top - pier[1] < 0.2) continue;
    mesh.box([pier[0], (top + pier[1]) * 0.5, pier[2]], [width * 0.3, (top - pier[1]) * 0.5, 0.9], yaw, pierTint);
  }
}

/** Decoded OSM dataset → facade meshes, roofs and instanced street trees. */
function osmCityMeshNodes(id: string, dataset: OsmCityDataset, interiorMaterial: AuraMaterialSpec | null, trees: boolean): AuraSceneNode[] {
  const nodes: AuraSceneNode[] = [];
  const glass = new UrbanMesh();
  const plain = new UrbanMesh();
  const roofs = new UrbanMesh();
  for (const building of dataset.buildings) {
    const ring = cleanRing(building.footprint);
    if (ring.length < 3 || !(building.height > 0)) continue;
    const base = building.baseElevation ?? 0;
    const top = base + building.height;
    const tint = rgb(ARCHETYPE_TINT[building.archetype ?? "mixed"] ?? "#b0a698");
    const facade = interiorMaterial && building.interiors !== false ? glass : plain;
    addWalls(facade, ring, base, top, building.landmark ? [tint[0] * 1.15, tint[1] * 1.1, tint[2] * 0.9] : tint, 3.2, 3.4);
    const roofTint: Xyz = [tint[0] * 0.5, tint[1] * 0.46, tint[2] * 0.42];
    if (building.pitchedRoof && isConvexRing(ring)) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
      addHipRoof(roofs, ring, top, Math.min(maxX - minX, maxZ - minZ) * 0.35, roofTint);
    } else {
      addCap(roofs, ring, top, 1, roofTint);
    }
  }
  if (interiorMaterial) pushNode(nodes, glass.node(`${id}-facades`, interiorMaterial));
  pushNode(nodes, plain.node(`${id}-walls`, material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.72 })));
  pushNode(nodes, roofs.node(`${id}-roofs`, material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.82 })));

  if (trees && dataset.trees.length > 0) {
    const trunks = dataset.trees.map((tree) => {
      const trunkH = Math.max(0.5, tree.height * 0.38);
      return { position: [tree.x, (tree.y ?? 0) + trunkH * 0.5, tree.z] as AuraVec3, scale: [0.22, trunkH, 0.22] as AuraVec3 };
    });
    const crowns = dataset.trees.map((tree) => {
      const r = Math.max(0.6, tree.height * 0.32);
      const crownY = (tree.y ?? 0) + Math.max(0.5, tree.height * 0.38) + r * 0.8;
      return { position: [tree.x, crownY, tree.z] as AuraVec3, scale: [r, r * (tree.species === "pine" ? 1.5 : 1.05), r] as AuraVec3 };
    });
    nodes.push(
      instances.cylinder({ name: `${id}-tree-trunks`, transforms: trunks, material: material.pbr({ color: "#5a4632", roughness: 0.9 }), castShadow: true }).toJSON(),
      instances.sphere({
        name: `${id}-tree-crowns`,
        transforms: crowns,
        colors: dataset.trees.map((tree) => TREE_CROWN_TINT[tree.species ?? "oak"] ?? "#3f6b2e"),
        material: material.pbr({ color: "#ffffff", roughness: 0.85 }),
        castShadow: true
      }).toJSON()
    );
  }
  return nodes;
}

/* -------------------------------------------------------------------------- */
/* Public Pure Builders                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 1-quad tangent-space ray-box parallax interior room material (`material.parallaxRoom`).
 * Renders a full 3D furnished room with mid-room furniture depth card, 4×4 atlas
 * grid cell selection, Venetian blinds, outer mullions, PBR glass Fresnel, and
 * deterministic `nightLitRatio` illumination on both WebGPU (WGSL) and WebGL2 (GLSL ES 3.00).
 */
export function materialParallaxRoom(options: AuraParallaxRoomOptions = {}): AuraMaterialSpec {
  const { atlas, ...rest } = options;
  const spec = createParallaxRoomShaderSpec({
    ...rest,
    hasAtlas: atlas !== undefined
  });
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: spec.glsl.vertex, fragment: spec.glsl.fragment },
    wgsl: { vertex: spec.wgsl.vertex, fragment: spec.wgsl.fragment },
    uniforms: lowerUrbanUniforms(spec.uniforms, atlas)
  };
  assertPureCustomMaterialSpec(custom, "materialParallaxRoom");
  return {
    kind: "custom",
    custom,
    userData: {
      aura3dUrban: "parallax-room",
      ...spec.metadata
    }
  };
}

/**
 * Deterministic procedural city generator (`world.city`): street graph
 * (`"grid" | "organic" | "wfc"`), filleted intersections, sidewalks, subdivided
 * lots with WFC modular facades, bridges, elevated banked highway loop, AI traffic
 * lanes, parallax interior tags, and neon facade anchors. `scene().add(city)` mounts it as meshes (see
 * {@link AuraCityBuilder}); `interiors: false` swaps the parallax-room glass facades for tinted PBR walls.
 */
export function worldCity(options: AuraCityOptions): AuraCityBuilder {
  const layout = generateProceduralCity(options);
  const id = options.id ?? `city-${layout.roadStyle}-${Math.round(layout.seed)}`;
  const interiorMaterial =
    options.interiors !== false
      ? materialParallaxRoom({ seed: layout.seed, nightLitRatio: 0.65, midPlane: true })
      : null;

  const handle: AuraCityHandle = Object.freeze({
    id,
    seed: layout.seed,
    size: layout.size,
    roadStyle: layout.roadStyle,
    layout,
    interiorMaterial
  });

  const node: AuraCityNode = {
    kind: "procedural-city",
    id,
    name: options.name ?? id,
    options,
    ...(options.position ? { position: options.position } : {}),
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  let parts: readonly AuraSceneNode[] | undefined;
  const lower = (descriptor: AuraCityNode): AuraGroupNode => {
    parts ??= cityMeshNodes(id, layout, interiorMaterial);
    return group(descriptor.name ?? id, parts, urbanTransformOf(descriptor)).toJSON();
  };
  const builder = new AuraWorldNodeBuilder<AuraCityNode, AuraGroupNode>({ ...node }, lower) as AuraCityBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    layout: { value: layout, enumerable: true }
  });
  return builder;
}

/** Road deck, guardrail and bridge-pier meshes as custom-geometry nodes (empty meshes are skipped). */
function roadSplineMeshNodes(id: string, geometry: RoadSplineGeometryResult, options: AuraRoadSplineOptions): AuraSceneNode[] {
  const parts: readonly (readonly [string, RoadSplineGeometryResult["roadMesh"], () => AuraMaterialSpec])[] = [
    ["road", geometry.roadMesh, () => options.roadMaterial ?? material.pbr({ color: "#2b2f33", roughness: 0.82 })],
    ["guardrails", geometry.guardrailMesh, () => options.guardrailMaterial ?? material.pbr({ color: "#a9b0b6", roughness: 0.35, metallic: 0.85 })],
    ["piers", geometry.bridgePierMesh, () => options.pierMaterial ?? material.pbr({ color: "#8d8f8c", roughness: 0.9 })]
  ];
  const nodes: AuraSceneNode[] = [];
  for (const [part, mesh, surface] of parts) {
    if (mesh.vertexCount < 3 || mesh.indices.length < 3) continue;
    const spec = geometryNodes.define({ positions: mesh.positions, normals: mesh.normals, uvs: mesh.uvs, indices: mesh.indices });
    nodes.push(geometryNodes.custom(spec, { name: `${id}-${part}`, material: surface(), castShadow: true, receiveShadow: true }).toJSON());
  }
  return nodes;
}

/**
 * Spline-extruded multi-lane road builder (`world.roadSpline`) with centripetal
 * corner banking, auto-detected bridge spans & piers, guardrails, streetlights,
 * and an AI traffic lane spline graph.
 */
export function worldRoadSpline(options: AuraRoadSplineOptions): AuraRoadSplineBuilder {
  const geometry = buildRoadSplineGeometry(options);
  const id = options.id ?? `road-spline-${geometry.lanes}l-${options.points.length}p`;

  const handle: AuraRoadSplineHandle = Object.freeze({
    id,
    lanes: geometry.lanes,
    width: geometry.width,
    totalLength: geometry.totalLength,
    geometry,
    bridges: geometry.bridges,
    streetlights: geometry.streetlights,
    laneGraph: geometry.laneGraph
  });

  const node: AuraRoadSplineNode = {
    kind: "road-spline",
    id,
    name: options.name ?? id,
    options,
    ...(options.position ? { position: options.position } : {}),
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  let parts: readonly AuraSceneNode[] | undefined;
  const lower = (descriptor: AuraRoadSplineNode): AuraGroupNode => {
    parts ??= roadSplineMeshNodes(id, geometry, options);
    const { position, rotation, scale } = descriptor as AuraRoadSplineNode & { readonly rotation?: AuraVec3; readonly scale?: number | AuraVec3 };
    return group(descriptor.name ?? id, parts, {
      ...(position !== undefined ? { position } : {}),
      ...(rotation !== undefined ? { rotation } : {}),
      ...(scale !== undefined ? { scale } : {})
    }).toJSON();
  };
  const builder = new AuraWorldNodeBuilder<AuraRoadSplineNode, AuraGroupNode>({ ...node }, lower) as AuraRoadSplineBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    geometry: { value: geometry, enumerable: true }
  });
  return builder;
}

/**
 * Streaming binary OpenStreetMap city builder (`world.osmCity`) supporting
 * asset URLs, typed `AuraAssetRef`, or pre-loaded `AOSM` binary payloads with
 * frustum-culled chunk batching and optional parallax interiors & street trees. `scene().add(city)` mounts the
 * decoded data as meshes; a URL or asset-ref city must get its bytes through `handle.mountBinary(bytes)` first
 * (adding it earlier throws `missing-asset`, since rendering never fetches).
 */
export function worldOsmCity(
  cityBinAsset: AuraOsmCitySource,
  options: AuraOsmCityOptions = {}
): AuraOsmCityBuilder {
  let assetUrl: string | null = null;
  let binaryPayload: Uint8Array | ArrayBuffer | null = null;

  if (typeof cityBinAsset === "string") {
    if (cityBinAsset.trim().length === 0) {
      throw new RangeError("worldOsmCity: cityBinAsset URL string must be non-empty.");
    }
    assetUrl = cityBinAsset.trim();
  } else if (cityBinAsset instanceof Uint8Array || cityBinAsset instanceof ArrayBuffer) {
    binaryPayload = cityBinAsset;
  } else if (cityBinAsset && typeof cityBinAsset === "object" && typeof cityBinAsset.url === "string" && cityBinAsset.url.trim().length > 0) {
    assetUrl = cityBinAsset.url.trim();
  } else {
    throw new RangeError("worldOsmCity: cityBinAsset must be a non-empty URL string, AuraAssetRef, Uint8Array, or ArrayBuffer.");
  }

  const interiors = options.interiors ?? true;
  const trees = options.trees ?? true;
  const streamerOpts: OsmCityStreamerOptions = {
    ...(options.chunkSizeMeters !== undefined ? { chunkSizeMeters: options.chunkSizeMeters } : {}),
    ...(options.maxResidentChunks !== undefined ? { maxResidentChunks: options.maxResidentChunks } : {}),
    ...(options.maxDrawDistance !== undefined ? { maxDrawDistance: options.maxDrawDistance } : {}),
    includeTrees: trees,
    interiors
  };

  let currentStreamer: OsmCityChunkStreamer | null = null;
  const mountBinary = (buffer: Uint8Array | ArrayBuffer): OsmCityChunkStreamer => {
    const dataset = decodeOsmCityBinary(buffer);
    currentStreamer = new OsmCityChunkStreamer(dataset, streamerOpts);
    return currentStreamer;
  };

  if (binaryPayload !== null) {
    mountBinary(binaryPayload);
  } else {
    // Validate numeric streamer options upfront even before async binary load
    new OsmCityChunkStreamer({ buildings: [], trees: [] }, streamerOpts);
  }

  const id = options.id ?? `osm-city-${sanitizeIdFragment(assetUrl ?? "binary")}`;
  const interiorMaterial = interiors ? materialParallaxRoom({ seed: 2048, nightLitRatio: 0.58 }) : null;

  const handle: AuraOsmCityHandle = {
    id,
    assetUrl,
    interiors,
    trees,
    get streamer() {
      return currentStreamer;
    },
    interiorMaterial,
    mountBinary
  };

  const node: AuraOsmCityNode = {
    kind: "osm-city",
    id,
    name: options.name ?? id,
    assetUrl,
    options,
    ...(options.position ? { position: options.position } : {}),
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  let lowered: { readonly streamer: OsmCityChunkStreamer; readonly parts: readonly AuraSceneNode[] } | undefined;
  const lower = (descriptor: AuraOsmCityNode): AuraGroupNode => {
    const streamer = currentStreamer;
    if (!streamer) {
      throw new AuraRuntimeError(
        "missing-asset",
        `world.osmCity("${assetUrl ?? "binary"}") has no decoded city data, so scene().add has nothing to draw and rendering ` +
          "never fetches. Fetch the AOSM bytes yourself and call city.handle.mountBinary(bytes) before scene().add(city), " +
          "or pass the bytes directly: world.osmCity(bytes)."
      );
    }
    if (lowered?.streamer !== streamer) lowered = { streamer, parts: osmCityMeshNodes(id, streamer.dataset, interiorMaterial, trees) };
    return group(descriptor.name ?? id, lowered.parts, urbanTransformOf(descriptor)).toJSON();
  };
  const builder = new AuraWorldNodeBuilder<AuraOsmCityNode, AuraGroupNode>({ ...node }, lower) as AuraOsmCityBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

/**
 * Procedural hanging neon sign prefab (`prefabs.neonSign`) with 3D glass tube
 * stroke geometry, `"steady" | "buzz" | "misfire"` flicker state machine, and
 * optional LTC linear tube area-light descriptor.
 */
export function prefabsNeonSign(options: AuraNeonSignOptions): AuraNeonSignBuilder {
  const { color, id: optId, name: optName, position, rotation, scale, diagnosticsLabel, ...rest } = options;
  const spec = createNeonSignSpec({
    ...rest,
    ...(color !== undefined ? { color: resolveLinearColor(color) } : {})
  });
  const id = optId ?? `neon-sign-${sanitizeIdFragment(spec.normalizedText)}`;

  const handle: AuraNeonSignHandle = Object.freeze({
    id,
    spec,
    tubeLight: spec.tubeLight,
    sampleFlicker: spec.sampleFlicker
  });

  const node: AuraNeonSignNode = {
    kind: "neon-sign",
    id,
    name: optName ?? id,
    options,
    ...(position ? { position } : {}),
    ...(rotation ? { rotation } : {}),
    ...(scale !== undefined ? { scale } : {}),
    ...(diagnosticsLabel ? { diagnosticsLabel } : {})
  };

  const builder = new AuraWorldNodeBuilder<AuraNeonSignNode>({ ...node }) as AuraNeonSignBuilder;
  Object.defineProperties(builder, {
    handle: { value: handle, enumerable: true },
    spec: { value: spec, enumerable: true }
  });
  return builder;
}

/**
 * Dual WGSL + GLSL ES 3.00 LED billboard material (`material.ledBillboard`)
 * featuring an RGB subpixel pixel-pitch grille, scanlines, and animated glitch
 * distortion with optional external `atlas` texture.
 */
export function materialLedBillboard(options: AuraLedBillboardOptions = {}): AuraMaterialSpec {
  const { atlas, accentColor, ...rest } = options;
  const spec = createLedBillboardShaderSpec({
    ...rest,
    hasAtlas: atlas !== undefined,
    ...(accentColor !== undefined ? { accentColor: resolveLinearColor(accentColor) } : {})
  });
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: spec.glsl.vertex, fragment: spec.glsl.fragment },
    wgsl: { vertex: spec.wgsl.vertex, fragment: spec.wgsl.fragment },
    uniforms: lowerUrbanUniforms(spec.uniforms, atlas)
  };
  assertPureCustomMaterialSpec(custom, "materialLedBillboard");
  return {
    kind: "custom",
    custom,
    userData: {
      aura3dUrban: "led-billboard",
      ...spec.metadata
    }
  };
}
