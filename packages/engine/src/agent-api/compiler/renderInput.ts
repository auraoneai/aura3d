import { drawStateOf } from "../sceneMath.js";
import { ensureInstancedModelBatching, instancedModelBatchingModule, nodeUsesInstancedModelBatching } from "./instancedModelBatchingSlot.js";
import { DepthPreviewMaterial, PortableShaderMaterial } from "@aura3d/rendering";
import { surfaceOutputs } from "../nodes/depthPreviewTarget.js";
import { mixedSplatRoots } from "./runtimeDraws.js";
// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraColor, AuraModelNode, AuraPrimitiveNode, AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry, AuraSceneNode, AuraSceneSnapshot, AuraTransformSpec, AuraVec3, ProductionRuntimeActorEntry, ProductionRuntimePrimitiveEntry, ProductionRuntimePrimitiveResource } from "../nodes/types.js";
import type { AuraDegradation } from "../../contracts/compiler.js";
import { groups } from "../nodes/groups.js";
import { createModelMatrix, shouldNormalizeModelNode } from "../sceneMath.js";
import { applyProductionActorFootPlanting, applyProductionActorMorphTargets, attachProductionActorEvidence, createProductionRuntimeMetadata, productionActorModelBounds, resolveProductionActorRuntimeState } from "./actors.js";
import type { AppTextureResidency } from "./textureResidency.js";
import { withAdvancedLightingOrigin } from "./advancedLightingBridge.js";
import { cameraUpWithRoll, resolveCameraFrame } from "./camera.js";
import { resolveProductionCameraDepth } from "./cameraDepth.js";
import { createSceneLabelOcclusionTest } from "./labels.js";
import { createAssetProvenance, formatSkippedInlineModelWarning } from "../diagnostics.js";
import { isRenderableModelNode, productionRenderErrorMessage } from "./observations.js";
import { composeModelInstanceMatrices, createCameraProjection, getRootPerformanceQuality, getRootRenderSource, includeRootSourceMetadata, type RootRenderSourceBridge } from "../RootRuntimeSupport.js";
import { getOrCreateStaticInstanceBatch, Renderer, resolveSdfTextFrameOpacity, resolveWrinkleMapStrength, staticInstanceBatchFor, warnOnInstancingFallback, type CameraLike, type CollectedLight, type EnvironmentLightingOptions, type ProductionRendererInput, type RenderItem, type RenderSource, type RendererPostProcessOptions } from "@aura3d/rendering";
import { identityMat4 } from "@aura3d/scene/math";
import { applyProductionActorAnimation, applySpecRootMotionTransform } from "./animation.js";
import { resolveActorBoneAttachments } from "../app/actorAnimationHandle.js";
import { publishActorPose, publishFrameCollected } from "./liveLines.js";
import { runtimeNodeEffectiveVisibility, runtimeNodeHandleForSceneNode, runtimeNodeLodAnchor, runtimeNodeParentedTransform, runtimeNodePivotMetadata, setRuntimeQueryRenderItems, withRuntimeWorldMatrixMemo } from "../app/runtimeNodes.js";
import { createProductionRuntimeEnvironmentFog, prd07FogRuntimeState } from "./fog.js";
import { lodLevelVisible, lodMarkerOf } from "../lodMarkers.js";
import { createProductionRuntimePostprocess, type ProductionTemporalSceneIdentity } from "./postprocess.js";
import { isDirectRenderPath } from "../app/renderPath.js";
import { visualDefaultsFor } from "../visualDefaults.js";
import { authoredPostContextFor } from "../postBridge.js";
import { assertPrimitivePivotSupported, createProductionInstanceColors, createProductionInstanceTransforms, createProductionInstanceTransformsFromMatrices, createProductionModelInstanceTransforms, resolveProductionPrimitiveRuntimeState, selectProductionPrimitiveResource } from "./primitives.js";
import { createProductionRuntimeShadowOptions } from "./shadows.js";
import { runtimeShadowUpdateRequest } from "./shadowUpdate.js";
import { applyNodeMaterialExtras, setMaterialInstanceColorTarget } from "../../production-runtime/ModelMaterialOverrides.js";
import { applyMaterialShadingFlags } from "./materialShadingFlags.js";
import { refreshTextureSlots } from "./textures.js";
import { applyMaterialStandardSlots } from "./materialStandardSlots.js";
import type { AuraStaticModelMatrixCache } from "../sceneGraph.js";
import { withPrd01ColorParsing } from "./color.js";
import { withCompileEvidence } from "./compileEvidence.js";
import { colorToLinearRgba } from "../colorUtils.js";
import { assertSdfTextMaterialSupported } from "../nodes/text3d.js";
import { getMaterialClipping } from "../nodes/scene.js";
import { getSceneClipping } from "../nodes/sceneQueries.js";
import { createModelMatrixV2, parentTransformOf, sourceSceneNodeOf } from "./sceneGraph.js";
import { meshPaintAnchorKeys, meshPaintFollowOf, meshPaintOverlayMatrix, type MeshPaintFollowSpec } from "../nodes/meshPaintFollow.js";
import { multiplyMat4Into } from "../sceneGraph.js";
import { collectEmbeddedModelLights, composeEmbeddedLights } from "./modelEmbeddedLights.js";
import { assertValidPivot, hasNonzeroPivot } from "../pivotGuard.js";
import { isBuiltinGlyphResource, retainBuiltinGlyphResource } from "./BuiltinGlyphAtlas.js";

interface FrameCameraMemo {
  readonly snapshot: AuraSceneSnapshot;
  readonly time: number;
  readonly runtimeNodes: AuraRuntimeNodeRegistry | undefined;
  readonly frame: ReturnType<typeof resolveCameraFrame>;
}

let activeFrameCameraMemo: FrameCameraMemo | null = null;

/** Motion blur is the only temporal effect of the frame. */
function blursWithoutTaa(post: RendererPostProcessOptions): boolean {
  const chain = post.pipeline as { readonly taa?: unknown; readonly antiAliasing?: unknown } | undefined;
  return Boolean(post.motionBlur) && !post.taa && !chain?.taa && chain?.antiAliasing !== "taa";
}

/** Reuse one resolved camera frame across `buildFrame` and `createProductionRuntimeRendererInput`. */
export function withFrameCameraMemo<T>(
  snapshot: AuraSceneSnapshot,
  time: number,
  runtimeNodes: AuraRuntimeNodeRegistry | undefined,
  frame: ReturnType<typeof resolveCameraFrame>,
  fn: () => T
): T {
  const previous = activeFrameCameraMemo;
  activeFrameCameraMemo = { snapshot, time, runtimeNodes, frame };
  try { return fn(); }
  finally { activeFrameCameraMemo = previous; }
}

const DEFAULT_CAMERA_UP: readonly [number, number, number] = [0, 1, 0];
const EMPTY_RENDER_ITEMS: readonly RenderItem[] = [];
const EMPTY_COLLECTED_LIGHTS: readonly CollectedLight[] = [];
const EMPTY_BOOLEANS: readonly boolean[] = [];

function lookAtMat4Into(
  out: Float32Array,
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
  up: readonly [number, number, number]
): void {
  const ex = eye[0], ey = eye[1], ez = eye[2];
  const tx = target[0], ty = target[1], tz = target[2];
  const ux = up[0], uy = up[1], uz = up[2];
  if (
    !Number.isFinite(ex) || !Number.isFinite(ey) || !Number.isFinite(ez) ||
    !Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz) ||
    !Number.isFinite(ux) || !Number.isFinite(uy) || !Number.isFinite(uz)
  ) {
    throw new RangeError("Look-at eye, target, and up vectors must be finite.");
  }
  const fx = ex - tx, fy = ey - ty, fz = ez - tz;
  const fLenSq = fx * fx + fy * fy + fz * fz;
  if (!Number.isFinite(fLenSq) || fLenSq < 1e-12) {
    throw new RangeError("Look-at eye and target must not be identical.");
  }
  const invF = 1 / Math.sqrt(fLenSq);
  const zx = fx * invF, zy = fy * invF, zz = fz * invF;
  const upLenSq = ux * ux + uy * uy + uz * uz;
  let rx = 0, ry = 0, rz = 0;
  if (upLenSq >= 1e-12) {
    rx = uy * zz - uz * zy;
    ry = uz * zx - ux * zz;
    rz = ux * zy - uy * zx;
  }
  let rLenSq = rx * rx + ry * ry + rz * rz;
  if (!Number.isFinite(rLenSq) || rLenSq < 1e-12) {
    if (Math.abs(zy) > 0.98) {
      rx = -zy;
      ry = zx;
      rz = 0;
    } else {
      rx = zz;
      ry = 0;
      rz = -zx;
    }
    rLenSq = rx * rx + ry * ry + rz * rz;
  }
  const invR = 1 / Math.sqrt(rLenSq);
  const xx = rx * invR, xy = ry * invR, xz = rz * invR;
  let yx = zy * xz - zz * xy;
  let yy = zz * xx - zx * xz;
  let yz = zx * xy - zy * xx;
  const yLen = Math.hypot(yx, yy, yz);
  if (yLen > 0) { yx /= yLen; yy /= yLen; yz /= yLen; }
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
}

function createCameraMatricesFromFrame(
  cameraSpec: AuraSceneSnapshot["camera"],
  frame: ReturnType<typeof resolveCameraFrame>,
  aspect: number
): { readonly view: Float32Array; readonly projection: Float32Array; readonly viewProjection: Float32Array } {
  const view = new Float32Array(16);
  lookAtMat4Into(view, frame.eye, frame.target, cameraUpWithRoll(cameraSpec.up ?? DEFAULT_CAMERA_UP, frame.eye, frame.target, cameraSpec.roll));
  const { projectionCamera } = resolveProductionCameraDepth(cameraSpec);
  const rawProjection = createCameraProjection(projectionCamera, aspect);
  const projection = new Float32Array(16);
  for (let i = 0; i < 16; i += 1) projection[i] = rawProjection[i]!;
  const viewProjection = new Float32Array(16);
  multiplyMat4Into(viewProjection, projection, view);
  return { view, projection, viewProjection };
}

// Enumerable so compiled/background input spreads retain the exact bridge
// generation which supplied this frame, without adding a public string field.
const rootRenderSourceFrame = Symbol("root-render-source-frame");
export function rootRenderSourceForFrame(input: ProductionRendererInput): RootRenderSourceBridge | undefined {
  return (input as ProductionRendererInput & { readonly [rootRenderSourceFrame]?: RootRenderSourceBridge })[rootRenderSourceFrame];
}

interface BuiltinGlyphFrame {
  refs: number;
  ownerReleased: boolean;
  readonly releases: readonly (() => void)[];
}

// The source owner protects resources immediately as items are selected, not
// just after an asynchronous renderer consumer begins. Copies share the same
// owner so a retired/replaced entry remains usable by an already built frame.
const builtinGlyphFrames = new WeakMap<object, BuiltinGlyphFrame>();

function releaseBuiltinGlyphFrameRef(frame: BuiltinGlyphFrame): void {
  if (--frame.refs !== 0) return;
  const failures: unknown[] = [];
  for (const release of frame.releases) {
    try { release(); } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures, "Built-in glyph frame cleanup failed");
}

export function inheritBuiltinGlyphFrame(source: object, copy: object): void {
  const frame = builtinGlyphFrames.get(source);
  if (frame) builtinGlyphFrames.set(copy, frame);
}

export function retainBuiltinGlyphFrame(source: object): () => void {
  const frame = builtinGlyphFrames.get(source);
  if (!frame || frame.refs === 0) return () => {};
  frame.refs += 1;
  let released = false;
  return () => { if (!released) { released = true; releaseBuiltinGlyphFrameRef(frame); } };
}

export function releaseBuiltinGlyphFrameOwner(source: object | undefined): void {
  const frame = source && builtinGlyphFrames.get(source);
  if (!frame || frame.ownerReleased) return;
  frame.ownerReleased = true;
  releaseBuiltinGlyphFrameRef(frame);
}

