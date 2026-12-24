import { displacementBounds } from "./materials/displacementBounds";
import { identityInstanceAttributes } from "./forward/IdentityInstanceBinding";
import { applyLineNodes, type LineProgram } from "./forward/LineNodes";
import { Material } from "./Material";
import { advanceCasterInputEpoch, casterInputEpoch } from "./renderer/CasterInputEpoch";
import { materialUniformValuesEqual, MaterialInstance } from "./MaterialInstance";
import { isFlatUniformValue } from "./MaterialBinding";
import { flattenPortableDataUniform, reflectsUniformRoot } from "./webgl2/UniformDataFlatten";
import { PortableShaderMaterial, type PortableShaderUniformDescriptor } from "./PortableShaderMaterial";
import { SkinnedLitMaterial } from "./SkinnedLitMaterial";
import { SkinnedUnlitMaterial } from "./SkinnedUnlitMaterial";
import { NormalMappedPBRMaterial } from "./NormalMappedPBRMaterial";
import { UnlitMaterial } from "./UnlitMaterial";
import { PBRMaterial } from "./PBRMaterial";
import { TexturedPBRMaterial } from "./TexturedPBRMaterial";
import { TexturedUnlitMaterial } from "./TexturedUnlitMaterial";
import { InstancedUnlitMaterial } from "./InstancedUnlitMaterial";
import { InstancedPBRMaterial } from "./InstancedPBRMaterial";
import { Geometry } from "./Geometry";
import { IndexBuffer } from "./IndexBuffer";
import { VertexBuffer } from "./VertexBuffer";
import { packedUvSetFromShaderName, vertexFormatHasUvSet } from "./VertexFormat";
import { type DrawCommand, type InstanceVertexAttribute, type NativeStorageBinding, type RecursiveUniformValue, type RenderBuffer, type RenderCommandState, type RenderDevice, RenderDeviceError, type RenderShaderProgram, type UniformValue } from "./RenderDevice";
import { BaseRenderPass, type RenderPassContext } from "./RenderPass";
import { ShaderModule } from "./ShaderModule";
import { reflectShaderSources } from "./ShaderReflection";
import { isTextureBinding, TextureBinding } from "./TextureBinding";
import { applySceneDepthUniforms } from "./forward/sceneDepthBinding";
import { createLeanCoreShaderLibrary, DEFAULT_DEPTH_SHADER_NAME, DEFAULT_INSTANCED_PBR_SHADER_NAME, DEFAULT_INSTANCED_UNLIT_SHADER_NAME, DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME, DEFAULT_PBR_SHADER_NAME, DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME, DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME, DEFAULT_SKINNED_LIT_SHADER_NAME, DEFAULT_SKINNED_UNLIT_EIGHT_INFLUENCE_SHADER_NAME, DEFAULT_SKINNED_UNLIT_SHADER_NAME, DEFAULT_TEXTURED_PBR_SHADER_NAME, DEFAULT_TEXTURED_UNLIT_SHADER_NAME, DEFAULT_UNLIT_SHADER_NAME, type ShaderLibrary } from "./ShaderLibraryCore";
import { applyForwardDrawHooksToDepth, gpuInstanceStream, hasForwardDrawHooks, instancedItemNeedsPerInstanceCullState, normalMatrixFromModel, physicalVertexColorsForGeometry, renderItemHasNegativeHandedness, toMat4Uniform, type RenderItem } from "./ForwardPass";
import type { DepthVariantFeature, ShadowCasterVariantKey } from "./contracts/shadows";
import { casterAlphaHash, prd02DepthProgram, prd02DepthVariantForVertexFormat, PRD02_DEPTH_MAX_INSTANCES, PRD02_DEPTH_SHADER_NAME, registerPrd02DepthShader } from "./shadows/Prd02DepthShaderLibrary";
import { identityMat4, invertMat4, multiplyMat4, type Mat4 } from "@aura3d/scene";
import { InstanceBuffer } from "./resources/InstanceBuffer";
import { staticInstanceBatchFor } from "./renderer/StaticInstanceBatch";
import { resolveGpuStreamBuffer } from "./webgpu/GpuStreams";
import { nativeDrawAccess } from "./webgpu/NativeDrawAccess";
import { RIGID_DRAW_FLOATS, RIGID_DRAW_LAYOUT, type DirectRigidDraw } from "./webgpu/RigidDraws";
import { plainDepth } from "./passes/RigidCameraDepth";
import { resolveDepthDrawState, type DepthConvention } from "./DepthConvention";
import { createClippingBinding, createClippingUniforms, type ClippingBinding, type ClippingGroupInput, type ClippingPass } from "./ClippingPlanes";
import { resolveRenderGeometry, validateSkinningGeometryContract } from "./forward/Deform";
import { applySkinningUniforms } from "./SkinningUniforms";
import { MAX_UNIFORM_SKINNING_JOINTS } from "./ShaderChunks";
import { batchMembersFor, expandLogicalBatchItems, isEngineBatchInstanceItem, isEnginePackedBatchItem } from "./batching/BatchMembers";
import { featuresForGeometry, materialRoutesToGeneratedProgram, withLiveAlphaCutoff } from "./program/MaterialFeatures";
import { withLivePhysicalMapFeatures } from "./materials/PhysicalFeatures";
import { rendererQrFlags } from "./renderer/FrameGraph";
import type { QrFlags } from "./contracts/core";
import { cullInstancesToShadowBox } from "./renderer/InstanceFrustumCull";
import { ALPHA_TO_COVERAGE_FEATURE } from "./webgpu/GeneratedAlphaToCoverage";
import { QUALITY_TIERS } from "./contracts/quality";
import { materialInstanceColorTarget } from "./shaders/chunks/instance_color_target.glsl";
import { shaderFeaturesFor } from "./contracts/program";
import { selectShaderFeatureBits } from "./program/FeatureSelect";
import { qrCoreGeneratorOn, qrMaterialsLobeProgramsOn } from "./renderer/qrSubFlags";
import { ScreenSpaceLineMaterial } from "./ScreenSpaceLineMaterial";
import { createClippedScreenSpaceLineShader, LINE_CLIP_INVERSE_TRANSFORM } from "./forward/ScreenSpaceLineClipping";
import { certifiedDepthLineSource } from "./renderer/TrustedShaderLibrary";
import { assertSpecializedLineDepthClipRange, createSpecializedLineDepthShader } from "./shadows/SpecializedDepthShader";
import { customDepthIsDefaultOpaque, customForwardDiscards, deriveForwardAlphaDepth, logDepthParamsForProjection, resolveCustomAlphaDepth } from "./shadows/CustomAlphaDepth";
import { expandPointQuads, pointQuadDepthProgram, pointQuadGeometry, pointsFromIndexQuads, pointSceneTransforms, skinPoints, type PointQuadDepthVariant } from "./shadows/PointQuadDepth";
import { assertSpecializedClippedDepthItem, clippedLineDepthTransforms, expandClippedSprite, resolveClippingRasterCamera, retainClippedPoints, specializedClippedPrimitive } from "./shadows/SpecializedClippedDepth";

export interface DepthPassOptions {
  readonly casters: readonly RenderItem[];
  readonly shaderLibrary?: ShaderLibrary;
  readonly viewProjectionMatrix?: Float32Array | readonly number[];
  /** The scene camera eye used by the forward material's vertex expressions. */
  readonly cameraPosition?: readonly [number, number, number];
  /** The convention of this pass's own camera (shadow cameras may differ from the view). */
  readonly depthConvention?: DepthConvention;
  /** Scene group, read for every draw so updates require no shader rebuild. */
  readonly globalClipping?: ClippingGroupInput;
  /** Optional per-caster material group; takes precedence over the item group. */
  readonly materialClippingFor?: (item: RenderItem) => ClippingGroupInput | undefined;
  /** Shadow passes apply only groups explicitly opting into shadow clipping. */
  readonly clippingPass?: Extract<ClippingPass, "depth" | "shadow" | "picking">;
  readonly clippingPlaneLimit?: number;
  /** Require each caster draw to be confirmed by the device, or throw. */
  readonly checkedSubmission?: boolean;
  /** Camera-space inputs used only for a logarithmic depth pass. */
  readonly depthViewMatrix?: Float32Array | readonly number[];
  readonly depthRange?: { readonly near: number; readonly far: number };
  /**
   * PRD-02 C-11 (flag A3D_QR_LIGHTING): resolves the depth-variant key per
   * caster; when set, programs compose from the key + `depthVariantFeatures`
   * instead of the fixed lean depth shader. Flag-off callers omit this and the
   * pass is byte-identical to before.
   */
  readonly variantResolver?: (item: RenderItem) => ShadowCasterVariantKey;
  readonly depthVariantFeatures?: readonly DepthVariantFeature[];
  /** Scissor rect (px) applied to every draw — atlas tile rendering. */
  readonly scissor?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /**
   * Frame time for `castShadow` custom-material casters. The renderer supplies
   * the same value to forward and depth passes; standalone passes default to 0.
   */
  readonly timeSeconds?: number;
  /**
   * This pass draws shadow casters: a material's `renderState.shadowCullMode` (three.js `shadowSide`) then replaces
   * its cull mode. Depth prepasses and outline passes leave it unset and keep the material's own faces.
   */
  readonly shadowCasterSide?: boolean;
  /** Present only on a point-light cube face. */
  readonly shadowPoint?: readonly [number, number, number, number];
  readonly cullFixedShadowInstances?: boolean;
}

/** The cull mode `shadowSide` asks for, when `pass` renders shadow casters and the material sets one. */
function shadowCasterCullMode(pass: Pick<DepthPassOptions, "shadowCasterSide">, base: Material | undefined): "none" | "back" | "front" | undefined {
  return pass.shadowCasterSide === true ? base?.renderState.shadowCullMode : undefined;
}

const SHARED_IDENTITY_MAT4: Mat4 = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) as unknown as Mat4;
/** One identity instance: an expanded instance that keeps its colour draws as a single-instance member. */
const SINGLE_IDENTITY_INSTANCE = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** A one-use clipping snapshot bound to one pass, device and active frame. */
export interface PreparedDepthPlan {
  /** Abandon the plan and release its retained transient geometry. Idempotent. */
  dispose(): void;
}

/**
 * GU47 E-D: the depth program of a `material.custom({ castShadow: true })` caster (`customDepthShaderKey` on the engine's
 * custom material: its baked vertex stage with a depth-only fragment, published in the global shader-source registry).
 * Undefined for every other material, which keeps the position-only depth program.
 */
export function customDepthShaderKeyOf(material: RenderItem["material"] | undefined, point = false): string | undefined {
  const base = material instanceof MaterialInstance ? material.baseMaterial : material;
  if (!base || base.disposed) return undefined;
  const caster = base as { readonly customDepthShaderKey?: unknown; readonly customDistanceShaderKey?: unknown };
  const key = (point ? caster.customDistanceShaderKey : undefined) ?? caster.customDepthShaderKey;
  return typeof key === "string" && key.length > 0 ? key : undefined;
}

export class DepthMaterial extends Material {
  constructor() {
    super({
      name: "depth",
      shaderKey: DEFAULT_DEPTH_SHADER_NAME,
      parameters: {
        u_modelViewProjection: identityMatrix()
      },
      requiredAttributes: ["a_position"],
      uniformSchema: [{ name: "u_modelViewProjection", kind: "mat4" }]
    });
  }
}

const DEPTH_INSTANCE_ATTRIBUTE_NAMES = ["a_instanceMatrix0", "a_instanceMatrix1", "a_instanceMatrix2", "a_instanceMatrix3"] as const;

/** Most dense casters kept resident per device; the least recently drawn one is disposed past this. */
export const DEPTH_INSTANCE_BUFFER_CACHE_LIMIT = 64;

/**
 * SI-6: persistent per-caster instance buffers for dense (attribute-mode) depth draws, per device.
 * GLB meshes recompose their transforms into new arrays each frame. Use their stable logical draw
 * identity when present, falling back to the source array for unkeyed draws. This only selects storage:
 * setMatrices and setColors still compare the actual contents on every cascade, including in-place edits.
 * Map order is LRU order (a hit is re-inserted at the end).
 */
type DepthInstanceKey = NonNullable<RenderItem["temporalObjectKey"]>;
type DepthInstanceEntry = { readonly buffer: InstanceBuffer; readonly capacity: number };
const depthInstanceBuffers = new WeakMap<RenderDevice, Map<DepthInstanceKey, { plain?: DepthInstanceEntry; colored?: DepthInstanceEntry }>>();
const validatedGraphSkinning = new WeakMap<RenderItem["geometry"], {
  readonly jointCount: number;
  readonly instanceCount: number;
  readonly vertexCount: number;
  readonly format: object;
  readonly buffers: readonly { readonly buffer: object; readonly revision: number }[];
}>();

export function depthInstanceBufferFor(device: RenderDevice, key: DepthInstanceKey, matrices: Float32Array, colors?: Float32Array): InstanceBuffer {
  let cache = depthInstanceBuffers.get(device);
  if (!cache) {
    cache = new Map();
    depthInstanceBuffers.set(device, cache);
  }
  const count = Math.floor(matrices.length / 16);
  let variants = cache.get(key);
  if (variants) cache.delete(key);
  else variants = {};
  const variant = colors ? "colored" : "plain";
  let entry = variants[variant];
  const bound = entry?.buffer.bind();
  if (!entry || entry.capacity < count || bound?.matrixBuffer.disposed || (colors && bound?.colorBuffer?.disposed)) {
    entry?.buffer.dispose();
    const capacity = Math.max(16, 2 ** Math.ceil(Math.log2(Math.max(1, count))));
    entry = { buffer: new InstanceBuffer(device, capacity, { colors: colors !== undefined }), capacity };
    variants[variant] = entry;
  }
  cache.set(key, variants);
  while (cache.size > DEPTH_INSTANCE_BUFFER_CACHE_LIMIT) {
    const [oldestKey, oldest] = cache.entries().next().value as [DepthInstanceKey, { plain?: DepthInstanceEntry; colored?: DepthInstanceEntry }];
    cache.delete(oldestKey);
    oldest.plain?.buffer.dispose();
    oldest.colored?.buffer.dispose();
  }
  entry.buffer.setMatrices(matrices, count);
  if (colors) entry.buffer.setColors(colors);
  return entry.buffer;
}

/** Test and diagnostics hook: how many dense-caster instance buffers the device keeps resident. */
export function depthInstanceBufferCount(device: RenderDevice): number {
  return depthInstanceBuffers.get(device)?.size ?? 0;
}

function requireCheckedSubmission(device: RenderDevice): NonNullable<RenderDevice["drawChecked"]> {
  const drawChecked = device.drawChecked;
  if (typeof drawChecked !== "function") {
    throw new RenderDeviceError("Checked depth submission is unavailable on this device", "DEPTH_CHECKED_SUBMISSION_UNAVAILABLE");
  }
  return drawChecked;
}

function selectDepthCasterGeometry(source: RenderItem, customKey: string | undefined): RenderItem {
  const alphaCutoff = source.material?.getParameter("u_alphaCutoff");
  const needsSourceGeometry = casterAlphaHash(source) || customKey !== undefined || source.skinning !== undefined
    || source.geometry.vertexBuffer.format.streams.length > 1
    || (typeof alphaCutoff === "number" && alphaCutoff > 0);
  return !needsSourceGeometry && source.shadowGeometry !== undefined && source.drawRange === undefined
    ? { ...source, geometry: source.shadowGeometry } : source;
}

type GraphDepthMaterial = Material & {
  readonly graphMaterial?: boolean;
  readonly graphRequiresWebGPU?: boolean;
  readonly graphStorageBindings?: (pass: "forward" | "depth") => readonly NativeStorageBinding[];
  readonly graphSkinningDepthShaderKeys?: { readonly four: string; readonly eight: string };
  readonly graphSkinningDistanceShaderKeys?: { readonly four: string; readonly eight: string };
  readonly graphSkinningVariant?: (influences: 4 | 8, first: "float" | "uint" | "sint", second: "float" | "uint" | "sint", pass: "forward" | "depth" | "distance") => string | undefined;
};

function graphSkinningDepthKey(source: RenderItem, material: GraphDepthMaterial, inputs: readonly [GraphJointInput, GraphJointInput], point = false): string {
  const influences = source.skinning!.extraInfluences ? 8 : 4;
  const distanceKey = point
    ? (material.graphSkinningVariant?.(influences, inputs[0], inputs[1], "distance")
      ?? (inputs[0] === "float" && inputs[1] === "float"
        ? (influences === 8 ? material.graphSkinningDistanceShaderKeys?.eight : material.graphSkinningDistanceShaderKeys?.four)
        : undefined))
    : undefined;
  const key = distanceKey
    ?? material.graphSkinningVariant?.(influences, inputs[0], inputs[1], "depth")
    ?? (inputs[0] === "float" && inputs[1] === "float"
      ? (influences === 8 ? material.graphSkinningDepthShaderKeys?.eight : material.graphSkinningDepthShaderKeys?.four)
      : undefined);
  if (!key) throw new RenderDeviceError("Graph depth shader does not provide the requested skinning variant", "DEPTH_CUSTOM_SKINNING_UNSUPPORTED", { label: source.label });
  return key;
}

function depthUsesGeometryMatrix(source: RenderItem): boolean {
  const base = source.material instanceof MaterialInstance ? source.material.baseMaterial : source.material;
  return customDepthShaderKeyOf(source.material) === undefined
    || (base instanceof PortableShaderMaterial && (base.graphMaterial || base.pairedClipping) && base.graphSourcesPristine);
}

const depthDegradedWarned = new Set<string>();
/** Distinct labels warned per code before the rest are summarized once (a scene with thousands of casters stays readable). */
const DEPTH_DEGRADED_LABELS_PER_CODE = 16;
const depthDegradedCounts = new Map<string, number>();
/**
 * One console warning per code and caster label (`code: "label" detail`), so every degraded caster is named once. After
 * `DEPTH_DEGRADED_LABELS_PER_CODE` labels for one code a single summary line says further casters are not listed.
 */
function warnDepthDegradedOnce(code: string, label: string | undefined, detail: string): void {
  const name = label ?? "unlabelled item";
  const key = `${code}\u0000${name}`;
  if (depthDegradedWarned.has(key)) return;
  depthDegradedWarned.add(key);
  const count = (depthDegradedCounts.get(code) ?? 0) + 1;
  depthDegradedCounts.set(code, count);
  if (count <= DEPTH_DEGRADED_LABELS_PER_CODE) console.warn(`${code}: "${name}" ${detail}`);
  else if (count === DEPTH_DEGRADED_LABELS_PER_CODE + 1) console.warn(`${code}: more casters degrade the same way; further labels are not listed.`);
}
/**
 * Point casters draw in WebGPU depth and shadow passes as point-list primitives through the ordinary depth program,
 * matching WebGL2: the depth programs never write gl_PointSize, so a GL point caster rasterizes one-pixel points, which
 * is exactly what a WebGPU point list does. Only a clipped point caster (WebGL2 rebuilds it through the specialized
 * clipped-point path, which has no WebGPU twin) is still left out, with one warning outside strict mode instead of
 * failing every frame with WEBGPU_POINT_DEPTH_UNSUPPORTED. Strict keeps the error.
 */
export function skipWebGPUPointDepthCaster(source: RenderItem, device: RenderDevice): boolean {
  if (device.kind !== "webgpu" || isEnginePackedBatchItem(source) || rendererQrFlags(device).on("A3D_QR_STRICT")) return false;
  if (!webgpuPointDepthCaster(source)) return false;
  // A masked point caster with its raster camera draws backend-neutral quads (shadows/PointQuadDepth.ts), clipped or not.
  if (source.geometry.topology === "points" && alphaSpecializedDraw(source, true) === "point") return false;
  const base = source.material instanceof MaterialInstance ? source.material.baseMaterial : source.material;
  const clipped = !!source.inheritedClipping?.length || source.globalClipping != null || source.materialClipping != null
    || (base as (typeof base & { readonly clipping?: unknown }) | undefined)?.clipping != null;
  if (!clipped) return false;
  warnDepthDegradedOnce("WEBGPU_POINT_DEPTH_SKIPPED", source.label, "is a clipped point caster; WebGPU has no clipped point depth program yet, so it is left out of depth and shadow passes.");
  return true;
}

/** The caster itself is points, or its selected shadow proxy is. */
function webgpuPointDepthCaster(source: RenderItem): boolean {
  return source.geometry.topology === "points" || (source.shadowGeometry?.topology === "points"
    && selectDepthCasterGeometry(source, customDepthShaderKeyOf(source.material)).geometry === source.shadowGeometry);
}
/**
 * One frame's masked-depth answers, per caster object. A caster's contract is asked at every call site of every shadow
 * cascade and of the contact depth (prepare, two validations and the draw: four to six times per caster per frame), and
 * one answer for a blended custom material (alpha-hashed since 6.0) costs ~25 us, because it rebuilds the material's
 * program features; on Craterline GP nine such sky and veil casters cost ~1 ms of CPU per frame. Within one device frame
 * no caller code runs between those call sites except caster callbacks, forward draws and custom feature selects, which
 * advance the caster input epoch; an answer is reused for the same caster, input key and coverage mode within one frame
 * and one epoch. Strict-mode refusals are never stored.
 */
interface DepthAlphaMemoEntry {
  readonly frame: object;
  readonly callbackEpoch: number;
  readonly multisample: boolean;
  readonly key: ShadowCasterVariantKey;
  readonly result: ShadowCasterVariantKey;
}
const depthAlphaMemo = new WeakMap<RenderItem, DepthAlphaMemoEntry[]>();

function sameDepthVariantKey(a: ShadowCasterVariantKey, b: ShadowCasterVariantKey): boolean {
  if (a === b) return true;
  if (a.skinning !== b.skinning || a.skinningTexture !== b.skinningTexture || a.morphTargets !== b.morphTargets || a.instanced !== b.instanced
    || a.batched !== b.batched || a.alphaTest !== b.alphaTest || a.alphaHash !== b.alphaHash || a.doubleSided !== b.doubleSided) return false;
  const af = a.features, bf = b.features;
  let count = 0;
  for (const name in af) {
    if (!Object.prototype.hasOwnProperty.call(af, name)) continue;
    if (!Object.prototype.hasOwnProperty.call(bf, name) || af[name] !== bf[name]) return false;
    count += 1;
  }
  for (const name in bf) if (Object.prototype.hasOwnProperty.call(bf, name)) count -= 1;
  return count === 0 && Object.keys(a).length === Object.keys(b).length;
}

/** Select the same base-map and vertex-alpha inputs as the forward material. */
export function depthAlphaVariantForItem(item: RenderItem, key: ShadowCasterVariantKey, device: RenderDevice, multisample = false): ShadowCasterVariantKey {
  if (!key.alphaTest && !key.alphaHash) return key;
  const frame = device.activeFrameToken;
  if (typeof frame !== "object" || frame === null) return depthAlphaVariantUncached(item, key, device, multisample);
  let entries = depthAlphaMemo.get(item);
  if (entries) {
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      if (entry.frame === frame && entry.callbackEpoch === casterInputEpoch() && entry.multisample === multisample && sameDepthVariantKey(entry.key, key)) return entry.result;
    }
    if (entries[0]!.frame !== frame || entries[0]!.callbackEpoch !== casterInputEpoch()) entries = undefined;
  }
  const result = depthAlphaVariantUncached(item, key, device, multisample);
  const entry: DepthAlphaMemoEntry = { frame, callbackEpoch: casterInputEpoch(), multisample, key: { ...key, features: { ...key.features } }, result };
  if (entries && entries.length < 4) entries.push(entry);
  else depthAlphaMemo.set(item, [entry]);
  return result;
}

