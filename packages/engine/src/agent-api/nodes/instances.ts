// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.
// PRD-10 T3.8: `instances.model` gains the §4.1 world options (`static`,
// `chunkSize`, `shadowLod`, `wind`, `impostor`). When any is set, the emitted
// node carries the §7.1.5 `placements` block so the C-36 handler promotes it
// to a `scatter` node under `A3D_QR_WORLD`; flag off consumes the model node
// exactly as before.

import type { AuraAssetRef, AuraColor, AuraGroupNode, AuraMaterialSpec, AuraModelNode, AuraModelOptions, AuraPrimitiveNode, AuraPrimitiveOptions, AuraRuntimeNodeSpec, AuraSceneNode, AuraTransformSpec, AuraVec3 } from "../nodes/types.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { colorToRgba } from "../colorUtils.js";
import { geometry } from "../nodes/geometry.js";
import { buildModel, MODEL_OPTION_KEYS } from "../nodes/model.js";
import { INSTANCED_PRIMITIVE_OPTION_KEYS, primitive } from "../nodes/primitives.js";
import { createInstancedModelNode, type InstancedModelVec3 } from "../../instances-model/InstancedModel.js";
import { defineAuraCustomGeometry, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import { lights } from "./lights.js";
import { instanceFields, setInstanceField, type AuraInstanceAttributeOptions } from "./instanceAttributes.js";
import { instancedMeshFactory } from "./instancedMeshSlot.js";
import { lazyNamespace } from "../lazyNamespace.js";
import { normalizeWind, type AuraWindOptions } from "../world/wind.js";
import type { AuraWindSpec } from "../../contracts/world.js";
import { registerFrameContributor, type FrameContributor } from "@aura3d/rendering/contracts";
import { setPrd10WindState } from "@aura3d/rendering/world";
import type { RenderItem } from "@aura3d/rendering";
import type { AuraInstanceBatchingSpec } from "../../instances-model/InstancedModelBatching.js";
import type { AuraQuat } from "../../contracts/sceneGraph.js";
import { assertValidPivot, hasNonzeroPivot } from "../pivotGuard.js";

/**
 * GU47 E-G (WP-7): what an instance colour multiplies — `"base"` (base
 * colour, today's behaviour), `"emissive"` (emissive only) or `"both"`.
 * Stamped on the node for the renderer (E-D reads it).
 * GU47(E-D): E-D declares `AuraInstanceColorTarget` and the node fields
 * `AuraPrimitiveNode.instanceColorTarget` / `AuraModelNode.instanceColorTarget`
 * in nodes/types.ts; swap this local alias and the structural stamps below to
 * them once E-D merges.
 */
type InstanceColorTarget = "base" | "emissive" | "both";

/**
 * GU47 E-G (WP-7): instance wind without the WORLD lane. `true` sways with
 * the default wind (or the scene's `world.wind` node when WORLD is on); an
 * object tunes it with the `world.wind` options plus `assetHeight`, the
 * mesh-local height that bends fully (default 1, in the mesh's own units).
 * Every wind instance in a frame shares one wind field (the first wind node).
 */
export type AuraInstanceWindOption = boolean | (AuraWindOptions & { readonly assetHeight?: number });

/** The options every `instances.<primitive>` builder takes. */
export type AuraInstancedPrimitiveOptions = AuraPrimitiveOptions & AuraInstanceAttributeOptions & {
  readonly transforms: readonly AuraTransformSpec[];
  readonly colors?: readonly AuraColor[];
  /** GU47 E-G: what the instance `colors` tint (default `"base"`). */
  readonly instanceColorTarget?: InstanceColorTarget;
  /** GU47 E-G: bend the instances in the wind (Path G `prd10.wind` deform, no WORLD lane needed). */
  readonly wind?: AuraInstanceWindOption;
};

/* ------------------------------------------------------------------------- */
/* GU47 E-G (WP-7): instance wind without the WORLD lane                      */
/* ------------------------------------------------------------------------- */

/** The resolved wind a wind-opted node carries (`node.instanceWind`). */
export interface AuraInstanceWind {
  readonly wind: Required<AuraWindSpec>;
  readonly assetHeight: number;
}

/**
 * Wind-opted nodes by their `userData` object: the compiler forwards a
 * node's `userData` reference onto every render item it emits, so the
 * contributor below can find the items of wind nodes without a label or
 * compiler change. The builder gives each wind node its own copy.
 */
const instanceWindByUserData = new WeakMap<object, AuraInstanceWind>();
let instanceWindNodeCount = 0;

/** Resolve a `wind` option (`false`/absent → null). */
export function resolveInstanceWind(option: AuraInstanceWindOption | undefined): AuraInstanceWind | null {
  if (option === undefined || option === false) return null;
  const opts = option === true ? undefined : option;
  const height = opts?.assetHeight;
  return { wind: normalizeWind(opts), assetHeight: typeof height === "number" && Number.isFinite(height) && height > 0 ? height : 1 };
}

/** The Path G opt-in label prefix of the `prd10.wind` feature. */
const WIND_LABEL_PREFIX = "prd10.wind:";

/**
 * Collect contributor (flag `A3D_QR_WORLD_WIND`): labels the render items of
 * wind-opted instance nodes with the `prd10.wind:` prefix (the feature's
 * selection contract) and, unless the WORLD lane publishes its own wind,
 * publishes this frame's wind for the deform. Registered on the first
 * wind-opted build, so apps without instance wind never run it.
 */
export const INSTANCE_WIND_CONTRIBUTOR: FrameContributor = {
  id: "prd10.instanceWind",
  owner: "prd10",
  flag: "A3D_QR_WORLD_WIND",
  phases: ["collect"],
  order: 10,
  collect(items, ctx) {
    if (instanceWindNodeCount === 0) return items;
    const out = labelInstanceWindItems(items);
    if (out.wind && !ctx.flags.on("A3D_QR_WORLD")) setPrd10WindState(out.wind.wind, ctx.timeSeconds, out.wind.assetHeight);
    return out.items;
  }
};

/** Prefix the items of wind nodes; returns the first wind found (the frame's wind field). */
export function labelInstanceWindItems(items: RenderItem[]): { readonly items: RenderItem[]; readonly wind: AuraInstanceWind | null } {
  let wind: AuraInstanceWind | null = null;
  let out: RenderItem[] | null = null;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const data = (item as { readonly userData?: unknown }).userData;
    const spec = typeof data === "object" && data !== null ? instanceWindByUserData.get(data) : undefined;
    if (!spec) continue;
    wind ??= spec;
    const label = item.label ?? "";
    if (label.startsWith(WIND_LABEL_PREFIX)) continue;
    out ??= items.slice();
    out[i] = { ...item, label: `${WIND_LABEL_PREFIX}${label}` };
  }
  return { items: out ?? items, wind };
}