/*
 * PRD-01 §15 Phase-6 seam: under `A3D_QR_CORE`, createAuraApp installs the
 * Phase-1 fingerprinted model-matrix cache so static primitives skip the
 * per-frame createModelMatrix recompose+alloc; the per-frame instance
 * transform/color arrays are likewise retained per spec array. Flag-off
 * keeps the verbatim calls (C-01).
 */
const STATIC_INSTANCE_TRANSFORMS = Symbol.for("aura3d.staticInstanceTransforms");
const STATIC_INSTANCE_FAST_THRESHOLD = 16;

function markStaticInstanceTransforms(array: Float32Array): Float32Array {
  Object.defineProperty(array, STATIC_INSTANCE_TRANSFORMS, { value: true, configurable: true });
  return array;
}

type NodeSizeSnapshot = number | readonly [number, number, number] | undefined;

function snapshotNodeSize(size: unknown): NodeSizeSnapshot {
  if (typeof size === "number") return size;
  if (Array.isArray(size) && size.length === 3 && typeof size[0] === "number" && typeof size[1] === "number" && typeof size[2] === "number") {
    return [size[0], size[1], size[2]];
  }
  return undefined;
}

function sameNodeSize(a: NodeSizeSnapshot, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number") return typeof b === "number" && Object.is(a, b);
  if (a === undefined) return b === undefined;
  if (!Array.isArray(b) || b.length !== 3) return false;
  return Object.is(a[0], b[0]) && Object.is(a[1], b[1]) && Object.is(a[2], b[2]);
}

const validatedInstanceTransformPivots = new WeakMap<readonly AuraTransformSpec[], { readonly length: number; readonly pivoted: boolean }>();

interface RenderInputCache {
  readonly modelMatrix: AuraStaticModelMatrixCache | null;
  sceneNodes?: AuraSceneSnapshot["nodes"];
  temporalRequested?: boolean;
  lastFrameTime?: number;
  transforms: WeakMap<object, {
    fp?: string;
    primitive?: string;
    nums?: Float64Array;
    length?: number;
    size?: NodeSizeSnapshot;
    fastStatic?: boolean;
    colorsRef?: readonly AuraColor[] | undefined;
    result: Float32Array;
  }>;
  staticBatchKeys: WeakMap<readonly AuraTransformSpec[], Array<{ size: NodeSizeSnapshot; colorsRef: readonly AuraColor[] | undefined; key: object }>>;
  colors: WeakMap<readonly AuraColor[], { fp?: string; length?: number; fastStatic?: boolean; count: number; result: Float32Array | undefined }>;
  denseOutput: WeakMap<AuraPrimitiveNode, { source: Float32Array; handleVersion?: number; size?: NodeSizeSnapshot; result: Float32Array }>;
  sizedNodes: WeakMap<AuraPrimitiveNode, AuraPrimitiveNode>;
}

function makeRenderInputCache(modelMatrix: AuraStaticModelMatrixCache | null): RenderInputCache {
  return { modelMatrix, transforms: new WeakMap(), staticBatchKeys: new WeakMap(), colors: new WeakMap(), denseOutput: new WeakMap(), sizedNodes: new WeakMap() };
}

function staticInstanceBatchKeyFor(
  cache: RenderInputCache,
  transforms: readonly AuraTransformSpec[],
  size: unknown,
  colorsRef: readonly AuraColor[] | undefined
): object {
  let bucket = cache.staticBatchKeys.get(transforms);
  if (bucket) {
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i]!;
      if (entry.colorsRef === colorsRef && sameNodeSize(entry.size, size)) return entry.key;
    }
  } else {
    bucket = [];
    cache.staticBatchKeys.set(transforms, bucket);
  }
  const key = {};
  bucket.push({ size: snapshotNodeSize(size), colorsRef, key });
  return key;
}

const ownerCaches = new WeakMap<object, RenderInputCache>();
// Entries are mounted-object lifetimes; geometry identity distinguishes LODs
// and replacement resources without relying on mutable labels or array order.
const primitiveTemporalKeys = new WeakMap<ProductionRuntimePrimitiveEntry, WeakMap<RenderItem["geometry"], object>>();
function primitiveTemporalKey(entry: ProductionRuntimePrimitiveEntry, geometry: RenderItem["geometry"]): object {
  let geometries = primitiveTemporalKeys.get(entry);
  if (!geometries) { geometries = new WeakMap(); primitiveTemporalKeys.set(entry, geometries); }
  let key = geometries.get(geometry);
  if (!key) { key = {}; geometries.set(geometry, key); }
  return key;
}
// App frames use their runtime owner; standalone frames use the canvas.
// Retain the prior handles so a removed actor cannot keep its last mesh alive.
const ownerQueryHandles = new WeakMap<object, Set<AuraRuntimeNodeHandle>>();
// Primitive geometry stores packed deltas; the renderer consumes vec3 tuples.
// The array identity is only an initial cache key: caller-owned channel arrays
// can also be edited in place, so their contents are compared before reuse.
const primitiveMorphTargets = new WeakMap<NonNullable<RenderItem["geometry"]["morphTargets"]>, NonNullable<RenderItem["morphTargets"]>>();
let legacyCache = makeRenderInputCache(null);

function clearOwnerQueryHandles(owner: object): void {
  for (const handle of ownerQueryHandles.get(owner) ?? []) setRuntimeQueryRenderItems(handle, []);
  ownerQueryHandles.delete(owner);
}

function packedMorphChannelMatches(packed: Float32Array | readonly number[] | undefined, tuples: readonly AuraVec3[] | undefined): boolean {
  if (packed === undefined) return tuples === undefined;
  if (!tuples || packed.length !== tuples.length * 3) return false;
  for (let index = 0; index < packed.length; index += 1) {
    if (!Object.is(packed[index], tuples[Math.floor(index / 3)]![index % 3])) return false;
  }
  return true;
}

function unpackMorphChannel(packed: Float32Array | readonly number[], channel: string): AuraVec3[] {
  const tuples: AuraVec3[] = [];
  for (let offset = 0; offset < packed.length; offset += 3) {
    const x = packed[offset]!, y = packed[offset + 1]!, z = packed[offset + 2]!;
    if (![x, y, z].every(Number.isFinite)) throw new RangeError(`Primitive morph ${channel} must contain finite deltas.`);
    tuples.push([x, y, z]);
  }
  return tuples;
}

function primitiveRenderMorphTargets(source: NonNullable<RenderItem["geometry"]["morphTargets"]>, vertexCount: number): NonNullable<RenderItem["morphTargets"]> {
  const expected = vertexCount * 3;
  for (const target of source) {
    if (target.positions == null) throw new RangeError("Primitive morph positions must contain one vec3 delta per vertex.");
    for (const [channel, packed] of [["positions", target.positions], ["normals", target.normals], ["tangents", target.tangents]] as const) {
      if (packed !== undefined && (packed === null || packed.length !== expected)) {
        throw new RangeError(`Primitive morph ${channel} must contain one vec3 delta per vertex.`);
      }
    }
  }
  const cached = primitiveMorphTargets.get(source);
  if (cached && source.length === cached.length && source.every((target, index) => {
    const previous = cached[index]!;
    return target.name === previous.name && packedMorphChannelMatches(target.positions, previous.positions)
      && packedMorphChannelMatches(target.normals, previous.normals)
      && packedMorphChannelMatches(target.tangents, previous.tangents);
  })) return cached;
  const converted = source.map((target) => ({
    ...(target.name === undefined ? {} : { name: target.name }),
    positions: unpackMorphChannel(target.positions, "positions"),
    ...(target.normals === undefined ? {} : { normals: unpackMorphChannel(target.normals, "normals") }),
    ...(target.tangents === undefined ? {} : { tangents: unpackMorphChannel(target.tangents, "tangents") })
  }));
  primitiveMorphTargets.set(source, converted);
  return converted;
}

/** Apply scene text color and visibility without feeding a previous fade back into the next frame. */
export function applySdfTextFrameAppearance(resource: ProductionRuntimePrimitiveResource, node: AuraPrimitiveNode, frameOpacity: number): void {
  if (!resource.sdfText || !resource.texturedMaterial) return;
  const textMaterial = node.lod?.levels.length ? resource.materialSpec : node.material;
  assertSdfTextMaterialSupported(textMaterial);
  const color = colorToLinearRgba(textMaterial?.color ?? "#ffffff");
  const authoredAlpha = Math.max(0, Math.min(1, color[3] * (textMaterial?.opacity ?? 1)));
  const opacity = frameOpacity * authoredAlpha;
  resource.sdfText.lastOpacity = opacity;
  resource.texturedMaterial.setParameter("u_baseColor", [color[0], color[1], color[2], opacity]);
}

/** Register an app/canvas-owned cache. The ownerless form serves standalone callers. */
export function setPrd01ModelMatrixCache(cache: AuraStaticModelMatrixCache | null): void;
export function setPrd01ModelMatrixCache(cache: AuraStaticModelMatrixCache | null, owner: object): () => void;
export function setPrd01ModelMatrixCache(cache: AuraStaticModelMatrixCache | null, owner?: object): (() => void) | void {
  const registration = makeRenderInputCache(cache);
  if (owner) {
    ownerCaches.set(owner, registration);
    return () => {
      if (ownerCaches.get(owner) !== registration) return;
      ownerCaches.delete(owner);
      clearOwnerQueryHandles(owner);
    };
  }
  legacyCache = registration;
}

/** Use exactly the matrix path that a frame for this owner will use. */
export function frameUsesLegacyModelMatrix(owner: object): boolean {
  return (ownerCaches.get(owner) ?? legacyCache).modelMatrix === null;
}

/** GU47 E-H: appended to the skinned-instancing fallback warning (skinned GLBs do not instance; the crowd kit does). */
export const SKINNED_CROWD_HINT = "Skinned GLBs do not instance: for skinned crowds use the crowd kit (loadCrowdPoses + createCrowd from @aura3d/engine, one draw per pose).";

/*
 * Instanced primitives: `createProductionInstanceTransforms` already folds the
 * node `size` into every instance matrix (T_i·R_i·S(scale_i ⊙ size)), and the
 * renderer draws `modelMatrix · instanceMatrix`. The node model matrix must
 * therefore carry the node TRS only — applying S(size) there too scaled every
 * instance translation by `size` (a 10,000-box field of 0.3-unit boxes
 * collapsed to a 0.3× central cluster) and shrank each box a second time.
 * three.js equivalent: mesh.matrixWorld · instanceMatrix · geometry(size).
 * The size-less node is memoized per node so the static matrix cache (keyed
 * on node identity) still hits.
 */
export function instancedPrimitiveModelNode(node: AuraPrimitiveNode, cache: RenderInputCache = legacyCache): AuraPrimitiveNode {
  if (!node.instances || node.size === undefined) return node;
  let sizeless = cache.sizedNodes.get(node);
  const { size: _size, ...rest } = node;
  if (sizeless === undefined) {
    sizeless = rest as AuraPrimitiveNode;
    cache.sizedNodes.set(node, sizeless);
  } else {
    // Runtime handles may replace or remove transform properties in place.
    // Keep the identity used by the matrix cache but refresh its contents.
    for (const key of Object.keys(sizeless)) delete (sizeless as unknown as Record<string, unknown>)[key];
    Object.assign(sizeless, rest);
  }
  return sizeless;
}

function appendNumberFp(parts: string[], value: unknown): void {
  if (typeof value === "number") parts.push(Object.is(value, -0) ? "-0" : String(value));
  else if (Array.isArray(value)) {
    parts.push("[");
    for (let i = 0; i < value.length; i += 1) {
      if (i > 0) parts.push(",");
      const v = value[i];
      parts.push(typeof v === "number" ? (Object.is(v, -0) ? "-0" : String(v)) : JSON.stringify(v));
    }
    parts.push("]");
  } else if (value === undefined) parts.push("u");
  else parts.push(JSON.stringify(value));
}