function depthAlphaVariantUncached(item: RenderItem, key: ShadowCasterVariantKey, device: RenderDevice, multisample: boolean): ShadowCasterVariantKey {
  try {
    return depthAlphaVariantContract(item, key, device, multisample);
  } catch (error) {
    // The masked-depth contract could not reproduce the forward coverage. What remains here is code the depth pass cannot
    // see: a third-party ShaderFeature that rewrites alpha in the forward fragment, a forward program registered outside the
    // known legacy set, and a screen-space line drawn without the raster camera that expanded it. Outside strict mode the
    // caster is drawn as an opaque caster (a conservative, slightly blockier shadow) and the frame still renders.
    if (!(error instanceof DepthAlphaDegrade)) throw error;
    if (rendererQrFlags(device).on("A3D_QR_STRICT")) throw new RenderDeviceError(error.message, error.code, error.details);
    warnDepthDegradedOnce("DEPTH_ALPHA_MASK_DEGRADED", item.label, `is an alpha-tested or alpha-hashed caster whose coverage the shadow/depth pass cannot reproduce (${error.code}: ${error.message}); it casts as an opaque caster.`);
    const features: Record<string, string | number | boolean> = { ...key.features };
    delete features["prd02.depthAlphaMap"];
    delete features["prd02.depthGreenMask"];
    delete features["prd02.depthAlphaVertex"];
    delete features["prd02.depthAlphaMember"];
    delete features["prd02.depthAlphaMapping"];
    delete features["prd02.depthMaskSource"];
    delete features["prd02.depthInstanceAlpha"];
    return { ...key, alphaTest: false, alphaHash: false, features };
  }
}

/** One stable source pair per compiled legacy program text, so the derived depth program is registered once. */
const legacyPairs = new Map<string, import("./ShaderLibraryCore").ShaderSourcePair>();
function legacyPairFor(pair: import("./ShaderLibraryCore").ShaderSourcePair): import("./ShaderLibraryCore").ShaderSourcePair {
  const key = `${pair.name}\u0000${pair.vertex}\u0000${pair.fragment}`;
  let known = legacyPairs.get(key);
  if (!known) { known = pair; legacyPairs.set(key, pair); }
  return known;
}

/**
 * True when a caster's forward draw is a library program (not generated, not a custom/portable material with its own
 * depth program) that the masked depth variant does not model: a program outside `LEGACY_DEPTH_ALPHA_PROGRAMS`, or a
 * variant of one other than the textured PBR family. Such a caster's masked depth is derived from its forward pair.
 */
function legacyForwardDerivedProgram(item: RenderItem, device: RenderDevice): boolean {
  const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  if (!base || customDepthShaderKeyOf(item.material) !== undefined) return false;
  // The matcap alpha-map portable surface has its own masked depth (`prd02.depthGreenMask`).
  if (base instanceof PortableShaderMaterial && isTextureBinding(base.getParameter("u_matcapMap")) && isTextureBinding(base.getParameter("u_alphaMapTexture"))) return false;
  if (depthAlphaPrimitive(item) !== undefined || forwardUsesGeneratedProgram(item, device)) return false;
  return !LEGACY_DEPTH_ALPHA_PROGRAMS.has(base.shaderKey) || (base.shaderVariant !== undefined && base.shaderKey !== DEFAULT_TEXTURED_PBR_SHADER_NAME);
}

/** The item's forward draw uses a generated program (C-02) rather than its legacy library program. */
function forwardUsesGeneratedProgram(item: RenderItem, device: RenderDevice): boolean {
  const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  if (!base || !item.material) return false;
  const context = { flags: rendererQrFlags(device), tier: QUALITY_TIERS.high };
  const route = { core: qrCoreGeneratorOn(context.flags), lobes: qrMaterialsLobeProgramsOn(context.flags) };
  const features = route.lobes && item.material instanceof MaterialInstance
    ? withLivePhysicalMapFeatures(base.programFeatures(context), item.material, context).extensions : undefined;
  return materialRoutesToGeneratedProgram(base, route, context, features);
}

/**
 * Point, billboard-sprite or screen-space-line caster (their forward coverage is not a plain triangle surface). Large
 * WebGL2 points the engine pre-expands into index quads (`u_pointQuad = 1`, four equal positions per point, expanded in
 * the vertex stage by `gl_VertexID`) are points too.
 */
export function depthAlphaPrimitive(item: RenderItem): "point" | "sprite" | "line" | undefined {
  if (item.geometry.topology === "triangles" && item.material?.getParameter("u_pointQuad") === 1) return "point";
  return specializedClippedPrimitive(item, DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME);
}

function maskedCaster(item: RenderItem, shadow: boolean): boolean {
  const cutoff = item.material?.getParameter("u_alphaCutoff");
  return (typeof cutoff === "number" && cutoff > 0) || casterAlphaHash(item, shadow);
}

/**
 * True when an alpha-tested or alpha-hashed point, billboard sprite or screen-space line caster needs the scene raster
 * camera (`RenderItem.clippingRasterCamera`) for its depth and shadow passes to cut its forward footprint out: points
 * expand by their pixel size, generated sprites face the camera, lines expand by their stroke width. The `Renderer`
 * records the camera for these casters. Instanced, skinned or morphed specialized casters keep their ordinary depth
 * draw (the expansions reproduce single draws only) and are cut by their alpha inputs there.
 */
export function depthAlphaNeedsRasterCamera(item: RenderItem, flags: QrFlags): boolean {
  if (item.castShadow === false || !item.material) return false;
  const primitive = depthAlphaPrimitive(item);
  if (!primitive || !maskedCaster(item, true)) return false;
  if (item.instanceTransforms !== undefined || item.instanceAttributes !== undefined || (item.instanceCount ?? 1) !== 1
    || item.skinning !== undefined || item.morphTargets !== undefined || item.morphWeights !== undefined) return false;
  // Legacy (flag-off) sprites draw their model-space quad in forward too.
  return primitive !== "sprite" || (qrCoreGeneratorOn(flags) && flags.on("A3D_PARITY_LINES"));
}

/**
 * The specialized expansion an alpha caster's depth draw uses. Points expand from the raster camera's pixels (instanced,
 * skinned, morphed and geometry-transformed points included); generated sprites face the raster camera (instanced
 * sprites expand per instance); lines expand by their stroke (the forward line program ignores instancing and
 * deformation, so the depth does too). Undefined for unmasked casters, other primitives, legacy sprites (whose forward
 * quad is their model-space quad, which the ordinary depth draw already rasterizes) and point geometry carried by
 * instance-rate vertex streams (the forward point expansion reads per-vertex positions only).
 */
function alphaSpecializedDraw(item: RenderItem, shadow: boolean, device?: RenderDevice): "point" | "sprite" | "line" | undefined {
  if (!item.material || !item.clippingRasterCamera || !maskedCaster(item, shadow)) return undefined;
  const primitive = depthAlphaPrimitive(item);
  if (!primitive) return undefined;
  const streams = item.geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance");
  if (primitive === "point") {
    const viewport = item.clippingRasterCamera.viewport;
    return !streams && item.instanceAttributes === undefined && viewport && viewport.length === 2
      && viewport.every((value) => Number.isFinite(value) && value > 0) ? "point" : undefined;
  }
  if (primitive === "sprite") {
    if (device && !forwardUsesGeneratedProgram(item, device)) return undefined;
    const geometryMatrix = item.geometryMatrix;
    if (streams || item.instanceAttributes !== undefined || item.skinning !== undefined || item.morphTargets !== undefined || item.morphWeights !== undefined
      || (geometryMatrix && !Array.from(geometryMatrix).every((value, index) => value === (index % 5 === 0 ? 1 : 0)))) return undefined;
    return "sprite";
  }
  return "line";
}

/**
 * A masked point, generated sprite or line caster without the raster camera (and, for points, its viewport) that its
 * forward pass expanded it with has no reproducible footprint: the Renderer always records it
 * (`depthAlphaNeedsRasterCamera`); a hand-built DepthPass caster must carry `clippingRasterCamera`.
 */
function assertAlphaRasterCamera(item: RenderItem, device: RenderDevice, shadow: boolean): void {
  if (!item.material || !maskedCaster(item, shadow)) return;
  const primitive = depthAlphaPrimitive(item);
  if (!primitive || (primitive === "sprite" && !forwardUsesGeneratedProgram(item, device))) return;
  const camera = item.clippingRasterCamera;
  const viewport = camera?.viewport;
  if (!camera || (primitive === "point" && !(viewport && viewport.length === 2 && viewport.every((value) => Number.isFinite(value) && value > 0)))) {
    throw new RenderDeviceError(`A masked ${primitive} caster's depth requires the raster camera${primitive === "point" ? " and viewport" : ""} that expanded it`,
      "DEPTH_ALPHA_RASTER_CAMERA_REQUIRED", { label: item.label, primitive });
  }
}

/**
 * A degradable masked-depth refusal. Not an Error: casters that degrade do so on every shadow cascade of every frame,
 * and constructing an Error there captured a stack trace each time (about 1.7 ms of CPU per frame on Craterline GP).
 * Strict mode converts it to the RenderDeviceError with the same message, code and details.
 */
function allFiniteNumbers(values: ArrayLike<number>): boolean {
  for (let index = 0; index < values.length; index += 1) if (!Number.isFinite(values[index])) return false;
  return true;
}

class DepthAlphaDegrade {
  constructor(readonly message: string, readonly code: string, readonly details: Readonly<Record<string, unknown>> = {}) {}
}

/**
 * Forward ShaderFeatures that splice at `fragment:material` / `fragment:alpha` without changing the coverage the depth
 * pass must reproduce: wetness rewrites colour and roughness only; the camera fade is forward-only by design (the faded
 * occluder keeps casting onto the subject it hides); LOD dither has its own depth twin (`prd05.lodDither.depth`).
 */
const COVERAGE_NEUTRAL_FORWARD_FEATURES: ReadonlySet<string> = new Set(["prd07.wetness", "prd08.cameraFade", "prd05.lodDither"]);

function depthAlphaVariantContract(item: RenderItem, key: ShadowCasterVariantKey, device: RenderDevice, multisample = false): ShadowCasterVariantKey {
  if (!key.alphaTest && !key.alphaHash) return key;
  const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  if (base?.renderState.alphaToCoverage && !multisample) {
    // Single-sample targets cannot store multisample coverage.
    if (rendererQrFlags(device).on("A3D_QR_STRICT")) throw new RenderDeviceError("Alpha-to-coverage depth requires matching multisample coverage", "DEPTH_ALPHA_COVERAGE_UNSUPPORTED", { label: item.label });
    warnDepthDegradedOnce("DEPTH_ALPHA_COVERAGE_DEGRADED", item.label, "uses alpha-to-coverage; its depth/shadow pass uses the alpha-test cutoff instead.");
  }
  // Member and instance-alpha bits are derived from the item's own data below. A key that already carries them (a
  // re-resolved key, or a caller-supplied one) is never trusted: they are dropped and recomputed.
  const features: Record<string, string | number | boolean> = { ...key.features };
  for (const name of ["prd02.depthAlphaMap", "prd02.depthGreenMask", "prd02.depthAlphaVertex", "prd02.depthAlphaMember",
    "prd02.depthInstanceAlpha", "prd02.depthAlphaMapping", "prd02.depthMaskSource"]) delete features[name];
  const primitive = depthAlphaPrimitive(item);
  // A screen-space line draws through the specialized line depth program, which cuts the stroke alpha itself.
  if (primitive === "line") return { ...key, features };
  let instanceAlpha = false;
  const colorTarget = materialInstanceColorTarget(item.material);
  if (item.instanceTransforms && item.instanceColors && colorTarget !== "emissive") {
    const count = item.instanceTransforms.length / 16;
    const colors = item.instanceColors;
    if (!Number.isSafeInteger(count) || colors.length !== count * 4 || !allFiniteNumbers(colors)) {
      throw new RenderDeviceError("Instance colors must contain four finite values for every instance", "INSTANCE_ATTRIBUTE_CONTRACT", { label: item.label });
    }
    // Plain loops: this runs for every instanced caster on every cascade of every frame (no per-instance arrays).
    for (let index = 0; index < count; index += 1) {
      if (colors[index * 4 + 3] !== 1) { instanceAlpha = true; break; }
    }
    if (instanceAlpha && !key.instanced) {
      throw new DepthAlphaDegrade("Instance depth alpha requires an instanced depth variant", "DEPTH_INSTANCE_ALPHA_UNSUPPORTED", { label: item.label });
    }
  }
  const customColorStream = item.instanceAttributes?.find((attribute) => attribute.shaderName === "a_instanceColor");
  if (customColorStream && !item.instanceColors && colorTarget !== "emissive") {
    // A custom per-instance colour stream: the depth draw reads the same per-instance alpha (`depthInstanceColors`).
    const colors = depthInstanceColors(item)!;
    if (!allFiniteNumbers(colors)) {
      throw new RenderDeviceError("Instance colors must contain four finite values for every instance", "INSTANCE_ATTRIBUTE_CONTRACT", { label: item.label });
    }
    for (let index = 3; index < colors.length; index += 4) if (colors[index] !== 1) { instanceAlpha = true; break; }
  }
  if (instanceAlpha && (!base || !item.material)) {
    throw new DepthAlphaDegrade("Instance depth alpha requires a matching native generated forward program", "DEPTH_INSTANCE_ALPHA_UNSUPPORTED", { label: item.label });
  }
  if (multisample && key.alphaTest && base?.renderState.alphaToCoverage) features["prd02.depthCoverage"] = true;
  if (base && item.material) {
    const context = { flags: rendererQrFlags(device), tier: QUALITY_TIERS.high };
    if (base instanceof PortableShaderMaterial && isTextureBinding(base.getParameter("u_matcapMap"))
      && isTextureBinding(base.getParameter("u_alphaMapTexture"))) {
      features["prd02.depthGreenMask"] = base.sources.glsl.vertex.includes("vMaskUv = a_uv1;") ? 1 : 0;
      return { ...key, features };
    }
    const materialFeatures = withLiveAlphaCutoff(withLivePhysicalMapFeatures(base.programFeatures(context), item.material, context), item.material);
    const route = { core: qrCoreGeneratorOn(context.flags), lobes: qrMaterialsLobeProgramsOn(context.flags) };
    const liveExtensions = route.lobes && item.material instanceof MaterialInstance ? materialFeatures.extensions : undefined;
    if (materialRoutesToGeneratedProgram(base, route, context, liveExtensions)) {
      // A generated forward program cuts at the cutoff only in mask mode; when it does not cut, neither does its depth.
      if (!key.alphaHash && materialFeatures.alphaMode !== "mask") return { ...key, alphaTest: false, features };
      const selected = selectShaderFeatureBits({ item, pass: "forward", ...context });
      for (const feature of shaderFeaturesFor(context.flags)) {
        if (!feature.hooks.some((hook) => hook === "fragment:material" || hook === "fragment:alpha")) continue;
        if (selected[feature.id] !== undefined || materialFeatures.features[feature.id] !== undefined) {
          if (feature.id === "parity.alphaMap") {
            features["prd02.depthGreenMask"] = selected[feature.id] === "uv1" ? 1 : 0;
            continue;
          }
          // Points cut their footprint in the point-quad depth program (or by alpha alone without a raster camera); a
          // sprite's only selected bit is its billboard mask, reproduced below.
          if (feature.id === "prd15.parityPoints") continue;
          if (COVERAGE_NEUTRAL_FORWARD_FEATURES.has(feature.id)) continue;
          // A feature that registered a depth twin (`<id>.depth`, a DepthVariantFeature selected for this caster) cuts the
          // depth itself, as prd05.lodDither does.
          if (key.features[`${feature.id}.depth`] !== undefined || key.features[feature.id] !== undefined) continue;
          if (feature.id === ALPHA_TO_COVERAGE_FEATURE && multisample) continue;
          // Alpha-to-coverage is a multisample refinement of the same cutoff: the depth pass can use the plain cutoff (as 4.7.x did).
          if (feature.id === ALPHA_TO_COVERAGE_FEATURE && !rendererQrFlags(device).on("A3D_QR_STRICT")) {
            warnDepthDegradedOnce("DEPTH_ALPHA_COVERAGE_DEGRADED", item.label, "uses alpha-to-coverage; its depth/shadow pass uses the alpha-test cutoff instead.");
            continue;
          }
          throw new DepthAlphaDegrade(`Masked depth cannot see the forward alpha code of ShaderFeature "${feature.id}"; register a depth twin (DepthVariantFeature "${feature.id}.depth") that applies the same alpha`, "DEPTH_ALPHA_PROVIDER_UNSUPPORTED", { label: item.label, feature: feature.id });
        }
      }
      // A generated sprite multiplies alpha by its billboard mask's green channel (`prd15.parityPoints`, mask bit).
      if (primitive === "sprite" && isTextureBinding(item.material.getParameter("u_billboardMask"))) {
        features["prd02.depthGreenMask"] = 0;
        features["prd02.depthMaskSource"] = "billboard";
      }
      const has = (name: string) => packedUvSetFromShaderName(name) !== undefined
        ? vertexFormatHasUvSet(item.geometry.vertexBuffer.format, packedUvSetFromShaderName(name)!)
        : item.geometry.vertexBuffer.format.attributes.some((attribute) => attribute.shaderName === name || `a_${attribute.semantic}` === name);
      const geometryFeatures = featuresForGeometry(materialFeatures, has);
      const map = geometryFeatures.maps.baseColor;
      if (map) {
        features["prd02.depthAlphaMap"] = map.uvSet;
        // Generated programs map the base-colour UVs through `u_baseColorMapping` / `u_baseColorLinear` (textureMapping.ts).
        const mapping = baseColorUvMapping(item.material, materialFeatures.lighting === "lit" ? 2 : 3);
        if (mapping) features["prd02.depthAlphaMapping"] = mapping;
      }
      if (geometryFeatures.vertexColors || (materialFeatures.vertexColorMode !== "off" && materialFeatures.lighting === "lit" && physicalVertexColorsForGeometry(item.geometry, device))) {
        features["prd02.depthAlphaVertex"] = true;
      }
      if (instanceAlpha) {
        const supported = [UnlitMaterial.prototype, PBRMaterial.prototype, TexturedPBRMaterial.prototype,
          SkinnedLitMaterial.prototype, SkinnedUnlitMaterial.prototype, NormalMappedPBRMaterial.prototype,
          InstancedUnlitMaterial.prototype, InstancedPBRMaterial.prototype, TexturedUnlitMaterial.prototype].includes(Object.getPrototypeOf(base));
        if (!supported || base.shaderVariant !== undefined
          || (item.material instanceof MaterialInstance && Object.getPrototypeOf(item.material) !== MaterialInstance.prototype)) {
          throw new DepthAlphaDegrade("Instance depth alpha requires a matching native generated forward program", "DEPTH_INSTANCE_ALPHA_UNSUPPORTED", { label: item.label });
        }
        setInstanceAlphaFeatures(item, key, features);
      }
    } else {
      // Unknown library programs draw a depth program derived from their forward pair (DepthPass.legacyForwardAlpha).
      if (legacyForwardDerivedProgram(item, device)) return { ...key, features };
      const legacy = LEGACY_DEPTH_ALPHA_PROGRAMS.get(base.shaderKey);
      if (!legacy) {
        throw new DepthAlphaDegrade(`Masked depth cannot match the legacy forward program "${base.shaderKey}"`, "DEPTH_ALPHA_FORWARD_PROGRAM_UNSUPPORTED", { label: item.label, shader: base.shaderKey });
      }
      // Only the textured PBR family registers variants, and those add extension textures, never alpha inputs.
      if (base.shaderVariant !== undefined && base.shaderKey !== DEFAULT_TEXTURED_PBR_SHADER_NAME) {
        throw new DepthAlphaDegrade(`Masked depth cannot match the legacy forward variant "${base.shaderVariant}"`, "DEPTH_ALPHA_FORWARD_PROGRAM_UNSUPPORTED", { label: item.label, shader: base.shaderKey, variant: base.shaderVariant });
      }
      if (instanceAlpha) {
        if (!legacy.instanceAlpha) {
          throw new DepthAlphaDegrade(`The legacy forward program "${base.shaderKey}" ignores per-instance color alpha`, "DEPTH_INSTANCE_ALPHA_UNSUPPORTED", { label: item.label, shader: base.shaderKey });
        }
        // Legacy programs multiply a_instanceColor into the vertex color; the depth variant reads the same alpha per instance.
        setInstanceAlphaFeatures(item, { ...key, alphaTest: false }, features);
      }
      if (legacy.vertexAlpha && physicalVertexColorsForGeometry(item.geometry, device)) {
        features["prd02.depthAlphaVertex"] = true;
      }
      const map = legacy.baseMap ? legacyDepthAlphaMap(item, base) : undefined;
      if (map !== undefined) {
        features["prd02.depthAlphaMap"] = map.uvSet;
        if (map.mapping) features["prd02.depthAlphaMapping"] = map.mapping;
      }
    }
  }
  return { ...key, features };
}

/**
 * Per-instance alpha features: a single-instance alpha-tested caster (a packed loop member) multiplies its one colour as
 * a uniform; anything else reads `u_depthInstanceColors` per 64-instance batch. Past 64 instances, a geometry with
 * per-instance vertex streams (which cannot be split into batches) reads the per-instance colour stream of one dense
 * attribute-mode draw instead.
 */
function setInstanceAlphaFeatures(item: RenderItem, key: ShadowCasterVariantKey, features: Record<string, string | number | boolean>): void {
  const count = item.instanceTransforms ? item.instanceTransforms.length / 16 : 0;
  if (count === 1 && !item.instanceAttributes && !item.skinning && !item.morphTargets && !item.morphWeights && key.alphaTest
    && !item.geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance")) {
    features["prd02.depthAlphaMember"] = true;
    return;
  }
  features["prd02.depthInstanceAlpha"] = true;
  if (count > PRD02_DEPTH_MAX_INSTANCES && item.geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance")) {
    features["prd02.depthInstanceAttr"] = 1;
  }
  else delete features["prd02.depthInstanceAttr"];
}

/**
 * The light ray of a depth pass, from its view-projection: the world point whose clip position is `(0, 0, c, 0)` is the
 * projection's centre. A perspective pass (a spot / point tile, a perspective camera) returns that position with w = 1
 * (rays run from it to each fragment); an orthographic pass (sun cascades) returns the direction its depth grows along,
 * the light's travel direction, with w = 0.
 */
export function depthLightRay(viewProjection: Float32Array | readonly number[]): Float32Array {
  const inverse = invertMat4(Array.from(viewProjection) as Mat4);
  const h = [inverse[8]!, inverse[9]!, inverse[10]!, inverse[11]!];
  if (!h.every(Number.isFinite)) return new Float32Array([0, -1, 0, 0]);
  const scale = Math.max(Math.abs(h[0]!), Math.abs(h[1]!), Math.abs(h[2]!), 1e-30);
  if (Math.abs(h[3]!) > 1e-6 * scale) return new Float32Array([h[0]! / h[3]!, h[1]! / h[3]!, h[2]! / h[3]!, 1]);
  const length = Math.hypot(h[0]!, h[1]!, h[2]!) || 1;
  return new Float32Array([h[0]! / length, h[1]! / length, h[2]! / length, 0]);
}

/**
 * Per-instance RGBA a masked depth draw reads: `instanceColors`, or the item's custom `a_instanceColor` instance stream
 * (its components, stride, offset and divisor; a three-component stream has alpha 1). Undefined when neither exists.
 */
