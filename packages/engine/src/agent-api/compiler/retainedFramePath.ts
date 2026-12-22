/**
 * Retained-frame fast path of the production renderer mount (moved verbatim from the
 * `createProductionRuntimeSceneRenderer` closure in compiler/renderer.ts). It captures a
 * compiled frame's draw list and, while nothing it depends on changes, re-submits it with
 * only camera and tracked-transform updates instead of rebuilding the frame.
 *
 * The mount passes its live state in `ctx`; mutable mount state is read through getters so
 * every check sees the current value exactly as the closure did.
 */
import type { ProductionRendererInput, RenderItem } from "@aura3d/rendering";
import { PortableShaderMaterial, Renderer } from "@aura3d/rendering";
import type { AuraRuntimeNodeRegistry, AuraSceneNode, AuraSceneSnapshot, ProductionRuntimeActorEntry, ProductionRuntimePrimitiveEntry } from "../nodes/types.js";
import type { RuntimeMaterialChange } from "../app/runtimeNodes.js";
import type { DynamicTransformReader, DynamicTransformSample, RetainedDrawItem, RetainedDrawItemDescriptor, RetainedSceneDrawList, createRetainedSceneCache } from "./retainedScene.js";
import { lookAtMat4Into, multiplyMat4Into } from "./retainedScene.js";
import { authoredPostContextFor, postLutRevision } from "../postBridge.js";
import { getRootPerformanceQuality, getRootRenderSource, ownedRootRenderSourceOverlay } from "../RootRuntimeSupport.js";
import { prd07FogRuntimeState } from "./fog.js";
import { isAuraTextureRef } from "../materials/textureBinding.js";
import { parentTransformOf } from "./sceneGraph.js";
import { applyCustomUniformWrites, customUniformWritesFor } from "./customMaterial.js";
import { cameraUpWithRoll, resolveCameraFrame } from "./camera.js";
import { inheritBuiltinGlyphFrame, rootRenderSourceForFrame } from "./renderInput.js";
import { runtimeShadowUpdateRequest } from "./shadowUpdate.js";
import { runtimeEnvironmentIntensity, runtimeEnvironmentNode, runtimeEnvironmentRotation, runtimeEnvironmentTransition } from "./environment.js";
import { primitiveSize } from "../sceneMath.js";
import { inheritCompiledBatchFrame } from "./compileScene.js";
import type { asRuntimeCompiled } from "../../contracts/compiler.js";
import type { runtimeMaterialRevision as RuntimeMaterialRevision, runtimeNodeHandleForSceneNode as RuntimeNodeHandleForSceneNode, setRuntimeQueryRenderItems as SetRuntimeQueryRenderItems } from "../app/runtimeNodes.js";
import type { ProductionBackgroundImage } from "./backgroundImage.js";
import { LENS_FLARE_KINDS, PARITY_SURFACE_KINDS, sceneHasDynamicProfileOrTargetLights, sceneHasNodeKind } from "./rendererSceneScan.js";

export interface RetainedFramePathContext {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly htmlCanvas: HTMLCanvasElement | undefined;
  readonly snapshot: AuraSceneSnapshot;
  readonly runtimeNodes: AuraRuntimeNodeRegistry | undefined;
  readonly runtimeOwner: object;
  readonly retainedCache: ReturnType<typeof createRetainedSceneCache>;
  readonly backgroundImage: ProductionBackgroundImage | undefined;
  readonly compiled: ReturnType<typeof asRuntimeCompiled>;
  readonly productionRuntimeLights: readonly { readonly photometricProfile?: unknown; readonly projectedImage?: unknown }[];
  readonly isUserRootRenderSource: (canvasEl: HTMLCanvasElement | undefined, bridge: ReturnType<typeof getRootRenderSource>) => boolean;
  readonly liveSceneNodes: () => readonly AuraSceneNode[];
  readonly currentActors: () => readonly ProductionRuntimeActorEntry[];
  readonly currentPrimitives: () => readonly ProductionRuntimePrimitiveEntry[];
  readonly isDisposed: () => boolean;
  readonly paritySurfacesImpl: () => unknown;
  readonly lensFlaresImpl: () => unknown;
  readonly committedResourceEpoch: () => number;
  /** Runtime-node queries, passed in so this compiler module does not value-import app/. */
  readonly runtimeMaterialRevision: typeof RuntimeMaterialRevision;
  readonly runtimeNodeHandleForSceneNode: typeof RuntimeNodeHandleForSceneNode;
  readonly setRuntimeQueryRenderItems: typeof SetRuntimeQueryRenderItems;
}