function instanceTransformFp(transforms: readonly AuraTransformSpec[], node: AuraPrimitiveNode): string {
  // Compare actual transform inputs instead of a lossy numeric hash, which
  // can collide after in-place changes. Exclude arbitrary userData without allocating per-item tuple arrays.
  const parts: string[] = [String(node.primitive), "|"];
  appendNumberFp(parts, node.size);
  parts.push("|", String(transforms.length));
  for (let i = 0; i < transforms.length; i += 1) {
    const t = transforms[i]!;
    parts.push(";");
    appendNumberFp(parts, t.position);
    parts.push(":");
    appendNumberFp(parts, t.rotation);
    parts.push(":");
    appendNumberFp(parts, t.scale);
    if (t.pivot !== undefined || t.lookAt !== undefined || t.rotationOrder !== undefined || t.quaternion !== undefined) {
      parts.push(":");
      appendNumberFp(parts, t.pivot);
      parts.push(":");
      appendNumberFp(parts, t.lookAt);
      parts.push(":");
      parts.push(t.rotationOrder ?? "u", ":");
      appendNumberFp(parts, t.quaternion);
    }
  }
  return parts.join("");
}

function instanceColorFp(colors: readonly AuraColor[]): string {
  return JSON.stringify(colors);
}

function isSimpleVec3OrScalar(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value === "number") return 1;
  if (Array.isArray(value) && value.length === 3 && typeof value[0] === "number" && typeof value[1] === "number" && typeof value[2] === "number") return 3;
  return -1;
}