export function depthInstanceColors(item: RenderItem): Float32Array | undefined {
  if (item.instanceColors) return item.instanceColors instanceof Float32Array ? item.instanceColors : Float32Array.from(item.instanceColors);
  const stream = item.instanceAttributes?.find((attribute) => attribute.shaderName === "a_instanceColor");
  if (!stream) return undefined;
  const count = item.instanceTransforms ? item.instanceTransforms.length / 16 : item.instanceCount ?? 1;
  const stride = stream.stride ?? stream.components, offset = stream.offset ?? 0, divisor = Math.max(1, stream.divisor ?? 1);
  const out = new Float32Array(count * 4).fill(1);
  for (let instance = 0; instance < count; instance += 1) {
    const base = Math.floor(instance / divisor) * stride + offset;
    for (let c = 0; c < stream.components; c += 1) {
      const value = stream.data[base + c];
      if (value !== undefined) out[instance * 4 + c] = value;
    }
  }
  return out;
}

/**
 * The base-colour UV mapping a forward program applies, as `prd02.depthAlphaMapping`: `environment` (2 lit / 3 unlit)
 * when `u_baseColorMapping.x > 0.5` (reflection or refraction mapping), 1 when only the UV linear transform
 * `u_baseColorLinear` is non-zero, else undefined.
 */
function baseColorUvMapping(material: NonNullable<RenderItem["material"]>, environment: 2 | 3): 1 | 2 | 3 | undefined {
  const mapping = material.getParameter("u_baseColorMapping");
  const linear = material.getParameter("u_baseColorLinear");
  const vector = (value: unknown): readonly number[] | undefined =>
    (value instanceof Float32Array || Array.isArray(value)) && value.length === 4 ? Array.from(value as ArrayLike<number>) : undefined;
  const m = vector(mapping), l = vector(linear);
  if ((mapping !== undefined && !m) || (linear !== undefined && !l) || [...(m ?? []), ...(l ?? [])].some((value) => !Number.isFinite(value))) {
    throw new RenderDeviceError("Masked depth has an invalid base-color UV mapping", "DEPTH_ALPHA_INPUT_INVALID", {});
  }
  if (m && m[0]! > 0.5) return environment;
  if (l && l.some((value) => value !== 0)) return 1;
  return undefined;
}

/**
 * Legacy (non-generated) forward programs whose coverage the masked depth variant reproduces exactly:
 * `vertexAlpha` multiplies `a_color.a`, `instanceAlpha` multiplies `a_instanceColor.a` (per instance), `baseMap`
 * multiplies the base-color texture alpha sampled with the material's offset / scale / rotation.
 */
const LEGACY_DEPTH_ALPHA_PROGRAMS: ReadonlyMap<string, { readonly vertexAlpha: boolean; readonly instanceAlpha: boolean; readonly baseMap: boolean }> = new Map([
  [DEFAULT_UNLIT_SHADER_NAME, { vertexAlpha: true, instanceAlpha: true, baseMap: false }],
  [DEFAULT_PBR_SHADER_NAME, { vertexAlpha: true, instanceAlpha: true, baseMap: false }],
  [DEFAULT_INSTANCED_UNLIT_SHADER_NAME, { vertexAlpha: true, instanceAlpha: true, baseMap: false }],
  // The instanced-PBR program reads only the instance color alpha (v_instanceColor), never a_color.
  [DEFAULT_INSTANCED_PBR_SHADER_NAME, { vertexAlpha: false, instanceAlpha: true, baseMap: false }],
  [DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME, { vertexAlpha: true, instanceAlpha: true, baseMap: false }],
  [DEFAULT_TEXTURED_UNLIT_SHADER_NAME, { vertexAlpha: true, instanceAlpha: true, baseMap: true }],
  [DEFAULT_TEXTURED_PBR_SHADER_NAME, { vertexAlpha: true, instanceAlpha: true, baseMap: true }],
  [DEFAULT_SKINNED_LIT_SHADER_NAME, { vertexAlpha: true, instanceAlpha: false, baseMap: true }],
  [DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME, { vertexAlpha: true, instanceAlpha: false, baseMap: true }],
  // Skinned unlit writes u_baseColor alone.
  [DEFAULT_SKINNED_UNLIT_SHADER_NAME, { vertexAlpha: false, instanceAlpha: false, baseMap: false }],
  [DEFAULT_SKINNED_UNLIT_EIGHT_INFLUENCE_SHADER_NAME, { vertexAlpha: false, instanceAlpha: false, baseMap: false }],
  // AnimationToonMaterial (ANIMATION_TOON_SHADER_NAME, kept as a string so the toon module stays out of this one):
  // `u_baseColor * a_color`, discarded below the cutoff.
  ["aura3d/animation-toon", { vertexAlpha: true, instanceAlpha: false, baseMap: false }]
]);

/**
 * UV set and UV mapping of the base-color map a legacy textured program samples for coverage, or undefined when it samples
 * none (`u_baseColorTextureEnabled` 0, no bound texture). The legacy textured PBR program reads `v_uv1` for any
 * `u_baseColorTextureTexCoord` above 0.5 and maps its UVs (environment mapping with the vertex world normal, and the UV
 * linear transform); the textured-unlit and skinned programs read `a_uv` unmapped.
 */
function legacyDepthAlphaMap(item: RenderItem, base: Material): { readonly uvSet: 0 | 1; readonly mapping?: 1 | 2 } | undefined {
  const material = item.material!;
  const enabled = material.getParameter("u_baseColorTextureEnabled");
  if (typeof enabled === "number" && enabled <= 0) return undefined;
  const binding = material.getParameter("u_baseColorTexture");
  if (!isTextureBinding(binding) || !binding.texture) return undefined;
  const coord = material.getParameter("u_baseColorTextureTexCoord") ?? 0;
  if (typeof coord !== "number" || !Number.isFinite(coord)) {
    throw new RenderDeviceError("Masked depth base-color UV set must be a finite number", "DEPTH_ALPHA_INPUT_INVALID", { label: item.label, texCoord: coord });
  }
  if (base.shaderKey !== DEFAULT_TEXTURED_PBR_SHADER_NAME) return { uvSet: 0 };
  const mapping = baseColorUvMapping(material, 2) as 1 | 2 | undefined;
  return { uvSet: coord > 0.5 ? 1 : 0, ...(mapping ? { mapping } : {}) };
}

/**
 * Uniforms of a masked depth draw: the cutoff and base colour, the member / instance alpha, the green mask (an alpha map,
 * or a sprite's billboard mask bound under the same names), the base-colour map with its offset / scale / rotation, and
 * the UV mapping inputs (`u_baseColorMapping`, `u_baseColorLinear`, and for environment mapping the pass light ray
 * `u_a3dDepthLightRay`, see `depthLightRay`).
 */
function depthAlphaUniformsForItem(item: RenderItem, key: ShadowCasterVariantKey, viewProjection?: Float32Array | readonly number[]): ReadonlyMap<string, UniformValue> {
  const material = item.material;
  const cutoff = key.alphaTest ? material?.getParameter("u_alphaCutoff") : 0;
  if (typeof cutoff !== "number" || !Number.isFinite(cutoff) || (key.alphaTest && cutoff <= 0)) {
    throw new RenderDeviceError("Masked depth requires a positive finite alpha cutoff", "DEPTH_ALPHA_INPUT_INVALID", { label: item.label });
  }
  const vector = (name: string, fallback: readonly number[]): readonly number[] | Float32Array | Int32Array | Uint32Array => {
    const value = material?.getParameter(name) ?? fallback;
    if (typeof value === "number" || isTextureBinding(value) || value.length !== fallback.length || !Array.from(value).every(Number.isFinite)) {
      throw new RenderDeviceError("Masked depth has an invalid alpha input", "DEPTH_ALPHA_INPUT_INVALID", { label: item.label, uniform: name });
    }
    return value;
  };
  const uniforms = new Map<string, UniformValue>([["u_alphaCutoff", cutoff], ["u_baseColor", vector("u_baseColor", [1, 1, 1, 1])]]);
  if (key.features["prd02.depthAlphaMember"] === true) {
    const color = item.instanceColors;
    if (!item.instanceTransforms || item.instanceTransforms.length !== 16 || !color || color.length !== 4
      || Array.from(color).some((value) => !Number.isFinite(value))
      || (item.instanceCount !== undefined && item.instanceCount !== 1)
      || Array.from(item.instanceTransforms).some((value) => !Number.isFinite(value))
      || item.geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance")
      || item.instanceAttributes !== undefined || item.skinning !== undefined
      || item.morphTargets !== undefined || item.morphWeights !== undefined
      || materialInstanceColorTarget(material) === "emissive") {
      throw new RenderDeviceError("Single-instance depth alpha changed during the draw", "DEPTH_INSTANCE_ALPHA_UNSUPPORTED", { label: item.label });
    }
    uniforms.set("u_a3dPackedLoopColor", [1, 1, 1, color[3]!]);
  }
  if (key.features["prd02.depthGreenMask"] !== undefined) {
    const billboard = key.features["prd02.depthMaskSource"] === "billboard";
    const mask = material?.getParameter(billboard ? "u_billboardMask" : "u_alphaMapTexture");
    if (!isTextureBinding(mask) || !mask.texture || !mask.validate().ok) {
      throw new RenderDeviceError("Masked depth requires a live linear alpha map", "DEPTH_ALPHA_INPUT_INVALID", { label: item.label });
    }
    const opacity = billboard ? undefined : material?.getParameter("u_matcapOpacity");
    if (typeof opacity === "number") uniforms.set("u_baseColor", [1, 1, 1, opacity]);
    const transform = (suffix: "Offset" | "Scale" | "Rotation", fallback: UniformValue): UniformValue => {
      const value = billboard ? material?.getParameter(`u_billboardMask${suffix}`) : undefined;
      return value !== undefined && !isTextureBinding(value) ? value : fallback;
    };
    uniforms.set("u_alphaMapTexture", mask);
    uniforms.set("u_alphaMapTextureOffset", transform("Offset", mask.offset));
    uniforms.set("u_alphaMapTextureScale", transform("Scale", mask.scale));
    uniforms.set("u_alphaMapTextureRotation", transform("Rotation", mask.rotation));
  }
  if (key.features["prd02.depthAlphaMap"] !== undefined) {
    const value = material?.getParameter("u_baseColorTexture");
    if (value !== undefined && !isTextureBinding(value)) {
      throw new RenderDeviceError("Masked depth requires a texture binding for the base-color map", "DEPTH_ALPHA_INPUT_INVALID", { label: item.label });
    }
    const texture = value ?? new TextureBinding({ name: "u_baseColorTexture", required: false });
    if (!texture.validate().ok) throw new RenderDeviceError("Masked depth base-color texture is unavailable", "DEPTH_ALPHA_INPUT_INVALID", { label: item.label });
    const rotation = material?.getParameter("u_baseColorTextureRotation") ?? texture.rotation;
    if (typeof rotation !== "number" || !Number.isFinite(rotation)) {
      throw new RenderDeviceError("Masked depth texture rotation must be finite", "DEPTH_ALPHA_INPUT_INVALID", { label: item.label });
    }
    uniforms.set("u_baseColorTexture", texture);
    uniforms.set("u_baseColorTextureOffset", vector("u_baseColorTextureOffset", texture.offset));
    uniforms.set("u_baseColorTextureScale", vector("u_baseColorTextureScale", texture.scale));
    uniforms.set("u_baseColorTextureRotation", rotation);
    const mapping = key.features["prd02.depthAlphaMapping"];
    if (mapping !== undefined) {
      uniforms.set("u_baseColorMapping", vector("u_baseColorMapping", [0, 0, 0, 0]));
      uniforms.set("u_baseColorLinear", vector("u_baseColorLinear", [0, 0, 0, 0]));
      if (mapping === 2 || mapping === 3) uniforms.set("u_a3dDepthLightRay", depthLightRay(viewProjection ?? identityMat4()));
    }
  } else {
    // Preserve the legacy no-map sampler packet without sampling it in the shader.
    uniforms.set("u_baseColorTexture", new TextureBinding({ name: "u_baseColorTexture", required: false }));
  }
  return uniforms;
}

function stableClippingProperty(source: unknown, name: string): unknown {
  if ((typeof source !== "object" && typeof source !== "function") || source === null) return undefined;
  for (let object: object | null = source; object !== null; object = Object.getPrototypeOf(object) as object | null) {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor) continue;
    if (!("value" in descriptor)) {
      throw new RenderDeviceError("Clipping accessors cannot be evaluated consistently across depth targets", "DEPTH_CLIPPING_ACCESSOR_UNSUPPORTED", { property: name });
    }
    return descriptor.value;
  }
  return undefined;
}

function assertStableClippingGroup(group: unknown): void {
  if (group == null) return;
  const planes = stableClippingProperty(group, "planes");
  for (const name of ["scope", "space", "combine", "clipShadows", "enabled", "disposed"]) stableClippingProperty(group, name);
  if (!Array.isArray(planes)) return; // The regular clipping validator reports malformed groups.
  if (stableClippingProperty(planes, "map") !== Array.prototype.map) {
    throw new RenderDeviceError("Custom clipping plane array methods are unavailable across depth targets", "DEPTH_CLIPPING_ACCESSOR_UNSUPPORTED");
  }
  const length = stableClippingProperty(planes, "length") as number;
  for (let index = 0; index < length; index += 1) {
    const plane = stableClippingProperty(planes, String(index));
    if (!Array.isArray(plane)) continue;
    if (stableClippingProperty(plane, "every") !== Array.prototype.every) {
      throw new RenderDeviceError("Custom clipping plane array methods are unavailable across depth targets", "DEPTH_CLIPPING_ACCESSOR_UNSUPPORTED");
    }
    const planeLength = stableClippingProperty(plane, "length") as number;
    // Invalid dimensions are rejected before the regular validator reads coefficients.
    if (planeLength === 4) for (let coefficient = 0; coefficient < 4; coefficient += 1) stableClippingProperty(plane, String(coefficient));
  }
}

/** Reject clipping getters before a legacy or multi-target pass reads them more than once. */
export function assertStableDepthClippingInputs(source: RenderItem, options?: Pick<DepthPassOptions, "globalClipping">): void {
  const global = stableClippingProperty(source, "globalClipping") ?? stableClippingProperty(options, "globalClipping");
  let material = stableClippingProperty(source, "materialClipping");
  if (material == null) {
    const itemMaterial = stableClippingProperty(source, "material");
    const base = itemMaterial instanceof MaterialInstance ? stableClippingProperty(itemMaterial, "baseMaterial") : itemMaterial;
    material = stableClippingProperty(base, "clipping");
  }
  const inherited = stableClippingProperty(source, "inheritedClipping");
  if (Array.isArray(inherited)) for (const group of inherited) assertStableClippingGroup(group);
  assertStableClippingGroup(global);
  assertStableClippingGroup(material);
}

function lineProgramFor(source: RenderItem): LineProgram | undefined {
  const base = source.material instanceof MaterialInstance ? source.material.baseMaterial : source.material;
  return base instanceof ScreenSpaceLineMaterial ? base.lineProgram : undefined;
}

/** Validate packed depth and clipping contracts before a target is touched. */
export function assertDepthClippingSupported(source: RenderItem, clip: ClippingBinding, device: RenderDevice): void {
  if (isEnginePackedBatchItem(source) || (source as RenderItem & { readonly multiDraw?: unknown }).multiDraw !== undefined) {
    throw new RenderDeviceError("Packed multi-draw depth geometry has no per-member transform support",
      clip.groups.length > 0 ? "DEPTH_CLIPPING_BATCH_UNSUPPORTED" : "DEPTH_MULTIDRAW_PROGRAM_UNSUPPORTED", { label: source.label });
  }
  const selectedPointProxy = source.shadowGeometry?.topology === "points" && (device.kind === "webgpu" || clip.groups.length > 0)
    && selectDepthCasterGeometry(source, customDepthShaderKeyOf(source.material)).geometry === source.shadowGeometry;
  const pointGeometry = source.geometry.topology === "points" || selectedPointProxy;
  // Unclipped point casters draw as one-pixel point lists (see skipWebGPUPointDepthCaster); clipped ones have no twin.
  if (device.kind === "webgpu" && pointGeometry && clip.groups.length > 0
    && !(source.geometry.topology === "points" && alphaSpecializedDraw(source, true) === "point")) {
    throw new RenderDeviceError("WebGPU clipped point depth requires a scene-raster point quad program and retained geometry lease", "WEBGPU_POINT_DEPTH_UNSUPPORTED", { label: source.label });
  }
  if (clip.groups.length === 0 && !lineProgramFor(source)) return;
  const base = source.material instanceof MaterialInstance ? source.material.baseMaterial : source.material;
  const specialized = specializedClippedPrimitive(source, DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME);
  if (specialized) {
    // Point proxies cannot be clipped by their source centres; the clipped
    // draw uses the point geometry itself (see clippedDepthCaster).
    if (specialized === "line" && (!(base instanceof ScreenSpaceLineMaterial) || base.shaderVariant !== undefined)) {
      throw new RenderDeviceError("Clipped screen-space line depth requires the built-in line material", "DEPTH_CLIPPING_SPECIALIZED_GEOMETRY_UNSUPPORTED", { label: source.label });
    }
    assertSpecializedClippedDepthItem(source, specialized, clip);
    return;
  }
  if (pointGeometry) {
    throw new RenderDeviceError("Clipping is unavailable for point, screen-space line and billboard sprite depth geometry used as a shadow proxy of other geometry", "DEPTH_CLIPPING_SPECIALIZED_GEOMETRY_UNSUPPORTED", { label: source.label });
  }
  if (source.instanceTransforms && base?.renderState.cullMode !== "none" && hasInstanceVertexStreams(source)
    && instancedItemNeedsPerInstanceCullState(source, depthUsesGeometryMatrix(source))) {
    throw new RenderDeviceError("Per-instance vertex streams cannot be expanded for mixed culling", "INSTANCE_STREAM_EXPANSION_UNSUPPORTED", { label: source.label });
  }
  const graph = base as GraphDepthMaterial | undefined;
  if (graph && (graph.graphMaterial || (base instanceof PortableShaderMaterial && base.pairedClipping))) {
    if (!PortableShaderMaterial.hasGraphClippingContract(graph)) {
      throw new RenderDeviceError("The graph does not provide a certified depth clipping program", "DEPTH_CLIPPING_PROGRAM_UNSUPPORTED", { label: source.label });
    }
    const key = source.skinning ? graphSkinningDepthKey(source, graph, graphDepthJointInputs(source, device)) : customDepthShaderKeyOf(source.material);
    if (key && !PortableShaderMaterial.hasGraphClippingContract(graph, key, "depth")) {
      throw new RenderDeviceError("The selected graph depth shader does not preserve clipping", "DEPTH_CLIPPING_PROGRAM_UNSUPPORTED", { label: source.label, key });
    }
  }
}

interface PreparedDepthEntry {
  readonly source: RenderItem;
  readonly drawSource: RenderItem;
  readonly clip: ClippingBinding;
  readonly ownedGeometry?: Geometry;
  readonly valid?: () => boolean;
}

interface PreparedDepthState {
  readonly owner: DepthPass;
  readonly device: RenderDevice;
  readonly frameToken: object;
  readonly generation: number | undefined;
  readonly width: number;
  readonly height: number;
  readonly serial: number;
  readonly entries: PreparedDepthEntry[];
  readonly validOptions: () => boolean;
  status: "ready" | "consumed" | "disposed";
}

const preparedDepthStates = new WeakMap<PreparedDepthPlan, PreparedDepthState>();

function releasePreparedDepthEntries(entries: PreparedDepthEntry[]): void {
  const errors: unknown[] = [];
  for (const entry of entries) {
    try { entry.ownedGeometry?.dispose(); } catch (error) { errors.push(error); }
  }
  entries.length = 0;
  if (errors.length) throw new AggregateError(errors, "Prepared depth geometry disposal failed");
}

class PreparedDepthHandle implements PreparedDepthPlan {
  dispose(): void {
    const state = preparedDepthStates.get(this);
    if (!state || state.status !== "ready") return;
    state.status = "disposed";
    releasePreparedDepthEntries(state.entries);
  }
}

/** Preserve a callback's deformed geometry without retaining shared morph scratch. */
function snapshotDepthGeometry(geometry: Geometry): Geometry {
  const buffers: VertexBuffer[] = [];
  let index: IndexBuffer | null = null;
  try {
    const format = geometry.vertexBuffer.format;
    for (const stream of format.streams) {
      const source = geometry.getVertexBuffer(stream.slot);
      const buffer = new VertexBuffer(format, source.vertexCount, stream.slot);
      new Uint8Array(buffer.data).set(new Uint8Array(source.data));
      buffers.push(buffer);
    }
    if (geometry.indexBuffer) index = new IndexBuffer(Array.from(geometry.indexBuffer.data), geometry.vertexBuffer.vertexCount);
    const bounds = { min: [...geometry.bounds.min] as [number, number, number], max: [...geometry.bounds.max] as [number, number, number] };
    const result = new Geometry(buffers[0]!, index, geometry.topology, bounds, buffers.slice(1));
    result.drawRange = geometry.drawRange;
    result.groups = geometry.groups;
    result.morphTargets = geometry.morphTargets;
    result.bounds = bounds;
    return result;
  } catch (error) {
    for (const buffer of buffers) buffer.dispose();
    index?.dispose();
    throw error;
  }
}

function sameNumbers(current: ArrayLike<number> | undefined, snapshot: ArrayLike<number> | undefined): boolean {
  if (current === snapshot) return true;
  if (current === undefined || snapshot === undefined) return false;
  const len = snapshot.length;
  if (current.length !== len) return false;
  for (let index = 0; index < len; index += 1) {
    const a = current[index]!;
    const b = snapshot[index]!;
    if (a !== b) {
      if (a === a || b === b) return false;
    } else if (a === 0 && 1 / a !== 1 / b) {
      return false;
    }
  }
  return true;
}

function recursiveMaterialParameters(material: Material | MaterialInstance): ReadonlyMap<string, RecursiveUniformValue> {
  return material.parameterSnapshot();
}

interface CasterValidityRecord {
  library: ShaderLibrary;
  epoch: number;
  epochCheck: () => boolean;
  geometry: RenderItem["geometry"] | undefined;
  shadowGeometry: RenderItem["shadowGeometry"] | undefined;
  material: RenderItem["material"] | undefined;
  geometryValid: () => boolean;
  shadowValid: () => boolean;
  materialValid: () => boolean;
  customKey: string | undefined;
  pointKey: string | undefined;
  distanceSource: ReturnType<ShaderLibrary["get"]> | undefined;
  customSource: ReturnType<ShaderLibrary["get"]> | undefined;
  customVertex: string | undefined;
  customFragment: string | undefined;
  customMarker: unknown;
  snapModel: Float32Array | number[] | undefined;
  snapGeometry: Float32Array | number[] | undefined;
  snapNormal: Float32Array | number[] | undefined;
  snapMvp: Float32Array | number[] | undefined;
  staticInstBatch: ReturnType<typeof staticInstanceBatchFor>;
  immutableStaticInst: boolean;
  snapBatchRevision: number;
  snapInstTransformsRef: RenderItem["instanceTransforms"];
  immutableStaticColors: boolean;
  snapInstColorsRef: RenderItem["instanceColors"];
  snapInstTransforms: Float32Array | number[] | undefined;
  snapInstColors: Float32Array | number[] | undefined;
  snapMorphWeights: Float32Array | number[] | undefined;
  snapSkinMatrices: Float32Array | number[] | undefined;
  skin: RenderItem["skinning"];
  morphTargets: RenderItem["morphTargets"];
  jointCount: number | undefined;
  extraInfluences: boolean | undefined;
  targetRefs: ReadonlyArray<readonly [unknown, unknown, unknown, unknown]> | undefined;
  instanceCount: number | undefined;
  label: string | undefined;
  hasRange: boolean;
  rangeStart: number;
  rangeCount: number;
  readonly check: () => boolean;
}