let releaseInstanceWindContributor: (() => void) | null = null;

/**
 * Give a wind-opted node its own `userData` (a copy of the authored one),
 * register it and make sure the contributor is installed.
 */
function adoptInstanceWind(userData: unknown, wind: AuraInstanceWind): Record<string, unknown> {
  const own: Record<string, unknown> = typeof userData === "object" && userData !== null ? { ...(userData as Record<string, unknown>) } : {};
  instanceWindByUserData.set(own, wind);
  instanceWindNodeCount += 1;
  releaseInstanceWindContributor ??= registerFrameContributor(INSTANCE_WIND_CONTRIBUTOR);
  return own;
}

/**
 * GU47 E-G (WP-7): one clustered point light per instance of
 * `instances.model` (lamp posts, lanterns). `offset` is in the instance's
 * local frame (it rotates and scales with the instance); `power` is in watts
 * and `distance` is the light range in metres (`lights.point`).
 */
export interface AuraInstanceLightsOptions {
  readonly offset: AuraVec3;
  readonly color: string;
  readonly power: number;
  readonly distance: number;
}

/**
 * `instances.model({ impostor })` object form: the atlas source plus band and bake settings.
 * `atlas: "auto"` bakes a 64- or 144-view hemi-octahedral atlas from the loaded model at mount (per-vertex albedo
 * from base colour, vertex colours and CPU-side base-colour textures). A texture asset is a baked albedo atlas whose
 * `metadata.impostor` names the normal/depth atlas and layout (see `InstanceImpostorAssetMetadata`).
 */
export interface AuraInstanceImpostorOptions {
  readonly atlas?: AuraAssetRef<"texture"> | "auto";
  /** Camera distance (m) where the impostor band starts when `lod` is not set (default 10 x model radius x mean scale). */
  readonly distance?: number;
  /** Views for the runtime bake (default 64). */
  readonly views?: 64 | 144;
  /** Texels per view tile for the runtime bake, 4..128 (default 32). */
  readonly tileResolution?: number;
}

/** `instances.model` options. */
export type AuraInstancedModelOptions = AuraModelOptions & {
  readonly transforms: readonly AuraTransformSpec[];
  readonly colors?: readonly AuraColor[];
  /**
   * Per-instance distance LOD. Level `k` draws while the instance's distance to the camera is at most
   * `levels[k].maxDistance` (ascending; `Infinity` allowed); `hysteresis` (m) widens each boundary so instances do
   * not flicker between levels. Beyond the last level an instance is drawn as an impostor card when `impostor` is
   * set and culled otherwise. Mesh levels come from the asset's `MSFT_lod` chain, else from vertex-clustered
   * reductions of the level-0 mesh (about half the triangles per level). Selection runs per instance on the CPU in
   * visible chunks on both backends.
   */
  readonly lod?: { readonly levels: readonly { readonly maxDistance: number }[]; readonly hysteresis?: number };
  readonly instancingAware?: boolean;
  /** Split each mesh's instances into draws of at most this many instances (positive integer). */
  readonly maxInstancesPerDraw?: number;
  /**
   * Merge the batch into static meshes: each (chunk, LOD level, mesh) is one pre-transformed geometry per distinct
   * instance colour (capped at 1M vertices per geometry). LOD is then chosen per chunk by its distance to the camera.
   * With `wind` the instances stay instanced (each must sway) and only their instance buffers are static.
   */
  readonly static?: boolean;
  /**
   * Spatial chunk size in metres on world X/Z. Each chunk is its own set of draws, frustum-culled by its bounds;
   * LOD is only re-evaluated for instances in visible chunks. Defaults to 32 when another draw option is set and the
   * batch has more than 256 instances.
   */
  readonly chunkSize?: number;
  /**
   * Shadow representation: `"none"` (default) casts the drawn level, `"lod1"` casts LOD 1 (or the drawn level when
   * coarser), `"impostor"` casts the impostor card silhouette for every instance (light-facing, alpha-tested).
   */
  readonly shadowLod?: "none" | "lod1" | "impostor";
  /** Wind sway; GU47 E-G: works without the WORLD lane (see `AuraInstanceWindOption`). */
  readonly wind?: AuraInstanceWindOption;
  /**
   * Octahedral impostor far band. `"auto"` bakes the atlas from the model; a texture asset is a pre-baked atlas
   * (`metadata.impostor`); the object form also sets the band distance and bake size; `"none"` turns it off.
   */
  readonly impostor?: AuraAssetRef<"texture"> | "auto" | "none" | AuraInstanceImpostorOptions;
  /** GU47 E-G: what the instance `colors` tint (default `"base"`). */
  readonly instanceColorTarget?: InstanceColorTarget;
  /** GU47 E-G: one point light per instance; the builder then returns a group (model + lights). */
  readonly lights?: AuraInstanceLightsOptions;
};

/** `instances.model`: a group (model + per-instance point lights) when `lights` is set, else the model node. */
export interface AuraInstancesModelBuilder {
  <TAsset extends AuraAssetRef<"model">>(asset: TAsset, options: AuraInstancedModelOptions & { readonly lights: AuraInstanceLightsOptions }): AuraNodeBuilder<AuraGroupNode>;
  <TAsset extends AuraAssetRef<"model">>(asset: TAsset, options: AuraInstancedModelOptions): AuraNodeBuilder<AuraModelNode>;
}