export function createRetainedFramePath(ctx: RetainedFramePathContext) {
  const {
    canvas, htmlCanvas, snapshot, runtimeNodes, runtimeOwner, retainedCache, backgroundImage, compiled, productionRuntimeLights,
    isUserRootRenderSource, liveSceneNodes, currentActors, currentPrimitives,
    runtimeMaterialRevision, runtimeNodeHandleForSceneNode, setRuntimeQueryRenderItems
  } = ctx;

  type TrackedPrimitiveMeta = {
    readonly entry: ProductionRuntimePrimitiveEntry;
    readonly handle: import("../nodes/types.js").AuraRuntimeNodeHandle | undefined;
    readonly baseScale: readonly [number, number, number];
    readonly hasCustomMaterial: boolean;
    readonly layerMask: number;
    readonly frustumCulled: boolean | undefined;
    readonly castShadow: boolean | undefined;
    readonly receiveShadow: boolean | undefined;
    readonly customTextureRefs: readonly { readonly needsUpdate?: boolean }[];
  };

  interface RetainedFastFrameState {
    readonly input: ProductionRendererInput;
    readonly drawList: RetainedSceneDrawList;
    readonly sourceItemsRef: RenderItem[] | null;
    readonly hasCombinedCarriers: boolean;
    readonly hasTrackedDynamicPrimitives: boolean;
    readonly cameraPositionTuple: [number, number, number];
    readonly canvasWidth: number;
    readonly canvasHeight: number;
    readonly committedEpoch: number;
    readonly registryVersion: number;
    readonly clippingVersion: number;
    readonly liveNodesRef: readonly AuraSceneNode[];
    readonly postContextRef: ReturnType<typeof authoredPostContextFor>;
    readonly postLutRevision: number;
    readonly postCustomPassCount: number;
    readonly postQualityTier: unknown;
    readonly perfQualityRef: ReturnType<typeof getRootPerformanceQuality>;
    readonly backgroundRef: unknown;
    readonly cameraFov: number | undefined;
    readonly cameraNear: number | undefined;
    readonly cameraFar: number | undefined;
    readonly cameraZoom: number | undefined;
    readonly cameraKind: string | undefined;
    readonly cameraLayers: number | undefined;
    readonly cameraUpX: number;
    readonly cameraUpY: number;
    readonly cameraUpZ: number;
    readonly cameraRoll: number | undefined;
    lastEyeX: number;
    lastEyeY: number;
    lastEyeZ: number;
    lastTargetX: number;
    lastTargetY: number;
    lastTargetZ: number;
    readonly staticOnly: boolean;
    readonly untrackedHandles: readonly { readonly handle: import("../nodes/types.js").AuraRuntimeNodeHandle; readonly version: number }[];
    readonly customTextureRefs: readonly { readonly needsUpdate?: boolean }[];
    readonly vfxOverlayRef: { readonly atmosphere?: unknown; readonly collectedLights?: readonly unknown[] } | undefined;
    readonly lastAtmosphereFeed: unknown;
    readonly vfxLightsFeed: (() => readonly unknown[]) | undefined;
    readonly envIntensity: number;
    readonly envRotation: unknown;
    readonly envNodes: readonly { readonly authored: object; readonly resolved: object }[];
    readonly probeStatus: string | undefined;
    readonly probeObj: unknown;
    readonly probeRequest: string | undefined;
    readonly shadowUpdateVersion: number;
    readonly fogRuntimeRef: ReturnType<typeof prd07FogRuntimeState>;
    readonly fogSpecRef: unknown;
    readonly fogSkyRef: unknown;
    readonly fogNeedsCamera: boolean;
  }

  let retainedFrameState: RetainedFastFrameState | null = null;
  const retainedSubOwner = runtimeNodes as (AuraRuntimeNodeRegistry & {
    onSceneChange?: (listener: () => void) => () => void;
    onMaterialChange?: (listener: (change: RuntimeMaterialChange) => void) => () => void;
    readonly version?: number;
    readonly clippingVersion?: number;
  }) | undefined;
  // Topology changes bump `retainedSubOwner.version` + `liveSceneNodes()` (checked per frame);
  // material swaps fire `onMaterialChange`; handle transform/visibility/uniform edits bump
  // `handle.version` and are reconciled in place by `dynamicTransformReader` or detected by
  // `untrackedHandles` without nuking `retainedFrameState` on every `setPosition`/`setRotation`.
  const releaseRetainedMaterialSub = retainedSubOwner?.onMaterialChange?.(() => {
    retainedFrameState = null;
    retainedCache.bumpMaterial();
    retainedCache.clearDrawList();
  });
  const releaseRetainedSubscriptions = (): void => {
    releaseRetainedMaterialSub?.();
  };

  const isScalarOrNumericUniformValue = (value: unknown): boolean =>
    typeof value === "number" || typeof value === "boolean" || Array.isArray(value) || ArrayBuffer.isView(value);

  const collectCustomTextureRefs = (node: import("../nodes/types.js").AuraPrimitiveNode): readonly { readonly needsUpdate?: boolean }[] => {
    const uniforms = node.material?.kind === "custom" ? node.material.custom?.uniforms : undefined;
    if (!uniforms || typeof uniforms !== "object") return [];
    const refs: { readonly needsUpdate?: boolean }[] = [];
    for (const entry of Object.values(uniforms)) {
      const val = entry && typeof entry === "object" && "value" in entry ? (entry as { value?: unknown }).value : entry;
      if (isAuraTextureRef(val)) refs.push(val as unknown as { readonly needsUpdate?: boolean });
    }
    return refs;
  };

  const actorHasDynamicPlayback = (entry: ProductionRuntimeActorEntry): boolean => {
    const node = entry.node;
    if (node.animation || node.lod || node.instances || node.lookAt) return true;
    const runtimeId = node.runtime?.id;
    const handle = runtimeId ? (runtimeNodes?.get(runtimeId) as unknown as Record<string, unknown> | undefined) : undefined;
    if (handle && (handle["animation"] || (typeof handle["animationPose"] === "function" ? (handle["animationPose"] as () => unknown)() : handle["animationPose"]) || handle["animationBinding"])) return true;
    const asset = entry.actor.pipeline?.asset;
    if (asset?.gaussianSplats?.length || asset?.skins?.length) return true;
    const anim = entry.actor.animation as { isPlaying?: () => boolean; getActiveClip?: () => unknown } | undefined;
    if (asset?.animations?.length && (anim?.isPlaying?.() || anim?.getActiveClip?.())) return true;
    return false;
  };

  const isPrimitiveEligibleForTransformFastPath = (
    entry: ProductionRuntimePrimitiveEntry,
    handle: import("../nodes/types.js").AuraRuntimeNodeHandle | undefined
  ): boolean => {
    const node = entry.node;
    const nodeAny = node as unknown as Record<string, unknown>;
    if (
      node.animation || node.lod || node.instances || nodeAny["morphTargets"] || node.lookAt ||
      node.pivot || node.quaternion || node.rotationOrder || node.text3D ||
      nodeAny["targetHeight"] !== undefined || nodeAny["fitWidth"] !== undefined || nodeAny["fitDepth"] !== undefined ||
      entry.resources.length !== 1 || parentTransformOf(node) !== undefined
    ) {
      return false;
    }
    if (handle) {
      const h = handle as import("../nodes/types.js").AuraRuntimeNodeHandle & {
        parent?: unknown;
        children?: readonly unknown[];
        animation?: unknown;
        pivot?: readonly [number, number, number];
        attachedEffects?: readonly unknown[];
        __parityL2Geometry?: unknown;
        __parityL2AttributeUpdates?: readonly unknown[];
        __auraText3D?: unknown;
      };
      if (
        h.parent !== undefined || (h.children && h.children.length > 0) ||
        h.animation !== undefined || (typeof h.animationPose === "function" ? h.animationPose() !== undefined : h.animationPose !== undefined) ||
        (h.pivot && (h.pivot[0] !== 0 || h.pivot[1] !== 0 || h.pivot[2] !== 0)) ||
        (h.attachedEffects && h.attachedEffects.length > 0) ||
        h.__parityL2Geometry !== undefined ||
        (h.__parityL2AttributeUpdates && h.__parityL2AttributeUpdates.length > 0) ||
        h.__auraText3D !== undefined
      ) {
        return false;
      }
    }
    return true;
  };

  // Reusable scratch sample for zero-alloc dynamic transform reads.
  const scratchUniformScale: [number, number, number] = [1, 1, 1];
  const scratchTransformSample: {
    version: number;
    visible: boolean;
    position: readonly [number, number, number];
    rotation: readonly [number, number, number];
    scale: readonly [number, number, number];
    baseScale: readonly [number, number, number];
  } = {
    version: 0,
    visible: true,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: scratchUniformScale,
    baseScale: [1, 1, 1]
  };

  const dynamicTransformReader: DynamicTransformReader = {
    read(item: RetainedDrawItem): DynamicTransformSample | null | "invalidate" {
      const meta = item.meta as TrackedPrimitiveMeta | undefined;
      const handle = meta?.handle;
      if (!meta || !handle) return null;
      const version = handle.version;
      if (version === item.transformVersion) return null;

      if (runtimeMaterialRevision(handle) !== item.materialRevision) return "invalidate";
      const h = handle as import("../nodes/types.js").AuraRuntimeNodeHandle & {
        parent?: unknown;
        children?: readonly unknown[];
        animation?: unknown;
        pivot?: readonly [number, number, number];
        attachedEffects?: readonly unknown[];
        morphTargets?: Record<string, number>;
        instances?: readonly unknown[];
        __parityL2Geometry?: unknown;
        __parityL2AttributeUpdates?: readonly unknown[];
        __auraText3D?: unknown;
        renderOrder?: number;
        frustumCulled?: boolean;
        layers?: { readonly mask: number };
      };
      if (
        h.parent !== undefined || (h.children && h.children.length > 0) ||
        h.animation !== undefined || (typeof h.animationPose === "function" ? h.animationPose() !== undefined : h.animationPose !== undefined) ||
        (h.pivot && (h.pivot[0] !== 0 || h.pivot[1] !== 0 || h.pivot[2] !== 0)) ||
        (h.attachedEffects && h.attachedEffects.length > 0) ||
        h.instances !== undefined ||
        h.__parityL2Geometry !== undefined ||
        (h.__parityL2AttributeUpdates && h.__parityL2AttributeUpdates.length > 0) ||
        h.__auraText3D !== undefined ||
        (h.renderOrder ?? 0) !== item.renderOrder ||
        h.frustumCulled !== meta.frustumCulled ||
        (h.layers?.mask ?? 1) !== meta.layerMask ||
        meta.entry.node.castShadow !== meta.castShadow ||
        meta.entry.node.receiveShadow !== meta.receiveShadow ||
        meta.entry.node.lookAt !== undefined ||
        meta.entry.node.quaternion !== undefined ||
        meta.entry.node.rotationOrder !== undefined
      ) {
        return "invalidate";
      }
      if (h.morphTargets) {
        for (const _ in h.morphTargets) return "invalidate";
      }

      if (meta.hasCustomMaterial) {
        const writes = customUniformWritesFor(item.nodeId);
        if (writes && writes.size > 0) {
          const mat = item.renderItem.material;
          if (!(mat instanceof PortableShaderMaterial)) return "invalidate";
          for (const value of writes.values()) {
            if (!isScalarOrNumericUniformValue(value)) return "invalidate";
          }
          applyCustomUniformWrites(mat, writes);
        }
      }

      const scaleValue = handle.scale;
      scratchTransformSample.version = version;
      scratchTransformSample.visible = handle.visible !== false;
      scratchTransformSample.position = handle.position;
      scratchTransformSample.rotation = handle.rotation;
      if (typeof scaleValue === "number") {
        scratchUniformScale[0] = scaleValue;
        scratchUniformScale[1] = scaleValue;
        scratchUniformScale[2] = scaleValue;
        scratchTransformSample.scale = scratchUniformScale;
      } else {
        scratchTransformSample.scale = scaleValue;
      }
      scratchTransformSample.baseScale = meta.baseScale;
      return scratchTransformSample;
    }
  };

  const isPrimitiveStaticRetainable = (entry: ProductionRuntimePrimitiveEntry): boolean => {
    const node = entry.node;
    if (node.animation || node.lod || node.lookAt) return false;
    for (let i = 0; i < entry.resources.length; i += 1) {
      if (entry.resources[i]!.sdfText !== null) return false;
    }
    return true;
  };

  const tryCaptureRetainedFrame = (
    input: ProductionRendererInput,
    cameraFrame: ReturnType<typeof resolveCameraFrame>
  ): void => {
    retainedFrameState = null;
    if (ctx.isDisposed() || !compiled || !input.camera) return;
    const frameBridge = rootRenderSourceForFrame(input);
    if (frameBridge !== undefined && isUserRootRenderSource(htmlCanvas, frameBridge)) return;
    const vfxOverlay = frameBridge && htmlCanvas
      ? (ownedRootRenderSourceOverlay(htmlCanvas, runtimeOwner) as ({ readonly atmosphere?: unknown; readonly collectedLights?: readonly unknown[] } | undefined))
      : undefined;
    const sourceVfx = (input.source as { readonly vfx?: { readonly lightsFeed?: () => readonly unknown[] } | null }).vfx;
    const vfxLightsFeed = sourceVfx?.lightsFeed;
    if (vfxLightsFeed && vfxLightsFeed().length > 0) return;
    const lastAtmosphereFeed = vfxOverlay?.atmosphere;
    const liveNodes = liveSceneNodes();
    if (ctx.paritySurfacesImpl() || ctx.lensFlaresImpl() || sceneHasDynamicProfileOrTargetLights(liveNodes, productionRuntimeLights)) return;
    if (sceneHasNodeKind(liveNodes, PARITY_SURFACE_KINDS) || sceneHasNodeKind(liveNodes, LENS_FLARE_KINDS)) return;
    const shadowUpdateReq = runtimeShadowUpdateRequest(runtimeNodes);
    if (shadowUpdateReq?.targets) return;
    const shadowUpdateVersion = shadowUpdateReq ? shadowUpdateReq.version : -1;

    const fogRuntimeRef = prd07FogRuntimeState(runtimeOwner);
    let fogSpecRef: unknown = null;
    let fogSkyRef: unknown = null;
    let fogNeedsCamera = false;
    if (fogRuntimeRef) {
      const atmoState = fogRuntimeRef.atmosphere.state();
      if (fogRuntimeRef.atmosphere.resolveFog() !== atmoState.fog) return;
      fogSpecRef = atmoState.fog ?? null;
      fogSkyRef = atmoState.sky ?? null;
      if (fogSpecRef && typeof fogSpecRef === "object") {
        const fs = fogSpecRef as { readonly color?: unknown; readonly heightFalloff?: unknown };
        fogNeedsCamera = fs.color === "sky" || (typeof fs.heightFalloff === "number" && fs.heightFalloff !== 0);
      }
    }

    const post = input.source.postprocess;
    if (typeof post === "object" && post !== null && (post.temporal || (post as { taa?: unknown }).taa || (post as { motionBlur?: unknown }).motionBlur)) {
      return;
    }

    if (runtimeEnvironmentTransition(runtimeNodes) !== undefined) return;
    const envNodes: { readonly authored: object; readonly resolved: object }[] = [];
    let capturedProbeStatus: string | undefined;
    let capturedProbeObj: unknown;
    let capturedProbeRequest: string | undefined;

    if (compiled) {
      const c = compiled as NonNullable<typeof compiled> & {
        readonly handledNodes?: readonly { readonly node: AuraSceneNode; readonly handler: { readonly update?: unknown } }[];
        readonly splatLeases?: ReadonlyMap<unknown, unknown>;
        readonly volumeLeases?: ReadonlyMap<unknown, unknown>;
        readonly environmentProbeStatus?: string;
        readonly environmentProbe?: unknown;
        readonly environmentProbeRequest?: string;
        readonly environmentTransition?: unknown;
        readonly hasOwnedScalarVolumes?: boolean;
      };
      if (
        (c.splatLeases && c.splatLeases.size > 0) ||
        (c.volumeLeases && c.volumeLeases.size > 0) ||
        c.environmentTransition !== undefined ||
        c.hasOwnedScalarVolumes
      ) {
        return;
      }
      capturedProbeStatus = c.environmentProbeStatus;
      capturedProbeObj = c.environmentProbe;
      capturedProbeRequest = c.environmentProbeRequest;
      if (c.handledNodes && c.handledNodes.length > 0) {
        for (let i = 0; i < c.handledNodes.length; i += 1) {
          const entry = c.handledNodes[i]!;
          if (typeof entry.handler.update !== "function") continue;
          const hNode = entry.node;
          const hRuntimeId = (hNode as { readonly runtime?: { readonly id?: string } }).runtime?.id;
          if (hNode.kind === "light") {
            if (hRuntimeId || runtimeNodeHandleForSceneNode(runtimeNodes, hNode) || parentTransformOf(hNode)) return;
            continue;
          }
          if (hNode.kind === "environment") {
            if (hRuntimeId) return;
            envNodes.push({ authored: hNode, resolved: runtimeEnvironmentNode(hNode) });
            continue;
          }
          return;
        }
      }
    }

    const actors = currentActors();
    for (let i = 0; i < actors.length; i += 1) {
      if (actorHasDynamicPlayback(actors[i]!)) return;
    }
    const primitives = currentPrimitives();

    // Inspect submitted items without cloning the backing array if it's already an array.
    const collectedIterable = input.source.collectRenderItems?.() ?? input.source.renderItems;
    const sourceItemsArray = Array.isArray(collectedIterable) ? (collectedIterable as RenderItem[]) : null;
    const submittedItems: readonly RenderItem[] = sourceItemsArray ?? (collectedIterable ? [...collectedIterable] : []);

    // Map primitive entries by index and detect combined carriers / static / dynamic primitives.
    const trackedHandleSet = new Set<import("../nodes/types.js").AuraRuntimeNodeHandle>();
    const descriptors: RetainedDrawItemDescriptor[] = [];
    const customTextureRefs: { readonly needsUpdate?: boolean }[] = [];
    let hasCombinedCarriers = false;
    let hasTrackedDynamicPrimitives = false;

    const entryByIndex = new Map<number, ProductionRuntimePrimitiveEntry>();
    for (let i = 0; i < primitives.length; i += 1) entryByIndex.set(i, primitives[i]!);

    for (let i = 0; i < submittedItems.length; i += 1) {
      const renderItem = submittedItems[i]!;
      const label = renderItem.label ?? "";
      const match = /^primitive-(\d+):/.exec(label);
      if (!match) {
        if (!/^actor-\d+:/.test(label)) hasCombinedCarriers = true;
        descriptors.push({
          nodeId: `static:${i}:${label}`,
          handleId: i,
          renderItem,
          visible: true
        });
        continue;
      }
      const idx = Number(match[1]);
      const entry = entryByIndex.get(idx);
      if (!entry) return;
      const runtimeId = entry.node.runtime?.id;
      const handle = runtimeId ? runtimeNodes?.get(runtimeId) : undefined;
      const refs = collectCustomTextureRefs(entry.node);
      for (let r = 0; r < refs.length; r += 1) customTextureRefs.push(refs[r]!);

      if (handle && isPrimitiveEligibleForTransformFastPath(entry, handle)) {
        trackedHandleSet.add(handle);
        hasTrackedDynamicPrimitives = true;
        const h = handle as import("../nodes/types.js").AuraRuntimeNodeHandle & {
          layers?: { readonly mask: number };
          frustumCulled?: boolean;
        };
        const meta: TrackedPrimitiveMeta = {
          entry,
          handle,
          baseScale: primitiveSize(entry.node),
          hasCustomMaterial: entry.node.material?.kind === "custom",
          layerMask: h.layers?.mask ?? entry.node.layers ?? 1,
          frustumCulled: h.frustumCulled,
          castShadow: entry.node.castShadow,
          receiveShadow: entry.node.receiveShadow,
          customTextureRefs: refs
        };
        descriptors.push({
          nodeId: runtimeId ?? `primitive-${idx}`,
          handleId: idx,
          renderItem,
          renderOrder: entry.node.renderOrder ?? renderItem.renderOrder ?? 0,
          visible: true,
          castShadow: entry.node.castShadow !== false,
          receiveShadow: entry.node.receiveShadow !== false,
          transformVersion: handle.version,
          materialRevision: runtimeMaterialRevision(handle),
          meta
        });
      } else if (isPrimitiveStaticRetainable(entry)) {
        // Static or non-fast-path primitive (e.g. static instances.* forest batches,
        // ground planes, sky domes, pivoted/parented static meshes). Any runtime
        // handle on this node remains in `untrackedHandles`, so mutating it
        // immediately invalidates the retained frame.
        descriptors.push({
          nodeId: runtimeId ?? `primitive-${idx}`,
          handleId: idx,
          renderItem,
          renderOrder: entry.node.renderOrder ?? renderItem.renderOrder ?? 0,
          visible: true,
          castShadow: entry.node.castShadow !== false,
          receiveShadow: entry.node.receiveShadow !== false
        });
      } else {
        return;
      }
    }

    // Track ALL other runtime handles (lights, groups, actors, hidden primitives, static instanced primitives)
    // so any mutation on them immediately invalidates the retained frame.
    const untrackedHandles: { readonly handle: import("../nodes/types.js").AuraRuntimeNodeHandle; readonly version: number }[] = [];
    if (runtimeNodes) {
      const allHandles = runtimeNodes.all();
      for (let i = 0; i < allHandles.length; i += 1) {
        const handle = allHandles[i]!;
        if (!trackedHandleSet.has(handle)) {
          untrackedHandles.push({ handle, version: handle.version });
        }
      }
    }

    const drawList = retainedCache.buildDrawList(descriptors);

    // Copy current camera matrices into retainedCache.camera preallocated Float32Arrays
    // and alias retainedInput.camera / retainedInput.source.cameraPosition to them.
    const cam = input.camera;
    if (!cam.shaderViewMatrix || !cam.shaderProjectionMatrix || !cam.viewProjectionMatrix) return;
    retainedCache.syncCameraMatrices(
      cam.shaderViewMatrix,
      cam.shaderProjectionMatrix,
      cam.viewProjectionMatrix,
      cameraFrame.eye
    );
    const cameraPositionTuple: [number, number, number] = [cameraFrame.eye[0], cameraFrame.eye[1], cameraFrame.eye[2]];
    const retainedCamera: NonNullable<ProductionRendererInput["camera"]> = {
      ...cam,
      viewProjectionMatrix: retainedCache.camera.viewProjection,
      shaderViewMatrix: retainedCache.camera.view,
      shaderProjectionMatrix: retainedCache.camera.projection
    };
    // Mutate cameraPosition and collectRenderItems in place on the retained source object
    // (preserving all WeakMap/Symbol bindings on input.source while eliminating per-frame
    // mergeContributions array spreads and reflecting in-place visibility toggles).
    if (input.source.cameraPosition !== undefined) {
      (input.source as { cameraPosition?: [number, number, number] }).cameraPosition = cameraPositionTuple;
    }
    if (!hasCombinedCarriers && input.source.renderItems == null) {
      const prevCollect = input.source.collectRenderItems;
      Renderer.inheritCompilerFrameItems(input.source, input.source, drawList.renderItems);
      if (input.source.collectRenderItems === prevCollect) {
        (input.source as { collectRenderItems?: () => readonly RenderItem[] }).collectRenderItems = () => drawList.renderItems;
      }
    }
    const retainedInput: ProductionRendererInput = {
      ...input,
      camera: retainedCamera
    };

    const postCtx = authoredPostContextFor(canvas);
    const up = snapshot.camera.up ?? [0, 1, 0];
    const staticOnly = !hasTrackedDynamicPrimitives;
    retainedFrameState = {
      input: retainedInput,
      drawList,
      sourceItemsRef: !hasCombinedCarriers ? drawList.renderItems : (sourceItemsArray && !Object.isFrozen(sourceItemsArray) ? sourceItemsArray : null),
      hasCombinedCarriers,
      hasTrackedDynamicPrimitives,
      cameraPositionTuple,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      committedEpoch: ctx.committedResourceEpoch(),
      registryVersion: retainedSubOwner?.version ?? 0,
      clippingVersion: retainedSubOwner?.clippingVersion ?? 0,
      liveNodesRef: snapshot.nodes,
      postContextRef: postCtx,
      postLutRevision: postLutRevision(),
      postCustomPassCount: (postCtx as { customPasses?: readonly unknown[] } | null)?.customPasses?.length ?? 0,
      postQualityTier: (postCtx as { qualityTier?: unknown } | null)?.qualityTier,
      perfQualityRef: htmlCanvas ? getRootPerformanceQuality(htmlCanvas) : undefined,
      backgroundRef: backgroundImage?.current(),
      cameraFov: snapshot.camera.fov,
      cameraNear: snapshot.camera.near,
      cameraFar: snapshot.camera.far,
      cameraZoom: (snapshot.camera as { zoom?: number }).zoom,
      cameraKind: (snapshot.camera as { kind?: string }).kind,
      cameraLayers: snapshot.camera.layers,
      cameraUpX: up[0],
      cameraUpY: up[1],
      cameraUpZ: up[2],
      cameraRoll: snapshot.camera.roll,
      lastEyeX: cameraFrame.eye[0],
      lastEyeY: cameraFrame.eye[1],
      lastEyeZ: cameraFrame.eye[2],
      lastTargetX: cameraFrame.target[0],
      lastTargetY: cameraFrame.target[1],
      lastTargetZ: cameraFrame.target[2],
      staticOnly,
      untrackedHandles,
      customTextureRefs,
      vfxOverlayRef: vfxOverlay,
      lastAtmosphereFeed,
      vfxLightsFeed,
      envIntensity: runtimeEnvironmentIntensity(runtimeNodes),
      envRotation: runtimeEnvironmentRotation(runtimeNodes),
      envNodes,
      probeStatus: capturedProbeStatus,
      probeObj: capturedProbeObj,
      probeRequest: capturedProbeRequest,
      shadowUpdateVersion,
      fogRuntimeRef,
      fogSpecRef,
      fogSkyRef,
      fogNeedsCamera
    };
  };

  const tryReuseRetainedFrame = (
    cameraFrame: ReturnType<typeof resolveCameraFrame>
  ): ProductionRendererInput | null => {
    const state = retainedFrameState;
    if (!state || !retainedCache.isDrawListValid()) return null;
    if (
      canvas.width !== state.canvasWidth ||
      canvas.height !== state.canvasHeight ||
      ctx.committedResourceEpoch() !== state.committedEpoch ||
      (retainedSubOwner?.version ?? 0) !== state.registryVersion ||
      (retainedSubOwner?.clippingVersion ?? 0) !== state.clippingVersion ||
      snapshot.nodes !== state.liveNodesRef ||
      ctx.paritySurfacesImpl() !== undefined ||
      ctx.lensFlaresImpl() !== undefined ||
      backgroundImage?.current() !== state.backgroundRef
    ) {
      retainedFrameState = null;
      return null;
    }

    const nextShadowUpdateReq = runtimeShadowUpdateRequest(runtimeNodes);
    if (
      nextShadowUpdateReq?.targets ||
      (nextShadowUpdateReq ? nextShadowUpdateReq.version : -1) !== state.shadowUpdateVersion
    ) {
      retainedFrameState = null;
      return null;
    }

    const postCtx = authoredPostContextFor(canvas);
    if (
      postCtx !== state.postContextRef ||
      postLutRevision() !== state.postLutRevision ||
      ((postCtx as { customPasses?: readonly unknown[] } | null)?.customPasses?.length ?? 0) !== state.postCustomPassCount ||
      (postCtx as { qualityTier?: unknown } | null)?.qualityTier !== state.postQualityTier ||
      (htmlCanvas ? getRootPerformanceQuality(htmlCanvas) : undefined) !== state.perfQualityRef
    ) {
      retainedFrameState = null;
      return null;
    }

    if (compiled) {
      const c = compiled as NonNullable<typeof compiled> & {
        readonly environmentProbeStatus?: string;
        readonly environmentProbe?: unknown;
        readonly environmentProbeRequest?: string;
        readonly environmentTransition?: unknown;
      };
      if (
        c.environmentProbeStatus !== state.probeStatus ||
        c.environmentProbe !== state.probeObj ||
        c.environmentProbeRequest !== state.probeRequest ||
        c.environmentTransition !== undefined
      ) {
        retainedFrameState = null;
        return null;
      }
    }

    if (
      runtimeEnvironmentTransition(runtimeNodes) !== undefined ||
      runtimeEnvironmentIntensity(runtimeNodes) !== state.envIntensity ||
      runtimeEnvironmentRotation(runtimeNodes) !== state.envRotation
    ) {
      retainedFrameState = null;
      return null;
    }
    for (let i = 0; i < state.envNodes.length; i += 1) {
      const pair = state.envNodes[i]!;
      if (runtimeEnvironmentNode(pair.authored) !== pair.resolved) {
        retainedFrameState = null;
        return null;
      }
    }

    const fogRuntime = prd07FogRuntimeState(runtimeOwner);
    if (fogRuntime !== state.fogRuntimeRef) {
      retainedFrameState = null;
      return null;
    }
    if (fogRuntime) {
      const atmoState = fogRuntime.atmosphere.state();
      if (
        (atmoState.fog ?? null) !== state.fogSpecRef ||
        (atmoState.sky ?? null) !== state.fogSkyRef ||
        fogRuntime.atmosphere.resolveFog() !== atmoState.fog
      ) {
        retainedFrameState = null;
        return null;
      }
    }

    if (state.vfxLightsFeed && state.vfxLightsFeed().length > 0) {
      retainedFrameState = null;
      return null;
    }
    if (state.vfxOverlayRef && state.vfxOverlayRef.atmosphere !== state.lastAtmosphereFeed) {
      retainedFrameState = null;
      return null;
    }
    if (htmlCanvas && isUserRootRenderSource(htmlCanvas, getRootRenderSource(htmlCanvas, runtimeOwner))) {
      retainedFrameState = null;
      return null;
    }

    // Check live custom texture refs (e.g. canvas/video textures with needsUpdate).
    for (let i = 0; i < state.customTextureRefs.length; i += 1) {
      if (state.customTextureRefs[i]!.needsUpdate) {
        retainedFrameState = null;
        return null;
      }
    }

    // Check untracked handles (lights, groups, actors, hidden primitives, static instanced primitives).
    for (let i = 0; i < state.untrackedHandles.length; i += 1) {
      const entry = state.untrackedHandles[i]!;
      if (entry.handle.version !== entry.version) {
        retainedFrameState = null;
        return null;
      }
    }

    // Check camera projection params (if fov/near/far/zoom/kind/layers changed, rebuild projection cleanly).
    const camSpec = snapshot.camera;
    const up = camSpec.up ?? [0, 1, 0];
    if (
      camSpec.fov !== state.cameraFov ||
      camSpec.near !== state.cameraNear ||
      camSpec.far !== state.cameraFar ||
      (camSpec as { zoom?: number }).zoom !== state.cameraZoom ||
      (camSpec as { kind?: string }).kind !== state.cameraKind ||
      camSpec.layers !== state.cameraLayers ||
      up[0] !== state.cameraUpX || up[1] !== state.cameraUpY || up[2] !== state.cameraUpZ ||
      camSpec.roll !== state.cameraRoll
    ) {
      // Projection changed — recompute projection matrix & metadata via full frame build.
      retainedFrameState = null;
      return null;
    }

    // Sync dynamic primitive transforms & custom scalar uniforms in place.
    let transformsChanged = false;
    if (state.hasTrackedDynamicPrimitives) {
      const sync = retainedCache.syncDynamicTransforms(dynamicTransformReader);
      if (sync.status === "invalidated") {
        retainedFrameState = null;
        return null;
      }
      transformsChanged = sync.status === "updated";
      if (sync.visibilityChanged) {
        if (state.hasCombinedCarriers || !state.sourceItemsRef) {
          retainedFrameState = null;
          return null;
        }
        // When `sourceItemsRef` aliases `drawList.renderItems`, visibility is already updated in place.
        if (state.sourceItemsRef !== state.drawList.renderItems) {
          const targetItems = state.sourceItemsRef;
          const visibleItems = state.drawList.renderItems;
          targetItems.length = 0;
          for (let i = 0; i < visibleItems.length; i += 1) targetItems.push(visibleItems[i]!);
        }
        // Keep runtime query render items (bounds/picking) aligned with visibility toggles.
        const allItems = state.drawList.items;
        for (let i = 0; i < allItems.length; i += 1) {
          const drawItem = allItems[i]!;
          const meta = drawItem.meta as TrackedPrimitiveMeta | undefined;
          if (meta?.handle) {
            setRuntimeQueryRenderItems(meta.handle, drawItem.visible ? [drawItem.renderItem] : []);
          }
        }
      }
    }

    // Update camera view/viewProjection/position in place only if pose moved.
    const eye = cameraFrame.eye;
    const target = cameraFrame.target;
    const cameraMoved =
      eye[0] !== state.lastEyeX || eye[1] !== state.lastEyeY || eye[2] !== state.lastEyeZ ||
      target[0] !== state.lastTargetX || target[1] !== state.lastTargetY || target[2] !== state.lastTargetZ;

    if (cameraMoved) {
      if (state.fogNeedsCamera) {
        retainedFrameState = null;
        return null;
      }
      lookAtMat4Into(eye, target, cameraUpWithRoll(up as readonly [number, number, number], eye, target, camSpec.roll), retainedCache.camera.view);
      multiplyMat4Into(retainedCache.camera.projection, retainedCache.camera.view, retainedCache.camera.viewProjection);
      retainedCache.camera.position[0] = eye[0];
      retainedCache.camera.position[1] = eye[1];
      retainedCache.camera.position[2] = eye[2];
      retainedCache.camera.cameraEpoch += 1;
      retainedCache.epochs.cameraEpoch = retainedCache.camera.cameraEpoch;
      state.cameraPositionTuple[0] = eye[0];
      state.cameraPositionTuple[1] = eye[1];
      state.cameraPositionTuple[2] = eye[2];
      state.lastEyeX = eye[0]; state.lastEyeY = eye[1]; state.lastEyeZ = eye[2];
      state.lastTargetX = target[0]; state.lastTargetY = target[1]; state.lastTargetZ = target[2];
      if (!transformsChanged) retainedCache.stats.cameraOnlyHits += 1;
    } else if (!transformsChanged) {
      retainedCache.stats.staticFrameHits += 1;
    }

    return state.input;
  };

  return {
    tryCaptureRetainedFrame,
    tryReuseRetainedFrame,
    releaseRetainedSubscriptions,
    /** The captured frame, or null when the next frame must rebuild. */
    get state(): { readonly input: ProductionRendererInput } | null { return retainedFrameState; },
    /** Drop the captured frame so the next frame rebuilds. */
    clear(): void { retainedFrameState = null; }
  };
}