const geometryValidityMemo = new WeakMap<Geometry, () => boolean>();
const materialValidityMemo = new WeakMap<NonNullable<RenderItem["material"]>, () => boolean>();
const casterValidityMemo = new WeakMap<RenderItem, CasterValidityRecord>();

function captureGeometryValidity(geometry: Geometry | undefined): () => boolean {
  if (!geometry) return () => true;
  const cached = geometryValidityMemo.get(geometry);
  if (cached && cached()) return cached;
  const format = geometry.vertexBuffer.format;
  const topology = geometry.topology;
  const buffers = format.streams.map((stream) => {
    const buffer = geometry.getVertexBuffer(stream.slot);
    const semantic = format.attributes.find((attribute) => attribute.bufferSlot === stream.slot)!.semantic;
    // Also reject a disposed stream at preparation. (A borrowed device stream has no CPU values to read.)
    if (buffer.ownership !== "borrowed") buffer.getAttribute(0, semantic);
    else if (buffer.disposed) throw new Error("Vertex buffer is disposed");
    return { slot: stream.slot, buffer, semantic, revision: buffer.revision };
  });
  const index = geometry.indexBuffer;
  const indexRevision = index?.revision;
  const check = () => {
    try {
      if (geometry.vertexBuffer.format !== format || geometry.topology !== topology || geometry.indexBuffer !== index || index?.revision !== indexRevision) return false;
      for (const entry of buffers) {
        const buffer = geometry.getVertexBuffer(entry.slot);
        if (buffer !== entry.buffer || buffer.revision !== entry.revision || buffer.disposed) return false;
      }
      return true;
    } catch { return false; }
  };
  geometryValidityMemo.set(geometry, check);
  return check;
}

function captureMaterialValidity(material: RenderItem["material"]): () => boolean {
  if (!material) return () => true;
  const cached = materialValidityMemo.get(material);
  if (cached && cached()) return cached;
  const base = material instanceof MaterialInstance ? material.baseMaterial : material;
  const revision = base.getRevision();
  const shaderKey = base.shaderKey, shaderVariant = base.shaderVariant;
  const cullMode = base.renderState.cullMode, alphaHash = base.renderState.alphaHash;
  const blend = base.renderState.blend, blendMode = base.renderState.blendMode, alphaToCoverage = base.renderState.alphaToCoverage;
  const attributes = [...base.requiredAttributes];
  const graphPristine = base instanceof PortableShaderMaterial ? base.graphSourcesPristine : undefined;
  const graphRequiresWebGPU = base instanceof PortableShaderMaterial ? base.graphRequiresWebGPU : undefined;
  // The renderer's shared parameter snapshot keeps its identity until a parameter changes (Material.setParameterValue is
  // the only writer and keeps the snapshot only for an identical value), so an unchanged identity proves unchanged values
  // without rebuilding and comparing a cloned parameter map on every check. Texture bindings are borrowed, so their
  // texture revision and transform are still compared on every check.
  let snapshot = material.parameterSnapshot();
  const params = [...snapshot].map(([name, value]) => ({
    name,
    value,
    textureRevision: isTextureBinding(value) ? value.texture?.revision : undefined,
    textureDisposed: isTextureBinding(value) ? value.texture?.disposed : undefined,
    textureOffset: isTextureBinding(value) ? [...value.offset] : undefined,
    textureScale: isTextureBinding(value) ? [...value.scale] : undefined,
    textureRotation: isTextureBinding(value) ? value.rotation : undefined
  }));
  const textureParams = params.filter((entry) => isTextureBinding(entry.value));
  const storage = base instanceof PortableShaderMaterial && graphRequiresWebGPU
    ? base.graphStorageBindings("depth").map((binding) => ({ ...binding })) : undefined;
  const check = () => {
    try {
      if (base.disposed || base.shaderKey !== shaderKey || base.shaderVariant !== shaderVariant || base.renderState.cullMode !== cullMode
        || base.renderState.alphaHash !== alphaHash
        || base.renderState.blend !== blend || base.renderState.blendMode !== blendMode || base.renderState.alphaToCoverage !== alphaToCoverage
        || base.requiredAttributes.length !== attributes.length
        || (base instanceof PortableShaderMaterial && (base.graphSourcesPristine !== graphPristine || base.graphRequiresWebGPU !== graphRequiresWebGPU))) return false;
      for (let i = 0; i < attributes.length; i += 1) {
        if (base.requiredAttributes[i] !== attributes[i]) return false;
      }
      const current = material.parameterSnapshot();
      const unchanged = current === snapshot;
      if (!unchanged && base.getRevision() !== revision && current.size !== params.length) return false;
      if (current.size !== params.length) return false;
      if (unchanged && textureParams.length === 0 && !storage) return true;
      const checkParams = unchanged ? textureParams : params;
      for (let pIdx = 0; pIdx < checkParams.length; pIdx += 1) {
        const entry = checkParams[pIdx]!;
        const value = current.get(entry.name);
        if (isTextureBinding(entry.value)) {
          if (value !== entry.value || entry.value.texture?.disposed || entry.value.texture?.revision !== entry.textureRevision || entry.value.texture?.disposed !== entry.textureDisposed
            || !sameNumbers(entry.value.offset, entry.textureOffset) || !sameNumbers(entry.value.scale, entry.textureScale)
            || entry.value.rotation !== entry.textureRotation) return false;
        } else if (!materialUniformValuesEqual(value, entry.value)) return false;
      }
      if (storage && base instanceof PortableShaderMaterial) {
        const currentStorage = base.graphStorageBindings("depth");
        if (currentStorage.length !== storage.length) return false;
        for (let index = 0; index < storage.length; index += 1) {
          const saved = storage[index]!, value = currentStorage[index]!;
          if (value.kind !== saved.kind || value.name !== saved.name || value.group !== saved.group || value.binding !== saved.binding) return false;
          if (saved.kind === "storage-buffer") {
            if (value.kind !== "storage-buffer" || value.buffer !== saved.buffer || value.offset !== saved.offset || value.size !== saved.size || value.buffer.disposed) return false;
          } else if (value.kind !== "storage-texture" || value.texture !== saved.texture || value.format !== saved.format || value.texture.disposed) return false;
        }
      }
      // Every value matched under a new snapshot identity: later checks can compare identities again.
      snapshot = current;
      return true;
    } catch { return false; }
  };
  materialValidityMemo.set(material, check);
  return check;
}

function copyNumberArraySnapshot(
  value: ArrayLike<number> | undefined,
  reuse: Float32Array | number[] | undefined
): Float32Array | number[] | undefined {
  if (value === undefined) return undefined;
  if (value instanceof Float32Array) {
    if (reuse instanceof Float32Array && reuse.length === value.length) {
      reuse.set(value);
      return reuse;
    }
    return value.slice();
  }
  const len = value.length;
  if (Array.isArray(reuse) && reuse.length === len) {
    for (let i = 0; i < len; i += 1) reuse[i] = value[i]!;
    return reuse;
  }
  return Array.from(value);
}

function captureCasterValidity(source: RenderItem, library: ShaderLibrary): () => boolean {
  let rec = casterValidityMemo.get(source);
  if (rec && rec.library === library && rec.check()) return rec.epochCheck;
  const geometry = source.geometry, shadowGeometry = source.shadowGeometry, material = source.material;
  const geometryValid = captureGeometryValidity(geometry), shadowValid = captureGeometryValidity(shadowGeometry);
  const materialValid = captureMaterialValidity(material);
  const customKey = customDepthShaderKeyOf(material);
  const pointKey = customDepthShaderKeyOf(material, true);
  const distanceSource = pointKey && pointKey !== customKey ? library.get(pointKey) : undefined;
  const customSource = customKey ? library.get(customKey) : undefined;
  const customVertex = customSource?.vertex, customFragment = customSource?.fragment, customMarker = customSource?.marker;
  const staticInstBatch = staticInstanceBatchFor(source.instanceTransforms);
  const immutableStaticInst = Boolean(
    staticInstBatch &&
    !staticInstBatch.disposed &&
    staticInstBatch.matrices === source.instanceTransforms
  );
  const snapBatchRevision = immutableStaticInst ? staticInstBatch!.sourceRevision : -1;
  const snapInstTransformsRef = immutableStaticInst ? source.instanceTransforms : undefined;
  const immutableStaticColors = Boolean(
    immutableStaticInst &&
    source.instanceColors !== undefined &&
    staticInstBatch!.colors === source.instanceColors
  );
  const snapInstColorsRef = immutableStaticColors ? source.instanceColors : undefined;
  const skin = source.skinning, morphTargets = source.morphTargets;
  const jointCount = skin?.jointCount, extraInfluences = skin?.extraInfluences;
  const targetRefs = morphTargets?.map((target) => [target, target.positions, target.normals, target.tangents] as const);
  const range = source.drawRange;
  if (!rec) {
    const created: CasterValidityRecord = {
      library,
      epoch: 1,
      epochCheck: () => false,
      geometry, shadowGeometry, material, geometryValid, shadowValid, materialValid,
      customKey, pointKey, distanceSource, customSource, customVertex, customFragment, customMarker,
      snapModel: copyNumberArraySnapshot(source.modelMatrix, undefined),
      snapGeometry: copyNumberArraySnapshot(source.geometryMatrix, undefined),
      snapNormal: copyNumberArraySnapshot(source.normalMatrix, undefined),
      snapMvp: copyNumberArraySnapshot(source.modelViewProjectionMatrix, undefined),
      staticInstBatch, immutableStaticInst, snapBatchRevision, snapInstTransformsRef,
      immutableStaticColors, snapInstColorsRef,
      snapInstTransforms: immutableStaticInst ? undefined : copyNumberArraySnapshot(source.instanceTransforms, undefined),
      snapInstColors: immutableStaticColors ? undefined : copyNumberArraySnapshot(source.instanceColors, undefined),
      snapMorphWeights: copyNumberArraySnapshot(source.morphWeights, undefined),
      snapSkinMatrices: copyNumberArraySnapshot(source.skinning?.matrices, undefined),
      skin, morphTargets, jointCount, extraInfluences, targetRefs,
      instanceCount: source.instanceCount, label: source.label,
      hasRange: range !== undefined, rangeStart: range?.start ?? 0, rangeCount: range?.count ?? 0,
      check: () => {
        if (source.geometry !== created.geometry || source.shadowGeometry !== created.shadowGeometry || source.material !== created.material
          || customDepthShaderKeyOf(source.material) !== created.customKey
          || customDepthShaderKeyOf(source.material, true) !== created.pointKey
          || (created.distanceSource && created.library.get(created.pointKey!) !== created.distanceSource)
          || (created.customKey && (created.library.get(created.customKey) !== created.customSource || created.customSource?.vertex !== created.customVertex
            || created.customSource.fragment !== created.customFragment || created.customSource.marker !== created.customMarker))
          || source.skinning !== created.skin || source.morphTargets !== created.morphTargets
          || source.instanceCount !== created.instanceCount || source.label !== created.label
          || (created.hasRange ? source.drawRange?.start !== created.rangeStart || source.drawRange.count !== created.rangeCount : source.drawRange !== undefined)
          || (created.skin && (source.skinning?.jointCount !== created.jointCount || source.skinning?.extraInfluences !== created.extraInfluences))) return false;
        const refs = created.targetRefs;
        if (refs) {
          if (created.morphTargets?.length !== refs.length) return false;
          for (let i = 0; i < refs.length; i += 1) {
            const ref = refs[i]!, t = created.morphTargets[i];
            if (t !== ref[0] || t.positions !== ref[1] || t.normals !== ref[2] || t.tangents !== ref[3]) return false;
          }
        }
        return sameNumbers(source.modelMatrix, created.snapModel)
          && sameNumbers(source.geometryMatrix, created.snapGeometry)
          && sameNumbers(source.normalMatrix, created.snapNormal)
          && sameNumbers(source.modelViewProjectionMatrix, created.snapMvp)
          && (created.immutableStaticInst
            ? source.instanceTransforms === created.snapInstTransformsRef && !created.staticInstBatch!.disposed && created.staticInstBatch!.sourceRevision === created.snapBatchRevision
            : sameNumbers(source.instanceTransforms, created.snapInstTransforms))
          && (created.immutableStaticColors
            ? source.instanceColors === created.snapInstColorsRef
            : sameNumbers(source.instanceColors, created.snapInstColors))
          && sameNumbers(source.morphWeights, created.snapMorphWeights)
          && sameNumbers(source.skinning?.matrices, created.snapSkinMatrices)
          && created.geometryValid() && created.shadowValid() && created.materialValid();
      }
    };
    const captured = created.epoch;
    created.epochCheck = () => created.epoch === captured && created.check();
    casterValidityMemo.set(source, created);
    return created.epochCheck;
  }
  rec.library = library;
  rec.epoch += 1;
  rec.geometry = geometry;
  rec.shadowGeometry = shadowGeometry;
  rec.material = material;
  rec.geometryValid = geometryValid;
  rec.shadowValid = shadowValid;
  rec.materialValid = materialValid;
  rec.customKey = customKey;
  rec.pointKey = pointKey;
  rec.distanceSource = distanceSource;
  rec.customSource = customSource;
  rec.customVertex = customVertex;
  rec.customFragment = customFragment;
  rec.customMarker = customMarker;
  rec.snapModel = copyNumberArraySnapshot(source.modelMatrix, rec.snapModel);
  rec.snapGeometry = copyNumberArraySnapshot(source.geometryMatrix, rec.snapGeometry);
  rec.snapNormal = copyNumberArraySnapshot(source.normalMatrix, rec.snapNormal);
  rec.snapMvp = copyNumberArraySnapshot(source.modelViewProjectionMatrix, rec.snapMvp);
  rec.staticInstBatch = staticInstBatch;
  rec.immutableStaticInst = immutableStaticInst;
  rec.snapBatchRevision = snapBatchRevision;
  rec.snapInstTransformsRef = snapInstTransformsRef;
  rec.immutableStaticColors = immutableStaticColors;
  rec.snapInstColorsRef = snapInstColorsRef;
  rec.snapInstTransforms = immutableStaticInst ? undefined : copyNumberArraySnapshot(source.instanceTransforms, rec.snapInstTransforms);
  rec.snapInstColors = immutableStaticColors ? undefined : copyNumberArraySnapshot(source.instanceColors, rec.snapInstColors);
  rec.snapMorphWeights = copyNumberArraySnapshot(source.morphWeights, rec.snapMorphWeights);
  rec.snapSkinMatrices = copyNumberArraySnapshot(source.skinning?.matrices, rec.snapSkinMatrices);
  rec.skin = skin;
  rec.morphTargets = morphTargets;
  rec.jointCount = jointCount;
  rec.extraInfluences = extraInfluences;
  rec.targetRefs = targetRefs;
  rec.instanceCount = source.instanceCount;
  rec.label = source.label;
  rec.hasRange = range !== undefined;
  rec.rangeStart = range?.start ?? 0;
  rec.rangeCount = range?.count ?? 0;
  const captured = rec.epoch;
  const targetRec = rec;
  rec.epochCheck = () => targetRec.epoch === captured && targetRec.check();
  return rec.epochCheck;
}

function captureDepthOptionsValidity(options: DepthPassOptions): () => boolean {
  const casters = [...options.casters];
  const matrices = [options.viewProjectionMatrix, options.depthViewMatrix, options.cameraPosition]
    .map((value) => value === undefined ? undefined : Array.from(value));
  const clippingPass = options.clippingPass, clippingPlaneLimit = options.clippingPlaneLimit;
  const checked = options.checkedSubmission, time = options.timeSeconds;
  const cullFixedShadowInstances = options.cullFixedShadowInstances;
  const resolver = options.variantResolver, features = options.depthVariantFeatures && [...options.depthVariantFeatures];
  const clipCallback = options.materialClippingFor, library = options.shaderLibrary;
  const convention = options.depthConvention && { ...options.depthConvention };
  const range = options.depthRange && { ...options.depthRange };
  const scissor = options.scissor && { ...options.scissor };
  return () => {
    const current = [options.viewProjectionMatrix, options.depthViewMatrix, options.cameraPosition];
    return options.casters.length === casters.length && casters.every((caster, index) => options.casters[index] === caster)
      && matrices.every((snapshot, index) => sameNumbers(current[index], snapshot))
      && options.clippingPass === clippingPass && options.clippingPlaneLimit === clippingPlaneLimit
      && options.checkedSubmission === checked && options.timeSeconds === time && options.variantResolver === resolver
      && options.cullFixedShadowInstances === cullFixedShadowInstances
      && options.materialClippingFor === clipCallback && options.shaderLibrary === library
      && (features ? options.depthVariantFeatures?.length === features.length && features.every((feature, index) => options.depthVariantFeatures?.[index] === feature) : options.depthVariantFeatures === undefined)
      && (convention ? options.depthConvention?.mode === convention.mode && options.depthConvention.clipRange === convention.clipRange
        && options.depthConvention.clearValue === convention.clearValue && options.depthConvention.compare === convention.compare : options.depthConvention === undefined)
      && (range ? options.depthRange?.near === range.near && options.depthRange.far === range.far : options.depthRange === undefined)
      && (scissor ? options.scissor?.x === scissor.x && options.scissor.y === scissor.y && options.scissor.width === scissor.width && options.scissor.height === scissor.height : options.scissor === undefined);
  };
}

export class DepthPass extends BaseRenderPass {
  /**
   * Depth shader modules, shared across `DepthPass` instances and keyed by shader library.
   *
   * `ShadowPass` constructs a **new `DepthPass` every time it renders**, so an instance-field cache
   * was discarded each frame and the depth shader was recompiled and relinked on every shadow pass.
   * WebGL shader compilation is a synchronous GPU stall: measured on the Aura Clash playable route,
   * that single per-frame recompile held the whole route at **2 FPS** with 97.8% of profiled time
   * outside JS, which in turn made every timing-based browser test miss its window.
   *
   * A `WeakMap` keyed by the library keeps the entry alive exactly as long as the library is, so a
   * long-lived renderer compiles the depth shader once while a disposed library is still collectable.
   * This mirrors the per-device/per-library cache `ForwardPass` already uses.
   */
  private static readonly shaderModules = new WeakMap<ShaderLibrary, ShaderModule>();

  /** GU47 E-D: compiled `castShadow` custom depth programs, per library and depth key (keys are content hashes). */
  private static readonly customShaderModules = new WeakMap<ShaderLibrary, Map<string, ShaderModule>>();
  private static readonly configuredShaderModules = new WeakMap<RenderDevice, WeakMap<ShaderLibrary, { revision: number; generation: number; modules: Map<string, ShaderModule> }>>();

  private readonly shaderLibrary: ShaderLibrary;
  private readonly material = new DepthMaterial();
  private frameSize: readonly [number, number] = [1, 1];
  private preparedSerial = 0;

  constructor(private readonly options: DepthPassOptions) {
    super("depth", [], ["depth"]);
    this.shaderLibrary = options.shaderLibrary ?? createLeanCoreShaderLibrary();
  }

  /** Conservative pre-clear gate for legacy devices without frame identity. */
  assertLegacyDepthFallback(context: RenderPassContext): void {
    if (this.options.checkedSubmission) requireCheckedSubmission(context.device);
    const callback = stableClippingProperty(this.options, "materialClippingFor");
    this.assertBatchClippingCallback(expandLogicalBatchItems(this.options.casters), callback);
    for (const caster of this.options.casters) {
      const members = batchMembersFor(caster);
      if (members) {
        if (members.every((member) => member.instanceTransforms !== undefined && member.instanceTransforms.length === 0)) continue;
        throw new RenderDeviceError("Legacy depth fallback cannot submit a packed caster", "DEPTH_LEGACY_FALLBACK_UNSUPPORTED", { label: caster.label });
      }
      if (caster.instanceTransforms !== undefined && caster.instanceTransforms.length === 0) continue;
      if (skipWebGPUPointDepthCaster(caster, context.device)) continue;
      if (isEnginePackedBatchItem(caster) || (caster as RenderItem & { readonly multiDraw?: unknown }).multiDraw !== undefined) {
        throw new RenderDeviceError("Legacy depth fallback cannot submit a packed caster", "DEPTH_LEGACY_FALLBACK_UNSUPPORTED", { label: caster.label });
      }
      if (callback) {
        throw new RenderDeviceError("Legacy depth fallback cannot snapshot a clipping callback", "DEPTH_LEGACY_FALLBACK_UNSUPPORTED");
      }
      assertStableDepthClippingInputs(caster, this.options);
      const base = caster.material instanceof MaterialInstance ? caster.material.baseMaterial : caster.material;
      const clip = createClippingBinding({
        inherited: caster.inheritedClipping, global: caster.globalClipping ?? this.options.globalClipping,
        material: caster.materialClipping ?? (base as (typeof base & { readonly clipping?: ClippingGroupInput }))?.clipping,
        pass: this.options.clippingPass ?? "shadow",
        primitive: caster.geometry.topology === "lines" ? "line" : caster.geometry.topology === "points" ? "point" : "mesh",
        backend: context.device.kind,
        maxPlanes: this.options.clippingPlaneLimit
      });
      if (clip.groups.length > 0) {
        throw new RenderDeviceError("Legacy depth fallback cannot safely submit clipped casters", "DEPTH_LEGACY_FALLBACK_UNSUPPORTED", { label: caster.label });
      }
      assertDepthClippingSupported(caster, clip, context.device);
      const selected = selectDepthCasterGeometry(caster, customDepthShaderKeyOf(caster.material));
      if (selected.geometry !== caster.geometry) assertDepthClippingSupported(selected, clip, context.device);
    }
  }

  execute(context: RenderPassContext): void {
    if (this.options.checkedSubmission) requireCheckedSubmission(context.device);
    this.preparedSerial += 1;
    this.frameSize = [Math.max(1, context.width), Math.max(1, context.height)];
    const entries = this.prepareEntries(context.device, false);
    try { this.drawEntries(context.device, entries); } finally { releasePreparedDepthEntries(entries); }
  }

  /** Snapshot all caster clipping before a caller clears its target. */
  prepare(context: RenderPassContext): PreparedDepthPlan {
    const token = context.device.activeFrameToken;
    if (typeof token !== "object" || token === null || context.device.disposed || context.device.contextLost) {
      throw new RenderDeviceError("Prepared depth requires an active frame identity", "DEPTH_PREPARED_FRAME_UNAVAILABLE");
    }
    if (this.options.checkedSubmission) requireCheckedSubmission(context.device);
    const generation = context.device.generation;
    // Resolve this shared registration before any sibling cascade plan records
    // the library revision; the first draw must not invalidate later plans.
    try { this.shaderLibrary.get(PRD02_DEPTH_SHADER_NAME); } catch { registerPrd02DepthShader(this.shaderLibrary); }
    const validOptions = captureDepthOptionsValidity(this.options);
    const revision = this.shaderLibrary.getRevision();
    const entries = this.prepareEntries(context.device, true);
    try {
      if (context.device.activeFrameToken !== token || context.device.disposed || context.device.contextLost
        || context.device.generation !== generation || !validOptions() || this.shaderLibrary.getRevision() !== revision || entries.some((entry) => !entry.valid?.())) {
        throw new RenderDeviceError("Depth inputs changed while preparing the plan", "DEPTH_PREPARED_PLAN_STALE");
      }
      const handle = new PreparedDepthHandle();
      preparedDepthStates.set(handle, {
        owner: this, device: context.device, frameToken: token, generation,
        width: context.width, height: context.height, serial: ++this.preparedSerial, entries,
        validOptions: () => validOptions() && this.shaderLibrary.getRevision() === revision, status: "ready"
      });
      return Object.freeze(handle);
    } catch (error) {
      releasePreparedDepthEntries(entries);
      throw error;
    }
  }