export const instances = /* @__PURE__ */ lazyNamespace(() => ({
  /**
   * Many boxes as one node and one instanced draw. `transforms` is required: one `{ position, rotation, scale }`
   * per copy, each sized by the node `size`. The node's own `position`, `rotation` and `scale` then move, turn and
   * scale the whole set about the node origin. `colors`, when given, needs one entry per transform or it throws.
   * An empty `transforms` list is allowed and draws nothing.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * const crates = instances.box({
   *   name: "crates",
   *   size: [1, 1, 1],
   *   transforms: [
   *     { position: [0, 0.5, 0] },
   *     { position: [1.2, 0.5, 0] },
   *     { position: [0.6, 1.5, 0], rotation: [0, 0.4, 0] }
   *   ],
   *   colors: ["#b08050", "#9a6b3f", "#c4925c"],
   *   material: material.pbr({ roughness: 0.8 })
   * });
   * const world = scene().add(crates);
   * ```
   */
  box: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("box", options),
  /**
   * Many spheres in one instanced draw; `size` is the diameter and a transform `scale` multiplies it. When more
   * than 64 copies would exceed 262,144 triangles at the default tessellation (from 67 spheres), the default segment
   * counts are halved or quartered; `params.widthSegments` and `params.heightSegments` you set are kept as written.
   * Other options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * const beads = instances.sphere({
   *   name: "beads",
   *   size: 0.2,
   *   transforms: Array.from({ length: 200 }, (_, index) => ({
   *     position: [Math.cos(index * 0.3) * 3, 0.1 + index * 0.02, Math.sin(index * 0.3) * 3] as const
   *   })),
   *   material: material.pbr({ color: "#f59e0b", metalness: 1, roughness: 0.3 })
   * });
   * const world = scene().add(beads);
   * ```
   */
  sphere: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("sphere", options),
  /**
   * Many flat quads in one instanced draw. Each lies on the XZ plane facing up; `size` is `[width, 1, depth]` or
   * the short form `[width, depth]`. Rotate a transform to stand a copy upright. Other options as for
   * `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // A 4 x 4 checker of floor tiles, every other one darker.
   * const cells = Array.from({ length: 16 }, (_, index) => ({ column: index % 4, row: Math.floor(index / 4) }));
   * const tiles = instances.plane({
   *   name: "tiles",
   *   size: [1, 1, 1],
   *   transforms: cells.map(({ column, row }) => ({ position: [column - 1.5, 0, row - 1.5] as const })),
   *   colors: cells.map(({ column, row }) => ((column + row) % 2 === 0 ? "#e5e7eb" : "#374151")),
   *   material: material.pbr({ roughness: 0.6 })
   * });
   * const world = scene().add(tiles);
   * ```
   */
  plane: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("plane", options),
  /**
   * Many cylinders in one instanced draw, each along its own Y axis with diameter 1 and height 1 before `size` and
   * the transform `scale`. `params.radiusTop` and `params.radiusBottom` taper all copies alike. Other options as for
   * `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * const columns = instances.cylinder({
   *   name: "columns",
   *   size: [0.6, 4, 0.6],
   *   transforms: [-6, -2, 2, 6].map((x) => ({ position: [x, 2, -3] as const })),
   *   material: material.pbr({ color: "#e7e5e4", roughness: 0.7 })
   * });
   * const world = scene().add(columns);
   * ```
   */
  cylinder: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("cylinder", options),
  /**
   * Many capsules in one instanced draw. The capsule mesh is built once for the node `size`
   * (`[diameter, total height, diameter]`), so the caps are round at that size and under a uniform transform `scale`;
   * a non-uniform `scale` distorts the caps of that copy. Other options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * const crowd = instances.capsule({
   *   name: "crowd",
   *   size: [0.5, 1.7, 0.5],
   *   transforms: [
   *     { position: [-1, 0.85, 0] },
   *     { position: [0, 0.85, 0.4] },
   *     { position: [1, 0.85, -0.2], scale: 1.1 }
   *   ],
   *   material: material.pbr({ color: "#60a5fa" })
   * });
   * const world = scene().add(crowd);
   * ```
   */
  capsule: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("capsule", options),
  /**
   * Many thin rings in one instanced draw. Each stands in its own XY plane with the hole facing +Z and is 0.95
   * across at `size: 1`; `params.tube` sets the tube radius for all copies. Other options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // Five hoops lying flat, stacked into a spring shape.
   * const hoops = instances.torus({
   *   name: "hoops",
   *   size: 1.5,
   *   params: { tube: 0.06 },
   *   transforms: [0, 1, 2, 3, 4].map((step) => ({
   *     position: [0, 0.2 + step * 0.3, 0] as const,
   *     rotation: [Math.PI / 2, 0, 0] as const
   *   })),
   *   material: material.pbr({ color: "#94a3b8", metalness: 1, roughness: 0.35 })
   * });
   * const world = scene().add(hoops);
   * ```
   */
  torus: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("torus", options),
  // ── threejs-parity L2-01 (SG-03): instanced widened kinds share the params
  // block with their `primitives.*` siblings.
  /**
   * Instanced cones, apex on +Y. The cone is unit-sized like `instances.cylinder` and `instances.sphere` (base
   * diameter 1, height 1), so a transform `scale` or the node `size` is the real width, height and depth. The base
   * radius was 1 before, which drew cones twice as wide; `params: { radius: 1 }` restores that.
   *
   * @example
   * ```ts
   * import { instances, material } from "@aura3d/engine";
   *
   * const canopies = instances.cone({
   *   name: "canopies",
   *   size: [1.8, 2.2, 1.8], // each canopy is 1.8 across and 2.2 tall
   *   transforms: [{ position: [0, 2.1, 0] }, { position: [4, 2.1, -3], scale: 1.3 }],
   *   material: material.pbr({ color: "#2f6b34", roughness: 0.9 })
   * });
   * // The former look, 3.6 across for the same size: add params: { radius: 1 }.
   * const wideCanopies = instances.cone({ name: "wide canopies", size: [1.8, 2.2, 1.8], params: { radius: 1 }, transforms: [{ position: [0, 2.1, 0] }] });
   * ```
   */
  cone: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("cone", options),
  /**
   * Many flat discs in one instanced draw, each in its own XY plane facing +Z. `params.radius` (default 1) is the
   * radius of every copy before `size` and the transform `scale`. Other options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // Lily pads lying on the water.
   * const pads = instances.circle({
   *   name: "pads",
   *   params: { radius: 0.4 },
   *   transforms: [[0, 0], [1.2, 0.6], [-0.8, 1.1]].map(([x, z]) => ({
   *     position: [x!, 0.01, z!] as const,
   *     rotation: [-Math.PI / 2, 0, 0] as const
   *   })),
   *   material: material.pbr({ color: "#3f8f4f", roughness: 0.8 })
   * });
   * const world = scene().add(pads);
   * ```
   */
  circle: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("circle", options),
  /**
   * Many flat rings (discs with a hole) in one instanced draw, each in its own XY plane facing +Z.
   * `params.innerRadius` (default 0.5) and `params.outerRadius` (default 1) apply to every copy. Other options as
   * for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // Ground markers under three pickups.
   * const markers = instances.ring({
   *   name: "markers",
   *   params: { innerRadius: 0.35, outerRadius: 0.45 },
   *   transforms: [-2, 0, 2].map((x) => ({ position: [x, 0.02, 0] as const, rotation: [-Math.PI / 2, 0, 0] as const })),
   *   material: material.pbr({ color: "#22d3ee", emissive: "#22d3ee" })
   * });
   * const world = scene().add(markers);
   * ```
   */
  ring: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("ring", options),
  /**
   * Many copies of one pipe swept along `params.path` (required: at least two `[x, y, z]` points or a curve
   * object; building the mesh throws without it). The path is in the copy's local space, so each transform moves
   * and turns the whole pipe. Other options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // The same handrail section repeated along a walkway.
   * const rails = instances.tube({
   *   name: "rails",
   *   params: { path: [[0, 0, 0], [0, 1, 0], [2, 1, 0], [2, 0, 0]], radius: 0.04 },
   *   transforms: [0, 2, 4, 6].map((x) => ({ position: [x, 0, 0] as const })),
   *   material: material.pbr({ color: "#d4d4d8", metalness: 1, roughness: 0.4 })
   * });
   * const world = scene().add(rails);
   * ```
   */
  tube: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("tube", options),
  /**
   * Many copies of one surface of revolution: the profile in `params.points` (`[radius, height, 0]` each, at
   * least two, otherwise building the mesh throws) is spun around each copy's Y axis. Other options as for
   * `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // A row of identical goblets.
   * const goblets = instances.lathe({
   *   name: "goblets",
   *   params: { points: [[0.15, 0, 0], [0.03, 0.05, 0], [0.03, 0.3, 0], [0.18, 0.5, 0]], radialSegments: 24 },
   *   transforms: [-0.6, 0, 0.6].map((x) => ({ position: [x, 0, 0] as const })),
   *   material: material.pbr({ color: "#fbbf24", metalness: 1, roughness: 0.25 })
   * });
   * const world = scene().add(goblets);
   * ```
   */
  lathe: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("lathe", options),
  /**
   * Many copies of one outline pushed out along +Z. `params.shape` is required (a list of `[x, y]` points or a
   * shape object) and `params.depth` is the thickness; pass `bevelEnabled: false` for exact dimensions. Other
   * options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // Identical L-shaped brackets along a wall.
   * const brackets = instances.extrude({
   *   name: "brackets",
   *   params: {
   *     shape: [[0, 0], [0.4, 0], [0.4, 0.1], [0.1, 0.1], [0.1, 0.4], [0, 0.4]],
   *     depth: 0.05,
   *     bevelEnabled: false
   *   },
   *   transforms: [0, 1, 2].map((x) => ({ position: [x, 1, 0] as const })),
   *   material: material.pbr({ color: "#525252", metalness: 1, roughness: 0.5 })
   * });
   * const world = scene().add(brackets);
   * ```
   */
  extrude: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("extrude", options),
  /**
   * Many copies of one flat polygon in the XY plane facing +Z, triangulated from `params.shape` (required: a
   * list of `[x, y]` points or a shape object, at most 8192 points). Other options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // Arrow markers painted along a lane.
   * const arrows = instances.shape({
   *   name: "arrows",
   *   params: { shape: [[-0.2, 0], [0.2, 0], [0.2, 0.6], [0.4, 0.6], [0, 1], [-0.4, 0.6], [-0.2, 0.6]] },
   *   transforms: [0, -3, -6].map((z) => ({
   *     position: [0, 0.02, z] as const,
   *     rotation: [-Math.PI / 2, 0, 0] as const
   *   })),
   *   material: material.pbr({ color: "#fef08a" })
   * });
   * const world = scene().add(arrows);
   * ```
   */
  shape: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("shape", options),
  /**
   * Many knotted tubes in one instanced draw. With the default `params` (`radius` 1, `tubeRadius` 0.4, `p` 2,
   * `q` 3) each copy is about 3.6 across at `size: 1`, so scale it down for small ornaments. Other options as for
   * `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * const charms = instances.torusKnot({
   *   name: "charms",
   *   size: 0.15,
   *   transforms: [-1, 0, 1].map((x) => ({ position: [x, 1, 0] as const })),
   *   colors: ["#f472b6", "#a78bfa", "#34d399"],
   *   material: material.pbr({ metalness: 0.8, roughness: 0.3 })
   * });
   * const world = scene().add(charms);
   * ```
   */
  torusKnot: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("torusKnot", options),
  /**
   * Many regular solids in one instanced draw. `params.variant` picks the solid for every copy
   * (`"icosahedron"` by default), `params.radius` (default 1) its size and `params.detail` its subdivision. Other
   * options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // A field of low-poly rocks of different sizes.
   * const rocks = instances.polyhedron({
   *   name: "rocks",
   *   params: { variant: "icosahedron", radius: 0.5 },
   *   transforms: [
   *     { position: [-2, 0.3, 0], scale: 0.6 },
   *     { position: [0, 0.5, 1], scale: 1, rotation: [0.3, 1.1, 0] },
   *     { position: [2.5, 0.4, -1], scale: [0.8, 0.5, 1.2] }
   *   ],
   *   material: material.pbr({ color: "#78716c", roughness: 0.95 })
   * });
   * const world = scene().add(rocks);
   * ```
   */
  polyhedron: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("polyhedron", options),
  /**
   * Many boxes with rounded edges in one instanced draw. `params.radius` (default 0.1, in unit-cube terms) rounds
   * every copy alike and `params.widthSegments` sets the segments per corner. Other options as for `instances.box`.
   *
   * @example
   * ```ts
   * import { instances, material, scene } from "@aura3d/engine";
   *
   * // A 3 x 3 pad of keys.
   * const keys = instances.roundedBox({
   *   name: "keys",
   *   size: [0.9, 0.3, 0.9],
   *   params: { radius: 0.15 },
   *   transforms: Array.from({ length: 9 }, (_, index) => ({
   *     position: [(index % 3) - 1, 0.15, Math.floor(index / 3) - 1] as const
   *   })),
   *   material: material.pbr({ color: "#f8fafc", roughness: 0.5 })
   * });
   * const world = scene().add(keys);
   * ```
   */
  roundedBox: (options: AuraInstancedPrimitiveOptions) => instancedPrimitive("roundedBox", options),
  /**
   * SG-01 (parity-L5): `instances.mesh(geometry, material, count)` — three.js
   * `InstancedMesh` parity on the dense instance store (per-instance
   * transforms/colors via `setMatrixAt`/`setColorAt`, `count` draw bound,
   * `computeBoundingSphere`). `geometry` accepts a @aura3d/rendering
   * `Geometry`, a builtin primitive name, or an `AuraCustomGeometrySpec`.
   */
  mesh: (
    geometry: import("./instancedMesh.js").AuraInstancedGeometryInput,
    material: AuraMaterialSpec | undefined,
    count: number,
    options?: AuraInstanceAttributeOptions
  ) => instancedMeshFactory()(geometry, material, count, options),
  /**
   * Many copies of your own mesh in one instanced draw. `spec` is a custom geometry, most easily made with
   * `geometry.define({ positions, indices })` (optional `normals`, `uvs`, `colors`); it is validated at once and
   * throws on an index that points outside `positions`. The second argument takes the options of `instances.box`
   * except `geometry`.
   *
   * @example
   * ```ts
   * import { geometry, instances, material, scene } from "@aura3d/engine";
   *
   * // One triangle, drawn as three pennants.
   * const pennant = geometry.define({ positions: [[0, 0, 0], [0.6, 0.15, 0], [0, 0.3, 0]], indices: [0, 1, 2] });
   * const pennants = instances.custom(
   *   pennant,
   *   {
   *     name: "pennants",
   *     transforms: [0, 1, 2].map((x) => ({ position: [x, 2, 0] as const })),
   *     colors: ["#ef4444", "#facc15", "#3b82f6"],
   *     material: material.pbr({ doubleSided: true })
   *   }
   * );
   * const world = scene().add(pennants);
   * ```
   */
  custom: (
    spec: AuraCustomGeometrySpec,
    options: Omit<AuraInstancedPrimitiveOptions, "geometry">
  ) => instancedPrimitive("custom", { ...options, geometry: defineAuraCustomGeometry(spec) }),
  /**
   * P2 instanced GLB models (muse3jsparity-PRD): one draw class for repeated
   * static models. Skinned actors fall back with a D1 warning at mount (E1
   * owns rigs); explicitly unaware materials warn at build.
   *
   * Skinned GLBs do not instance (each draws once). For skinned crowds use the
   * crowd kit instead: `loadCrowdPoses(asset, ...)` + `createCrowd(...)`, one
   * draw per baked pose (GU47 E-H). No option here can carry the async bake.
   */
  model: instancedModel
} as const));

