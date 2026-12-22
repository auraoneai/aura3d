/**
 * threejs-parity L7 (SC-01 `cameras.cube` + AD-15 `surfaces.mirror`).
 *
 * Per-mount runtime that turns authored `cube-camera` / `surface mirror` spec
 * nodes into renderer-owned captures:
 *
 * - `cameras.cube` → `CubeCameraReflectionCapture` renders the frame's items
 *   through `Renderer.renderProbeFace` into six faces every `updateEvery`
 *   frames; the resulting cube `TextureBinding` is bound as
 *   `RenderItem.environmentCube` for items whose material spec carries
 *   `envMap: { cubeCamera: <name> }` (three's `material.envMap`).
 * - `surfaces.mirror` → `PlanarReflectionCapture` renders the frame's items
 *   through the mirror camera (oblique near-plane clip); the mirror surface
 *   itself is appended to the frame as a reflector item sampling the capture
 *   (three's `Reflector`).
 *
 * Captures run inside `render()`/`renderAsync()` before the main submit so the
 * produced items/bindings are fresh for the frame that consumes them.
 */

import { mirrorFootprint, type MirrorReflectionOptions } from "../ssrSelection.js";
import type { CubeCameraReflectionFaceRenderer, Renderer, RenderItem, RenderSource, RendererView, TextureBinding } from "@aura3d/rendering";
import { CubeCameraReflectionCapture, Geometry, VertexBuffer, VertexFormat, GlassRefractionCapture, PlanarReflectionCapture, TexturedUnlitMaterial, createReflectionProbe, runtimeQualityDeviceStateFor } from "@aura3d/rendering";
import type { AuraCameraSpec, AuraRuntimeNodeRegistry, AuraSceneSnapshot } from "../nodes/types.js";
import { groups } from "../nodes/groups.js";
import { colorToLinearRgba } from "../colorUtils.js";
import { cameraFollowTargetIdentity, cameraUpWithRoll, resolveCameraFrame, sampleCameraFrame, type SmoothedCameraFrame } from "./camera.js";
import { productionCameraProjectionMetadata, resolveProductionCameraDepth } from "./cameraDepth.js";
import { createCameraProjection } from "../RootRuntimeSupport.js";
import { invertMat4, lookAtMat4, multiplyMat4, type Mat4 } from "@aura3d/scene/math";
import { computeStereoEyes } from "../stereoMath.js";
import { isAuraCameraArrayNode, isAuraCameraStereoNode, isAuraCubeCameraNode, type AuraCameraArrayNode, type AuraCameraStereoNode, type AuraCubeCameraNode } from "../nodes/cameras.js";
import { isAuraGlassSurfaceNode, isAuraMirrorSurfaceNode, isAuraReflectionSurfaceNode, type AuraGlassSurfaceNode, type AuraMirrorSurfaceNode, type AuraReflectionSurfaceNode } from "../nodes/surfaces.js";
import { LiveReflectionSurface, liveReflectionPaneAxes, reflectionCaptureQualityFor, type LiveReflectionSurfaceFrame, type LiveReflectionSurfaceOptions, type ReflectionCaptureQuality } from "@aura3d/rendering";

import { probeHdrTargetFormat } from "@aura3d/rendering/contracts";
import { surfaceFrame } from "./paneProjection.js";
import { localMatrixOf } from "../sceneGraph.js";
import { worldTransformOf } from "./sceneGraph.js";
export { glassPaneViewProjection } from "./paneProjection.js";

interface SurfaceRegistry extends AuraRuntimeNodeRegistry {
  visibleNodeWorldMatrix?(id: string): Float32Array | undefined;
}

export interface ProductionParitySurfaces {
  /**
   * Runs this frame's cube-camera and mirror captures and returns the source
   * to submit — the original source unless a capture produced extra items or
   * env-cube bindings.
   */
  prepare(
    source: RenderSource,
    snapshot: AuraSceneSnapshot,
    runtimeNodes: SurfaceRegistry | undefined,
    time: number,
    aspect: number,
    size?: { readonly width: number; readonly height: number }
  ): RenderSource;
  prepareAsync(...args: Parameters<ProductionParitySurfaces["prepare"]>): Promise<RenderSource>;
  /** Validate and lower authored views without capturing or submitting a frame. */
  prepareViews(
    snapshot: AuraSceneSnapshot,
    runtimeNodes: AuraRuntimeNodeRegistry | undefined,
    time: number,
    size?: { readonly width: number; readonly height: number }
  ): readonly RendererView[] | undefined;
  /** Latest cube-camera texture bindings, keyed by camera node name. */
  cubeBindings(): ReadonlyMap<string, TextureBinding>;
  dispose(): void;
}

interface MirrorState {
  readonly node: AuraMirrorSurfaceNode;
  readonly capture: PlanarReflectionCapture;
}

interface GlassState {
  readonly capture: GlassRefractionCapture;
  readonly resolution: number;
  readonly absorption: number;
}

const rectangle = [[0,0], [1,0], [1,1], [0,0], [1,1], [0,1]] as const;

interface CubeCameraState {
  readonly node: AuraCubeCameraNode;
  readonly capture: CubeCameraReflectionCapture;
  position: readonly [number, number, number];
  framesSinceCapture: number;
}

interface ViewSmoothingHistory {
  readonly registry: AuraRuntimeNodeRegistry;
  readonly targetNode: string | undefined;
  readonly targetIdentity: object | undefined;
  readonly frame: SmoothedCameraFrame;
}

type ViewFrameResolver = (
  kind: "array" | "stereo",
  nodeName: string,
  id: string | undefined,
  index: number,
  camera: AuraCameraSpec
) => SmoothedCameraFrame;

type CameraViewNode = AuraCameraArrayNode | AuraCameraStereoNode;
const MAX_CAMERA_VIEW_GROUPS = 16;
const MAX_COMBINED_CAMERA_VIEWS = 32;

const cameraViewId = (name: string, id: string | undefined, index: number): string =>
  `${name}:${id === undefined ? `index:${index}` : `id:${id}`}`;

