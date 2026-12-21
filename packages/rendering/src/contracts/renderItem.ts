/**
 * RenderItem — moved verbatim from ForwardPass.ts:24-48 per §3.3, re-exported
 * from ForwardPass.ts. PR 0a additions (declaration-only):
 *   receiveShadow? (PRD 02), the C-14 previous-frame fields (PRD 03),
 *   lodFade? (PRD 05), cameraFade? (PRD 08), instanceEmissive? (PRD 11).
 */

import type { Geometry } from "../Geometry";
import type { RenderMaterial, SkinningPaletteBinding } from "../ForwardPass";
import type { MorphTargetDelta } from "../MorphTarget";
import type { RenderItemDrawRange, RenderItemInstanceAttribute } from "../ForwardPass";
import type { Texture } from "../Texture";
import type { TextureBinding } from "../TextureBinding";
import type { ClippingGroupInput } from "../ClippingPlanes";
import type { TemporalIdentity } from "./velocity";

/** GPU-written instance stream of one draw (see `RenderItem.gpuInstances`). */
export interface RenderItemGpuInstanceStream {
  /** Column-major mat4 per instance (64-byte stride); a vertex buffer (vertex buffers also carry STORAGE usage on WebGPU). */
  readonly matrices: import("../RenderDevice").RenderBuffer;
  /** Linear RGBA per instance (16-byte stride). */
  readonly colors?: import("../RenderDevice").RenderBuffer;
  /** Indexed-indirect argument record (20 bytes) in a buffer created by `createIndirectStorageBuffer`. */
  readonly indirect: { readonly buffer: import("../RenderDevice").RenderBuffer; readonly offset: number };
}

export interface RenderItemGpuInstances extends RenderItemGpuInstanceStream {
  readonly device: import("../RenderDevice").RenderDevice;
  readonly shadow?: RenderItemGpuInstanceStream;
}

/**
 * A native WebGPU `GPUBuffer` that a producer (a compute simulation) owns and writes on the same `GPUDevice` the
 * renderer draws with. The renderer never writes, maps or destroys it; it only binds it as a vertex buffer.
 */
export interface GpuStreamBuffer {
  /** The native `GPUBuffer`. It must have `GPUBufferUsage.VERTEX` and stay alive while items reference it. */
  readonly native: object;
  /** Bytes the draw may read, from offset 0. */
  readonly byteLength: number;
  /** The `GPUDevice` that created `native`. A renderer on a different device ignores the stream. */
  readonly producer: object;
}

/**
 * GPU-resident draw data for a {@link RenderItem} (WebGPU only). A WebGPU renderer whose native device is
 * `producer` binds these buffers instead of uploading the item's CPU arrays, so a compute simulation's result is drawn
 * in the same frame it was dispatched (queue order puts the compute submit first). Any other device (WebGL2, a
 * different GPUDevice) ignores `gpuStreams` and draws the CPU arrays, which must therefore stay valid:
 *
 * - `vertex` replaces vertex stream slot 0 of `geometry`; it must hold `geometry.vertexBuffer.vertexCount` records
 *   of the slot-0 stride. Bounds and the index buffer still come from `geometry`.
 * - `instanceMatrices` (64-byte column-major mat4 per instance) and `instanceColors` (16-byte linear RGBA) replace
 *   the upload of `instanceTransforms` / `instanceColors`; `instanceTransforms` must still be present with
 *   `instanceCount` matrices (its contents are used only for bounds, never drawn).
 *
 * Items with GPU streams are drawn on their own: never batched, merged, replayed from a bundle, or frustum-culled
 * per instance. `onBind` is called each time the forward pass binds the streams for a draw.
 */
export interface RenderItemGpuStreams {
  readonly vertex?: GpuStreamBuffer;
  readonly instanceMatrices?: GpuStreamBuffer;
  readonly instanceColors?: GpuStreamBuffer;
  readonly onBind?: () => void;
}

