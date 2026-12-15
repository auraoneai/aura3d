/**
 * RenderSource — moved verbatim from Renderer.ts:246-292 per §3.3, re-exported
 * from Renderer.ts. PR 0a adds the flag-off sentinel/fog/environment carry-overs
 * the post split needs (declaration-only optional fields).
 */

import type { Scene, Bounds3 as SceneBounds3 } from "@aura3d/scene";
import type { RenderTarget } from "../RenderDevice";
import type { Geometry } from "../Geometry";
import type { RenderMaterial, EnvironmentLightingOptions, ForwardEnvironmentFogOptions, ForwardShadowMapOptions } from "../ForwardPass";
import type { MorphTargetDelta } from "../MorphTarget";
import type { RenderItem } from "./renderItem";
import type { EnvironmentBackgroundOptions } from "../EnvironmentBackgroundPass";
import type { StaticBatchOptions } from "../SceneOptimization";
import type { MeshConsolidationOptions } from "../MeshConsolidation";
import type { CollectedLight } from "../LightCollector";
import type { ClippingGroupInput } from "../ClippingPlanes";
import type { ScalarVolumeDrawRecord } from "../renderer/ScalarVolumeFrame";
import type {
  RendererCameraPolicy,
  RendererCameraFrameOptions,
  RendererCameraProjection,
  RendererPostProcessOptions,
  RenderResourceLookup,
  RendererShadowOptions,
  RendererView
} from "../Renderer";

/**
 * Everything a renderer draws in one frame, as a plain object: either render items (`renderItems`, or
 * `collectRenderItems()` called each frame) or a `scene` with the `geometryLibrary` and `materialLibrary`
 * its renderables name, plus frame-wide settings such as lights, environment, fog, shadows and
 * post-processing. When no camera is passed and the scene holds none, `cameraPolicy` decides: `"auto-frame"`
 * (the default for item sources without a render target and for scene-only sources) fits a camera to the
 * content, `"identity"` draws in clip space and `"require"` throws `"CAMERA_REQUIRED"`.
 *
 * @example
 * ```ts
 * import { Geometry, PBRMaterial, Scene } from "@aura3d/engine/renderer";
 * import type { Renderer, RenderSource } from "@aura3d/engine/renderer";
 *
 * function drawCrate(renderer: Renderer): void {
 *   const scene = new Scene();
 *   scene.root.addChild(scene.createMesh({ name: "crate", renderable: { geometry: "box", material: "wood" } }));
 *   const source: RenderSource = {
 *     scene,
 *     geometryLibrary: { box: Geometry.litCube(1) },
 *     materialLibrary: { wood: new PBRMaterial({ baseColor: [0.6, 0.4, 0.2, 1] }) },
 *     cameraPolicy: "auto-frame"
 *   };
 *   renderer.render(source);
 * }
 * ```
 */
export interface RenderSource {
  /** Stable per-session eye identity. XR copies and history use local eye dimensions. */
  readonly xrViewId?: string;
  readonly xrViewport?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  collectRenderItems?(): Iterable<RenderItem>;
  readonly renderItems?: Iterable<RenderItem>;
  /** Frame-owned scalar-volume records; the first root route supports WebGL2. */
  readonly scalarVolumes?: readonly ScalarVolumeDrawRecord[];
  readonly scene?: Scene;
  readonly renderTarget?: RenderTarget;
  /** threejs-parity L7/SC-01: ArrayCamera/StereoCamera views — the frame renders once per view into its viewport. */
  readonly views?: readonly RendererView[];
  readonly cameraPolicy?: RendererCameraPolicy;
  readonly cameraFrameBounds?: SceneBounds3 | {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  readonly cameraFrameOptions?: RendererCameraFrameOptions;
  /**
   * Projection used when the renderer frames the scene itself.
   *
   * Defaults to `"perspective"`, which is what auto-framing has always
   * produced. Set `"orthographic"` for views defined by the absence of
   * foreshortening — CAD and technical drawings, isometric gameplay, floor
   * plans, sprite bakes, product turntables — where a perspective frustum
   * renders a visibly different image from the one the scene describes.
   */
  readonly cameraProjection?: RendererCameraProjection;
  readonly collectedLights?: Iterable<CollectedLight>;
  readonly environmentBackground?: EnvironmentBackgroundOptions | false;
  readonly environmentLighting?: EnvironmentLightingOptions | false;
  readonly environmentFog?: ForwardEnvironmentFogOptions | false;
  readonly shadowMap?: ForwardShadowMapOptions;
  readonly shadow?: RendererShadowOptions | boolean;
  readonly postprocess?: RendererPostProcessOptions | boolean;
  readonly cameraPosition?: readonly [number, number, number];
  readonly geometryLibrary?: RenderResourceLookup<Geometry>;
  readonly materialLibrary?: RenderResourceLookup<RenderMaterial>;
  readonly morphTargetLibrary?: RenderResourceLookup<readonly MorphTargetDelta[]>;
  /** Scene-wide world-space clipping, sampled once for each rendered view. */
  readonly globalClipping?: ClippingGroupInput;
  /** Per-item material group; overrides an item or base material group. */
  readonly materialClippingFor?: (item: RenderItem) => ClippingGroupInput | undefined;
  /** Optional lower device/scene budget; clipping never drops extra planes. */
  readonly clippingPlaneLimit?: number;
  readonly frustumCulling?: boolean;
  /**
   * Opt into bounded weighted transparency where the renderer can preserve
   * opaque depth and linear color. Unsupported groups use normal sorted
   * rendering; omitting this field retains the existing rendering path.
   */
  readonly transparencyMode?: "sorted" | "weighted";
  readonly staticBatching?: boolean | StaticBatchOptions;
  /**
   * Merge distinct static geometries that share a material into single buffers.
   *
   * Complements `staticBatching`, which instances one geometry many times and therefore cannot help
   * when every mesh owns unique geometry — the normal case for architecture exported from level
   * editors. Consolidation bakes each source model matrix into vertex positions, so it is only valid
   * for geometry that never moves, deforms, or needs independent culling.
   *
   * Applied before batching, so any geometry left unmerged can still be instanced.
   */
  readonly staticMeshConsolidation?: boolean | MeshConsolidationOptions;
}