/** Validate identities and bound allocations before any capture or frame history changes. */
function validateCameraViewGroups(nodes: readonly CameraViewNode[]): void {
  if (nodes.length > MAX_CAMERA_VIEW_GROUPS) {
    throw new RangeError(`CAMERA_VIEWS_LIMIT: at most ${MAX_CAMERA_VIEW_GROUPS} camera groups are supported`);
  }
  const names = new Set<string>();
  const ids = new Set<string>();
  let count = 0;
  for (const node of nodes) {
    if (nodes.length > 1 && (typeof node.name !== "string" || !node.name.trim() || names.has(node.name))) {
      throw new RangeError("CAMERA_VIEWS_GROUP_ID: multiple camera groups require distinct non-empty names");
    }
    names.add(node.name);
    const entries: readonly { readonly id?: string }[] = node.kind === "camera-array" ? node.cameras : (node.views ?? [{}, {}]);
    if (nodes.length > 1 && entries.length === 0) {
      throw new RangeError("CAMERA_VIEWS_EMPTY: each camera group must contain at least one view");
    }
    count += entries.length;
    // Keep the existing single-group capacity, but bound the new composition path.
    if (nodes.length > 1 && count > MAX_COMBINED_CAMERA_VIEWS) {
      throw new RangeError(`CAMERA_VIEWS_LIMIT: at most ${MAX_COMBINED_CAMERA_VIEWS} combined camera views are supported`);
    }
    entries.forEach((entry, index) => {
      const id = cameraViewId(node.name, entry.id, index);
      if (ids.has(id)) throw new RangeError(`CAMERA_VIEWS_ID_COLLISION: duplicate renderer view id ${JSON.stringify(id)}`);
      ids.add(id);
    });
  }
}

const cubeCameraPosition = (node: AuraCubeCameraNode, runtimeNodes: AuraRuntimeNodeRegistry | undefined): readonly [number, number, number] => {
  const id = node.runtime?.id;
  const handle = id ? runtimeNodes?.get(id) : undefined;
  return handle?.getWorldPosition() ?? node.position ?? [0, 0, 0];
};