function instancedModel<TAsset extends AuraAssetRef<"model">>(asset: TAsset, options: AuraInstancedModelOptions & { readonly lights: AuraInstanceLightsOptions }): AuraNodeBuilder<AuraGroupNode>;
function instancedModel<TAsset extends AuraAssetRef<"model">>(asset: TAsset, options: AuraInstancedModelOptions): AuraNodeBuilder<AuraModelNode>;
function instancedModel<TAsset extends AuraAssetRef<"model">>(asset: TAsset, options: AuraInstancedModelOptions): AuraNodeBuilder<AuraModelNode> | AuraNodeBuilder<AuraGroupNode> {
  const pivoted = validateInstancePivots(options, options.transforms);
  if (options.lights) assertPackedInstanceTransformsSupported("LIGHT", options, options.transforms, pivoted);
  const model = instancedModelNode(asset, options, pivoted);
  if (!options.lights) return model;
  // Generated lights are siblings, so live mutation of only the model would
  // leave those lights behind. This serialized marker lets runtime handles
  // reject such writes until a synchronized update path exists.
  const node = { ...model.toJSON(), instanceLightsStatic: true as const };
  const group: AuraGroupNode = {
    kind: "group",
    name: `${node.name ?? "instances.model"} with lights`,
    children: [node, ...instanceLightNodes(node.name ?? "instances.model", options.transforms, options.lights)]
  };
  return new AuraNodeBuilder<AuraGroupNode>(group);
}