function tryMatchOrPackNumericTransforms(
  transforms: readonly AuraTransformSpec[],
  node: AuraPrimitiveNode,
  existingNums?: Float64Array
): { matched: boolean; nums: Float64Array } | null {
  const sizeKind = isSimpleVec3OrScalar(node.size);
  if (sizeKind < 0) return null;
  const expectedLen = 4 + transforms.length * 12;
  const canMatch = existingNums !== undefined && existingNums.length === expectedLen;
  const s0 = sizeKind === 1 ? (node.size as number) : sizeKind === 3 ? (node.size as readonly number[])[0]! : 0;
  const s1 = sizeKind === 3 ? (node.size as readonly number[])[1]! : 0;
  const s2 = sizeKind === 3 ? (node.size as readonly number[])[2]! : 0;
  if (canMatch && Object.is(existingNums[0], sizeKind) && Object.is(existingNums[1], s0) && Object.is(existingNums[2], s1) && Object.is(existingNums[3], s2)) {
    let allMatch = true;
    for (let i = 0; i < transforms.length; i += 1) {
      const t = transforms[i]!;
      if (t.pivot !== undefined || t.lookAt !== undefined || t.rotationOrder !== undefined || t.quaternion !== undefined) return null;
      const pk = isSimpleVec3OrScalar(t.position);
      const rk = isSimpleVec3OrScalar(t.rotation);
      const sk = isSimpleVec3OrScalar(t.scale);
      if ((pk !== 0 && pk !== 3) || (rk !== 0 && rk !== 3) || sk < 0) return null;
      const base = 4 + i * 12;
      const p0 = pk === 3 ? (t.position as readonly number[])[0]! : 0;
      const p1 = pk === 3 ? (t.position as readonly number[])[1]! : 0;
      const p2 = pk === 3 ? (t.position as readonly number[])[2]! : 0;
      const r0 = rk === 3 ? (t.rotation as readonly number[])[0]! : 0;
      const r1 = rk === 3 ? (t.rotation as readonly number[])[1]! : 0;
      const r2 = rk === 3 ? (t.rotation as readonly number[])[2]! : 0;
      const sc0 = sk === 1 ? (t.scale as number) : sk === 3 ? (t.scale as readonly number[])[0]! : 0;
      const sc1 = sk === 3 ? (t.scale as readonly number[])[1]! : 0;
      const sc2 = sk === 3 ? (t.scale as readonly number[])[2]! : 0;
      if (!Object.is(existingNums[base], pk) || !Object.is(existingNums[base + 1], p0) || !Object.is(existingNums[base + 2], p1) || !Object.is(existingNums[base + 3], p2)
        || !Object.is(existingNums[base + 4], rk) || !Object.is(existingNums[base + 5], r0) || !Object.is(existingNums[base + 6], r1) || !Object.is(existingNums[base + 7], r2)
        || !Object.is(existingNums[base + 8], sk) || !Object.is(existingNums[base + 9], sc0) || !Object.is(existingNums[base + 10], sc1) || !Object.is(existingNums[base + 11], sc2)) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return { matched: true, nums: existingNums };
  }
  const nums = new Float64Array(expectedLen);
  nums[0] = sizeKind; nums[1] = s0; nums[2] = s1; nums[3] = s2;
  for (let i = 0; i < transforms.length; i += 1) {
    const t = transforms[i]!;
    if (t.pivot !== undefined || t.lookAt !== undefined || t.rotationOrder !== undefined || t.quaternion !== undefined) return null;
    const pk = isSimpleVec3OrScalar(t.position);
    const rk = isSimpleVec3OrScalar(t.rotation);
    const sk = isSimpleVec3OrScalar(t.scale);
    if ((pk !== 0 && pk !== 3) || (rk !== 0 && rk !== 3) || sk < 0) return null;
    const base = 4 + i * 12;
    nums[base] = pk;
    if (pk === 3) {
      const p = t.position as readonly number[];
      nums[base + 1] = p[0]!; nums[base + 2] = p[1]!; nums[base + 3] = p[2]!;
    }
    nums[base + 4] = rk;
    if (rk === 3) {
      const r = t.rotation as readonly number[];
      nums[base + 5] = r[0]!; nums[base + 6] = r[1]!; nums[base + 7] = r[2]!;
    }
    nums[base + 8] = sk;
    if (sk === 1) {
      nums[base + 9] = t.scale as number;
    } else if (sk === 3) {
      const s = t.scale as readonly number[];
      nums[base + 9] = s[0]!; nums[base + 10] = s[1]!; nums[base + 11] = s[2]!;
    }
  }
  return { matched: false, nums };
}

function prd01InstanceTransforms(transforms: readonly AuraTransformSpec[], node: AuraPrimitiveNode, cache: RenderInputCache): Float32Array {
  if (cache.modelMatrix === null) return createProductionInstanceTransforms(transforms, node);
  const hit = cache.transforms.get(transforms);
  const primitiveKey = String(node.primitive);
  if (transforms.length > STATIC_INSTANCE_FAST_THRESHOLD || Object.isFrozen(transforms)) {
    const sizeKind = isSimpleVec3OrScalar(node.size);
    if (sizeKind >= 0) {
      const batchKey = staticInstanceBatchKeyFor(cache, transforms, node.size, node.instanceColors);
      const staticHit = cache.transforms.get(batchKey);
      if (staticHit && staticHit.fastStatic && staticHit.primitive === primitiveKey && staticHit.length === transforms.length && staticHit.colorsRef === node.instanceColors && sameNodeSize(staticHit.size, node.size)) {
        return staticHit.result;
      }
      const batch = getOrCreateStaticInstanceBatch(batchKey, {
        transforms,
        colors: node.instanceColors,
        nodeSize: node.size as number | readonly [number, number, number] | undefined,
        colorParser: (c) => colorToLinearRgba(c as AuraColor)
      });
      const result = markStaticInstanceTransforms(batch.matrices);
      cache.transforms.set(batchKey, {
        fastStatic: true,
        primitive: primitiveKey,
        length: transforms.length,
        size: snapshotNodeSize(node.size),
        colorsRef: node.instanceColors,
        result
      });
      return result;
    }
  }
  const numeric = tryMatchOrPackNumericTransforms(transforms, node, hit?.primitive === primitiveKey ? hit.nums : undefined);
  if (numeric !== null) {
    if (numeric.matched && hit) return hit.result;
    const result = createProductionInstanceTransforms(transforms, node);
    cache.transforms.set(transforms, { primitive: primitiveKey, nums: numeric.nums, result });
    return result;
  }
  const fp = instanceTransformFp(transforms, node);
  if (hit && hit.fp === fp) return hit.result;
  const result = createProductionInstanceTransforms(transforms, node);
  cache.transforms.set(transforms, { fp, result });
  return result;
}

const PHYSICS_GPU_STREAMS = Symbol.for("aura3d.physicsFx.gpuStreams");

/** `RenderItem.gpuStreams` published on a runtime handle by a WebGPU physics-FX driver (read by symbol: no solver import). */
function primitiveGpuStreams(handle: unknown): { readonly gpuStreams?: RenderItem["gpuStreams"] } {
  if (!handle || typeof handle !== "object") return {};
  const streams = (handle as Record<symbol, RenderItem["gpuStreams"] | undefined>)[PHYSICS_GPU_STREAMS];
  return streams ? { gpuStreams: streams } : {};
}

type DenseInstanceNode = AuraPrimitiveNode & { readonly instanceMatrices?: Float32Array; readonly instanceRgba?: Float32Array };

function denseInstanceMatrices(node: AuraPrimitiveNode): Float32Array | undefined {
  return (node as DenseInstanceNode).instanceMatrices;
}

function prd01DenseInstanceTransforms(
  matrices: Float32Array,
  node: AuraPrimitiveNode,
  cache: RenderInputCache,
  handleVersion?: number
): Float32Array {
  const previous = cache.denseOutput.get(node);
  if (
    previous &&
    handleVersion !== undefined &&
    previous.handleVersion === handleVersion &&
    previous.source === matrices &&
    previous.result.length === matrices.length &&
    sameNodeSize(previous.size, node.size)
  ) {
    return previous.result;
  }
  const out = createProductionInstanceTransformsFromMatrices(matrices, node, previous?.source === matrices ? previous.result : undefined);
  cache.denseOutput.set(node, { source: matrices, handleVersion, size: snapshotNodeSize(node.size), result: out });
  return out;
}

function prd01DenseInstanceColors(node: AuraPrimitiveNode, count: number, cache: RenderInputCache): Float32Array | undefined {
  const rgba = (node as DenseInstanceNode).instanceRgba;
  if (rgba !== undefined && rgba.length === count * 4) return rgba;
  const specColors = node.instanceColors;
  if (specColors === undefined) return undefined;
  const hit = cache.colors.get(specColors);
  if (specColors.length > STATIC_INSTANCE_FAST_THRESHOLD || Object.isFrozen(specColors)) {
    if (hit && hit.fastStatic && hit.count === count && hit.length === specColors.length) return hit.result;
    const result = createProductionInstanceColors(specColors.slice(0, count), count);
    cache.colors.set(specColors, { fastStatic: true, length: specColors.length, count, result });
    return result;
  }
  const fp = instanceColorFp(specColors);
  if (hit && hit.count === count && hit.fp === fp) return hit.result;
  const result = createProductionInstanceColors(specColors.slice(0, count), count);
  cache.colors.set(specColors, { fp, count, result });
  return result;
}

function prd01InstanceColors(colors: readonly AuraColor[] | undefined, count: number, cache: RenderInputCache): Float32Array | undefined {
  if (colors === undefined || cache.modelMatrix === null) return createProductionInstanceColors(colors, count);
  const hit = cache.colors.get(colors);
  if (colors.length > STATIC_INSTANCE_FAST_THRESHOLD || Object.isFrozen(colors)) {
    if (hit && hit.fastStatic && hit.count === count && hit.length === colors.length) return hit.result;
    const result = createProductionInstanceColors(colors, count);
    cache.colors.set(colors, { fastStatic: true, length: colors.length, count, result });
    return result;
  }
  const fp = instanceColorFp(colors);
  if (hit && hit.fp === fp && hit.count === count) return hit.result;
  const result = createProductionInstanceColors(colors, count);
  cache.colors.set(colors, { fp, count, result });
  return result;
}

function prd01ModelInstanceTransforms(transforms: readonly AuraTransformSpec[], node: AuraModelNode, bounds: { readonly min: AuraVec3; readonly max: AuraVec3 }, time: number): Float32Array {
  // Model placement can change independently of instance-array identity.
  return createProductionModelInstanceTransforms(transforms, node, bounds, time);
}

type ParentedRenderTransform = NonNullable<ReturnType<typeof runtimeNodeParentedTransform>>;
type RenderableTransformNode = AuraModelNode | AuraPrimitiveNode;

/** Anonymous descendants use a private scene handle and do not gain a public id. */
function renderableRuntimeHandle(node: RenderableTransformNode, runtimeNodes: AuraRuntimeNodeRegistry | undefined): AuraRuntimeNodeHandle | undefined {
  return node.runtime?.id
    ? runtimeNodes?.get(node.runtime.id)
    : runtimeNodeHandleForSceneNode(runtimeNodes, sourceSceneNodeOf(node) ?? node);
}

/** Inspect every pivot before frame caches, animation, materials or resources change. */
export function assertFramePivotSupported(
  node: RenderableTransformNode,
  runtimeNodes: AuraRuntimeNodeRegistry | undefined,
  legacyMatrix: boolean,
  actor?: ProductionRuntimeActorEntry["actor"],
  options?: { readonly awaitingRuntimeParent?: boolean; readonly prospectiveParent?: AuraRuntimeNodeHandle }
): boolean {
  assertValidPivot(node.pivot);
  const staticParent = parentTransformOf(node);
  const handle = renderableRuntimeHandle(node, runtimeNodes);
  const meta = handle ? runtimeNodePivotMetadata(handle) : undefined;
  const prospectiveParent = options?.prospectiveParent;
  const prospectiveMeta = prospectiveParent ? runtimeNodePivotMetadata(prospectiveParent) : undefined;
  const prospectivePivot = prospectiveMeta?.localPivot;
  assertValidPivot(prospectivePivot);
  const localPivot = meta ? meta.localPivot : node.pivot;
  assertValidPivot(localPivot);
  const transforms = meta?.instances ?? node.instances;
  let pivoted = Boolean(meta?.hasPivot || staticParent?.hasPivot || prospectiveMeta?.hasPivot ||
    hasNonzeroPivot(prospectivePivot) || hasNonzeroPivot(localPivot));
  if (transforms && transforms.length > 0) {
    const canMemoPivots = transforms.length > STATIC_INSTANCE_FAST_THRESHOLD || Object.isFrozen(transforms);
    const cachedPivot = canMemoPivots ? validatedInstanceTransformPivots.get(transforms) : undefined;
    if (cachedPivot && cachedPivot.length === transforms.length) {
      pivoted ||= cachedPivot.pivoted;
    } else {
      let transformPivoted = false;
      for (let i = 0; i < transforms.length; i += 1) {
        const pivot = transforms[i]!.pivot;
        assertValidPivot(pivot);
        if (!transformPivoted && hasNonzeroPivot(pivot)) transformPivoted = true;
      }
      if (canMemoPivots) {
        validatedInstanceTransformPivots.set(transforms, { length: transforms.length, pivoted: transformPivoted });
      }
      pivoted ||= transformPivoted;
    }
  }
  if (!pivoted) return false;
  const parented = meta?.isParented ? runtimeNodeParentedTransform(handle!) : undefined;
  const prospectiveTransform = prospectiveMeta?.isParented ? runtimeNodeParentedTransform(prospectiveParent!) : undefined;
  // A node's own pivot composes with its own lookAt in the C-06 model matrix
  // (the pivot point stays fixed while -Z faces the target). The legacy matrix,
  // live parented look-at and pivoted instance batches have no such composition.
  if ((node.lookAt !== undefined && (legacyMatrix || transforms !== undefined)) || parented?.hasLookAt || prospectiveTransform?.hasLookAt ||
      transforms?.some((transform) => transform.lookAt !== undefined)) {
    throw new Error("PIVOT_UNSUPPORTED_LOOK_AT: legacy, live-parented or instanced pivoted render transforms cannot use lookAt.");
  }
  // A synchronous subtree transaction runs before its new runtime handles are
  // installed. Defer only checks that require those handles; acquisition and
  // every frame repeat the complete validation with the actual live parent.
  if (staticParent?.hasPivot && !parented && !options?.awaitingRuntimeParent && node.animation !== undefined) {
    throw new Error("PIVOT_UNSUPPORTED_NESTED_ANIMATION: pivoted static hierarchy animation requires a live parent transform.");
  }
  if (staticParent?.hasPivot && handle && !parented) {
    throw new Error("PIVOT_UNSUPPORTED_RUNTIME_HIERARCHY: pivoted descendants require a live parent transform.");
  }
  if (legacyMatrix && !parented && !staticParent && transforms === undefined && hasNonzeroPivot(localPivot) &&
      (node.quaternion !== undefined || (node.rotationOrder !== undefined && node.rotationOrder !== "ZYX"))) {
    throw new Error("PIVOT_UNSUPPORTED_LEGACY_ROTATION: pivoted legacy nodes require the default Euler rotation.");
  }
  if (node.kind === "primitive") {
    assertPrimitivePivotSupported({ ...node, pivot: localPivot, instances: transforms }, pivoted);
  } else {
    // `instanceLod` is evaluated on the composed (pivot-included) instance roots, so it is pivot-safe.
    if ((node.lod !== undefined && node.lod !== false) || lodMarkerOf(node)) {
      throw new Error("PIVOT_UNSUPPORTED_LOD: pivoted models cannot use distance LOD.");
    }
    if (transforms?.length && actor?.pipeline?.asset?.skins?.length) {
      throw new Error("PIVOT_UNSUPPORTED_SKIN: pivoted skinned model instances cannot be drawn as instances.");
    }
  }
  return true;
}

/** Scope LOD hysteresis to this mounted scene and anchor it to the live group. */
function runtimeLodVisible(
  node: RenderableTransformNode,
  handle: AuraRuntimeNodeHandle | undefined,
  cameraPosition: AuraVec3,
  scope: object
): boolean {
  const marker = lodMarkerOf(node);
  const anchor = marker && handle ? runtimeNodeLodAnchor(handle, marker.root) : undefined;
  return lodLevelVisible(node, cameraPosition, { scope, ...(anchor ?? {}) });
}

/**
 * A mounted handle may expose a world-facing transform for compatibility.
 * Rendering needs its separately retained local transform so the live parent
 * matrix is applied only once. Non-transform state stays on the resolved node.
 */
function withParentedLocalTransform<T extends RenderableTransformNode>(node: T, parented: ParentedRenderTransform): T {
  const local = parented.localNode;
  return {
    ...node,
    position: local.position,
    rotation: local.rotation,
    quaternion: local.quaternion,
    rotationOrder: local.rotationOrder,
    scale: local.scale,
    pivot: local.pivot
  } as T;
}

/** Restore local fields from the retained source, not the flattened world TRS. */
function withStaticLocalTransform<T extends RenderableTransformNode>(node: T, source: AuraSceneNode): T {
  const local = source as AuraTransformSpec;
  return {
    ...node, position: local.position, rotation: local.rotation, quaternion: local.quaternion,
    rotationOrder: local.rotationOrder, scale: local.scale, pivot: local.pivot
  } as T;
}

/**
 * True while a resolved node still carries the flattened (parent-composed) TRS of its scene node, i.e. no runtime write
 * replaced it. Only then is `source local + parentWorld` the same placement as the flattened node.
 */
function sameFlattenedTransform(current: RenderableTransformNode, flattened: RenderableTransformNode): boolean {
  const same = (a: number | readonly number[] | undefined, b: number | readonly number[] | undefined): boolean => {
    if (a === b) return true;
    if (a === undefined || b === undefined) return false;
    if (typeof a === "number" || typeof b === "number") return typeof a === typeof b && a === b;
    return a.length === b.length && a.every((value, index) => value === b[index]);
  };
  return same(current.position, flattened.position) && same(current.rotation, flattened.rotation) &&
    same(current.scale, flattened.scale) && same(current.quaternion, flattened.quaternion);
}

/** Compose the source-local pivoted matrix with its parent exactly once. */
function parentedModelMatrix(
  node: RenderableTransformNode,
  bounds: { readonly min: AuraVec3; readonly max: AuraVec3 },
  normalize: boolean,
  time: number,
  parentWorld: Float32Array
): Float32Array {
  const local = createModelMatrixV2(node, bounds, normalize, time, new Float32Array(16));
  const world = new Float32Array(16);
  multiplyMat4Into(world, parentWorld, local);
  if (!world.every(Number.isFinite)) throw new RangeError("Parented render transform must contain only finite values.");
  return world;
}

/** Reused per node across frames while the instance count is stable (steady-state dense writes allocate nothing). */
const denseModelOutputs = new WeakMap<object, Float32Array>();

/**
 * I-07: dense counterpart of `createProductionModelInstanceTransforms`. A dense matrix is the instance's world T·R·S;
 * the model's normalization/centering ("base placement", the matrix of an identity-transform instance) is applied
 * inside it, so `instance = [parentWorld ·] dense · base`. Same contract as primitive dense writes, where the node size is folded in.
 */
export function denseModelInstanceTransforms(
  key: object,
  dense: Float32Array,
  node: AuraModelNode,
  bounds: { readonly min: AuraVec3; readonly max: AuraVec3 },
  time: number,
  parentWorld?: Float32Array
): Float32Array {
  assertValidPivot(node.pivot);
  const identityNode = { ...node, position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, pivot: undefined, quaternion: undefined, lookAt: undefined, rotationOrder: undefined } as unknown as AuraModelNode;
  const base = createModelMatrix(identityNode, bounds, shouldNormalizeModelNode(node), time);
  const previous = denseModelOutputs.get(key);
  const out = previous !== undefined && previous.length === dense.length ? previous : new Float32Array(dense.length);
  denseModelOutputs.set(key, out);
  for (let o = 0; o < dense.length; o += 16) {
    for (let col = 0; col < 4; col += 1) {
      const b0 = base[col * 4]!, b1 = base[col * 4 + 1]!, b2 = base[col * 4 + 2]!, b3 = base[col * 4 + 3]!;
      for (let row = 0; row < 4; row += 1) {
        // (dense · base)[row, col] = sum_k dense[row, k] · base[k, col]; column-major index = col * 4 + row.
        out[o + col * 4 + row] = dense[o + row]! * b0 + dense[o + 4 + row]! * b1 + dense[o + 8 + row]! * b2 + dense[o + 12 + row]! * b3;
      }
    }
  }
  if (parentWorld !== undefined) {
    for (let o = 0; o < out.length; o += 16) {
      let c0 = 0, c1 = 0, c2 = 0, c3 = 0;
      for (let col = 0; col < 4; col += 1) {
        const m0 = out[o + col * 4]!, m1 = out[o + col * 4 + 1]!, m2 = out[o + col * 4 + 2]!, m3 = out[o + col * 4 + 3]!;
        for (let row = 0; row < 4; row += 1) {
          const v = parentWorld[row]! * m0 + parentWorld[4 + row]! * m1 + parentWorld[8 + row]! * m2 + parentWorld[12 + row]! * m3;
          if (row === 0) c0 = v; else if (row === 1) c1 = v; else if (row === 2) c2 = v; else c3 = v;
        }
        out[o + col * 4] = c0; out[o + col * 4 + 1] = c1; out[o + col * 4 + 2] = c2; out[o + col * 4 + 3] = c3;
      }
    }
  }
  return out;
}

function parentedModelInstanceTransforms(
  transforms: readonly AuraTransformSpec[],
  localNode: AuraModelNode,
  bounds: { readonly min: AuraVec3; readonly max: AuraVec3 },
  time: number,
  parentWorld: Float32Array
): Float32Array {
  const output = new Float32Array(transforms.length * 16);
  for (let index = 0; index < transforms.length; index += 1) {
    const transform = transforms[index]!;
    const instance = {
      ...localNode,
      ...transform,
      // A per-instance Euler rotation overrides the node quaternion just as a
      // per-instance quaternion overrides the node's Euler rotation.
      ...(transform.rotation !== undefined && transform.quaternion === undefined ? { quaternion: undefined } : {})
    } as AuraModelNode;
    output.set(parentedModelMatrix(instance, bounds, shouldNormalizeModelNode(localNode), time, parentWorld), index * 16);
  }
  return output;
}

export function createProductionRuntimeRendererInput(
  snapshot: AuraSceneSnapshot,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  actorEntries: readonly ProductionRuntimeActorEntry[],
  primitiveEntries: readonly ProductionRuntimePrimitiveEntry[],
  time: number,
  runtimeNodes: AuraRuntimeNodeRegistry | undefined,
  runtimeWarnings: Set<string>,
  environmentLighting: EnvironmentLightingOptions,
  collectedLights: readonly CollectedLight[],
  // T4.1 (PRD-15): C-36 degrade handler for the flag-on path. Undefined under
  // flag-off keeps the legacy runtimeWarnings text byte-identical.
  degrade?: (d: Omit<AuraDegradation, "frame">) => void,
  textureResidency?: AppTextureResidency,
  temporalSceneIdentity?: ProductionTemporalSceneIdentity,
  runtimeOwner?: object
): ProductionRendererInput {
  // Standalone callers historically register against the canvas. Mounted apps
  // and workers instead use the same lifetime owner used for registration.
  const owner = runtimeOwner ?? canvas;
  // Building the input only reads node transforms; compose each world matrix once.
  return withPrd01ColorParsing(owner, () => withCompileEvidence(owner, () => withRuntimeWorldMatrixMemo(() => createProductionRuntimeRendererInputOwned(
    owner, snapshot, canvas, actorEntries, primitiveEntries, time, runtimeNodes, runtimeWarnings, environmentLighting, collectedLights, degrade, textureResidency, temporalSceneIdentity
  ))));
}

function createProductionRuntimeRendererInputOwned(
  owner: object,
  snapshot: AuraSceneSnapshot,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  actorEntries: readonly ProductionRuntimeActorEntry[],
  primitiveEntries: readonly ProductionRuntimePrimitiveEntry[],
  time: number,
  runtimeNodes: AuraRuntimeNodeRegistry | undefined,
  runtimeWarnings: Set<string>,
  environmentLighting: EnvironmentLightingOptions,
  collectedLights: readonly CollectedLight[],
  degrade?: (d: Omit<AuraDegradation, "frame">) => void,
  textureResidency?: AppTextureResidency,
  temporalSceneIdentity?: ProductionTemporalSceneIdentity
): ProductionRendererInput {
  let glyphReleases: Map<ProductionRuntimePrimitiveResource, () => void> | undefined;
  try {
  // Validate before mutating frame caches or resolving runtime assets. The
  // compiled and legacy production paths both construct their input here.
  const { projectionMetadata, depthConvention } = resolveProductionCameraDepth(snapshot.camera);
  const cache = ownerCaches.get(owner) ?? legacyCache;
  const legacyMatrixFlag = cache.modelMatrix === null;
  let actorPivotedFlags: readonly boolean[];
  if (actorEntries.length === 0) {
    actorPivotedFlags = EMPTY_BOOLEANS;
  } else {
    const flags = new Array<boolean>(actorEntries.length);
    for (let i = 0; i < actorEntries.length; i += 1) {
      const entry = actorEntries[i]!;
      flags[i] = assertFramePivotSupported(entry.node, runtimeNodes, legacyMatrixFlag, entry.actor);
    }
    actorPivotedFlags = flags;
  }
  let primitivePivotedFlags: readonly boolean[];
  if (primitiveEntries.length === 0) {
    primitivePivotedFlags = EMPTY_BOOLEANS;
  } else {
    const flags = new Array<boolean>(primitiveEntries.length);
    for (let i = 0; i < primitiveEntries.length; i += 1) {
      flags[i] = assertFramePivotSupported(primitiveEntries[i]!.node, runtimeNodes, legacyMatrixFlag);
    }
    primitivePivotedFlags = flags;
  }
  let flatSnapshotNodes: readonly AuraSceneNode[] | undefined;
  const getFlatSnapshotNodes = (): readonly AuraSceneNode[] => (flatSnapshotNodes ??= groups.flatten(snapshot.nodes));
  // A replacement node array marks a new scene revision; no retained output
  // from the prior revision may be handed to the new one.
  if (cache.sceneNodes !== snapshot.nodes) {
    cache.sceneNodes = snapshot.nodes;
    cache.lastFrameTime = undefined;
    cache.transforms = new WeakMap();
    cache.colors = new WeakMap();
    cache.denseOutput = new WeakMap();
    cache.sizedNodes = new WeakMap();
    let hasTemporal = false;
    for (const node of getFlatSnapshotNodes()) {
      if (isRenderableModelNode(node) && createAssetProvenance(node.asset).source === "inline-definition") {
        runtimeWarnings.add(formatSkippedInlineModelWarning(node));
      }
      if (!hasTemporal && node.kind === "effect" && (node.effect === "motion-blur" || (node.effect === "anti-alias" && node.mode === "taa"))) {
        hasTemporal = true;
      }
    }
    cache.temporalRequested = hasTemporal;
  }
  const prd01ModelMatrixCache = cache.modelMatrix;
  // Render sources and quality state are keyed by the canvas object: an HTML canvas on the page, the OffscreenCanvas in a worker.
  const htmlCanvas = canvas as HTMLCanvasElement;
  const compatibility = getRootRenderSource(htmlCanvas, owner);
  const attachedItems: readonly RenderItem[] = compatibility ? [...(compatibility.source.collectRenderItems?.() ?? compatibility.source.renderItems ?? EMPTY_RENDER_ITEMS)] : EMPTY_RENDER_ITEMS;
  const items: RenderItem[] = attachedItems.length > 0 ? [...attachedItems] : [];
  const queryItems = new Map<AuraRuntimeNodeHandle, RenderItem[]>();
  const queryItemsFor = (node: AuraModelNode | AuraPrimitiveNode): RenderItem[] | undefined => {
    const runtimeId = node.runtime?.id;
    const handle = runtimeId ? runtimeNodes?.get(runtimeId) : undefined;
    if (!handle) return undefined;
    let submitted = queryItems.get(handle);
    if (!submitted) queryItems.set(handle, submitted = []);
    return submitted;
  };
  prd01ModelMatrixCache?.beginFrame();
  const cameraAspect = canvas.width / Math.max(1, canvas.height);
  const memoizedCamera = activeFrameCameraMemo
    && activeFrameCameraMemo.snapshot === snapshot
    && activeFrameCameraMemo.time === time
    && activeFrameCameraMemo.runtimeNodes === runtimeNodes
    ? activeFrameCameraMemo.frame
    : undefined;
  const cameraFrame = memoizedCamera ?? resolveCameraFrame(snapshot, snapshot.camera, time, runtimeNodes);
  const cameraMatrices = createCameraMatricesFromFrame(snapshot.camera, cameraFrame, cameraAspect);
  const viewProjectionMatrix = cameraMatrices.viewProjection;
  const cameraPosition = cameraFrame.eye;
  const lodCamera = { projectionMatrix: cameraMatrices.projection, viewMatrix: cameraMatrices.view, viewProjectionMatrix, position: cameraPosition };
  textureResidency?.beginFrame();
  const embeddedLights: CollectedLight[] = [];
  let replaceLights = false;
  for (const [actorIndex, entry] of actorEntries.entries()) {
    // Register before visibility/LOD/empty-instance checks: skipped entries
    // must publish an empty list instead of retaining the preceding frame.
    mixedSplatRoots.delete(entry.actor);
    const actorQueryItems = queryItemsFor(entry.node);
    const actorHandle = renderableRuntimeHandle(entry.node, runtimeNodes);
    if (actorHandle && !runtimeNodeEffectiveVisibility(actorHandle)) continue;
    let currentState = resolveProductionActorRuntimeState(entry, runtimeNodes);
    let currentNode = currentState.node;
    let parentedActor = actorHandle ? runtimeNodeParentedTransform(actorHandle) : undefined;
    const staticActorParent = parentTransformOf(entry.node);
    let actorPivoted = actorPivotedFlags[actorIndex]!;
    // threejs-parity L7/SG-11: `groups.lod` — deselected levels skip this frame.
    if (currentNode.visible === false || (parentedActor && actorHandle && !runtimeNodeEffectiveVisibility(actorHandle)) || !runtimeLodVisible(currentNode, actorHandle, cameraPosition, runtimeNodes ?? canvas)) continue;
    if (currentNode.instances !== undefined && currentNode.instances.length === 0) {
      runtimeWarnings.add(`INSTANCES_EMPTY: instances.model "${currentNode.name ?? currentNode.asset.id}" has no instances this frame; nothing is drawn.`);
      continue;
    }
    const actorMatrix = (): Float32Array => {
      parentedActor = actorHandle ? runtimeNodeParentedTransform(actorHandle) : undefined;
      const actorBounds = productionActorModelBounds(currentNode.asset, entry.actor);
      const actorNormalize = shouldNormalizeModelNode(currentNode);
      if (parentedActor) {
        return parentedModelMatrix(withParentedLocalTransform(currentNode, parentedActor), actorBounds, actorNormalize, time, parentedActor.parentWorldMatrix);
      }
      if (staticActorParent && actorPivoted) {
        return parentedModelMatrix(withStaticLocalTransform(currentNode, staticActorParent.source), actorBounds, actorNormalize, time, staticActorParent.parentWorldMatrix);
      }
      if (currentNode.instances && actorPivoted) {
        return createModelMatrixV2(currentNode, actorBounds, actorNormalize, time, new Float32Array(16));
      }
      const raw = prd01ModelMatrixCache?.modelMatrix(currentNode, actorBounds, actorNormalize, time) ?? createModelMatrix(currentNode, actorBounds, actorNormalize, time);
      const out = new Float32Array(16);
      for (let i = 0; i < 16; i += 1) out[i] = raw[i]!;
      return out;
    };
    let modelMatrix = actorMatrix();
    // T3.7 — spec-level root motion on a node without a runtime handle folds its
    // accumulated offset/yaw into the model matrix (no-op when unset).
    if (entry.rootMotionYaw || entry.rootMotionOffset) {
      applySpecRootMotionTransform(entry, modelMatrix as unknown as number[]);
    }
    // The foot-planting post-pass solves in the same world space this matrix draws into;
    // refresh its matrix before the clip plays so the solve uses this frame, not the last.
    applyProductionActorFootPlanting(entry, currentState.animationBinding, modelMatrix as unknown as readonly number[], runtimeWarnings, degrade);
    if (currentState.animationPose) {
      // Overlay poses evaluate the clip first and write their bones on top, so
      // omitted bones keep the clip's motion (route pose after clip evaluation
      // — the structural fix for poses being overwritten by later clip eval).
      const overlay = currentState.animationPose.mode === "overlay";
      if (overlay) {
        applyProductionActorAnimation(entry, currentNode, currentState.animationBinding, time, runtimeWarnings, modelMatrix as unknown as readonly number[], () => {
          currentState = resolveProductionActorRuntimeState(entry, runtimeNodes);
          currentNode = currentState.node;
          actorPivoted = assertFramePivotSupported(entry.node, runtimeNodes, cache.modelMatrix === null, entry.actor);
          modelMatrix = actorMatrix();
          if (entry.rootMotionYaw || entry.rootMotionOffset) applySpecRootMotionTransform(entry, modelMatrix as unknown as number[]);
          applyProductionActorFootPlanting(entry, currentState.animationBinding, modelMatrix as unknown as readonly number[], runtimeWarnings, degrade);
        }, runtimeNodes);
      }
      try {
        entry.actor.applyRetargetedPose(currentState.animationPose, currentState.animationPoseTime ?? time);
        if (!overlay) entry.rootMotionCursors = undefined;
      } catch (error) {
        if (degrade) degrade({ code: "pose-apply-failed", nodeId: entry.actor.id, message: `Typed GLB actor "${entry.actor.id}" failed to apply bound pose: ${productionRenderErrorMessage(error)}`, cause: error });
        else runtimeWarnings.add(`Typed GLB actor "${entry.actor.id}" failed to apply bound pose: ${productionRenderErrorMessage(error)}`);
      }
    } else applyProductionActorAnimation(entry, currentNode, currentState.animationBinding, time, runtimeWarnings, modelMatrix as unknown as readonly number[], () => {
      currentState = resolveProductionActorRuntimeState(entry, runtimeNodes);
      currentNode = currentState.node;
      actorPivoted = assertFramePivotSupported(entry.node, runtimeNodes, cache.modelMatrix === null, entry.actor);
      modelMatrix = actorMatrix();
      if (entry.rootMotionYaw || entry.rootMotionOffset) applySpecRootMotionTransform(entry, modelMatrix as unknown as number[]);
      applyProductionActorFootPlanting(entry, currentState.animationBinding, modelMatrix as unknown as readonly number[], runtimeWarnings, degrade);
    }, runtimeNodes);
    // Bone attachments resolve against the just-applied pose: current-frame
    // bone world matrices, before this or any later entry collects render items.
    resolveActorBoneAttachments(entry.actor.id, modelMatrix, runtimeNodes, entry.actor);
    // helpers.skeletonOf reads the same final pose (compiler/liveLines.ts); free when nothing listens.
    publishActorPose(runtimeNodes, entry.actor, modelMatrix as unknown as readonly number[]);
    applyProductionActorMorphTargets(entry, currentState.morphTargets, runtimeWarnings, degrade);
    // Wrinkle detail (E1 face-rig demo): resolve morph weights through the model's hook.
    // Absent hook (or empty weights) resolves to 0 = today's rendering exactly.
    const wrinkleStrength = currentNode.wrinkle
      ? resolveWrinkleMapStrength(currentState.morphTargets ?? {}, currentNode.wrinkle)
      : undefined;
    const actorItems = entry.actor.collectRenderItems({
      modelMatrix,
      lodCamera,
      ...(wrinkleStrength === undefined ? {} : { wrinkleStrength })
    });
    // P2 (muse3jsparity-PRD): model instances attach exactly like primitive
    // nodes. Skinned actors cannot instance (D1 matrix) — warn once and draw
    // single instead of silently dropping copies.
    const modelInstances = currentNode.instances;
    // I-07: dense matrices written by `handle.setInstanceMatrices` on an `instances.model` node.
    const denseModelMatrices = modelInstances && modelInstances.length > 0 ? currentState.denseInstanceMatrices : undefined;
    if (denseModelMatrices !== undefined && denseModelMatrices.length === 0) {
      runtimeWarnings.add(`INSTANCES_EMPTY: instances.model "${currentNode.name ?? currentNode.asset.id}" has no instances this frame; nothing is drawn.`);
      continue;
    }
    let modelInstanceAttach: { readonly instanceTransforms?: Float32Array; readonly instanceColors?: Float32Array } = {};
    if (modelInstances && modelInstances.length > 0) {
      if (actorItems.some((item) => item.skinning)) {
        warnOnInstancingFallback({
          material: currentNode.name ?? currentNode.asset.id,
          requestedInstances: modelInstances.length,
          drawnBatches: Math.max(1, actorItems.length),
          reason: "skinned-palette-overflow-cpu-fallback",
          // GU47 E-H handoff: point authors at the supported skinned-crowd path.
          onWarning: (message) => runtimeWarnings.add(`${message} ${SKINNED_CROWD_HINT}`)
        });
      } else {
        const instanceBounds = productionActorModelBounds(currentNode.asset, entry.actor);
        // An instance's own TRS overrides the node's (`{ ...node, ...instance }`), and the flattened node carries its
        // ancestors only inside that TRS, so a static (non-runtime) parent group was dropped and the batch drew at the
        // world origin (wind-swayed Idol trees / banners stacked at the arena centre). Compose the parent explicitly
        // whenever the node still holds its flattened transform; a top-level node has no static parent and is unchanged.
        const staticInstanceParent = staticActorParent && (actorPivoted || sameFlattenedTransform(currentNode, entry.node))
          ? staticActorParent : undefined;
        modelInstanceAttach = {
          instanceTransforms: denseModelMatrices
            ? denseModelInstanceTransforms(entry.node, denseModelMatrices, currentNode, instanceBounds, time,
                parentedActor ? parentedActor.parentWorldMatrix : staticActorParent && actorPivoted ? staticActorParent.parentWorldMatrix : undefined)
            : parentedActor
            ? parentedModelInstanceTransforms(modelInstances, withParentedLocalTransform(currentNode, parentedActor), instanceBounds, time, parentedActor.parentWorldMatrix)
            : staticInstanceParent
              ? parentedModelInstanceTransforms(modelInstances, withStaticLocalTransform(currentNode, staticInstanceParent.source), instanceBounds, time, staticInstanceParent.parentWorldMatrix)
              : prd01ModelInstanceTransforms(modelInstances, currentNode, instanceBounds, time),
          ...(denseModelMatrices && currentState.denseInstanceRgba && currentState.denseInstanceRgba.length === (denseModelMatrices.length / 16) * 4
            ? { instanceColors: currentState.denseInstanceRgba }
            : currentNode.instanceColors && !denseModelMatrices
              ? { instanceColors: prd01InstanceColors(currentNode.instanceColors, modelInstances.length, cache) }
              : {})
        };
        // GU47 E-D: what the instance colours multiply (`instances.model({ instanceColorTarget })`).
        for (const item of actorItems) {
          const itemMaterial = item.material;
          if (itemMaterial) setMaterialInstanceColorTarget("baseMaterial" in itemMaterial ? itemMaterial.baseMaterial : itemMaterial, currentNode.instanceColorTarget);
        }
      }
    }
    if (entry.actor.pipeline?.asset?.gaussianSplats?.length) mixedSplatRoots.set(entry.actor, modelInstanceAttach.instanceTransforms ?? modelMatrix);
    const policy = currentNode.embeddedLights;
    if (policy) {
      const imported = collectEmbeddedModelLights(entry.actor, modelMatrix, policy, modelInstanceAttach.instanceTransforms);
      if (imported.length && (policy === "replace" || (typeof policy === "object" && policy.mode === "replace"))) replaceLights = true;
      for (const light of imported) embeddedLights.push(light);
    }
    if (currentNode.instancedModelWarning) runtimeWarnings.add(currentNode.instancedModelWarning);
    // A GLB mesh has its own authored local/world transform. Native instance
    // transforms must apply the complete normalized node placement BEFORE that
    // mesh transform, exactly like an individually mounted actor. The previous
    // base(actorRoot * mesh) * instance(actorRoot) order normalized twice and
    // rotated/scaled the instance translations in the mesh's coordinate system.
    const localActorItems = modelInstanceAttach.instanceTransforms
      ? entry.actor.collectRenderItems({ modelMatrix: identityMat4(), lodCamera, reuseLodSelection: true, ...(wrinkleStrength === undefined ? {} : { wrinkleStrength }) })
      : undefined;

    // The live material rides on the runtime snapshot this frame already took.
    const bloomMaterial = currentState.runtimeMaterial ?? currentNode.material;
    const actorClipping = getMaterialClipping(bloomMaterial);
    const drawState = drawStateOf(entry.node);
    const actorSurfaceOutputs = surfaceOutputs(bloomMaterial);
    const isDepthPreviewMaterial = bloomMaterial?.kind === "depth-preview";
    const nativeMatrices = modelInstanceAttach.instanceTransforms;
    const nativeColors = modelInstanceAttach.instanceColors;
    const bloomWeight = bloomMaterial?.bloom;
    const cubeCameraEnvMap = bloomMaterial?.envMap?.cubeCamera;
    const frustumCulled = modelInstances && actorPivoted ? false : currentNode.frustumCulled;
    // `instances.model` draw options (lod / static / chunkSize / shadowLod / impostor / maxInstancesPerDraw).
    const batchingNeeded = nativeMatrices !== undefined && localActorItems !== undefined && nodeUsesInstancedModelBatching(currentNode);
    const batching = batchingNeeded ? instancedModelBatchingModule() : undefined;
    if (batchingNeeded && !batching) void ensureInstancedModelBatching();
    const batchTemplates: RenderItem[] | undefined = batching ? [] : undefined;
    const batchLocals: ArrayLike<number>[] | undefined = batching ? [] : undefined;
    const submittedActorItems: RenderItem[] = batching ? [] : new Array(actorItems.length);
    for (let itemIndex = 0; itemIndex < actorItems.length; itemIndex += 1) {
      const item = actorItems[itemIndex]!;
      const localItem = localActorItems?.[itemIndex];
      if (nativeMatrices && !localItem) throw new Error("Instanced GLB mesh collection changed within one frame");
      const next: Record<string, unknown> = {
        ...item,
        label: `actor-${actorIndex}:mesh-${itemIndex}:${item.label ?? "mesh"}`,
        castShadow: currentNode.castShadow,
        diagnosticNodeId: currentNode.runtime?.id,
        diagnosticMaterialName: item.material && ("baseMaterial" in item.material ? item.material.baseMaterial : item.material).name,
        receiveShadow: currentNode.receiveShadow,
        ...drawState,
        renderOrder: currentNode.renderOrder,
        frustumCulled,
        layerMask: currentNode.layers,
        userData: currentNode.userData
      };
      if (!(isDepthPreviewMaterial && item.material instanceof PortableShaderMaterial)) {
        Object.assign(next, actorSurfaceOutputs);
      }
      if (actorClipping) next.materialClipping = actorClipping;
      if (bloomWeight !== undefined) next.bloomWeight = bloomWeight;
      if (cubeCameraEnvMap) next.cubeCameraEnvMap = cubeCameraEnvMap;
      if (nativeMatrices) next.instanceTransforms = nativeMatrices;
      if (nativeColors) next.instanceColors = nativeColors;
      if (batchTemplates && batchLocals && localItem) {
        delete next.instanceTransforms;
        delete next.instanceColors;
        next.geometry = localItem.geometry;
        batchTemplates.push(next as unknown as RenderItem);
        batchLocals.push(localItem.modelMatrix ?? identityMat4());
        continue;
      }
      if (nativeMatrices && localItem) {
        next.modelMatrix = identityMat4();
        next.instanceTransforms = composeModelInstanceMatrices(nativeMatrices, localItem.modelMatrix ?? identityMat4());
      }
      const identified = withAdvancedLightingOrigin(next as unknown as RenderItem, currentNode);
      submittedActorItems[itemIndex] = identified;
      items.push(identified);
      actorQueryItems?.push(identified);
    }
    if (batching && batchTemplates && batchLocals && nativeMatrices) {
      const expanded = batching.expandInstancedModelBatch(entry.actor, {
        name: currentNode.name ?? currentNode.runtime?.id ?? currentNode.asset.id,
        actor: entry.actor,
        lod: currentNode.instanceLod,
        spec: currentNode.instanceBatching ?? {},
        roots: nativeMatrices,
        ...(nativeColors instanceof Float32Array ? { colors: nativeColors } : nativeColors ? { colors: Float32Array.from(nativeColors) } : {}),
        templates: batchTemplates,
        locals: batchLocals,
        cameraPosition,
        viewProjection: viewProjectionMatrix,
        lights: collectedLights,
        environment: environmentLighting,
        forceInstanced: (currentNode as { readonly instanceWind?: unknown }).instanceWind !== undefined,
        warn: (message) => runtimeWarnings.add(message)
      });
      for (const item of expanded) {
        const identified = withAdvancedLightingOrigin(item, currentNode);
        submittedActorItems.push(identified);
        items.push(identified);
        actorQueryItems?.push(identified);
      }
    }
    textureResidency?.observeActor(entry.actor, submittedActorItems, cameraPosition);
    // Evidence follows the exact submitted instances and model matrices.
    attachProductionActorEvidence(currentNode, entry.actor, submittedActorItems, runtimeNodes);
  }
  textureResidency?.endFrame();
  // G1 SDF occlusion test, built once per frame only when SDF quads exist
  // (same cost argument as WS-2.7: one bbox per node, negligible beside render).
  let hasSdfEntries = false;
  for (let i = 0; i < primitiveEntries.length && !hasSdfEntries; i += 1) {
    const resources = primitiveEntries[i]!.resources;
    for (let j = 0; j < resources.length; j += 1) {
      if (resources[j]!.sdfText !== null) { hasSdfEntries = true; break; }
    }
  }
  const sdfOcclusionTest = hasSdfEntries
    ? createSceneLabelOcclusionTest(snapshot, cameraPosition, runtimeNodes)
    : undefined;
  // effects.meshPaint overlays: anchor model matrices drawn this frame, and overlay items to re-place after the loop.
  const paintAnchorMatrices = new Map<string, Float32Array>();
  const paintAnchorPresent = new Set<string>();
  let paintOverlays: { readonly index: number; readonly item: RenderItem; readonly node: AuraPrimitiveNode; readonly follow: MeshPaintFollowSpec; readonly query: RenderItem[] | undefined }[] | undefined;
  const anyPaintOverlay = primitiveEntries.some((entry) => meshPaintFollowOf(entry.node) !== undefined);
  const paintKeysOf = (node: AuraPrimitiveNode): readonly string[] => {
    const source = sourceSceneNodeOf(node);
    const keys = [...meshPaintAnchorKeys(node, node.runtime?.id)];
    if (source && source !== node) for (const key of meshPaintAnchorKeys(source, undefined)) if (!keys.includes(key)) keys.push(key);
    return keys;
  };
  if (anyPaintOverlay) for (const entry of primitiveEntries) for (const key of paintKeysOf(entry.node)) paintAnchorPresent.add(key);
  for (const [primitiveIndex, entry] of primitiveEntries.entries()) {
    const primitiveQueryItems = queryItemsFor(entry.node);
    const primitiveHandle = renderableRuntimeHandle(entry.node, runtimeNodes);
    if (primitiveHandle && !runtimeNodeEffectiveVisibility(primitiveHandle)) continue;
    const currentState = resolveProductionPrimitiveRuntimeState(entry, runtimeNodes);
    const parentedPrimitive = primitiveHandle ? runtimeNodeParentedTransform(primitiveHandle) : undefined;
    const staticPrimitiveParent = parentTransformOf(entry.node);
    const primitivePivoted = primitivePivotedFlags[primitiveIndex]!;
    // threejs-parity L7/SG-11: `groups.lod` — deselected levels skip this frame.
    if (!currentState.visible || !runtimeLodVisible(currentState.node, primitiveHandle, cameraPosition, runtimeNodes ?? canvas)) continue;
    const denseMatrices = currentState.node.instances !== undefined ? denseInstanceMatrices(currentState.node) : undefined;
    if (currentState.node.instances !== undefined && (currentState.node.instances.length === 0 || denseMatrices?.length === 0)) {
      runtimeWarnings.add(`INSTANCES_EMPTY: instances.${currentState.node.primitive} "${currentState.node.name ?? "unnamed"}" has no instances this frame; nothing is drawn.`);
      continue;
    }
    // Keep the resolved node identity for material-revision bookkeeping while
    // measuring LOD in the live world frame rather than its local position.
    const nodePosition: AuraVec3 = currentState.node.position ?? [0, 0, 0];
    const worldPosition: AuraVec3 = parentedPrimitive
      ? [parentedPrimitive.worldMatrix[12]!, parentedPrimitive.worldMatrix[13]!, parentedPrimitive.worldMatrix[14]!]
      : nodePosition;
    const lodPosition: AuraVec3 = parentedPrimitive
      ? [cameraPosition[0] - worldPosition[0] + nodePosition[0], cameraPosition[1] - worldPosition[1] + nodePosition[1], cameraPosition[2] - worldPosition[2] + nodePosition[2]]
      : cameraPosition;
    const resource = selectProductionPrimitiveResource(entry, currentState.node, lodPosition, (htmlCanvas ? getRootPerformanceQuality(htmlCanvas)?.lodBias : undefined) ?? 1);
    if (resource.sdfText && !glyphReleases?.has(resource) && isBuiltinGlyphResource(resource)) {
      const release = retainBuiltinGlyphResource(resource);
      if (!release) throw new Error("Built-in glyph resource was retired during frame construction");
      (glyphReleases ??= new Map()).set(resource, release);
    }
    if (resource.sdfText && resource.texturedMaterial) {
      // G1 per-frame SDF opacity: LOD fade from the live camera distance
      // times the scene occlusion policy, written to the quad material.
      // Occlusion "hide" skips submission (no pixels, no backing claim).
      const position = worldPosition;
      const distance = Math.hypot(
        cameraPosition[0] - position[0], cameraPosition[1] - position[1], cameraPosition[2] - position[2]);
      const frame = resolveSdfTextFrameOpacity({
        distance,
        ...(resource.sdfText.lodFadeNear === undefined ? {} : { lodFadeNear: resource.sdfText.lodFadeNear }),
        ...(resource.sdfText.lodFadeFar === undefined ? {} : { lodFadeFar: resource.sdfText.lodFadeFar }),
        occluded: sdfOcclusionTest?.(position) ?? false,
        occlusionPolicy: resource.sdfText.occlusionPolicy
      });
      applySdfTextFrameAppearance(resource, currentState.node, frame.opacity);
      resource.sdfText.lastVisible = frame.visible;
      resource.sdfText.lastSubmitted = frame.visible;
      if (!frame.visible) continue;
    }
    const drawMaterial = resource.texturedMaterial ?? resource.material;
    const levelMaterial = currentState.node.lod?.levels[entry.currentLodIndex]?.material ?? currentState.node.material;
    const materialClipping = getMaterialClipping(levelMaterial);
    // GU47 E-D: the spec's `rim` and the node's `instanceColorTarget` reach the material this draw uses (writes on change only).
    applyNodeMaterialExtras(drawMaterial, currentState.node.material, currentState.node.instanceColorTarget);
    applyMaterialShadingFlags(drawMaterial, levelMaterial); // r187 parity (s04): flatShading
    refreshTextureSlots(drawMaterial);
    applyMaterialStandardSlots(drawMaterial, levelMaterial); // r187 parity (s08): displacementMap, alphaMap, lightMap
    const authoredMorphs = resource.geometry.morphTargets;
    const runtimeId = currentState.node.runtime?.id;
    const runtimeMorphs = authoredMorphs?.length && runtimeId ? runtimeNodes?.get(runtimeId)?.morphTargets() : undefined;
    const morphWeights = authoredMorphs && runtimeMorphs
      ? authoredMorphs.map((target, index) => {
          const name = target.name ?? String(index);
          return Object.hasOwn(runtimeMorphs, name) ? runtimeMorphs[name]! : 0;
        })
      : undefined;
    if (authoredMorphs && morphWeights) {
      const format = resource.geometry.vertexBuffer.format;
      if (!format.hasAttribute("normal") && authoredMorphs.some((target, index) => target.normals !== undefined && morphWeights[index] !== 0)) {
        throw new Error("MORPH_NORMAL_BASE_REQUIRED: active normal morphs require a base normal attribute.");
      }
      if (!format.hasAttribute("tangent") && authoredMorphs.some((target, index) => target.tangents !== undefined && morphWeights[index] !== 0)) {
        throw new Error("MORPH_TANGENT_BASE_REQUIRED: active tangent morphs require a base tangent attribute.");
      }
    }
    const submittedItem: RenderItem = {
      geometry: resource.geometry,
      diagnosticNodeId: runtimeId,
      temporalObjectKey: primitiveTemporalKey(entry, resource.geometry),
      ...(resource.shadowGeometry ? { shadowGeometry: resource.shadowGeometry } : {}),
      ...(authoredMorphs && morphWeights?.some((weight) => weight !== 0)
        ? { morphTargets: primitiveRenderMorphTargets(authoredMorphs, resource.geometry.vertexBuffer.vertexCount), morphWeights }
        : {}),
      material: drawMaterial,
      ...drawStateOf(entry.node),
      ...(drawMaterial instanceof DepthPreviewMaterial ? {} : surfaceOutputs(levelMaterial)),
      ...(materialClipping ? { materialClipping } : {}),
      ...((currentState.node.lod ? resource.materialSpec : currentState.node.material)?.bloom === undefined ? {} : {
        bloomWeight: (currentState.node.lod ? resource.materialSpec : currentState.node.material)!.bloom
      }),
      modelMatrix: parentedPrimitive
        ? parentedModelMatrix(instancedPrimitiveModelNode(withParentedLocalTransform(currentState.node, parentedPrimitive), cache), resource.bounds, false, time, parentedPrimitive.parentWorldMatrix)
        : staticPrimitiveParent && primitivePivoted
          ? parentedModelMatrix(instancedPrimitiveModelNode(withStaticLocalTransform(currentState.node, staticPrimitiveParent.source), cache), resource.bounds, false, time, staticPrimitiveParent.parentWorldMatrix)
          : currentState.node.instances && primitivePivoted
            ? createModelMatrixV2(instancedPrimitiveModelNode(currentState.node, cache), resource.bounds, false, time, new Float32Array(16))
            : prd01ModelMatrixCache?.modelMatrix(instancedPrimitiveModelNode(currentState.node, cache), resource.bounds, false, time) ?? createModelMatrix(instancedPrimitiveModelNode(currentState.node, cache), resource.bounds, false, time),
      label: `primitive-${primitiveIndex}:${resource.name}:${currentState.node.name ?? currentState.node.primitive}`,
      castShadow: currentState.node.castShadow,
      // S5-WP19-04: the actor path always forwarded receiveShadow; primitives dropped it.
      receiveShadow: currentState.node.receiveShadow,
      includeInAutoFrame: false,
      // threejs-parity L7/SG-09: spec parity fields ride the item so layer
      // gating, frustumCulled=false, and renderOrder sorting reach the draw.
      renderOrder: currentState.node.renderOrder,
      frustumCulled: currentState.node.instances && primitivePivoted ? false : currentState.node.frustumCulled,
      layerMask: currentState.node.layers,
      userData: currentState.node.userData,
      // L7/SC-01: `material.*({ envMap: { cubeCamera } })` → environmentCube.
      ...(currentState.node.material?.envMap?.cubeCamera
        ? { cubeCameraEnvMap: currentState.node.material.envMap.cubeCamera }
        : {}),
      ...(currentState.node.instanceAttributes ? { instanceAttributes: currentState.node.instanceAttributes } : {}),
      // Physics FX on WebGPU: GPU-resident vertex / instance buffers the solver wrote this frame (RenderItem.gpuStreams).
      ...primitiveGpuStreams(primitiveHandle),
      ...(denseMatrices && currentState.node.instances
        ? (() => {
            const dense = prd01DenseInstanceColors(currentState.node, denseMatrices.length / 16, cache);
            return { instanceTransforms: prd01DenseInstanceTransforms(denseMatrices, currentState.node, cache, primitiveHandle?.version), ...(dense ? { instanceColors: dense } : {}) };
          })()
        : currentState.node.instances ? (() => {
            const instanceTransforms = prd01InstanceTransforms(currentState.node.instances, currentState.node, cache);
            const staticBatch = staticInstanceBatchFor(instanceTransforms);
            const instanceColors = (
              staticBatch &&
              !staticBatch.disposed &&
              currentState.node.instanceColors &&
              staticBatch.colors &&
              staticBatch.colors.length === currentState.node.instances.length * 4
            )
              ? staticBatch.colors
              : prd01InstanceColors(currentState.node.instanceColors, currentState.node.instances.length, cache);
            return { instanceTransforms, instanceColors };
          })() : {})
    };
    const identifiedItem = withAdvancedLightingOrigin(submittedItem, currentState.node);
    if (anyPaintOverlay) {
      const follow = meshPaintFollowOf(entry.node);
      if (follow) (paintOverlays ??= []).push({ index: items.length, item: identifiedItem, node: currentState.node, follow, query: primitiveQueryItems });
      else if (submittedItem.modelMatrix) for (const key of paintKeysOf(entry.node)) if (!paintAnchorMatrices.has(key)) paintAnchorMatrices.set(key, submittedItem.modelMatrix as Float32Array);
    }
    items.push(identifiedItem);
    primitiveQueryItems?.push(identifiedItem);
  }
  if (paintOverlays) {
    // Overlay world = anchor world (this frame) · inverse(anchor paint-space base) · overlay's own matrix, so the paint
    // follows the target's full transform (rotation, scale, parents, animation). An anchor that is in the scene but not
    // drawn this frame (hidden, LOD-culled) hides its overlay too; an anchor that is not in the scene leaves the overlay
    // at its authored placement.
    const drop = new Set<number>();
    for (const overlay of paintOverlays) {
      const keys = [overlay.follow.anchorKey, ...(overlay.follow.anchorRuntimeId ? [`rt:${overlay.follow.anchorRuntimeId}`] : [])];
      const key = keys.find((k) => paintAnchorMatrices.has(k));
      if (!key) {
        if (keys.some((k) => paintAnchorPresent.has(k))) drop.add(overlay.index);
        continue;
      }
      const own = overlay.item.modelMatrix ?? identityMat4();
      const placed = withAdvancedLightingOrigin({ ...overlay.item, modelMatrix: meshPaintOverlayMatrix(paintAnchorMatrices.get(key)!, overlay.follow.inverseBase, own) }, overlay.node);
      items[overlay.index] = placed;
      const q = overlay.query?.indexOf(overlay.item) ?? -1;
      if (q >= 0) overlay.query![q] = placed;
    }
    if (drop.size > 0) {
      const dropped = new Set([...drop].map((index) => items[index]!));
      for (let i = items.length - 1; i >= 0; i -= 1) if (drop.has(i)) items.splice(i, 1);
      for (const list of queryItems.values()) for (let i = list.length - 1; i >= 0; i -= 1) if (dropped.has(list[i]!)) list.splice(i, 1);
    }
  }
  const postFlagOn = authoredPostContextFor(canvas)?.flags.post === true;
  const directPath = isDirectRenderPath(canvas);
  const temporalRequested = (cache.temporalRequested ?? false) || (!directPath && visualDefaultsFor(canvas)?.antiAlias === "taa");
  let unsupportedTemporalChecked = false;
  let unsupportedTemporalValue: RenderItem | undefined;
  const getUnsupportedTemporal = (): RenderItem | undefined => {
    if (unsupportedTemporalChecked) return unsupportedTemporalValue;
    unsupportedTemporalChecked = true;
    // Flag on, the renderer owns object motion (ObjectMotionPass): rigid, instanced, skinned, morphed and batched
    // draws reproject their previous pose, and transparent, line and point draws mark reactive coverage, so every
    // item is supported. Only the legacy camera-velocity history needs opaque rigid triangles.
    if (postFlagOn) return undefined;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      const base = item.material && "baseMaterial" in item.material ? item.material.baseMaterial : item.material;
      if (item.skinning || item.morphTargets?.length || item.instanceTransforms?.length ||
        item.geometry.topology !== "triangles" || base?.renderState.blend) {
        unsupportedTemporalValue = item;
        break;
      }
    }
    return unsupportedTemporalValue;
  };
  if (runtimeWarnings.size > 0) {
    for (const warning of runtimeWarnings) if (warning.startsWith("TEMPORAL_UNSUPPORTED_GEOMETRY:")) runtimeWarnings.delete(warning);
  }
  if (temporalRequested) {
    const unsupportedTemporal = getUnsupportedTemporal();
    if (unsupportedTemporal) runtimeWarnings.add(`TEMPORAL_UNSUPPORTED_GEOMETRY: ${unsupportedTemporal.label}; requires supported opaque triangle motion`);
  }
  // PRD-03 Phase 4: under flag-on a compatibility-injected postprocess chain is
  // a legacy catalog — warn and drop it; the v2 builder is the single chain.
  const injectedPostprocess = compatibility?.source.postprocess;
  if (injectedPostprocess && postFlagOn) {
    runtimeWarnings.add("POST_LEGACY_POSTPROCESS: compatibility source.postprocess dropped on the v2 post chain (POST_POSTPROCESSES_MIGRATED)");
  }
  const frameLights = composeEmbeddedLights(
    collectedLights,
    embeddedLights,
    compatibility?.source.collectedLights ? [...compatibility.source.collectedLights] : EMPTY_COLLECTED_LIGHTS,
    replaceLights
  );
  const buildPostprocess = () => {
    const prevTime = cache.lastFrameTime;
    // A second build at the same timestamp (a re-render without a clock advance) has no elapsed time; the temporal
    // history rejects a zero frame time as TEMPORAL_INVALID_INPUT and the frame went terminal. Use the nominal frame.
    // `time` is in milliseconds, the temporal frame time in seconds (motion blur scales its shutter by it).
    const elapsed = prevTime === undefined ? 0 : (time - prevTime) / 1000;
    const frameTime = elapsed > 0 ? Math.min(1, elapsed) : 1 / 60;
    cache.lastFrameTime = time;
    return createProductionRuntimePostprocess(snapshot, frameLights, canvas.width, canvas.height, !getUnsupportedTemporal(), {
      canvas, frameTime, ...(temporalSceneIdentity ? { temporalSceneIdentity } : {})
    });
  };
  // Direct path (quality "auto", no authored post/HDR/transmission): no postprocess object at all, so the
  // renderer draws straight into the canvas instead of an HDR target plus a tone-mapping present pass.
  let builtPostprocess = directPath ? undefined : (postFlagOn ? undefined : injectedPostprocess) ?? buildPostprocess();
  // Non-primitive/model producers do not carry this signal through the
  // production bridge. Preserve their request even on the legacy post route,
  // including live material updates, so the renderer reports its fallback.
  // Only bloom frames look, and only nodes that author a material are read
  // (a live snapshot per runtime node per frame would cost every scene).
  const bloomFrame = typeof builtPostprocess === "object" && builtPostprocess !== null && Boolean(builtPostprocess.bloom);
  const unknownBloomSource = bloomFrame && getFlatSnapshotNodes().some((node) => {
    if (node.kind === "primitive" || node.kind === "model" || !("material" in node)) return false;
    const id = "runtime" in node ? node.runtime?.id : undefined;
    const live = id ? (runtimeNodes?.get(id)?.snapshot() as unknown as { readonly material?: { readonly bloom?: unknown } } | undefined)?.material : undefined;
    const authored = (node as { readonly material?: { readonly bloom?: unknown } }).material;
    const weight = (live ?? authored)?.bloom;
    return typeof weight === "number" && Number.isFinite(weight) && Math.min(2, Math.max(0, weight)) !== 1;
  });
  if (unknownBloomSource && typeof builtPostprocess === "object" && builtPostprocess?.bloom) {
    const markedBloom = {
      ...(typeof builtPostprocess.bloom === "object" ? builtPostprocess.bloom : {}),
      selectiveRequested: true,
      selectiveUnsupportedSource: true
    };
    builtPostprocess = { ...builtPostprocess, bloom: markedBloom };
  }
  const sceneClipping = getSceneClipping(snapshot);
  // Consolidation bakes object transforms and batching coalesces items. Neither
  // can change per-object local clipping coordinates or discard group state.
  const hasClipping = Boolean(sceneClipping || compatibility?.source.globalClipping || compatibility?.source.materialClippingFor ||
    items.some((item) => item.inheritedClipping?.length || item.globalClipping || item.materialClipping));
  const source: RenderSource = {
    ...(compatibility?.source ?? {}),
    collectRenderItems: () => items,
    ...(sceneClipping ? { globalClipping: sceneClipping } : {}),
    ...(snapshot.transparencyMode ? { transparencyMode: snapshot.transparencyMode } : {}),
    cameraPolicy: compatibility?.source.cameraPolicy ?? "require",
    // Flag-on the resolved AA (tier/auto → TAA) decides batching too: TAA jitters and tracks each draw. Motion blur
    // alone lets draws batch, because its velocity pass gives every member of a batch its own motion.
    staticBatching: hasClipping ? false : postFlagOn
      ? (typeof builtPostprocess === "object" && builtPostprocess !== null ? !builtPostprocess.temporal || blursWithoutTaa(builtPostprocess) : true)
      : !temporalRequested,
    ...(hasClipping ? { staticMeshConsolidation: false } : {}),
    frustumCulling: true,
    // Keep the explicit empty list: omitting it would enable the renderer's
    // implicit direct-light rig rather than represent a light-free frame.
    collectedLights: frameLights,
    environmentLighting: compatibility?.source.environmentLighting ?? environmentLighting,
    // The production runtime owns the pixel-backed HDR target and pass chain for
    // routes that request effects. The diagnostics are device-observed, so a
    // compositor failure is reported as fallback rather than claimed as a pass.
    // CCR-03-1: `attach.canvas` keys the submitted record/context stores so a
    // second app's compile never overwrites the first's post diagnostics.
    postprocess: builtPostprocess,
    shadow: { ...createProductionRuntimeShadowOptions(snapshot, frameLights, undefined, visualDefaultsFor(canvas)), ...(embeddedLights.some((light) => light.castsShadow) ? { enabled: true } : {}), ...(htmlCanvas && getRootPerformanceQuality(htmlCanvas) ? { size: getRootPerformanceQuality(htmlCanvas)!.shadowSize } : {}), ...(runtimeShadowUpdateRequest(runtimeNodes) ? { prd02ShadowUpdate: runtimeShadowUpdateRequest(runtimeNodes) } : {}) },
    // The canvas identity denotes the standalone path, whose old ownerless
    // fog binding remains valid. A managed app's private owner never falls
    // back to that global binding.
    environmentFog: compatibility?.source.environmentFog ?? createProductionRuntimeEnvironmentFog(snapshot, frameLights, canvas.width, canvas.height,
      owner === canvas && !prd07FogRuntimeState(owner) ? undefined : owner),
    ...(compatibility?.source.cameraPolicy === "auto-frame" ? {} : { cameraPosition })
  };
  // This list is already built for the authored frame. Only sources without
  // user collectors or additional renderItems receive the private batching
  // association; compatibility sources preserve their old collection path.
  if (!compatibility) Renderer.bindCompilerFrameItems(source, items);
  const cameraLike: CameraLike = { viewProjectionMatrix, shaderViewMatrix: cameraMatrices.view, shaderProjectionMatrix: cameraMatrices.projection, projectionMetadata, depthConvention, ...(snapshot.camera.layers !== undefined ? { layerMask: snapshot.camera.layers >>> 0 } : {}) };
  // Publish precisely the finalized items put in this frame's source, including
  // composed GLB instance matrices and primitive dense-instance writes.
  for (const handle of ownerQueryHandles.get(owner) ?? []) {
    if (!queryItems.has(handle)) setRuntimeQueryRenderItems(handle, []);
  }
  for (const [handle, submitted] of queryItems) setRuntimeQueryRenderItems(handle, submitted);
  ownerQueryHandles.set(owner, new Set(queryItems.keys()));
  // helpers.boxOf / lightOf / cameraOf sample here, where the frame's transforms and items are final.
  publishFrameCollected(runtimeNodes, (handle) => queryItems.get(handle as AuraRuntimeNodeHandle));
  const result: ProductionRendererInput = {
    source,
    ...(compatibility?.source.cameraPolicy === "auto-frame" ? {} : { camera: cameraLike }),
    metadata: includeRootSourceMetadata(createProductionRuntimeMetadata(actorEntries, primitiveEntries), attachedItems)
  };
  if (compatibility) Object.defineProperty(result, rootRenderSourceFrame, { value: compatibility, enumerable: true });
  if (glyphReleases && glyphReleases.size) {
    builtinGlyphFrames.set(source, { refs: 1, ownerReleased: false, releases: [...glyphReleases.values()] });
  }
  return result;
  } catch (error) {
    const failures: unknown[] = [];
    if (glyphReleases) {
      for (const release of glyphReleases.values()) {
        try { release(); } catch (cleanupError) { failures.push(cleanupError); }
      }
    }
    if (failures.length) throw new AggregateError([error, ...failures], "Frame construction and built-in glyph cleanup failed");
    throw error;
  }
}