export function createProductionParitySurfaces(
  renderer: Renderer,
  warn: (message: string) => void,
  signal?: AbortSignal
): ProductionParitySurfaces {
  const mirrors = new Map<string, MirrorState>();
  const captureFormat = probeHdrTargetFormat(renderer.device) === "rgba16f" ? "rgba16f" as const : "rgba8" as const;
  const shapes = new Map<string, { signature: string; geometry: Geometry }>();
  const glasses = new Map<string, GlassState>();
  const glassKey = (node: AuraGlassSurfaceNode): string => node.runtime?.id ?? node.name ?? "glass";
  const reflections = new Map<string, { readonly surface: LiveReflectionSurface; readonly signature: string; readonly capture: LiveReflectionSurface }>();
  const reflectionKey = (node: AuraReflectionSurfaceNode): string => node.runtime?.id ?? node.name ?? node.reflection;
  const ensureReflection = (node: AuraReflectionSurfaceNode, key: string, name: string): LiveReflectionSurface => {
    const options = liveReflectionOptions(node, name);
    const signature = JSON.stringify(options);
    let state = reflections.get(key);
    if (state && state.signature !== signature) {
      state.surface.dispose();
      reflections.delete(key);
      state = undefined;
    }
    if (!state) {
      const surface = new LiveReflectionSurface(renderer, { ...options, onDiagnostic: warn });
      state = { surface, signature, capture: surface };
      reflections.set(key, state);
    }
    return state.surface;
  };
  const cubeCameras = new Map<string, CubeCameraState>();
  const cubeBindings = new Map<string, TextureBinding>();
  const publishedCubes = new Map<string, CubeCameraReflectionCapture>();
  const publishCube = (key: string, state: CubeCameraState, binding: TextureBinding): void => {
    if (disposed || cubeCameras.get(key) !== state) return;
    const previous = publishedCubes.get(key);
    publishedCubes.set(key, state.capture);
    cubeBindings.set(key, binding);
    if (previous !== state.capture) previous?.dispose();
  };
  // A mount owns its own view history. Effective camera specs are rebuilt on
  // each preparation and must never be retained as registry-global map keys.
  let viewSmoothingHistory = new Map<string, ViewSmoothingHistory>();
  let disposed = false;

  const mirrorKey = (node: AuraMirrorSurfaceNode): string => node.runtime?.id ?? node.name ?? "mirror";
  const cubeKey = (node: AuraCubeCameraNode): string => node.runtime?.id ?? node.name ?? "cube-camera";

  // Tier / governor capture scaling for `surfaces.mirror` and `surfaces.glass` (same policy as live surfaces).
  const paneCadence = new Map<string, { note?: string; frames: number; last?: { readonly texture: import("@aura3d/rendering").Texture; readonly revision: number; readonly transmission: number } }>();
  const paneQuality = (key: string, label: string, authored: number): ReflectionCaptureQuality & { readonly due: boolean } => {
    const quality = reflectionCaptureQualityFor(renderer.device, authored);
    let entry = paneCadence.get(key);
    if (!entry) paneCadence.set(key, entry = { frames: Number.POSITIVE_INFINITY });
    if (quality.note !== entry.note) {
      warn(quality.note ? `REFLECTION_QUALITY_REDUCED: ${label}: ${quality.note}.` : `REFLECTION_QUALITY_RESTORED: ${label} captures at ${quality.resolution} px every frame.`);
      entry.note = quality.note;
    }
    entry.frames += 1;
    const due = entry.frames >= quality.interval || !entry.last;
    if (due) entry.frames = 0;
    return { ...quality, due };
  };
  const ensureMirror = (node: AuraMirrorSurfaceNode, key: string, resolution: number): MirrorState => {
    let state = mirrors.get(key);
    if (state && state.capture.resolution !== resolution) {
      state.capture.dispose();
      mirrors.delete(key);
      state = undefined;
    }
    if (!state) {
      state = {
        node,
        capture: new PlanarReflectionCapture(renderer.device, node.position?.[1] ?? 0, {
          resolution,
          format: captureFormat,
          label: `${key}-mirror`
        })
      };
      mirrors.set(key, state);
    }
    return state;
  };

  const ensureCubeCamera = (node: AuraCubeCameraNode, position: readonly [number, number, number]): CubeCameraState => {
    const key = cubeKey(node);
    let state = cubeCameras.get(key);
    // 6.0: a moved camera moves its capture origin and keeps its cadence. It used to get a fresh capture (new GPU
    // targets, captured at once) on every frame it moved, so a cube camera following a car captured every frame
    // whatever its updateEvery. The published cube stays bound until the next scheduled capture replaces it.
    if (state && state.position.some((component, index) => Math.abs(component - position[index]!) > 1e-6)) {
      state.capture.moveTo(position);
      state.position = [position[0], position[1], position[2]];
    }
    if (!state) {
      state = {
        node,
        capture: new CubeCameraReflectionCapture(renderer.device, createReflectionProbe({
          id: key,
          position,
          radius: node.far,
          intensity: 1
        }), {
          resolution: node.resolution,
          near: node.near,
          far: node.far
        }),
        position,
        framesSinceCapture: node.updateEvery
      };
      cubeCameras.set(key, state);
    }
    return state;
  };

  const preflightViews = (
    snapshot: AuraSceneSnapshot,
    runtimeNodes: AuraRuntimeNodeRegistry | undefined,
    time: number,
    size: { readonly width: number; readonly height: number } | undefined,
    flattened = groups.flatten(snapshot.nodes)
  ): { readonly views: readonly RendererView[] | undefined; readonly commit: () => void } => {
    // Preserve the flattened scene's order, including cameras inside groups.
    const viewNodes: CameraViewNode[] = [];
    for (const node of flattened) {
      if (isAuraCameraArrayNode(node) || isAuraCameraStereoNode(node)) viewNodes.push(node);
    }
    validateCameraViewGroups(viewNodes);
    const first = viewNodes[0];
    const depthCode = first?.kind === "camera-array" ? "CAMERA_ARRAY_DEPTH_UNSUPPORTED"
      : first ? "CAMERA_STEREO_DEPTH_UNSUPPORTED" : "CAMERA_DEPTH_UNSUPPORTED";
    // Preflight every view and the source camera before any capture
    // or warmup, even when a render size has not yet been supplied.
    for (const node of viewNodes) {
      const entries = node.kind === "camera-array" ? node.cameras : (node.views ?? []);
      const nodeDepthCode = node.kind === "camera-array" ? "CAMERA_ARRAY_DEPTH_UNSUPPORTED" : "CAMERA_STEREO_DEPTH_UNSUPPORTED";
      for (const entry of entries) {
        productionCameraProjectionMetadata({ ...snapshot.camera, ...(entry.camera ?? {}) }, nodeDepthCode);
      }
    }
    productionCameraProjectionMetadata(snapshot.camera, depthCode);
    // No render size means no view frame was observed; do not retire the last
    // rendered views just because an early preflight lacked dimensions.
    if (!size) return { views: undefined, commit: () => {} };
    const staged = new Map<string, ViewSmoothingHistory>();
    const resolveViewFrame: ViewFrameResolver = (kind, nodeName, id, index, cameraSpec) => {
      // A tuple encoding distinguishes node kinds and explicit IDs from index
      // fallbacks even when names or IDs contain punctuation.
      const key = JSON.stringify([kind, nodeName, id === undefined ? "index" : "id", id ?? index]);
      const targetIdentity = cameraFollowTargetIdentity(cameraSpec, runtimeNodes);
      const prior = viewSmoothingHistory.get(key);
      const previous = prior && prior.registry === runtimeNodes
        && prior.targetNode === cameraSpec.targetNode && prior.targetIdentity === targetIdentity
        ? prior.frame : undefined;
      const frame = sampleCameraFrame(snapshot, cameraSpec, time, runtimeNodes, previous);
      if (runtimeNodes && cameraSpec.mode === "follow" && (cameraSpec.smoothing ?? 0) > 0) {
        // Do not retain caller-owned position/target tuples as history: mutating
        // an authored tuple later must not rewrite the prior frame's pose.
        staged.set(key, {
          registry: runtimeNodes,
          targetNode: cameraSpec.targetNode,
          targetIdentity,
          frame: {
            time: frame.time,
            target: [frame.target[0], frame.target[1], frame.target[2]],
            eye: [frame.eye[0], frame.eye[1], frame.eye[2]]
          }
        });
      }
      return frame;
    };
    const views = createCameraViews(viewNodes, snapshot, size, warn, resolveViewFrame);
    return {
      views,
      // Retire absent/disabled views only after the entire live preparation has
      // succeeded. A precompile reads the result without calling this function.
      commit: () => { if (!disposed) viewSmoothingHistory = staged; }
    };
  };

  type PrepareArgs = Parameters<ProductionParitySurfaces["prepare"]>;
  function prepareFrame(asynchronous: false, ...args: PrepareArgs): RenderSource;
  function prepareFrame(asynchronous: true, ...args: PrepareArgs): RenderSource | Promise<RenderSource>;
  function prepareFrame(asynchronous: boolean, ...[source, snapshot, runtimeNodes, time, _aspect, size]: PrepareArgs): RenderSource | Promise<RenderSource> {
    if (disposed) return source;
    const flattened = groups.flatten(snapshot.nodes);
    const mirrorNodes = flattened.filter(isAuraMirrorSurfaceNode);
    const glassNodes = flattened.filter(isAuraGlassSurfaceNode);
    const reflectionNodes = (flattened as readonly { readonly kind: string }[]).filter(isAuraReflectionSurfaceNode) as unknown as AuraReflectionSurfaceNode[];
    const cubeNodes = flattened.filter(isAuraCubeCameraNode);
    if (source.views !== undefined && flattened.some((node) => isAuraCameraArrayNode(node) || isAuraCameraStereoNode(node))) {
      throw new RangeError("CAMERA_VIEWS_SOURCE_CONFLICT: authored camera groups cannot replace existing source views");
    }
    const preparedViews = preflightViews(snapshot, runtimeNodes, time, size, flattened);
    let views = preparedViews.views ?? source.views;
    const used = new Set<string>();
    const retire = () => {
      for (const cache of [mirrors, glasses, reflections]) {
        for (const [key, state] of cache) if (!used.has(key)) {
          state.capture.dispose();
          cache.delete(key);
        }
      }
      for (const key of paneCadence.keys()) if (!used.has(key)) paneCadence.delete(key);
      for (const [key, state] of shapes) if (!used.has(key)) {
        state.geometry.dispose();
        shapes.delete(key);
      }
    };
    const withViews = (result: RenderSource): RenderSource => {
      const prepared = views ? { ...result, views } : result;
      retire();
      preparedViews.commit();
      return prepared;
    };
    if (mirrorNodes.length === 0 && cubeNodes.length === 0 && glassNodes.length === 0 && reflectionNodes.length === 0) return withViews(source);

    const webgpuCubeCapture = renderer.device.kind === "webgpu" && cubeNodes.length > 0;
    if (webgpuCubeCapture && !asynchronous) {
      throw new Error("WEBGPU_PROBE_CAPTURE_ASYNC_REQUIRED: configure frameMode as async for cube camera capture");
    }
    const baseItems = (): readonly RenderItem[] => [
      ...(source.collectRenderItems?.() ?? []), ...(source.renderItems ?? [])
    ];
    const { eye: mainEye } = resolveCameraFrame(snapshot, snapshot.camera, time, runtimeNodes);

    function* dueCubeCameras() {
      const quality = runtimeQualityDeviceStateFor(renderer.device);
      for (const node of cubeNodes) {
        const state = ensureCubeCamera(node, cubeCameraPosition(node, runtimeNodes));
        state.framesSinceCapture += 1;
        const adaptive = node.defaultCadence && node.updateEvery === 1;
        if (adaptive && quality?.eligibleCosts) quality.eligibleCosts.probeCadence = true;
        const interval = adaptive ? quality?.probeInterval ?? 1 : node.updateEvery;
        if (state.framesSinceCapture >= Math.max(1, interval)) {
          state.framesSinceCapture = 0;
          yield { key: cubeKey(node), state };
        }
      }
    }
    const renderCubeFace = (key: string): CubeCameraReflectionFaceRenderer => {
      const items = baseItems().filter((item) => item.cubeCameraEnvMap !== key);
      return (face) => {
        const diagnostics = renderer.renderProbeFace({
          renderItems: items,
          cameraPolicy: "require",
          collectedLights: source.collectedLights,
          environmentLighting: source.environmentLighting,
          environmentFog: source.environmentFog,
          frustumCulling: source.frustumCulling
        }, face.index as 0 | 1 | 2 | 3 | 4 | 5, face.renderTarget, face.viewProjectionMatrix, {
          cameraPosition: face.position,
          cameraMatrices: face
        });
        if (diagnostics.lastError || diagnostics.pendingProgramDraws?.count) {
          throw new Error(`Cube face ${face.face} failed: ${diagnostics.lastError ?? "pending programs"}`);
        }
      };
    };
    const reportCubeFailure = (key: string, error: unknown): void =>
      warn(`cube camera "${key}" capture failed (${error instanceof Error ? error.message : String(error)})`);
    if (webgpuCubeCapture || (asynchronous && renderer.device.kind === "webgl2" && cubeNodes.length > 0)) {
      return (async () => {
        for (const { key, state } of dueCubeCameras()) {
          try {
            const result = await state.capture.captureAsync(renderCubeFace(key), signal);
            publishCube(key, state, result.binding);
          } catch (error) {
            if (disposed) return source;
            signal?.throwIfAborted();
            reportCubeFailure(key, error);
          }
        }
        signal?.throwIfAborted();
        return disposed ? source : finish();
      })();
    }
    for (const { key, state } of dueCubeCameras()) {
      try {
        publishCube(key, state, state.capture.capture(renderCubeFace(key)).binding);
      } catch (error) {
        reportCubeFailure(key, error);
      }
    }
    return finish();

    function finish(): RenderSource {
      const post = typeof source.postprocess === "object" ? source.postprocess : undefined;
      const pipeline = post?.pipeline as { ssr?: MirrorReflectionOptions } | undefined;
      const ids = pipeline?.ssr?.mirrorIds;
      const receivers = new Map<string, number[][]>();
      const captureEye = (eye: readonly [number, number, number], viewId: string | number | null): RenderItem[] => {
        const items: RenderItem[] = [];
        const occurrences = new Map<string, number>();
        for (const node of [...mirrorNodes, ...glassNodes]) {
          const name = node.surface === "mirror" ? mirrorKey(node) : glassKey(node);
          const ordinal = occurrences.get(name) ?? 0;
          occurrences.set(name, ordinal + 1);
          const key = JSON.stringify([node.surface, name, ordinal, viewId]);
          try {
            const matrix = (node.runtime?.id ? runtimeNodes?.visibleNodeWorldMatrix?.(node.runtime.id) : undefined)
              ?? worldTransformOf(node)?.matrix ?? localMatrixOf(node, new Float32Array(16));
            const pane = surfaceFrame(node, matrix, eye);
            if (!pane) {
              warn(`${node.surface} "${name}" skipped: the camera lies in the pane plane`);
              continue;
            }
            used.add(key);
            const scene = {
              renderItems: baseItems(), cameraPolicy: "require" as const, collectedLights: source.collectedLights,
              environmentLighting: source.environmentLighting, environmentFog: source.environmentFog,
              frustumCulling: source.frustumCulling
            };
            // Captures hold linear radiance (a probe-face render), sampled in place by the pane: the frame's own output
            // tone-maps and encodes the reflection once, like everything else in view.
            const captureInto = (renderTarget: import("@aura3d/rendering").RenderTarget, cameraPosition: readonly number[], viewProjection: ArrayLike<number>, viewMatrix: ArrayLike<number>, projectionMatrix: ArrayLike<number>): void => {
              const diagnostics = renderer.renderProbeFace(scene, 0, renderTarget, Array.from(viewProjection), {
                cameraPosition: [cameraPosition[0]!, cameraPosition[1]!, cameraPosition[2]!],
                cameraMatrices: { viewMatrix: Array.from(viewMatrix), projectionMatrix: Array.from(projectionMatrix) }
              });
              if (diagnostics?.lastError) throw new Error(diagnostics.lastError);
            };
            let transmission = 1;
            let result;
            const quality = paneQuality(key, `${node.surface} "${name}"`, node.resolution);
            const cadence = paneCadence.get(key)!;
            if (!quality.due && cadence.last) {
              result = cadence.last;
              transmission = cadence.last.transmission;
              if (node.surface === "mirror") {
                ensureMirror(node, key, quality.resolution);
                if (ids?.includes(name)) receivers.set(name, mirrorFootprint(pane.modelMatrix, node.geometry));
              }
            } else if (node.surface === "mirror") {
              const state = ensureMirror(node, key, quality.resolution);
              result = state.capture.captureTexture(frame => {
                captureInto(frame.renderTarget, frame.mirror.eye, frame.viewProjectionMatrix, frame.viewMatrix, frame.oblique.projectionMatrix);
              }, eye, pane.target, pane.vertical, pane.projectionMatrix, { point: pane.centre, normal: pane.normal });
              if (ids?.includes(name)) receivers.set(name, mirrorFootprint(pane.modelMatrix, node.geometry));
            } else {
              const resolution = Math.max(1, Math.round(quality.resolution / (1 + 8 * node.roughness)));
              let state = glasses.get(key);
              if (state && (state.resolution !== resolution || state.absorption !== node.absorption)) {
                state.capture.dispose();
                glasses.delete(key);
                state = undefined;
              }
              if (!state) {
                state = {
                  capture: new GlassRefractionCapture(renderer.device, { resolution, absorption: node.absorption, format: captureFormat, label: `${name}-glass` }),
                  resolution, absorption: node.absorption
                };
                glasses.set(key, state);
              }
              const render = (renderTarget: import("@aura3d/rendering").RenderTarget) => {
                captureInto(renderTarget, eye, pane.viewProjection, pane.viewMatrix, pane.projectionMatrix);
              };
              const optics = { thickness: node.thickness, roughness: node.roughness };
              const sampled = state.capture.captureTexture(render, optics);
              transmission = sampled.transmittance;
              result = sampled;
            }
            if (quality.due) cadence.last = { texture: result.texture, revision: result.revision, transmission };
            const triangles = node.geometry ?? rectangle;
            const signature = JSON.stringify([triangles, pane.uv(0, 0), pane.uv(0, 1)]);
            let shape = shapes.get(key);
            if (!shape || shape.signature !== signature) {
              const vertices = new VertexBuffer(VertexFormat.P3N3T2, triangles.length);
              triangles.forEach(([u, v], index) => {
                vertices.setAttribute(index, "position", [u - 0.5, v - 0.5, 0]);
                vertices.setAttribute(index, "normal", [0, 0, 1]);
                vertices.setAttribute(index, "uv", pane.uv(u, v));
              });
              shape?.geometry.dispose();
              shape = { geometry: new Geometry(vertices), signature };
              shapes.set(key, shape);
            }
            const mirror = node.surface === "mirror";
            const [r, g, b, a] = node.tint === undefined ? [1, 1, 1, 1] as const : colorToLinearRgba(node.tint);
            items.push({
              geometry: shape.geometry, modelMatrix: pane.modelMatrix, includeInAutoFrame: false,
              material: new TexturedUnlitMaterial({
                name: name + (mirror ? " planar mirror" : " refractor glass"), texture: result.texture,
                renderState: { cullMode: "none" },
                color: [r * transmission, g * transmission, b * transmission, a],
                ...(renderer.device.kind === "webgpu" ? { textureTransform: { offset: [0, 1] as const, scale: [1, -1] as const } } : {})
              }),
              label: name + (mirror ? " planar mirror sampling live mirror target r" : " glass sampling its self-captured thickness-tinted refraction r") + result.revision
            });
          } catch (error) {
            warn(`${node.surface} "${name}" capture failed (${error instanceof Error ? error.message : String(error)})`);
          }
        }
        for (const node of reflectionNodes) {
          const name = reflectionKey(node);
          const ordinal = occurrences.get(name) ?? 0;
          occurrences.set(name, ordinal + 1);
          const key = JSON.stringify(["reflection", name, ordinal, viewId]);
          try {
            const matrix = (node.runtime?.id ? runtimeNodes?.visibleNodeWorldMatrix?.(node.runtime.id) : undefined)
              ?? worldTransformOf(node)?.matrix ?? localMatrixOf(node, new Float32Array(16));
            used.add(key);
            const surface = ensureReflection(node, key, name);
            const update = surface.update({
              renderItems: [...baseItems()], collectedLights: source.collectedLights,
              environmentLighting: source.environmentLighting, environmentFog: source.environmentFog,
              frustumCulling: source.frustumCulling, ...(source.shadow !== undefined ? { shadow: source.shadow } : {})
            }, eye, liveReflectionFrame(node, matrix));
            if (!update) {
              warn(`reflection "${name}" skipped: the camera lies in the surface plane`);
              continue;
            }
            items.push(update.item);
          } catch (error) {
            warn(`reflection "${name}" capture failed (${error instanceof Error ? error.message : String(error)})`);
          }
        }
        return items;
      };
      const extraItems = views?.length ? [] : captureEye(mainEye, null);
      if (views?.length && (mirrorNodes.length || glassNodes.length || reflectionNodes.length)) {
        views = views.map((view, index) => ({
          ...view, additionalRenderItems: [...(view.additionalRenderItems ?? []), ...captureEye(view.cameraPosition ?? mainEye, view.id ?? index)]
        }));
      }
      if (!extraItems.length && !cubeBindings.size && !receivers.size) return withViews(source);
      const bindings = cubeBindings;
      const footprints = [...receivers.values()].flat();
      if (footprints.length > 48) warn("SSR selection exceeds 48 planar primitives. Keeping planar captures only.");
      return withViews({
        ...source,
        ...(ids && post ? { postprocess: {
          ...post, pipeline: { ...pipeline, ssr: { ...pipeline?.ssr, mirrorReceivers: footprints.length > 48 ? [] : footprints } }
        } } : {}),
        renderItems: undefined,
        collectRenderItems: () => [
          ...baseItems().map((item) => {
            const ref = item.cubeCameraEnvMap;
            const binding = ref ? bindings.get(ref) : undefined;
            return binding && item.environmentCube !== binding
              ? { ...item, environmentCube: binding, environmentCubeMip: binding.texture?.mipLevelCount }
              : item;
          }),
          ...extraItems
        ]
      });
    }
  }

  return {
    prepareViews(snapshot, runtimeNodes, time, size) {
      return disposed ? undefined : preflightViews(snapshot, runtimeNodes, time, size).views;
    },
    prepare(...args) {
      return prepareFrame(false, ...args);
    },
    async prepareAsync(...args) {
      return prepareFrame(true, ...args);
    },
    cubeBindings() {
      return cubeBindings;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      viewSmoothingHistory.clear();
      for (const state of mirrors.values()) state.capture.dispose();
      for (const state of glasses.values()) state.capture.dispose();
      glasses.clear();
      for (const state of reflections.values()) state.capture.dispose();
      reflections.clear();
      paneCadence.clear();
      for (const state of cubeCameras.values()) if (state.capture !== publishedCubes.get(cubeKey(state.node))) state.capture.dispose();
      for (const capture of publishedCubes.values()) capture.dispose();
      publishedCubes.clear();
      mirrors.clear();
      for (const shape of shapes.values()) shape.geometry.dispose();
      shapes.clear();
      cubeCameras.clear();
      cubeBindings.clear();
    }
  };
}