  /** Check a prepared plan immediately before clearing a target. */
  validatePrepared(context: RenderPassContext, plan: PreparedDepthPlan): void {
    const state = preparedDepthStates.get(plan);
    if (!state || state.owner !== this || state.device !== context.device || state.width !== context.width || state.height !== context.height) {
      throw new RenderDeviceError("Prepared depth plan does not match this pass or context", "DEPTH_PREPARED_PLAN_MISMATCH");
    }
    if (state.status !== "ready") throw new RenderDeviceError("Prepared depth plan was already consumed or disposed", "DEPTH_PREPARED_PLAN_CONSUMED");
    let valid = false;
    try {
      valid = state.serial === this.preparedSerial && !context.device.disposed && !context.device.contextLost
        && context.device.activeFrameToken === state.frameToken && context.device.generation === state.generation
        && state.validOptions() && state.entries.every((entry) => entry.valid?.() === true);
      if (valid) for (const entry of state.entries) {
        assertDepthClippingSupported(entry.source, entry.clip, context.device);
        this.assertCasterAlphaContract(entry.drawSource, context.device);
      }
    } catch { valid = false; }
    if (!valid) {
      plan.dispose();
      throw new RenderDeviceError("Prepared depth plan is stale", "DEPTH_PREPARED_PLAN_STALE");
    }
    if (this.options.checkedSubmission) requireCheckedSubmission(context.device);
  }

  /** Consume one prepared plan; the caller retains target setup/restoration. */
  executePrepared(context: RenderPassContext, plan: PreparedDepthPlan): void {
    this.validatePrepared(context, plan);
    const state = preparedDepthStates.get(plan)!;
    state.status = "consumed";
    this.frameSize = [Math.max(1, context.width), Math.max(1, context.height)];
    try { this.drawEntries(context.device, state.entries); } finally { releasePreparedDepthEntries(state.entries); }
  }

  private prepareEntries(device: RenderDevice, validateResources: boolean): PreparedDepthEntry[] {
    const entries: PreparedDepthEntry[] = [];
    try {
      const logarithmic = this.options.depthConvention?.mode === "logarithmic";
      // Resolve logical members and each clipping callback once before drawing.
      const casters = expandLogicalBatchItems(this.options.casters);
      this.assertBatchClippingCallback(casters, this.options.materialClippingFor);
      for (const source of casters) {
        if (skipWebGPUPointDepthCaster(source, device)) continue;
        const entry = this.preflightCasterClipping(device, source);
        if (entry) {
          entries.push(entry);
          if (validateResources) {
            const valid = captureCasterValidity(source, this.shaderLibrary);
            const base = source.material instanceof MaterialInstance ? source.material.baseMaterial : source.material;
            const side = base?.renderState.shadowCullMode;
            entries[entries.length - 1] = {
              ...entry,
              valid: this.options.shadowCasterSide ? () => base?.renderState.shadowCullMode === side && valid() : valid
            };
          }
        }
      }
      if (logarithmic && entries.length > 0) this.logDepthUniforms();
      // Later callbacks may have changed an earlier caster or graph source.
      for (const entry of entries) {
        if (entry.valid && !entry.valid()) throw new RenderDeviceError("Depth caster changed during preflight", "DEPTH_PREPARED_PLAN_STALE");
        assertDepthClippingSupported(entry.source, entry.clip, device);
        this.assertCustomDepthContract(entry.source, entry.clip, logarithmic);
        this.assertCasterAlphaContract(entry.drawSource, device);
      }
      return entries;
    } catch (error) {
      releasePreparedDepthEntries(entries);
      throw error;
    }
  }

  private drawEntries(device: RenderDevice, entries: readonly PreparedDepthEntry[]): void {
    // WebGPU records the caster loop into one command encoder (RenderDevice.beginDrawBatch); WebGL2 has no window.
    device.beginDrawBatch?.();
    try {
      for (const entry of drawPlainShadowCasters(device, this.options, entries, (count) => { this.submittedDraws += count; })) this.drawCaster(device, entry.drawSource, entry.clip);
    } finally {
      device.endDrawBatch?.();
    }
  }

  private assertBatchClippingCallback(casters: readonly RenderItem[], callback: unknown): void {
    if (callback && casters.some(isEngineBatchInstanceItem)) {
      throw new RenderDeviceError("Per-member materialClippingFor is unavailable for batched instances", "BATCH_MATERIAL_CLIPPING_CALLBACK_UNSUPPORTED");
    }
  }

  private assertCustomDepthContract(source: RenderItem, clip: ClippingBinding, logarithmic: boolean): void {
    const base = source.material instanceof MaterialInstance ? source.material.baseMaterial : source.material;
    const key = customDepthShaderKeyOf(source.material, !!this.options.shadowPoint);
    if (!key || (base instanceof PortableShaderMaterial && base.graphMaterial) || (clip.groups.length === 0 && !logarithmic)) return;
    // A masked caster on the default opaque depth program draws a program derived from its forward pair instead, which
    // carries the forward clipping stage and its own logarithmic encoding (drawCustomCaster checks that program).
    if (base && customDepthIsDefaultOpaque(key) && (maskedCaster(source, (this.options.clippingPass ?? "shadow") === "shadow")
      || customForwardDiscards(base.shaderKey))) return;
    const reflected = reflectShaderSources(this.shaderLibrary.compileSource(key)).uniforms;
    const clipUniforms = ["u_a3dClipPlanes", "u_a3dClipGroups", "u_a3dClipGroupCount", "u_a3dClipModel"];
    const logUniforms = ["u_a3dLogDepthView", "u_a3dLogDepthRange", "u_a3dClipModel"];
    if ((clip.groups.length > 0 && clipUniforms.some((name) => !reflected.has(name))) || (logarithmic && logUniforms.some((name) => !reflected.has(name)))) {
      throw new RenderDeviceError("Custom depth shader does not provide the requested clipping/depth contract", "DEPTH_CUSTOM_SHADER_CONTRACT_MISSING", { key });
    }
  }

  private multisampleDepth(device: RenderDevice): boolean {
    return this.options.clippingPass === "depth" && (device.getRenderTarget?.()?.sampleCount ?? 1) > 1;
  }

  private assertCasterAlphaContract(source: RenderItem, device: RenderDevice): void {
    assertAlphaRasterCamera(source, device, (this.options.clippingPass ?? "shadow") === "shadow");
    const material = source.material;
    const alphaHash = casterAlphaHash(source, (this.options.clippingPass ?? "shadow") === "shadow");
    const cutoff = material?.getParameter("u_alphaCutoff");
    const alphaTest = typeof cutoff === "number" && cutoff > 0;
    // Custom casters cut their coverage through a depth program derived from their forward pair (customCasterAlpha).
    if (customDepthShaderKeyOf(material)) return;
    if (!alphaTest && !alphaHash) return;
    // Nor does a caster drawn by its own forward pair read the masked depth inputs: `u_baseColor` is the author's there
    // (a `color3` in a `material.custom`, drawn into the depth-of-field lens depth).
    if (legacyForwardDerivedProgram(source, device)) return;
    const key: ShadowCasterVariantKey = { skinning: 0, skinningTexture: false, morphTargets: false, instanced: Boolean(source.instanceTransforms),
      batched: false, alphaTest, alphaHash, doubleSided: false, features: {} };
    const selected = depthAlphaVariantForItem(source, key, device, this.multisampleDepth(device));
    if (selected.alphaTest || selected.alphaHash) depthAlphaUniformsForItem(source, selected, this.options.viewProjectionMatrix);
  }

  private submittedDraws = 0;
  /** Successful depth submissions, after instance expansion and culling. */
  get drawCount(): number { return this.submittedDraws; }

  private shadowDraw(item: RenderItem, draw: () => void): void {
    if (this.options.clippingPass === "picking" || this.options.clippingPass === "depth" || (!item.onBeforeShadow && !item.onAfterShadow)) {
      draw();
      this.submittedDraws++;
      return;
    }
    // Caster callbacks may change any caster's inputs: masked-depth answers from before them are not reused.
    advanceCasterInputEpoch();
    item.onBeforeShadow?.(item);
    advanceCasterInputEpoch();
    try { draw(); this.submittedDraws++; } finally { item.onAfterShadow?.(item); advanceCasterInputEpoch(); }
  }

  private submitDraw(device: RenderDevice, command: DrawCommand): void {
    if (this.options.checkedSubmission) {
      requireCheckedSubmission(device).call(device, command);
    } else {
      device.draw(command);
    }
  }

  private preflightCasterClipping(device: RenderDevice, source: RenderItem): PreparedDepthEntry | undefined {
    if (source.instanceTransforms !== undefined && source.instanceTransforms.length === 0) return undefined;
    const hasMorph = source.morphTargets !== undefined || source.morphWeights !== undefined;
    // Callbacks see the deformed geometry. Retain an independent copy because
    // persistent morph scratch can be shared by different casters or plans.
    if (hasMorph && this.options.materialClippingFor) {
      const geometry = resolveRenderGeometry(source);
      try {
        const prepared = { ...source, geometry, shadowGeometry: undefined, morphTargets: undefined, morphWeights: undefined };
        const clip = this.resolveCasterClipping(device, source, prepared);
        const ownedGeometry = snapshotDepthGeometry(geometry);
        return { source, drawSource: { ...prepared, geometry: ownedGeometry }, clip, ownedGeometry };
      } finally {
        if (geometry !== source.geometry) geometry.dispose();
      }
    }
    const prepared = hasMorph ? { ...source, shadowGeometry: undefined, morphTargets: undefined, morphWeights: undefined } : source;
    return { source, drawSource: source, clip: this.resolveCasterClipping(device, source, prepared) };
  }

  private resolveCasterClipping(device: RenderDevice, source: RenderItem, prepared: RenderItem): ReturnType<typeof createClippingBinding> {
    const caster = selectDepthCasterGeometry(prepared, customDepthShaderKeyOf(prepared.material));
    const base = caster.material instanceof MaterialInstance ? caster.material.baseMaterial : caster.material;
    const materialClipping = this.options.materialClippingFor?.(caster) ?? caster.materialClipping
      ?? (base as (typeof base & { readonly clipping?: ClippingGroupInput }))?.clipping;
    const clip = createClippingBinding({
      inherited: caster.inheritedClipping, global: caster.globalClipping ?? this.options.globalClipping,
      material: materialClipping,
      pass: this.options.clippingPass ?? "shadow",
      primitive: caster.geometry.topology === "lines" ? "line" : caster.geometry.topology === "points" ? "point" : "mesh",
      backend: device.kind,
      maxPlanes: this.options.clippingPlaneLimit
    });
    assertDepthClippingSupported(source, clip, device);
    if ((clip.groups.length > 0 || lineProgramFor(source) || alphaSpecializedDraw(source, (this.options.clippingPass ?? "shadow") === "shadow") === "line")
      && specializedClippedPrimitive(source, DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME) === "line"
      && !certifiedDepthLineSource(this.shaderLibrary)) {
      throw new RenderDeviceError("Clipped screen-space line depth requires an authenticated line shader source", "DEPTH_CLIPPING_PROGRAM_UNSUPPORTED", { label: source.label });
    }
    // A shadow proxy may have a different primitive than the visible geometry.
    // Check both: the original retains batch provenance, while the selected
    // geometry determines the shader behavior that will actually be submitted.
    if (caster.geometry !== source.geometry) assertDepthClippingSupported(caster, clip, device);
    return clip;
  }

  private drawCaster(device: RenderDevice, source: RenderItem, clip: ReturnType<typeof createClippingBinding>): void {
    // Match forward rendering: an explicitly empty transform list is invisible.
    if (source.instanceTransforms !== undefined && source.instanceTransforms.length === 0) return;
    // Alpha-tested / alpha-hashed points, sprites and lines re-expand from their raster camera so the depth cuts out the
    // forward footprint (see depthAlphaNeedsRasterCamera); clipped ones always take the specialized path.
    const alphaSpecialized = alphaSpecializedDraw(source, (this.options.clippingPass ?? "shadow") === "shadow", device);
    const specialized = alphaSpecialized ?? (clip.groups.length > 0 || lineProgramFor(source)
      ? specializedClippedPrimitive(source, DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME) : undefined);
    if (specialized) {
      this.drawClippedSpecialized(device, source, clip, specialized);
      return;
    }
    const instanceCount = depthInstanceCount(source);
    const base = source.material instanceof MaterialInstance ? source.material.baseMaterial : source.material;
    if (source.instanceTransforms && source.instanceTransforms !== SINGLE_IDENTITY_INSTANCE
      && (shadowCasterCullMode(this.options, base) ?? base?.renderState.cullMode) !== "none"
      && instancedItemNeedsPerInstanceCullState(source, depthUsesGeometryMatrix(source))) {
      if (hasInstanceVertexStreams(source)) throw new RenderDeviceError("Per-instance vertex streams cannot be expanded for mixed culling", "INSTANCE_STREAM_EXPANSION_UNSUPPORTED", { label: source.label });
      const model = toMat4(source.modelMatrix ?? identityMat4(), source.label);
      const sourceMvp = source.modelViewProjectionMatrix === undefined ? undefined : toMat4(source.modelViewProjectionMatrix, source.label);
      const transforms = source.instanceTransforms;
      // An instance keeps its own colour as a one-instance caster, so its alpha still cuts its shadow (member alpha).
      const colors = maskedCaster(source, (this.options.clippingPass ?? "shadow") === "shadow") ? depthInstanceColors(source) : undefined;
      for (let index = 0; index < instanceCount; index += 1) {
        const instance = Array.from(transforms.slice(index * 16, index * 16 + 16)) as Mat4;
        const color = colors?.subarray(index * 4, index * 4 + 4);
        const expanded: RenderItem = {
          ...source,
          label: source.label ? `${source.label}#instance-${index}` : undefined,
          modelMatrix: multiplyMat4(model, instance),
          modelViewProjectionMatrix: sourceMvp ? multiplyMat4(sourceMvp, instance) : undefined,
          // The identity instance is not expanded again (its model already carries the mirrored instance).
          instanceTransforms: color && color[3] !== 1 ? SINGLE_IDENTITY_INSTANCE : undefined,
          instanceColors: color && color[3] !== 1 ? Float32Array.from(color) : undefined,
          instanceAttributes: color && color[3] !== 1 ? undefined : source.instanceAttributes,
          instanceCount: undefined,
          normalMatrix: undefined
        };
        this.drawCaster(device, expanded, clip);
      }
      return;
    }
    if (source.morphTargets !== undefined || source.morphWeights !== undefined) {
      // Mirror the forward CPU morph fallback before skinning/instancing. Do
      // not use the coarse shadow proxy for animated geometry or apply the
      // morph twice in a later feature. The scratch implementation can safely
      // make dispose a no-op while a transient result releases its buffers.
      const geometry = resolveRenderGeometry(source);
      try {
        this.drawPreparedCaster(device, { ...source, geometry, shadowGeometry: undefined, morphTargets: undefined, morphWeights: undefined }, instanceCount, clip);
      } finally {
        if (geometry !== source.geometry) geometry.dispose();
      }
      return;
    }
    this.drawPreparedCaster(device, source, instanceCount, clip);
  }

  /**
   * Clipped points, billboard sprites and screen-space lines reproduce the
   * forward primitive's own clipping semantics (see SpecializedClippedDepth).
   */
  private drawClippedSpecialized(device: RenderDevice, source: RenderItem, clip: ClippingBinding, primitive: "point" | "sprite" | "line"): void {
    const alpha = alphaSpecializedDraw(source, (this.options.clippingPass ?? "shadow") === "shadow", device);
    // Clipping keeps its own single-draw contract; an unclipped masked caster may be instanced or deformed.
    if (clip.groups.length > 0 || !alpha) assertSpecializedClippedDepthItem(source, primitive, clip);
    if (primitive === "line") {
      this.drawClippedLine(device, source, clip);
      return;
    }
    if (primitive === "sprite" && alpha === "sprite" && source.instanceTransforms !== undefined && source.instanceTransforms !== SINGLE_IDENTITY_INSTANCE) {
      // Instanced generated sprites face the camera per instance: expand each one at its own model, with its own colour.
      const model = toMat4(source.modelMatrix ?? identityMat4(), source.label);
      const colors = depthInstanceColors(source);
      for (let index = 0; index < depthInstanceCount(source); index += 1) {
        const instance = Array.from(source.instanceTransforms.slice(index * 16, index * 16 + 16)) as Mat4;
        const color = colors?.subarray(index * 4, index * 4 + 4);
        const translucent = color !== undefined && color[3] !== 1;
        this.drawClippedSpecialized(device, { ...source, label: source.label ? `${source.label}#instance-${index}` : undefined,
          modelMatrix: multiplyMat4(model, instance), modelViewProjectionMatrix: undefined, normalMatrix: undefined, instanceCount: undefined,
          instanceTransforms: translucent ? SINGLE_IDENTITY_INSTANCE : undefined, instanceColors: translucent ? Float32Array.from(color) : undefined }, clip, "sprite");
      }
      return;
    }
    if (primitive === "point" && alpha === "point") {
      // Pre-expanded index quads (u_pointQuad) are read back as their points first.
      const quadded = source.geometry.topology === "triangles";
      if (quadded && resolveDepthDrawRange(source.geometry, source.drawRange).count < 6) return;
      const pointsGeometry = quadded ? pointsFromIndexQuads(source.geometry, resolveDepthDrawRange(source.geometry, source.drawRange)) : source.geometry;
      const pointSource = quadded ? { ...source, geometry: pointsGeometry, drawRange: undefined } : source;
      const range = resolveDepthDrawRange(pointsGeometry, pointSource.drawRange);
      // Masked points: keep the retained points (by centre, as forward clips them) and cut their quads out.
      const retained = clip.groups.length > 0 ? retainClippedPoints(pointSource, clip, range) : undefined;
      try {
        if (clip.groups.length > 0 && !retained) return;
        this.drawPointQuads(device, pointSource, retained ?? pointsGeometry, retained ? resolveDepthDrawRange(retained, undefined) : range, !!retained || quadded);
      } finally { retained?.dispose(); if (quadded) pointsGeometry.dispose(); }
      return;
    }
    const range = resolveDepthDrawRange(source.geometry, source.drawRange);
    const transient = primitive === "point"
      ? { geometry: retainClippedPoints(source, clip, range), modelMatrix: undefined }
      : expandClippedSprite(source, resolveClippingRasterCamera(source), range);
    const geometry = transient.geometry;
    // Every point was clipped: nothing remains to cast depth.
    if (!geometry) return;
    try {
      const caster: RenderItem = {
        ...source,
        geometry,
        shadowGeometry: undefined,
        drawRange: undefined,
        ...(transient.modelMatrix ? { modelMatrix: transient.modelMatrix, normalMatrix: undefined, modelViewProjectionMatrix: undefined } : {})
      };
      // Points were removed by their centres on the CPU; sprite corners are
      // clipped per fragment by the ordinary clipped depth program.
      const drawClip = primitive === "point" ? { ...clip, planes: new Float32Array(0), groups: [] } : clip;
      this.drawPreparedCaster(device, caster, 1, drawClip);
    } finally {
      geometry.dispose();
    }
  }

  /** Draw a clipped screen-space line with its forward expansion and this pass's projection. */
  private drawClippedLine(device: RenderDevice, source: RenderItem, clip: ClippingBinding): void {
    const material = source.material!;
    const camera = resolveClippingRasterCamera(source);
    const convention = this.options.depthConvention;
    if (device.kind === "webgl2" || device.kind === "webgpu") assertSpecializedLineDepthClipRange(device.kind, convention?.clipRange ?? "minus-one-to-one");
    const logarithmic = convention?.mode === "logarithmic";
    const log = logarithmic ? this.logDepthUniforms() : undefined;
    const alpha = maskedCaster(source, (this.options.clippingPass ?? "shadow") === "shadow");
    const shader = this.getClippedLineShader(device, logarithmic, lineProgramFor(source), alpha);
    const { model, modelViewProjection, inverse } = clippedLineDepthTransforms(source, camera);
    const uniforms = new Map<string, UniformValue>(material.parameterSnapshot() as ReadonlyMap<string, UniformValue>);
    uniforms.set("u_modelMatrix", model);
    uniforms.set("u_viewMatrix", camera.view);
    uniforms.set("u_projectionMatrix", camera.projection);
    uniforms.set("u_modelViewProjection", modelViewProjection);
    uniforms.set(LINE_CLIP_INVERSE_TRANSFORM, inverse);
    uniforms.set("u_a3dDepthViewProjection", toMat4(this.options.viewProjectionMatrix ?? identityMat4(), source.label));
    uniforms.set("u_a3dClipRange", convention?.clipRange === "zero-to-one" ? 1 : 0);
    for (const [name, value] of createClippingUniforms(clip)) uniforms.set(name, value);
    if (log) {
      uniforms.set("u_a3dLogDepthView", log.view);
      uniforms.set("u_a3dLogDepthRange", log.range);
    }
    if (alpha) {
      const cutoff = material.getParameter("u_alphaCutoff");
      uniforms.set("u_a3dDepthAlphaCutoff", typeof cutoff === "number" && Number.isFinite(cutoff) && cutoff > 0 ? cutoff : 0);
      uniforms.set("u_a3dDepthAlphaHash", casterAlphaHash(source, (this.options.clippingPass ?? "shadow") === "shadow") ? 1 : 0);
      applyForwardDrawHooksToDepth(source, shader, (name, value) => uniforms.set(name, value));
    }
    const geometry = source.geometry;
    const range = resolveDepthDrawRange(geometry, source.drawRange ?? geometry.drawRange);
    const vertexBuffers = geometry.uploadVertexBuffers(device, 1);
    const vertexBuffer = vertexBuffers[0];
    if (!vertexBuffer) throw new RenderDeviceError("Geometry has no primary vertex stream", "MISSING_VERTEX_BUFFER", {});
    const indexBuffer = geometry.indexBuffer?.upload(device);
    const command: DrawCommand = {
      label: source.label ?? "clipped-line-caster",
      topology: geometry.topology,
      vertexBuffer,
      vertexBuffers,
      vertexFormat: geometry.vertexBuffer.format,
      vertexCount: indexBuffer ? geometry.vertexBuffer.vertexCount : range.count,
      ...(indexBuffer === undefined && range.start > 0 ? { firstVertex: range.start } : {}),
      shader,
      uniforms,
      // Lines are double-sided in forward; keep both windings in depth.
      renderState: depthRenderState(this.options.scissor, "none", convention)
    };
    if (indexBuffer) {
      Object.assign(command, {
        indexBuffer,
        indexType: geometry.indexBuffer?.type,
        indexCount: range.count,
        ...(range.start > 0 ? { firstIndex: range.start } : {})
      });
    }
    this.shadowDraw(source, () => this.submitDraw(device, command));
  }