/** A batch with a pivot and lookAt cannot yet produce one consistent orientation. */
function validateInstancePivots(node: AuraTransformSpec, transforms: readonly AuraTransformSpec[]): boolean {
  assertValidPivot(node.pivot);
  let pivoted = hasNonzeroPivot(node.pivot);
  for (const transform of transforms) {
    assertValidPivot(transform.pivot);
    pivoted ||= hasNonzeroPivot(transform.pivot);
  }
  if (pivoted && (node.lookAt !== undefined || transforms.some((transform) => transform.lookAt !== undefined))) {
    throw new Error("INSTANCE_PIVOT_LOOK_AT_UNSUPPORTED: pivoted instances cannot currently use lookAt; use a rotation or quaternion instead.");
  }
  return pivoted;
}

function packableScatterTransforms(node: AuraTransformSpec, transforms: readonly AuraTransformSpec[], pivoted: boolean): boolean {
  try { assertPackedInstanceTransformsSupported("SCATTER", node, transforms, pivoted); return true; } catch { return false; }
}

function hasWorldPlacements(options: AuraInstancedModelOptions): boolean {
  return options.static !== undefined || options.chunkSize !== undefined || options.shadowLod !== undefined || options.wind !== undefined || options.impostor !== undefined;
}

/** The packed scatter and generated light paths currently handle only their original XYZ Euler basis. */
function assertPackedInstanceTransformsSupported(
  path: "SCATTER" | "LIGHT",
  node: AuraTransformSpec,
  transforms: readonly AuraTransformSpec[],
  pivoted: boolean
): void {
  // The generated lights are siblings of the model, so model-level TRS is
  // not inherited by them. Instance-level TRS is packed separately below.
  const transformedLightModel = path === "LIGHT" && (
    (node.position !== undefined && node.position.some((value) => value !== 0)) ||
    (node.rotation !== undefined && node.rotation.some((value) => value !== 0)) ||
    (node.scale !== undefined && (typeof node.scale === "number" ? node.scale !== 1 : node.scale.some((value) => value !== 1)))
  );
  if (transformedLightModel) {
    throw new Error("INSTANCE_LIGHT_TRANSFORM_UNSUPPORTED: generated instance lights cannot follow a model-level position, rotation, or scale; apply placement to the individual instance transforms instead.");
  }
  if (pivoted || node.quaternion !== undefined || node.lookAt !== undefined || node.rotationOrder !== undefined ||
    transforms.some((transform) =>
      transform.quaternion !== undefined || transform.lookAt !== undefined ||
      (transform.rotationOrder !== undefined && transform.rotationOrder !== "XYZ")
    )) {
    throw new Error(`INSTANCE_${path}_TRANSFORM_UNSUPPORTED: ${path === "SCATTER" ? "scatter placement" : "instance lights"} cannot represent pivots, quaternions, lookAt, node rotationOrder, or instance rotationOrder other than XYZ; use regular instances without this option.`);
  }
}

function instanceDiagnostics(node: AuraPrimitiveNode | AuraModelNode, transforms: readonly AuraTransformSpec[], pivoted: boolean): readonly string[] | undefined {
  const messages = [...(node.ignoredOptions ?? [])];
  if (pivoted && node.frustumCulled !== false) {
    messages.push("INSTANCE_PIVOT_CULLING_DISABLED: pivoted instance bounds cannot yet be culled safely; every instance will be drawn. Set frustumCulled: false to acknowledge this cost, or remove the pivot.");
  }
  if (transforms.some((transform) =>
    !hasNonzeroPivot(transform.pivot) && !(node.kind === "model" && hasNonzeroPivot(node.pivot)) &&
    (transform.quaternion !== undefined || (transform.rotationOrder !== undefined && transform.rotationOrder !== "ZYX"))
  )) {
    messages.push("INSTANCE_ROTATION_IGNORED: legacy instance rendering does not apply quaternion or nondefault rotationOrder without a pivot. Use the default Euler rotation for those instances.");
  }
  return messages.length ? messages : undefined;
}