/** Live-surface options of a `surfaces.reflection` node (placement comes from the per-frame transform). */
export function liveReflectionOptions(node: AuraReflectionSurfaceNode, id: string): LiveReflectionSurfaceOptions {
  const { tint, deepColor, waterAbsorption, ...rest } = node.optics;
  const rgb = (value: string | readonly [number, number, number]) => {
    const [r, g, b] = colorToLinearRgba(value as never);
    return [r, g, b] as const;
  };
  return {
    ...rest,
    kind: node.reflection,
    id,
    size: node.size,
    ...(tint !== undefined ? { tint: rgb(tint) } : {}),
    ...(deepColor !== undefined ? { deepColor: rgb(deepColor) } : {}),
    ...(waterAbsorption !== undefined ? { waterAbsorption: [waterAbsorption[0], waterAbsorption[1], waterAbsorption[2]] as const } : {})
  };
}

/** The world pane of a `surfaces.reflection` node under `matrix` (column-major world transform). */
export function liveReflectionFrame(node: AuraReflectionSurfaceNode, matrix: ArrayLike<number>): LiveReflectionSurfaceFrame {
  const glass = node.reflection === "refractor-glass";
  const baseNormal = node.plane?.normal ?? (glass ? [0, 0, 1] : [0, 1, 0]);
  const baseUp = node.plane?.up ?? (Math.abs(baseNormal[1]) / Math.hypot(...baseNormal) > 0.999 ? [0, 0, -1] : [0, 1, 0]);
  const { axisU, axisV } = liveReflectionPaneAxes(baseNormal, baseUp);
  const linear = (v: readonly number[]): [number, number, number] => [
    matrix[0]! * v[0]! + matrix[4]! * v[1]! + matrix[8]! * v[2]!,
    matrix[1]! * v[0]! + matrix[5]! * v[1]! + matrix[9]! * v[2]!,
    matrix[2]! * v[0]! + matrix[6]! * v[1]! + matrix[10]! * v[2]!
  ];
  const x = linear(axisU.map((c) => c * node.size[0]));
  const y = linear(axisV.map((c) => c * node.size[1]));
  const width = Math.hypot(...x);
  const u: [number, number, number] = [x[0] / width, x[1] / width, x[2] / width];
  const n = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const nl = Math.hypot(n[0]!, n[1]!, n[2]!);
  if (!(width > 1e-8) || !(nl > 1e-12)) throw new RangeError("surfaces.reflection transform collapses the pane");
  const normal = [n[0]! / nl, n[1]! / nl, n[2]! / nl] as const;
  const v: [number, number, number] = [normal[1] * u[2] - normal[2] * u[1], normal[2] * u[0] - normal[0] * u[2], normal[0] * u[1] - normal[1] * u[0]];
  const height = y[0] * v[0] + y[1] * v[1] + y[2] * v[2];
  return { centre: [matrix[12]!, matrix[13]!, matrix[14]!], axisU: u, axisV: v, size: [width, height] };
}