  /**
   * Masked point casters: one quad per point, expanded in the scene raster camera's clip space by the forward pixel size
   * and projected with this pass's view-projection, cut by the round footprint, the point map, the billboard mask and
   * the alpha inputs (shadows/PointQuadDepth.ts). `geometry` is the source points or, when clipped, the retained ones
   * (`transient`: expanded once and disposed after the draw). Morphed points are morphed on the CPU first and skinned
   * points skinned on the CPU (`skinPoints`), as the forward vertex stage deforms them; each instance draws at
   * `model * instance * geometryMatrix` with its instance colour's alpha multiplied into the base alpha.
   */
  private drawPointQuads(device: RenderDevice, source: RenderItem, sourceGeometry: Geometry, sourceRange: { readonly start: number; readonly count: number }, sourceTransient: boolean): void {
    const material = source.material!;
    const morphed = source.morphTargets !== undefined || source.morphWeights !== undefined
      ? resolveRenderGeometry({ ...source, geometry: sourceGeometry }) : sourceGeometry;
    const skinned = source.skinning ? skinPoints(morphed, morphed === sourceGeometry ? sourceRange : resolveDepthDrawRange(morphed, undefined), source.skinning) : undefined;
    const geometry = skinned ?? morphed;
    const range = skinned ? { start: 0, count: skinned.vertexBuffer.vertexCount } : morphed === sourceGeometry ? sourceRange : resolveDepthDrawRange(morphed, undefined);
    const transient = sourceTransient || geometry !== sourceGeometry;
    try { this.drawPointQuadsFor(device, source, material, geometry, range, transient); }
    finally {
      skinned?.dispose();
      if (morphed !== sourceGeometry) morphed.dispose();
    }
  }

  private drawPointQuadsFor(device: RenderDevice, source: RenderItem, material: NonNullable<RenderItem["material"]>, geometry: Geometry,
    range: { readonly start: number; readonly count: number }, transient: boolean): void {
    const camera = resolveClippingRasterCamera(source);
    const viewport = camera.viewport!;
    const scene = pointSceneTransforms(camera.view, camera.projection, (matrix) => invertMat4(matrix) as Mat4, multiplyMat4);
    // A singular scene projection gives no point a forward footprint, so nothing is drawn and nothing casts.
    if (!scene || range.count === 0) return;
    const shadow = (this.options.clippingPass ?? "shadow") === "shadow";
    const cutoffValue = material.getParameter("u_alphaCutoff");
    const cutoff = typeof cutoffValue === "number" && Number.isFinite(cutoffValue) && cutoffValue > 0 ? cutoffValue : 0;
    const key = depthAlphaVariantForItem(source, { skinning: 0, skinningTexture: false, morphTargets: false, instanced: source.instanceTransforms !== undefined, batched: false,
      alphaTest: cutoff > 0, alphaHash: casterAlphaHash(source, shadow), doubleSided: true, features: {} }, device, false);
    const generated = forwardUsesGeneratedProgram(source, device);
    const number = (name: string, fallback: number): number => {
      const value = material.getParameter(name);
      return typeof value === "number" && Number.isFinite(value) ? value : fallback;
    };
    const texture = (name: string): TextureBinding | undefined => {
      const value = material.getParameter(name);
      return isTextureBinding(value) && value.texture && value.validate().ok ? value : undefined;
    };
    const map = generated ? texture("u_pointMap") : undefined;
    const mask = generated ? texture("u_billboardMask") : undefined;
    const logarithmic = this.options.depthConvention?.mode === "logarithmic";
    const variant: PointQuadDepthVariant = {
      round: number("u_roundPoints", 0) === 1,
      map: map !== undefined,
      transformed: map !== undefined && number("u_pointTransformed", 0) === 1,
      mask: mask !== undefined,
      vertexAlpha: key.features["prd02.depthAlphaVertex"] === true && geometry.vertexBuffer.format.hasAttribute("color"),
      attenuated: generated && number("u_pointSizeAttenuation", 0) === 1,
      uncapped: number("u_pointUncapped", 0) === 1,
      hash: key.alphaHash,
      logarithmic
    };
    const shader = pointQuadDepthProgram(device, variant);
    const quads = transient ? expandPointQuads(geometry, range, variant.vertexAlpha) : pointQuadGeometry(geometry, range, variant.vertexAlpha);
    try {
      const baseValue = material.getParameter("u_baseColor");
      const baseColor = baseValue !== undefined && !isTextureBinding(baseValue) && typeof baseValue !== "number" && baseValue.length === 4
        ? Array.from(baseValue) : [1, 1, 1, 1];
      const model = toMat4(source.modelMatrix ?? identityMat4(), source.label);
      const geometryMatrix = source.geometryMatrix ? toMat4(source.geometryMatrix, source.label) : SHARED_IDENTITY_MAT4;
      const uniforms = new Map<string, UniformValue>([
        ["u_modelMatrix", multiplyMat4(model, geometryMatrix)],
        ["u_a3dPointSceneViewProjection", scene.viewProjection],
        ["u_a3dPointSceneInverseViewProjection", scene.inverse],
        ["u_a3dDepthViewProjection", toMat4(this.options.viewProjectionMatrix ?? identityMat4(), source.label)],
        ["u_a3dPointRaster", [number("u_pointSize", 1), viewport[0], viewport[1], number("u_pointMaxScreen", 0.12)]],
        ["u_a3dClipRange", this.options.depthConvention?.clipRange === "zero-to-one" ? 1 : 0],
        ["u_baseColor", baseColor],
        ["u_alphaCutoff", key.alphaTest ? cutoff : 0]
      ]);
      if (map) {
        uniforms.set("u_pointMap", map);
        if (variant.transformed) for (const suffix of ["Offset", "Scale", "Rotation"] as const) {
          const value = material.getParameter(`u_pointMap${suffix}`);
          uniforms.set(`u_pointMap${suffix}`, value !== undefined && !isTextureBinding(value) ? value : suffix === "Scale" ? [1, 1] : suffix === "Offset" ? [0, 0] : 0);
        }
      }
      if (mask) {
        uniforms.set("u_billboardMask", mask);
        for (const suffix of ["Offset", "Scale", "Rotation"] as const) {
          const value = material.getParameter(`u_billboardMask${suffix}`);
          uniforms.set(`u_billboardMask${suffix}`, value !== undefined && !isTextureBinding(value) ? value : suffix === "Scale" ? [1, 1] : suffix === "Offset" ? [0, 0] : 0);
        }
      }
      if (logarithmic) {
        const { view, range: logRange } = this.logDepthUniforms();
        uniforms.set("u_a3dLogDepthView", view);
        uniforms.set("u_a3dLogDepthRange", logRange);
      }
      applyForwardDrawHooksToDepth(source, shader, (name, value) => uniforms.set(name, value));
      const vertexBuffers = quads.uploadVertexBuffers(device, 1);
      const vertexBuffer = vertexBuffers[0];
      if (!vertexBuffer) throw new RenderDeviceError("Geometry has no primary vertex stream", "MISSING_VERTEX_BUFFER", {});
      const transforms = source.instanceTransforms;
      const instances = transforms ? depthInstanceCount(source) : 1;
      const colors = transforms ? depthInstanceColors(source) : undefined;
      for (let index = 0; index < instances; index += 1) {
        const drawUniforms = instances > 1 || transforms ? new Map(uniforms) : uniforms;
        if (transforms) {
          const instance = Array.from(transforms.slice(index * 16, index * 16 + 16)) as Mat4;
          drawUniforms.set("u_modelMatrix", multiplyMat4(multiplyMat4(model, instance), geometryMatrix));
          const alpha = colors?.[index * 4 + 3] ?? 1;
          drawUniforms.set("u_baseColor", [baseColor[0]!, baseColor[1]!, baseColor[2]!, baseColor[3]! * alpha]);
        }
        const command: DrawCommand = {
          label: `${source.label ?? "point-caster"}:point-quads${transforms ? `#${index}` : ""}`,
          topology: "triangles",
          vertexBuffer,
          vertexBuffers,
          vertexFormat: quads.vertexBuffer.format,
          vertexCount: range.count * 6,
          shader,
          uniforms: drawUniforms,
          renderState: depthRenderState(this.options.scissor, "none", this.options.depthConvention)
        };
        this.shadowDraw(source, () => this.submitDraw(device, command));
      }
    } finally {
      if (transient) quads.dispose();
    }
  }

  private getClippedLineShader(device: RenderDevice, logarithmic: boolean, program?: LineProgram, alpha = false): RenderShaderProgram {
    const revision = this.shaderLibrary.getRevision();
    const generation = device.generation ?? 0;
    let libraries = DepthPass.configuredShaderModules.get(device);
    if (!libraries) { libraries = new WeakMap(); DepthPass.configuredShaderModules.set(device, libraries); }
    let cache = libraries.get(this.shaderLibrary);
    if (!cache) {
      cache = { revision, generation, modules: new Map() };
      libraries.set(this.shaderLibrary, cache);
    } else if (cache.revision !== revision || cache.generation !== generation) {
      for (const old of cache.modules.values()) old.dispose();
      cache.modules.clear();
      cache.revision = revision;
      cache.generation = generation;
    }
    const key = `line:${logarithmic ? 1 : 0}:${alpha ? 1 : 0}:${program?.key ?? ""}`;
    let module = cache.modules.get(key);
    if (!module) {
      const line = certifiedDepthLineSource(this.shaderLibrary);
      if (!line) throw new RenderDeviceError("Clipped screen-space line depth requires an authenticated line shader source", "DEPTH_CLIPPING_PROGRAM_UNSUPPORTED", {});
      module = new ShaderModule(applyLineNodes(createSpecializedLineDepthShader(createClippedScreenSpaceLineShader(line), { logarithmic, alpha }), program));
      cache.modules.set(key, module);
    }
    return module.compile(device);
  }

  private drawPreparedCaster(device: RenderDevice, source: RenderItem, instanceCount: number, clip: ReturnType<typeof createClippingBinding>): void {
    // A resolver or depth-feature binder can run between preflight and draw.
    // Retain the inputs for the single-instance alpha path so such a callback
    // cannot mix an old transform/program with a new member color.
    const needsSingleInstanceAlpha = source.instanceTransforms?.length === 16 && source.instanceColors?.length === 4
      && source.instanceColors[3] !== 1;
    const initialAlphaCutoff = needsSingleInstanceAlpha ? source.material?.getParameter("u_alphaCutoff") : undefined;
    const singleInstanceInputsValid = typeof initialAlphaCutoff === "number" && initialAlphaCutoff > 0
      ? captureCasterValidity(source, this.shaderLibrary) : undefined;
    // A `castShadow` custom caster keeps its real geometry: the author's vertex stage reads its attributes.
    let customKey = customDepthShaderKeyOf(source.material, !!this.options.shadowPoint);
    const sourceBase = source.material instanceof MaterialInstance ? source.material.baseMaterial : source.material;
    const graphMaterial = sourceBase as GraphDepthMaterial | undefined;
    if (graphMaterial?.graphRequiresWebGPU && device.kind !== "webgpu") {
      throw new RenderDeviceError("Shader graph storage resources require WebGPU", "GRAPH_STORAGE_BACKEND_UNSUPPORTED", { label: source.label });
    }
    if (source.skinning && (graphMaterial?.graphMaterial || graphMaterial?.graphSkinningDepthShaderKeys) && !sourceBase?.disposed) {
      const inputs = graphDepthJointInputs(source, device);
      validateGraphDepthSkinning(source);
      customKey = graphSkinningDepthKey(source, graphMaterial, inputs, !!this.options.shadowPoint);
    }
    let customAlpha = customKey ? this.customCasterAlpha(device, source, sourceBase, customKey, clip) : undefined;
    if (!customKey && sourceBase) {
      // A masked caster drawn by a forward library program outside the known legacy set: its own forward pair, wrapped to
      // cut its output alpha (shadows/CustomAlphaDepth.ts), is the depth program.
      const derived = this.legacyForwardAlpha(device, source, sourceBase);
      if (derived) { customKey = derived.key; customAlpha = derived; }
    }
    // A derived alpha program inherits the clipping stage of the certified forward program it wraps (checked there).
    if (clip.groups.length > 0 && !customAlpha && (graphMaterial?.graphMaterial || (sourceBase instanceof PortableShaderMaterial && sourceBase.pairedClipping))
      && (!PortableShaderMaterial.hasGraphClippingContract(graphMaterial)
        || (customKey !== undefined && !PortableShaderMaterial.hasGraphClippingContract(graphMaterial, customKey, "depth")))) {
      throw new RenderDeviceError("The selected graph depth shader does not preserve clipping", "DEPTH_CLIPPING_PROGRAM_UNSUPPORTED", { label: source.label, key: customKey });
    }
    if (customAlpha) customKey = customAlpha.key;
    if (customKey && device.kind === "webgpu" && graphMaterial?.graphMaterial) {
      const locations: Readonly<Record<string, number>> = { a_position: 0, a_normal: 1, a_uv: 2, a_uv1: 7, a_uv2: 13 };
      for (const name of graphMaterial.requiredAttributes) {
        const location = locations[name];
        if (location === undefined) continue;
        const attribute = source.geometry.vertexBuffer.format.attributes.find((candidate) => candidate.shaderName === name || `a_${candidate.semantic}` === name);
        if (!attribute || attribute.shaderLocation !== location || (name === "a_uv2" && (attribute.integer || (attribute.components !== 2 && attribute.components !== 4)))) {
          throw new RenderDeviceError("Graph depth geometry has an incompatible attribute location", "GRAPH_VERTEX_LOCATION_UNSUPPORTED", { label: source.label, attribute: name, location });
        }
      }
    }
    if (graphMaterial?.graphRequiresWebGPU && !graphMaterial.graphStorageBindings) {
      throw new RenderDeviceError("Shader graph storage bindings are unavailable", "GRAPH_STORAGE_BINDINGS_UNAVAILABLE", { label: source.label });
    }
    // A derived alpha program runs the forward stages, so it binds the forward storage layouts.
    const nativeStorageBindings = graphMaterial?.graphRequiresWebGPU ? graphMaterial.graphStorageBindings?.(customAlpha ? "forward" : "depth") : undefined;
    if (nativeStorageBindings?.length && !customKey) {
      throw new RenderDeviceError("Shader graph storage displacement has no matching depth shader", "GRAPH_STORAGE_DEPTH_SHADER_MISSING", { label: source.label });
    }
    const caster = selectDepthCasterGeometry(source, customKey);
    const geometryMatrix: Mat4 = caster.geometryMatrix ? toMat4(caster.geometryMatrix, caster.label) : SHARED_IDENTITY_MAT4;
    const hasGeometryTransform = caster.geometryMatrix !== undefined && geometryMatrix.some((value, index) => value !== (index % 5 === 0 ? 1 : 0));
    const base = caster.material instanceof MaterialInstance ? caster.material.baseMaterial : caster.material;
    const clipping = clip.groups.length > 0;
    const logarithmic = this.options.depthConvention?.mode === "logarithmic";
    if (logarithmic) this.logDepthUniforms(); // Validate before submitting any draw.
    // RenderItem.gpuStreams.vertex: shadows/depth draw the producer's buffer, the same data the forward pass draws.
    const gpuVertex = caster.geometry === source.geometry && source.gpuStreams?.vertex?.byteLength === caster.geometry.vertexBuffer.byteLength
      ? resolveGpuStreamBuffer(device, source.gpuStreams.vertex) : undefined;
    const uploaded = caster.geometry.uploadVertexBuffers(device, instanceCount);
    const vertexBuffers = gpuVertex ? [gpuVertex, ...uploaded.slice(1)] : uploaded;
    const vertexBuffer = vertexBuffers[0];
    if (!vertexBuffer) throw new RenderDeviceError("Geometry has no primary vertex stream", "MISSING_VERTEX_BUFFER", {});
    const indexBuffer = caster.geometry.indexBuffer?.upload(device);
    const drawRange = resolveDepthDrawRange(caster.geometry, caster.drawRange);
    const modelMatrix: Mat4 = caster.modelMatrix ? toMat4(caster.modelMatrix, caster.label) : SHARED_IDENTITY_MAT4;
    const viewProjection: Mat4 = this.options.viewProjectionMatrix ? toMat4(this.options.viewProjectionMatrix, caster.label) : SHARED_IDENTITY_MAT4;
    if (customKey) {
      this.drawCustomCaster(device, caster, customKey, vertexBuffer, vertexBuffers, indexBuffer, drawRange, modelMatrix, geometryMatrix, viewProjection, clip, logarithmic, instanceCount, nativeStorageBindings, customAlpha);
      return;
    }
    const mvp = multiplyMat4(viewProjection, modelMatrix);
    let variant = this.options.variantResolver?.(caster) ?? null;
    const alphaCutoff = caster.material?.getParameter("u_alphaCutoff");
    const alphaTest = typeof alphaCutoff === "number" && alphaCutoff > 0;
    const alphaHash = casterAlphaHash(caster, (this.options.clippingPass ?? "shadow") === "shadow");
    // The portable depth shader explicitly handles both WebGPU clip ranges;
    // the legacy auto-generated native shader always remaps OpenGL depth.
    if (!variant && (caster.instanceTransforms || caster.skinning || alphaTest || alphaHash || hasGeometryTransform || device.kind === "webgpu")) {
      variant = {
        skinning: caster.skinning ? (caster.skinning.extraInfluences ? 8 : 4) : 0,
        skinningTexture: (caster.skinning?.jointCount ?? 0) > MAX_UNIFORM_SKINNING_JOINTS,
        morphTargets: Boolean(caster.morphTargets?.length || caster.morphWeights?.length),
        instanced: Boolean(caster.instanceTransforms), batched: false,
        alphaTest, alphaHash, doubleSided: base?.renderState.cullMode === "none", features: {}
      };
    }
    if (alphaTest && caster.instanceTransforms?.length === 16 && caster.instanceColors?.length === 4
      && caster.instanceColors[3] !== 1 && variant && !variant.alphaTest) {
      throw new RenderDeviceError("The selected depth variant omits single-instance alpha coverage", "DEPTH_INSTANCE_ALPHA_UNSUPPORTED", { label: caster.label });
    }
    if (variant && (clipping || logarithmic)) {
      variant = { ...variant, features: { ...variant.features, ...(clipping ? { "a3d.clipping": true } : {}), ...(logarithmic ? { "a3d.logarithmicDepth": true } : {}) } };
    }
    if (!variant) {
      this.material.setParameter("u_modelViewProjection", mvp);
      const uniforms = new Map(this.material.parameterSnapshot() as ReadonlyMap<string, UniformValue>);
      this.bindDepthUniforms(uniforms, clip, modelMatrix, logarithmic);
      const command: DrawCommand = {
        label: caster.label ?? "shadow-caster",
        topology: caster.geometry.topology,
        vertexBuffer,
        vertexBuffers,
        vertexFormat: caster.geometry.vertexBuffer.format,
        vertexCount: indexBuffer ? caster.geometry.vertexBuffer.vertexCount : drawRange.count,
        ...(instanceCount > 1 ? { instanceCount } : {}),
        ...(indexBuffer === undefined && drawRange.start > 0 ? { firstVertex: drawRange.start } : {}),
        shader: clipping || logarithmic ? this.getConfiguredShader(device, clipping, logarithmic) : this.getShader(device),
        uniforms,
        renderState: {
          ...depthRenderState(this.options.scissor, caster.geometry.topology !== "triangles" ? "none" : (shadowCasterCullMode(this.options, base) ?? base?.renderState.cullMode ?? "back"), this.options.depthConvention,
            renderItemHasNegativeHandedness(caster, true) !== (base?.renderState.frontFace === "cw"))
        }
      };
      if (indexBuffer) {
        Object.assign(command, {
          indexBuffer,
          indexType: caster.geometry.indexBuffer?.type,
          indexCount: drawRange.count,
          ...(drawRange.start > 0 ? { firstIndex: drawRange.start } : {})
        });
      }
      this.shadowDraw(caster, () => this.submitDraw(device, command));
      return;
    }
    if (typeof this.shaderLibrary.has === "function" ? !this.shaderLibrary.has(PRD02_DEPTH_SHADER_NAME) : true) {
      try { this.shaderLibrary.get(PRD02_DEPTH_SHADER_NAME); } catch { registerPrd02DepthShader(this.shaderLibrary); }
    }
    this.drawCasterVariant(device, caster, variant, vertexBuffer, vertexBuffers, indexBuffer, drawRange, mvp, modelMatrix, geometryMatrix, clip, logarithmic, instanceCount, singleInstanceInputsValid);
  }