/** Rotate `v` by Euler XYZ radians — the same basis as `packScatterPlacements` (three.js XYZ order). */
function rotateEulerXYZ(v: readonly [number, number, number], r: readonly [number, number, number]): [number, number, number] {
  const cx = Math.cos(r[0]), sx = Math.sin(r[0]);
  const cy = Math.cos(r[1]), sy = Math.sin(r[1]);
  const cz = Math.cos(r[2]), sz = Math.sin(r[2]);
  const m00 = cy * cz, m01 = -cy * sz, m02 = sy;
  const m10 = cz * sx * sy + cx * sz, m11 = cx * cz - sx * sy * sz, m12 = -cy * sx;
  const m20 = sx * sz - cx * cz * sy, m21 = cx * sy * sz + cz * sx, m22 = cx * cy;
  return [m00 * v[0] + m01 * v[1] + m02 * v[2], m10 * v[0] + m11 * v[1] + m12 * v[2], m20 * v[0] + m21 * v[1] + m22 * v[2]];
}

/**
 * GU47 E-G (WP-7): one `lights.point` per instance at
 * `position + R(rotation) * (scale * offset)`, in the model node's space.
 * Many point lights take the renderer's clustered-light path.
 */
export function instanceLightNodes(name: string, transforms: readonly AuraTransformSpec[], spec: AuraInstanceLightsOptions): AuraSceneNode[] {
  const pivoted = validateInstancePivots({}, transforms);
  assertPackedInstanceTransformsSupported("LIGHT", {}, transforms, pivoted);
  return transforms.map((t, i) => {
    const p = t.position ?? [0, 0, 0];
    const s = t.scale === undefined ? [1, 1, 1] : typeof t.scale === "number" ? [t.scale, t.scale, t.scale] : t.scale;
    const local: [number, number, number] = [spec.offset[0] * s[0]!, spec.offset[1] * s[1]!, spec.offset[2] * s[2]!];
    const o = rotateEulerXYZ(local, t.rotation ?? [0, 0, 0]);
    return lights.point({
      name: `${name} light ${i}`,
      position: [p[0] + o[0], p[1] + o[1], p[2] + o[2]],
      color: spec.color,
      power: spec.power,
      distance: spec.distance
    }).toJSON() as AuraSceneNode;
  });
}

function instancedModelNode<TAsset extends AuraAssetRef<"model">>(asset: TAsset, options: AuraInstancedModelOptions, pivoted: boolean): AuraNodeBuilder<AuraModelNode> {
    const built = createInstancedModelNode({
      asset,
      ...(options.name !== undefined ? { name: options.name } : {}),
      transforms: options.transforms.map((transform) => ({
        ...(transform.position !== undefined ? { position: [...transform.position] as InstancedModelVec3 } : {}),
        ...(transform.rotation !== undefined ? { rotation: [...transform.rotation] as InstancedModelVec3 } : {}),
        ...(transform.scale !== undefined
          ? { scale: typeof transform.scale === "number" ? transform.scale : [...transform.scale] as InstancedModelVec3 }
          : {})
      })),
      ...(options.colors ? { colors: [...options.colors] } : {}),
      ...(options.lod ? { lod: options.lod } : {}),
      materialInstancingAware: options.instancingAware ?? true,
      ...(options.maxInstancesPerDraw !== undefined ? { maxInstancesPerDraw: options.maxInstancesPerDraw } : {}),
      ...(options.material?.name !== undefined ? { materialName: options.material.name } : {})
    });
    const base = buildModel(asset, options, { builder: "instances.model", validKeys: instancedModelOptionKeys() }).toJSON();
    // PRD-10 T3.8: world options present ⇒ stamp the §7.1.5 placements block
    // (structural extension of the model node; promoted to `kind:"scatter"` by
    // the C-36 world handler under A3D_QR_WORLD — see compiler/world.ts).
    // The packed block feeds the world scatter records (diagnostics); drawing reads the live instance matrices, so a
    // batch whose transforms the mat3x4 XYZ packing cannot represent simply carries no block.
    const worldOpted = hasWorldPlacements(options) && packableScatterTransforms(options, options.transforms, pivoted);
    const instanceWind = resolveInstanceWind(options.wind);
    const placements = worldOpted
      ? packScatterPlacements(asset, options.transforms, options.colors, {
          ...(options.shadowLod !== undefined ? { shadowLod: options.shadowLod } : {}),
          ...(options.chunkSize !== undefined ? { chunkSize: options.chunkSize } : {}),
          ...(options.impostor === "none" || isTextureAssetRef(options.impostor) ? { impostor: options.impostor } : {}),
          wind: options.wind === undefined ? undefined : instanceWind !== null
        })
      : undefined;
    const ignoredOptions = instanceDiagnostics(base, options.transforms, pivoted);
    const instanceBatching = normalizeInstanceBatching(options, options.transforms.length);
    const node: AuraModelNode & { readonly placements?: AuraScatterPlacement; readonly instanceColorTarget?: InstanceColorTarget; readonly instanceWind?: AuraInstanceWind } = {
      ...base,
      ...(pivoted ? { frustumCulled: false } : {}),
      ...(ignoredOptions ? { ignoredOptions } : {}),
      ...(placements ? { placements } : {}),
      ...(options.instanceColorTarget !== undefined ? { instanceColorTarget: options.instanceColorTarget } : {}),
      // GU47 E-G (WP-7): wind without the WORLD lane (see INSTANCE_WIND_CONTRIBUTOR).
      ...(instanceWind ? { instanceWind, userData: adoptInstanceWind(base.userData, instanceWind) } : {}),
      instances: built.node.instances.map((transform, index) => {
        const authored = options.transforms[index]!;
        const usesPivotBasis = hasNonzeroPivot(base.pivot) || hasNonzeroPivot(authored.pivot);
        return {
          ...(transform.position ? { position: [...transform.position] as AuraVec3 } : {}),
          ...(transform.rotation ? { rotation: [...transform.rotation] as AuraVec3 } : {}),
          ...(transform.scale !== undefined ? { scale: transform.scale } : {}),
          ...(authored.pivot !== undefined ? { pivot: [...authored.pivot] as AuraVec3 } : {}),
          ...(usesPivotBasis && authored.quaternion !== undefined ? { quaternion: [...authored.quaternion] as AuraQuat } : {}),
          ...(usesPivotBasis && authored.rotationOrder !== undefined ? { rotationOrder: authored.rotationOrder } : {})
        };
      }),
      // Safe: the builder only accepts AuraColor strings above, so no RGB tuples reach the node.
      ...(built.node.instanceColors ? { instanceColors: [...built.node.instanceColors] as AuraColor[] } : {}),
      ...(built.node.instanceLod ? { instanceLod: built.node.instanceLod } : {}),
      ...(!pivoted ? { instanceCulling: {
        instanceCount: built.node.instanceCulling.instanceCount,
        centroid: [...built.node.instanceCulling.centroid] as AuraVec3,
        boundingRadius: built.node.instanceCulling.boundingRadius,
        cullable: true as const
      } } : {}),
      ...(built.diagnostics.fallbackWarning ? { instancedModelWarning: built.diagnostics.fallbackWarning.diagnostic } : {}),
      ...(instanceBatching ? { instanceBatching } : {})
    };
    return new AuraNodeBuilder<AuraModelNode>(node);
}