/**
 * One draw: a `geometry`, the `material` to shade it with and where it goes. `modelMatrix` is 16 numbers
 * in column-major order and defaults to the identity; an item without a material is drawn with a default
 * white `UnlitMaterial`. `instanceTransforms` (16 numbers per instance) draws the geometry many times.
 * Items are plain data: build an array and pass it to `Renderer.render`.
 *
 * @example
 * ```ts
 * import { Geometry, PBRMaterial } from "@aura3d/engine/renderer";
 * import type { RenderItem } from "@aura3d/engine/renderer";
 *
 * const geometry = Geometry.litCube(1);
 * const material = new PBRMaterial({ baseColor: [0.8, 0.2, 0.2, 1], roughness: 0.4 });
 * const at = (x: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
 * const items: RenderItem[] = [
 *   { geometry, material, label: "left", modelMatrix: at(-1.5) },
 *   { geometry, material, label: "right", modelMatrix: at(1.5), castShadow: false }
 * ];
 * ```
 */
export interface RenderItem {
  /** Shared static group. Increment revision to invalidate every member. */
  readonly bundleGroup?: { readonly revision: number };
  readonly inheritedClipping?: readonly ClippingGroupInput[];
  /** Local edge endpoints and two face controls, evaluated separately for each view. */
  readonly conditionalLine?: import("../forward/ConditionalLine").ConditionalLine;
  readonly geometry: Geometry;
  readonly material?: RenderMaterial;
  /** Auxiliary generated PBR draw, after deformation and all coverage tests. */
  readonly sceneGuide?: {
    readonly channel: "id" | "worldNormal" | "velocity" | "normal" | "material";
    readonly bytes: Float32Array;
    readonly previousClip: Float32Array;
    readonly halfSize: Float32Array;
  };
  /** Use the regular surface vertex and discard stages, then emit linear view depth. */
  readonly depthOutput?: { readonly near: number; readonly far: number; readonly packing: "normalized" | "packed"; readonly alphaCutoff?: number };
  readonly shadowLightIds?: readonly string[];
  /**
   * Per-surface selective-bloom weight. The default is 1; the renderer clamps
   * finite values to [0, 2]. This is draw data, not an HDR alpha/coverage value.
   */
  readonly bloomWeight?: number;
  readonly label?: string;
  /** Authored runtime node ID for draw diagnostics, when available. */
  readonly diagnosticNodeId?: string;
  /** Authored material name for per-primitive capture masks. */
  readonly diagnosticMaterialName?: string;
  /** Stable identity of this logical draw across frames, scoped by its producer's lifetime. */
  readonly temporalObjectKey?: TemporalIdentity;
  readonly drawRange?: RenderItemDrawRange;
  readonly includeInAutoFrame?: boolean;
  readonly modelMatrix?: Float32Array | readonly number[];
  /** C-08 (PRD 01 §8.5): innermost `size ⊙ fit` transform; identity when unset. */
  readonly geometryMatrix?: Float32Array | readonly number[];
  readonly normalMatrix?: Float32Array | readonly number[];
  readonly modelViewProjectionMatrix?: Float32Array | readonly number[];
  /** Per-item snapshots override the corresponding pass-level clipping groups. */
  readonly globalClipping?: ClippingGroupInput;
  readonly materialClipping?: ClippingGroupInput;
  /**
   * The scene raster camera that expanded this item's camera-facing geometry
   * (billboard sprites, screen-space lines, sized points). Depth and shadow passes re-expand
   * clipped specialized geometry from it so their clipped shape matches forward, and
   * re-expand alpha-tested or alpha-hashed points, sprites and lines from it so their
   * shadows are cut out of the same footprint. The `Renderer` records it for both cases.
   * `viewport` is the raster target's size in device pixels (points expand in pixels).
   */
  readonly clippingRasterCamera?: {
    readonly viewMatrix: Float32Array | readonly number[];
    readonly projectionMatrix: Float32Array | readonly number[];
    readonly viewport?: readonly [number, number];
  };
  readonly skinning?: SkinningPaletteBinding;
  readonly morphTargets?: readonly MorphTargetDelta[];
  readonly morphWeights?: readonly number[];
  /**
   * Wrinkle-detail intensity resolved engine-side from live morph weights
   * (`resolveWrinkleMapStrength`). Shaders that declare `u_wrinkleStrength` modulate
   * procedural normal detail by it; absent (or zero) leaves rendering bit-identical.
   */
  readonly wrinkleStrength?: number;
  /**
   * PRD-02 S12 (lane-01 half): per-item environment cube override. When set, the
   * legacy forward path binds this cube (a captured reflection probe) as
   * `u_environmentCubeMapTexture` instead of the scene environment's cube, and
   * `environmentCubeMip` overrides the mip count. Absent → bit-identical.
   */
  readonly environmentCube?: TextureBinding;
  readonly environmentCubeMip?: number;
  readonly instanceTransforms?: Float32Array | readonly number[];
  /** Draw count for instance-rate vertex streams without matrix transforms.
   * When transforms are present, this must equal their number. */
  readonly instanceCount?: number;
  readonly instanceColors?: Float32Array | readonly number[];
  readonly instanceAttributes?: readonly RenderItemInstanceAttribute[];
  /** GPU-resident vertex / instance buffers written by a compute producer; see {@link RenderItemGpuStreams}. */
  readonly gpuStreams?: RenderItemGpuStreams;
  /**
   * WebGPU GPU-driven instances: a compute pass has written this draw's instance matrices (and colours) into
   * `matrices` and its indexed-indirect arguments (5 u32: indexCount, instanceCount, firstIndex, baseVertex,
   * firstInstance) at `indirect`. On `device` the forward pass binds these buffers and draws indirect; shadow depth
   * passes use `shadow` when given. On any other device the item draws `instanceTransforms` as usual, which must stay
   * set to the full instance list (it also feeds bounds and culling).
   */
  readonly gpuInstances?: RenderItemGpuInstances;
  readonly boundingBoxCenter?: readonly [number, number, number];
  /**
   * Coarser stand-in for the shadow depth passes (same vertex format as `geometry`). A dense instanced node is drawn once per cascade
   * as well as once for the camera, and a shadow silhouette needs far fewer triangles than the lit surface. Ignored when the item
   * carries a `drawRange`; absent means the depth pass draws `geometry`.
   */
  readonly shadowGeometry?: Geometry;
  /** Exclude supporting/decorative geometry from renderer-owned shadow depth passes. */
  readonly castShadow?: boolean;
  // PR 0a additions:
  readonly receiveShadow?: boolean;                                   // PRD 02 (C-11)
  readonly previousModelMatrix?: Float32Array;                        // PRD 03 (C-14)
  readonly previousInstanceTransforms?: Float32Array;
  readonly previousJointTexture?: Texture;                            // C-18 palette.previous
  readonly previousMorphWeights?: Float32Array;
  readonly writesReactive?: boolean;                                  // particles/transparents (C-07-IN-8)
  readonly lodFade?: number;                                          // PRD 05 (C-17 LOD cross-fade)
  readonly lodLevel?: number;                                         // PRD 05 (active MSFT_lod level; look-dev LOD strip)
  readonly cameraFade?: number;                                       // PRD 08 (C-22 cut fade)
  readonly instanceEmissive?: Float32Array | readonly number[];       // PRD 11 (C-27 batching)
  // threejs-parity L7 (SG-09/SR-04): fields mirroring three's Object3D for
  // items produced from scene nodes or authored specs.
  /** three's `Object3D.renderOrder` — primary sort key inside a bucket. */
  readonly renderOrder?: number;
  /** three's `Object3D.frustumCulled` — `false` skips the frustum test. */
  readonly frustumCulled?: boolean;
  /** three's `Layers.mask` — intersected against `camera.layerMask`. */
  readonly layerMask?: number;
  /** three's `Object3D.userData` — free-form author metadata. */
  readonly userData?: Record<string, unknown>;
  /** three's `Object3D.onBeforeRender` — invoked immediately before the draw. */
  readonly onBeforeRender?: (item: RenderItem) => void;
  /**
   * threejs-parity L7/SC-01: name of the authored `cameras.cube` node whose
   * latest capture binds as `environmentCube` (three's `material.envMap`).
   */
  readonly cubeCameraEnvMap?: string;
  /**
   * Called once after this item's draw has been submitted. An item with this hook is treated as a
   * callback item, like one with `onBeforeRender`: it is drawn on its own and never batched or replayed.
   * `Renderer` arranges that. Code that builds a `ForwardPass` by hand must also set `onBeforeRender`
   * (a no-op is enough), which is the field the draw fast paths test.
   */
  readonly onAfterRender?: (item: RenderItem) => void;
  readonly onBeforeShadow?: (item: RenderItem) => void;
  readonly onAfterShadow?: (item: RenderItem) => void;
}