  /** C-11 variant path (A3D_QR_LIGHTING): composed program + variant uniforms. */
  private drawCasterVariant(
    device: RenderDevice,
    caster: RenderItem,
    variant: ShadowCasterVariantKey,
    vertexBuffer: DrawCommand["vertexBuffer"],
    vertexBuffers: NonNullable<DrawCommand["vertexBuffers"]>,
    indexBuffer: DrawCommand["indexBuffer"],
    drawRange: { readonly start: number; readonly count: number },
    mvp: Mat4,
    modelMatrix: Mat4,
    geometryMatrix: Mat4,
    clip: ReturnType<typeof createClippingBinding>,
    logarithmic: boolean,
    drawInstanceCount: number,
    singleInstanceInputsValid?: () => boolean
  ): void {
    variant = depthAlphaVariantForItem(caster, variant, device, this.multisampleDepth(device));
    const staticBatch = staticInstanceBatchFor(caster.instanceTransforms);
    // RenderItem.gpuStreams.instanceMatrices: per-instance attribute matrices from the producer's buffer.
    const gpuMatrices = caster.instanceTransforms instanceof Float32Array && !variant.features["prd02.depthInstanceAlpha"]
      ? resolveGpuStreamBuffer(device, caster.gpuStreams?.instanceMatrices) : undefined;
    // Explicit static groups and StaticInstanceBatches use the same instance order and alpha variant for
    // camera depth and shadows. Keep uniform batches if any slot is occupied.
    // WebGPU GPU-driven instances (`RenderItem.gpuInstances`): the per-instance attribute stream is the GPU-written
    // shadow buffer and the draw is indirect, whatever the instance count.
    const gpuStream = variant.instanced && !variant.features["prd02.depthInstanceAlpha"] && !variant.skinning && !caster.skinning &&
      !caster.instanceAttributes && !hasInstanceVertexStreams(caster) ? gpuInstanceStream(caster, device, "shadow") : undefined;
    if (gpuStream && variant.features["prd02.depthInstanceAttr"] === undefined) {
      variant = { ...variant, features: { ...variant.features, "prd02.depthInstanceAttr": 1 } };
    }
    if (!gpuStream && ((caster.bundleGroup || staticBatch) && caster.instanceTransforms instanceof Float32Array && caster.instanceTransforms.length > PRD02_DEPTH_MAX_INSTANCES * 16 || gpuMatrices) &&
        !variant.features["prd02.depthInstanceAlpha"] && variant.instanced && caster.instanceTransforms instanceof Float32Array &&
        !variant.skinning && !caster.skinning && !variant.morphTargets && !caster.morphTargets && !caster.morphWeights &&
        !caster.instanceAttributes && !hasInstanceVertexStreams(caster) &&
        !caster.geometry.vertexBuffer.format.attributes.some(a => a.shaderLocation >= 8 && a.shaderLocation <= 11) &&
        variant.features["prd02.depthInstanceAttr"] === undefined) {
      variant = { ...variant, features: { ...variant.features, "prd02.depthInstanceAttr": 1 } };
    }
    if (device.kind === "webgpu" || device.kind === "webgl2") {
      variant = prd02DepthVariantForVertexFormat(variant, caster.geometry.vertexBuffer.format, device.kind);
    }
    const features = this.options.depthVariantFeatures ?? [];
    const skinning = caster.skinning;
    let instanceTransforms = caster.instanceTransforms instanceof Float32Array ? caster.instanceTransforms : caster.instanceTransforms ? Float32Array.from(caster.instanceTransforms) : null;
    // More instances than the uniform array holds ride a per-instance vertex-attribute buffer: one draw for the whole set
    // instead of ceil(n / 64) draws per cascade (a forest of 2,000 trees was 32 draws in every cascade).
    const attributeMode = gpuStream !== undefined || Boolean(variant.instanced && instanceTransforms && (instanceTransforms.length > PRD02_DEPTH_MAX_INSTANCES * 16 || gpuMatrices) && variant.features["prd02.depthInstanceAttr"] !== undefined);
    if (!gpuStream && attributeMode && instanceTransforms && !staticBatch && !gpuMatrices && this.options.cullFixedShadowInstances && caster.frustumCulled !== false &&
        !skinning && !caster.morphTargets && !caster.morphWeights && !caster.instanceAttributes && !caster.drawRange &&
        !variant.alphaTest && !variant.alphaHash && !logarithmic && clip.groups.length === 0 &&
        caster.geometry.topology === "triangles" && !hasInstanceVertexStreams(caster) &&
        !features.some((feature) => variant.features[feature.id] !== undefined && feature.hooks.includes("vertex:deform"))) {
      instanceTransforms = cullInstancesToShadowBox(instanceTransforms, displacementBounds(caster.geometry.bounds, caster.material), mvp, geometryMatrix);
      if (instanceTransforms.length === 0) return;
    }
    const instanceTotal = instanceTransforms ? instanceTransforms.length / 16 : 1;
    const shader = prd02DepthProgram(device, this.shaderLibrary, variant, features);
    const batchCount = variant.instanced && instanceTransforms && !attributeMode ? Math.ceil(instanceTotal / PRD02_DEPTH_MAX_INSTANCES) : 1;
    if (batchCount > 1 && hasInstanceVertexStreams(caster)) {
      throw new RenderDeviceError("Per-instance vertex streams cannot be split across depth draws", "INSTANCE_STREAM_SPLIT_UNSUPPORTED", {});
    }
    let instanceAttributes: readonly InstanceVertexAttribute[] | null = null;
    // A dense instance-alpha draw also streams each instance's colour (its alpha cuts that instance's coverage).
    const instanceAlphaColors = variant.features["prd02.depthInstanceAlpha"] === true ? depthInstanceColors(caster) : undefined;
    if (gpuStream) {
      instanceAttributes = DEPTH_INSTANCE_ATTRIBUTE_NAMES.map((shaderName, column) => ({ buffer: gpuStream.matrices, shaderName, components: 4 as const, offset: column * 16, stride: 64, divisor: 1 }));
    } else if (attributeMode && instanceTransforms) {
      // GPU-only instance matrices (gpuStreams) never combine with instance alpha (gpuMatrices is undefined then).
      const bound = gpuMatrices
        ? undefined
        : staticBatch && !instanceAlphaColors
          ? staticBatch.ensureGpuBuffers(device)
          : depthInstanceBufferFor(device, caster.temporalObjectKey ?? caster.instanceTransforms!, instanceTransforms, instanceAlphaColors).bind();
      const buffer: RenderBuffer = gpuMatrices ?? bound!.matrixBuffer;
      instanceAttributes = [
        ...DEPTH_INSTANCE_ATTRIBUTE_NAMES.map((shaderName, column) => ({ buffer, shaderName, components: 4 as const, offset: column * 16, stride: 64, divisor: 1 })),
        ...(instanceAlphaColors && bound?.colorBuffer ? [{ buffer: bound.colorBuffer, shaderName: "a_instanceColor", components: 4 as const, offset: 0, stride: 16, divisor: 1 }] : [])
      ];
    }
    for (let batch = 0; batch < batchCount; batch += 1) {
      const uniforms = new Map<string, UniformValue>([["u_modelViewProjection", mvp], ["u_geometryMatrix", geometryMatrix]]);
      this.bindDepthUniforms(uniforms, clip, modelMatrix, logarithmic);
      if (variant.instanced && instanceTransforms) {
        if (attributeMode) {
          uniforms.set("u_instanceAttributeMode", 1);
          uniforms.set("u_instanceCount", instanceTotal);
        } else {
          const offset = batch * PRD02_DEPTH_MAX_INSTANCES;
          const count = Math.min(PRD02_DEPTH_MAX_INSTANCES, instanceTotal - offset);
          uniforms.set("u_instanceMatrices", instanceTransforms.subarray(offset * 16, (offset + count) * 16));
          uniforms.set("u_instanceCount", count);
        }
      }
      const mapping = variant.features["prd02.depthAlphaMapping"];
      if (variant.alphaHash || mapping === 2 || mapping === 3) uniforms.set("u_a3dClipModel", modelMatrix);
      if (instanceAlphaColors) {
        const start = attributeMode ? 0 : batch * PRD02_DEPTH_MAX_INSTANCES * 4;
        const colors = new Float32Array(PRD02_DEPTH_MAX_INSTANCES * 4).fill(1);
        colors.set(instanceAlphaColors.subarray(start, Math.min(instanceAlphaColors.length, start + PRD02_DEPTH_MAX_INSTANCES * 4)));
        uniforms.set("u_depthInstanceColors", attributeMode ? colors : colors.subarray(0, Math.min(PRD02_DEPTH_MAX_INSTANCES * 4, instanceAlphaColors.length - start)));
      }
      if (variant.alphaTest || variant.alphaHash) {
        for (const [name, value] of depthAlphaUniformsForItem(caster, variant, this.options.viewProjectionMatrix)) uniforms.set(name, value);
        // A forward draw hook that writes an alpha input (u_baseColor, the cutoff, the map) writes it here too.
        applyForwardDrawHooksToDepth(caster, shader, (name, value) => uniforms.set(name, value));
      }
      // 02-DEPTH: selected C-11 features bind their own uniforms (e.g.
      // prd06.deform's bone texture, prd10.wind's A3DWind/noise).
      for (const feature of features) {
        const value = variant.features[feature.id];
        if (value !== undefined) feature.bindUniforms?.(value, caster, (name, v) => uniforms.set(name, v));
      }
      let transientPalette: TextureBinding | undefined;
      if (variant.skinning > 0 && skinning) {
        const material = caster.material instanceof MaterialInstance ? caster.material.baseMaterial : caster.material ?? this.material;
        const palettePath = applySkinningUniforms(skinning, material, shader, uniforms);
        if (palettePath === "data-texture") transientPalette = uniforms.get("u_jointPaletteTexture") as TextureBinding;
      }
      const command: DrawCommand = {
        label: `${caster.label ?? "shadow-caster"}:${batch}`,
        topology: caster.geometry.topology,
        vertexBuffer,
        vertexBuffers,
        vertexFormat: caster.geometry.vertexBuffer.format,
        vertexCount: indexBuffer ? caster.geometry.vertexBuffer.vertexCount : drawRange.count,
        ...(indexBuffer === undefined && drawRange.start > 0 ? { firstVertex: drawRange.start } : {}),
        ...(gpuStream ? { indirect: { buffer: gpuStream.indirect.buffer, offset: gpuStream.indirect.offset } }
          : variant.instanced && instanceTransforms
          ? { instanceCount: attributeMode ? instanceTotal : Math.min(PRD02_DEPTH_MAX_INSTANCES, instanceTotal - batch * PRD02_DEPTH_MAX_INSTANCES) }
          : drawInstanceCount > 1 ? { instanceCount: drawInstanceCount } : {}),
        ...(instanceAttributes ? { instanceAttributes } : {}),
        shader,
        uniforms,
        renderState: {
          ...(variant.features["prd02.depthCoverage"] ? { alphaToCoverage: true } : {}),
          ...depthRenderState(this.options.scissor, caster.geometry.topology !== "triangles" ? "none" :
            shadowCasterCullMode(this.options, caster.material instanceof MaterialInstance ? caster.material.baseMaterial : caster.material) ?? (variant.doubleSided ? "none" :
            (caster.material instanceof MaterialInstance ? caster.material.baseMaterial : caster.material)?.renderState.cullMode === "front" ? "front" : "back"),
            this.options.depthConvention, renderItemHasNegativeHandedness(caster, true)
              !== ((caster.material instanceof MaterialInstance ? caster.material.baseMaterial : caster.material)?.renderState.frontFace === "cw"))
        }
      };
      if (indexBuffer) {
        Object.assign(command, {
          indexBuffer,
          indexType: caster.geometry.indexBuffer?.type,
          indexCount: drawRange.count,
          ...(drawRange.start > 0 ? { firstIndex: drawRange.start } : {})
        });
      }
      try {
        // Feature binders and palette upload can invoke code after the first
        // alpha bind. Refresh the single-instance alpha at the draw boundary.
        if (variant.features["prd02.depthAlphaMember"] === true) {
          if (!singleInstanceInputsValid?.()) {
            throw new RenderDeviceError("Single-instance depth inputs changed during the draw", "DEPTH_PREPARED_PLAN_STALE", { label: caster.label });
          }
          const alpha = depthAlphaUniformsForItem(caster, variant).get("u_a3dPackedLoopColor");
          if (alpha === undefined) throw new RenderDeviceError("Single-instance depth alpha is unavailable", "DEPTH_INSTANCE_ALPHA_UNSUPPORTED", { label: caster.label });
          uniforms.set("u_a3dPackedLoopColor", alpha);
        }
        this.shadowDraw(caster, () => this.submitDraw(device, command));
      } finally { transientPalette?.texture?.dispose(); }
    }
  }

  private getShader(device: RenderDevice): RenderShaderProgram {
    let module = DepthPass.shaderModules.get(this.shaderLibrary);
    if (!module) {
      module = ShaderModule.fromLibrary(this.shaderLibrary, this.material.shaderKey);
      DepthPass.shaderModules.set(this.shaderLibrary, module);
    }
    return module.compile(device);
  }

  private getConfiguredShader(device: RenderDevice, clipping: boolean, logarithmic: boolean): RenderShaderProgram {
    const revision = this.shaderLibrary.getRevision();
    const generation = device.generation ?? 0;
    let libraries = DepthPass.configuredShaderModules.get(device);
    if (!libraries) { libraries = new WeakMap(); DepthPass.configuredShaderModules.set(device, libraries); }
    let cache = libraries.get(this.shaderLibrary);
    if (!cache) {
      cache = { revision, generation, modules: new Map() };
      libraries.set(this.shaderLibrary, cache);
    } else if (cache.revision !== revision || cache.generation !== generation) {
      for (const old of cache.modules.values()) old.dispose();
      cache.modules.clear();
      cache.revision = revision;
      cache.generation = generation;
    }
    const key = `${clipping ? 1 : 0}:${logarithmic ? 1 : 0}`;
    let module = cache.modules.get(key);
    if (!module) {
      const defines = { ...(clipping ? { A3D_DEPTH_CLIPPING: 1 } : {}), ...(logarithmic ? { A3D_DEPTH_LOGARITHMIC: 1 } : {}) };
      module = new ShaderModule(this.shaderLibrary.compileSource(DEFAULT_DEPTH_SHADER_NAME, { defines }));
      cache.modules.set(key, module);
    }
    return module.compile(device);
  }

  /** `u_a3dLogDepthParams` of a derived logarithmic alpha program: the pass projection (view-projection times inverse view). */
  private logDepthParams(device: RenderDevice): readonly [number, number, number, number] {
    const { view } = this.logDepthUniforms();
    const projection = multiplyMat4(toMat4(this.options.viewProjectionMatrix ?? identityMat4()), invertMat4(view) as Mat4);
    return logDepthParamsForProjection(projection, device.kind === "webgpu" && this.options.depthConvention?.clipRange === "zero-to-one");
  }

  private logDepthUniforms(): { readonly view: Mat4; readonly range: readonly [number, number] } {
    const { near, far } = this.options.depthRange ?? {};
    if (!Number.isFinite(near) || !Number.isFinite(far) || near! <= 0 || far! <= near! || !this.options.depthViewMatrix) {
      throw new RangeError("Logarithmic depth requires a pass view matrix and finite 0 < near < far.");
    }
    return { view: toMat4(this.options.depthViewMatrix), range: [near!, far!] };
  }

  private bindDepthUniforms(uniforms: Map<string, UniformValue>, clip: ReturnType<typeof createClippingBinding>, model: Mat4, logarithmic: boolean): void {
    uniforms.set("u_a3dClipRange", this.options.depthConvention?.clipRange === "zero-to-one" ? 1 : 0);
    uniforms.set("u_a3dClipGroupCount", 0);
    uniforms.set("u_a3dLogDepthEnabled", logarithmic ? 1 : 0);
    if (clip.groups.length > 0) for (const [name, value] of createClippingUniforms(clip)) uniforms.set(name, value);
    if (clip.groups.length > 0 || logarithmic) uniforms.set("u_a3dClipModel", model);
    if (logarithmic) {
      const { view, range } = this.logDepthUniforms();
      uniforms.set("u_a3dLogDepthView", view);
      uniforms.set("u_a3dLogDepthRange", range);
    }
  }

  /**
   * Alpha coverage of a custom caster (`material.custom({ castShadow: true })`, graph, portable). An alpha-tested
   * (`u_alphaCutoff > 0`, or a forward fragment that discards) or alpha-hashed (blended with `castShadow: true`, or
   * `renderState.alphaHash`) caster whose depth program is the default opaque fragment draws a program derived from its
   * forward pair instead (`shadows/CustomAlphaDepth.ts`): the forward vertex and fragment run, the alpha is cut at the
   * cutoff and hashed. An author depth fragment (`shadowDepth`, graph depth stages, a `shadowDistance` program for point
   * lights) keeps its own coverage. The derived program covers:
   * - clipped casters: the forward fragment of a clipped custom caster clips (its graph clipping contract is checked
   *   against the forward program it was derived from);
   * - logarithmic camera depth: a logarithmic variant writes the native log depth encoding;
   * - skinned graph casters: derived from the graph's skinning forward variant for the caster's influences and joint types;
   * - storage-displaced graphs (WebGPU): derived from the forward program and drawn with its forward storage bindings;
   * - point-light tiles: the derived program writes the same per-face depth as the opaque program it replaces.
   * A forward pair that cannot be wrapped (several colour outputs, a raw WGSL stage, a WGSL entry that does not return
   * `@location(0) vec4<f32>`) keeps the opaque program and warns `DEPTH_ALPHA_MASK_DEGRADED` once per caster naming the
   * reason; strict mode throws `DEPTH_CUSTOM_ALPHA_UNSUPPORTED`.
   */
  private customCasterAlpha(device: RenderDevice, source: RenderItem, base: Material | undefined, depthKey: string,
    clip: ReturnType<typeof createClippingBinding>): { readonly key: string; readonly cutoff: number; readonly hash: boolean; readonly forwardKey?: string } | undefined {
    if (!base || base.disposed) return undefined;
    const cutoff = source.material?.getParameter("u_alphaCutoff");
    const cutoffValue = typeof cutoff === "number" && Number.isFinite(cutoff) && cutoff > 0 ? cutoff : 0;
    // An author cutout (`discard` in the forward fragment, e.g. `material.classic({ alphaTest })`) is alpha-tested too.
    const alphaTest = cutoffValue > 0 || customForwardDiscards(base.shaderKey);
    const hash = casterAlphaHash(source, (this.options.clippingPass ?? "shadow") === "shadow");
    if (!alphaTest && !hash) return undefined;
    const degrade = (reason: string): undefined => {
      if (rendererQrFlags(device).on("A3D_QR_STRICT")) {
        throw new RenderDeviceError(`Custom depth alpha coverage is unavailable: ${reason}`, "DEPTH_CUSTOM_ALPHA_UNSUPPORTED", { label: source.label, reason });
      }
      warnDepthDegradedOnce("DEPTH_ALPHA_MASK_DEGRADED", source.label, `is an alpha-tested or alpha-hashed custom shader caster whose coverage the shadow/depth pass cannot reproduce (DEPTH_CUSTOM_ALPHA_UNSUPPORTED: ${reason}); it casts as an opaque caster.`);
      return undefined;
    };
    const graph = base as GraphDepthMaterial;
    const logarithmic = this.options.depthConvention?.mode === "logarithmic";
    // A skinned graph caster derives from the forward program that skins the same way as its depth program.
    let forwardKey = base.shaderKey;
    if (source.skinning && (graph.graphMaterial || graph.graphSkinningDepthShaderKeys)) {
      const influences = source.skinning.extraInfluences ? 8 : 4;
      const inputs = graphDepthJointInputs(source, device);
      const skinned = graph.graphSkinningVariant?.(influences, inputs[0], inputs[1], "forward")
        ?? (inputs[0] === "float" && inputs[1] === "float"
          ? (influences === 8 ? (base as { graphSkinningShaderKeys?: { eight: string } }).graphSkinningShaderKeys?.eight
            : (base as { graphSkinningShaderKeys?: { four: string } }).graphSkinningShaderKeys?.four)
          : undefined);
      if (!skinned) return degrade("the graph has no skinning forward program to derive the alpha depth from");
      forwardKey = skinned;
    }
    const resolved = resolveCustomAlphaDepth(forwardKey, depthKey, { logarithmic });
    if (resolved.kind === "author") return undefined;
    if (resolved.kind === "unsupported") return degrade(resolved.reason);
    if (clip.groups.length > 0 && (graph.graphMaterial || (base instanceof PortableShaderMaterial && base.pairedClipping))
      && !PortableShaderMaterial.hasGraphClippingContract(graph, forwardKey, "forward")) {
      return degrade("the forward program it derives from has no certified clipping stage");
    }
    return { key: resolved.key, cutoff: cutoffValue, hash, forwardKey };
  }

  /**
   * A masked caster whose forward program is a library (legacy) program the masked depth variant does not model
   * (`legacyForwardDerivedProgram`): the depth program derived from its forward pair (variant included), cut at its
   * `u_alphaCutoff` (or a discarding fragment) and hashed when it casts while blended.
   */
  private legacyForwardAlpha(device: RenderDevice, source: RenderItem, base: Material): { readonly key: string; readonly cutoff: number; readonly hash: boolean } | undefined {
    const shadow = (this.options.clippingPass ?? "shadow") === "shadow";
    if (!legacyForwardDerivedProgram(source, device)) return undefined;
    const cutoffValue = source.material?.getParameter("u_alphaCutoff");
    const cutoff = typeof cutoffValue === "number" && Number.isFinite(cutoffValue) && cutoffValue > 0 ? cutoffValue : 0;
    const hash = casterAlphaHash(source, shadow);
    if (cutoff === 0 && !hash) return undefined;
    const compiled = this.shaderLibrary.compileSource(base.shaderKey, {}, base.shaderVariant);
    const pair = { name: `${base.shaderKey}${base.shaderVariant ? `/${base.shaderVariant}` : ""}`, marker: compiled.marker,
      vertex: compiled.vertex, fragment: compiled.fragment,
      ...(compiled.webgpu ? { webgpu: compiled.webgpu } : {}), ...(compiled.portableBindings ? { portableBindings: compiled.portableBindings } : {}) };
    const resolved = deriveForwardAlphaDepth(pair.name, legacyPairFor(pair), { logarithmic: this.options.depthConvention?.mode === "logarithmic" });
    if (resolved.kind !== "derived") {
      throw new RenderDeviceError(`The forward program "${pair.name}" cannot be wrapped into a masked depth program: ${resolved.kind === "unsupported" ? resolved.reason : "author depth"}`,
        "DEPTH_ALPHA_FORWARD_PROGRAM_UNSUPPORTED", { label: source.label, shader: pair.name });
    }
    if (device.kind === "webgpu" && !compiled.webgpu) {
      throw new RenderDeviceError(`The forward program "${pair.name}" has no WebGPU stages`, "DEPTH_ALPHA_FORWARD_PROGRAM_UNSUPPORTED", { label: source.label, shader: pair.name });
    }
    return { key: resolved.key, cutoff, hash };
  }

  private customShader(device: RenderDevice, key: string): RenderShaderProgram {
    let modules = DepthPass.customShaderModules.get(this.shaderLibrary);
    if (!modules) {
      modules = new Map();
      DepthPass.customShaderModules.set(this.shaderLibrary, modules);
    }
    let module = modules.get(key);
    if (!module) {
      module = ShaderModule.fromLibrary(this.shaderLibrary, key);
      modules.set(key, module);
    }
    return module.compile(device);
  }