function isTextureAssetRef(value: unknown): value is AuraAssetRef<"texture"> {
  return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "aura-asset-ref" && (value as { type?: unknown }).type === "texture";
}

/** Validate and normalize the draw options into the node's `instanceBatching` block (undefined when none is set). */
export function normalizeInstanceBatching(options: AuraInstancedModelOptions, instanceCount: number): AuraInstanceBatchingSpec | undefined {
  const { static: isStatic, chunkSize, shadowLod, impostor, maxInstancesPerDraw, lod } = options;
  if (isStatic !== undefined && typeof isStatic !== "boolean") throw new TypeError("instances.model static must be a boolean.");
  if (chunkSize !== undefined && !(Number.isFinite(chunkSize) && chunkSize > 0)) throw new RangeError("instances.model chunkSize must be a positive finite number of metres.");
  if (shadowLod !== undefined && shadowLod !== "none" && shadowLod !== "lod1" && shadowLod !== "impostor") throw new RangeError('instances.model shadowLod must be "none", "lod1" or "impostor".');
  if (maxInstancesPerDraw !== undefined && !(Number.isInteger(maxInstancesPerDraw) && maxInstancesPerDraw > 0)) throw new RangeError("instances.model maxInstancesPerDraw must be a positive integer.");
  if (lod) {
    if (!Array.isArray(lod.levels) || lod.levels.length === 0) throw new RangeError("instances.model lod needs at least one level.");
    lod.levels.forEach((level, index) => {
      if (typeof level.maxDistance !== "number" || Number.isNaN(level.maxDistance) || level.maxDistance <= 0) throw new RangeError(`instances.model lod level ${index} maxDistance must be a positive number (or Infinity).`);
    });
    if (lod.hysteresis !== undefined && !(Number.isFinite(lod.hysteresis) && lod.hysteresis >= 0)) throw new RangeError("instances.model lod hysteresis must be a non-negative finite number.");
  }
  let impostorSpec: AuraInstanceBatchingSpec["impostor"];
  if (impostor !== undefined && impostor !== "none") {
    const object = typeof impostor === "object" && !isTextureAssetRef(impostor) ? impostor as AuraInstanceImpostorOptions : undefined;
    const atlas = object ? object.atlas ?? "auto" : impostor as AuraAssetRef<"texture"> | "auto";
    if (atlas !== "auto" && !isTextureAssetRef(atlas)) throw new TypeError('instances.model impostor must be "auto", "none", a texture asset or { atlas, distance, views, tileResolution }.');
    if (object?.distance !== undefined) {
      if (!(Number.isFinite(object.distance) && object.distance > 0)) throw new RangeError("instances.model impostor.distance must be a positive finite number.");
      if (lod) throw new RangeError("instances.model impostor.distance cannot be combined with lod: the impostor band starts beyond the last lod level.");
    }
    if (object?.views !== undefined && object.views !== 64 && object.views !== 144) throw new RangeError("instances.model impostor.views must be 64 or 144.");
    if (object?.tileResolution !== undefined && !(Number.isInteger(object.tileResolution) && object.tileResolution >= 4 && object.tileResolution <= 128)) throw new RangeError("instances.model impostor.tileResolution must be an integer in [4, 128].");
    impostorSpec = {
      atlas,
      ...(object?.distance !== undefined ? { distance: object.distance } : {}),
      ...(object?.views !== undefined ? { views: object.views } : {}),
      ...(object?.tileResolution !== undefined ? { tileResolution: object.tileResolution } : {})
    };
  }
  const any = isStatic !== undefined || chunkSize !== undefined || (shadowLod !== undefined && shadowLod !== "none") || impostorSpec !== undefined || maxInstancesPerDraw !== undefined;
  if (!any) return undefined;
  const resolvedChunk = chunkSize ?? (instanceCount > 256 ? 32 : undefined);
  return {
    ...(isStatic ? { static: true } : {}),
    ...(resolvedChunk !== undefined ? { chunkSize: resolvedChunk } : {}),
    ...(shadowLod !== undefined && shadowLod !== "none" ? { shadowLod } : {}),
    ...(impostorSpec ? { impostor: impostorSpec } : {}),
    ...(maxInstancesPerDraw !== undefined ? { maxInstancesPerDraw } : {})
  };
}

/** `instances.model` reads the `model()` options plus these (anim-phys-06). Lazy to avoid ESM cycle TDZ via `@aura3d/engine/worker`. */
let cachedInstancedModelOptionKeys: readonly string[] | null = null;
function instancedModelOptionKeys(): readonly string[] {
  return (cachedInstancedModelOptionKeys ??= [
    ...MODEL_OPTION_KEYS,
    "transforms", "colors", "lod", "instancingAware", "maxInstancesPerDraw",
    "static", "chunkSize", "shadowLod", "wind", "impostor",
    // GU47 E-G (WP-7)
    "instanceColorTarget", "lights"
  ]);
}

/** `instances.<primitive>` / `instances.custom` read the primitive options plus these. */
// S5-WP19-04: `transforms` / `colors` become the node's instances; a raw
// `instances` / `instanceColors` option would be overwritten, so it is OPTION_IGNORED.
let cachedInstancedPrimitiveBuilderKeys: readonly string[] | null = null;
function instancedPrimitiveBuilderKeys(): readonly string[] {
  return (cachedInstancedPrimitiveBuilderKeys ??= [...INSTANCED_PRIMITIVE_OPTION_KEYS, "instanceAttributes", "instanceColorTarget", "wind"]
    .filter((key) => key !== "instances" && key !== "instanceColors"));
}

