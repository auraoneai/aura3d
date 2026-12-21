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

export type AuraCityBuilder = AuraWorldNodeBuilder<AuraCityNode> & {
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

export type AuraOsmCityBuilder = AuraWorldNodeBuilder<AuraOsmCityNode> & {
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
 * lanes, parallax interior tags, and neon facade anchors.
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

  const builder = new AuraWorldNodeBuilder<AuraCityNode>({ ...node }) as AuraCityBuilder;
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
 * frustum-culled chunk batching and optional parallax interiors & street trees.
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

  const builder = new AuraWorldNodeBuilder<AuraOsmCityNode>({ ...node }) as AuraOsmCityBuilder;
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