const toPixelRect = (viewport: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }, size: { readonly width: number; readonly height: number }) => {
  const x = Math.min(size.width - 1, Math.max(0, Math.round(viewport.x * size.width)));
  const y = Math.min(size.height - 1, Math.max(0, Math.round(viewport.y * size.height)));
  const right = Math.min(size.width, Math.max(x + 1, Math.round((viewport.x + viewport.width) * size.width)));
  const top = Math.min(size.height, Math.max(y + 1, Math.round((viewport.y + viewport.height) * size.height)));
  return {
    x,
    y,
    width: right - x,
    height: top - y
  };
};

/**
 * Builds `RenderSource.views` from authored `cameras.array` / `cameras.stereo`
 * nodes. The renderer composites in this order; later views cover earlier
 * views wherever their viewport and scissor intersect.
 */
function createCameraViews(
  nodes: readonly CameraViewNode[],
  snapshot: AuraSceneSnapshot,
  size: { readonly width: number; readonly height: number },
  warn: (message: string) => void,
  resolveViewFrame: ViewFrameResolver
): readonly RendererView[] | undefined {
  if (nodes.length === 0) return undefined;
  const result: RendererView[] = [];
  for (const node of nodes) {
    const views = createCameraViewGroup(node, snapshot, size, warn, resolveViewFrame, nodes.length > 1);
    if (!views) return undefined;
    result.push(...views);
  }
  return result;
}