/** §7.1.5 scatter placements block carried on a model node pending promotion. */
export interface AuraScatterPlacement {
  readonly asset: AuraAssetRef<"model">;
  readonly matrices: Float32Array;          // row-major mat3x4 per instance
  readonly colors?: Float32Array;           // rgba per instance
  readonly wind?: boolean;
  readonly impostor?: AuraAssetRef<"texture"> | "none";
  readonly shadowLod?: "none" | "lod1" | "impostor";
  readonly chunkSize?: number;
  readonly tags?: readonly string[];
}

/** Compose `transforms` into packed row-major mat3x4 matrices (12 f32 each). */
function packScatterPlacements(
  asset: AuraAssetRef<"model">,
  transforms: readonly AuraTransformSpec[],
  colors: readonly AuraColor[] | undefined,
  options: { readonly wind?: boolean; readonly impostor?: AuraAssetRef<"texture"> | "none"; readonly shadowLod?: "none" | "lod1" | "impostor"; readonly chunkSize?: number }
): AuraScatterPlacement {
  const matrices = new Float32Array(transforms.length * 12);
  transforms.forEach((t, i) => {
    const p = t.position ?? [0, 0, 0];
    const r = t.rotation ?? [0, 0, 0];
    const sc = t.scale === undefined ? [1, 1, 1] : typeof t.scale === "number" ? [t.scale, t.scale, t.scale] : t.scale;
    // Euler XYZ → R = Rx*Ry*Rz applied column-major; emit row-major mat3x4.
    const cx = Math.cos(r[0]), sx = Math.sin(r[0]);
    const cy = Math.cos(r[1]), sy = Math.sin(r[1]);
    const cz = Math.cos(r[2]), sz = Math.sin(r[2]);
    // R = Rz*Ry*Rx (three.js default order ZYX applied R*v)
    const m00 = cy * cz, m01 = -cy * sz, m02 = sy;
    const m10 = cz * sx * sy + cx * sz, m11 = cx * cz - sx * sy * sz, m12 = -cy * sx;
    const m20 = sx * sz - cx * cz * sy, m21 = cx * sy * sz + cz * sx, m22 = cx * cy;
    // §9.3 row-major mat3x4: 3 rows × [basis row, translation component];
    // scale multiplies the basis columns (sc[j] on column j).
    const o = i * 12;
    matrices[o + 0] = m00 * sc[0]; matrices[o + 1] = m01 * sc[1]; matrices[o + 2] = m02 * sc[2]; matrices[o + 3] = p[0];
    matrices[o + 4] = m10 * sc[0]; matrices[o + 5] = m11 * sc[1]; matrices[o + 6] = m12 * sc[2]; matrices[o + 7] = p[1];
    matrices[o + 8] = m20 * sc[0]; matrices[o + 9] = m21 * sc[1]; matrices[o + 10] = m22 * sc[2]; matrices[o + 11] = p[2];
  });
  const packedColors = colors && colors.length > 0
    ? Float32Array.from(colors.flatMap((c) => colorToRgba(c)))
    : undefined;
  return {
    asset,
    matrices,
    ...(packedColors ? { colors: packedColors } : {}),
    ...(options.wind !== undefined ? { wind: options.wind } : {}),
    ...(options.impostor !== undefined ? { impostor: options.impostor } : {}),
    ...(options.shadowLod !== undefined ? { shadowLod: options.shadowLod } : {}),
    // §11 surface table: chunkSize defaults to 32 when the call has > 256 instances.
    ...(options.chunkSize !== undefined || transforms.length > 256 ? { chunkSize: options.chunkSize ?? 32 } : {})
  };
}

export class AuraInstancedPrimitiveHandle extends AuraNodeBuilder<AuraPrimitiveNode> {
  override runtime(spec: AuraRuntimeNodeSpec): AuraNodeBuilder<AuraPrimitiveNode & { readonly runtime: AuraRuntimeNodeSpec }> & AuraInstancedPrimitiveHandle {
    return new AuraInstancedPrimitiveHandle(super.runtime(spec).toJSON()) as AuraNodeBuilder<AuraPrimitiveNode & { readonly runtime: AuraRuntimeNodeSpec }> & AuraInstancedPrimitiveHandle;
  }

  setInstanceAttributeAt(index: number, name: string, value: ArrayLike<number>): this {
    const node = this.toJSON();
    setInstanceField(node.instanceAttributes, node.instances?.length ?? 0, index, name, value);
    return this;
  }
}

export function instancedPrimitive(primitiveName: AuraPrimitiveNode["primitive"], options: AuraInstancedPrimitiveOptions): AuraInstancedPrimitiveHandle {
  const pivoted = validateInstancePivots(options, options.transforms);
  if (pivoted && options.lod?.levels.length) throw new Error("PIVOT_UNSUPPORTED_LOD: pivoted primitive instances cannot use distance LOD.");
  // Zero transforms is valid (a pool that is empty this frame): the compiler skips the node with INSTANCES_EMPTY.
  if (options.colors && options.colors.length !== options.transforms.length) throw new Error("Aura3D instance color count must match transform count.");
  const { transforms, colors, instanceAttributes, instanceColorTarget, wind, ...primitiveOptions } = options;
  // The OPTION_IGNORED note names `instances.<kind>` and accepts `transforms` / `colors` (anim-phys-07).
  const built = primitive(primitiveName, { ...primitiveOptions, instances: transforms, instanceColors: colors }, {
    builder: `instances.${primitiveName}`,
    validKeys: instancedPrimitiveBuilderKeys(),
    options
  });
  const instanceWind = resolveInstanceWind(wind);
  const ignoredOptions = instanceDiagnostics(built.toJSON(), options.transforms, pivoted);
  // GU47 E-G (WP-7): stamp the colour target for the renderer (GU47(E-D) node
  // field) and opt the node into wind without the WORLD lane.
  const base = built.toJSON();
  const node: AuraPrimitiveNode & { readonly instanceColorTarget?: InstanceColorTarget; readonly instanceWind?: AuraInstanceWind } = {
    ...base,
    ...(instanceAttributes ? { instanceAttributes: instanceFields(instanceAttributes, transforms.length) } : {}),
    ...(pivoted ? { frustumCulled: false } : {}),
    ...(ignoredOptions ? { ignoredOptions } : {}),
    ...(instanceColorTarget !== undefined ? { instanceColorTarget } : {}),
    ...(instanceWind ? { instanceWind, userData: adoptInstanceWind(base.userData, instanceWind) } : {})
  };
  return new AuraInstancedPrimitiveHandle(node);
}