  /**
   * GU47 E-D: a `material.custom({ castShadow: true })` caster draws with its own vertex stage, so author displacement
   * (sway, wind, waves) moves the shadow. The matrix built-ins carry the light: `u_viewMatrix` is identity and
   * `u_projectionMatrix` the light's view-projection, so `projectionMatrix * viewMatrix * modelMatrix * p`,
   * `projectionMatrix * modelViewMatrix * p` and `modelViewProjectionMatrix * p` all land in light clip space. The
   * material's own uniforms (including runtime `setUniform` writes) and `u_time` (the forward pass clock) are bound too.
   * An instanced caster whose vertex stage reads `instanceMatrix` is one instanced draw; one that does not draws each
   * instance with the instance folded into `modelMatrix`. Culling follows the material's side.
   */
  private drawCustomCaster(
    device: RenderDevice,
    caster: RenderItem,
    key: string,
    vertexBuffer: DrawCommand["vertexBuffer"],
    vertexBuffers: NonNullable<DrawCommand["vertexBuffers"]>,
    indexBuffer: DrawCommand["indexBuffer"],
    drawRange: { readonly start: number; readonly count: number },
    modelMatrix: Mat4,
    geometryMatrix: Mat4,
    viewProjection: Mat4,
    clip: ReturnType<typeof createClippingBinding>,
    logarithmic: boolean,
    drawInstanceCount: number,
    nativeStorageBindings: readonly NativeStorageBinding[] | undefined,
    alpha?: { readonly cutoff: number; readonly hash: boolean }
  ): void {
    const shader = this.customShader(device, key);
    const reflected = shader.reflection.uniforms;
    // An arbitrary authored vertex can displace geometry in ways that cannot
    // be recovered from gl_Position. Only the custom-material compiler can
    // provide matching post-deformation varyings and the clipping fragment.
    // A derived alpha program runs the forward stages: forward clipping reads u_modelMatrix for world positions, and its
    // logarithmic variant recovers the view distance from u_a3dLogDepthParams.
    const clipUniforms = alpha ? ["u_a3dClipPlanes", "u_a3dClipGroups", "u_a3dClipGroupCount"] : ["u_a3dClipPlanes", "u_a3dClipGroups", "u_a3dClipGroupCount", "u_a3dClipModel"];
    const logUniforms = alpha ? ["u_a3dLogDepthRange", "u_a3dLogDepthParams"] : ["u_a3dLogDepthView", "u_a3dLogDepthRange", "u_a3dClipModel"];
    if ((clip.groups.length > 0 && clipUniforms.some((name) => !reflected.has(name))) || (logarithmic && logUniforms.some((name) => !reflected.has(name)))) {
      throw new RenderDeviceError("Custom depth shader does not provide the requested clipping/depth contract", "DEPTH_CUSTOM_SHADER_CONTRACT_MISSING", { key });
    }
    const logParams = alpha && logarithmic ? this.logDepthParams(device) : undefined;
    if (caster.skinning) {
      const requiredAttributes = ["a_joints", "a_weights", ...(caster.skinning.extraInfluences ? ["a_joints1", "a_weights1"] : [])];
      if (["u_jointMatrices", "u_jointCount"].some((name) => !reflected.has(name))
        || requiredAttributes.some((name) => !shader.reflection.attributes.has(name))) {
        throw new RenderDeviceError("Custom depth shader does not provide the requested skinning contract", "DEPTH_CUSTOM_SKINNING_UNSUPPORTED", { key });
      }
      const semantics: readonly ("joints" | "weights" | "joints1" | "weights1")[] = caster.skinning.extraInfluences
        ? ["joints", "weights", "joints1", "weights1"] : ["joints", "weights"];
      if (semantics.some((semantic) => !caster.geometry.vertexBuffer.format.hasAttribute(semantic))) {
        throw new RenderDeviceError("Skinned custom depth geometry is missing a joint or weight attribute", "SKINNING_GEOMETRY_CONTRACT", { key });
      }
    }
    const base = caster.material instanceof MaterialInstance ? caster.material.baseMaterial : caster.material;
    const shared = new Map<string, UniformValue>();
    const portableUniforms = new Map<string, RecursiveUniformValue>();
    const parameters = caster.material ? recursiveMaterialParameters(caster.material) : undefined;
    for (const [name, value] of parameters ?? []) {
      if (!reflectsUniformRoot(reflected, name)) continue;
      const descriptor = base instanceof PortableShaderMaterial
        ? base.uniformSchema.find((uniform) => uniform.name === name) : undefined;
      if (descriptor && base instanceof PortableShaderMaterial) {
        const diagnostic = base.uniformValueDiagnostic(name, value);
        if (diagnostic) throw new RenderDeviceError(diagnostic, "DEPTH_PORTABLE_UNIFORM_INVALID", { label: caster.label, uniform: name });
      }
      if (descriptor?.kind === "data" && device.kind === "webgl2") {
        // S5-WP05-03: WebGL2 binds a data uniform as its GL leaf uniforms.
        for (const [leaf, leafValue] of flattenPortableDataUniform(descriptor as PortableShaderUniformDescriptor, value, caster.label)) shared.set(leaf, leafValue);
      } else if (!reflected.has(name)) {
        continue;
      } else if (descriptor?.kind === "data" || !isFlatUniformValue(value)) {
        if (!descriptor || device.kind !== "webgpu" || !device.drawPortable) {
          throw new RenderDeviceError("Structured depth uniforms require portable WebGPU submission", "PORTABLE_UNIFORM_BACKEND_UNSUPPORTED", { label: caster.label, uniform: name });
        }
        portableUniforms.set(name, value);
      } else shared.set(name, value);
    }
    const set = (name: string, value: UniformValue): void => {
      if (reflected.has(name)) shared.set(name, value);
    };
    if (this.options.shadowPoint) set("u_shadowPoint", [...this.options.shadowPoint]);
    if (alpha) {
      shared.set("u_a3dDepthAlphaCutoff", alpha.cutoff);
      shared.set("u_a3dDepthAlphaHash", alpha.hash ? 1 : 0);
    }
    // 1 in renderer shadow-map passes, 0 in camera depth, depth-copy and picking passes: lets a caster-only program
    // (the `instances.model` impostor shadow proxy) rasterise into shadow maps alone.
    set("u_a3dShadowCasterPass", (this.options.clippingPass ?? "shadow") === "shadow" ? 1 : 0);
    set("u_viewMatrix", identityMatrix());
    set("u_projectionMatrix", new Float32Array(viewProjection));
    set("u_geometryMatrix", geometryMatrix);
    if (reflected.has("u_cameraPosition")) {
      const position = this.options.cameraPosition ?? [0, 0, 1];
      if (position.length !== 3 || position.some((value) => !Number.isFinite(value))) {
        throw new RenderDeviceError("Depth pass camera position must be a finite vec3", "DEPTH_CAMERA_CONTRACT", { label: caster.label, cameraPosition: [...position] });
      }
      shared.set("u_cameraPosition", new Float32Array(position));
    }
    set("u_time", this.options.timeSeconds ?? 0);
    set("u_resolution", [this.frameSize[0], this.frameSize[1]]);
    const cullMode = shadowCasterCullMode(this.options, base) ?? base?.renderState.cullMode ?? "back";
    const usesGeometryMatrix = depthUsesGeometryMatrix(caster);
    const transforms = caster.instanceTransforms instanceof Float32Array ? caster.instanceTransforms : caster.instanceTransforms ? Float32Array.from(caster.instanceTransforms) : null;
    const instanceTotal = transforms ? Math.floor(transforms.length / 16) : 0;
    const authorInstancing = transforms !== null && instanceTotal > 0 && reflected.has("u_a3dInstancing")
      && DEPTH_INSTANCE_ATTRIBUTE_NAMES.every((name) => shader.reflection.attributes.has(name));
    if (transforms && instanceTotal > 1 && !authorInstancing && hasInstanceVertexStreams(caster)) {
      throw new RenderDeviceError("Per-instance vertex streams cannot be expanded for this depth shader", "INSTANCE_STREAM_EXPANSION_UNSUPPORTED", {});
    }
    const colors = authorInstancing && caster.instanceColors !== undefined && shader.reflection.attributes.has("a_instanceColor")
      ? Float32Array.from(caster.instanceColors) : undefined;
    if (colors && (colors.length !== instanceTotal * 4 || colors.some((value) => !Number.isFinite(value)))) {
      throw new RenderDeviceError("Instance colors must contain finite values for every instance", "INSTANCE_ATTRIBUTE_CONTRACT", { label: caster.label });
    }
    set("u_a3dInstanceColors", colors ? 1 : 0);
    const customGpu = authorInstancing ? gpuInstanceStream(caster, device, "shadow") : undefined;
    const instanceBuffers = customGpu ? { matrixBuffer: customGpu.matrices, colorBuffer: customGpu.colors }
      : authorInstancing && transforms ? depthInstanceBufferFor(device, caster.temporalObjectKey ?? caster.instanceTransforms!, transforms, colors).bind() : null;
    const draw = (model: Mat4, label: string, instanced: boolean, useItemNormalMatrix: boolean, instanceBase = 0): void => {
      const uniforms = new Map(shared);
      this.bindDepthUniforms(uniforms, clip, model, logarithmic);
      if (logParams) uniforms.set("u_a3dLogDepthParams", logParams);
      if (reflected.has("u_modelViewProjection")) uniforms.set("u_modelViewProjection", multiplyMat4(viewProjection, model));
      if (reflected.has("u_modelMatrix")) uniforms.set("u_modelMatrix", model);
      if (reflected.has("u_normalMatrix")) {
        uniforms.set("u_normalMatrix", useItemNormalMatrix && caster.normalMatrix !== undefined
          ? toMat4Uniform(caster.normalMatrix, "normalMatrix", caster.label) : new Float32Array(normalMatrixFromModel(model)));
      }
      if (reflected.has("u_a3dInstanceBase")) uniforms.set("u_a3dInstanceBase", instanceBase);
      if (reflected.has("u_a3dInstancing")) uniforms.set("u_a3dInstancing", instanced ? 1 : 0);
      // `material.custom({ sceneDepth: true })`: a depth pass has no opaque depth copy yet, so the helpers see "no occluder".
      applySceneDepthUniforms(device, shader, uniforms, undefined, false, false);
      // Plain portable WGSL casters read the same matrix columns as their forward pass.
      const identityAttributes = instanced || hasInstanceVertexStreams(caster) ? undefined
        : identityInstanceAttributes(device, shader, transforms ? 1 : drawInstanceCount);
      const command: DrawCommand = {
        label,
        topology: caster.geometry.topology,
        vertexBuffer,
        vertexBuffers,
        vertexFormat: caster.geometry.vertexBuffer.format,
        vertexCount: indexBuffer ? caster.geometry.vertexBuffer.vertexCount : drawRange.count,
        ...(indexBuffer === undefined && drawRange.start > 0 ? { firstVertex: drawRange.start } : {}),
        ...(instanced && instanceBuffers
          ? {
            ...(customGpu ? { indirect: { buffer: customGpu.indirect.buffer, offset: customGpu.indirect.offset } } : { instanceCount: instanceTotal }),
            instanceAttributes: [...DEPTH_INSTANCE_ATTRIBUTE_NAMES.map((shaderName, column) => ({
              buffer: instanceBuffers.matrixBuffer,
              shaderName,
              components: 4 as const,
              offset: column * 16,
              stride: 64,
              divisor: 1
            })), ...(colors && instanceBuffers.colorBuffer ? [{
              buffer: instanceBuffers.colorBuffer, shaderName: "a_instanceColor", components: 4 as const,
              offset: 0, stride: 16, divisor: 1
            }] : [])]
          }
          : identityAttributes ? { instanceAttributes: identityAttributes }
          : !transforms && drawInstanceCount > 1 ? { instanceCount: drawInstanceCount } : {}),
        shader,
        uniforms,
        ...(nativeStorageBindings?.length ? { nativeStorageBindings } : {}),
        renderState: depthRenderState(this.options.scissor, caster.geometry.topology !== "triangles" ? "none" : cullMode, this.options.depthConvention,
          // Clockwise front faces cull like a mirrored (negative-handedness) transform.
          renderItemHasNegativeHandedness({ ...caster, modelMatrix: model }, usesGeometryMatrix) !== (base?.renderState.frontFace === "cw"))
      };
      if (indexBuffer) {
        Object.assign(command, {
          indexBuffer,
          indexType: caster.geometry.indexBuffer?.type,
          indexCount: drawRange.count,
          ...(drawRange.start > 0 ? { firstIndex: drawRange.start } : {})
        });
      }
      if (base instanceof PortableShaderMaterial) base.uniformGroups.forEach((group, index) => group.bind(device, index));
      if (portableUniforms.size) {
        if (device.kind !== "webgpu" || !device.drawPortable) {
          throw new RenderDeviceError("Portable depth submission is unavailable", "PORTABLE_UNIFORM_BACKEND_UNSUPPORTED", { label: caster.label });
        }
        const combinedUniforms = new Map<string, RecursiveUniformValue>(uniforms);
        for (const [name, value] of portableUniforms) {
          if (combinedUniforms.has(name)) {
            throw new RenderDeviceError("A depth binding overwrote a portable data uniform", "PORTABLE_UNIFORM_BINDING_COLLISION", { label: caster.label, uniform: name });
          }
          combinedUniforms.set(name, value);
        }
        this.shadowDraw(caster, () => device.drawPortable!({ ...command, uniforms: combinedUniforms }, this.options.checkedSubmission));
      } else this.shadowDraw(caster, () => this.submitDraw(device, command));
    };
    let transientPalette: TextureBinding | undefined;
    if (caster.skinning) {
      const palettePath = applySkinningUniforms(caster.skinning, base ?? this.material, shader, shared);
      if (palettePath === "data-texture") transientPalette = shared.get("u_jointPaletteTexture") as TextureBinding;
    }
    try {
      const label = `${caster.label ?? "shadow-caster"}:custom-depth`;
      if (authorInstancing || !transforms || instanceTotal === 0) {
        draw(modelMatrix, label, authorInstancing, true);
        return;
      }
      for (let index = 0; index < instanceTotal; index += 1) {
        const off = index * 16;
        if (caster.geometry.topology !== "points") {
          const max3 = Math.max(
            Math.abs(transforms[off] ?? 0),
            Math.abs(transforms[off + 1] ?? 0),
            Math.abs(transforms[off + 2] ?? 0),
            Math.abs(transforms[off + 4] ?? 0),
            Math.abs(transforms[off + 5] ?? 0),
            Math.abs(transforms[off + 6] ?? 0),
            Math.abs(transforms[off + 8] ?? 0),
            Math.abs(transforms[off + 9] ?? 0),
            Math.abs(transforms[off + 10] ?? 0)
          );
          const persp =
            Math.abs(transforms[off + 3] ?? 0) <= 1e-8 &&
            Math.abs(transforms[off + 7] ?? 0) <= 1e-8 &&
            Math.abs(transforms[off + 11] ?? 0) <= 1e-8;
          if (persp && (max3 <= 1e-8 || (max3 <= 2e-4 && (transforms[off + 13] ?? 0) <= -80))) {
            continue;
          }
        }
        const instance = Array.from(transforms.subarray(off, off + 16)) as unknown as Mat4;
        draw(multiplyMat4(modelMatrix, instance), `${label}:${index}`, false, false, index);
      }
    } finally { transientPalette?.texture?.dispose(); }
  }
}

function hasNonFiniteTransformScalar(transforms: ArrayLike<number>): boolean {
  if (transforms instanceof Float32Array) {
    for (let i = 0; i < transforms.length; i += 1) {
      const v = transforms[i]!;
      if (v - v !== 0) return true;
    }
    return false;
  }
  for (let i = 0; i < transforms.length; i += 1) {
    if (!Number.isFinite(transforms[i])) return true;
  }
  return false;
}

const finiteValidatedStaticBatches = new WeakMap<object, number>();

/** Validate the draw count before allocating or binding any geometry streams. */
function depthInstanceCount(caster: RenderItem): number {
  const transforms = caster.instanceTransforms;
  if (transforms !== undefined) {
    const staticBatch = staticInstanceBatchFor(transforms);
    const rev = staticBatch && !staticBatch.disposed && staticBatch.matrices === transforms ? staticBatch.sourceRevision : undefined;
    if (rev === undefined || finiteValidatedStaticBatches.get(staticBatch!) !== rev) {
      if (transforms.length % 16 !== 0 || hasNonFiniteTransformScalar(transforms)) {
        throw new RenderDeviceError("Instance transforms must contain finite mat4 values", "INSTANCING_CONTRACT", { label: caster.label, scalars: transforms.length });
      }
      if (staticBatch && rev !== undefined) {
        finiteValidatedStaticBatches.set(staticBatch, rev);
      }
    }
  }
  const count = caster.instanceCount ?? (transforms ? transforms.length / 16 : 1);
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new RenderDeviceError("instanceCount must be a positive integer", "INVALID_INSTANCE_COUNT", { instanceCount: count });
  }
  if (transforms && count !== transforms.length / 16) {
    throw new RenderDeviceError("instanceCount must match the number of instance transforms", "INSTANCE_COUNT_MISMATCH", { instanceCount: count });
  }
  return count;
}

function hasInstanceVertexStreams(caster: RenderItem): boolean {
  return caster.geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance");
}

type GraphJointInput = "float" | "uint" | "sint";

function graphDepthJointInputs(caster: RenderItem, device: RenderDevice): readonly [GraphJointInput, GraphJointInput] {
  const format = caster.geometry.vertexBuffer.format;
  if (!caster.skinning?.extraInfluences && (format.hasAttribute("joints1") || format.hasAttribute("weights1"))) {
    throw new RenderDeviceError("Graph depth skinning must enable eight influences for a second joint or weight set", "GRAPH_SKINNING_INFLUENCE_MISMATCH", { label: caster.label });
  }
  const locations = { joints: 5, weights: 6, joints1: 8, weights1: 9 } as const;
  const semantics: readonly (keyof typeof locations)[] = caster.skinning?.extraInfluences
    ? ["joints", "weights", "joints1", "weights1"] : ["joints", "weights"];
  for (const semantic of semantics) {
    if (!format.hasAttribute(semantic)) throw new RenderDeviceError("Skinned graph depth geometry is missing a joint or weight attribute", "SKINNING_GEOMETRY_CONTRACT", { label: caster.label, semantic });
    const attribute = format.getAttribute(semantic);
    if (attribute.components !== 4 || attribute.shaderLocation !== locations[semantic]) {
      throw new RenderDeviceError("Skinned graph depth geometry requires matching four-component joint and weight attributes", "GRAPH_SKINNING_GEOMETRY_UNSUPPORTED", { label: caster.label, semantic });
    }
    const joint = semantic.startsWith("joints");
    const nativeFloat = attribute.type === "float32" || attribute.type === "float16" || (attribute.normalized && attribute.type !== "int32" && attribute.type !== "uint32");
    if ((joint && attribute.normalized) || (!joint && attribute.integer)
      || (device.kind === "webgpu" && !attribute.integer && !nativeFloat)) {
      throw new RenderDeviceError("Graph depth skinning requires supported joint and weight attribute formats", "GRAPH_SKINNING_ATTRIBUTE_UNSUPPORTED", { label: caster.label, semantic });
    }
  }
  const jointInput = (semantic: "joints" | "joints1"): GraphJointInput => {
    const attribute = format.getAttribute(semantic);
    return !attribute.integer ? "float" : attribute.type.startsWith("uint") ? "uint" : "sint";
  };
  return [jointInput("joints"), caster.skinning?.extraInfluences ? jointInput("joints1") : "float"];
}

/** Match the forward skin contract, revalidating when an input stream changes. */
function validateGraphDepthSkinning(caster: RenderItem): void {
  const skinning = caster.skinning!;
  const geometry = caster.geometry;
  const format = geometry.vertexBuffer.format;
  const semantics: readonly ("joints" | "weights" | "joints1" | "weights1")[] = ["joints", "weights", "joints1", "weights1"];
  const buffers = semantics.filter((semantic) => format.hasAttribute(semantic)).map((semantic) => {
    const buffer = geometry.getAttributeBuffer(semantic);
    return { buffer, revision: buffer.revision };
  });
  const instanceCount = caster.instanceTransforms ? caster.instanceTransforms.length / 16 : caster.instanceCount ?? 1;
  const previous = validatedGraphSkinning.get(geometry);
  if (previous && previous.jointCount === skinning.jointCount && previous.instanceCount === instanceCount
    && previous.vertexCount === geometry.vertexBuffer.vertexCount && previous.format === format
    && previous.buffers.length === buffers.length
    && previous.buffers.every((entry, index) => entry.buffer === buffers[index]?.buffer && entry.revision === buffers[index]?.revision)) return;
  validateSkinningGeometryContract(caster, skinning);
  validatedGraphSkinning.set(geometry, { jointCount: skinning.jointCount, instanceCount, vertexCount: geometry.vertexBuffer.vertexCount, format, buffers });
}

/**
 * Depth-pass render state: depthTest+depthWrite forced (a depth pass must not
 * inherit the lit material's state); double-sided casters disable culling.
 */
function depthRenderState(
  scissor: DepthPassOptions["scissor"],
  cullMode: "none" | "front" | "back" = "back",
  convention?: DepthConvention,
  negativeHandedness = false
): RenderCommandState {
  return {
    depthTest: true,
    depthWrite: true,
    cullMode: !negativeHandedness || cullMode === "none" ? cullMode : cullMode === "back" ? "front" : "back",
    blend: false,
    depthCompare: "less-equal",
    ...(convention?.mode === "reversed" ? { depthCompareV2: "greater-equal" as const, depthConventionApplied: true } : {}),
    ...(scissor ? { scissor } : {})
  };
}

const NO_MATRICES: readonly number[] = [];

/** No feature changes the caster's shape or coverage. `prd02.depthInstancing` only names what `instanced` says. */
function plainShadowVariant(variant: ShadowCasterVariantKey): boolean {
  for (const id in variant.features) if (id !== "prd02.depthInstancing" && variant.features[id] !== undefined) return false;
  return true;
}

/**
 * Draw the opaque, rigid, unclipped casters of a whole-map shadow pass with one WebGPU render pass, with the depth and
 * face culling of the general caster draw. Returns the casters that still need that draw: all of them on WebGL2, on a
 * target with its own viewport or when the pass asks for something the direct encoder does not carry.
 */
function drawPlainShadowCasters(device: RenderDevice, options: DepthPassOptions, entries: readonly PreparedDepthEntry[], submitted: (count: number) => void): readonly PreparedDepthEntry[] {
  const access = nativeDrawAccess(device), target = device.getRenderTarget?.();
  if (!access || !target || !options.shadowCasterSide || !options.variantResolver || options.scissor || options.shadowPoint || options.globalClipping || options.cullFixedShadowInstances
    || (options.clippingPass ?? "shadow") !== "shadow" || options.depthConvention?.mode === "logarithmic" || hasForwardDrawHooks() || !access.attachable(target)) return entries;
  const rest: PreparedDepthEntry[] = [], draws: DirectRigidDraw[] = [], states: RenderCommandState[] = [];
  const blocks = new Float32Array(entries.length * RIGID_DRAW_FLOATS), current = device.getDepthConvention?.();
  const viewProjection: Mat4 = options.viewProjectionMatrix ? toMat4(options.viewProjectionMatrix, "shadow") : SHARED_IDENTITY_MAT4;
  const zeroToOne = options.depthConvention?.clipRange === "zero-to-one";
  for (const entry of entries) {
    const item = entry.drawSource, base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
    const caster = entry.clip.groups.length > 0 || (base as { readonly graphMaterial?: unknown } | undefined)?.graphMaterial || lineProgramFor(item) ? undefined : selectDepthCasterGeometry(item, undefined);
    const variant = caster && plainDepth(caster.shadowGeometry ? { ...caster, shadowGeometry: undefined } : caster) ? options.variantResolver(caster) : undefined;
    const side = shadowCasterCullMode(options, base) ?? (variant?.doubleSided ? "none" : base?.renderState.cullMode === "front" ? "front" : "back");
    const instances = caster?.instanceTransforms;
    if (!caster || !variant || variant.skinning || variant.morphTargets || variant.alphaTest || variant.alphaHash || !plainShadowVariant(variant)
      || variant.instanced !== Boolean(instances) || (instances && (instances.length > PRD02_DEPTH_MAX_INSTANCES * 16 || instances.length % 16 !== 0
        || (side !== "none" && instancedItemNeedsPerInstanceCullState(caster, true))))) { rest.push(entry); continue; }
    const range = resolveDepthDrawRange(caster.geometry, undefined), at = draws.length * RIGID_DRAW_FLOATS;
    if (range.count === 0) { rest.push(entry); continue; }
    blocks.set(caster.modelMatrix ? multiplyMat4(viewProjection, toMat4(caster.modelMatrix, caster.label)) : viewProjection, at + RIGID_DRAW_LAYOUT.raster);
    blocks.set(caster.geometryMatrix ? toMat4(caster.geometryMatrix, caster.label) : SHARED_IDENTITY_MAT4, at + RIGID_DRAW_LAYOUT.geometry);
    blocks[at + RIGID_DRAW_LAYOUT.exactDepth] = zeroToOne ? 1 : 0;
    draws.push({ geometry: caster.geometry, range, instances: instances ? "still" : "none", instanceCount: instances ? instances.length / 16 : 1,
      ...(instances ? { moving: [instances, NO_MATRICES] as const } : {}) });
    states.push(resolveDepthDrawState(depthRenderState(undefined, side, options.depthConvention, renderItemHasNegativeHandedness(caster, true) !== (base?.renderState.frontFace === "cw")), current));
  }
  if (draws.length > 0) {
    access.drawShadowCasters(target, draws, blocks, states, zeroToOne);
    submitted(draws.length);
  }
  return rest;
}

function resolveDepthDrawRange(geometry: RenderItem["geometry"], range: RenderItem["drawRange"]): { readonly start: number; readonly count: number } {
  const available = geometry.indexBuffer?.count ?? geometry.vertexBuffer.vertexCount;
  if (!range) return { start: 0, count: available };
  if (!Number.isInteger(range.start) || range.start < 0 || !Number.isInteger(range.count) || range.count <= 0 || range.start + range.count > available) {
    throw new RenderDeviceError("Depth caster drawRange must fit inside geometry draw count", "DEPTH_DRAW_RANGE_INVALID", {
      start: range.start,
      count: range.count,
      available
    });
  }
  return range;
}

function identityMatrix(): Float32Array {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ]);
}

function toMat4(value: Float32Array | readonly number[], label?: string): Mat4 {
  const values = Array.from(value);
  if (values.length !== 16 || values.some((entry) => !Number.isFinite(entry))) {
    throw new Error(`DepthPass ${label ?? "caster"} matrix must contain 16 finite numbers.`);
  }
  return values as unknown as Mat4;
}