function createCameraViewGroup(
  node: CameraViewNode,
  snapshot: AuraSceneSnapshot,
  size: { readonly width: number; readonly height: number },
  warn: (message: string) => void,
  resolveViewFrame: ViewFrameResolver,
  multiple: boolean
): readonly RendererView[] | undefined {
  const layerMask = (layers: number | undefined) => (layers !== undefined ? { layerMask: layers >>> 0 } : {});
  const arrayNode = node.kind === "camera-array" ? node : undefined;
  const stereoNode = node.kind === "camera-stereo" ? node : undefined;

  if (arrayNode) {
    return arrayNode.cameras.map((entry, index): RendererView => {
      const spec = { ...snapshot.camera, ...(entry.camera ?? {}) };
      const { projectionCamera, projectionMetadata, depthConvention } = resolveProductionCameraDepth(spec, "CAMERA_ARRAY_DEPTH_UNSUPPORTED");
      const viewport = toPixelRect(entry.viewport, size);
      const { eye, target } = resolveViewFrame("array", arrayNode.name, entry.id, index, spec);
      const view = lookAtMat4([...eye], [...target], [...cameraUpWithRoll(spec.up ?? [0, 1, 0], eye, target, spec.roll)]);
      const projection = createCameraProjection(projectionCamera, viewport.width / Math.max(1, viewport.height));
      return {
        id: cameraViewId(arrayNode.name, entry.id, index),
        viewport,
        ...(entry.scissor ? { scissor: toPixelRect(entry.scissor, size) } : {}),
        ...(entry.postprocess !== undefined ? { postprocess: entry.postprocess } : {}),
        cameraPosition: [eye[0], eye[1], eye[2]],
        camera: {
          viewMatrix: new Float32Array(view),
          projectionMatrix: new Float32Array(projection),
          viewProjectionMatrix: new Float32Array(multiplyMat4(projection, view)),
          projectionMetadata,
          depthConvention,
          ...layerMask(spec.layers)
        }
      };
    });
  }

  if (!stereoNode) return undefined;
  const spec = snapshot.camera;
  const eyeSpec = (index: 0 | 1) => ({
    ...spec,
    ...(stereoNode.fov !== undefined ? { fov: stereoNode.fov } : {}),
    ...(stereoNode.views?.[index].camera ?? {})
  });
  const eyeSpecs = [eyeSpec(0), eyeSpec(1)] as const;
  const isOrthographic = (mode: typeof spec.mode) => mode === "orthographic" || mode === "isometric";
  const orthographicEyes = eyeSpecs.map((eye) => isOrthographic(eye.mode));
  if (orthographicEyes[0] !== orthographicEyes[1]) {
    throw new RangeError("CAMERA_STEREO_PROJECTION_MIXED: both stereo eyes must use the same projection kind");
  }
  if (!Number.isFinite(stereoNode.focus) || stereoNode.focus <= 0
    || !Number.isFinite(stereoNode.eyeSeparation) || stereoNode.eyeSeparation <= 0
    || !Number.isFinite(stereoNode.zoom) || stereoNode.zoom <= 0) {
    throw new RangeError("CAMERA_STEREO_INVALID: eye separation, focus and zoom must be finite and positive");
  }
  if (orthographicEyes[0]) {
    if (stereoNode.fov !== undefined || stereoNode.views?.some((view) => view.camera?.fov !== undefined)) {
      throw new RangeError("CAMERA_STEREO_FOV_UNSUPPORTED: orthographic stereo uses orthographicSize and zoom rather than fov");
    }
  }
  const sideBySide = stereoNode.layout === "side-by-side";
  const halfWidth = Math.floor(size.width / 2);
  const halfHeight = Math.floor(size.height / 2);
  const leftViewport = sideBySide
    ? { x: 0, y: 0, width: halfWidth, height: size.height }
    : { x: 0, y: halfHeight, width: size.width, height: size.height - halfHeight };
  const rightViewport = sideBySide
    ? { x: halfWidth, y: 0, width: size.width - halfWidth, height: size.height }
    : { x: 0, y: 0, width: size.width, height: halfHeight };
  if (leftViewport.width < 1 || leftViewport.height < 1 || rightViewport.width < 1 || rightViewport.height < 1) {
    if (multiple) throw new RangeError("CAMERA_STEREO_TOO_SMALL: render target is too small to split into two eye viewports");
    warn("CAMERA_STEREO_TOO_SMALL: render target is too small to split into two eye viewports");
    return undefined;
  }
  const eyeView = (index: 0 | 1, defaultViewport: typeof leftViewport): RendererView => {
    const settings = stereoNode.views?.[index];
    const viewport = settings?.viewport ? toPixelRect(settings.viewport, size) : defaultViewport;
    const cameraSpec = eyeSpecs[index];
    const { projectionCamera, projectionMetadata, depthConvention } = resolveProductionCameraDepth(cameraSpec, "CAMERA_STEREO_DEPTH_UNSUPPORTED");
    const { near, far } = projectionMetadata;
    const { eye, target } = resolveViewFrame("stereo", stereoNode.name, settings?.id, index, cameraSpec);
    const view = lookAtMat4([...eye], [...target], [...cameraUpWithRoll(cameraSpec.up ?? [0, 1, 0], eye, target, cameraSpec.roll)]);
    const aspect = stereoNode.aspect === undefined
      ? viewport.width / viewport.height
      : (size.width / size.height) * stereoNode.aspect;
    if (orthographicEyes[index]) {
      // Parallel eye axes, with a horizontal depth shear. In camera space a
      // point (x, y, z) projects as x - e - e*z/f; eye displacement cancels on
      // the focus plane z=-f while nearer and farther points gain disparity.
      const offset = (index === 0 ? -0.5 : 0.5) * stereoNode.eyeSeparation;
      const projection = createCameraProjection({
        ...projectionCamera,
        orthographicSize: (cameraSpec.orthographicSize ?? 1.4) / stereoNode.zoom
      }, aspect);
      const eyeProjection = new Float32Array(projection);
      eyeProjection[8] = projection[8] - offset / stereoNode.focus * projection[0];
      const eyeView = new Float32Array(view);
      eyeView[12] = view[12] - offset;
      const position: [number, number, number] = [
        eye[0] + offset * view[0],
        eye[1] + offset * view[4],
        eye[2] + offset * view[8]
      ];
      if (![...position, ...eyeView, ...eyeProjection].every(Number.isFinite)) {
        throw new RangeError("CAMERA_STEREO_INVALID: orthographic eye matrices and positions must be finite");
      }
      if (offset === 0 || eyeView[12] === Math.fround(view[12]) || eyeProjection[8] === Math.fround(projection[8])) {
        throw new RangeError("CAMERA_STEREO_PRECISION_UNSUPPORTED: eye separation or focus is below projection precision");
      }
      let inverse: Mat4;
      try {
        inverse = invertMat4(Array.from(eyeProjection) as Mat4);
      } catch {
        throw new RangeError("CAMERA_STEREO_INVALID: orthographic eye projection must be invertible");
      }
      const projectionMatrixInverse = new Float32Array(inverse);
      const viewProjectionMatrix = new Float32Array(multiplyMat4(Array.from(eyeProjection) as Mat4, Array.from(eyeView) as Mat4));
      if (![...projectionMatrixInverse, ...viewProjectionMatrix].every(Number.isFinite)) {
        throw new RangeError("CAMERA_STEREO_INVALID: orthographic eye matrices must be finite and invertible");
      }
      return {
        id: cameraViewId(stereoNode.name, settings?.id, index),
        viewport,
        ...(settings?.scissor ? { scissor: toPixelRect(settings.scissor, size) } : {}),
        ...(settings?.postprocess !== undefined ? { postprocess: settings.postprocess } : {}),
        cameraPosition: position,
        camera: {
          viewMatrix: eyeView,
          projectionMatrix: eyeProjection,
          projectionMatrixInverse,
          viewProjectionMatrix,
          projectionMetadata,
          depthConvention,
          ...layerMask(cameraSpec.layers)
        }
      };
    }
    const projection = createCameraProjection(projectionCamera, aspect);
    // Use the stereo helper for eye poses. Keep the authored projection (including
    // film and view offsets), and add just the eye's off-axis convergence shift.
    const eyes = computeStereoEyes({
      viewMatrix: view,
      projectionMatrix: projection,
      cameraPosition: [eye[0], eye[1], eye[2]],
      // For a physical lens the projection has already been validated above.
      // The helper's FOV only feeds its discarded projection, not the eye pose.
      fov: cameraSpec.focalLength !== undefined ? 45 : (cameraSpec.fov ?? 45),
      aspect,
      near,
      focus: stereoNode.focus,
      eyeSeparation: stereoNode.eyeSeparation
    });
    const frame = index === 0 ? eyes.left : eyes.right;
    const eyeProjection = new Float32Array(projection);
    eyeProjection[0] = eyeProjection[0]! * stereoNode.zoom;
    eyeProjection[5] = eyeProjection[5]! * stereoNode.zoom;
    const unshiftedProjectionOffset = eyeProjection[8]!;
    eyeProjection[8] = eyeProjection[8]! + (index === 0 ? 1 : -1) * stereoNode.eyeSeparation * 0.5 / stereoNode.focus * eyeProjection[0]!;
    if (![...frame.viewMatrix, ...eyeProjection].every(Number.isFinite)
      || !frame.cameraPosition.every((coordinate) => Number.isFinite(coordinate) && Number.isFinite(Math.fround(coordinate)))) {
      throw new RangeError("CAMERA_STEREO_INVALID: perspective eye matrices and positions must be finite");
    }
    let inverse: Mat4;
    try {
      inverse = invertMat4(Array.from(eyeProjection) as Mat4);
    } catch {
      throw new RangeError("CAMERA_STEREO_INVALID: perspective eye projection must be invertible");
    }
    const projectionMatrixInverse = new Float32Array(inverse);
    const viewProjectionMatrix = new Float32Array(multiplyMat4(Array.from(eyeProjection) as typeof projection, Array.from(frame.viewMatrix) as typeof view));
    if (![...projectionMatrixInverse, ...viewProjectionMatrix].every(Number.isFinite)) {
      throw new RangeError("CAMERA_STEREO_INVALID: perspective eye matrices must be finite and invertible");
    }
    // Eye translation is applied in camera space, so it changes element 12
    // for any camera orientation. Compare against the same Float32 baselines
    // used to construct each final matrix, including an asymmetric tile.
    if (frame.viewMatrix[12] === Math.fround(view[12]) || eyeProjection[8] === unshiftedProjectionOffset) {
      throw new RangeError("CAMERA_STEREO_PRECISION_UNSUPPORTED: eye separation or focus is below projection precision");
    }
    return {
      id: cameraViewId(stereoNode.name, settings?.id, index),
      viewport,
      ...(settings?.scissor ? { scissor: toPixelRect(settings.scissor, size) } : {}),
      ...(settings?.postprocess !== undefined ? { postprocess: settings.postprocess } : {}),
      cameraPosition: frame.cameraPosition,
      camera: {
        viewMatrix: frame.viewMatrix,
        projectionMatrix: eyeProjection,
        viewProjectionMatrix,
        projectionMetadata,
        depthConvention,
        ...layerMask(cameraSpec.layers)
      }
    };
  };
  return [eyeView(0, leftViewport), eyeView(1, rightViewport)];
}
