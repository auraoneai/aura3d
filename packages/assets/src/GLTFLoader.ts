import { animatedTextureInfo, animatedTextureSlots } from "./GLTFAnimatedTextureSlots";
import { GLTFPluginRegistry, GLTFPluginSession, type GLTFExtensionFactory, type GLTFExtensionOptions } from "./GLTFPlugins";
import {
  PointLight,
  RectAreaLight,
  composeMat4,
  decomposeMat4,
  invertMat4,
  multiplyMat4,
  Renderable,
  type InstanceStreams,
  Scene,
  SpotLight,
  type Mat4 as SceneMat4,
  type Quat as SceneQuat,
  type SceneNode,
  type Vec3 as SceneVec3
} from "@aura3d/scene";
import { AnimationClip, AnimationTrack, Skeleton } from "@aura3d/animation/asset-runtime";
import type { Mat4, Quat, SerializedAnimationClip, SkinningPalette, TrackValueType, Vec3 } from "@aura3d/animation";
import { mergeAssetRequestOptions, redactAssetUrl, requestIdentityDetails, type AssetLoadProgress, type AssetLoadRequest, type AssetLoader, type AssetRequestOptions } from "./AssetLoader";
import { fetchBytes, isNonRetryableAssetError, verifyAssetBytes } from "./LoaderFetch";
import {
  evaluateGLTFExtensionSupport,
  type GLTFExtensionSupportEvaluation
} from "./GLTFExtensionSupport";
import {
  getGLTFLightAnimationTrackIdentity,
  getGLTFLightSceneIdentity,
  registerGLTFLightAnimationTrack,
  registerGLTFLightSceneInstance
} from "./GLTFLightPointerIdentity";
import { readGLTFXmpMetadata, type GLTFXmpMetadata, type GLTFXmpSource } from "./GLTFXmpMetadata";
import { LoadContext } from "./LoadContext";

type GLTFComponentType = 5120 | 5121 | 5122 | 5123 | 5125 | 5126;
type GLTFSparseIndexComponentType = 5121 | 5123 | 5125;
type GLTFAccessorType = "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT4";

const DEFAULT_GLTF_MATERIAL_NAME = "default-material";
const RUNTIME_MATERIAL_KEY_MARKER = "#aura3d-runtime:";
const DISPOSE_GLTF_ASSET = Symbol("disposeGLTFAsset");
const MAX_COLORED_INSTANCES = 1_000_000;
/**
 * Joints addressable through a uniform-array palette. Skins above this still render:
 * the palette is uploaded as an RGBA32F data texture instead.
 */
const MAX_UNIFORM_ARRAY_SKIN_JOINTS = 96;

/** Absolute ceiling, bounded by the data-texture palette size. */
const MAX_RENDERABLE_SKIN_JOINTS = 1024;

interface GLTFBuffer {
  readonly uri?: string;
  readonly byteLength: number;
  readonly extensions?: Partial<Record<typeof GLTF_MESHOPT_EXTENSION_NAMES[number], { readonly fallback?: boolean }>>;
}

interface GLTFBufferView {
  readonly buffer: number;
  readonly byteOffset?: number;
  readonly byteLength: number;
  readonly byteStride?: number;
  readonly extensions?: {
    readonly EXT_meshopt_compression?: GLTFMeshoptCompressionExtension;
    readonly KHR_meshopt_compression?: GLTFMeshoptCompressionExtension;
  };
}

interface GLTFMeshoptCompressionExtension {
  readonly buffer: number;
  readonly byteOffset?: number;
  readonly byteLength: number;
  readonly byteStride: number;
  readonly count: number;
  readonly mode: "ATTRIBUTES" | "TRIANGLES" | "INDICES";
  readonly filter?: "NONE" | "OCTAHEDRAL" | "QUATERNION" | "EXPONENTIAL" | "COLOR";
}

interface GLTFAccessor {
  readonly bufferView?: number;
  readonly byteOffset?: number;
  readonly componentType: GLTFComponentType;
  readonly count: number;
  readonly type: GLTFAccessorType;
  readonly normalized?: boolean;
  readonly sparse?: GLTFSparseAccessor;
}

interface GLTFSparseAccessor {
  readonly count: number;
  readonly indices: {
    readonly bufferView: number;
    readonly byteOffset?: number;
    readonly componentType: GLTFSparseIndexComponentType;
  };
  readonly values: {
    readonly bufferView: number;
    readonly byteOffset?: number;
  };
}

interface GLTFPrimitive {
  readonly attributes: Readonly<Record<string, number>>;
  readonly indices?: number;
  readonly material?: number;
  readonly targets?: readonly Readonly<Record<string, number>>[];
  readonly mode?: number;
  readonly extensions?: {
    readonly KHR_gaussian_splatting?: Record<string, unknown>;
    readonly KHR_draco_mesh_compression?: {
      readonly bufferView: number;
      readonly attributes: Readonly<Record<string, number>>;
    };
    readonly KHR_materials_variants?: {
      readonly mappings?: readonly {
        readonly material: number;
        readonly variants: readonly number[];
      }[];
    };
  };
}

interface GLTFMesh {
  readonly name?: string;
  readonly primitives: readonly GLTFPrimitive[];
  readonly weights?: readonly number[];
}

interface GLTFNode {
  readonly name?: string;
  readonly camera?: number;
  readonly mesh?: number;
  readonly weights?: readonly number[];
  readonly skin?: number;
  readonly children?: readonly number[];
  readonly translation?: readonly [number, number, number];
  readonly scale?: readonly [number, number, number];
  readonly rotation?: readonly [number, number, number, number];
  readonly matrix?: readonly number[];
  readonly extras?: Readonly<Record<string, unknown>>;
  readonly extensions?: {
    readonly KHR_lights_punctual?: {
      readonly light: number;
    };
    readonly EXT_mesh_gpu_instancing?: {
      readonly attributes: Readonly<Record<string, number>>;
    };
    readonly MSFT_lod?: {
      readonly ids?: readonly number[];
    };
  };
  /**
   * PRD-05 §6.3.6 — parsed LOD chain (derived during `GLTFLoader.load`, not a
   * JSON field): `extensions.MSFT_lod.ids` zipped with
   * `extras.MSFT_screencoverage`. `lods[0]` is LOD1 — the holder node is LOD0.
   */
  lods?: readonly {
    readonly nodeIndex: number;
    /** `nodes[nodeIndex].mesh`, resolved at parse time for runtime consumers. */
    readonly meshIndex?: number;
    readonly screenCoverage?: number;
  }[];
}

interface GLTFMaterial {
  readonly name?: string;
  readonly pbrMetallicRoughness?: {
    readonly baseColorFactor?: readonly [number, number, number, number];
    readonly baseColorTexture?: GLTFTextureInfo;
    readonly metallicFactor?: number;
    readonly roughnessFactor?: number;
    readonly metallicRoughnessTexture?: GLTFTextureInfo;
  };
  readonly normalTexture?: GLTFTextureInfo & { readonly scale?: number };
  readonly occlusionTexture?: GLTFTextureInfo & { readonly strength?: number };
  readonly emissiveTexture?: GLTFTextureInfo;
  readonly emissiveFactor?: readonly [number, number, number];
  readonly alphaMode?: "OPAQUE" | "MASK" | "BLEND";
  readonly alphaCutoff?: number;
  readonly doubleSided?: boolean;
  readonly extensions?: {
    readonly KHR_materials_unlit?: Record<string, never>;
    readonly KHR_materials_diffuse_roughness?: {
      readonly diffuseRoughnessFactor?: number;
      readonly diffuseRoughnessTexture?: GLTFTextureInfo;
    };
    readonly EXT_materials_bump?: {
      readonly bumpFactor?: number;
      readonly bumpTexture?: GLTFTextureInfo;
    };
    readonly KHR_materials_emissive_strength?: {
      readonly emissiveStrength?: number;
    };
    readonly KHR_materials_clearcoat?: {
      readonly clearcoatFactor?: number;
      readonly clearcoatTexture?: GLTFTextureInfo;
      readonly clearcoatRoughnessFactor?: number;
      readonly clearcoatRoughnessTexture?: GLTFTextureInfo;
      readonly clearcoatNormalTexture?: GLTFTextureInfo & { readonly scale?: number };
    };
    readonly KHR_materials_transmission?: {
      readonly transmissionFactor?: number;
      readonly transmissionTexture?: GLTFTextureInfo;
    };
    readonly KHR_materials_diffuse_transmission?: {
      readonly diffuseTransmissionFactor?: number;
      readonly diffuseTransmissionTexture?: GLTFTextureInfo;
      readonly diffuseTransmissionColorFactor?: readonly [number, number, number];
      readonly diffuseTransmissionColorTexture?: GLTFTextureInfo;
    };
    readonly KHR_materials_volume?: {
      readonly thicknessFactor?: number;
      readonly thicknessTexture?: GLTFTextureInfo;
      readonly attenuationDistance?: number;
      readonly attenuationColor?: readonly [number, number, number];
    };
    readonly KHR_materials_ior?: {
      readonly ior?: number;
    };
    readonly KHR_materials_specular?: {
      readonly specularFactor?: number;
      readonly specularTexture?: GLTFTextureInfo;
      readonly specularColorFactor?: readonly [number, number, number];
      readonly specularColorTexture?: GLTFTextureInfo;
    };
    readonly KHR_materials_sheen?: {
      readonly sheenColorFactor?: readonly [number, number, number];
      readonly sheenColorTexture?: GLTFTextureInfo;
      readonly sheenRoughnessFactor?: number;
      readonly sheenRoughnessTexture?: GLTFTextureInfo;
    };
    readonly KHR_materials_anisotropy?: {
      readonly anisotropyStrength?: number;
      readonly anisotropyRotation?: number;
      readonly anisotropyTexture?: GLTFTextureInfo;
    };
    readonly KHR_materials_iridescence?: {
      readonly iridescenceFactor?: number;
      readonly iridescenceTexture?: GLTFTextureInfo;
      readonly iridescenceIor?: number;
      readonly iridescenceThicknessMinimum?: number;
      readonly iridescenceThicknessMaximum?: number;
      readonly iridescenceThicknessTexture?: GLTFTextureInfo;
    };
    readonly KHR_materials_dispersion?: {
      readonly dispersion?: number;
    };
    readonly KHR_materials_pbrSpecularGlossiness?: {
      readonly diffuseFactor?: readonly [number, number, number, number];
      readonly diffuseTexture?: GLTFTextureInfo;
      readonly specularFactor?: readonly [number, number, number];
      readonly glossinessFactor?: number;
      readonly specularGlossinessTexture?: GLTFTextureInfo;
    };
  };
}

interface GLTFTextureInfo {
  readonly index: number;
  readonly texCoord?: number;
  readonly extensions?: {
    readonly KHR_texture_transform?: GLTFTextureTransform;
  };
}

interface GLTFTextureTransform {
  readonly offset?: readonly [number, number];
  readonly scale?: readonly [number, number];
  readonly rotation?: number;
  readonly texCoord?: number;
}

interface GLTFImage {
  readonly name?: string;
  readonly uri?: string;
  readonly mimeType?: string;
  readonly bufferView?: number;
}

interface GLTFTexture {
  readonly name?: string;
  readonly sampler?: number;
  readonly source?: number;
  readonly extensions?: {
    readonly EXT_texture_avif?: {
      readonly source: number;
    };
    readonly EXT_texture_webp?: {
      readonly source: number;
    };
    readonly KHR_texture_basisu?: {
      readonly source: number;
    };
  };
}

interface GLTFSampler {
  readonly name?: string;
  readonly magFilter?: number;
  readonly minFilter?: number;
  readonly wrapS?: number;
  readonly wrapT?: number;
}

interface GLTFScene {
  readonly name?: string;
  readonly nodes?: readonly number[];
}

interface GLTFSkin {
  readonly name?: string;
  readonly joints: readonly number[];
  readonly inverseBindMatrices?: number;
  readonly skeleton?: number;
}

interface GLTFAnimationSampler {
  readonly input: number;
  readonly output: number;
  readonly interpolation?: "LINEAR" | "STEP" | "CUBICSPLINE";
}

interface GLTFAnimationChannel {
  readonly sampler: number;
  readonly target: {
    readonly node?: number;
    readonly path: "translation" | "rotation" | "scale" | "weights" | "pointer";
    readonly extensions?: {
      readonly KHR_animation_pointer?: {
        readonly pointer?: string;
      };
    };
  };
}

interface GLTFAnimation {
  readonly name?: string;
  readonly samplers: readonly GLTFAnimationSampler[];
  readonly channels: readonly GLTFAnimationChannel[];
}

interface GLTFCamera {
  readonly name?: string;
  readonly type: "perspective" | "orthographic";
  readonly perspective?: {
    readonly aspectRatio?: number;
    readonly yfov: number;
    readonly znear: number;
    readonly zfar?: number;
  };
  readonly orthographic?: {
    readonly xmag: number;
    readonly ymag: number;
    readonly znear: number;
    readonly zfar: number;
  };
}

interface GLTFLight {
  readonly name?: string;
  readonly type: "directional" | "point" | "spot";
  readonly color?: readonly number[];
  readonly intensity?: number;
  readonly range?: number;
  readonly spot?: {
    readonly innerConeAngle?: number;
    readonly outerConeAngle?: number;
  };
  readonly extras?: { readonly a3d_rect_area?: { readonly width?: number; readonly height?: number; readonly twoSided?: boolean } };
}

/**
 * The top-level object of a glTF 2.0 JSON document, as parsed from a `.gltf` file or the JSON chunk of a
 * `.glb`. Indices refer to the arrays of the same document. Nothing in it has been validated.
 */
export interface GLTFJson {
  readonly asset?: { readonly version?: string; readonly minVersion?: string; readonly generator?: string; readonly copyright?: string; readonly extras?: unknown };
  readonly extensionsUsed?: readonly string[];
  readonly extensionsRequired?: readonly string[];
  readonly buffers?: readonly GLTFBuffer[];
  readonly bufferViews?: readonly GLTFBufferView[];
  readonly accessors?: readonly GLTFAccessor[];
  readonly images?: readonly GLTFImage[];
  readonly textures?: readonly GLTFTexture[];
  readonly samplers?: readonly GLTFSampler[];
  readonly meshes?: readonly GLTFMesh[];
  readonly materials?: readonly GLTFMaterial[];
  readonly cameras?: readonly GLTFCamera[];
  readonly nodes?: readonly GLTFNode[];
  readonly scenes?: readonly GLTFScene[];
  readonly scene?: number;
  readonly skins?: readonly GLTFSkin[];
  readonly animations?: readonly GLTFAnimation[];
  readonly extensions?: {
    readonly KHR_lights_punctual?: {
      readonly lights?: readonly GLTFLight[];
    };
    readonly KHR_materials_variants?: {
      readonly variants?: readonly {
        readonly name?: string;
      }[];
    };
  };
}

/**
 * One glTF mesh primitive with its vertex data read into plain arrays, one row per vertex. Strips, fans and
 * line loops are already expanded, so `indices`, when present, lists separate points, line segments or triangles.
 * An attribute the primitive does not have is an empty array.
 */
export interface GLTFMeshAsset {
  /** Native importers may attach named shader attributes in vertex order. */
  readonly customAttributes?: Readonly<Record<string, { readonly components: 1 | 2 | 3 | 4; readonly values: Float32Array }>>;
  /**
   * Key of this mesh primitive in the geometry, morph-target and skin lookups; distinct within one asset. It is the
   * authored glTF mesh name, except for a mesh that repeats an earlier mesh's name, which is suffixed with `#<mesh index>`.
   */
  readonly name: string;
  readonly sourceMeshIndex: number;
  readonly primitiveIndex: number;
  readonly topology: "triangles" | "lines" | "points";
  readonly geometry: GLTFGeometryAsset;
  readonly positions: readonly (readonly [number, number, number])[];
  readonly normals: readonly (readonly [number, number, number])[];
  readonly texcoords: readonly (readonly [number, number])[];
  readonly texcoordSets: readonly (readonly (readonly [number, number])[])[];
  readonly tangents: readonly (readonly [number, number, number, number])[];
  readonly colors: readonly (readonly [number, number, number, number])[];
  readonly joints: readonly (readonly [number, number, number, number])[];
  readonly weights: readonly (readonly [number, number, number, number])[];
  /** Second influence set from `JOINTS_1`, present only for eight-influence meshes. */
  readonly joints1?: readonly (readonly [number, number, number, number])[];
  /** Second influence set from `WEIGHTS_1`, present only for eight-influence meshes. */
  readonly weights1?: readonly (readonly [number, number, number, number])[];
  readonly morphTargets: readonly GLTFMorphTargetAsset[];
  readonly morphWeights: readonly number[];
  readonly indices?: readonly number[];
  readonly material: string;
  readonly materialIndex?: number;
  readonly materialVariants: readonly GLTFMaterialVariantMappingAsset[];
  /**
   * Legacy first skin referencing this shared mesh. A glTF node, rather than
   * the mesh, owns the actual skin binding; see `gltfSkinBinding` on imported
   * renderable nodes when binding an instantiated scene.
   */
  readonly skinIndex?: number;
  /** The authored mesh primitive name, set only when `name` was suffixed because an earlier mesh used the same name. */
  readonly authoredName?: string;
}

/** @internal Source identity carried by a skinned scene renderable's userData. */
export interface GLTFSkinBindingProvenance {
  readonly assetId: string;
  readonly nodeIndex: number;
  readonly meshIndex: number;
  readonly primitiveIndex: number;
  readonly skinIndex: number;
}

export interface GLTFRuntimeMaterialContract {
  readonly skinned?: boolean;
  readonly instanced?: boolean;
  readonly extraInfluences?: boolean;
}

export interface GLTFRuntimeMaterialKey {
  readonly material: string;
  readonly contract: GLTFRuntimeMaterialContract;
}

export interface GLTFMorphTargetAsset {
  /** Morph target / blendshape name (from `mesh.extras.targetNames`), when authored. */
  readonly name?: string;
  readonly positions: readonly (readonly [number, number, number])[];
  readonly normals: readonly (readonly [number, number, number])[];
  readonly tangents: readonly (readonly [number, number, number])[];
  /** Per-vertex RGB or RGBA color deltas (`COLOR_0` morph target attribute). */
  readonly colors?: readonly (readonly [number, number, number] | readonly [number, number, number, number])[];
}

/** Size and local-space bounding box of one mesh primitive. `indexCount` is 0 for a primitive without indices. */
export interface GLTFGeometryAsset {
  readonly vertexCount: number;
  readonly indexCount: number;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
}

/**
 * What a loaded document contains and what the loader could not use: feature tags, the extensions it
 * declares, counts of meshes, vertices, materials, textures, animations and skins, and which compression
 * schemes it uses. Check `unsupportedExtensions` and `unsupportedFeatures` before assuming the asset renders as authored.
 */
export interface GLTFLoaderDiagnostics {
  readonly schemaVersion: "gltf-loader-diagnostics";
  readonly features: readonly string[];
  readonly extensionsUsed: readonly string[];
  readonly extensionsRequired: readonly string[];
  readonly unsupportedExtensions: readonly string[];
  readonly extensionSupport?: GLTFExtensionSupportEvaluation;
  /** Extension payloads actually present in the source, excluding declarations and extras. */
  readonly extensionPayloads?: readonly string[];
  /** Source associations retained even after decoding compressed accessors. */
  readonly extensionBindings?: {
    readonly geometries: Readonly<Record<string, readonly string[]>>;
    readonly textures: readonly (readonly string[])[];
    readonly materials: readonly (readonly string[])[];
  };
  readonly unsupportedFeatures: readonly string[];
  readonly meshCount: number;
  readonly primitiveCount: number;
  readonly vertexCount: number;
  readonly indexCount: number;
  readonly materialCount: number;
  readonly textureCount: number;
  readonly imageCount: number;
  readonly animationCount: number;
  readonly skinCount: number;
  readonly morphTargetCount: number;
  readonly materialFeatures: readonly string[];
  readonly textureSlots: readonly string[];
  readonly compression: {
    readonly draco: boolean;
    readonly meshopt: boolean;
    readonly ktx2Basis: boolean;
  };
  readonly loadProfile?: GLTFLoaderLoadProfileDiagnostics;
}

export interface GLTFLoaderLoadProfileDiagnostics {
  readonly schemaVersion: "gltf-loader-load-profile";
  readonly documentBytes: number;
  readonly binaryChunkBytes: number;
  readonly bufferBytes: number;
  readonly imageBytes: number;
  readonly embeddedImageBytes: number;
  readonly externalImageCount: number;
  readonly bufferViewImageCount: number;
  readonly accessorReadCount: number;
  readonly uniqueAccessorReadCount: number;
  readonly accessorCacheHitCount: number;
  readonly accessorRowsRead: number;
  readonly accessorValuesRead: number;
  readonly accessorReadMs: number;
  readonly dataViewCacheEntries: number;
  readonly largestAccessors: readonly GLTFAccessorLoadProfileEntry[];
}

export interface GLTFAccessorLoadProfileEntry {
  readonly accessorIndex: number;
  readonly count: number;
  readonly type: "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT4";
  readonly componentType: 5120 | 5121 | 5122 | 5123 | 5125 | 5126;
  readonly componentCount: number;
  readonly byteLength: number;
  readonly bufferView?: number;
}

/** Authored source of one imported KHR_animation_pointer track. */
export interface GLTFAnimationPointerTrackProvenance {
  readonly animationIndex: number;
  readonly channelIndex: number;
  readonly pointer: string;
  readonly required: boolean;
}

interface RequiredEmissiveDefaultSource {
  readonly material: WeakRef<GLTFMaterialAsset>;
  readonly provenance: GLTFAnimationPointerTrackProvenance;
  readonly target: string;
}

interface RequiredEmissiveDefaultTrack {
  readonly track: WeakRef<AnimationTrack>;
  readonly path: string;
  readonly pointer: string;
}

// Runtime materials collapse an absent extension and an authored default to
// the same number. Keep the source proof off caller-owned objects and key it
// by the actual imported track, not by a material name, index, or value.
const requiredEmissiveDefaultSources = new WeakMap<AnimationTrack, RequiredEmissiveDefaultSource>();
const requiredEmissiveDefaultTracks = new WeakMap<object, readonly RequiredEmissiveDefaultTrack[]>();

/** @internal Inspect, but never expose or alter, loader-owned source evidence. */
export function inspectRequiredEmissiveDefaultSource(
  track: AnimationTrack,
  provenance: GLTFAnimationPointerTrackProvenance | undefined,
  material: GLTFMaterialAsset | undefined
): "verified" | "changed" | undefined {
  const source = requiredEmissiveDefaultSources.get(track);
  if (!source) return undefined;
  return provenance === source.provenance && material !== undefined && material === source.material.deref() &&
    track.target === source.target ? "verified" : "changed";
}

/** @internal Detect a missing or duplicated original track without identifying its replacement. */
export function inspectRequiredEmissiveDefaultTrackLoss(
  lookup: GLTFAsset["animationPointerForTrack"],
  animations: readonly AnimationClip[]
): { readonly path: string; readonly pointer: string; readonly message: string } | undefined {
  const expected = lookup && requiredEmissiveDefaultTracks.get(lookup);
  if (!expected) return undefined;
  const counts = new Map<AnimationTrack, number>();
  for (const animation of animations) for (const track of animation.tracks) {
    counts.set(track, (counts.get(track) ?? 0) + 1);
  }
  for (const entry of expected) {
    const track = entry.track.deref();
    if (!track || counts.get(track) !== 1) {
      return Object.freeze({
        path: entry.path, pointer: entry.pointer,
        message: "The original required emissive-strength track was removed, reconstructed, or duplicated."
      });
    }
  }
  return undefined;
}

/**
 * A loaded glTF document held as CPU data: images, materials, meshes, cameras, lights, skins and animation
 * clips. It owns no GPU resources. `createScene()` builds a new scene graph from it each time, and the loader
 * that produced it must `dispose` it, after which both methods throw.
 *
 * @example
 * import { GLTFLoader, LoadContext, type GLTFAsset } from "@aura3d/engine/assets";
 *
 * const loader = new GLTFLoader();
 * const asset: GLTFAsset = await loader.load({ url: "/models/shoe.glb" }, new LoadContext());
 * console.log(asset.scenes.map((scene) => scene.name), asset.materialVariants.map((variant) => variant.name));
 * const scene = asset.createScene({ materialVariant: asset.materialVariants[0]?.name });
 * console.log(scene.root.children.length);
 * loader.dispose(asset);
 */
export interface GLTFAsset {
  /** Mesh-local splat primitives with scene instance transforms in the declared basis. */
  readonly gaussianSplats?: readonly import("./loaders/GaussianSplatLoader").GaussianSplatData[];
  /** Parsed custom extension values owned by this asset until disposal. */
  readonly extensionResults?: ReadonlyMap<string, unknown>;
  readonly url: string;
  readonly disposed: boolean;
  /**
   * Opaque identity for a loaded asset with skins or animations, not a content
   * hash or URL. Its scene instances and skinned renderables retain it through
   * cloning and scene serialization; the scene container identifies the actor.
   * Optional for static assets and existing structural GLTFAsset implementations.
   */
  readonly gltfAssetId?: string;
  /**
   * Source node for an imported node-animation track. Keyed by track object,
   * not clip/target name; material/light tracks and foreign or reconstructed
   * tracks return undefined. It can be passed to the animation runtime.
   */
  readonly nodeIndexForTrack?: (track: AnimationTrack) => number | undefined;
  /**
   * Immutable source metadata for an original imported pointer track. Ordinary
   * glTF channels, foreign tracks and reconstructed/serialized tracks return
   * undefined; a clone of the scene still uses the original asset's tracks.
   * Optional for structural assets produced by other format adapters.
   */
  readonly animationPointerForTrack?: (track: AnimationTrack) => GLTFAnimationPointerTrackProvenance | undefined;
  /**
   * Whether an original node/light track's source occurs in the exact scene
   * built by this asset. This immutable creation-time snapshot proves an
   * authored scene omission, not the current state of a mutable scene. Cloned,
   * reconstructed and foreign scenes/tracks return undefined.
   */
  readonly sceneIncludesTrackTarget?: (scene: Scene, track: AnimationTrack) => boolean | undefined;
  /**
   * Canonical source mesh/skin binding for an authored node, used to validate
   * scene metadata without inferring the skin from a shared mesh name.
   */
  readonly skinBindingForNode?: (nodeIndex: number) =>
    Readonly<Pick<GLTFSkinBindingProvenance, "meshIndex" | "skinIndex">> | undefined;
  readonly loaderDiagnostics: GLTFLoaderDiagnostics;
  /** Source document `asset` provenance; absent for structural assets from other adapters. */
  readonly documentMetadata?: GLTFDocumentMetadata;
  /** `KHR_xmp_json_ld` metadata packets of the document; absent when the file carries none. */
  readonly xmpMetadata?: GLTFXmpMetadata;
  readonly images: readonly GLTFImageAsset[];
  readonly textures: readonly GLTFTextureAsset[];
  readonly materials: readonly GLTFMaterialAsset[];
  readonly materialVariants: readonly GLTFMaterialVariantAsset[];
  readonly scenes: readonly GLTFSceneAsset[];
  readonly defaultScene: number;
  readonly meshes: readonly GLTFMeshAsset[];
  readonly cameras: readonly GLTFCameraAsset[];
  readonly lights: readonly GLTFLightAsset[];
  readonly skins: readonly GLTFSkinAsset[];
  readonly animations: readonly AnimationClip[];
  /** @internal Images whose authored texture transforms have required pointer channels. */
  readonly requiredTextureAnimationTargets?: readonly GLTFRequiredTextureAnimationTarget[];
  /**
   * Build a new scene graph for one scene of the document. The caller owns the returned scene. Throws when the
   * asset is disposed, the scene index or name does not exist, or the material variant is not defined.
   */
  createScene(options?: GLTFSceneCreateOptions): Scene;
  /** A JSON-safe copy of the asset, with image bytes replaced by their length. Throws when the asset is disposed. */
  toJSON(): SerializedGLTFAsset;
}

/** @internal Source identity needed to validate a required texture animation after decoding. */
export interface GLTFRequiredTextureAnimationTarget {
  readonly clipName: string;
  readonly target: string;
  readonly materialIndex: number;
  readonly materialName: string;
  readonly textureIndex: number;
  readonly imageIndex: number;
}

interface DisposableGLTFAsset extends GLTFAsset {
  [DISPOSE_GLTF_ASSET](): void;
}

/**
 * Which scene of the document to build and which material variant to apply. Without `sceneIndex` or
 * `sceneName` the document's default scene is used. Passing both throws.
 */
export interface GLTFSceneCreateOptions {
  readonly materialVariant?: string;
  readonly sceneIndex?: number;
  readonly sceneName?: string;
}

/**
 * One image of the document. `data` holds the encoded bytes for buffer-view and `data:` images, and for
 * external images when the load had an integrity policy. Otherwise the image is fetched from `uri` when render resources are created.
 */
export interface GLTFImageAsset {
  readonly name: string;
  readonly uri?: string;
  readonly mimeType?: string;
  readonly data?: ArrayBuffer;
}

// Request credentials are deliberately kept off the public asset and its JSON representation.
const imageRequestContexts = new WeakMap<GLTFAsset, { readonly options: AssetRequestOptions; readonly documentUrl: string; readonly baseUrl: string; readonly onProgress?: AssetLoadRequest["onProgress"] }>();

/** @internal Resolve the original document's policy for a deferred image request. */
export function gltfImageRequestOptions(asset: GLTFAsset, uri: string, overrides: AssetRequestOptions = {}): AssetRequestOptions {
  const record = imageRequestContexts.get(asset);
  if (!record) return overrides;
  const context = new LoadContext({ ...mergeAssetRequestOptions(record.options, overrides), documentUrl: record.documentUrl, baseUrl: record.baseUrl });
  return context.requestOptionsFor(uri);
}

/** @internal Deferred image loads retain the document subscriber's progress callback. */
export function gltfImageRequestProgress(asset: GLTFAsset): AssetLoadRequest["onProgress"] {
  return imageRequestContexts.get(asset)?.onProgress;
}

/** One glTF texture: the index of its image in `images`, the index of its sampler, and that sampler resolved to filter and wrap modes. */
export interface GLTFTextureAsset {
  /** Present only for optional EXT_texture_avif with a distinct core image. */
  readonly avifFallbackSource?: number;
  readonly name: string;
  readonly source: number;
  readonly sampler?: number;
  readonly samplerDescriptor?: GLTFSamplerAsset;
}

/** One scene of the document: its name (`scene-<index>` when unnamed) and the indices of its root nodes. */
export interface GLTFSceneAsset {
  readonly name: string;
  readonly nodeIndices: readonly number[];
}

/** Filtering and wrapping of a texture. A sampler that omits a field gets trilinear minification, linear magnification and `"repeat"`. */
export interface GLTFSamplerAsset {
  readonly minFilter: "nearest" | "linear" | "nearest-mipmap-nearest" | "linear-mipmap-nearest" | "nearest-mipmap-linear" | "linear-mipmap-linear";
  readonly magFilter: "nearest" | "linear";
  readonly addressU: "clamp-to-edge" | "repeat" | "mirror-repeat";
  readonly addressV: "clamp-to-edge" | "repeat" | "mirror-repeat";
}

/**
 * One glTF material with every factor resolved to its value or the glTF default, and each texture reference
 * resolved to texture, image and UV-set indices. Extension blocks are present only when the document has them.
 */
export interface GLTFMaterialAsset {
  /** Native opacity map, sampled separately from base color. */
  readonly alphaTexture?: GLTFResolvedTextureInfo;
  /**
   * Native classic (Phong) environment reflection: an equirectangular sRGB map, already multiplied by the reflection
   * colour and factor, sampled along the view reflected about the shading normal and added to the emitted light.
   * Native importers set it (the FBX importer for ReflectionColor maps); glTF documents have no equivalent.
   */
  readonly reflectionTexture?: GLTFResolvedTextureInfo;
  /**
   * Native classic (Phong) reflection without a map: a linear RGB tint (reflection colour x factor) applied to a mirror
   * lookup of the scene environment the renderer binds (its probe, environment map or procedural sky) along the view
   * reflected about the shading normal, added to the emitted light. Ignored when `reflectionTexture` is present.
   * Native importers set it (the FBX importer for ReflectionColor without a map); glTF documents have no equivalent.
   */
  readonly reflectionColor?: readonly [number, number, number];
  /**
   * Unique within the asset. glTF material names are not unique (the Khronos
   * MaterialsVariantsShoe gives every variant material the same name), and
   * runtime material libraries, variant mappings and slot overrides key by
   * name, so a repeated authored name is suffixed with `#<material index>`.
   */
  readonly name: string;
  /** The authored glTF name when `name` was made unique; absent otherwise. */
  readonly sourceName?: string;
  readonly unlit: boolean;
  readonly baseColorFactor: readonly [number, number, number, number];
  readonly baseColorTexture?: GLTFResolvedTextureInfo;
  readonly metallicFactor: number;
  readonly roughnessFactor: number;
  readonly metallicRoughnessTexture?: GLTFResolvedTextureInfo;
  readonly normalTexture?: GLTFResolvedTextureInfo & { readonly scale: number };
  readonly occlusionTexture?: GLTFResolvedTextureInfo & { readonly strength: number };
  readonly emissiveTexture?: GLTFResolvedTextureInfo;
  readonly emissiveFactor: readonly [number, number, number];
  readonly emissiveStrength: number;
  readonly clearcoat?: GLTFClearcoatMaterialExtension;
  readonly diffuseRoughness?: GLTFDiffuseRoughnessMaterialExtension;
  readonly bump?: GLTFBumpMaterialExtension;
  readonly transmission?: GLTFTransmissionMaterialExtension;
  readonly diffuseTransmission?: GLTFDiffuseTransmissionMaterialExtension;
  readonly volume?: GLTFVolumeMaterialExtension;
  readonly ior?: number;
  readonly specular?: GLTFSpecularMaterialExtension;
  readonly pbrSpecularGlossiness?: GLTFPBRSpecularGlossinessMaterialExtension;
  readonly sheen?: GLTFSheenMaterialExtension;
  readonly anisotropy?: GLTFAnisotropyMaterialExtension;
  readonly iridescence?: GLTFIridescenceMaterialExtension;
  readonly dispersion?: number;
  readonly alphaMode: "OPAQUE" | "MASK" | "BLEND";
  readonly alphaCutoff: number;
  readonly doubleSided: boolean;
}

/** The source glTF document's `asset` object, captured at load time. */
export interface GLTFDocumentMetadata {
  readonly version?: string;
  readonly minVersion?: string;
  readonly generator?: string;
  readonly copyright?: string;
  /** JSON extras as parsed from the document; consumers must treat it as untrusted data. */
  readonly extras?: unknown;
}

/** One `KHR_materials_variants` variant. Pass its `name` as `materialVariant` to `createScene`. */
export interface GLTFMaterialVariantAsset {
  readonly name: string;
}

/** For one mesh primitive, the material it uses when a given variant is selected. */
export interface GLTFMaterialVariantMappingAsset {
  readonly variantIndex: number;
  readonly variant: string;
  readonly materialIndex: number;
  readonly material: string;
}

/** `KHR_materials_clearcoat` values of a material: layer strength and roughness from 0 to 1, with optional textures. */
export interface GLTFClearcoatMaterialExtension {
  readonly factor: number;
  readonly texture?: GLTFResolvedTextureInfo;
  readonly roughnessFactor: number;
  readonly roughnessTexture?: GLTFResolvedTextureInfo;
  readonly normalTexture?: GLTFResolvedTextureInfo & { readonly scale: number };
}

/** Draft KHR_materials_diffuse_roughness; the linear texture uses its red channel. */
export interface GLTFDiffuseRoughnessMaterialExtension {
  readonly factor: number;
  readonly texture?: GLTFResolvedTextureInfo;
}

/** Draft EXT_materials_bump; the linear height texture uses its red channel. */
export interface GLTFBumpMaterialExtension {
  readonly factor: number;
  readonly texture?: GLTFResolvedTextureInfo;
}

/** `KHR_materials_transmission` values of a material: the fraction of light passing through, from 0 to 1. */
export interface GLTFTransmissionMaterialExtension {
  readonly factor: number;
  readonly texture?: GLTFResolvedTextureInfo;
}

export interface GLTFDiffuseTransmissionMaterialExtension {
  readonly factor: number;
  readonly texture?: GLTFResolvedTextureInfo;
  readonly colorFactor: readonly [number, number, number];
  readonly colorTexture?: GLTFResolvedTextureInfo;
}

/** `KHR_materials_volume` values of a material: thickness, and the colour and distance of absorption inside the volume. */
export interface GLTFVolumeMaterialExtension {
  readonly thicknessFactor: number;
  readonly thicknessTexture?: GLTFResolvedTextureInfo;
  readonly attenuationDistance: number;
  readonly attenuationColor: readonly [number, number, number];
}

/** `KHR_materials_specular` values of a material: specular strength from 0 to 1 and a linear RGB tint. */
export interface GLTFSpecularMaterialExtension {
  readonly factor: number;
  readonly texture?: GLTFResolvedTextureInfo;
  readonly colorFactor: readonly [number, number, number];
  readonly colorTexture?: GLTFResolvedTextureInfo;
}

/** The archived `KHR_materials_pbrSpecularGlossiness` values of a material. The loader also converts them to a metallic-roughness material. */
export interface GLTFPBRSpecularGlossinessMaterialExtension {
  readonly diffuseFactor: readonly [number, number, number, number];
  readonly diffuseTexture?: GLTFResolvedTextureInfo;
  readonly specularFactor: readonly [number, number, number];
  readonly glossinessFactor: number;
  readonly specularGlossinessTexture?: GLTFResolvedTextureInfo;
}

function createSpecularFromSpecularGlossiness(
  extension: GLTFPBRSpecularGlossinessMaterialExtension | undefined
): GLTFSpecularMaterialExtension | undefined {
  if (!extension) return undefined;
  return {
    factor: 1,
    colorFactor: extension.specularFactor,
    colorTexture: extension.specularGlossinessTexture
  };
}

/** `KHR_materials_sheen` values of a material: a linear RGB sheen colour and its roughness from 0 to 1. */
export interface GLTFSheenMaterialExtension {
  readonly colorFactor: readonly [number, number, number];
  readonly colorTexture?: GLTFResolvedTextureInfo;
  readonly roughnessFactor: number;
  readonly roughnessTexture?: GLTFResolvedTextureInfo;
}

export interface GLTFAnisotropyMaterialExtension {
  readonly strength: number;
  readonly rotation: number;
  readonly texture?: GLTFResolvedTextureInfo;
}

export interface GLTFIridescenceMaterialExtension {
  readonly factor: number;
  readonly texture?: GLTFResolvedTextureInfo;
  readonly ior: number;
  readonly thicknessMinimum: number;
  readonly thicknessMaximum: number;
  readonly thicknessTexture?: GLTFResolvedTextureInfo;
}

/**
 * One `KHR_lights_punctual` light definition. `color` is linear RGB and `intensity` is as authored. For point
 * and spot lights, `authoredRange` distinguishes an unlimited glTF light from the scene's fallback `range` of 10.
 * Spot cone angles are in radians (defaults 0 inner and pi / 4 outer).
 */
export interface GLTFLightAsset {
  readonly name: string;
  readonly type: "directional" | "point" | "spot";
  readonly color: readonly [number, number, number];
  readonly intensity: number;
  readonly range?: number;
  readonly spot?: {
    readonly innerConeAngle: number;
    readonly outerConeAngle: number;
  };
  /**
   * The `range` the file authored, for a point or spot light. Absent when the file omits it, which the specification
   * defines as an unlimited range; `range` then holds the bounding value 10 that scene lights need.
   *
   * @example
   * import { GLTFLoader, LoadContext } from "@aura3d/assets";
   *
   * const asset = await new GLTFLoader().load({ url: "/models/lamp.glb" }, new LoadContext());
   * for (const light of asset.lights) {
   *   console.log(light.name, light.authoredRange === undefined ? "unlimited range" : `range ${light.authoredRange}`);
   * }
   */
  readonly authoredRange?: number;
  /**
   * Present when the light definition carries `extras.a3d_rect_area` (an Aura3D convention, written by the 3DM
   * importer for Rhino rectangular and linear lights): the scene creates a `RectAreaLight` of this size in the
   * node's local XY plane, emitting along -Z, and `intensity` is its luminance. Readers that ignore the extras keep
   * the spot or point fallback the file declares.
   */
  readonly rectArea?: { readonly width: number; readonly height: number; readonly twoSided: boolean };
}

/** One glTF camera definition. `yfov` is in radians. A perspective camera without `zfar` uses an infinite far plane and without `aspectRatio` gets 1. */
export interface GLTFCameraAsset {
  readonly name: string;
  readonly type: "perspective" | "orthographic";
  readonly perspective?: {
    readonly aspectRatio: number;
    readonly yfov: number;
    readonly znear: number;
    readonly zfar: number;
  };
  readonly orthographic?: {
    readonly xmag: number;
    readonly ymag: number;
    readonly znear: number;
    readonly zfar: number;
  };
}

/**
 * A material's reference to a texture: its index in `textures`, the index of that texture's image in
 * `images`, the UV set it samples, and its `KHR_texture_transform` when present.
 */
export interface GLTFResolvedTextureInfo {
  readonly texture: number;
  readonly image: number;
  readonly texCoord: number;
  readonly transform?: GLTFResolvedTextureTransform;
}

export interface GLTFResolvedTextureTransform {
  readonly offset: readonly [number, number];
  readonly scale: readonly [number, number];
  readonly rotation: number;
}

/** One glTF skin: joint node indices and names in palette order, inverse bind matrices, and a `Skeleton` built from them. */
export interface GLTFSkinAsset {
  readonly name: string;
  readonly joints: readonly number[];
  readonly jointNames: readonly string[];
  readonly inverseBindMatrices: readonly Mat4[];
  readonly skeletonRoot?: number;
  readonly skeleton: Skeleton;
  readonly jointBindMatrices: readonly Mat4[];
  readonly skinningPalette?: SkinningPalette;
}

/**
 * The JSON-safe form of a {@link GLTFAsset} returned by `toJSON()`. Image bytes are reduced to `byteLength`,
 * skeletons to plain bone records and animation clips to their serialized form.
 */
export interface SerializedGLTFAsset {
  readonly url: string;
  readonly loaderDiagnostics: GLTFLoaderDiagnostics;
  readonly images: readonly {
    readonly name: string;
    readonly uri?: string;
    readonly mimeType?: string;
    readonly byteLength?: number;
  }[];
  readonly textures: readonly GLTFTextureAsset[];
  readonly materials: readonly GLTFMaterialAsset[];
  readonly materialVariants: readonly GLTFMaterialVariantAsset[];
  readonly scenes: readonly GLTFSceneAsset[];
  readonly defaultScene: number;
  readonly meshes: readonly GLTFMeshAsset[];
  readonly cameras: readonly GLTFCameraAsset[];
  readonly lights: readonly GLTFLightAsset[];
  readonly skins: readonly {
    readonly name: string;
    readonly joints: readonly number[];
    readonly jointNames: readonly string[];
    readonly inverseBindMatrices: readonly Mat4[];
    readonly skeletonRoot?: number;
    readonly bones: readonly {
      readonly name: string;
      readonly parentIndex: number;
      readonly translation: Vec3;
      readonly rotation: Quat;
      readonly scale: Vec3;
      readonly inverseBindMatrix: Mat4;
    }[];
  }[];
  readonly animations: readonly SerializedAnimationClip[];
}

/** What the loader tells a meshopt decoder about one compressed buffer view: how many elements of `byteStride` bytes to produce, and the meshopt mode and filter. */
export interface GLTFMeshoptDecodeDescriptor {
  readonly bufferViewIndex: number;
  readonly byteStride: number;
  readonly count: number;
  readonly mode: "ATTRIBUTES" | "TRIANGLES" | "INDICES";
  readonly filter: "NONE" | "OCTAHEDRAL" | "QUATERNION" | "EXPONENTIAL" | "COLOR";
}

/** Callback that decompresses one meshopt-compressed buffer view and returns exactly `count * byteStride` bytes. Build one with {@link createMeshoptDecoder}. */
export type GLTFMeshoptDecoder = (
  source: Uint8Array,
  descriptor: GLTFMeshoptDecodeDescriptor
) => ArrayBuffer | Uint8Array | Promise<ArrayBuffer | Uint8Array>;

/** What the loader tells a Draco decoder about one compressed primitive: where it is in the document and the Draco attribute id of each glTF attribute. */
export interface GLTFDracoDecodeDescriptor {
  readonly meshIndex: number;
  readonly primitiveIndex: number;
  readonly bufferViewIndex: number;
  readonly attributes: Readonly<Record<string, number>>;
}

/** A Draco decoder's output: one row of numbers per vertex for each requested attribute, and triangle indices when the mesh has faces. */
export interface GLTFDracoDecodedPrimitive {
  readonly attributes: Readonly<Record<string, readonly (readonly number[])[]>>;
  readonly indices?: readonly number[];
}

/** Callback that decodes one `KHR_draco_mesh_compression` primitive. Build one with {@link createDracoDecoder}. */
export type GLTFDracoDecoder = (
  source: Uint8Array,
  descriptor: GLTFDracoDecodeDescriptor
) => GLTFDracoDecodedPrimitive | Promise<GLTFDracoDecodedPrimitive>;

/** Decoders for compressed geometry. A document that uses meshopt or Draco compression fails to load unless the matching decoder is supplied. */
export interface GLTFLoaderOptions {
  readonly meshoptDecoder?: GLTFMeshoptDecoder;
  readonly dracoDecoder?: GLTFDracoDecoder;
}

interface MutableGLTFLoaderLoadProfileDiagnostics {
  accessorReadCount: number;
  uniqueAccessorReadCount: number;
  accessorCacheHitCount: number;
  accessorRowsRead: number;
  accessorValuesRead: number;
  accessorReadMs: number;
  dataViewCacheEntries: number;
  largestAccessors: GLTFAccessorLoadProfileEntry[];
}

interface GLTFAccessorReadCache {
  readonly rowsByAccessor: Map<number, number[][]>;
  readonly dataViews: Map<ArrayBuffer, DataView>;
  readonly profile: MutableGLTFLoaderLoadProfileDiagnostics;
}

// An in-memory source identity, not an authentication token or a content hash.
// The fallback namespace separates independently bundled copies of this module
// without touching an application's random stream when Web Crypto is available.
let gltfAssetIdentityNamespace: string | undefined;
let nextGLTFAssetIdentity = 0;

function createGLTFAssetIdentity(): string {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid) return `gltf-${uuid}`;
  } catch {
    // Some hosts expose crypto without permitting randomUUID.
  }
  try {
    const bytes = globalThis.crypto?.getRandomValues(new Uint8Array(16));
    if (bytes) return `gltf-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    // A host may expose crypto without a usable random source.
  }
  gltfAssetIdentityNamespace ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `gltf-${gltfAssetIdentityNamespace}-${nextGLTFAssetIdentity++}`;
}

/**
 * Asset loader of type `"gltf"` for `.gltf` and `.glb` URLs and `data:model/gltf` URIs. It reads glTF 2.x:
 * all seven primitive modes, sparse accessors, skins, morph targets, animations, cameras and the extensions
 * in {@link GLTF_SUPPORTED_EXTENSION_NAMES}. A required extension outside
 * {@link GLTF_REQUIRED_ACCEPTED_EXTENSION_NAMES}, another glTF version or a malformed document rejects the
 * load. Optional content it cannot use is listed in `loaderDiagnostics`. Call `dispose(asset)` when done.
 *
 * @example
 * import { AssetManager, GLTFLoader, type GLTFAsset } from "@aura3d/engine/assets";
 *
 * const manager = new AssetManager({ credentials: "omit" });
 * manager.register(new GLTFLoader());
 * const robot = await manager.load<GLTFAsset>("/models/robot.glb");
 * const scene = robot.value.createScene();
 * console.log(robot.value.meshes.length, robot.value.animations.length, scene.root.children.length);
 * console.log(robot.value.loaderDiagnostics.unsupportedFeatures);
 * await robot.release(); // disposes the asset
 */
export class GLTFLoader implements AssetLoader<GLTFAsset> {
  readonly type = "gltf";
  private readonly plugins = new GLTFPluginRegistry();

  /** Register a custom extension for future loads on this loader. Returns an idempotent unregister function. */
  registerExtension(name: string, factory: GLTFExtensionFactory, options: GLTFExtensionOptions = {}): () => void {
    return this.plugins.register(name, factory, options);
  }

  constructor(private readonly options: GLTFLoaderOptions = {}) {}

  canLoad(request: AssetLoadRequest): boolean {
    return /\.(?:gltf|glb)(?:\?.*)?$/i.test(request.url) || request.url.startsWith("data:model/gltf");
  }

  async load(request: AssetLoadRequest, context: LoadContext): Promise<GLTFAsset> {
    const prefetchedBytes = consumePrefetchedGLTFDocument(context, request.url);
    context.throwIfAborted(request.url);
    const requestOptions = mergeAssetRequestOptions(context.requestOptionsFor(request.url), request);
    const signal = context.signalFor(request.signal);
    const effectiveRequest: AssetLoadRequest = { ...request, ...requestOptions, signal };
    if (signal?.aborted) throw signal.reason ?? new DOMException("Asset load aborted", "AbortError");
    const documentUrl = resolveAbsoluteDocumentUrl(request.url);
    // Object URLs identify opaque payloads, so they have no directory to
    // resolve. Keep the original document URL for dependency policy checks.
    const baseUrl = /^(?:data|blob):/i.test(documentUrl) ? "" : new URL(".", documentUrl).toString();
    const dependencyContext = new LoadContext({ ...requestOptions, documentUrl, baseUrl, signal });
    const registrations = this.plugins.snapshot();
    const document = await loadDocument(effectiveRequest, prefetchedBytes);
    const json = document.json;
    if (json.asset?.version && !json.asset.version.startsWith("2.")) {
      throw new Error(`Unsupported glTF version: ${json.asset.version}`);
    }
    const extensionSupport = evaluateGLTFExtensionSupport(json.extensionsUsed, json.extensionsRequired, new Set(registrations.map(({ name }) => name)));
    const unsupportedRequiredExtensions = extensionSupport.unsupportedRequired;
    if (unsupportedRequiredExtensions.length > 0) {
      throw new Error(`Unsupported required glTF extensions: ${unsupportedRequiredExtensions.join(", ")}`);
    }

    const plugins = new GLTFPluginSession();
    let asset: GLTFAsset | undefined;
    try {
      await plugins.parse(registrations, json, signal);
      signal?.throwIfAborted();
      asset = await this.parseDocument(document, effectiveRequest, dependencyContext, plugins, extensionSupport);
      imageRequestContexts.set(asset, { options: requestOptions, documentUrl, baseUrl, onProgress: request.onProgress });
      await plugins.afterLoad(asset, signal);
      signal?.throwIfAborted();
      return asset;
    } catch (error) {
      if (asset) this.dispose(asset);
      else plugins.dispose();
      throw error;
    }
  }

  private async parseDocument(
    document: GLTFDocument, effectiveRequest: AssetLoadRequest, dependencyContext: LoadContext,
    plugins: GLTFPluginSession, extensionSupport: GLTFExtensionSupportEvaluation
  ): Promise<GLTFAsset> {
    let json = document.json;
    const { signal } = effectiveRequest;
    const placeholders = meshoptFallbackPlaceholders(document);
    const rawBuffers = await Promise.all((json.buffers ?? []).map((buffer, index) =>
      placeholders.has(index) ? new ArrayBuffer(0) : loadBuffer(buffer, index, document, effectiveRequest, dependencyContext)
    ));
    const prepared = await prepareBufferViews(json, rawBuffers, this.options.meshoptDecoder);
    const buffers = prepared.buffers;
    json = prepared.json;
    resolveMsftLods(json);
    const accessorCache = createGLTFAccessorReadCache();
    const meshQuantizationEnabled = usesGLTFExtension(json, "KHR_mesh_quantization");
    const images = await admitImageAssets(createImageAssets(json, buffers), effectiveRequest, dependencyContext);
    const textures = createTextureAssets(json);
    const materials = createMaterialAssets(json, textures);
    const materialVariants = createMaterialVariantAssets(json);
    const documentMetadata = createDocumentMetadata(json);
    const xmpMetadata = readGLTFXmpMetadata(json as GLTFXmpSource);
    const scenes = createSceneAssets(json);
    const defaultScene = resolveDefaultSceneIndex(json);
    const cameras = createCameraAssets(json);
    const lights = createLightAssets(json);
    const skins = createSkinAssets(json, buffers, accessorCache);
    const nodeStreams = new Map<number, InstanceStreams>();
    const nodeInstanceColors = new Map<number, Float32Array>();
    const nodeInstanceTransforms = createNodeInstanceTransforms(json, buffers, accessorCache, nodeInstanceColors, nodeStreams);
    // Mesh names key the geometry, morph-target and skin lookups, so two glTF meshes with one name must not share a key.
    const meshPrimitiveNames = uniqueMeshPrimitiveNames(json.meshes ?? []);
    const hasSplats = json.meshes?.some(mesh => mesh.primitives?.some(primitive => primitive.extensions?.KHR_gaussian_splatting !== undefined));
    const gaussianSplats = hasSplats
      ? await (await import("./loaders/GaussianSplatLoader")).decodeModelSplats(json, buffers, document.binaryChunk ? "glb" : "gltf", signal)
      : undefined;
    const meshes = await Promise.all((json.meshes ?? []).flatMap((mesh, meshIndex) => {
      validateMeshDescriptor(mesh, meshIndex);
      return mesh.primitives.flatMap((primitive, primitiveIndex) => primitive.extensions?.KHR_gaussian_splatting !== undefined ? [] : [{ primitive, primitiveIndex }]).map(async ({ primitive, primitiveIndex }) => {
        validatePrimitiveDescriptor(primitive, meshIndex, primitiveIndex);
        validatePrimitiveAttributeAccessors(json, primitive, meshQuantizationEnabled, meshIndex, primitiveIndex);
        const positionAccessorIndex = primitive.attributes.POSITION;
        if (positionAccessorIndex === undefined) {
          throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} is missing POSITION`);
        }

        const dracoPrimitive = await decodeDracoPrimitive(json, buffers, primitive, meshIndex, primitiveIndex, this.options.dracoDecoder);
        const positions = dracoPrimitive?.attributes.POSITION ?? readAccessor(json, buffers, positionAccessorIndex, accessorCache);
        const normals = readPrimitiveAttribute(json, buffers, primitive, dracoPrimitive, "NORMAL", accessorCache);
        const texcoordSets = readTexcoordSets(json, buffers, primitive, positions.length, meshIndex, primitiveIndex, dracoPrimitive, accessorCache);
        const texcoords = texcoordSets[0] ?? [];
        const tangents = readPrimitiveAttribute(json, buffers, primitive, dracoPrimitive, "TANGENT", accessorCache);
        const colors = readPrimitiveAttribute(json, buffers, primitive, dracoPrimitive, "COLOR_0", accessorCache);
        const joints = readPrimitiveAttribute(json, buffers, primitive, dracoPrimitive, "JOINTS_0", accessorCache);
        const weights = readPrimitiveAttribute(json, buffers, primitive, dracoPrimitive, "WEIGHTS_0", accessorCache);
        // Second influence set. glTF allows vertices bound to more than four joints;
        // dropping these silently mis-deforms densely weighted areas.
        const joints1 = readPrimitiveAttribute(json, buffers, primitive, dracoPrimitive, "JOINTS_1", accessorCache);
        const weights1 = readPrimitiveAttribute(json, buffers, primitive, dracoPrimitive, "WEIGHTS_1", accessorCache);
        const indices = dracoPrimitive
          ? dracoPrimitive.indices?.map((index) => [index])
          : primitive.indices === undefined ? undefined : readAccessor(json, buffers, primitive.indices, accessorCache);
        validateAttributeCount("NORMAL", normals, positions.length, meshIndex, primitiveIndex);
        validateAttributeCount("TANGENT", tangents, positions.length, meshIndex, primitiveIndex);
        validateAttributeCount("COLOR_0", colors, positions.length, meshIndex, primitiveIndex);
        validateAttributeCount("JOINTS_0", joints, positions.length, meshIndex, primitiveIndex);
        validateAttributeCount("WEIGHTS_0", weights, positions.length, meshIndex, primitiveIndex);
        validateAttributeCount("JOINTS_1", joints1, positions.length, meshIndex, primitiveIndex);
        validateAttributeCount("WEIGHTS_1", weights1, positions.length, meshIndex, primitiveIndex);
        if ((joints1.length > 0) !== (weights1.length > 0)) {
          throw new Error(
            `glTF mesh ${meshIndex} primitive ${primitiveIndex} declares only one of JOINTS_1/WEIGHTS_1; both are required for eight-influence skinning`
          );
        }
        if (weights1.length > 0 && (joints.length === 0 || weights.length === 0)) {
          throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} requires JOINTS_0/WEIGHTS_0 before JOINTS_1/WEIGHTS_1`);
        }
        const primitiveMaterialIndex = resolvePrimitiveMaterialIndex(primitive, materials, meshIndex, primitiveIndex);
        const primitiveMaterial = primitiveMaterialIndex === undefined ? undefined : materials[primitiveMaterialIndex];
        const primitiveMaterialVariants = resolvePrimitiveMaterialVariants(primitive, materialVariants, materials, meshIndex, primitiveIndex);
        validateMaterialTexCoordSets(primitiveMaterial, texcoordSets, meshIndex, primitiveIndex);
        for (const mapping of primitiveMaterialVariants) {
          validateMaterialTexCoordSets(materials[mapping.materialIndex], texcoordSets, meshIndex, primitiveIndex);
        }
        const typedPositions = positions.map((position) => [position[0] ?? 0, position[1] ?? 0, position[2] ?? 0] as const);
        const typedNormals = normals.map((normal) => [normal[0] ?? 0, normal[1] ?? 0, normal[2] ?? 0] as const);
        const typedTangents = tangents.map((tangent) => [tangent[0] ?? 0, tangent[1] ?? 0, tangent[2] ?? 0, tangent[3] ?? 1] as const);
        const typedColors = colors.map((color) => [color[0] ?? 1, color[1] ?? 1, color[2] ?? 1, color[3] ?? 1] as const);
        const typedJoints = joints.map((joint) => [joint[0] ?? 0, joint[1] ?? 0, joint[2] ?? 0, joint[3] ?? 0] as const);
        const weightNormalization: SkinWeightNormalizationStats = { degenerate: 0, rescaled: 0 };
        const typedWeights1: (readonly [number, number, number, number])[] = [];
        const typedWeights = weights.map((weight, vertex) => {
          const primary = [weight[0] ?? 0, weight[1] ?? 0, weight[2] ?? 0, weight[3] ?? 0] as const;
          const secondary = weights1[vertex];
          if (!secondary) return normalizeSkinWeights(primary, weightNormalization);
          const [a, b, c, d, e, f, g, h] = normalizeSkinWeightComponents([
            ...primary, secondary[0] ?? 0, secondary[1] ?? 0, secondary[2] ?? 0, secondary[3] ?? 0
          ] as [number, number, number, number, number, number, number, number], weightNormalization);
          typedWeights1.push([e, f, g, h]);
          return [a, b, c, d] as const;
        });
        reportSkinWeightNormalization(meshIndex, primitiveIndex, weightNormalization, typedWeights1.length > 0);
        const typedJoints1 = joints1.map((joint) => [joint[0] ?? 0, joint[1] ?? 0, joint[2] ?? 0, joint[3] ?? 0] as const);
        const morphTargets = readMorphTargets(json, buffers, primitive, positions.length, meshIndex, primitiveIndex, accessorCache, readMorphTargetNames(mesh));
        const resolvedPrimitive = resolvePrimitiveMode(primitive, indices?.map((index) => index[0] ?? 0), positions.length, meshIndex, primitiveIndex);
        const geometry = createGeometryAsset(typedPositions, resolvedPrimitive.indices);
        const authoredPrimitiveName = meshPrimitiveName(mesh, meshIndex, primitiveIndex);
        const uniquePrimitiveName = meshPrimitiveNames[meshIndex]?.[primitiveIndex] ?? authoredPrimitiveName;
        return {
          name: uniquePrimitiveName,
          ...(uniquePrimitiveName === authoredPrimitiveName ? {} : { authoredName: authoredPrimitiveName }),
          sourceMeshIndex: meshIndex,
          primitiveIndex,
          topology: resolvedPrimitive.topology,
          geometry,
          positions: typedPositions,
          normals: typedNormals,
          texcoords,
          texcoordSets,
          tangents: typedTangents,
          colors: typedColors,
          joints: typedJoints,
          weights: typedWeights,
          ...(typedJoints1.length > 0 ? { joints1: typedJoints1 } : {}),
          ...(typedWeights1.length > 0 ? { weights1: typedWeights1 } : {}),
          morphTargets,
          morphWeights: resolveMorphWeights(mesh, meshIndex, primitiveIndex, morphTargets.length),
          indices: resolvedPrimitive.indices,
          material: materialName(primitiveMaterial, primitiveMaterialIndex),
          materialIndex: primitiveMaterialIndex,
          materialVariants: primitiveMaterialVariants,
          skinIndex: findSkinForMesh(json, meshIndex)
        };
      });
    }));
    const trackNodeIndices = new WeakMap<AnimationTrack, number>();
    const trackAnimationPointers = new WeakMap<AnimationTrack, GLTFAnimationPointerTrackProvenance>();
    const animations = createAnimationClips(json, buffers, accessorCache, materials, lights, trackNodeIndices, trackAnimationPointers);
    const animationPointerForTrack = (track: AnimationTrack): GLTFAnimationPointerTrackProvenance | undefined => trackAnimationPointers.get(track);
    const requiredDefaults = animations.flatMap((clip, animationIndex) => clip.tracks.flatMap((track, trackIndex) => {
      const source = requiredEmissiveDefaultSources.get(track);
      return source ? [Object.freeze({
        track: new WeakRef(track),
        path: `animations[${animationIndex}].tracks[${trackIndex}]`,
        pointer: source.provenance.pointer
      })] : [];
    }));
    if (requiredDefaults.length) requiredEmissiveDefaultTracks.set(animationPointerForTrack, Object.freeze(requiredDefaults));
    const requiredTextureAnimationTargets = collectRequiredTextureAnimationTargets(animations, trackAnimationPointers, materials);
    const sceneTargets = new WeakMap<Scene, { readonly nodes: ReadonlySet<number>; readonly lights: ReadonlySet<number> }>();
    const hasRuntimeBindingProvenance = skins.length > 0 || (json.animations?.length ?? 0) > 0;
    const gltfAssetId = hasRuntimeBindingProvenance ? createGLTFAssetIdentity() : "";
    // Snapshot the node binding separately from writable scene userData, so a
    // runtime can reject stale or altered node/skin provenance.
    const skinBindingsByNode = (json.nodes ?? []).map((node) =>
      node.mesh === undefined || node.skin === undefined
        ? undefined
        : Object.freeze({ meshIndex: node.mesh, skinIndex: node.skin })
    );
    const loadProfile = createGLTFLoaderLoadProfileDiagnostics(document, buffers, images, accessorCache);
    const loaderDiagnostics = createGLTFLoaderDiagnostics(document.json, {
      images,
      textures,
      materials,
      meshes,
      animations,
      skins
    }, loadProfile, extensionSupport);

    let disposed = false;
    const assertAlive = (): void => {
      if (disposed) {
        throw new Error(`glTF asset ${redactAssetUrl(effectiveRequest.url)} has been disposed`);
      }
    };
    const asset: DisposableGLTFAsset = {
      ...(gaussianSplats ? { gaussianSplats } : {}),
      ...(plugins.results.size ? { extensionResults: plugins.results } : {}),
      url: effectiveRequest.url,
      get disposed() {
        return disposed;
      },
      ...(hasRuntimeBindingProvenance ? { gltfAssetId } : {}),
      nodeIndexForTrack: (track) => trackNodeIndices.get(track),
      animationPointerForTrack,
      sceneIncludesTrackTarget: (scene, track) => {
        const targets = sceneTargets.get(scene);
        if (!targets) return undefined;
        const nodeIndex = trackNodeIndices.get(track);
        if (nodeIndex !== undefined) return targets.nodes.has(nodeIndex);
        const camera = /^camera-index:(\d+)\./.exec(track.target);
        if (camera && trackAnimationPointers.has(track)) {
          return [...targets.nodes].some((index) => json.nodes?.[index]?.camera === Number(camera[1]));
        }
        const light = getGLTFLightAnimationTrackIdentity(track);
        return light?.owner === lights ? targets.lights.has(light.definitionIndex) : undefined;
      },
      skinBindingForNode: (nodeIndex) =>
        Number.isSafeInteger(nodeIndex) && nodeIndex >= 0 ? skinBindingsByNode[nodeIndex] : undefined,
      loaderDiagnostics,
      ...(documentMetadata ? { documentMetadata } : {}),
      ...(xmpMetadata ? { xmpMetadata } : {}),
      images,
      textures,
      materials,
      materialVariants,
      scenes,
      defaultScene,
      meshes,
      cameras,
      lights,
      skins,
      animations,
      ...(requiredTextureAnimationTargets.length > 0 ? { requiredTextureAnimationTargets } : {}),
      createScene: (options) => {
        assertAlive();
        const scene = createScene(json, meshes, cameras, lights, skins, nodeInstanceTransforms, nodeInstanceColors, nodeStreams, materialVariants, gltfAssetId, options);
        if (animations.length > 0) {
          const sceneNodes = new Set<number>();
          const sceneLights = new Set<number>();
          scene.traverse((node) => {
            const index = node.userData.gltfNodeIndex;
            if (typeof index === "number" && Number.isSafeInteger(index) && index >= 0) sceneNodes.add(index);
            const identity = getGLTFLightSceneIdentity(node);
            if (identity?.owner === lights) sceneLights.add(identity.definitionIndex);
          });
          sceneTargets.set(scene, { nodes: sceneNodes, lights: sceneLights });
        }
        return scene;
      },
      toJSON: () => {
        assertAlive();
        return serializeGLTFAsset(effectiveRequest.url, loaderDiagnostics, images, textures, materials, materialVariants, scenes, defaultScene, meshes, cameras, lights, skins, animations);
      },
      [DISPOSE_GLTF_ASSET]: () => {
        disposed = true;
        imageRequestContexts.delete(asset);
        plugins.dispose();
      }
    };
    // Shared parse-cache consumers must not be able to replace the immutable
    // source/scene lookups for another actor. Other asset fields retain their
    // existing structural compatibility.
    Object.defineProperties(asset, {
      animationPointerForTrack: { writable: false, configurable: false },
      sceneIncludesTrackTarget: { writable: false, configurable: false },
      ...(requiredTextureAnimationTargets.length > 0
        ? { requiredTextureAnimationTargets: { writable: false, configurable: false } }
        : {})
    });
    signal?.throwIfAborted();
    return asset;
  }

  dispose(asset: GLTFAsset): void {
    (asset as DisposableGLTFAsset)[DISPOSE_GLTF_ASSET]?.();
  }
}

function createGLTFAccessorReadCache(): GLTFAccessorReadCache {
  return {
    rowsByAccessor: new Map(),
    dataViews: new Map(),
    profile: {
      accessorReadCount: 0,
      uniqueAccessorReadCount: 0,
      accessorCacheHitCount: 0,
      accessorRowsRead: 0,
      accessorValuesRead: 0,
      accessorReadMs: 0,
      dataViewCacheEntries: 0,
      largestAccessors: []
    }
  };
}

function createGLTFLoaderLoadProfileDiagnostics(
  document: GLTFDocument,
  buffers: readonly ArrayBuffer[],
  images: readonly GLTFImageAsset[],
  accessorCache: GLTFAccessorReadCache
): GLTFLoaderLoadProfileDiagnostics {
  const profile = accessorCache.profile;
  const embeddedImageBytes = images.reduce((sum, image) => sum + (image.data?.byteLength ?? 0), 0);
  return {
    schemaVersion: "gltf-loader-load-profile",
    documentBytes: document.byteLength,
    binaryChunkBytes: document.binaryChunk?.byteLength ?? 0,
    bufferBytes: buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0),
    imageBytes: embeddedImageBytes,
    embeddedImageBytes,
    externalImageCount: images.filter((image) => Boolean(image.uri) && !image.uri!.startsWith("data:")).length,
    bufferViewImageCount: images.filter((image) => image.data !== undefined).length,
    accessorReadCount: profile.accessorReadCount,
    uniqueAccessorReadCount: profile.uniqueAccessorReadCount,
    accessorCacheHitCount: profile.accessorCacheHitCount,
    accessorRowsRead: profile.accessorRowsRead,
    accessorValuesRead: profile.accessorValuesRead,
    accessorReadMs: roundDiagnosticMs(profile.accessorReadMs),
    dataViewCacheEntries: profile.dataViewCacheEntries,
    largestAccessors: [...profile.largestAccessors]
  };
}

function roundDiagnosticMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function nowMs(): number {
  const performance = globalThis.performance;
  return performance && typeof performance.now === "function" ? performance.now() : Date.now();
}

function createGeometryAsset(
  positions: readonly (readonly [number, number, number])[],
  indices?: readonly number[]
): GLTFGeometryAsset {
  const min: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const position of positions) {
    min[0] = Math.min(min[0], position[0]);
    min[1] = Math.min(min[1], position[1]);
    min[2] = Math.min(min[2], position[2]);
    max[0] = Math.max(max[0], position[0]);
    max[1] = Math.max(max[1], position[1]);
    max[2] = Math.max(max[2], position[2]);
  }
  return { vertexCount: positions.length, indexCount: indices?.length ?? 0, bounds: { min, max } };
}

function extensionPayloadNames(json: GLTFJson): string[] {
  const found = new Set<string>();
  const pending: unknown[] = [json];
  const seen = new WeakSet<object>();
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object" || ArrayBuffer.isView(value) || seen.has(value)) continue;
    seen.add(value);
    for (const [key, child] of Object.entries(value)) {
      if (key === "extensions" && child && typeof child === "object") {
        for (const name of Object.keys(child)) found.add(name);
      }
      if (key !== "extras" && child && typeof child === "object") pending.push(child);
    }
  }
  return [...found].sort();
}

function sourceGeometryExtensions(json: GLTFJson, mesh: GLTFMeshAsset): readonly string[] {
  const primitive = json.meshes?.[mesh.sourceMeshIndex]?.primitives[mesh.primitiveIndex];
  if (!primitive) return [];
  const names = new Set(Object.keys(primitive.extensions ?? {}));
  const accessors = { ...primitive.attributes, ...(primitive.indices === undefined ? {} : { indices: primitive.indices }) };
  for (const [semantic, index] of Object.entries(accessors)) {
    const accessor = json.accessors?.[index];
    if (!accessor) continue;
    if (usesGLTFExtension(json, "KHR_mesh_quantization") && accessor.componentType !== 5126 &&
      (/^(POSITION|NORMAL|TANGENT)$/.test(semantic) || (semantic.startsWith("TEXCOORD_") &&
        (!accessor.normalized || accessor.componentType === 5120 || accessor.componentType === 5122)))) {
      names.add("KHR_mesh_quantization");
    }
    if (accessor.bufferView === undefined) continue;
    for (const name of Object.keys(json.bufferViews?.[accessor.bufferView]?.extensions ?? {})) names.add(name);
  }
  return [...names];
}

function createGLTFLoaderDiagnostics(
  json: GLTFJson,
  asset: {
    readonly images: readonly GLTFImageAsset[];
    readonly textures: readonly GLTFTextureAsset[];
    readonly materials: readonly GLTFMaterialAsset[];
    readonly meshes: readonly GLTFMeshAsset[];
    readonly animations: readonly AnimationClip[];
    readonly skins: readonly GLTFSkinAsset[];
  },
  loadProfile: GLTFLoaderLoadProfileDiagnostics,
  extensionSupport: GLTFExtensionSupportEvaluation
): GLTFLoaderDiagnostics {
  const extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])])].sort();
  const geometries = Object.fromEntries(asset.meshes.map(mesh => [mesh.name, sourceGeometryExtensions(json, mesh)]));
  const extensionPayloads = new Set(extensionsUsed.length ? extensionPayloadNames(json) : []);
  for (const names of Object.values(geometries)) for (const name of names) extensionPayloads.add(name);
  const materialFeatures = [...new Set(asset.materials.flatMap(materialFeatureNames))].sort();
  const textureSlots = [...new Set(asset.materials.flatMap(materialTextureSlotNames))].sort();
  const unsupportedFeatures = collectUnsupportedFeatureDiagnostics(json, asset.materials);
  const compression = {
    draco: usesGLTFExtension(json, "KHR_draco_mesh_compression"),
    meshopt: usesGLTFMeshoptExtension(json),
    ktx2Basis: usesGLTFExtension(json, "KHR_texture_basisu") || (asset.images ?? []).some((image) => /\.ktx2(?:[?#]|$)/i.test(image.uri ?? "") || image.mimeType === "image/ktx2")
  };
  const features = new Set<string>([
    "gltf",
    ...extensionsUsed.map((extension) => `extension:${extension}`),
    ...materialFeatures.map((feature) => `material:${feature}`),
    ...textureSlots.map((slot) => `texture-slot:${slot}`)
  ]);
  if (asset.meshes.length > 0) features.add("mesh");
  if (asset.meshes.some((mesh) => mesh.geometry.indexCount > 0)) features.add("indexed-geometry");
  if (asset.meshes.some((mesh) => mesh.normals.length > 0)) features.add("normals");
  if (asset.meshes.some((mesh) => mesh.tangents.length > 0)) features.add("tangents");
  if (asset.meshes.some((mesh) => mesh.colors.length > 0)) features.add("vertex-colors");
  if (asset.meshes.some((mesh) => mesh.texcoordSets.some((set) => set.length > 0))) features.add("texcoords");
  if (asset.meshes.some((mesh) => mesh.texcoordSets.length > 1)) features.add("multi-uv");
  if (asset.meshes.some((mesh) => mesh.morphTargets.length > 0)) features.add("morph-targets");
  if (asset.meshes.some((mesh) => mesh.skinIndex !== undefined || mesh.joints.length > 0 || mesh.weights.length > 0)) features.add("skinning");
  // Over-cap skins are no longer a fallback: they render through the data-texture
  // palette path. The feature name now records which path a skin will take so the
  // information is still available without implying a downgrade.
  if (asset.skins.some((skin) => skin.joints.length > MAX_UNIFORM_ARRAY_SKIN_JOINTS)) {
    features.add("skinning-data-texture-palette");
  }
  if (asset.meshes.some((mesh) => (mesh.joints1?.length ?? 0) > 0)) {
    features.add("skinning-eight-influences");
  }
  if (asset.skins.some((skin) => skin.joints.length > MAX_RENDERABLE_SKIN_JOINTS)) {
    features.add("skinning-palette-limit-fallback");
  }
  if ((json.skins ?? []).some((skin) => skin.inverseBindMatrices === undefined)) features.add("skinning-default-inverse-bind-matrices");
  for (const unsupportedFeature of unsupportedFeatures) features.add(`unsupported:${unsupportedFeature}`);
  if (asset.animations.length > 0) features.add("animations");
  if (asset.skins.length > 0) features.add("skins");
  if (asset.textures.length > 0) features.add("textures");
  if (compression.draco) features.add("compression:draco");
  if (compression.meshopt) features.add("compression:meshopt");
  if (compression.ktx2Basis) features.add("compression:ktx2-basis");

  return {
    schemaVersion: "gltf-loader-diagnostics",
    features: [...features].sort(),
    extensionsUsed,
    extensionsRequired: [...(json.extensionsRequired ?? [])].sort(),
    extensionPayloads: [...extensionPayloads].sort(),
    extensionBindings: {
      geometries,
      materials: (json.materials ?? []).map(material => Object.keys(material.extensions ?? {})),
      textures: (json.textures ?? []).map((texture, i) => Object.entries(texture.extensions ?? {})
        .filter(([, entry]) => entry?.source === asset.textures[i]?.source).map(([name]) => name))
    },
    unsupportedExtensions: extensionSupport.notAcceptedUsed,
    extensionSupport,
    unsupportedFeatures,
    meshCount: asset.meshes.length,
    primitiveCount: asset.meshes.length,
    vertexCount: asset.meshes.reduce((sum, mesh) => sum + mesh.geometry.vertexCount, 0),
    indexCount: asset.meshes.reduce((sum, mesh) => sum + mesh.geometry.indexCount, 0),
    materialCount: asset.materials.length,
    textureCount: asset.textures.length,
    imageCount: asset.images.length,
    animationCount: asset.animations.length,
    skinCount: asset.skins.length,
    morphTargetCount: asset.meshes.reduce((sum, mesh) => sum + mesh.morphTargets.length, 0),
    materialFeatures,
    textureSlots,
    compression,
    ...(loadProfile ? { loadProfile } : {})
  };
}

function collectUnsupportedFeatureDiagnostics(json: GLTFJson, materials: readonly GLTFMaterialAsset[]): readonly string[] {
  const unsupported = new Set<string>();
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      // JOINTS_1/WEIGHTS_1 are now parsed and rendered through the eight-influence
      // shaders, so they are no longer reported as unsupported. A third set
      // (JOINTS_2 and beyond) still is: nothing consumes it.
      if (primitive.attributes.JOINTS_2 !== undefined || primitive.attributes.WEIGHTS_2 !== undefined) {
        unsupported.add("skinning-extra-influences:JOINTS_2+/WEIGHTS_2+");
      }
    }
  }
  for (const animation of json.animations ?? []) {
    for (const channel of animation.channels) {
      if (!isAnimationPointerChannel(json, channel)) continue;
      const pointer = channel.target.extensions!.KHR_animation_pointer!.pointer!;
      if (!resolveImportedPointer(json, pointer, materials) || isMeshWeightAnimationPointer(pointer)) {
        unsupported.add(`animation-pointer-unsupported:${pointer || "<empty>"}`);
      } else if (materialTextureTransformPointerLeaf(pointer) && !hasMaterialTextureTransformPointerTarget(json, pointer)) {
        unsupported.add(`animation-pointer-missing-target:${pointer}`);
      }
    }
  }
  return [...unsupported].sort();
}

function materialFeatureNames(material: GLTFMaterialAsset): readonly string[] {
  return [
    material.unlit ? "unlit" : undefined,
    material.metallicFactor > 0 ? "metallic" : undefined,
    material.roughnessFactor < 1 ? "roughness" : undefined,
    material.emissiveFactor.some((value) => value > 0) || material.emissiveStrength !== 1 ? "emissive" : undefined,
    material.alphaMode !== "OPAQUE" ? `alpha-${material.alphaMode.toLowerCase()}` : undefined,
    material.doubleSided ? "double-sided" : undefined,
    material.normalTexture ? "normal-texture" : undefined,
    material.diffuseRoughness ? "diffuse-roughness" : undefined,
    material.bump ? "bump" : undefined,
    material.occlusionTexture ? "occlusion-texture" : undefined,
    material.clearcoat ? "clearcoat" : undefined,
    material.transmission ? "transmission" : undefined,
    material.diffuseTransmission ? "diffuse-transmission" : undefined,
    material.volume ? "volume" : undefined,
    material.ior !== undefined ? "ior" : undefined,
    material.specular ? "specular" : undefined,
    material.sheen ? "sheen" : undefined,
    material.anisotropy ? "anisotropy" : undefined,
    material.iridescence ? "iridescence" : undefined,
    material.dispersion !== undefined ? "dispersion" : undefined,
    material.pbrSpecularGlossiness ? "pbr-specular-glossiness" : undefined
  ].filter((feature): feature is string => feature !== undefined);
}

function materialTextureSlotNames(material: GLTFMaterialAsset): readonly string[] {
  return [
    material.baseColorTexture ? "base-color" : undefined,
    material.metallicRoughnessTexture ? "metallic-roughness" : undefined,
    material.normalTexture ? "normal" : undefined,
    material.diffuseRoughness?.texture ? "diffuse-roughness" : undefined,
    material.bump?.texture ? "bump" : undefined,
    material.occlusionTexture ? "occlusion" : undefined,
    material.emissiveTexture ? "emissive" : undefined,
    material.clearcoat?.texture ? "clearcoat" : undefined,
    material.clearcoat?.roughnessTexture ? "clearcoat-roughness" : undefined,
    material.clearcoat?.normalTexture ? "clearcoat-normal" : undefined,
    material.transmission?.texture ? "transmission" : undefined,
    material.diffuseTransmission?.texture ? "diffuse-transmission" : undefined,
    material.diffuseTransmission?.colorTexture ? "diffuse-transmission-color" : undefined,
    material.volume?.thicknessTexture ? "volume-thickness" : undefined,
    material.specular?.texture ? "specular" : undefined,
    material.specular?.colorTexture ? "specular-color" : undefined,
    material.sheen?.colorTexture ? "sheen-color" : undefined,
    material.sheen?.roughnessTexture ? "sheen-roughness" : undefined,
    material.anisotropy?.texture ? "anisotropy" : undefined,
    material.iridescence?.texture ? "iridescence" : undefined,
    material.iridescence?.thicknessTexture ? "iridescence-thickness" : undefined
  ].filter((slot): slot is string => slot !== undefined);
}

function validateAttributeCount(
  semantic: string,
  values: readonly (readonly number[])[],
  vertexCount: number,
  meshIndex: number,
  primitiveIndex: number
): void {
  if (values.length > 0 && values.length !== vertexCount) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} ${semantic} count mismatch`);
  }
}

function validateMeshDescriptor(mesh: GLTFMesh, meshIndex: number): void {
  if (!Array.isArray(mesh.primitives) || mesh.primitives.length === 0) {
    throw new Error(`glTF mesh ${meshIndex} primitives must be a non-empty array`);
  }
}

function validatePrimitiveDescriptor(primitive: GLTFPrimitive, meshIndex: number, primitiveIndex: number): void {
  if (!isObjectRecord(primitive.attributes) || Array.isArray(primitive.attributes)) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} attributes must be an object`);
  }
  for (const [semantic, accessorIndex] of Object.entries(primitive.attributes)) {
    if (!Number.isInteger(accessorIndex) || accessorIndex < 0) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} attribute ${semantic} accessor must be a non-negative integer`);
    }
  }
  if (primitive.indices !== undefined && (!Number.isInteger(primitive.indices) || primitive.indices < 0)) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} indices accessor must be a non-negative integer`);
  }
  if (primitive.mode !== undefined && (!Number.isInteger(primitive.mode) || primitive.mode < 0)) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} mode must be a non-negative integer`);
  }
  const variantExtension = primitive.extensions?.KHR_materials_variants;
  if (variantExtension !== undefined && (!Array.isArray(variantExtension.mappings) || variantExtension.mappings.length === 0)) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_materials_variants.mappings must be a non-empty array`);
  }
}

function readTexcoordSets(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  primitive: GLTFPrimitive,
  vertexCount: number,
  meshIndex: number,
  primitiveIndex: number,
  decodedPrimitive: GLTFDracoDecodedPrimitive | undefined,
  accessorCache: GLTFAccessorReadCache
): readonly (readonly (readonly [number, number])[])[] {
  const sets: (readonly (readonly [number, number])[])[] = [];
  for (const [semantic, accessorIndex] of Object.entries(primitive.attributes)) {
    const match = /^TEXCOORD_(\d+)$/.exec(semantic);
    if (!match) continue;
    const setIndex = Number(match[1]);
    if (!Number.isInteger(setIndex)) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} ${semantic} has invalid texture coordinate set index`);
    }
    const values = decodedPrimitive?.attributes[semantic] ?? readAccessor(json, buffers, accessorIndex, accessorCache);
    validateAttributeCount(semantic, values, vertexCount, meshIndex, primitiveIndex);
    sets[setIndex] = values.map((texcoord) => [texcoord[0] ?? 0, texcoord[1] ?? 0] as const);
  }
  const normalized: (readonly (readonly [number, number])[])[] = [];
  for (let index = 0; index < sets.length; index += 1) {
    normalized[index] = sets[index] ?? [];
  }
  return normalized;
}

function readPrimitiveAttribute(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  primitive: GLTFPrimitive,
  decodedPrimitive: GLTFDracoDecodedPrimitive | undefined,
  semantic: string,
  accessorCache: GLTFAccessorReadCache
): number[][] {
  const decoded = decodedPrimitive?.attributes[semantic];
  if (decoded) return normalizeDecodedPrimitiveAttribute(json, primitive, semantic, decoded);
  return readOptionalAccessor(json, buffers, primitive.attributes[semantic], accessorCache);
}

function normalizeDecodedPrimitiveAttribute(
  json: GLTFJson,
  primitive: GLTFPrimitive,
  semantic: string,
  rows: readonly (readonly number[])[]
): number[][] {
  const copied = rows.map((row) => [...row]);
  const accessorIndex = primitive.attributes[semantic];
  const accessor = accessorIndex === undefined ? undefined : json.accessors?.[accessorIndex];
  if (!accessor?.normalized || !semantic.startsWith("COLOR_")) {
    return copied;
  }
  const normalizer = normalizedComponentScale(accessor.componentType);
  if (!normalizer) {
    return copied;
  }
  const needsNormalization = copied.some((row) => row.some((value) => Math.abs(value) > 1));
  if (!needsNormalization) {
    return copied.map((row) => row.map(clampColorChannel));
  }
  return copied.map((row) => row.map((value) => clampColorChannel(normalizer(value))));
}

function normalizedComponentScale(componentType: GLTFComponentType): ((value: number) => number) | null {
  if (componentType === 5120) return (value) => Math.max(value / 127, -1);
  if (componentType === 5121) return (value) => value / 255;
  if (componentType === 5122) return (value) => Math.max(value / 32767, -1);
  if (componentType === 5123) return (value) => value / 65535;
  return null;
}

function clampColorChannel(value: number): number {
  return Math.max(0, Math.min(1, value));
}

async function decodeDracoPrimitive(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  primitive: GLTFPrimitive,
  meshIndex: number,
  primitiveIndex: number,
  dracoDecoder: GLTFDracoDecoder | undefined
): Promise<GLTFDracoDecodedPrimitive | undefined> {
  const extension = primitive.extensions?.KHR_draco_mesh_compression;
  if (!extension) return undefined;
  if (!usesGLTFExtension(json, "KHR_draco_mesh_compression")) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} uses KHR_draco_mesh_compression but the extension is not declared`);
  }
  if (!dracoDecoder) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression requires a dracoDecoder`);
  }
  validateDracoDescriptor(extension, meshIndex, primitiveIndex);
  const { view, buffer } = getBufferView(json, buffers, extension.bufferView);
  const start = view.byteOffset ?? 0;
  const source = new Uint8Array(buffer, start, view.byteLength);
  const decoded = await dracoDecoder(source, {
    meshIndex,
    primitiveIndex,
    bufferViewIndex: extension.bufferView,
    attributes: { ...extension.attributes }
  });
  validateDecodedDracoPrimitive(decoded, primitive, meshIndex, primitiveIndex);
  return decoded;
}

function validateDracoDescriptor(
  extension: NonNullable<NonNullable<GLTFPrimitive["extensions"]>["KHR_draco_mesh_compression"]>,
  meshIndex: number,
  primitiveIndex: number
): void {
  if (!Number.isInteger(extension.bufferView) || extension.bufferView < 0) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression bufferView must be a non-negative integer`);
  }
  if (!isObjectRecord(extension.attributes) || Array.isArray(extension.attributes)) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression attributes must be an object`);
  }
  if (!Number.isInteger(extension.attributes.POSITION) || extension.attributes.POSITION < 0) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression requires POSITION attribute mapping`);
  }
  for (const [semantic, attributeId] of Object.entries(extension.attributes)) {
    if (!Number.isInteger(attributeId) || attributeId < 0) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression attribute ${semantic} id must be a non-negative integer`);
    }
  }
}

function validateDecodedDracoPrimitive(
  decoded: GLTFDracoDecodedPrimitive,
  primitive: GLTFPrimitive,
  meshIndex: number,
  primitiveIndex: number
): void {
  if (!isObjectRecord(decoded.attributes) || Array.isArray(decoded.attributes)) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression decoder must return attributes`);
  }
  const positions = decoded.attributes.POSITION;
  if (!Array.isArray(positions) || positions.length === 0) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression decoder must return POSITION rows`);
  }
  for (const [semantic, rows] of Object.entries(decoded.attributes)) {
    if (primitive.attributes[semantic] === undefined) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression decoded unexpected attribute ${semantic}`);
    }
    if (!Array.isArray(rows) || rows.length !== positions.length) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression decoded ${semantic} count must match POSITION count`);
    }
    for (const [rowIndex, row] of rows.entries()) {
      if (!Array.isArray(row) || row.some((value) => !Number.isFinite(value))) {
        throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression decoded ${semantic} row ${rowIndex} must contain finite values`);
      }
    }
  }
  if (decoded.indices !== undefined) {
    for (const index of decoded.indices) {
      if (!Number.isInteger(index) || index < 0 || index >= positions.length) {
        throw new RangeError(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_draco_mesh_compression decoded index ${index} is outside vertex count ${positions.length}`);
      }
    }
  }
}

function validateMaterialTexCoordSets(
  material: GLTFMaterialAsset | undefined,
  texcoordSets: readonly (readonly (readonly [number, number])[])[],
  meshIndex: number,
  primitiveIndex: number
): void {
  if (!material) return;
  for (const textureInfo of materialTextureInfos(material)) {
    if (textureInfo.texCoord > 0 && (texcoordSets[textureInfo.texCoord]?.length ?? 0) === 0) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} material ${material.name} references missing TEXCOORD_${textureInfo.texCoord}`);
    }
  }
}

function materialTextureInfos(material: GLTFMaterialAsset): readonly GLTFResolvedTextureInfo[] {
  return [
    material.baseColorTexture,
    material.metallicRoughnessTexture,
    material.normalTexture,
    material.diffuseRoughness?.texture,
    material.bump?.texture,
    material.occlusionTexture,
    material.emissiveTexture,
    material.clearcoat?.texture,
    material.clearcoat?.roughnessTexture,
    material.clearcoat?.normalTexture,
    material.transmission?.texture,
    material.diffuseTransmission?.texture,
    material.diffuseTransmission?.colorTexture,
    material.volume?.thicknessTexture,
    material.specular?.texture,
    material.specular?.colorTexture,
    material.sheen?.colorTexture,
    material.sheen?.roughnessTexture,
    material.anisotropy?.texture,
    material.iridescence?.texture,
    material.iridescence?.thicknessTexture
  ].filter((info): info is GLTFResolvedTextureInfo => info !== undefined);
}

function resolvePrimitiveMode(
  primitive: GLTFPrimitive,
  rawIndices: readonly number[] | undefined,
  vertexCount: number,
  meshIndex: number,
  primitiveIndex: number
): { readonly topology: "triangles" | "lines" | "points"; readonly indices?: readonly number[] } {
  const mode = primitive.mode ?? 4;
  const source = rawIndices ?? [...Array(vertexCount).keys()];
  validatePrimitiveIndices(source, vertexCount, meshIndex, primitiveIndex);
  switch (mode) {
    case 1:
      if (source.length % 2 !== 0) throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} LINES index count must be even`);
      return { topology: "lines", indices: rawIndices };
    case 2:
      return { topology: "lines", indices: expandLineLoop(source) };
    case 3:
      return { topology: "lines", indices: expandLineStrip(source) };
    case 4:
      if (source.length % 3 !== 0) throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} TRIANGLES index count must be a multiple of 3`);
      return { topology: "triangles", indices: rawIndices };
    case 5:
      return { topology: "triangles", indices: expandTriangleStrip(source) };
    case 6:
      return { topology: "triangles", indices: expandTriangleFan(source) };
    case 0:
      return { topology: "points", indices: rawIndices };
    default:
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} has unsupported primitive mode ${mode}`);
  }
}

function validatePrimitiveIndices(
  indices: readonly number[],
  vertexCount: number,
  meshIndex: number,
  primitiveIndex: number
): void {
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= vertexCount) {
      throw new RangeError(`glTF mesh ${meshIndex} primitive ${primitiveIndex} index ${index} is outside vertex count ${vertexCount}`);
    }
  }
}

function expandLineStrip(indices: readonly number[]): readonly number[] {
  const expanded: number[] = [];
  for (let index = 0; index < indices.length - 1; index += 1) {
    expanded.push(indices[index]!, indices[index + 1]!);
  }
  return expanded;
}

function expandLineLoop(indices: readonly number[]): readonly number[] {
  if (indices.length < 2) return [];
  const expanded = [...expandLineStrip(indices)];
  expanded.push(indices[indices.length - 1]!, indices[0]!);
  return expanded;
}

function expandTriangleStrip(indices: readonly number[]): readonly number[] {
  const expanded: number[] = [];
  for (let index = 0; index < indices.length - 2; index += 1) {
    if (index % 2 === 0) {
      expanded.push(indices[index]!, indices[index + 1]!, indices[index + 2]!);
    } else {
      expanded.push(indices[index + 1]!, indices[index]!, indices[index + 2]!);
    }
  }
  return expanded;
}

function expandTriangleFan(indices: readonly number[]): readonly number[] {
  const expanded: number[] = [];
  for (let index = 1; index < indices.length - 1; index += 1) {
    expanded.push(indices[0]!, indices[index]!, indices[index + 1]!);
  }
  return expanded;
}

function readMorphTargets(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  primitive: GLTFPrimitive,
  vertexCount: number,
  meshIndex: number,
  primitiveIndex: number,
  accessorCache: GLTFAccessorReadCache,
  targetNames: readonly string[] = []
): readonly GLTFMorphTargetAsset[] {
  if (primitive.targets === undefined) {
    return [];
  }
  if (!Array.isArray(primitive.targets)) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} targets must be an array`);
  }
  return primitive.targets.map((target, targetIndex) => {
    validateMorphTargetDescriptor(target, meshIndex, primitiveIndex, targetIndex);
    const positions = readOptionalAccessor(json, buffers, target.POSITION, accessorCache);
    const normals = readOptionalAccessor(json, buffers, target.NORMAL, accessorCache);
    const tangents = readOptionalAccessor(json, buffers, target.TANGENT, accessorCache);
    const colors = readOptionalAccessor(json, buffers, target.COLOR_0, accessorCache);
    if (positions.length > 0 && positions.length !== vertexCount) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} morph target ${targetIndex} POSITION count mismatch`);
    }
    if (normals.length > 0 && normals.length !== vertexCount) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} morph target ${targetIndex} NORMAL count mismatch`);
    }
    if (tangents.length > 0 && tangents.length !== vertexCount) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} morph target ${targetIndex} TANGENT count mismatch`);
    }
    if (colors.length > 0 && colors.length !== vertexCount) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} morph target ${targetIndex} COLOR_0 count mismatch`);
    }
    const name = targetNames[targetIndex];
    const mappedColors = colors.length > 0
      ? colors.map((color) => (color.length >= 4
        ? [color[0] ?? 0, color[1] ?? 0, color[2] ?? 0, color[3] ?? 0] as const
        : [color[0] ?? 0, color[1] ?? 0, color[2] ?? 0] as const))
      : undefined;
    return {
      ...(typeof name === "string" && name.length > 0 ? { name } : {}),
      positions: positions.map((position) => [position[0] ?? 0, position[1] ?? 0, position[2] ?? 0] as const),
      normals: normals.map((normal) => [normal[0] ?? 0, normal[1] ?? 0, normal[2] ?? 0] as const),
      tangents: tangents.map((tangent) => [tangent[0] ?? 0, tangent[1] ?? 0, tangent[2] ?? 0] as const),
      ...(mappedColors ? { colors: mappedColors } : {})
    };
  });
}

// glTF stores morph-target names in `mesh.extras.targetNames` (a parallel array). Read them so the
// runtime can expose named morph influences instead of bare indices.
function readMorphTargetNames(mesh: GLTFMesh): readonly string[] {
  const extras = (mesh as { extras?: Record<string, unknown> }).extras;
  const names = extras?.targetNames;
  if (Array.isArray(names) && names.every((n) => typeof n === "string")) {
    return names as readonly string[];
  }
  return [];
}

function validateMorphTargetDescriptor(
  target: Readonly<Record<string, number>>,
  meshIndex: number,
  primitiveIndex: number,
  targetIndex: number
): void {
  if (!isObjectRecord(target) || Array.isArray(target)) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} morph target ${targetIndex} must be an object`);
  }
  for (const key of Object.keys(target)) {
    if (key !== "POSITION" && key !== "NORMAL" && key !== "TANGENT" && key !== "COLOR_0") {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} morph target ${targetIndex} attribute ${key} is unsupported`);
    }
    const accessorIndex = target[key];
    if (!Number.isInteger(accessorIndex) || accessorIndex < 0) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} morph target ${targetIndex} ${key} accessor must be a non-negative integer`);
    }
  }
}

function resolveMorphWeights(
  mesh: GLTFMesh,
  meshIndex: number,
  primitiveIndex: number,
  targetCount: number
): readonly number[] {
  if (mesh.weights === undefined) {
    return Array.from({ length: targetCount }, () => 0);
  }
  if (!Array.isArray(mesh.weights)) {
    throw new Error(`glTF mesh ${meshIndex} weights must be an array`);
  }
  if (mesh.weights.length !== targetCount) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} weights count must match morph target count`);
  }
  if (mesh.weights.some((weight) => !Number.isFinite(weight))) {
    throw new Error(`glTF mesh ${meshIndex} weights must contain finite numbers`);
  }
  return [...mesh.weights];
}

function createImageAssets(json: GLTFJson, buffers: readonly ArrayBuffer[]): readonly GLTFImageAsset[] {
  const avifEnabled = usesGLTFExtension(json, "EXT_texture_avif");
  const webpEnabled = usesGLTFExtension(json, "EXT_texture_webp");
  const basisuEnabled = usesGLTFExtension(json, "KHR_texture_basisu");
  return (json.images ?? []).map((image, index) => {
    if (image.uri && image.bufferView !== undefined) {
      throw new Error(`glTF image ${index} cannot define both uri and bufferView`);
    }
    if (!image.uri && image.bufferView === undefined) {
      throw new Error(`glTF image ${index} must define uri or bufferView`);
    }
    if (image.bufferView !== undefined && !image.mimeType) {
      throw new Error(`glTF image ${index} with bufferView requires mimeType`);
    }
    validateImageMimeType(image, index, avifEnabled, webpEnabled, basisuEnabled);
    return {
      name: image.name ?? `image-${index}`,
      uri: image.uri,
      mimeType: image.mimeType,
      data: image.bufferView !== undefined
        ? readBufferViewBytes(json, buffers, image.bufferView)
        : image.uri?.startsWith("data:") ? decodeDataUri(image.uri) : undefined
    };
  });
}

/**
 * A verified document can refer to external images. Fetch and verify them before
 * returning the asset, so an injected decoder cannot bypass admission checks.
 * Embedded bytes are already covered by their document/buffer digest.
 */
async function admitImageAssets(images: readonly GLTFImageAsset[], request: AssetLoadRequest, context: LoadContext): Promise<readonly GLTFImageAsset[]> {
  if (!request.integrity) return images;
  return Promise.all(images.map(async (image) => {
    if (!image.uri || image.uri.startsWith("data:")) return image;
    const url = resolveGltfDependencyUri(image.uri, request.url, "glTF image");
    const options = context.requestOptionsFor(image.uri);
    const data = await fetchGltfBytesShared(url, "buffer", { ...options, url, signal: request.signal, onProgress: request.onProgress }, (status) => `glTF image request failed with ${status}`);
    return { ...image, data };
  }));
}

function validateImageMimeType(image: GLTFImage, index: number, avifEnabled: boolean, webpEnabled: boolean, basisuEnabled: boolean): void {
  if (image.uri !== undefined && (typeof image.uri !== "string" || image.uri.trim() === "")) {
    throw new Error(`glTF image ${index} uri must be a non-empty string`);
  }
  if (image.mimeType !== undefined && !isSupportedImageMimeType(image.mimeType, avifEnabled, webpEnabled, basisuEnabled)) {
    throw new Error(`glTF image ${index} mimeType must be ${supportedImageMimeTypeMessage(avifEnabled, webpEnabled, basisuEnabled)}`);
  }
  if (image.uri?.startsWith("data:")) {
    const separator = image.uri.indexOf(",");
    if (separator < 0) {
      throw new Error(`glTF image ${index} data uri must include a comma separator`);
    }
    const mediaType = image.uri.slice(5, separator).split(";")[0]?.toLowerCase();
    if (!isSupportedImageMimeType(mediaType, avifEnabled, webpEnabled, basisuEnabled)) {
      throw new Error(`glTF image ${index} data uri media type must be ${supportedImageMimeTypeMessage(avifEnabled, webpEnabled, basisuEnabled)}`);
    }
  }
}

function isSupportedImageMimeType(mimeType: string | undefined, avifEnabled: boolean, webpEnabled: boolean, basisuEnabled: boolean): boolean {
  return mimeType === "image/png" || mimeType === "image/jpeg" || (avifEnabled && mimeType === "image/avif") || (webpEnabled && mimeType === "image/webp") || (basisuEnabled && mimeType === "image/ktx2");
}

function supportedImageMimeTypeMessage(avifEnabled: boolean, webpEnabled: boolean, basisuEnabled: boolean): string {
  return ["image/png", "image/jpeg", ...(avifEnabled ? ["image/avif"] : []), ...(webpEnabled ? ["image/webp"] : []), ...(basisuEnabled ? ["image/ktx2"] : [])].join(", or ");
}

function createTextureAssets(json: GLTFJson): readonly GLTFTextureAsset[] {
  return (json.textures ?? []).map((texture, index) => {
    const source = validateTextureDescriptor(json, texture, index);
    const avifFallbackSource = texture.extensions?.EXT_texture_avif?.source === source &&
      !json.extensionsRequired?.includes("EXT_texture_avif") && texture.source !== source ? texture.source : undefined;
    if (avifFallbackSource !== undefined && (!Number.isInteger(avifFallbackSource) || !json.images?.[avifFallbackSource])) {
      throw new Error(`glTF texture ${index} references missing AVIF fallback ${avifFallbackSource}`);
    }
    const sampler = texture.sampler;
    return {
      name: texture.name ?? `texture-${index}`,
      source,
      ...(avifFallbackSource === undefined ? {} : { avifFallbackSource }),
      sampler,
      ...(sampler === undefined ? {} : { samplerDescriptor: createSamplerAsset(json.samplers![sampler]!, sampler) })
    };
  });
}

function validateTextureDescriptor(json: GLTFJson, texture: GLTFTexture, index: number): number {
  const avifSource = texture.extensions?.EXT_texture_avif?.source;
  if (avifSource !== undefined && !usesGLTFExtension(json, "EXT_texture_avif")) {
    throw new Error(`glTF texture ${index} uses EXT_texture_avif but the extension is not declared`);
  }
  const webpSource = texture.extensions?.EXT_texture_webp?.source;
  if (webpSource !== undefined && !usesGLTFExtension(json, "EXT_texture_webp")) {
    throw new Error(`glTF texture ${index} uses EXT_texture_webp but the extension is not declared`);
  }
  const basisuSource = texture.extensions?.KHR_texture_basisu?.source;
  if (basisuSource !== undefined && !usesGLTFExtension(json, "KHR_texture_basisu")) {
    throw new Error(`glTF texture ${index} uses KHR_texture_basisu but the extension is not declared`);
  }
  const source = basisuSource ?? avifSource ?? webpSource ?? texture.source;
  if (source === undefined) {
    throw new Error(`glTF texture ${index} references missing image source undefined`);
  }
  if (!Number.isInteger(source) || source < 0) {
    throw new Error(`glTF texture ${index} source must be a non-negative integer`);
  }
  if (!json.images?.[source]) {
    throw new Error(`glTF texture ${index} references missing image source ${source}`);
  }
  if (texture.sampler !== undefined) {
    if (!Number.isInteger(texture.sampler) || texture.sampler < 0) {
      throw new Error(`glTF texture ${index} sampler must be a non-negative integer`);
    }
    if (!json.samplers?.[texture.sampler]) {
      throw new Error(`glTF texture ${index} references missing sampler ${texture.sampler}`);
    }
  }
  return source;
}

function createSamplerAsset(sampler: GLTFSampler, samplerIndex: number): GLTFSamplerAsset {
  return {
    minFilter: minFilterFromGLTF(sampler.minFilter, samplerIndex),
    magFilter: magFilterFromGLTF(sampler.magFilter, samplerIndex),
    addressU: addressModeFromGLTF(sampler.wrapS, samplerIndex, "wrapS"),
    addressV: addressModeFromGLTF(sampler.wrapT, samplerIndex, "wrapT")
  };
}

function minFilterFromGLTF(value: number | undefined, samplerIndex: number): GLTFSamplerAsset["minFilter"] {
  if (value === undefined) return "linear-mipmap-linear";
  if (value === 9728) return "nearest";
  if (value === 9729) return "linear";
  if (value === 9984) return "nearest-mipmap-nearest";
  if (value === 9985) return "linear-mipmap-nearest";
  if (value === 9986) return "nearest-mipmap-linear";
  if (value === 9987) return "linear-mipmap-linear";
  throw new Error(`glTF sampler ${samplerIndex} minFilter has unsupported value ${value}`);
}

function magFilterFromGLTF(value: number | undefined, samplerIndex: number): "nearest" | "linear" {
  if (value === undefined) return "linear";
  if (value === 9728) return "nearest";
  if (value === 9729) return "linear";
  throw new Error(`glTF sampler ${samplerIndex} magFilter has unsupported value ${value}`);
}

function addressModeFromGLTF(value: number | undefined, samplerIndex: number, field: "wrapS" | "wrapT"): "clamp-to-edge" | "repeat" | "mirror-repeat" {
  if (value === undefined || value === 10497) return "repeat";
  if (value === 33071) return "clamp-to-edge";
  if (value === 33648) return "mirror-repeat";
  throw new Error(`glTF sampler ${samplerIndex} ${field} has unsupported value ${value}`);
}

function createSceneAssets(json: GLTFJson): readonly GLTFSceneAsset[] {
  return (json.scenes ?? []).map((scene, index) => {
    return {
      name: scene.name ?? `scene-${index}`,
      nodeIndices: [...(scene.nodes ?? [])]
    };
  });
}

function resolveDefaultSceneIndex(json: GLTFJson): number {
  return json.scene ?? 0;
}

/**
 * Material identity is the glTF index, but the runtime keys materials by name.
 * Keep the first use of an authored name and suffix later repeats with their
 * index so distinct materials (e.g. KHR_materials_variants entries sharing one
 * name) never collapse into one runtime material.
 */
function uniqueMaterialNames(materials: readonly GLTFMaterial[]): readonly string[] {
  const authored = materials.map((material, index) => material.name ?? `material-${index}`);
  const taken = new Set<string>();
  const repeated = new Set(authored.filter((name, index) => authored.indexOf(name) !== index));
  // Reserve every authored name that occurs once so a suffix cannot shadow it.
  for (const name of authored) if (!repeated.has(name)) taken.add(name);
  return authored.map((name, index) => {
    if (!repeated.has(name)) return name;
    if (!taken.has(name)) { taken.add(name); return name; }
    let candidate = `${name}#${index}`;
    for (let attempt = 1; taken.has(candidate); attempt += 1) candidate = `${name}#${index}-${attempt}`;
    taken.add(candidate);
    return candidate;
  });
}

function createMaterialAssets(
  json: GLTFJson,
  textures: readonly GLTFTextureAsset[]
): readonly GLTFMaterialAsset[] {
  const names = uniqueMaterialNames(json.materials ?? []);
  return (json.materials ?? []).map((material, index) => {
    const pbr = material.pbrMetallicRoughness;
    const pbrSpecularGlossiness = resolvePBRSpecularGlossiness(material, textures, index).pbrSpecularGlossiness;
    const specular = resolveSpecular(material, textures, index).specular ?? createSpecularFromSpecularGlossiness(pbrSpecularGlossiness);
    return {
      name: names[index]!,
      ...(names[index] !== (material.name ?? `material-${index}`) ? { sourceName: material.name ?? `material-${index}` } : {}),
      unlit: material.extensions?.KHR_materials_unlit !== undefined,
      baseColorFactor: pbrSpecularGlossiness?.diffuseFactor ?? resolveColor4(pbr?.baseColorFactor, [1, 1, 1, 1], `material ${index} baseColorFactor`),
      baseColorTexture: pbrSpecularGlossiness?.diffuseTexture ?? resolveTextureInfo(textures, pbr?.baseColorTexture, `material ${index} baseColorTexture`),
      metallicFactor: pbrSpecularGlossiness ? 0 : resolveUnit(pbr?.metallicFactor, 1, `material ${index} metallicFactor`),
      roughnessFactor: pbrSpecularGlossiness ? 1 - pbrSpecularGlossiness.glossinessFactor : resolveUnit(pbr?.roughnessFactor, 1, `material ${index} roughnessFactor`),
      metallicRoughnessTexture: pbrSpecularGlossiness
        ? undefined
        : resolveTextureInfo(
          textures,
          pbr?.metallicRoughnessTexture,
          `material ${index} metallicRoughnessTexture`
        ),
      normalTexture: withDefaultScale(resolveTextureInfo(textures, material.normalTexture, `material ${index} normalTexture`), material.normalTexture?.scale),
      occlusionTexture: withDefaultStrength(
        resolveTextureInfo(textures, material.occlusionTexture, `material ${index} occlusionTexture`),
        material.occlusionTexture?.strength
      ),
      emissiveTexture: resolveTextureInfo(textures, material.emissiveTexture, `material ${index} emissiveTexture`),
      ...resolveEmissive(material, index),
      ...(resolveClearcoat(material, textures, index)),
      ...(resolveDiffuseRoughness(material, textures, index)),
      ...(resolveBump(material, textures, index)),
      ...(resolveTransmission(material, textures, index)),
      ...(resolveDiffuseTransmission(material, textures, pbrSpecularGlossiness, index)),
      ...(resolveVolume(material, textures, index)),
      ...(resolveIOR(material, index)),
      ...(specular ? { specular } : {}),
      ...(pbrSpecularGlossiness ? { pbrSpecularGlossiness } : {}),
      ...(resolveSheen(material, textures, index)),
      ...(resolveAnisotropy(material, textures, index)),
      ...(resolveIridescence(material, textures, index)),
      ...(resolveDispersion(material, index)),
      alphaMode: resolveAlphaMode(material.alphaMode, index),
      // glTF permits cutoffs above 1, which make a MASK material fully transparent.
      alphaCutoff: resolveNonNegative(material.alphaCutoff, 0.5, `material ${index} alphaCutoff`),
      doubleSided: material.doubleSided ?? false
    };
  });
}

function createDocumentMetadata(json: GLTFJson): GLTFDocumentMetadata | undefined {
  const source = json.asset;
  if (!source || typeof source !== "object") return undefined;
  const text = (value: unknown): string | undefined => typeof value === "string" ? value : undefined;
  const metadata: GLTFDocumentMetadata = {
    ...(text(source.version) === undefined ? {} : { version: source.version }),
    ...(text(source.minVersion) === undefined ? {} : { minVersion: source.minVersion }),
    ...(text(source.generator) === undefined ? {} : { generator: source.generator }),
    ...(text(source.copyright) === undefined ? {} : { copyright: source.copyright }),
    ...(source.extras === undefined ? {} : { extras: structuredCloneJson(source.extras) })
  };
  return Object.keys(metadata).length ? Object.freeze(metadata) : undefined;
}

function structuredCloneJson(value: unknown): unknown {
  // Parsed JSON is already acyclic plain data; detach it from the document.
  try { return JSON.parse(JSON.stringify(value)) as unknown; } catch { return undefined; }
}

function createMaterialVariantAssets(json: GLTFJson): readonly GLTFMaterialVariantAsset[] {
  if (!usesGLTFExtension(json, "KHR_materials_variants")) return [];
  const variants = json.extensions?.KHR_materials_variants?.variants;
  if (!Array.isArray(variants) || variants.length === 0) {
    throw new Error("glTF KHR_materials_variants.variants must be a non-empty array when the extension is declared");
  }
  return variants.map((variant, index) => {
    if (!isObjectRecord(variant)) {
      throw new Error(`glTF KHR_materials_variants variant ${index} must be an object`);
    }
    return { name: typeof variant.name === "string" && variant.name.length > 0 ? variant.name : `variant-${index}` };
  });
}

function resolvePrimitiveMaterialVariants(
  primitive: GLTFPrimitive,
  variants: readonly GLTFMaterialVariantAsset[],
  materials: readonly GLTFMaterialAsset[],
  meshIndex: number,
  primitiveIndex: number
): readonly GLTFMaterialVariantMappingAsset[] {
  const mappings = primitive.extensions?.KHR_materials_variants?.mappings;
  if (!mappings) return [];
  if (variants.length === 0) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} uses KHR_materials_variants but the extension is not declared`);
  }

  const resolved: GLTFMaterialVariantMappingAsset[] = [];
  for (let mappingIndex = 0; mappingIndex < mappings.length; mappingIndex += 1) {
    const mapping = mappings[mappingIndex]!;
    if (!Number.isInteger(mapping.material) || mapping.material < 0) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_materials_variants mapping ${mappingIndex} material must be a non-negative integer`);
    }
    const material = materials[mapping.material];
    if (!material) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_materials_variants mapping ${mappingIndex} references missing material ${mapping.material}`);
    }
    if (!Array.isArray(mapping.variants) || mapping.variants.length === 0) {
      throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_materials_variants mapping ${mappingIndex} variants must be a non-empty array`);
    }
    for (const variantIndex of mapping.variants) {
      if (!Number.isInteger(variantIndex) || variantIndex < 0) {
        throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_materials_variants mapping ${mappingIndex} variant must be a non-negative integer`);
      }
      const variant = variants[variantIndex];
      if (!variant) {
        throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} KHR_materials_variants mapping ${mappingIndex} references missing variant ${variantIndex}`);
      }
      resolved.push({
        variantIndex,
        variant: variant.name,
        materialIndex: mapping.material,
        material: material.name
      });
    }
  }
  return resolved;
}

function resolveAlphaMode(value: string | undefined, materialIndex: number): "OPAQUE" | "MASK" | "BLEND" {
  if (value === undefined) return "OPAQUE";
  if (value === "OPAQUE" || value === "MASK" || value === "BLEND") return value;
  throw new Error(`glTF material ${materialIndex} alphaMode must be OPAQUE, MASK, or BLEND`);
}

function resolveTextureInfo(
  textures: readonly GLTFTextureAsset[],
  info: GLTFTextureInfo | undefined,
  label: string
): GLTFResolvedTextureInfo | undefined {
  if (!info) return undefined;
  if (!Number.isInteger(info.index) || info.index < 0) {
    throw new Error(`glTF ${label} index must be a non-negative integer`);
  }
  const texture = textures[info.index];
  if (!texture) {
    throw new Error(`glTF ${label} references missing texture ${info.index}`);
  }
  const transform = info.extensions?.KHR_texture_transform;
  const texCoord = transform?.texCoord ?? info.texCoord ?? 0;
  if (!Number.isInteger(texCoord) || texCoord < 0) {
    throw new RangeError(`glTF ${label} texCoord must be a non-negative integer`);
  }
  return {
    texture: info.index,
    image: texture.source,
    texCoord,
    ...(transform ? { transform: resolveTextureTransform(transform) } : {})
  };
}

function usesGLTFExtension(json: GLTFJson, extension: string): boolean {
  return Boolean(json.extensionsRequired?.includes(extension) || json.extensionsUsed?.includes(extension));
}

/**
 * Authoring/persistence workflow for `KHR_materials_variants` (M1): switch → save → reload
 * round-trip via scene-state JSON — NOT glTF export (there is no exporter in any
 * package source tree, so persistence means scene-state JSON the loader's scene options can
 * consume back).
 */
export interface GLTFMaterialVariantSceneState {
  readonly schemaVersion: "gltf-material-variant-state";
  /** Selected variant name, or `undefined` for the default (unmapped) materials. */
  readonly selectedVariant?: string;
}

/**
 * Save step: validate a variant switch against the loaded variant list and produce the
 * persisted scene-state JSON value. Throws naming the variant when it is not defined —
 * no silent no-ops.
 *
 * @example
 * import { GLTFLoader, LoadContext, serializeMaterialVariantSelection } from "@aura3d/engine/assets";
 *
 * const asset = await new GLTFLoader().load({ url: "/models/shoe.glb" }, new LoadContext());
 * const state = serializeMaterialVariantSelection("midnight", asset.materialVariants);
 * localStorage.setItem("shoe-variant", JSON.stringify(state)); // {"schemaVersion":"gltf-material-variant-state","selectedVariant":"midnight"}
 */
export function serializeMaterialVariantSelection(
  selectedVariant: string | undefined,
  materialVariants: readonly GLTFMaterialVariantAsset[]
): GLTFMaterialVariantSceneState {
  if (selectedVariant !== undefined) {
    validateSceneMaterialVariant(materialVariants, selectedVariant);
  }
  return selectedVariant === undefined
    ? { schemaVersion: "gltf-material-variant-state" }
    : { schemaVersion: "gltf-material-variant-state", selectedVariant };
}

/**
 * Reload step: parse persisted scene-state JSON back into a selection the loader's scene
 * options (`selectedVariant`) accept. Throws on schema mismatch or unknown variant names.
 *
 * @example
 * import { GLTFLoader, LoadContext, parseMaterialVariantSelection } from "@aura3d/engine/assets";
 *
 * const asset = await new GLTFLoader().load({ url: "/models/shoe.glb" }, new LoadContext());
 * const saved: unknown = JSON.parse(localStorage.getItem("shoe-variant") ?? '{"schemaVersion":"gltf-material-variant-state"}');
 * const materialVariant = parseMaterialVariantSelection(saved, asset.materialVariants);
 * const scene = asset.createScene({ materialVariant });
 */
export function parseMaterialVariantSelection(
  state: unknown,
  materialVariants: readonly GLTFMaterialVariantAsset[]
): string | undefined {
  if (typeof state !== "object" || state === null) {
    throw new Error("glTF material variant scene state must be an object.");
  }
  const record = state as Record<string, unknown>;
  if (record.schemaVersion !== "gltf-material-variant-state") {
    throw new Error("glTF material variant scene state has an unsupported schemaVersion.");
  }
  const selectedVariant = record.selectedVariant;
  if (selectedVariant === undefined) return undefined;
  if (typeof selectedVariant !== "string") {
    throw new Error("glTF material variant scene state selectedVariant must be a string.");
  }
  validateSceneMaterialVariant(materialVariants, selectedVariant);
  return selectedVariant;
}

function usesGLTFMeshoptExtension(json: GLTFJson): boolean {
  return GLTF_MESHOPT_EXTENSION_NAMES.some((extension) => usesGLTFExtension(json, extension));
}

const GLTF_MESHOPT_EXTENSION_NAMES = ["EXT_meshopt_compression", "KHR_meshopt_compression"] as const;

function validatePrimitiveAttributeAccessors(
  json: GLTFJson,
  primitive: GLTFPrimitive,
  meshQuantizationEnabled: boolean,
  meshIndex: number,
  primitiveIndex: number
): void {
  for (const [semantic, accessorIndex] of Object.entries(primitive.attributes)) {
    if (semantic !== "POSITION" && semantic !== "NORMAL" && semantic !== "TANGENT") {
      continue;
    }
    const accessor = json.accessors?.[accessorIndex];
    if (!accessor) {
      continue;
    }
    if (!isAccessorComponentType(accessor.componentType)) {
      continue;
    }
    validateQuantizedAttributeComponentType(accessor.componentType, semantic, meshQuantizationEnabled, meshIndex, primitiveIndex);
  }
}

function validateQuantizedAttributeComponentType(
  componentType: GLTFComponentType,
  semantic: string,
  meshQuantizationEnabled: boolean,
  meshIndex: number,
  primitiveIndex: number
): void {
  if (componentType === 5126) {
    return;
  }
  if (!meshQuantizationEnabled) {
    throw new Error(
      `glTF mesh ${meshIndex} primitive ${primitiveIndex} ${semantic} accessor uses non-FLOAT componentType ${componentType}; declare KHR_mesh_quantization to import quantized attributes`
    );
  }
  if (componentType === 5120 || componentType === 5121 || componentType === 5122 || componentType === 5123) {
    return;
  }
  throw new Error(
    `glTF mesh ${meshIndex} primitive ${primitiveIndex} ${semantic} accessor componentType ${componentType} is unsupported for KHR_mesh_quantization`
  );
}

/**
 * Running totals that {@link normalizeSkinWeights} adds to: vertices bound rigidly to the first joint
 * because their usable weights were effectively zero, and vertices whose weights were rescaled.
 */
export interface SkinWeightNormalizationStats {
  degenerate: number;
  rescaled: number;
  /** Vertices whose weight sum was within `SKIN_WEIGHT_QUANTIZATION_TOLERANCE` of 1 (quantization noise); rescaled silently. */
  withinTolerance?: number;
}

const SKIN_WEIGHT_DEGENERATE_EPSILON = 1e-6;
/**
 * Sums within 5% of 1 come from authoring/export rounding on unmodified assets (the three.js Soldier has 52 vertices up to
 * 2% off, as FLOAT) and rescale the weights by less than that: invisible, so not a warning. Real defects (zero, badly scaled) still warn.
 */
const SKIN_WEIGHT_QUANTIZATION_TOLERANCE = 0.05;

/**
 * Normalize a single vertex's 4 skin weights so they sum to 1.
 *
 * Real-world catalog GLBs (Objaverse/Sketchfab) frequently ship denormalized,
 * negative, or all-zero WEIGHTS_0 values. Rather than hard-failing the whole
 * asset, sanitize per vertex: negative/non-finite components are clamped to 0,
 * a degenerate (near-zero) sum collapses to a rigid binding `[1, 0, 0, 0]`, and
 * any other sum is rescaled to 1. The optional `stats` accumulator lets callers
 * surface a single diagnostic per primitive instead of one per vertex.
 *
 * Component proportions are preserved regardless of the source accessor
 * componentType (FLOAT 5126, or normalized UNSIGNED_BYTE 5121 / UNSIGNED_SHORT
 * 5123), so integer-encoded weights normalize correctly without extra handling.
 *
 * @example
 * import { normalizeSkinWeights } from "@aura3d/engine/assets";
 *
 * const stats = { degenerate: 0, rescaled: 0 };
 * normalizeSkinWeights([2, 2, 0, 0], stats); // [0.5, 0.5, 0, 0]
 * normalizeSkinWeights([0, 0, 0, 0], stats); // [1, 0, 0, 0]
 * console.log(stats); // { degenerate: 1, rescaled: 1 }
 */
export function normalizeSkinWeights(
  weights: readonly [number, number, number, number],
  stats?: SkinWeightNormalizationStats
): readonly [number, number, number, number] {
  const copy: [number, number, number, number] = [...weights];
  return normalizeSkinWeightComponents(copy, stats);
}

function normalizeSkinWeightComponents<T extends number[]>(weights: T, stats?: SkinWeightNormalizationStats): T {
  let sum = 0;
  for (let index = 0; index < weights.length; index += 1) {
    const weight = weights[index]!;
    const sanitized = Number.isFinite(weight) && weight > 0 ? weight : 0;
    weights[index] = sanitized;
    sum += sanitized;
  }
  if (sum < SKIN_WEIGHT_DEGENERATE_EPSILON) {
    if (stats) stats.degenerate += 1;
    weights.fill(0);
    weights[0] = 1;
    return weights;
  }
  if (Math.abs(sum - 1) <= 1e-5) return weights;
  if (stats) {
    if (Math.abs(sum - 1) <= SKIN_WEIGHT_QUANTIZATION_TOLERANCE) stats.withinTolerance = (stats.withinTolerance ?? 0) + 1;
    else stats.rescaled += 1;
  }
  for (let index = 0; index < weights.length; index += 1) weights[index] = weights[index]! / sum;
  return weights;
}

function reportSkinWeightNormalization(
  meshIndex: number,
  primitiveIndex: number,
  stats: SkinWeightNormalizationStats,
  extraInfluences: boolean
): void {
  const attributes = extraInfluences ? "WEIGHTS_0/WEIGHTS_1" : "WEIGHTS_0";
  if (stats.degenerate === 0 && stats.rescaled === 0) {
    // Rounding noise only (sum within 5% of 1): debug level, never a console warning.
    if ((stats.withinTolerance ?? 0) > 0 && typeof console !== "undefined" && typeof console.debug === "function") {
      console.debug(`glTF mesh ${meshIndex} primitive ${primitiveIndex} ${attributes}: ${stats.withinTolerance} vertex(es) within 5% of sum 1 renormalized`);
    }
    return;
  }
  if (typeof console === "undefined" || typeof console.warn !== "function") return;
  console.warn(
    `glTF mesh ${meshIndex} primitive ${primitiveIndex} ${attributes} normalized: ` +
      `${stats.degenerate} degenerate vertex(es) fully bound to the first joint, ${stats.rescaled} rescaled to sum 1`
  );
}

function createCameraAssets(json: GLTFJson): readonly GLTFCameraAsset[] {
  return (json.cameras ?? []).map((camera, index) => {
    if (camera.type === "perspective") {
      if (!camera.perspective) {
        throw new Error(`glTF camera ${index} perspective camera requires perspective data`);
      }
      const yfov = resolveCameraPositive(camera.perspective.yfov, `camera ${index} perspective.yfov`);
      if (yfov >= Math.PI) {
        throw new RangeError(`glTF camera ${index} perspective.yfov must be less than PI`);
      }
      const znear = resolveCameraPositive(camera.perspective.znear, `camera ${index} perspective.znear`);
      const zfar = camera.perspective.zfar === undefined
        ? Infinity
        : resolveCameraPositive(camera.perspective.zfar, `camera ${index} perspective.zfar`);
      if (zfar <= znear) {
        throw new RangeError(`glTF camera ${index} perspective.zfar must be greater than znear`);
      }
      const aspectRatio = resolveCameraPositive(camera.perspective.aspectRatio ?? 1, `camera ${index} perspective.aspectRatio`);
      return {
        name: camera.name ?? `camera-${index}`,
        type: "perspective",
        perspective: { aspectRatio, yfov, znear, zfar }
      };
    }
    if (camera.type === "orthographic") {
      if (!camera.orthographic) {
        throw new Error(`glTF camera ${index} orthographic camera requires orthographic data`);
      }
      const xmag = resolveCameraPositive(camera.orthographic.xmag, `camera ${index} orthographic.xmag`);
      const ymag = resolveCameraPositive(camera.orthographic.ymag, `camera ${index} orthographic.ymag`);
      const znear = resolveNonNegative(camera.orthographic.znear, NaN, `camera ${index} orthographic.znear`);
      const zfar = resolveCameraPositive(camera.orthographic.zfar, `camera ${index} orthographic.zfar`);
      if (zfar <= znear) {
        throw new RangeError(`glTF camera ${index} orthographic.zfar must be greater than znear`);
      }
      return {
        name: camera.name ?? `camera-${index}`,
        type: "orthographic",
        orthographic: { xmag, ymag, znear, zfar }
      };
    }
    throw new Error(`glTF camera ${index} has unsupported type ${String(camera.type)}`);
  });
}

function resolveCameraPositive(value: number | undefined, label: string): number {
  const resolved = value;
  if (resolved === undefined || !Number.isFinite(resolved) || resolved <= 0) {
    throw new RangeError(`glTF ${label} must be finite and positive`);
  }
  return resolved;
}

function createLightAssets(json: GLTFJson): readonly GLTFLightAsset[] {
  return (json.extensions?.KHR_lights_punctual?.lights ?? []).map((light, index) => {
    const color = resolveColor3(light.color, [1, 1, 1], `light ${index} color`);
    const intensity = resolveNonNegative(light.intensity, 1, `light ${index} intensity`);
    if (light.type !== "directional" && light.type !== "point" && light.type !== "spot") {
      throw new Error(`glTF light ${index} has unsupported type ${String(light.type)}`);
    }
    if (light.type === "directional") {
      return { name: light.name ?? `light-${index}`, type: "directional", color, intensity };
    }

    const range = resolvePositive(light.range, 10, `light ${index} range`);
    const authoredRange: { authoredRange?: number; rectArea?: GLTFLightAsset["rectArea"] } = light.range === undefined ? {} : { authoredRange: range };
    const rect = light.extras?.a3d_rect_area;
    if (rect) {
      const width = resolvePositive(rect.width, 1, `light ${index} extras.a3d_rect_area.width`);
      const height = resolvePositive(rect.height, 1, `light ${index} extras.a3d_rect_area.height`);
      authoredRange.rectArea = { width, height, twoSided: rect.twoSided === true };
    }
    if (light.type === "point") {
      return { name: light.name ?? `light-${index}`, type: "point", color, intensity, range, ...authoredRange };
    }

    const outerConeAngle = resolveConeAngle(light.spot?.outerConeAngle, Math.PI / 4, `light ${index} spot.outerConeAngle`, false);
    const innerConeAngle = resolveConeAngle(light.spot?.innerConeAngle, 0, `light ${index} spot.innerConeAngle`, true);
    if (innerConeAngle > outerConeAngle) {
      throw new RangeError(`glTF light ${index} spot.innerConeAngle must be less than or equal to outerConeAngle`);
    }
    return {
      name: light.name ?? `light-${index}`,
      type: "spot",
      color,
      intensity,
      range,
      spot: { innerConeAngle, outerConeAngle },
      ...authoredRange
    };
  });
}

function resolveConeAngle(value: number | undefined, fallback: number, label: string, allowZero: boolean): number {
  const resolved = value ?? fallback;
  const valid = allowZero ? resolved >= 0 : resolved > 0;
  if (!Number.isFinite(resolved) || !valid || resolved >= Math.PI / 2) {
    const lower = allowZero ? "[0" : "(0";
    throw new RangeError(`glTF ${label} must be finite and within ${lower}, PI / 2)`);
  }
  return resolved;
}

const warnedGLTFMaterialRepairs = new Set<string>();

/** Warns once per distinct repair message (three.js GLTFLoader style: tolerate, don't throw). */
function warnGLTFMaterialRepairOnce(message: string): void {
  if (warnedGLTFMaterialRepairs.has(message) || warnedGLTFMaterialRepairs.size >= 256) return;
  warnedGLTFMaterialRepairs.add(message);
  if (typeof console === "undefined" || typeof console.warn !== "function") return;
  console.warn(message);
}

/**
 * Tolerant emissive resolve. three.js GLTFLoader accepts any emissiveFactor;
 * the spec range is [0, 1] with HDR emission carried by
 * KHR_materials_emissive_strength. Repairs, each warned once:
 *  - missing/short/non-array factor or non-finite/negative channel -> 0;
 *  - a channel above 1 -> the factor is normalized by its max channel and the
 *    max is folded into emissiveStrength, so the emitted radiance is unchanged;
 *  - non-finite/negative emissiveStrength -> 1.
 * A fold whose result exceeds the finite number range throws a RangeError.
 */
function resolveEmissive(
  material: GLTFMaterial,
  materialIndex: number
): { readonly emissiveFactor: readonly [number, number, number]; readonly emissiveStrength: number } {
  const label = `glTF material ${materialIndex} emissiveFactor`;
  const raw: unknown = material.emissiveFactor;
  let factor: [number, number, number] = [0, 0, 0];
  if (raw !== undefined) {
    if (!Array.isArray(raw) || raw.length !== 3) {
      warnGLTFMaterialRepairOnce(`${label} must contain three values; using [0, 0, 0]`);
    } else {
      let repaired = false;
      factor = raw.map((channel: unknown) => {
        if (typeof channel === "number" && Number.isFinite(channel) && channel >= 0) return channel;
        repaired = true;
        return 0;
      }) as [number, number, number];
      if (repaired) warnGLTFMaterialRepairOnce(`${label} had non-finite or negative channels; replaced with 0`);
    }
  }
  let strength = material.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
  if (typeof strength !== "number" || !Number.isFinite(strength) || strength < 0) {
    warnGLTFMaterialRepairOnce(`glTF material ${materialIndex} KHR_materials_emissive_strength.emissiveStrength must be finite and non-negative; using 1`);
    strength = 1;
  }
  const peak = Math.max(factor[0], factor[1], factor[2]);
  if (peak > 1) {
    const foldedStrength = strength * peak;
    if (!Number.isFinite(foldedStrength)) {
      throw new RangeError(`${label} and KHR_materials_emissive_strength.emissiveStrength exceed the finite number range when combined; reduce either value`);
    }
    warnGLTFMaterialRepairOnce(`${label} exceeds [0, 1]; folded ${peak} into emissiveStrength (use KHR_materials_emissive_strength)`);
    factor = [factor[0] / peak, factor[1] / peak, factor[2] / peak];
    strength = foldedStrength;
  }
  return { emissiveFactor: factor, emissiveStrength: strength };
}

function resolveClearcoat(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  materialIndex: number
): { readonly clearcoat?: GLTFClearcoatMaterialExtension } {
  const extension = material.extensions?.KHR_materials_clearcoat;
  if (!extension) return {};
  return {
    clearcoat: {
      factor: resolveUnit(extension.clearcoatFactor, 0, `material ${materialIndex} KHR_materials_clearcoat.clearcoatFactor`),
      texture: resolveTextureInfo(textures, extension.clearcoatTexture, `material ${materialIndex} KHR_materials_clearcoat.clearcoatTexture`),
      roughnessFactor: resolveUnit(extension.clearcoatRoughnessFactor, 0, `material ${materialIndex} KHR_materials_clearcoat.clearcoatRoughnessFactor`),
      roughnessTexture: resolveTextureInfo(textures, extension.clearcoatRoughnessTexture, `material ${materialIndex} KHR_materials_clearcoat.clearcoatRoughnessTexture`),
      normalTexture: withDefaultScale(
        resolveTextureInfo(textures, extension.clearcoatNormalTexture, `material ${materialIndex} KHR_materials_clearcoat.clearcoatNormalTexture`),
        extension.clearcoatNormalTexture?.scale
      )
    }
  };
}

function resolveDraftMaterialExtension(material: GLTFMaterial, name: "KHR_materials_diffuse_roughness" | "EXT_materials_bump", materialIndex: number): Record<string, unknown> | undefined {
  const extension = material.extensions?.[name];
  if (extension === undefined) return undefined;
  if (!isObjectRecord(extension) || Array.isArray(extension)) throw new Error(`glTF material ${materialIndex} ${name} must be an object`);
  if (material.extensions?.KHR_materials_unlit !== undefined || material.extensions?.KHR_materials_pbrSpecularGlossiness !== undefined) {
    throw new Error(`glTF material ${materialIndex} ${name} cannot be combined with KHR_materials_unlit or KHR_materials_pbrSpecularGlossiness`);
  }
  return extension;
}

function resolveDiffuseRoughness(material: GLTFMaterial, textures: readonly GLTFTextureAsset[], materialIndex: number): { readonly diffuseRoughness?: GLTFDiffuseRoughnessMaterialExtension } {
  const ext = resolveDraftMaterialExtension(material, "KHR_materials_diffuse_roughness", materialIndex);
  if (!ext) return {};
  validateDraftMaterialProperties(ext, "KHR_materials_diffuse_roughness", "diffuseRoughnessFactor", "diffuseRoughnessTexture", materialIndex);
  return { diffuseRoughness: {
    // Draft prose specifies zero; the draft schema's default of one conflicts with it.
    factor: resolveUnit(ext.diffuseRoughnessFactor as number | undefined, 0, `material ${materialIndex} KHR_materials_diffuse_roughness.diffuseRoughnessFactor`),
    texture: resolveTextureInfo(textures, ext.diffuseRoughnessTexture as GLTFTextureInfo | undefined, `material ${materialIndex} KHR_materials_diffuse_roughness.diffuseRoughnessTexture`)
  } };
}

function resolveBump(material: GLTFMaterial, textures: readonly GLTFTextureAsset[], materialIndex: number): { readonly bump?: GLTFBumpMaterialExtension } {
  const ext = resolveDraftMaterialExtension(material, "EXT_materials_bump", materialIndex);
  if (!ext) return {};
  validateDraftMaterialProperties(ext, "EXT_materials_bump", "bumpFactor", "bumpTexture", materialIndex);
  const factor = resolveNonNegative(ext.bumpFactor as number | undefined, 1, `material ${materialIndex} EXT_materials_bump.bumpFactor`);
  if (factor > 100) throw new RangeError(`glTF material ${materialIndex} EXT_materials_bump.bumpFactor must be within [0, 100]`);
  return { bump: { factor, texture: resolveTextureInfo(textures, ext.bumpTexture as GLTFTextureInfo | undefined, `material ${materialIndex} EXT_materials_bump.bumpTexture`) } };
}

function validateDraftMaterialProperties(extension: Record<string, unknown>, name: string, factor: string, texture: string, materialIndex: number): void {
  if (factor in extension && (typeof extension[factor] !== "number" || !Number.isFinite(extension[factor]))) {
    throw new RangeError(`glTF material ${materialIndex} ${name}.${factor} must be a finite number`);
  }
  if (texture in extension && (!isObjectRecord(extension[texture]) || Array.isArray(extension[texture]))) {
    throw new Error(`glTF material ${materialIndex} ${name}.${texture} must be a textureInfo object`);
  }
}

function resolveTransmission(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  materialIndex: number
): { readonly transmission?: GLTFTransmissionMaterialExtension } {
  const extension = material.extensions?.KHR_materials_transmission;
  if (!extension) return {};
  return {
    transmission: {
      factor: resolveUnit(extension.transmissionFactor, 0, `material ${materialIndex} KHR_materials_transmission.transmissionFactor`),
      texture: resolveTextureInfo(textures, extension.transmissionTexture, `material ${materialIndex} KHR_materials_transmission.transmissionTexture`)
    }
  };
}

function resolveDiffuseTransmission(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  pbrSpecularGlossiness: GLTFPBRSpecularGlossinessMaterialExtension | undefined,
  materialIndex: number
): { readonly diffuseTransmission?: GLTFDiffuseTransmissionMaterialExtension } {
  const extension = material.extensions?.KHR_materials_diffuse_transmission;
  if (!extension) return {};
  if (material.extensions?.KHR_materials_unlit !== undefined) {
    throw new Error(`glTF material ${materialIndex} KHR_materials_diffuse_transmission must not be combined with KHR_materials_unlit`);
  }
  if (pbrSpecularGlossiness) {
    throw new Error(`glTF material ${materialIndex} KHR_materials_diffuse_transmission must not be combined with KHR_materials_pbrSpecularGlossiness`);
  }
  return {
    diffuseTransmission: {
      factor: resolveUnit(
        extension.diffuseTransmissionFactor,
        0,
        `material ${materialIndex} KHR_materials_diffuse_transmission.diffuseTransmissionFactor`
      ),
      texture: resolveTextureInfo(
        textures,
        extension.diffuseTransmissionTexture,
        `material ${materialIndex} KHR_materials_diffuse_transmission.diffuseTransmissionTexture`
      ),
      colorFactor: resolveColor3(
        extension.diffuseTransmissionColorFactor,
        [1, 1, 1],
        `material ${materialIndex} KHR_materials_diffuse_transmission.diffuseTransmissionColorFactor`
      ),
      colorTexture: resolveTextureInfo(
        textures,
        extension.diffuseTransmissionColorTexture,
        `material ${materialIndex} KHR_materials_diffuse_transmission.diffuseTransmissionColorTexture`
      )
    }
  };
}

function resolveVolume(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  materialIndex: number
): { readonly volume?: GLTFVolumeMaterialExtension } {
  const extension = material.extensions?.KHR_materials_volume;
  if (!extension) return {};
  return {
    volume: {
      thicknessFactor: resolveNonNegative(extension.thicknessFactor, 0, `material ${materialIndex} KHR_materials_volume.thicknessFactor`),
      thicknessTexture: resolveTextureInfo(textures, extension.thicknessTexture, `material ${materialIndex} KHR_materials_volume.thicknessTexture`),
      attenuationDistance: resolvePositive(extension.attenuationDistance, Number.POSITIVE_INFINITY, `material ${materialIndex} KHR_materials_volume.attenuationDistance`),
      attenuationColor: resolveColor3(extension.attenuationColor, [1, 1, 1], `material ${materialIndex} KHR_materials_volume.attenuationColor`)
    }
  };
}

function resolveIOR(material: GLTFMaterial, materialIndex: number): { readonly ior?: number } {
  const extension = material.extensions?.KHR_materials_ior;
  if (!extension) return {};
  const ior = extension.ior ?? 1.5;
  if (!Number.isFinite(ior) || ior < 1) {
    throw new RangeError(`glTF material ${materialIndex} KHR_materials_ior.ior must be finite and at least 1`);
  }
  return { ior };
}

function resolveSpecular(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  materialIndex: number
): { readonly specular?: GLTFSpecularMaterialExtension } {
  const extension = material.extensions?.KHR_materials_specular;
  if (!extension) return {};
  return {
    specular: {
      factor: resolveUnit(extension.specularFactor, 1, `material ${materialIndex} KHR_materials_specular.specularFactor`),
      texture: resolveTextureInfo(textures, extension.specularTexture, `material ${materialIndex} KHR_materials_specular.specularTexture`),
      colorFactor: resolveNonNegativeColor3(extension.specularColorFactor, [1, 1, 1], `material ${materialIndex} KHR_materials_specular.specularColorFactor`),
      colorTexture: resolveTextureInfo(textures, extension.specularColorTexture, `material ${materialIndex} KHR_materials_specular.specularColorTexture`)
    }
  };
}

function resolvePBRSpecularGlossiness(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  materialIndex: number
): { readonly pbrSpecularGlossiness?: GLTFPBRSpecularGlossinessMaterialExtension } {
  const extension = material.extensions?.KHR_materials_pbrSpecularGlossiness;
  if (!extension) return {};
  return {
    pbrSpecularGlossiness: {
      diffuseFactor: resolveColor4(
        extension.diffuseFactor,
        [1, 1, 1, 1],
        `material ${materialIndex} KHR_materials_pbrSpecularGlossiness.diffuseFactor`
      ),
      diffuseTexture: resolveTextureInfo(
        textures,
        extension.diffuseTexture,
        `material ${materialIndex} KHR_materials_pbrSpecularGlossiness.diffuseTexture`
      ),
      specularFactor: resolveColor3(
        extension.specularFactor,
        [1, 1, 1],
        `material ${materialIndex} KHR_materials_pbrSpecularGlossiness.specularFactor`
      ),
      glossinessFactor: resolveUnit(
        extension.glossinessFactor,
        1,
        `material ${materialIndex} KHR_materials_pbrSpecularGlossiness.glossinessFactor`
      ),
      specularGlossinessTexture: resolveTextureInfo(
        textures,
        extension.specularGlossinessTexture,
        `material ${materialIndex} KHR_materials_pbrSpecularGlossiness.specularGlossinessTexture`
      )
    }
  };
}

function resolveSheen(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  materialIndex: number
): { readonly sheen?: GLTFSheenMaterialExtension } {
  const extension = material.extensions?.KHR_materials_sheen;
  if (!extension) return {};
  return {
    sheen: {
      colorFactor: resolveColor3(extension.sheenColorFactor, [0, 0, 0], `material ${materialIndex} KHR_materials_sheen.sheenColorFactor`),
      colorTexture: resolveTextureInfo(textures, extension.sheenColorTexture, `material ${materialIndex} KHR_materials_sheen.sheenColorTexture`),
      roughnessFactor: resolveUnit(extension.sheenRoughnessFactor, 0, `material ${materialIndex} KHR_materials_sheen.sheenRoughnessFactor`),
      roughnessTexture: resolveTextureInfo(textures, extension.sheenRoughnessTexture, `material ${materialIndex} KHR_materials_sheen.sheenRoughnessTexture`)
    }
  };
}

function resolveAnisotropy(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  materialIndex: number
): { readonly anisotropy?: GLTFAnisotropyMaterialExtension } {
  const extension = material.extensions?.KHR_materials_anisotropy;
  if (!extension) return {};
  return {
    anisotropy: {
      strength: resolveUnit(extension.anisotropyStrength, 0, `material ${materialIndex} KHR_materials_anisotropy.anisotropyStrength`),
      rotation: resolveFiniteNumber(extension.anisotropyRotation, 0, `material ${materialIndex} KHR_materials_anisotropy.anisotropyRotation`),
      texture: resolveTextureInfo(textures, extension.anisotropyTexture, `material ${materialIndex} KHR_materials_anisotropy.anisotropyTexture`)
    }
  };
}

function resolveIridescence(
  material: GLTFMaterial,
  textures: readonly GLTFTextureAsset[],
  materialIndex: number
): { readonly iridescence?: GLTFIridescenceMaterialExtension } {
  const extension = material.extensions?.KHR_materials_iridescence;
  if (extension === undefined) return {};
  if (!isObjectRecord(extension) || Array.isArray(extension)) {
    throw new Error(`glTF material ${materialIndex} KHR_materials_iridescence must be an object`);
  }
  if (material.extensions?.KHR_materials_unlit !== undefined || material.extensions?.KHR_materials_pbrSpecularGlossiness !== undefined) {
    throw new Error(`glTF material ${materialIndex} KHR_materials_iridescence cannot be combined with KHR_materials_unlit or KHR_materials_pbrSpecularGlossiness`);
  }
  for (const property of ["iridescenceFactor", "iridescenceIor", "iridescenceThicknessMinimum", "iridescenceThicknessMaximum"] as const) {
    const value = extension[property];
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) {
      throw new RangeError(`glTF material ${materialIndex} KHR_materials_iridescence.${property} must be a finite number`);
    }
  }
  for (const property of ["iridescenceTexture", "iridescenceThicknessTexture"] as const) {
    const value = extension[property];
    if (value !== undefined && (!isObjectRecord(value) || Array.isArray(value))) {
      throw new Error(`glTF material ${materialIndex} KHR_materials_iridescence.${property} must be a textureInfo object`);
    }
  }
  const thicknessMinimum = resolveNonNegative(
    extension.iridescenceThicknessMinimum,
    100,
    `material ${materialIndex} KHR_materials_iridescence.iridescenceThicknessMinimum`
  );
  const thicknessMaximum = resolveNonNegative(
    extension.iridescenceThicknessMaximum,
    400,
    `material ${materialIndex} KHR_materials_iridescence.iridescenceThicknessMaximum`
  );
  // Khronos permits reversed endpoints: texture values 0 and 1 interpolate
  // from the authored minimum to the authored maximum, in that order.
  return {
    iridescence: {
      factor: resolveUnit(extension.iridescenceFactor, 0, `material ${materialIndex} KHR_materials_iridescence.iridescenceFactor`),
      texture: resolveTextureInfo(textures, extension.iridescenceTexture, `material ${materialIndex} KHR_materials_iridescence.iridescenceTexture`),
      ior: resolveIridescenceIOR(extension.iridescenceIor, materialIndex),
      thicknessMinimum,
      thicknessMaximum,
      thicknessTexture: resolveTextureInfo(
        textures,
        extension.iridescenceThicknessTexture,
        `material ${materialIndex} KHR_materials_iridescence.iridescenceThicknessTexture`
      )
    }
  };
}

function resolveIridescenceIOR(value: number | undefined, materialIndex: number): number {
  const ior = value ?? 1.3;
  if (!Number.isFinite(ior) || ior < 1) {
    throw new RangeError(`glTF material ${materialIndex} KHR_materials_iridescence.iridescenceIor must be finite and at least 1`);
  }
  return ior;
}

function resolveDispersion(material: GLTFMaterial, materialIndex: number): { readonly dispersion?: number } {
  const extension = material.extensions?.KHR_materials_dispersion;
  if (!extension) return {};
  return {
    dispersion: resolveNonNegative(extension.dispersion, 0, `material ${materialIndex} KHR_materials_dispersion.dispersion`)
  };
}

function resolveTextureTransform(transform: GLTFTextureTransform): GLTFResolvedTextureTransform {
  return {
    offset: resolveFiniteVec2(transform.offset, [0, 0], "KHR_texture_transform.offset"),
    scale: resolveFiniteVec2(transform.scale, [1, 1], "KHR_texture_transform.scale"),
    rotation: resolveFiniteNumber(transform.rotation, 0, "KHR_texture_transform.rotation")
  };
}

function withDefaultScale<T extends GLTFResolvedTextureInfo | undefined>(
  info: T,
  scale: number | undefined
): (GLTFResolvedTextureInfo & { readonly scale: number }) | undefined {
  return info ? { ...info, scale: resolveNonNegative(scale, 1, "normalTexture.scale") } : undefined;
}

function withDefaultStrength<T extends GLTFResolvedTextureInfo | undefined>(
  info: T,
  strength: number | undefined
): (GLTFResolvedTextureInfo & { readonly strength: number }) | undefined {
  return info ? { ...info, strength: resolveUnit(strength, 1, "occlusionTexture.strength") } : undefined;
}

function resolveColor4(
  value: readonly number[] | undefined,
  fallback: readonly [number, number, number, number],
  label: string
): readonly [number, number, number, number] {
  const channels = value ?? fallback;
  if (channels.length !== 4 || channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 1)) {
    throw new RangeError(`glTF ${label} must contain four finite values in [0, 1]`);
  }
  return [channels[0]!, channels[1]!, channels[2]!, channels[3]!];
}

function resolveColor3(
  value: readonly number[] | undefined,
  fallback: readonly [number, number, number],
  label: string
): readonly [number, number, number] {
  const channels = value ?? fallback;
  if (channels.length !== 3 || channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 1)) {
    throw new RangeError(`glTF ${label} must contain three finite values in [0, 1]`);
  }
  return [channels[0]!, channels[1]!, channels[2]!];
}

function resolveNonNegativeColor3(
  value: readonly number[] | undefined,
  fallback: readonly [number, number, number],
  label: string
): readonly [number, number, number] {
  const channels = value ?? fallback;
  if (channels.length !== 3 || channels.some((channel) => !Number.isFinite(channel) || channel < 0)) {
    throw new RangeError(`glTF ${label} must contain three finite non-negative values`);
  }
  return [channels[0]!, channels[1]!, channels[2]!];
}

function resolveUnit(value: number | undefined, fallback: number, label: string): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved) || resolved < 0 || resolved > 1) {
    throw new RangeError(`glTF ${label} must be finite and within [0, 1]`);
  }
  return resolved;
}

function resolveNonNegative(value: number | undefined, fallback: number, label: string): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved) || resolved < 0) {
    throw new RangeError(`glTF ${label} must be finite and non-negative`);
  }
  return resolved;
}

function resolvePositive(value: number | undefined, fallback: number, label: string): number {
  const resolved = value ?? fallback;
  if (resolved === Number.POSITIVE_INFINITY) return resolved;
  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new RangeError(`glTF ${label} must be finite and positive`);
  }
  return resolved;
}

function resolveFiniteNumber(value: number | undefined, fallback: number, label: string): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved)) {
    throw new RangeError(`glTF ${label} must be finite`);
  }
  return resolved;
}

function resolveFiniteVec2(
  value: readonly number[] | undefined,
  fallback: readonly [number, number],
  label: string
): readonly [number, number] {
  const resolved = value ?? fallback;
  if (resolved.length !== 2 || resolved.some((channel) => !Number.isFinite(channel))) {
    throw new RangeError(`glTF ${label} must contain two finite values`);
  }
  return [resolved[0]!, resolved[1]!];
}

function createSkinAssets(json: GLTFJson, buffers: readonly ArrayBuffer[], accessorCache: GLTFAccessorReadCache): readonly GLTFSkinAsset[] {
  if (!json.skins || json.skins.length === 0) return [];
  const nodeWorldMatrices = computeGLTFNodeWorldMatrices(json);
  const nodeNameForIndex = createGLTFNodeNameResolver(json);
  return (json.skins ?? []).map((skin, skinIndex) => {
    if (skin.joints.length === 0) {
      throw new Error(`glTF skin ${skinIndex} requires at least one joint`);
    }
    validateSkinDescriptor(json, skin, skinIndex);
    const parentByNode = parentIndexByNode(json);
    const inverseBindMatrices = skin.inverseBindMatrices === undefined
      ? []
      : readAccessor(json, buffers, skin.inverseBindMatrices, accessorCache).map(toMat4);
    if (inverseBindMatrices.length > 0 && inverseBindMatrices.length !== skin.joints.length) {
      throw new Error(`glTF skin ${skinIndex} inverseBindMatrices count must match joints count`);
    }
    const jointSet = new Set(skin.joints);
    const orderedJoints = orderSkinJoints(json, skin.joints);
    const boneIndexByNode = new Map<number, number>();
    for (let index = 0; index < orderedJoints.length; index += 1) {
      boneIndexByNode.set(orderedJoints[index]!, index);
    }
    const skeleton = new Skeleton(orderedJoints.map((nodeIndex) => {
      const node = json.nodes?.[nodeIndex];
      if (!node) {
        throw new Error(`glTF skin ${skinIndex} references missing joint node ${nodeIndex}`);
      }
      const parentNode = parentByNode.get(nodeIndex);
      const parentIndex = parentNode !== undefined && jointSet.has(parentNode) ? boneIndexByNode.get(parentNode) ?? -1 : -1;
      const transform = resolveNodeTransform(node, nodeIndex);
      return {
        name: nodeNameForIndex(nodeIndex),
        parentIndex,
        translation: transform.translation,
        rotation: transform.rotation,
        scale: transform.scale,
        inverseBindMatrix: inverseBindMatrices[skin.joints.indexOf(nodeIndex)] ?? identityMat4()
      };
    }));
    return {
      name: skin.name ?? `skin-${skinIndex}`,
      joints: skin.joints,
      jointNames: skin.joints.map((nodeIndex) => nodeNameForIndex(nodeIndex)),
      inverseBindMatrices: skin.joints.map((nodeIndex) => inverseBindMatrices[skin.joints.indexOf(nodeIndex)] ?? identityMat4()),
      skeletonRoot: skin.skeleton,
      skeleton,
      jointBindMatrices: skin.joints.map((nodeIndex) => multiplyLoaderMat4(
        nodeWorldMatrices.get(nodeIndex) ?? identityMat4(),
        inverseBindMatrices[skin.joints.indexOf(nodeIndex)] ?? identityMat4()
      )),
      ...(skin.joints.length <= MAX_RENDERABLE_SKIN_JOINTS ? { skinningPalette: buildGLTFSkinningPalette(skeleton, orderedJoints, skin.joints) } : {})
    };
  });
}

function computeGLTFNodeWorldMatrices(json: GLTFJson): ReadonlyMap<number, Mat4> {
  const nodes = json.nodes ?? [];
  const parents = parentIndexByNode(json);
  const matrices = new Map<number, Mat4>();
  const visiting = new Set<number>();
  const resolve = (nodeIndex: number): Mat4 => {
    const existing = matrices.get(nodeIndex);
    if (existing) return existing;
    if (visiting.has(nodeIndex)) {
      throw new Error(`glTF node graph contains a cycle at node ${nodeIndex}`);
    }
    const node = nodes[nodeIndex];
    if (!node) return identityMat4();
    visiting.add(nodeIndex);
    const transform = resolveNodeTransform(node, nodeIndex);
    const local = composeLoaderMat4(transform.translation, transform.rotation, transform.scale);
    const parent = parents.get(nodeIndex);
    const world = parent === undefined ? local : multiplyLoaderMat4(resolve(parent), local);
    matrices.set(nodeIndex, world);
    visiting.delete(nodeIndex);
    return world;
  };
  for (let index = 0; index < nodes.length; index += 1) {
    resolve(index);
  }
  return matrices;
}

function buildGLTFSkinningPalette(skeleton: Skeleton, orderedJoints: readonly number[], gltfJoints: readonly number[]): SkinningPalette {
  const orderedPalette = skeleton.matrixPalette();
  const paletteByNode = new Map<number, Mat4>();
  for (let index = 0; index < orderedJoints.length; index += 1) {
    paletteByNode.set(orderedJoints[index]!, orderedPalette[index]!);
  }
  const matrices = new Float32Array(gltfJoints.length * 16);
  for (let index = 0; index < gltfJoints.length; index += 1) {
    const matrix = paletteByNode.get(gltfJoints[index]!);
    if (!matrix) {
      throw new Error(`glTF skin references missing ordered joint ${gltfJoints[index]}`);
    }
    matrices.set(matrix, index * 16);
  }
  return { jointCount: gltfJoints.length, matrices };
}

function validateSkinDescriptor(json: GLTFJson, skin: GLTFSkin, skinIndex: number): void {
  const seen = new Set<number>();
  for (const joint of skin.joints) {
    if (!Number.isInteger(joint) || joint < 0) {
      throw new Error(`glTF skin ${skinIndex} joint indices must be non-negative integers`);
    }
    if (seen.has(joint)) {
      throw new Error(`glTF skin ${skinIndex} contains duplicate joint ${joint}`);
    }
    seen.add(joint);
  }
  if (skin.skeleton !== undefined && (!Number.isInteger(skin.skeleton) || skin.skeleton < 0 || !json.nodes?.[skin.skeleton])) {
    throw new Error(`glTF skin ${skinIndex} references missing skeleton node ${skin.skeleton}`);
  }
  if (skin.inverseBindMatrices !== undefined && (!Number.isInteger(skin.inverseBindMatrices) || skin.inverseBindMatrices < 0)) {
    throw new Error(`glTF skin ${skinIndex} inverseBindMatrices must reference a non-negative accessor index`);
  }
}

function createNodeInstanceTransforms(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  accessorCache: GLTFAccessorReadCache,
  nodeColors: Map<number, Float32Array>,
  nodeStreams: Map<number, InstanceStreams>
): ReadonlyMap<number, Float32Array> {
  const transforms = new Map<number, Float32Array>();
  for (const [nodeIndex, node] of (json.nodes ?? []).entries()) {
    const extension = node.extensions?.EXT_mesh_gpu_instancing;
    if (!extension) continue;
    if (!isObjectRecord(extension.attributes) || Array.isArray(extension.attributes)) {
      throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing.attributes must be an object`);
    }
    const allowed = new Set(["TRANSLATION", "ROTATION", "SCALE", "_COLOR_0"]);
    for (const semantic of Object.keys(extension.attributes)) {
      if (!allowed.has(semantic) && !/^_[a-zA-Z0-9_]+$/.test(semantic)) {
        throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing attribute ${semantic} is unsupported`);
      }
      const accessorIndex = extension.attributes[semantic];
      if (!Number.isInteger(accessorIndex) || accessorIndex < 0) {
        throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing ${semantic} accessor must be a non-negative integer`);
      }
    }
    const translations = readOptionalAccessor(json, buffers, extension.attributes.TRANSLATION, accessorCache);
    const rotations = readOptionalAccessor(json, buffers, extension.attributes.ROTATION, accessorCache);
    const scales = readOptionalAccessor(json, buffers, extension.attributes.SCALE, accessorCache);
    const colorIndex = extension.attributes._COLOR_0;
    const colorAccessor = colorIndex === undefined ? undefined : json.accessors?.[colorIndex];
    if (colorIndex !== undefined) {
      if (!Number.isSafeInteger(node.mesh) || node.mesh! < 0 || !json.meshes?.[node.mesh!]) {
        throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing _COLOR_0 requires a valid mesh`);
      }
      if (node.skin !== undefined && !json.skins?.[node.skin]) {
        throw new Error(`glTF node ${nodeIndex} references missing skin ${node.skin}`);
      }
      if (!colorAccessor) {
        throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing _COLOR_0 references missing accessor ${colorIndex}`);
      }
      if (colorAccessor.type !== "VEC3" && colorAccessor.type !== "VEC4") {
        throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing _COLOR_0 must use a VEC3 or VEC4 accessor`);
      }
      if (!((colorAccessor.componentType === 5126 && (colorAccessor.normalized === undefined || colorAccessor.normalized === false)) ||
        ((colorAccessor.componentType === 5121 || colorAccessor.componentType === 5123) && colorAccessor.normalized === true))) {
        throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing _COLOR_0 must use FLOAT or normalized UNSIGNED_BYTE/UNSIGNED_SHORT`);
      }
      if (!Number.isSafeInteger(colorAccessor.count) || colorAccessor.count < 1 || colorAccessor.count > MAX_COLORED_INSTANCES) {
        throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing _COLOR_0 count must be between 1 and ${MAX_COLORED_INSTANCES}`);
      }
    }
    const streams: Record<string, InstanceStreams[string]> = Object.create(null);
    let instanceCount = firstPositiveLength([translations.length, rotations.length, scales.length, colorAccessor?.count ?? 0]);
    for (const [semantic, index] of Object.entries(extension.attributes)) {
      if (allowed.has(semantic)) continue;
      const accessor = json.accessors?.[index];
      if (!accessor || accessor.type === "MAT4" || accessor.count < 1 || accessor.count > MAX_COLORED_INSTANCES ||
          (semantic === "_ID" && (accessor.type !== "SCALAR" || accessor.normalized))) {
        throw new Error(`Invalid EXT_mesh_gpu_instancing ${semantic} accessor`);
      }
      instanceCount ||= accessor.count;
      validateInstanceAttributeCount(semantic, accessor.count, instanceCount, nodeIndex, true);
      // Retain raw integer lanes, including signed normalized endpoints and IDs above 2^24.
      const rows = readAccessor(json, buffers, index, undefined, true);
      const ArrayType = ({ 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array })[accessor.componentType];
      const itemSize = componentCountForType(accessor.type) as 1 | 2 | 3 | 4;
      const values = new ArrayType(instanceCount * itemSize);
      rows.forEach((row, slot) => values.set(row, slot * itemSize));
      streams[semantic] = { values, itemSize, ...(accessor.normalized ? { normalized: true } : {}) };
    }
    if (Object.keys(streams).length) nodeStreams.set(nodeIndex, streams);
    if (instanceCount === 0) {
      throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing requires TRANSLATION, ROTATION, SCALE, or _COLOR_0 attributes`);
    }
    validateInstanceAttributeCount("TRANSLATION", translations.length, instanceCount, nodeIndex, extension.attributes.TRANSLATION !== undefined);
    validateInstanceAttributeCount("ROTATION", rotations.length, instanceCount, nodeIndex, extension.attributes.ROTATION !== undefined);
    validateInstanceAttributeCount("SCALE", scales.length, instanceCount, nodeIndex, extension.attributes.SCALE !== undefined);
    validateInstanceAttributeCount("_COLOR_0", colorAccessor?.count ?? 0, instanceCount, nodeIndex, colorIndex !== undefined);
    if (colorIndex !== undefined && colorAccessor) {
      const rows = readAccessor(json, buffers, colorIndex, accessorCache);
      const colors = new Float32Array(instanceCount * 4);
      for (let instanceIndex = 0; instanceIndex < instanceCount; instanceIndex += 1) {
        const row = rows[instanceIndex]!;
        if (row.some((value) => !Number.isFinite(value))) {
          throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing _COLOR_0 must contain finite values`);
        }
        colors.set([row[0]!, row[1]!, row[2]!, colorAccessor.type === "VEC4" ? row[3]! : 1], instanceIndex * 4);
      }
      nodeColors.set(nodeIndex, colors);
    }
    const packed = new Float32Array(instanceCount * 16);
    for (let instanceIndex = 0; instanceIndex < instanceCount; instanceIndex += 1) {
      const translation = toInstanceVec3(translations[instanceIndex], [0, 0, 0], `node ${nodeIndex} EXT_mesh_gpu_instancing TRANSLATION`);
      const rotation = toInstanceQuat(rotations[instanceIndex], [0, 0, 0, 1], `node ${nodeIndex} EXT_mesh_gpu_instancing ROTATION`);
      const scale = toInstanceVec3(scales[instanceIndex], [1, 1, 1], `node ${nodeIndex} EXT_mesh_gpu_instancing SCALE`);
      packed.set(composeMat4(translation, rotation, scale), instanceIndex * 16);
    }
    transforms.set(nodeIndex, packed);
  }
  return transforms;
}

function firstPositiveLength(lengths: readonly number[]): number {
  return lengths.find((length) => length > 0) ?? 0;
}

function validateInstanceAttributeCount(semantic: string, count: number, instanceCount: number, nodeIndex: number, present: boolean): void {
  if (present && count !== instanceCount) {
    throw new Error(`glTF node ${nodeIndex} EXT_mesh_gpu_instancing ${semantic} count must match instance count`);
  }
}

function toInstanceVec3(row: readonly number[] | undefined, fallback: SceneVec3, label: string): SceneVec3 {
  if (!row) return fallback;
  if (row.length < 3 || row.slice(0, 3).some((value) => !Number.isFinite(value))) {
    throw new Error(`glTF ${label} must contain three finite values`);
  }
  return [row[0]!, row[1]!, row[2]!];
}

function toInstanceQuat(row: readonly number[] | undefined, fallback: SceneQuat, label: string): SceneQuat {
  if (!row) return fallback;
  if (row.length < 4 || row.slice(0, 4).some((value) => !Number.isFinite(value))) {
    throw new Error(`glTF ${label} must contain four finite values`);
  }
  return [row[0]!, row[1]!, row[2]!, row[3]!];
}

function createAnimationClips(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  accessorCache: GLTFAccessorReadCache,
  materials: readonly GLTFMaterialAsset[],
  lights: readonly GLTFLightAsset[],
  trackNodeIndices: WeakMap<AnimationTrack, number>,
  trackAnimationPointers: WeakMap<AnimationTrack, GLTFAnimationPointerTrackProvenance>
): readonly AnimationClip[] {
  const nodeNameForIndex = createGLTFNodeNameResolver(json);
  return (json.animations ?? []).map((animation, animationIndex) => {
    const tracks = animation.channels.flatMap((channel, channelIndex) => {
      const sampler = animation.samplers[channel.sampler];
      if (!sampler) {
        throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} references missing sampler ${channel.sampler}`);
      }
      const pointerRequired = json.extensionsRequired?.includes("KHR_animation_pointer") === true;
      if (channel.target.path === "pointer" && usesGLTFExtension(json, "KHR_animation_pointer") &&
          (channel.target.node !== undefined || typeof channel.target.extensions?.KHR_animation_pointer?.pointer !== "string")) {
        throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} has an invalid ${pointerRequired ? "required " : ""}animation pointer target`);
      }
      if (isAnimationPointerChannel(json, channel)) {
        const pointer = channel.target.extensions?.KHR_animation_pointer?.pointer ?? "";
        const resolved = resolveImportedPointer(json, pointer, materials);
        const textureTransformLeaf = materialTextureTransformPointerLeaf(pointer);
        const nodeWeightCount = animationPointerNodeWeightCount(json, pointer);
        const cameraPointer = resolved?.target.startsWith("camera-index:") === true;
        const requiredOutputType = cameraPointer ? "SCALAR" : pointerRequired ? requiredAnimationPointerOutputType(json, pointer) : undefined;
        if (!resolved || isMeshWeightAnimationPointer(pointer) || (pointerRequired && !requiredOutputType) ||
            (textureTransformLeaf && !hasMaterialTextureTransformPointerTarget(json, pointer))) {
          if (pointerRequired) {
            throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} has unsupported required animation pointer: ${pointer || "<empty>"}`);
          }
          // The loader diagnostics name unsupported pointer shapes; keep other
          // channels in this otherwise usable optional-extension asset.
          return [];
        }
        const interpolation = resolveAnimationInterpolation(sampler.interpolation, animationIndex, channelIndex);
        const textureScalar = isMaterialTextureScalarPointer(pointer);
        if ((pointerRequired || cameraPointer || nodeWeightCount !== undefined) && (json.accessors?.[sampler.input]?.type !== "SCALAR" || json.accessors?.[sampler.input]?.componentType !== 5126 || json.accessors?.[sampler.input]?.normalized)) {
          throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires a float SCALAR input accessor`);
        }
        const expectedOutputType = requiredOutputType ?? (nodeWeightCount === undefined ? undefined : "SCALAR");
        if (expectedOutputType && (json.accessors?.[sampler.output]?.type !== expectedOutputType || json.accessors?.[sampler.output]?.componentType !== 5126 || json.accessors?.[sampler.output]?.normalized)) {
          throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires a float ${expectedOutputType} output accessor`);
        }
        if (textureScalar && json.accessors?.[sampler.input]?.type !== "SCALAR") {
          throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires a SCALAR input accessor`);
        }
        if (textureScalar && json.accessors?.[sampler.output]?.type !== "SCALAR") {
          throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires a SCALAR output accessor`);
        }
        if (textureTransformLeaf) {
          const inputAccessor = json.accessors?.[sampler.input];
          const outputAccessor = json.accessors?.[sampler.output];
          const outputType = textureTransformLeaf === "rotation" ? "SCALAR" : "VEC2";
          if (inputAccessor?.type !== "SCALAR" || inputAccessor.componentType !== 5126 || inputAccessor.normalized) {
            throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires a float SCALAR input accessor`);
          }
          if (outputAccessor?.type !== outputType || outputAccessor.componentType !== 5126 || outputAccessor.normalized) {
            throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires a float ${outputType} output accessor`);
          }
        }
        const times = readAccessor(json, buffers, sampler.input, accessorCache).map((row) => row[0] ?? 0);
        const output = readAccessor(json, buffers, sampler.output, accessorCache);
        if (textureScalar || pointerRequired || cameraPointer || textureTransformLeaf || nodeWeightCount !== undefined) {
          if ((pointerRequired || cameraPointer || textureTransformLeaf || nodeWeightCount !== undefined) && times.length === 0) {
            throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires at least one input time`);
          }
          let previous = -Infinity;
          for (const time of times) {
            if (!Number.isFinite(time) || time < 0 || time <= previous) {
              throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires finite, non-negative, strictly increasing input times`);
            }
            previous = time;
          }
          const scalarValues = cameraPointer || textureScalar || textureTransformLeaf === "rotation" || nodeWeightCount !== undefined;
          if (output.some((row) => row.some((value) => !Number.isFinite(value)) || (scalarValues && row.length !== 1))) {
            throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} ${pointer} requires finite ${scalarValues ? "scalar " : ""}values and tangents`);
          }
        }
        if (nodeWeightCount !== undefined && output.length !== times.length * nodeWeightCount * (interpolation === "CUBICSPLINE" ? 3 : 1)) {
          throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} weights output count does not match morph target count`);
        }
        const values = nodeWeightCount === undefined
          ? animationPointerKeyframesForSampler(resolved.valueType, times, output, interpolation, animationIndex, channelIndex)
          : animationKeyframesForSampler("weights", times, output, interpolation, animationIndex, channelIndex, nodeWeightCount);
        const track = new AnimationTrack({
          target: resolved.target,
          valueType: resolved.valueType,
          keyframes: values
        });
        const provenance = Object.freeze({
          animationIndex, channelIndex, pointer, required: pointerRequired
        });
        trackAnimationPointers.set(track, provenance);
        const emissivePointer = /^\/materials\/(0|[1-9]\d*)\/extensions\/KHR_materials_emissive_strength\/emissiveStrength$/.exec(pointer);
        if (pointerRequired && emissivePointer && usesGLTFExtension(json, "KHR_materials_emissive_strength")) {
          const materialIndex = Number(emissivePointer[1]);
          const material = Number.isSafeInteger(materialIndex) ? materials[materialIndex] : undefined;
          const extension: unknown = json.materials?.[materialIndex]?.extensions?.KHR_materials_emissive_strength;
          if (material && isObjectRecord(extension) && !Array.isArray(extension) &&
              (!Object.prototype.hasOwnProperty.call(extension, "emissiveStrength") || extension.emissiveStrength === 1)) {
            requiredEmissiveDefaultSources.set(track, Object.freeze({
              material: new WeakRef(material), provenance, target: resolved.target
            }));
          }
        }
        // Only a node pointer identifies one source node. Material, light and
        // mesh pointers must not accidentally acquire a node identity.
        const nodePointer = /^\/nodes\/(0|[1-9]\d*)\/(?:translation|rotation|scale|weights)$/.exec(pointer);
        if (nodePointer) trackNodeIndices.set(track, Number(nodePointer[1]));
        const lightPointer = parsePunctualLightPointer(json, pointer);
        if (lightPointer) {
          registerGLTFLightAnimationTrack(track, lights, lightPointer.index, lightPointer.name, lightPointer.leaf, resolved.target);
        }
        return [track];
      }
      if (channel.target.node === undefined || !json.nodes?.[channel.target.node]) {
        throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} references missing target node ${channel.target.node ?? "undefined"}`);
      }
      const interpolation = resolveAnimationInterpolation(sampler.interpolation, animationIndex, channelIndex);
      const path = resolveAnimationTargetPath(channel.target.path, animationIndex, channelIndex);
      const times = readAccessor(json, buffers, sampler.input, accessorCache).map((row) => row[0] ?? 0);
      const output = readAccessor(json, buffers, sampler.output, accessorCache);
      const values = animationKeyframesForSampler(path, times, output, interpolation, animationIndex, channelIndex, morphWeightCountForAnimationTarget(json, channel.target.node));
      const valueType = valueTypeForAnimationPath(path);
      const track = new AnimationTrack({
        target: `${nodeNameForIndex(channel.target.node)}.${path}`,
        valueType,
        keyframes: values
      });
      trackNodeIndices.set(track, channel.target.node);
      return [track];
    });
    return new AnimationClip({ name: animation.name ?? `animation-${animationIndex}`, tracks });
  });
}

function isAnimationPointerChannel(json: GLTFJson, channel: GLTFAnimationChannel): boolean {
  return channel.target.path === "pointer" &&
    usesGLTFExtension(json, "KHR_animation_pointer") &&
    typeof channel.target.extensions?.KHR_animation_pointer?.pointer === "string";
}

function isMeshWeightAnimationPointer(pointer: string): boolean {
  const match = /^\/meshes\/(0|[1-9]\d*)\/weights$/.exec(pointer);
  return match !== null && match[0] === pointer;
}

const ANIMATED_TEXTURE_FIELDS = new Map<string, typeof animatedTextureSlots[number][1]>(
  animatedTextureSlots.map(([path, slot]) => [path, slot])
);

function textureTransformPointer(pointer: string): {
  readonly materialIndex: number;
  readonly field: typeof animatedTextureSlots[number][1];
  readonly leaf: MaterialTextureTransformLeaf;
} | undefined {
  const match = /^\/materials\/(0|[1-9]\d*)\/(.+)\/extensions\/KHR_texture_transform\/(offset|scale|rotation)$/.exec(pointer);
  if (!match || match[0] !== pointer) return undefined;
  const materialIndex = Number(match[1]);
  const field = ANIMATED_TEXTURE_FIELDS.get(match[2]!);
  if (!Number.isSafeInteger(materialIndex) || !field) return undefined;
  return { materialIndex, field, leaf: match[3] as MaterialTextureTransformLeaf };
}

function collectRequiredTextureAnimationTargets(
  clips: readonly AnimationClip[],
  pointers: WeakMap<AnimationTrack, GLTFAnimationPointerTrackProvenance>,
  materials: readonly GLTFMaterialAsset[]
): readonly GLTFRequiredTextureAnimationTarget[] {
  const targets: GLTFRequiredTextureAnimationTarget[] = [];
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const provenance = pointers.get(track);
      const pointer = provenance?.required ? textureTransformPointer(provenance.pointer) : undefined;
      if (!pointer) continue;
      const material = materials[pointer.materialIndex];
      const info = animatedTextureInfo(material, pointer.field) as GLTFResolvedTextureInfo | undefined;
      // Never silently omit an image prerequisite if the source-to-runtime
      // material mapping stops preserving one of the admitted slots.
      if (!material || !info) throw new Error(`glTF required texture animation has no resolved texture: ${provenance!.pointer}`);
      targets.push(Object.freeze({
        clipName: clip.name,
        target: track.target,
        materialIndex: pointer.materialIndex,
        materialName: material.name,
        textureIndex: info.texture,
        imageIndex: info.image
      }));
    }
  }
  return Object.freeze(targets);
}

/** Required pointer channels must stay within the currently bound runtime subset. */
function requiredAnimationPointerOutputType(json: GLTFJson, pointer: string): "SCALAR" | "VEC2" | "VEC3" | "VEC4" | undefined {
  const node = /^\/nodes\/(0|[1-9]\d*)\/(translation|rotation|scale)$/.exec(pointer);
  if (node && Number.isSafeInteger(Number(node[1])) && json.nodes?.[Number(node[1])]) {
    return node[2] === "rotation" ? "VEC4" : "VEC3";
  }
  if (animationPointerNodeWeightCount(json, pointer) !== undefined) return "SCALAR";
  const light = parsePunctualLightPointer(json, pointer);
  if (light) {
    const definition = json.extensions?.KHR_lights_punctual?.lights?.[light.index];
    if (light.leaf === "range" && definition?.type === "directional") return undefined;
    return light.leaf === "color" ? "VEC3" : "SCALAR";
  }
  const materialPointer = /^\/materials\/(0|[1-9]\d*)\/(.+)$/.exec(pointer);
  if (!materialPointer) return undefined;
  const index = Number(materialPointer[1]);
  const material = Number.isSafeInteger(index) ? json.materials?.[index] : undefined;
  if (!material || (material.name !== undefined && (typeof material.name !== "string" || !material.name.trim()))) return undefined;
  const transform = textureTransformPointer(pointer);
  if (transform) {
    const info = animatedTextureInfo(material, transform.field, true) as GLTFTextureInfo | undefined;
    if (!usesGLTFExtension(json, "KHR_texture_transform") || !info ||
        !hasMaterialTextureTransformPointerTarget(json, pointer)) return undefined;
    const unlit = material.extensions?.KHR_materials_unlit !== undefined;
    const specularGlossiness = material.extensions?.KHR_materials_pbrSpecularGlossiness !== undefined;
    // Unlit ignores the other core maps, while the spec/gloss conversion can
    // substitute a different source for these metallic-roughness slots.
    if ((unlit && transform.field !== "baseColor") ||
        (specularGlossiness && (transform.field === "baseColor" || transform.field === "metallicRoughness"))) return undefined;
    const texCoord = info.extensions?.KHR_texture_transform?.texCoord ?? info.texCoord ?? 0;
    if (!Number.isInteger(texCoord) || texCoord < 0 || texCoord > 7) return undefined;
    return transform.leaf === "rotation" ? "SCALAR" : "VEC2";
  }
  switch (materialPointer[2]) {
    case "pbrMetallicRoughness/baseColorFactor": return "VEC4";
    case "pbrMetallicRoughness/metallicFactor":
    case "pbrMetallicRoughness/roughnessFactor": return "SCALAR";
    case "emissiveFactor": return "VEC3";
    case "normalTexture/scale": return material.normalTexture ? "SCALAR" : undefined;
    case "occlusionTexture/strength": return material.occlusionTexture ? "SCALAR" : undefined;
    case "extensions/KHR_materials_emissive_strength/emissiveStrength":
      return material.extensions?.KHR_materials_emissive_strength ? "SCALAR" : undefined;
    case "extensions/KHR_materials_clearcoat/clearcoatFactor":
    case "extensions/KHR_materials_clearcoat/clearcoatRoughnessFactor":
      return material.extensions?.KHR_materials_clearcoat ? "SCALAR" : undefined;
    case "extensions/KHR_materials_specular/specularFactor":
      return material.extensions?.KHR_materials_specular && !material.extensions.KHR_materials_unlit &&
        !material.extensions.KHR_materials_pbrSpecularGlossiness ? "SCALAR" : undefined;
    case "extensions/KHR_materials_sheen/sheenRoughnessFactor":
      return material.extensions?.KHR_materials_sheen && !material.extensions.KHR_materials_unlit &&
        !material.extensions.KHR_materials_pbrSpecularGlossiness ? "SCALAR" : undefined;
    case "extensions/KHR_materials_iridescence/iridescenceFactor":
    case "extensions/KHR_materials_iridescence/iridescenceIor":
      return material.extensions?.KHR_materials_iridescence && !material.extensions.KHR_materials_unlit &&
        !material.extensions.KHR_materials_pbrSpecularGlossiness ? "SCALAR" : undefined;
    default: return undefined;
  }
}

/**
 * Runtime binding for one `KHR_animation_pointer` channel (M1): maps the JSON-pointer
 * string onto an `AnimationTrack` target + value type so pointer channels drive runtime
 * property tracks instead of being diagnosed and dropped.
 *
 * Supported subset (explicit — anything else returns `undefined` and keeps the previous
 * diagnose-and-drop behavior):
 * - `/nodes/{i}/translation|rotation|scale` → `<nodeName>.<path>` (vector3/quaternion)
 * - `/nodes/{i}/weights`, `/meshes/{i}/weights` → `<name>.weights` (number-array)
 * - `/cameras/{i}/{projection}/{field}` → `camera-index:<i>.<projection>.<field>` (scalar)
 * - `/materials/{i}/<property…>` → `material:<name>.<property…>` (scalar/vector3/number-array by leaf)
 * - `/extensions/KHR_lights_punctual/lights/{i}/intensity|color|range` and the short
 *   `/lights/{i}/…` form → `light:<name>.<property>`, or `light-index:<i>.<property>`
 *   when definition names collide (scalar/vector3)
 *
 * three.js r185 resolves the full pointer grammar (including camera and extension-object
 * leaves); leaves outside this subset remain diagnostic-only here and are listed in
 * `GLTFExtensionSupport.ts` limits.
 */
export interface GLTFAnimationPointerBinding {
  readonly pointer: string;
  readonly target: string;
  readonly valueType: TrackValueType;
}

/** These material leaves are scalar even though a node or texture transform's scale is a vector. */
function isMaterialTextureScalarPointer(pointer: string): boolean {
  return /^\/materials\/(?:0|[1-9]\d*)\/(?:normalTexture\/scale|occlusionTexture\/strength)$/.test(pointer);
}

// Texture transforms occur on these glTF textureInfo properties, including
// supported material extensions. They use scalar rotation and two-component
// offset/scale; texCoord is an integer selector and is not animatable here.
const MATERIAL_TEXTURE_INFO_PATHS = new Set([
  "pbrMetallicRoughness/baseColorTexture",
  "pbrMetallicRoughness/metallicRoughnessTexture",
  "normalTexture",
  "occlusionTexture",
  "emissiveTexture",
  "extensions/KHR_materials_clearcoat/clearcoatTexture",
  "extensions/KHR_materials_clearcoat/clearcoatRoughnessTexture",
  "extensions/KHR_materials_clearcoat/clearcoatNormalTexture",
  "extensions/KHR_materials_diffuse_roughness/diffuseRoughnessTexture",
  "extensions/EXT_materials_bump/bumpTexture",
  "extensions/KHR_materials_transmission/transmissionTexture",
  "extensions/KHR_materials_diffuse_transmission/diffuseTransmissionTexture",
  "extensions/KHR_materials_diffuse_transmission/diffuseTransmissionColorTexture",
  "extensions/KHR_materials_volume/thicknessTexture",
  "extensions/KHR_materials_specular/specularTexture",
  "extensions/KHR_materials_specular/specularColorTexture",
  "extensions/KHR_materials_sheen/sheenColorTexture",
  "extensions/KHR_materials_sheen/sheenRoughnessTexture",
  "extensions/KHR_materials_anisotropy/anisotropyTexture",
  "extensions/KHR_materials_iridescence/iridescenceTexture",
  "extensions/KHR_materials_iridescence/iridescenceThicknessTexture",
  "extensions/KHR_materials_pbrSpecularGlossiness/diffuseTexture",
  "extensions/KHR_materials_pbrSpecularGlossiness/specularGlossinessTexture"
]);

const MATERIAL_PROPERTY_POINTER_PATHS = new Set([
  "baseColorFactor",
  "emissiveFactor",
  "metallicFactor",
  "roughnessFactor",
  "emissiveStrength",
  "clearcoatFactor",
  "clearcoatRoughnessFactor",
  "pbrMetallicRoughness/baseColorFactor",
  "pbrMetallicRoughness/metallicFactor",
  "pbrMetallicRoughness/roughnessFactor",
  "normalTexture/scale",
  "occlusionTexture/strength",
  "extensions/KHR_materials_emissive_strength/emissiveStrength",
  "extensions/KHR_materials_clearcoat/clearcoatFactor",
  "extensions/KHR_materials_clearcoat/clearcoatRoughnessFactor",
  "extensions/KHR_materials_specular/specularFactor",
  "extensions/KHR_materials_sheen/sheenRoughnessFactor",
  "extensions/KHR_materials_iridescence/iridescenceFactor",
  "extensions/KHR_materials_iridescence/iridescenceIor"
]);

type MaterialTextureTransformLeaf = "offset" | "rotation" | "scale";

function materialTextureTransformLeaf(rest: readonly string[]): MaterialTextureTransformLeaf | undefined {
  const leaf = rest[rest.length - 1];
  if ((leaf !== "offset" && leaf !== "rotation" && leaf !== "scale") ||
      rest[rest.length - 2] !== "KHR_texture_transform" || rest[rest.length - 3] !== "extensions" ||
      !MATERIAL_TEXTURE_INFO_PATHS.has(rest.slice(0, -3).join("/"))) return undefined;
  return leaf;
}

function materialTextureTransformPointerLeaf(pointer: string): MaterialTextureTransformLeaf | undefined {
  const segments = pointer.split("/");
  return segments[1] === "materials" ? materialTextureTransformLeaf(segments.slice(3)) : undefined;
}

/** Do not turn a missing JSON pointer target into a synthesized default on export. */
function hasMaterialTextureTransformPointerTarget(json: GLTFJson, pointer: string): boolean {
  const segments = pointer.split("/");
  let value: unknown = json.materials?.[Number(segments[2])];
  for (const segment of segments.slice(3)) {
    if (!isObjectRecord(value) || !Object.prototype.hasOwnProperty.call(value, segment)) return false;
    value = value[segment];
  }
  return true;
}

/**
 * Maps a `KHR_animation_pointer` JSON pointer to the animation track target the runtime uses, and the value
 * type of that track. Returns `undefined` for a pointer outside the supported subset or one that names a
 * missing node, material or light. It reads the document only and performs no I/O.
 *
 * @example
 * import { resolveAnimationPointerBinding, type GLTFJson } from "@aura3d/engine/assets";
 *
 * const json: GLTFJson = { asset: { version: "2.0" }, nodes: [{ name: "door" }], materials: [{ name: "paint" }] };
 * resolveAnimationPointerBinding(json, "/nodes/0/rotation");
 * // { pointer: "/nodes/0/rotation", target: "door.rotation", valueType: "quaternion" }
 * resolveAnimationPointerBinding(json, "/cameras/0/perspective/yfov"); // undefined
 */
export function resolveAnimationPointerBinding(json: GLTFJson, pointer: string): GLTFAnimationPointerBinding | undefined {
  return resolveImportedPointer(json, pointer);
}

function resolveImportedPointer(json: GLTFJson, pointer: string, materials?: readonly GLTFMaterialAsset[]): GLTFAnimationPointerBinding | undefined {
  if (!pointer.startsWith("/") || pointer.endsWith("/") || pointer.includes("//")) return undefined;
  const segments = pointer.slice(1).split("/");
  if (segments.length < 3) return undefined;
  // Full extension-object form first: it carries no bare index in segment 2.
  if (segments[0] === "extensions" && segments[1] === "KHR_lights_punctual" && segments[2] === "lights") {
    return resolvePunctualLightPointer(json, pointer);
  }
  const [root, indexRaw, ...rest] = segments as [string, string, ...string[]];
  const index = Number(indexRaw);
  if (!Number.isInteger(index) || index < 0) return undefined;

  if (root === "cameras") {
    const camera = json.cameras?.[index];
    if (!camera || String(index) !== indexRaw || rest.length !== 2 || rest[0] !== camera.type) return undefined;
    const leaf = rest[1]!;
    const fields = camera.type === "perspective" ? ["yfov", "aspectRatio"] : ["xmag", "ymag"];
    if (!fields.includes(leaf) && leaf !== "znear" && leaf !== "zfar") return undefined;
    const projection = camera[camera.type];
    if (!projection || !Object.hasOwn(projection, leaf)) return undefined;
    return { pointer, target: `camera-index:${index}.${camera.type}.${leaf}`, valueType: "scalar" };
  }

  if (root === "nodes") {
    if (!/^(?:0|[1-9]\d*)$/.test(indexRaw) || !Number.isSafeInteger(index) || rest.length !== 1) return undefined;
    const node = json.nodes?.[index];
    if (!node) return undefined;
    const name = createGLTFNodeNameResolver(json)(index);
    const [leaf] = rest;
    if (leaf === "translation" || leaf === "scale") {
      return { pointer, target: `${name}.${leaf}`, valueType: "vector3" };
    }
    if (leaf === "rotation") {
      return { pointer, target: `${name}.${leaf}`, valueType: "quaternion" };
    }
    if (leaf === "weights" && animationPointerNodeWeightCount(json, pointer) !== undefined) {
      return { pointer, target: `${name}.weights`, valueType: "number-array" };
    }
    return undefined;
  }

  if (root === "meshes") {
    if (!/^(?:0|[1-9]\d*)$/.test(indexRaw) || !Number.isSafeInteger(index)) return undefined;
    const mesh = json.meshes?.[index];
    if (!mesh) return undefined;
    const meshName = typeof (mesh as { name?: unknown }).name === "string" && ((mesh as { name?: string }).name?.trim().length ?? 0) > 0
      ? (mesh as { name?: string }).name as string
      : `mesh-${index}`;
    if (rest.length === 1 && rest[0] === "weights") {
      return { pointer, target: `${meshName}.weights`, valueType: "number-array" };
    }
    return undefined;
  }

  if (root === "materials") {
    if (String(index) !== indexRaw || !Number.isSafeInteger(index)) return undefined;
    const material = json.materials?.[index];
    if (!material) return undefined;
    if (rest.length === 0) return undefined;
    const textureScalar = isMaterialTextureScalarPointer(pointer);
    const textureTransformLeaf = materialTextureTransformLeaf(rest);
    if (rest.includes("KHR_texture_transform") && !textureTransformLeaf) return undefined;
    if (!textureTransformLeaf && !MATERIAL_PROPERTY_POINTER_PATHS.has(rest.join("/"))) return undefined;
    // The render resource loader preserves an explicitly blank name. Do not
    // silently address a different, synthesized material for these channels.
    if ((textureScalar || textureTransformLeaf) && material.name !== undefined && (typeof material.name !== "string" || material.name.trim().length === 0)) return undefined;
    // Match the same index used by mesh and variant resolution, including suffix collisions.
    const materialName = materials?.[index]?.name ?? uniqueMaterialNames(json.materials!)[index]!;
    const leaf = rest[rest.length - 1] ?? "";
    const valueType = textureScalar || textureTransformLeaf === "rotation" ? "scalar"
      : textureTransformLeaf ? "number-array" : pointerLeafValueType(leaf);
    return { pointer, target: `material:${materialName}.${rest.join(".")}`, valueType };
  }

  if (root === "lights") {
    return resolvePunctualLightPointer(json, pointer);
  }

  return undefined;
}

interface GLTFPunctualLightPointer {
  readonly index: number;
  readonly name: string;
  readonly leaf: "intensity" | "color" | "range";
}

function punctualLightPointerName(name: string | undefined, index: number): string {
  return typeof name === "string" && name.trim().length > 0 ? name : `light-${index}`;
}

/** Only direct light properties are supported; nested or noncanonical pointers stay diagnostic-only. */
function parsePunctualLightPointer(json: GLTFJson, pointer: string): GLTFPunctualLightPointer | undefined {
  const match = /^\/(?:extensions\/KHR_lights_punctual\/)?lights\/(0|[1-9]\d*)\/(intensity|color|range)$/.exec(pointer);
  if (!match || match[0] !== pointer) return undefined;
  const index = Number(match[1]);
  if (!Number.isSafeInteger(index)) return undefined;
  const light = json.extensions?.KHR_lights_punctual?.lights?.[index];
  if (!light || (light.name != null && typeof light.name !== "string")) return undefined;
  return {
    index,
    name: punctualLightPointerName(light.name, index),
    leaf: match[2] as GLTFPunctualLightPointer["leaf"]
  };
}

function resolvePunctualLightPointer(json: GLTFJson, pointer: string): GLTFAnimationPointerBinding | undefined {
  const lightPointer = parsePunctualLightPointer(json, pointer);
  if (!lightPointer) return undefined;
  const definitions = json.extensions?.KHR_lights_punctual?.lights ?? [];
  const duplicate = definitions.some((light, index) =>
    index !== lightPointer.index && punctualLightPointerName(light.name, index) === lightPointer.name
  );
  // Distinct definitions with the same name must not collapse during blending.
  const target = duplicate
    ? `light-index:${lightPointer.index}.${lightPointer.leaf}`
    : `light:${lightPointer.name}.${lightPointer.leaf}`;
  return { pointer, target, valueType: lightPointer.leaf === "color" ? "vector3" : "scalar" };
}

const POINTER_SCALAR_LEAVES = new Set([
  "intensity",
  "range",
  "alphaCutoff",
  "metallicFactor",
  "roughnessFactor",
  "normalScale",
  "occlusionStrength",
  "emissiveStrength",
  "clearcoatFactor",
  "clearcoatRoughnessFactor",
  "diffuseRoughnessFactor",
  "bumpFactor",
  "transmissionFactor",
  "thicknessFactor",
  "attenuationDistance",
  "ior",
  "specularFactor",
  "sheenRoughnessFactor",
  "iridescenceFactor",
  "iridescenceIor",
  "dispersion"
]);

const POINTER_VEC3_LEAVES = new Set([
  "translation",
  "scale",
  "color",
  "emissiveFactor",
  "attenuationColor",
  "specularColorFactor",
  "sheenColorFactor"
]);

function pointerLeafValueType(leaf: string): TrackValueType {
  if (POINTER_SCALAR_LEAVES.has(leaf)) return "scalar";
  if (POINTER_VEC3_LEAVES.has(leaf)) return "vector3";
  if (leaf === "rotation") return "quaternion";
  // baseColorFactor (vec4), packed factors, and unknown leaves interpolate elementwise.
  return "number-array";
}

function animationPointerKeyframesForSampler(
  valueType: TrackValueType,
  times: readonly number[],
  output: readonly (readonly number[])[],
  interpolation: "LINEAR" | "STEP" | "CUBICSPLINE",
  animationIndex: number,
  channelIndex: number
): readonly {
  readonly time: number;
  readonly value: number | Vec3 | Quat | readonly number[];
  readonly interpolation: "step" | "linear" | "cubicspline";
  readonly inTangent?: number | Vec3 | Quat | readonly number[];
  readonly outTangent?: number | Vec3 | Quat | readonly number[];
}[] {
  const convert = (row: readonly number[]): number | Vec3 | Quat | readonly number[] => {
    if (valueType === "scalar") return row[0] ?? 0;
    if (valueType === "vector3") return toVec3(row);
    if (valueType === "quaternion") return toQuat(row);
    return [...row];
  };
  if (interpolation !== "CUBICSPLINE") {
    if (times.length !== output.length) {
      throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} input/output count mismatch`);
    }
    const samples = sanitizeAnimationSamples(times, output, 1);
    const mode = interpolation === "STEP" ? "step" : "linear";
    return samples.times.map((time, index) => ({
      time,
      value: convert(samples.output[index]!),
      interpolation: mode
    }));
  }
  if (output.length !== times.length * 3) {
    throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} CUBICSPLINE output count must be three times input count`);
  }
  const samples = sanitizeAnimationSamples(times, output, 3);
  return samples.times.map((time, index) => {
    const offset = index * 3;
    return {
      time,
      inTangent: convert(samples.output[offset]!),
      value: convert(samples.output[offset + 1]!),
      outTangent: convert(samples.output[offset + 2]!),
      interpolation: "cubicspline"
    };
  });
}

function resolveAnimationInterpolation(
  value: string | undefined,
  animationIndex: number,
  channelIndex: number
): "LINEAR" | "STEP" | "CUBICSPLINE" {
  if (value === undefined || value === "LINEAR" || value === "STEP" || value === "CUBICSPLINE") {
    return value ?? "LINEAR";
  }
  throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} interpolation ${value} is unsupported`);
}

function resolveAnimationTargetPath(
  path: string,
  animationIndex: number,
  channelIndex: number
): GLTFAnimationChannel["target"]["path"] {
  if (path === "translation" || path === "rotation" || path === "scale" || path === "weights") {
    return path;
  }
  throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} target path ${path} is unsupported`);
}

function animationKeyframesForSampler(
  path: GLTFAnimationChannel["target"]["path"],
  times: readonly number[],
  output: readonly (readonly number[])[],
  interpolation: "LINEAR" | "STEP" | "CUBICSPLINE",
  animationIndex: number,
  channelIndex: number,
  morphWeightCount?: number
): readonly {
  readonly time: number;
  readonly value: number | Vec3 | Quat | readonly number[];
  readonly interpolation: "step" | "linear" | "cubicspline";
  readonly inTangent?: number | Vec3 | Quat | readonly number[];
  readonly outTangent?: number | Vec3 | Quat | readonly number[];
}[] {
  const normalizedOutput = path === "weights" ? normalizeWeightAnimationOutput(times, output, interpolation, animationIndex, channelIndex, morphWeightCount) : output;
  if (interpolation !== "CUBICSPLINE") {
    if (times.length !== normalizedOutput.length) {
      throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} input/output count mismatch`);
    }
    const samples = sanitizeAnimationSamples(times, normalizedOutput, 1);
    const mode = interpolation === "STEP" ? "step" : "linear";
    return samples.times.map((time, index) => ({
      time,
      value: animationValueForPath(path, samples.output[index]!),
      interpolation: mode
    }));
  }

  if (normalizedOutput.length !== times.length * 3) {
    throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} CUBICSPLINE output count must be three times input count`);
  }
  const samples = sanitizeAnimationSamples(times, normalizedOutput, 3);
  return samples.times.map((time, index) => {
    const offset = index * 3;
    return {
      time,
      inTangent: animationValueForPath(path, samples.output[offset]!),
      value: animationValueForPath(path, samples.output[offset + 1]!),
      outTangent: animationValueForPath(path, samples.output[offset + 2]!),
      interpolation: "cubicspline"
    };
  });
}

function sanitizeAnimationSamples<T>(
  times: readonly number[],
  output: readonly T[],
  rowsPerSample: 1 | 3
): { readonly times: readonly number[]; readonly output: readonly T[] } {
  const cleanTimes: number[] = [];
  const cleanOutput: T[] = [];
  let previous = -Number.MAX_VALUE;
  for (let index = 0; index < times.length; index += 1) {
    const time = times[index] ?? 0;
    if (!Number.isFinite(time) || time < 0 || time <= previous) {
      continue;
    }
    cleanTimes.push(time);
    for (let row = 0; row < rowsPerSample; row += 1) {
      const value = output[index * rowsPerSample + row];
      if (value !== undefined) cleanOutput.push(value);
    }
    previous = time;
  }
  return cleanTimes.length > 0 ? { times: cleanTimes, output: cleanOutput } : { times, output };
}

function morphWeightCountForAnimationTarget(json: GLTFJson, nodeIndex: number | undefined): number | undefined {
  const node = nodeIndex === undefined ? undefined : json.nodes?.[nodeIndex];
  const mesh = node?.mesh === undefined ? undefined : json.meshes?.[node.mesh];
  if (!mesh) return undefined;
  if (mesh.weights && mesh.weights.length > 0) return mesh.weights.length;
  return Math.max(0, ...mesh.primitives.map((primitive) => primitive.targets?.length ?? 0)) || undefined;
}

function animationPointerNodeWeightCount(json: GLTFJson, pointer: string): number | undefined {
  const match = /^\/nodes\/(0|[1-9]\d*)\/weights$/.exec(pointer);
  if (!match || match[0] !== pointer) return undefined;
  const index = Number(match[1]);
  const node = Number.isSafeInteger(index) ? json.nodes?.[index] : undefined;
  const mesh = node?.mesh === undefined ? undefined : json.meshes?.[node.mesh];
  if (!node || !mesh || !Array.isArray(mesh.primitives) || mesh.primitives.length === 0) return undefined;
  const count = mesh.primitives[0]?.targets?.length ?? 0;
  if (count <= 0 || mesh.primitives.some((primitive) => (primitive.targets?.length ?? 0) !== count)) return undefined;
  if (mesh.weights !== undefined && (!Array.isArray(mesh.weights) || mesh.weights.length !== count)) return undefined;
  if (node.weights !== undefined && (!Array.isArray(node.weights) || node.weights.length !== count || node.weights.some((value) => !Number.isFinite(value)))) return undefined;
  return count;
}

function normalizeWeightAnimationOutput(
  times: readonly number[],
  output: readonly (readonly number[])[],
  interpolation: "LINEAR" | "STEP" | "CUBICSPLINE",
  animationIndex: number,
  channelIndex: number,
  morphWeightCount: number | undefined
): readonly (readonly number[])[] {
  const samplesPerTime = interpolation === "CUBICSPLINE" ? 3 : 1;
  const expectedRows = times.length * samplesPerTime;
  if (output.length === expectedRows) return output;
  if (times.length === 0 || output.length % expectedRows !== 0) {
    return output;
  }
  const width = morphWeightCount ?? (output.length / expectedRows);
  if (!Number.isInteger(width) || width <= 0 || output.length !== expectedRows * width) {
    throw new Error(`glTF animation ${animationIndex} channel ${channelIndex} weights output count does not match morph target count`);
  }
  const grouped: number[][] = [];
  for (let sampleIndex = 0; sampleIndex < expectedRows; sampleIndex += 1) {
    const values: number[] = [];
    for (let component = 0; component < width; component += 1) {
      values.push(output[sampleIndex * width + component]?.[0] ?? 0);
    }
    grouped.push(values);
  }
  return grouped;
}

interface GLTFDocument {
  readonly json: GLTFJson;
  readonly url: string;
  readonly byteLength: number;
  readonly binaryChunk?: ArrayBuffer;
  readonly version: number;
  readonly jsonChunkBytes: number;
}

interface GLTFByteSubscriber {
  readonly progress?: AssetLoadRequest["onProgress"];
  readonly phase: AssetLoadProgress["phase"];
}
interface GLTFSharedByteFetch {
  readonly controller: AbortController;
  readonly subscribers: Set<GLTFByteSubscriber>;
  readonly promise: Promise<ArrayBuffer>;
}
// The credential-scoped version must not reuse entries from older modules.
const SHARED_IN_FLIGHT_KEY = "__aura3dInFlightByteFetchesV3";
type SharedInFlightGlobal = typeof globalThis & { [SHARED_IN_FLIGHT_KEY]?: Map<string, GLTFSharedByteFetch> };
const inFlightGltfFetches = ((globalThis as SharedInFlightGlobal)[SHARED_IN_FLIGHT_KEY] ??= new Map<string, GLTFSharedByteFetch>());
// Request identity is an async digest, so a caller's fetch can settle before a
// concurrently started same-URL caller has computed its key. Each caller
// registers synchronously and snapshots the peers that started before it; a
// peer with the same reusable identity is joined even if its transport has
// already settled. Module-local: entries hold only opaque digests.
interface GLTFPendingByteFetch {
  readonly ready: Promise<{ readonly key: string; readonly shared: GLTFSharedByteFetch } | undefined>;
}
const pendingGltfFetchesByUrl = new Map<string, Set<GLTFPendingByteFetch>>();

/**
 * Downloads a glTF document, buffer or image under the request's policy. Concurrent calls for the same URL
 * with the same shareable request identity use one transport, and each caller receives its own copy of the
 * bytes. An HTTP error rejects with `describeFailure(status)` as the message and a `status` property. A
 * network failure is retried once with `cache: "no-store"`. Aborting rejects only that caller.
 *
 * @example
 * import { fetchGltfBytesShared } from "@aura3d/engine/assets";
 *
 * const bytes = await fetchGltfBytesShared(
 *   "https://cdn.example.com/models/robot.glb",
 *   "document",
 *   { url: "https://cdn.example.com/models/robot.glb", credentials: "omit", onProgress: (event) => console.log(event.loadedBytes) },
 *   (status) => `robot.glb request failed with ${status}`
 * );
 * console.log(bytes.byteLength);
 */
export async function fetchGltfBytesShared(
  url: string,
  phase: AssetLoadProgress["phase"],
  request: AssetLoadRequest,
  describeFailure: (status: number) => string
): Promise<ArrayBuffer> {
  const signal = request.signal;
  if (signal?.aborted) throw signal.reason ?? new DOMException("Asset load aborted", "AbortError");
  let options = mergeAssetRequestOptions({}, request);
  if (phase === "buffer" && options.resolveDependency) {
    const resolved = await options.resolveDependency(url);
    if (signal?.aborted) throw signal.reason ?? new DOMException("Asset load aborted", "AbortError");
    // Preserve the original digest and origin policy on the rewritten resource.
    if (options.expectedUrl === url && options.integrity) options = { ...options, expectedUrl: resolved };
    url = resolved;
  }
  const peers = [...(pendingGltfFetchesByUrl.get(url) ?? [])];
  let markReady!: (value: Awaited<GLTFPendingByteFetch["ready"]>) => void;
  const pending: GLTFPendingByteFetch = { ready: new Promise((resolve) => { markReady = resolve; }) };
  const pendingSet = pendingGltfFetchesByUrl.get(url) ?? new Set<GLTFPendingByteFetch>();
  pendingSet.add(pending);
  pendingGltfFetchesByUrl.set(url, pendingSet);
  const unregisterPending = () => {
    pendingSet.delete(pending);
    if (pendingSet.size === 0 && pendingGltfFetchesByUrl.get(url) === pendingSet) pendingGltfFetchesByUrl.delete(url);
  };
  let identity: Awaited<ReturnType<typeof requestIdentityDetails>>;
  try {
    identity = await requestIdentityDetails(options, url);
  } catch (error) {
    markReady(undefined);
    unregisterPending();
    throw error;
  }
  if (signal?.aborted) {
    markReady(undefined);
    unregisterPending();
    throw signal.reason ?? new DOMException("Asset load aborted", "AbortError");
  }
  const key = identity.key;
  let shared = identity.reusable ? inFlightGltfFetches.get(key) : undefined;
  if (!shared && identity.reusable) {
    for (const peer of peers) {
      const candidate = await peer.ready;
      if (candidate && candidate.key === key && !candidate.shared.controller.signal.aborted) { shared = candidate.shared; break; }
    }
    if (signal?.aborted) {
      markReady(undefined);
      unregisterPending();
      throw signal.reason ?? new DOMException("Asset load aborted", "AbortError");
    }
    if (!shared) shared = inFlightGltfFetches.get(key);
  }
  if (!shared) {
    const controller = new AbortController();
    const subscribers = new Set<GLTFByteSubscriber>();
    const attempt = (fetchOptions: AssetRequestOptions) => fetchBytes(url, controller.signal, (progress) => {
      for (const subscriber of subscribers) {
        try { subscriber.progress?.({ url, phase: subscriber.phase, loadedBytes: progress.loaded, ...(progress.total === undefined ? {} : { totalBytes: progress.total }) }); } catch { /* A subscriber cannot abort another subscriber's transport. */ }
      }
    }, fetchOptions);
    const promise = (async () => {
      try {
        return await attempt(options);
      } catch (error) {
        const status = (error as { status?: number } | null)?.status;
        if (status !== undefined) {
          const wrapped = new Error(describeFailure(status)) as Error & { status: number };
          wrapped.status = status;
          throw wrapped;
        }
        if (controller.signal.aborted || isNonRetryableAssetError(error)) throw error;
        return attempt({ ...options, cache: "no-store" });
      }
    })();
    shared = { controller, subscribers, promise };
    if (identity.reusable) {
      inFlightGltfFetches.set(key, shared);
      const current = shared;
      void promise.then(() => { if (inFlightGltfFetches.get(key) === current) inFlightGltfFetches.delete(key); }, () => { if (inFlightGltfFetches.get(key) === current) inFlightGltfFetches.delete(key); });
    }
  }
  const current = shared;
  markReady(identity.reusable ? { key, shared: current } : undefined);
  unregisterPending();
  const subscriber: GLTFByteSubscriber = { progress: request.onProgress, phase };
  current.subscribers.add(subscriber);
  return new Promise<ArrayBuffer>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      current.subscribers.delete(subscriber);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (current.subscribers.size === 0) {
        if (inFlightGltfFetches.get(key) === current) inFlightGltfFetches.delete(key);
        current.controller.abort();
      }
      reject(signal?.reason ?? new DOMException("Asset load aborted", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    current.promise.then((bytes) => {
      if (settled) return;
      settled = true;
      cleanup();
      try { request.onProgress?.({ url, phase: "complete", loadedBytes: bytes.byteLength, totalBytes: bytes.byteLength }); }
      catch { /* A progress observer cannot change a completed transport result. */ }
      resolve(bytes.slice(0));
    }, (error) => { if (!settled) { settled = true; cleanup(); reject(error); } });
  });
}

const prefetchedGLTFDocuments = new WeakMap<LoadContext, { readonly url: string; readonly bytes: ArrayBuffer }>();

/** @internal Single-use handoff for already-fetched, policy-verified document bytes. */
export function attachPrefetchedGLTFDocument(context: LoadContext, url: string, bytes: ArrayBuffer): () => void {
  const entry = { url, bytes };
  prefetchedGLTFDocuments.set(context, entry);
  return () => {
    if (prefetchedGLTFDocuments.get(context) === entry) prefetchedGLTFDocuments.delete(context);
  };
}

function consumePrefetchedGLTFDocument(context: LoadContext, url: string): ArrayBuffer | undefined {
  const entry = prefetchedGLTFDocuments.get(context);
  if (!entry) return undefined;
  prefetchedGLTFDocuments.delete(context);
  return entry.url === url ? entry.bytes : undefined;
}

async function loadDocument(request: AssetLoadRequest, prefetchedBytes?: ArrayBuffer): Promise<GLTFDocument> {
  const bytes = prefetchedBytes !== undefined
    ? prefetchedBytes
    : request.url.startsWith("data:")
      ? decodeDataUri(request.url)
      : await fetchGltfBytesShared(request.url, "document", request, (status) => `glTF request failed with ${status}`);
  if (prefetchedBytes === undefined && request.url.startsWith("data:")) {
    if (request.maxBytes !== undefined && bytes.byteLength > request.maxBytes) throw new Error(`glTF document exceeds maxBytes (${request.maxBytes})`);
    await verifyAssetBytes(bytes, request.integrity, request.url);
  } else if (prefetchedBytes !== undefined && request.maxBytes !== undefined && bytes.byteLength > request.maxBytes) {
    throw new Error(`glTF document exceeds maxBytes (${request.maxBytes})`);
  }
  if (request.signal?.aborted) throw request.signal.reason ?? new DOMException("Asset load aborted", "AbortError");
  const binary = bytes.byteLength >= 4 && new DataView(bytes).getUint32(0, true) === 0x46546c67;
  const format = request.format;
  if ((format === "glb" && !binary) || (format === "gltf" && binary)) {
    throw new Error(`glTF content does not match declared ${format} format`);
  }
  if (binary) {
    return parseGLB(bytes, request.url);
  }
  try {
    return { json: JSON.parse(new TextDecoder().decode(bytes)) as GLTFJson, url: request.url, byteLength: bytes.byteLength, version: 0, jsonChunkBytes: 0 };
  } catch (cause) {
    throw new Error("Invalid glTF JSON document", { cause });
  }
}

function meshoptFallbackPlaceholders(document: GLTFDocument): ReadonlySet<number> {
  const { json } = document;
  const missing = new Set<number>();
  for (const [index, buffer] of (json.buffers ?? []).entries()) {
    if (buffer.uri === undefined && !(index === 0 && document.binaryChunk)) missing.add(index);
  }
  if (missing.size === 0) return missing;

  const placeholders = new Set<number>();
  for (const [viewIndex, view] of (json.bufferViews ?? []).entries()) {
    const isFallback = missing.has(view.buffer);
    for (const name of GLTF_MESHOPT_EXTENSION_NAMES) {
      const extension = view.extensions?.[name];
      if (extension && missing.has(extension.buffer)) {
        throw new Error(`glTF bufferView ${viewIndex} ${name} sources bytes from unavailable buffer ${extension.buffer}`);
      }
    }
    if (!isFallback) continue;
    const meshopt = resolveMeshoptCompressionExtension(view);
    if (!meshopt || !json.extensionsRequired?.includes(meshopt.name)) {
      throw new Error(`glTF buffer ${view.buffer} is missing a uri and no GLB BIN chunk is available for bufferView ${viewIndex}, which has no required meshopt fallback`);
    }
    const { name, extension } = meshopt;
    const buffer = json.buffers![view.buffer]!;
    validateBufferDescriptor(view.buffer, buffer);
    validateBufferViewDescriptor(viewIndex, view);
    if ((view.byteOffset ?? 0) + view.byteLength > buffer.byteLength || view.byteLength !== extension.count * extension.byteStride) {
      throw new Error(`glTF bufferView ${viewIndex} ${name} has an invalid fallback byte range`);
    }
    const other = GLTF_MESHOPT_EXTENSION_NAMES.find((candidate) => candidate !== name)!;
    if (buffer.extensions?.[other]?.fallback === true || view.extensions?.[other]) {
      throw new Error(`glTF buffer ${view.buffer} has conflicting meshopt fallback extensions`);
    }
    placeholders.add(view.buffer);
  }
  // A tagged fallback can be retained by an exporter even after its last view is removed.
  for (const index of missing) {
    if (placeholders.has(index)) continue;
    const buffer = json.buffers![index]!;
    const tagged = GLTF_MESHOPT_EXTENSION_NAMES.filter((name) => buffer.extensions?.[name]?.fallback === true);
    if (tagged.length > 1) throw new Error(`glTF buffer ${index} has conflicting meshopt fallback extensions`);
    if (tagged.length === 1 && json.extensionsRequired?.includes(tagged[0]!)) {
      validateBufferDescriptor(index, buffer);
      placeholders.add(index);
    }
  }
  return placeholders;
}

async function loadBuffer(
  buffer: GLTFBuffer,
  index: number,
  document: GLTFDocument,
  request: AssetLoadRequest,
  context: LoadContext
): Promise<ArrayBuffer> {
  validateBufferDescriptor(index, buffer);
  if (!buffer.uri) {
    if (index === 0 && document.binaryChunk) {
      if (buffer.byteLength > document.binaryChunk.byteLength) {
        throw new Error(`glTF buffer 0 declares ${buffer.byteLength} bytes but GLB BIN chunk has ${document.binaryChunk.byteLength}`);
      }
      return buffer.byteLength === document.binaryChunk.byteLength
        ? document.binaryChunk
        : document.binaryChunk.slice(0, buffer.byteLength);
    }
    throw new Error(`glTF buffer ${index} is missing a uri and no GLB BIN chunk is available`);
  }

  if (buffer.uri.startsWith("data:")) {
    return validateLoadedBufferLength(index, buffer, decodeBufferDataUri(index, buffer.uri));
  }

  const url = resolveGltfDependencyUri(buffer.uri, document.url, `glTF buffer ${index}`);
  if (typeof fetch !== "function") {
    throw new Error("GLTFLoader requires fetch for external buffers");
  }

  const options = context.requestOptionsFor(buffer.uri);
  const { integrity: _integrity, expectedUrl: _expectedUrl, ...withoutDocumentIntegrity } = request;
  const bytes = await fetchGltfBytesShared(url, "buffer", { ...withoutDocumentIntegrity, ...options, url }, (status) => `glTF buffer request failed with ${status}`);
  return validateLoadedBufferLength(index, buffer, bytes);
}

/**
 * External glTF buffers need an absolute document base. Public Aura3D routes
 * intentionally use root-relative asset URLs, which are valid fetch targets but
 * are not valid as the second argument to `new URL()` by themselves.
 */
function resolveAbsoluteDocumentUrl(documentUrl: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(documentUrl)) return documentUrl;
  const browserBase =
    (typeof document !== "undefined" && document.baseURI) ||
    (typeof location !== "undefined" && location.href) ||
    undefined;
  if (browserBase) {
    try {
      return new URL(documentUrl, browserBase).toString();
    } catch {
      // Fall through to a deterministic non-browser-compatible base.
    }
  }
  return new URL(documentUrl, "file:///").toString();
}

function validateBufferDescriptor(index: number, buffer: GLTFBuffer): void {
  if (!Number.isInteger(buffer.byteLength) || buffer.byteLength < 0) {
    throw new Error(`glTF buffer ${index} byteLength must be a non-negative integer`);
  }
  if (buffer.uri !== undefined && typeof buffer.uri !== "string") {
    throw new Error(`glTF buffer ${index} uri must be a string`);
  }
}

const GLTF_NETWORK_SCHEMES = new Set(["http:", "https:"]);

/**
 * Resolve a non-data glTF dependency URI against its document. Unparsable
 * references, relative references from a data-URL document, and schemes other
 * than http(s) (plus `file:` from a `file:` document and caller-minted `blob:`
 * URLs) are refused before any transport, with messages that never echo the
 * URI text.
 */
export function resolveGltfDependencyUri(uri: string, documentUrl: string, label: string): string {
  if (typeof uri !== "string" || uri.trim() === "") throw new Error(`${label} uri must be a non-empty string`);
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(uri.trim());
  if (!absolute && documentUrl.startsWith("data:")) {
    throw new Error(`${label} relative uri cannot be resolved from a data URL document`);
  }
  let resolved: URL;
  let base: string;
  try {
    base = resolveAbsoluteDocumentUrl(documentUrl);
    resolved = new URL(uri, base);
  } catch {
    throw new Error(`${label} uri is not a valid URI reference`);
  }
  const baseScheme = new URL(base).protocol;
  const allowed = GLTF_NETWORK_SCHEMES.has(resolved.protocol) ||
    (resolved.protocol === "file:" && baseScheme === "file:") ||
    (resolved.protocol === "blob:" && absolute);
  if (!allowed) throw new Error(`${label} uri scheme ${resolved.protocol} is not allowed`);
  return resolved.toString();
}

function decodeBufferDataUri(index: number, uri: string): ArrayBuffer {
  const separator = uri.indexOf(",");
  if (separator < 0) {
    throw new Error(`glTF buffer ${index} data uri must include a comma separator`);
  }
  const header = uri.slice(5, separator).toLowerCase();
  const mediaType = header.split(";")[0] ?? "";
  if (mediaType && mediaType !== "application/octet-stream" && mediaType !== "application/gltf-buffer") {
    throw new Error(`glTF buffer ${index} data uri media type must be application/octet-stream or application/gltf-buffer`);
  }
  const payload = uri.slice(separator + 1);
  if (header.endsWith(";base64")) {
    return decodeBufferBase64DataUri(index, payload);
  }
  try {
    return new TextEncoder().encode(decodeURIComponent(payload)).buffer;
  } catch (error) {
    throw new Error(`glTF buffer ${index} data uri payload must be valid URI encoding: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function decodeBufferBase64DataUri(index: number, payload: string): ArrayBuffer {
  let decodedPayload: string;
  try {
    decodedPayload = decodeURIComponent(payload);
  } catch (error) {
    throw new Error(`glTF buffer ${index} data uri base64 payload must be valid URI encoding: ${error instanceof Error ? error.message : String(error)}`);
  }
  const compactPayload = decodedPayload.replace(/\s+/g, "");
  const paddingIndex = compactPayload.indexOf("=");
  const paddingIsTerminal = paddingIndex < 0 || /^={1,2}$/.test(compactPayload.slice(paddingIndex));
  if (
    compactPayload.length % 4 === 1 ||
    !paddingIsTerminal ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(compactPayload)
  ) {
    throw new Error(`glTF buffer ${index} data uri base64 payload is malformed`);
  }

  let binary: string;
  try {
    binary = atob(compactPayload);
  } catch (error) {
    throw new Error(`glTF buffer ${index} data uri base64 payload is malformed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function validateLoadedBufferLength(index: number, buffer: GLTFBuffer, data: ArrayBuffer): ArrayBuffer {
  if (data.byteLength !== buffer.byteLength) {
    throw new Error(`glTF buffer ${index} declares ${buffer.byteLength} bytes but loaded ${data.byteLength}`);
  }
  return data;
}

async function prepareBufferViews(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  meshoptDecoder: GLTFMeshoptDecoder | undefined
): Promise<{ readonly json: GLTFJson; readonly buffers: readonly ArrayBuffer[] }> {
  const bufferViews = json.bufferViews ?? [];
  const compressedViewEntries = bufferViews
    .map((view, index) => ({ view, index, meshopt: resolveMeshoptCompressionExtension(view) }))
    .filter((entry): entry is { readonly view: GLTFBufferView; readonly index: number; readonly meshopt: { readonly name: typeof GLTF_MESHOPT_EXTENSION_NAMES[number]; readonly extension: GLTFMeshoptCompressionExtension } } => entry.meshopt !== undefined);
  if (compressedViewEntries.length === 0) {
    return { json, buffers };
  }
  if (!usesGLTFMeshoptExtension(json)) {
    throw new Error("glTF uses meshopt-compressed bufferViews but meshopt extension is not declared");
  }
  if (!meshoptDecoder) {
    throw new Error("glTF meshopt compression requires a meshoptDecoder");
  }

  const preparedBuffers = [...buffers];
  const preparedBufferViews = [...bufferViews];
  for (const { index, meshopt } of compressedViewEntries) {
    const { name, extension } = meshopt;
    validateMeshoptDescriptor(json, buffers, index, name, extension);
    const sourceBuffer = buffers[extension.buffer]!;
    const byteOffset = extension.byteOffset ?? 0;
    const source = new Uint8Array(sourceBuffer, byteOffset, extension.byteLength);
    const descriptor: GLTFMeshoptDecodeDescriptor = {
      bufferViewIndex: index,
      byteStride: extension.byteStride,
      count: extension.count,
      mode: extension.mode,
      filter: extension.filter ?? "NONE"
    };
    const decoded = toOwnedArrayBuffer(await meshoptDecoder(source, descriptor));
    const expectedByteLength = extension.count * extension.byteStride;
    if (decoded.byteLength !== expectedByteLength) {
      throw new Error(`glTF bufferView ${index} ${name} decoded ${decoded.byteLength} bytes but expected ${expectedByteLength}`);
    }
    const decodedBufferIndex = preparedBuffers.length;
    preparedBuffers.push(decoded);
    preparedBufferViews[index] = {
      buffer: decodedBufferIndex,
      byteOffset: 0,
      byteLength: decoded.byteLength,
      ...(extension.mode === "ATTRIBUTES" ? { byteStride: extension.byteStride } : {})
    };
  }

  return {
    json: { ...json, bufferViews: preparedBufferViews },
    buffers: preparedBuffers
  };
}

function resolveMeshoptCompressionExtension(view: GLTFBufferView): { readonly name: typeof GLTF_MESHOPT_EXTENSION_NAMES[number]; readonly extension: GLTFMeshoptCompressionExtension } | undefined {
  for (const name of GLTF_MESHOPT_EXTENSION_NAMES) {
    const extension = view.extensions?.[name];
    if (extension) return { name, extension };
  }
  return undefined;
}

function validateMeshoptDescriptor(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  bufferViewIndex: number,
  extensionName: string,
  extension: GLTFMeshoptCompressionExtension
): void {
  if (!Number.isInteger(extension.buffer) || extension.buffer < 0 || !json.buffers?.[extension.buffer] || !buffers[extension.buffer]) {
    throw new Error(`glTF bufferView ${bufferViewIndex} ${extensionName} buffer must reference an existing buffer`);
  }
  if (extension.byteOffset !== undefined && (!Number.isInteger(extension.byteOffset) || extension.byteOffset < 0)) {
    throw new Error(`glTF bufferView ${bufferViewIndex} ${extensionName} byteOffset must be a non-negative integer`);
  }
  if (!Number.isInteger(extension.byteLength) || extension.byteLength < 0) {
    throw new Error(`glTF bufferView ${bufferViewIndex} ${extensionName} byteLength must be a non-negative integer`);
  }
  if (!Number.isInteger(extension.byteStride) || extension.byteStride <= 0) {
    throw new Error(`glTF bufferView ${bufferViewIndex} ${extensionName} byteStride must be a positive integer`);
  }
  if (!Number.isInteger(extension.count) || extension.count < 0) {
    throw new Error(`glTF bufferView ${bufferViewIndex} ${extensionName} count must be a non-negative integer`);
  }
  if (extension.mode !== "ATTRIBUTES" && extension.mode !== "TRIANGLES" && extension.mode !== "INDICES") {
    throw new Error(`glTF bufferView ${bufferViewIndex} ${extensionName} mode ${String(extension.mode)} is unsupported`);
  }
  if (
    extension.filter !== undefined &&
    extension.filter !== "NONE" &&
    extension.filter !== "OCTAHEDRAL" &&
    extension.filter !== "QUATERNION" &&
    extension.filter !== "EXPONENTIAL" &&
    extension.filter !== "COLOR"
  ) {
    throw new Error(`glTF bufferView ${bufferViewIndex} ${extensionName} filter ${String(extension.filter)} is unsupported`);
  }
  const sourceBuffer = buffers[extension.buffer]!;
  const sourceStart = extension.byteOffset ?? 0;
  const sourceEnd = sourceStart + extension.byteLength;
  if (sourceEnd > sourceBuffer.byteLength) {
    throw new Error(`glTF bufferView ${bufferViewIndex} ${extensionName} source range exceeds buffer ${extension.buffer}`);
  }
}

function toOwnedArrayBuffer(value: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (value instanceof ArrayBuffer) {
    return value.slice(0);
  }
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

async function readResponseBytes(
  response: Response,
  url: string,
  phase: AssetLoadProgress["phase"],
  request: AssetLoadRequest
): Promise<ArrayBuffer> {
  const totalBytes = parseContentLength(response.headers?.get("content-length"));
  const reader = response.body?.getReader();

  if (!reader) {
    const buffer = await response.arrayBuffer();
    request.onProgress?.({ url, phase: "complete", loadedBytes: buffer.byteLength, ...(totalBytes === undefined ? {} : { totalBytes }) });
    return buffer;
  }

  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;

  while (true) {
    if (request.signal?.aborted) {
      throw request.signal.reason instanceof Error ? request.signal.reason : new Error(`glTF request aborted for ${redactAssetUrl(url)}`);
    }
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loadedBytes += value.byteLength;
    request.onProgress?.({ url, phase, loadedBytes, ...(totalBytes === undefined ? {} : { totalBytes }) });
  }

  const buffer = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  request.onProgress?.({ url, phase: "complete", loadedBytes, ...(totalBytes === undefined ? {} : { totalBytes }) });
  return buffer.buffer;
}

function parseContentLength(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function decodeDataUri(uri: string): ArrayBuffer {
  const separator = uri.indexOf(",");
  if (separator < 0) throw new Error("Invalid data URI: missing comma separator");
  const header = uri.slice(0, separator);
  const payload = uri.slice(separator + 1);
  if (header.toLowerCase().endsWith(";base64")) {
    let binary: string;
    try {
      binary = atob(payload);
    } catch (error) {
      throw new Error(`Invalid base64 data URI payload: ${error instanceof Error ? error.message : String(error)}`);
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }
  try {
    return new TextEncoder().encode(decodeURIComponent(payload)).buffer;
  } catch {
    throw new Error("Invalid data URI payload: malformed percent-encoding");
  }
}

const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const GLB_CHUNK_JSON = 0x4e4f534a;
const GLB_CHUNK_BIN = 0x004e4942;

function parseGLB(data: ArrayBuffer, url: string): GLTFDocument {
  const view = new DataView(data);
  if (data.byteLength < 20) {
    throw new Error("GLB file is too small");
  }

  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);
  if (magic !== GLB_MAGIC) {
    throw new Error("Invalid GLB magic");
  }
  if (version !== GLB_VERSION) {
    throw new Error(`Unsupported GLB version: ${version}`);
  }
  if (declaredLength !== data.byteLength) {
    throw new Error(`GLB length mismatch: header ${declaredLength}, actual ${data.byteLength}`);
  }

  let offset = 12;
  let json: GLTFJson | undefined;
  let binaryChunk: ArrayBuffer | undefined;
  let jsonChunkBytes = 0;

  let chunkIndex = 0;
  while (offset < data.byteLength) {
    if (offset + 8 > data.byteLength) {
      throw new Error("Malformed GLB chunk header");
    }
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkEnd > data.byteLength) {
      throw new Error("Malformed GLB chunk length");
    }

    // GLB 2.0: exactly one JSON chunk, first; at most one BIN chunk, second;
    // chunks of unknown type are skipped.
    if (chunkIndex === 0 && chunkType !== GLB_CHUNK_JSON) {
      throw new Error("GLB first chunk must be the JSON chunk");
    }
    if (chunkType === GLB_CHUNK_JSON) {
      if (chunkIndex !== 0) throw new Error("GLB must contain exactly one JSON chunk");
      const text = new TextDecoder().decode(data.slice(chunkStart, chunkEnd)).replace(/[\u0000\s]+$/u, "");
      try {
        json = JSON.parse(text) as GLTFJson;
      } catch (cause) {
        throw new Error("Invalid GLB JSON chunk", { cause });
      }
      if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("Invalid GLB JSON chunk");
      jsonChunkBytes = chunkLength;
    } else if (chunkType === GLB_CHUNK_BIN) {
      if (chunkIndex !== 1) throw new Error("GLB BIN chunk must directly follow the JSON chunk and appear once");
      binaryChunk = data.slice(chunkStart, chunkEnd);
    }

    offset = chunkEnd;
    chunkIndex += 1;
  }

  if (!json) {
    throw new Error("GLB is missing a JSON chunk");
  }

  return { json, binaryChunk, url, byteLength: data.byteLength, version, jsonChunkBytes };
}

function readAccessor(json: GLTFJson, buffers: readonly ArrayBuffer[], accessorIndex: number, accessorCache?: GLTFAccessorReadCache, raw = false): number[][] {
  if (accessorCache) accessorCache.profile.accessorReadCount += 1;
  const cached = accessorCache?.rowsByAccessor.get(accessorIndex);
  if (cached && accessorCache) {
    accessorCache.profile.accessorCacheHitCount++;
    return cached;
  }
  const startedAt = nowMs();
  const source = json.accessors?.[accessorIndex];
  const accessor = raw && source ? { ...source, normalized: false } : source;
  if (!accessor) {
    throw new Error(`Missing glTF accessor ${accessorIndex}`);
  }
  validateAccessorShape(accessorIndex, accessor);
  const componentCount = componentCountForType(accessor.type);
  const componentBytes = componentByteSize(accessor.componentType);
  const rowByteLength = componentCount * componentBytes;
  validateAccessorDescriptor(accessorIndex, accessor, rowByteLength);
  const output = Array.from({ length: accessor.count }, () => new Array<number>(componentCount).fill(0));

  if (accessor.bufferView !== undefined) {
    const { view, buffer } = getBufferView(json, buffers, accessor.bufferView);
    const dataView = dataViewForBuffer(buffer, accessorCache);
    const stride = view.byteStride ?? rowByteLength;
    if (stride < rowByteLength) {
      throw new Error(`glTF accessor ${accessorIndex} byteStride ${stride} is smaller than element size ${rowByteLength}`);
    }
    const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    validateAccessorBounds(accessorIndex, buffer, view, offset, accessor.count, stride, rowByteLength);

    for (let item = 0; item < accessor.count; item += 1) {
      const baseOffset = offset + item * stride;
      for (let component = 0; component < componentCount; component += 1) {
        output[item]![component] = readComponent(dataView, baseOffset + component * componentBytes, accessor.componentType, accessor.normalized ?? false);
      }
    }
  }

  if (accessor.sparse) {
    applySparseAccessor(json, buffers, accessorIndex, accessor, output, componentCount, componentBytes, accessorCache);
  }

  if (accessorCache) {
    recordAccessorRead(accessorCache, accessorIndex, accessor, componentCount, output.length, nowMs() - startedAt);
    accessorCache.rowsByAccessor.set(accessorIndex, output);
  }
  return output;
}

function dataViewForBuffer(buffer: ArrayBuffer, accessorCache?: GLTFAccessorReadCache): DataView {
  if (!accessorCache) return new DataView(buffer);
  const existing = accessorCache.dataViews.get(buffer);
  if (existing) return existing;
  const view = new DataView(buffer);
  accessorCache.dataViews.set(buffer, view);
  accessorCache.profile.dataViewCacheEntries = accessorCache.dataViews.size;
  return view;
}

function recordAccessorRead(
  accessorCache: GLTFAccessorReadCache,
  accessorIndex: number,
  accessor: GLTFAccessor,
  componentCount: number,
  rowCount: number,
  elapsedMs: number
): void {
  const profile = accessorCache.profile;
  const byteLength = rowCount * componentCount * componentByteSize(accessor.componentType);
  profile.uniqueAccessorReadCount++;
  profile.accessorRowsRead += rowCount;
  profile.accessorValuesRead += rowCount * componentCount;
  profile.accessorReadMs += elapsedMs;
  profile.largestAccessors.push({
    accessorIndex,
    count: accessor.count,
    type: accessor.type,
    componentType: accessor.componentType,
    componentCount,
    byteLength,
    ...(accessor.bufferView !== undefined ? { bufferView: accessor.bufferView } : {})
  });
  profile.largestAccessors.sort((left, right) => right.byteLength - left.byteLength);
  if (profile.largestAccessors.length > 8) {
    profile.largestAccessors.length = 8;
  }
}

function validateAccessorShape(accessorIndex: number, accessor: GLTFAccessor): void {
  if (!isAccessorType(accessor.type)) {
    throw new Error(`glTF accessor ${accessorIndex} type ${String(accessor.type)} is unsupported`);
  }
  if (!isAccessorComponentType(accessor.componentType)) {
    throw new Error(`glTF accessor ${accessorIndex} componentType ${String(accessor.componentType)} is unsupported`);
  }
  if (accessor.bufferView !== undefined && (!Number.isInteger(accessor.bufferView) || accessor.bufferView < 0)) {
    throw new Error(`glTF accessor ${accessorIndex} bufferView must be a non-negative integer`);
  }
  if (accessor.sparse) {
    validateSparseAccessorShape(accessorIndex, accessor.sparse);
  }
}

function validateAccessorDescriptor(accessorIndex: number, accessor: GLTFAccessor, rowByteLength: number): void {
  if (!Number.isInteger(accessor.count) || accessor.count < 0) {
    throw new Error(`glTF accessor ${accessorIndex} count must be a non-negative integer`);
  }
  if (accessor.byteOffset !== undefined && (!Number.isInteger(accessor.byteOffset) || accessor.byteOffset < 0)) {
    throw new Error(`glTF accessor ${accessorIndex} byteOffset must be a non-negative integer`);
  }
  if (accessor.sparse) {
    if (!Number.isInteger(accessor.sparse.count) || accessor.sparse.count < 0) {
      throw new Error(`glTF accessor ${accessorIndex} sparse count must be a non-negative integer`);
    }
    if (accessor.sparse.count > accessor.count) {
      throw new Error(`glTF accessor ${accessorIndex} sparse count exceeds accessor count`);
    }
    if (accessor.sparse.indices.byteOffset !== undefined && (!Number.isInteger(accessor.sparse.indices.byteOffset) || accessor.sparse.indices.byteOffset < 0)) {
      throw new Error(`glTF accessor ${accessorIndex} sparse indices byteOffset must be a non-negative integer`);
    }
    if (accessor.sparse.values.byteOffset !== undefined && (!Number.isInteger(accessor.sparse.values.byteOffset) || accessor.sparse.values.byteOffset < 0)) {
      throw new Error(`glTF accessor ${accessorIndex} sparse values byteOffset must be a non-negative integer`);
    }
  }
  if (rowByteLength <= 0) {
    throw new Error(`glTF accessor ${accessorIndex} has invalid element size`);
  }
}

function validateSparseAccessorShape(accessorIndex: number, sparse: GLTFSparseAccessor): void {
  const record = sparse as unknown as Record<string, unknown>;
  if (!isObjectRecord(record.indices)) {
    throw new Error(`glTF accessor ${accessorIndex} sparse indices must be an object`);
  }
  if (!isObjectRecord(record.values)) {
    throw new Error(`glTF accessor ${accessorIndex} sparse values must be an object`);
  }
  if (!isSparseIndexComponentType(sparse.indices.componentType)) {
    throw new Error(`glTF accessor ${accessorIndex} sparse indices componentType ${String(sparse.indices.componentType)} is unsupported`);
  }
  if (!Number.isInteger(sparse.indices.bufferView) || sparse.indices.bufferView < 0) {
    throw new Error(`glTF accessor ${accessorIndex} sparse indices bufferView must be a non-negative integer`);
  }
  if (!Number.isInteger(sparse.values.bufferView) || sparse.values.bufferView < 0) {
    throw new Error(`glTF accessor ${accessorIndex} sparse values bufferView must be a non-negative integer`);
  }
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function applySparseAccessor(
  json: GLTFJson,
  buffers: readonly ArrayBuffer[],
  accessorIndex: number,
  accessor: GLTFAccessor,
  output: number[][],
  componentCount: number,
  componentBytes: number,
  accessorCache?: GLTFAccessorReadCache
): void {
  const sparse = accessor.sparse;
  if (!sparse || sparse.count === 0) {
    return;
  }
  const { view: indexView, buffer: indexBuffer } = getBufferView(json, buffers, sparse.indices.bufferView);
  const indexDataView = dataViewForBuffer(indexBuffer, accessorCache);
  const indexComponentBytes = componentByteSize(sparse.indices.componentType);
  const indexStart = (indexView.byteOffset ?? 0) + (sparse.indices.byteOffset ?? 0);
  validateRawRange(`glTF accessor ${accessorIndex} sparse indices`, indexBuffer, indexView, indexStart, sparse.count * indexComponentBytes);

  const { view: valueView, buffer: valueBuffer } = getBufferView(json, buffers, sparse.values.bufferView);
  const valueDataView = dataViewForBuffer(valueBuffer, accessorCache);
  const valueStart = (valueView.byteOffset ?? 0) + (sparse.values.byteOffset ?? 0);
  const rowByteLength = componentCount * componentBytes;
  validateRawRange(`glTF accessor ${accessorIndex} sparse values`, valueBuffer, valueView, valueStart, sparse.count * rowByteLength);

  let previousIndex = -1;
  for (let item = 0; item < sparse.count; item += 1) {
    const targetIndex = readComponent(indexDataView, indexStart + item * indexComponentBytes, sparse.indices.componentType, false);
    if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= accessor.count) {
      throw new Error(`glTF accessor ${accessorIndex} sparse index ${targetIndex} is out of range`);
    }
    if (targetIndex <= previousIndex) {
      throw new Error(`glTF accessor ${accessorIndex} sparse indices must be strictly increasing (received ${targetIndex} after ${previousIndex})`);
    }
    previousIndex = targetIndex;
    const valueOffset = valueStart + item * rowByteLength;
    for (let component = 0; component < componentCount; component += 1) {
      output[targetIndex]![component] = readComponent(valueDataView, valueOffset + component * componentBytes, accessor.componentType, accessor.normalized ?? false);
    }
  }
}

function getBufferView(json: GLTFJson, buffers: readonly ArrayBuffer[], bufferViewIndex: number): { readonly view: GLTFBufferView; readonly buffer: ArrayBuffer } {
  if (!Number.isInteger(bufferViewIndex) || bufferViewIndex < 0) {
    throw new Error(`glTF bufferView ${String(bufferViewIndex)} must be a non-negative integer`);
  }
  const view = json.bufferViews?.[bufferViewIndex];
  if (!view) {
    throw new Error(`Missing glTF bufferView ${bufferViewIndex}`);
  }
  validateBufferViewDescriptor(bufferViewIndex, view);
  const buffer = buffers[view.buffer];
  if (!buffer) {
    throw new Error(`Missing glTF buffer ${view.buffer}`);
  }
  const start = view.byteOffset ?? 0;
  const end = start + view.byteLength;
  if (end > buffer.byteLength) {
    throw new Error(`glTF bufferView ${bufferViewIndex} exceeds buffer ${view.buffer}`);
  }
  return { view, buffer };
}

function validateBufferViewDescriptor(bufferViewIndex: number, view: GLTFBufferView): void {
  if (!Number.isInteger(view.buffer) || view.buffer < 0) {
    throw new Error(`glTF bufferView ${bufferViewIndex} buffer must be a non-negative integer`);
  }
  if (view.byteOffset !== undefined && (!Number.isInteger(view.byteOffset) || view.byteOffset < 0)) {
    throw new Error(`glTF bufferView ${bufferViewIndex} byteOffset must be a non-negative integer`);
  }
  if (!Number.isInteger(view.byteLength) || view.byteLength < 0) {
    throw new Error(`glTF bufferView ${bufferViewIndex} byteLength must be a non-negative integer`);
  }
  if (
    view.byteStride !== undefined &&
    (!Number.isInteger(view.byteStride) || view.byteStride < 4 || view.byteStride > 252 || view.byteStride % 4 !== 0)
  ) {
    throw new Error(`glTF bufferView ${bufferViewIndex} byteStride must be a 4-byte aligned integer between 4 and 252`);
  }
}

function validateAccessorBounds(
  accessorIndex: number,
  buffer: ArrayBuffer,
  view: GLTFBufferView,
  start: number,
  count: number,
  stride: number,
  rowByteLength: number
): void {
  const byteLength = count === 0 ? 0 : (count - 1) * stride + rowByteLength;
  validateRawRange(`glTF accessor ${accessorIndex}`, buffer, view, start, byteLength);
}

function validateRawRange(label: string, buffer: ArrayBuffer, view: GLTFBufferView, start: number, byteLength: number): void {
  if (!Number.isInteger(start) || start < 0 || !Number.isInteger(byteLength) || byteLength < 0) {
    throw new Error(`${label} byte range must be non-negative integers`);
  }
  const viewStart = view.byteOffset ?? 0;
  const viewEnd = viewStart + view.byteLength;
  const end = start + byteLength;
  if (end > viewEnd || end > buffer.byteLength) {
    throw new Error(`${label} exceeds its glTF bufferView`);
  }
}

function readOptionalAccessor(json: GLTFJson, buffers: readonly ArrayBuffer[], accessorIndex: number | undefined, accessorCache?: GLTFAccessorReadCache): number[][] {
  return accessorIndex === undefined ? [] : readAccessor(json, buffers, accessorIndex, accessorCache);
}

function readBufferViewBytes(json: GLTFJson, buffers: readonly ArrayBuffer[], bufferViewIndex: number): ArrayBuffer {
  const { view, buffer } = getBufferView(json, buffers, bufferViewIndex);
  const start = view.byteOffset ?? 0;
  const end = start + view.byteLength;
  return buffer.slice(start, end);
}

function isAccessorType(type: unknown): type is GLTFAccessorType {
  return type === "SCALAR" || type === "VEC2" || type === "VEC3" || type === "VEC4" || type === "MAT4";
}

function isAccessorComponentType(type: unknown): type is GLTFComponentType {
  return type === 5120 || type === 5121 || type === 5122 || type === 5123 || type === 5125 || type === 5126;
}

function isSparseIndexComponentType(type: unknown): type is GLTFSparseIndexComponentType {
  return type === 5121 || type === 5123 || type === 5125;
}

function componentCountForType(type: GLTFAccessorType): number {
  return type === "SCALAR" ? 1 : type === "VEC2" ? 2 : type === "VEC3" ? 3 : type === "VEC4" ? 4 : 16;
}

function componentByteSize(type: GLTFComponentType): number {
  if (type === 5120 || type === 5121) return 1;
  if (type === 5122 || type === 5123) return 2;
  return 4;
}

function readComponent(view: DataView, byteOffset: number, type: GLTFComponentType, normalized: boolean): number {
  if (type === 5120) {
    const value = view.getInt8(byteOffset);
    return normalized ? Math.max(value / 127, -1) : value;
  }
  if (type === 5121) {
    const value = view.getUint8(byteOffset);
    return normalized ? value / 255 : value;
  }
  if (type === 5122) {
    const value = view.getInt16(byteOffset, true);
    return normalized ? Math.max(value / 32767, -1) : value;
  }
  if (type === 5126) return view.getFloat32(byteOffset, true);
  if (type === 5125) return view.getUint32(byteOffset, true);
  const value = view.getUint16(byteOffset, true);
  return normalized ? value / 65535 : value;
}

function resolvePrimitiveMaterialIndex(
  primitive: GLTFPrimitive,
  materials: readonly GLTFMaterialAsset[],
  meshIndex: number,
  primitiveIndex: number
): number | undefined {
  if (primitive.material === undefined) {
    return undefined;
  }
  if (!Number.isInteger(primitive.material) || primitive.material < 0) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} material must be a non-negative integer`);
  }
  if (!materials[primitive.material]) {
    throw new Error(`glTF mesh ${meshIndex} primitive ${primitiveIndex} references missing material ${primitive.material}`);
  }
  return primitive.material;
}

function materialName(material: GLTFMaterialAsset | undefined, index: number | undefined): string {
  return index === undefined ? DEFAULT_GLTF_MATERIAL_NAME : material?.name ?? `material-${index}`;
}

function meshPrimitiveName(mesh: GLTFMesh, meshIndex: number, primitiveIndex: number): string {
  const base = mesh.name ?? `mesh-${meshIndex}`;
  return mesh.primitives.length === 1 ? base : `${base}-primitive-${primitiveIndex}`;
}

/**
 * One distinct name per mesh primitive, indexed `[meshIndex][primitiveIndex]`. A name that occurs once is kept. Among
 * meshes that would produce the same name, the first keeps it and each later mesh is suffixed with `#<meshIndex>`,
 * the rule `uniqueMaterialNames` applies to materials. A suffixed name never takes a name another mesh authored.
 */
function uniqueMeshPrimitiveNames(meshes: readonly GLTFMesh[]): readonly (readonly string[])[] {
  const primitiveCount = (mesh: GLTFMesh): number => (Array.isArray(mesh?.primitives) ? mesh.primitives.length : 0);
  const namesFor = (base: string, count: number): string[] =>
    Array.from({ length: count }, (_, primitiveIndex) => (count === 1 ? base : `${base}-primitive-${primitiveIndex}`));
  const authored = meshes.map((mesh, meshIndex) => namesFor(mesh?.name ?? `mesh-${meshIndex}`, primitiveCount(mesh)));
  const occurrences = new Map<string, number>();
  for (const names of authored) for (const name of names) occurrences.set(name, (occurrences.get(name) ?? 0) + 1);
  const claimed = new Set<string>();
  return authored.map((names, meshIndex) => {
    const mesh = meshes[meshIndex]!;
    // Free: not yet claimed by an earlier mesh, and either this mesh's own authored name or authored by nobody.
    const free = (candidates: readonly string[], own: boolean): boolean =>
      candidates.every((name) => !claimed.has(name) && (own ? true : !occurrences.has(name)));
    let chosen = names;
    if (!free(names, true)) {
      const base = mesh?.name ?? `mesh-${meshIndex}`;
      chosen = namesFor(`${base}#${meshIndex}`, names.length);
      for (let attempt = 1; !free(chosen, false); attempt += 1) chosen = namesFor(`${base}#${meshIndex}-${attempt}`, names.length);
    }
    for (const name of chosen) claimed.add(name);
    return chosen;
  });
}

function resolveNodeTransform(
  node: GLTFNode,
  nodeIndex: number
): { readonly translation: Vec3; readonly rotation: Quat; readonly scale: Vec3 } {
  if (node.matrix !== undefined) {
    if (node.translation !== undefined || node.rotation !== undefined || node.scale !== undefined) {
      throw new Error(`glTF node ${nodeIndex} cannot combine matrix with translation, rotation, or scale`);
    }
    const decomposed = decomposeMat4(resolveNodeMatrix(node.matrix, nodeIndex));
    return {
      translation: decomposed.position,
      rotation: decomposed.rotation,
      scale: decomposed.scale
    };
  }
  return {
    translation: resolveVec3(node.translation, [0, 0, 0], `node ${nodeIndex} translation`),
    rotation: resolveQuat(node.rotation, [0, 0, 0, 1], `node ${nodeIndex} rotation`),
    scale: resolveVec3(node.scale, [1, 1, 1], `node ${nodeIndex} scale`)
  };
}

function resolveNodeMatrix(matrix: readonly number[], nodeIndex: number): SceneMat4 {
  if (matrix.length !== 16 || matrix.some((value) => !Number.isFinite(value))) {
    throw new RangeError(`glTF node ${nodeIndex} matrix must contain 16 finite values`);
  }
  return [
    matrix[0]!, matrix[1]!, matrix[2]!, matrix[3]!,
    matrix[4]!, matrix[5]!, matrix[6]!, matrix[7]!,
    matrix[8]!, matrix[9]!, matrix[10]!, matrix[11]!,
    matrix[12]!, matrix[13]!, matrix[14]!, matrix[15]!
  ];
}

function resolveVec3(value: readonly number[] | undefined, fallback: Vec3, label: string): Vec3 {
  const resolved = value ?? fallback;
  if (resolved.length !== 3 || resolved.some((component) => !Number.isFinite(component))) {
    throw new RangeError(`glTF ${label} must contain three finite values`);
  }
  return [resolved[0]!, resolved[1]!, resolved[2]!];
}

function resolveQuat(value: readonly number[] | undefined, fallback: Quat, label: string): Quat {
  const resolved = value ?? fallback;
  if (resolved.length !== 4 || resolved.some((component) => !Number.isFinite(component))) {
    throw new RangeError(`glTF ${label} must contain four finite values`);
  }
  return [resolved[0]!, resolved[1]!, resolved[2]!, resolved[3]!];
}

function createScene(
  json: GLTFJson,
  meshes: readonly GLTFMeshAsset[],
  cameras: readonly GLTFCameraAsset[],
  lights: readonly GLTFLightAsset[],
  skins: readonly GLTFSkinAsset[],
  nodeInstanceTransforms: ReadonlyMap<number, Float32Array>,
  nodeInstanceColors: ReadonlyMap<number, Float32Array>,
  nodeStreams: ReadonlyMap<number, InstanceStreams>,
  materialVariants: readonly GLTFMaterialVariantAsset[],
  gltfAssetId: string,
  options: GLTFSceneCreateOptions = {}
): Scene {
  const sceneIndex = resolveSelectedSceneIndex(json, options);
  validateSceneGraph(json, sceneIndex);
  validateSceneMaterialVariant(materialVariants, options.materialVariant);
  const materialKeyForRenderable = createRuntimeMaterialKeyResolver(json, sceneIndex, meshes, skins, nodeInstanceTransforms, options.materialVariant);
  const nodeWorldMatrices = computeGLTFNodeWorldMatrices(json);
  const nodeNameForIndex = createGLTFNodeNameResolver(json);
  const scene = new Scene();
  // The scene container is not an authored node. A glTF bone named "root" must
  // never also animate this container (which would apply root motion twice).
  const authoredNames = new Set((json.nodes ?? []).map((_node, index) => nodeNameForIndex(index)));
  let containerName = scene.root.name;
  while (authoredNames.has(containerName)) containerName = `_${containerName}`;
  scene.root.name = containerName;
  scene.root.userData.gltfSceneContainer = true;
  // Static assets with neither skins nor animations need no runtime binding
  // provenance; leave their existing scene metadata unchanged.
  if (skins.length > 0 || (json.animations?.length ?? 0) > 0) {
    scene.root.userData.gltfAssetId = gltfAssetId;
  }
  const nodes = new Map<number, SceneNode>();
  const createNode = (index: number): SceneNode => {
    const source = json.nodes?.[index];
    if (!source) {
      throw new Error(`Missing glTF node ${index}`);
    }

    const existing = nodes.get(index);
    if (existing) {
      return existing;
    }

    const node = createSceneNodeForGLTFNode(scene, source, index, nodeNameForIndex(index), cameras, lights);
    if (source.matrix !== undefined) {
      // A glTF matrix can contain reflection or shear that cannot survive a TRS
      // decompose/recompose round trip. Preserve the authored matrix exactly;
      // current Three.js does the same. The glTF spec requires animated nodes to
      // use TRS properties, so matrix-backed nodes do not need auto recomposition.
      node.transform.setLocalMatrix(resolveNodeMatrix(source.matrix, index), { decompose: true, matrixAutoUpdate: false });
    } else {
      const transform = resolveNodeTransform(source, index);
      node.transform.setPosition(transform.translation[0], transform.translation[1], transform.translation[2]);
      node.transform.setRotation(transform.rotation[0], transform.rotation[1], transform.rotation[2], transform.rotation[3]);
      node.transform.setScale(transform.scale[0], transform.scale[1], transform.scale[2]);
    }
    if (source.mesh !== undefined && !json.meshes?.[source.mesh]?.primitives.every(p => p.extensions?.KHR_gaussian_splatting !== undefined)) {
      attachMeshPrimitives(scene, node, source.mesh, index, gltfAssetId, meshes, skins, source.skin, nodeWorldMatrices.get(index), nodeInstanceTransforms.get(index), materialKeyForRenderable, source.weights, nodeInstanceColors.get(index), nodeStreams.get(index));
    }
    nodes.set(index, node);
    for (const childIndex of source.children ?? []) {
      node.addChild(createNode(childIndex));
    }
    return node;
  };

  const sceneDefinition = json.scenes?.[sceneIndex];
  for (const nodeIndex of sceneDefinition?.nodes ?? []) {
    scene.root.addChild(createNode(nodeIndex));
  }
  return scene;
}

/**
 * PRD-05 §6.3.6 — zip `node.extensions.MSFT_lod.ids` with
 * `node.extras.MSFT_screencoverage` into `node.lods`. Ids must be valid node
 * indices; a malformed extension is a load error only when it is required
 * (MSFT_lod never is — readers that ignore it render LOD0, so malformed
 * entries are dropped, mirroring three.js behaviour for unknown nodes).
 */
function resolveMsftLods(json: GLTFJson): void {
  const nodes = json.nodes;
  if (!nodes) return;
  for (const [index, node] of nodes.entries()) {
    const ext = node.extensions?.MSFT_lod;
    if (!ext) continue;
    const ids = ext.ids;
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new Error(`glTF node ${index} MSFT_lod must list at least one lod id`);
    }
    for (const id of ids) {
      if (!Number.isInteger(id) || id < 0 || id >= nodes.length) {
        throw new Error(`glTF node ${index} MSFT_lod id ${id} is not a node index`);
      }
    }
    const coverage = Array.isArray(node.extras?.MSFT_screencoverage)
      ? (node.extras.MSFT_screencoverage as readonly unknown[]).filter((v): v is number => typeof v === "number")
      : undefined;
    (node as { lods?: GLTFNode["lods"] }).lods = ids.map((nodeIndex, i) => ({
      nodeIndex,
      ...(nodes[nodeIndex]?.mesh !== undefined ? { meshIndex: nodes[nodeIndex].mesh as number } : {}),
      ...(coverage?.[i + 1] !== undefined ? { screenCoverage: coverage[i + 1] as number } : {})
    }));
  }
}

function resolveSelectedSceneIndex(json: GLTFJson, options: GLTFSceneCreateOptions): number {
  if (options.sceneIndex !== undefined && options.sceneName !== undefined) {
    throw new Error("glTF scene selection cannot specify both sceneIndex and sceneName");
  }
  if (options.sceneName !== undefined) {
    const sceneIndex = (json.scenes ?? []).findIndex((scene, index) => (scene.name ?? `scene-${index}`) === options.sceneName);
    if (sceneIndex < 0) {
      throw new Error(`glTF scene named ${options.sceneName} is not defined`);
    }
    return sceneIndex;
  }
  if (options.sceneIndex !== undefined) {
    if (!Number.isInteger(options.sceneIndex) || options.sceneIndex < 0 || !json.scenes?.[options.sceneIndex]) {
      throw new Error(`glTF scene ${options.sceneIndex} is missing`);
    }
    return options.sceneIndex;
  }
  return resolveDefaultSceneIndex(json);
}

function validateSceneMaterialVariant(
  materialVariants: readonly GLTFMaterialVariantAsset[],
  selectedVariant: string | undefined
): void {
  if (selectedVariant === undefined) return;
  if (!materialVariants.some((variant) => variant.name === selectedVariant)) {
    throw new Error(`glTF material variant ${selectedVariant} is not defined`);
  }
}

function validateSceneGraph(json: GLTFJson, sceneIndex = resolveDefaultSceneIndex(json)): void {
  const nodeDefinitions = json.nodes ?? [];
  if (json.scenes && (!Number.isInteger(sceneIndex) || sceneIndex < 0 || !json.scenes[sceneIndex])) throw new Error(`glTF scene ${sceneIndex} is missing`);

  const parentByNode = new Map<number, number>();
  for (const [nodeIndex, node] of nodeDefinitions.entries()) {
    for (const childIndex of node.children ?? []) {
      if (!Number.isInteger(childIndex) || childIndex < 0 || !nodeDefinitions[childIndex]) {
        throw new Error(`glTF node ${nodeIndex} references missing child node ${childIndex}`);
      }
      const existingParent = parentByNode.get(childIndex);
      if (existingParent !== undefined) {
        throw new Error(`glTF node ${childIndex} has multiple parents: ${existingParent} and ${nodeIndex}`);
      }
      parentByNode.set(childIndex, nodeIndex);
    }
  }

  const visiting = new Set<number>();
  const visited = new Set<number>();
  const visit = (nodeIndex: number): void => {
    if (visiting.has(nodeIndex)) {
      throw new Error(`glTF node graph contains a cycle at node ${nodeIndex}`);
    }
    if (visited.has(nodeIndex)) {
      return;
    }
    visiting.add(nodeIndex);
    for (const childIndex of nodeDefinitions[nodeIndex]?.children ?? []) {
      visit(childIndex);
    }
    visiting.delete(nodeIndex);
    visited.add(nodeIndex);
  };
  for (let nodeIndex = 0; nodeIndex < nodeDefinitions.length; nodeIndex += 1) {
    visit(nodeIndex);
  }

  const sceneRoots = json.scenes?.[sceneIndex]?.nodes ?? [];
  const sceneReachable = new Set<number>();
  const markReachable = (nodeIndex: number): void => {
    if (sceneReachable.has(nodeIndex) || !nodeDefinitions[nodeIndex]) return;
    sceneReachable.add(nodeIndex);
    for (const childIndex of nodeDefinitions[nodeIndex]?.children ?? []) {
      markReachable(childIndex);
    }
  };
  for (const rootNodeIndex of sceneRoots) {
    if (Number.isInteger(rootNodeIndex) && rootNodeIndex >= 0) {
      markReachable(rootNodeIndex);
    }
  }

  for (const [rootListIndex, rootNodeIndex] of sceneRoots.entries()) {
    if (!Number.isInteger(rootNodeIndex) || rootNodeIndex < 0 || !nodeDefinitions[rootNodeIndex]) {
      throw new Error(`glTF scene ${sceneIndex} root ${rootListIndex} references missing node ${rootNodeIndex}`);
    }
    const parentIndex = parentByNode.get(rootNodeIndex);
    if (parentIndex !== undefined && sceneReachable.has(parentIndex)) {
      throw new Error(`glTF scene ${sceneIndex} root ${rootNodeIndex} is also a child node`);
    }
  }
}

function attachMeshPrimitives(
  scene: Scene,
  node: SceneNode,
  meshIndex: number,
  nodeIndex: number,
  gltfAssetId: string,
  meshes: readonly GLTFMeshAsset[],
  skins: readonly GLTFSkinAsset[],
  nodeSkinIndex?: number,
  nodeWorldMatrix?: Mat4,
  instanceTransforms?: Float32Array,
  materialKeyForRenderable?: (mesh: GLTFMeshAsset, contract: GLTFRuntimeMaterialContract) => string,
  nodeWeights?: readonly number[],
  instanceColors?: Float32Array,
  instanceStreams?: InstanceStreams
): void {
  if (!Number.isInteger(meshIndex) || meshIndex < 0) {
    throw new RangeError(`glTF node ${nodeIndex} mesh must be a non-negative integer`);
  }
  const primitives = meshes.filter((mesh) => mesh.sourceMeshIndex === meshIndex);
  if (primitives.length === 0) {
    throw new Error(`glTF node ${nodeIndex} references missing mesh ${meshIndex}`);
  }
  if (nodeWeights !== undefined &&
      (!Array.isArray(nodeWeights) || nodeWeights.some((weight) => !Number.isFinite(weight)) ||
       primitives.some((mesh) => nodeWeights.length !== mesh.morphTargets.length))) {
    throw new Error(`glTF node ${nodeIndex} weights must contain one finite number per morph target`);
  }
  const retainSkinBinding = (target: SceneNode, mesh: GLTFMeshAsset): void => {
    if (nodeSkinIndex === undefined) return;
    // Each renderable gets its own JSON-safe record, including synthetic
    // primitive children that intentionally have no authored gltfNodeIndex.
    // The enclosing gltfSceneContainer is the actor identity, so clones and
    // separately created scenes cannot share palette ownership.
    const binding: GLTFSkinBindingProvenance = {
      assetId: gltfAssetId,
      nodeIndex,
      meshIndex,
      primitiveIndex: mesh.primitiveIndex,
      skinIndex: nodeSkinIndex
    };
    target.userData.gltfSkinBinding = binding;
  };
  if (primitives.length === 1) {
    const mesh = primitives[0]!;
    const skinning = skinningForMesh(mesh, skins, nodeSkinIndex, nodeWorldMatrix);
    scene.addRenderable(node, new Renderable({
      geometry: mesh.name,
      material: materialKeyForRenderable?.(mesh, runtimeMaterialContract(skinning, instanceTransforms)) ?? mesh.material,
      ...(skinning ? { skinning } : {}),
      morphWeights: nodeWeights ?? mesh.morphWeights,
      ...(instanceTransforms ? { instanceTransforms } : {}),
      ...(instanceStreams ? { instanceStreams } : {}),
      ...(instanceColors ? { instanceColors } : {})
    }));
    retainSkinBinding(node, mesh);
    return;
  }
  for (const mesh of primitives) {
    const skinning = skinningForMesh(mesh, skins, nodeSkinIndex, nodeWorldMatrix);
    // The node keeps the authored name a developer addresses; only the geometry key below is made distinct.
    const primitiveNode = scene.createNode(mesh.authoredName ?? mesh.name);
    primitiveNode.transform.setPosition(0, 0, 0);
    primitiveNode.transform.setRotation(0, 0, 0, 1);
    primitiveNode.transform.setScale(1, 1, 1);
    scene.addRenderable(primitiveNode, new Renderable({
      geometry: mesh.name,
      material: materialKeyForRenderable?.(mesh, runtimeMaterialContract(skinning, instanceTransforms)) ?? mesh.material,
      ...(skinning ? { skinning } : {}),
      morphWeights: nodeWeights ?? mesh.morphWeights,
      ...(instanceTransforms ? { instanceTransforms } : {}),
      ...(instanceStreams ? { instanceStreams } : {}),
      ...(instanceColors ? { instanceColors } : {})
    }));
    retainSkinBinding(primitiveNode, mesh);
    node.addChild(primitiveNode);
  }
}

function skinningForMesh(mesh: GLTFMeshAsset, skins: readonly GLTFSkinAsset[], nodeSkinIndex?: number, nodeWorldMatrix?: Mat4): Renderable["skinning"] {
  const skinIndex = nodeSkinIndex;
  if (skinIndex === undefined) return undefined;
  if (mesh.joints.length === 0 || mesh.weights.length === 0) {
    throw new Error(`glTF mesh ${mesh.name} references skin ${skinIndex} but is missing JOINTS_0 or WEIGHTS_0 attributes`);
  }
  const skin = skins[skinIndex];
  if (!skin) {
    throw new Error(`glTF mesh ${mesh.name} references missing skin ${skinIndex}`);
  }
  if (skin.joints.length > MAX_RENDERABLE_SKIN_JOINTS) {
    return undefined;
  }
  const extra = mesh.weights1?.length ? { extraInfluences: true } : {};
  if (!nodeWorldMatrix) {
    return skin.skinningPalette && { ...skin.skinningPalette, ...extra };
  }
  const inverseMeshWorld = invertLoaderMat4(nodeWorldMatrix);
  const matrices = new Float32Array(skin.jointBindMatrices.length * 16);
  for (let index = 0; index < skin.jointBindMatrices.length; index += 1) {
    matrices.set(multiplyLoaderMat4(inverseMeshWorld, skin.jointBindMatrices[index]!), index * 16);
  }
  return { jointCount: skin.jointBindMatrices.length, matrices, ...extra };
}

function composeLoaderMat4(translation: Vec3, rotation: Quat, scale: Vec3): Mat4 {
  return composeMat4(
    [...translation] as SceneVec3,
    [...rotation] as SceneQuat,
    [...scale] as SceneVec3
  ) as unknown as Mat4;
}

function multiplyLoaderMat4(left: Mat4, right: Mat4): Mat4 {
  return multiplyMat4([...left] as SceneMat4, [...right] as SceneMat4) as unknown as Mat4;
}

function invertLoaderMat4(matrix: Mat4): Mat4 {
  return invertMat4([...matrix] as SceneMat4) as unknown as Mat4;
}

export function gltfRuntimeMaterialKey(material: string, contract: GLTFRuntimeMaterialContract, qualifyBase = false): string {
  const signature = runtimeMaterialSignature(contract);
  return signature === "base" && !qualifyBase ? material : `${material}${RUNTIME_MATERIAL_KEY_MARKER}${signature}`;
}

/**
 * PRD-15 T6.10 (APPLIED BY LANE 15, owner 05): document-level GLB inspection shared by the
 * asset-corpus readiness tools so the GLB header/chunk walk lives in exactly one place.
 * Returns the parsed glTF JSON document plus the header fields the corpus reports.
 */
export interface GLBDocumentInspection {
  readonly json: GLTFJson;
  readonly version: number;
  readonly jsonChunkBytes: number;
  readonly byteLength: number;
}

/**
 * Reads the header and JSON chunk of a binary glTF (GLB version 2) container. It throws when the buffer is
 * shorter than 20 bytes, the magic or version is wrong, the declared length differs from the buffer length,
 * or the chunk layout is malformed. It does not validate the glTF document or return its binary chunk. `url` is only a label.
 *
 * @example
 * import { parseGlbDocument } from "@aura3d/engine/assets";
 *
 * const data = await (await fetch("/models/robot.glb")).arrayBuffer();
 * const { json, version, jsonChunkBytes, byteLength } = parseGlbDocument(data, "/models/robot.glb");
 * console.log(version, jsonChunkBytes, byteLength, json.meshes?.length, json.extensionsUsed);
 */
export function parseGlbDocument(data: ArrayBuffer, url = "memory://glb"): GLBDocumentInspection {
  const document = parseGLB(data, url);
  return { json: document.json, version: document.version, jsonChunkBytes: document.jsonChunkBytes, byteLength: document.byteLength };
}

export function parseGLTFRuntimeMaterialKey(key: string): GLTFRuntimeMaterialKey {
  const markerIndex = key.lastIndexOf(RUNTIME_MATERIAL_KEY_MARKER);
  if (markerIndex < 0) return { material: key, contract: {} };
  const signature = key.slice(markerIndex + RUNTIME_MATERIAL_KEY_MARKER.length);
  const contract = runtimeMaterialContractFromSignature(signature);
  if (!contract) return { material: key, contract: {} };
  return {
    material: key.slice(0, markerIndex),
    contract
  };
}

function createRuntimeMaterialKeyResolver(
  json: GLTFJson,
  sceneIndex: number,
  meshes: readonly GLTFMeshAsset[],
  skins: readonly GLTFSkinAsset[],
  nodeInstanceTransforms: ReadonlyMap<number, Float32Array>,
  materialVariant: string | undefined
): (mesh: GLTFMeshAsset, contract: GLTFRuntimeMaterialContract) => string {
  const signaturesByMaterial = new Map<string, Set<string>>();
  const register = (material: string, contract: GLTFRuntimeMaterialContract): void => {
    const signatures = signaturesByMaterial.get(material) ?? new Set<string>();
    signatures.add(runtimeMaterialSignature(contract));
    signaturesByMaterial.set(material, signatures);
  };
  const visit = (nodeIndex: number): void => {
    const node = json.nodes?.[nodeIndex];
    if (!node) return;
    if (node.mesh !== undefined) {
      const instanceTransforms = nodeInstanceTransforms.get(nodeIndex);
      for (const mesh of meshes.filter((entry) => entry.sourceMeshIndex === node.mesh)) {
        const skinning = skinningForMesh(mesh, skins, node.skin);
        register(materialForVariant(mesh, materialVariant), runtimeMaterialContract(skinning, instanceTransforms));
      }
    }
    for (const childIndex of node.children ?? []) visit(childIndex);
  };
  for (const nodeIndex of json.scenes?.[sceneIndex]?.nodes ?? []) visit(nodeIndex);
  return (mesh, contract) => {
    const material = materialForVariant(mesh, materialVariant);
    const signatures = signaturesByMaterial.get(material);
    return signatures && signatures.size > 1 ? gltfRuntimeMaterialKey(material, contract) : material;
  };
}

function runtimeMaterialContract(
  skinning: Renderable["skinning"],
  instanceTransforms: Float32Array | undefined
): GLTFRuntimeMaterialContract {
  return {
    ...(skinning ? { skinned: true } : {}),
    ...(skinning?.extraInfluences ? { extraInfluences: true } : {}),
    ...(instanceTransforms ? { instanced: true } : {})
  };
}

function runtimeMaterialSignature(contract: GLTFRuntimeMaterialContract): string {
  if (contract.skinned && contract.extraInfluences) return contract.instanced ? "skinned8+instanced" : "skinned8";
  if (contract.skinned && contract.instanced) return "skinned+instanced";
  if (contract.skinned) return "skinned";
  if (contract.instanced) return "instanced";
  return "base";
}

function runtimeMaterialContractFromSignature(signature: string): GLTFRuntimeMaterialContract | undefined {
  if (signature === "skinned8+instanced") return { skinned: true, extraInfluences: true, instanced: true };
  if (signature === "skinned8") return { skinned: true, extraInfluences: true };
  if (signature === "skinned+instanced") return { skinned: true, instanced: true };
  if (signature === "skinned") return { skinned: true };
  if (signature === "instanced") return { instanced: true };
  if (signature === "base") return {};
  return undefined;
}

function materialForVariant(mesh: GLTFMeshAsset, materialVariant: string | undefined): string {
  if (materialVariant === undefined) return mesh.material;
  return mesh.materialVariants.find((mapping) => mapping.variant === materialVariant)?.material ?? mesh.material;
}

function createSceneNodeForGLTFNode(
  scene: Scene,
  source: GLTFNode,
  nodeIndex: number,
  nodeName: string,
  cameras: readonly GLTFCameraAsset[],
  lights: readonly GLTFLightAsset[]
): SceneNode {
  if (source.camera !== undefined && source.extensions?.KHR_lights_punctual?.light !== undefined) {
    throw new Error(`glTF node ${nodeIndex} cannot combine camera and KHR_lights_punctual light`);
  }
  let node: SceneNode;
  if (source.camera !== undefined) {
    node = createCameraNodeForGLTFNode(scene, source, nodeIndex, nodeName, cameras);
    node.userData.gltfCameraIndex = source.camera;
    applyGLTFNodeMetadata(node, source, nodeIndex);
    return node;
  }
  const lightIndex = source.extensions?.KHR_lights_punctual?.light;
  if (lightIndex === undefined) {
    node = scene.createNode(nodeName);
    applyGLTFNodeMetadata(node, source, nodeIndex);
    return node;
  }
  if (!Number.isInteger(lightIndex) || lightIndex < 0) {
    throw new RangeError(`glTF node ${nodeIndex} KHR_lights_punctual.light must be a non-negative integer`);
  }
  const light = lights[lightIndex];
  if (!light) {
    throw new Error(`glTF node ${nodeIndex} references missing punctual light ${lightIndex}`);
  }
  const lightNode = light.rectArea ? scene.createLight("rect-area", nodeName) : scene.createLight(light.type, nodeName);
  registerGLTFLightSceneInstance(lightNode, lights, lightIndex, punctualLightPointerName(light.name, lightIndex));
  lightNode.userData.gltfLightIndex = lightIndex;
  lightNode.color = [...light.color];
  lightNode.intensity = light.intensity;
  if (light.authoredRange !== undefined) lightNode.userData.gltfLightRange = light.authoredRange;
  if (lightNode instanceof RectAreaLight && light.rectArea) {
    lightNode.width = light.rectArea.width;
    lightNode.height = light.rectArea.height;
    lightNode.twoSided = light.rectArea.twoSided;
    lightNode.range = light.range ?? 10;
  } else if (lightNode instanceof PointLight) {
    lightNode.range = light.range ?? 10;
  } else if (lightNode instanceof SpotLight) {
    lightNode.range = light.range ?? 10;
    lightNode.angle = light.spot?.outerConeAngle ?? Math.PI / 4;
    lightNode.penumbra = spotPenumbra(light.spot?.innerConeAngle ?? 0, lightNode.angle);
  }
  applyGLTFNodeMetadata(lightNode, source, nodeIndex);
  return lightNode;
}

function applyGLTFNodeMetadata(node: SceneNode, source: GLTFNode, nodeIndex: number): void {
  node.userData.gltfNodeIndex = nodeIndex;
  if (source.lods?.length) node.userData.gltfLods = source.lods;
  if (!source.extras) return;
  node.userData.gltfExtras = { ...source.extras };
  for (const [key, value] of Object.entries(source.extras)) {
    if (key.startsWith("a3d_")) node.userData[key] = value;
  }
}

function createCameraNodeForGLTFNode(
  scene: Scene,
  source: GLTFNode,
  nodeIndex: number,
  nodeName: string,
  cameras: readonly GLTFCameraAsset[]
): SceneNode {
  const cameraIndex = source.camera;
  if (!Number.isInteger(cameraIndex) || cameraIndex === undefined || cameraIndex < 0) {
    throw new RangeError(`glTF node ${nodeIndex} camera must be a non-negative integer`);
  }
  const camera = cameras[cameraIndex];
  if (!camera) {
    throw new Error(`glTF node ${nodeIndex} references missing camera ${cameraIndex}`);
  }
  if (camera.type === "perspective") {
    const perspective = camera.perspective!;
    return scene.createPerspectiveCamera({
      name: nodeName,
      fovYRadians: perspective.yfov,
      aspect: perspective.aspectRatio,
      near: perspective.znear,
      far: perspective.zfar
    });
  }
  const orthographic = camera.orthographic!;
  return scene.createOrthographicCamera({
    name: nodeName,
    left: -orthographic.xmag,
    right: orthographic.xmag,
    bottom: -orthographic.ymag,
    top: orthographic.ymag,
    near: orthographic.znear,
    far: orthographic.zfar
  });
}

function spotPenumbra(innerConeAngle: number, outerConeAngle: number): number {
  if (outerConeAngle <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - innerConeAngle / outerConeAngle));
}

function createGLTFNodeNameResolver(json: GLTFJson): (nodeIndex: number) => string {
  const bases = (json.nodes ?? []).map((node, index) => typeof node.name === "string" && node.name.trim().length > 0 ? node.name : `node-${index}`);
  const seen = new Map<string, number>();
  const reserved = new Set(bases);
  const assigned = new Set<string>();
  const names = bases.map((base) => {
    let count = seen.get(base) ?? 0;
    let name = base;
    if (assigned.has(name)) {
      do { count += 1; name = `${base}_${count}`; } while (reserved.has(name) || assigned.has(name));
    }
    seen.set(base, count);
    assigned.add(name);
    return name;
  });
  return (nodeIndex) => {
    const name = names[nodeIndex];
    if (name === undefined) {
      throw new Error(`glTF node ${nodeIndex} is missing`);
    }
    return name;
  };
}

function findSkinForMesh(json: GLTFJson, meshIndex: number): number | undefined {
  const nodeIndex = (json.nodes ?? []).findIndex((node) => node.mesh === meshIndex && node.skin !== undefined);
  if (nodeIndex < 0) return undefined;
  return json.nodes?.[nodeIndex]?.skin;
}

function parentIndexByNode(json: GLTFJson): Map<number, number> {
  const parents = new Map<number, number>();
  for (const [parentIndex, node] of (json.nodes ?? []).entries()) {
    for (const childIndex of node.children ?? []) {
      parents.set(childIndex, parentIndex);
    }
  }
  return parents;
}

function orderSkinJoints(json: GLTFJson, joints: readonly number[]): number[] {
  const jointSet = new Set(joints);
  const ordered: number[] = [];
  const visited = new Set<number>();
  const parents = parentIndexByNode(json);
  const visit = (joint: number): void => {
    if (visited.has(joint)) return;
    const parent = parents.get(joint);
    if (parent !== undefined && jointSet.has(parent)) visit(parent);
    if (!json.nodes?.[joint]) {
      throw new Error(`glTF skin references missing joint node ${joint}`);
    }
    visited.add(joint);
    ordered.push(joint);
  };
  for (const joint of joints) visit(joint);
  return ordered;
}

function valueTypeForAnimationPath(path: GLTFAnimationChannel["target"]["path"]): TrackValueType {
  if (path === "rotation") return "quaternion";
  if (path === "translation" || path === "scale") return "vector3";
  return "number-array";
}

function animationValueForPath(path: GLTFAnimationChannel["target"]["path"], row: readonly number[]): number | Vec3 | Quat | readonly number[] {
  if (path === "rotation") return toQuat(row);
  if (path === "translation" || path === "scale") return toVec3(row);
  return [...row];
}

function toVec3(row: readonly number[]): Vec3 {
  return [row[0] ?? 0, row[1] ?? 0, row[2] ?? 0];
}

function toQuat(row: readonly number[]): Quat {
  return [row[0] ?? 0, row[1] ?? 0, row[2] ?? 0, row[3] ?? 1];
}

function toMat4(row: readonly number[]): Mat4 {
  if (row.length !== 16) {
    throw new Error(`glTF MAT4 accessor row has ${row.length} components`);
  }
  return [
    row[0]!, row[1]!, row[2]!, row[3]!,
    row[4]!, row[5]!, row[6]!, row[7]!,
    row[8]!, row[9]!, row[10]!, row[11]!,
    row[12]!, row[13]!, row[14]!, row[15]!
  ];
}

function identityMat4(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function serializeGLTFAsset(
  url: string,
  loaderDiagnostics: GLTFLoaderDiagnostics,
  images: readonly GLTFImageAsset[],
  textures: readonly GLTFTextureAsset[],
  materials: readonly GLTFMaterialAsset[],
  materialVariants: readonly GLTFMaterialVariantAsset[],
  scenes: readonly GLTFSceneAsset[],
  defaultScene: number,
  meshes: readonly GLTFMeshAsset[],
  cameras: readonly GLTFCameraAsset[],
  lights: readonly GLTFLightAsset[],
  skins: readonly GLTFSkinAsset[],
  animations: readonly AnimationClip[]
): SerializedGLTFAsset {
  return {
    url,
    loaderDiagnostics,
    images: images.map((image) => ({
      name: image.name,
      ...(image.uri ? { uri: image.uri } : {}),
      ...(image.mimeType ? { mimeType: image.mimeType } : {}),
      ...(image.data ? { byteLength: image.data.byteLength } : {})
    })),
    textures: textures.map((texture) => ({ ...texture })),
    materials: materials.map((material) => ({ ...material })),
    materialVariants: materialVariants.map((variant) => ({ ...variant })),
    scenes: scenes.map((scene) => ({ name: scene.name, nodeIndices: [...scene.nodeIndices] })),
    defaultScene,
    meshes: meshes.map((mesh) => ({
      ...mesh,
      positions: mesh.positions.map((position) => [...position] as const),
      normals: mesh.normals.map((normal) => [...normal] as const),
      texcoords: mesh.texcoords.map((texcoord) => [...texcoord] as const),
      texcoordSets: mesh.texcoordSets.map((set) => set.map((texcoord) => [...texcoord] as const)),
      tangents: mesh.tangents.map((tangent) => [...tangent] as const),
      colors: mesh.colors.map((color) => [...color] as const),
      joints: mesh.joints.map((joint) => [...joint] as const),
      weights: mesh.weights.map((weight) => [...weight] as const),
      morphTargets: mesh.morphTargets.map((target) => ({
        ...(target.name ? { name: target.name } : {}),
        positions: target.positions.map((position) => [...position] as const),
        normals: target.normals.map((normal) => [...normal] as const),
        tangents: target.tangents.map((tangent) => [...tangent] as const)
      })),
      morphWeights: [...mesh.morphWeights],
      indices: mesh.indices ? [...mesh.indices] : undefined
    })),
    cameras: cameras.map((camera) => ({
      ...camera,
      ...(camera.perspective ? { perspective: { ...camera.perspective } } : {}),
      ...(camera.orthographic ? { orthographic: { ...camera.orthographic } } : {})
    })),
    lights: lights.map((light) => ({
      ...light,
      color: [...light.color] as [number, number, number],
      ...(light.spot ? { spot: { ...light.spot } } : {})
    })),
    skins: skins.map((skin) => ({
      name: skin.name,
      joints: [...skin.joints],
      jointNames: [...skin.jointNames],
      inverseBindMatrices: skin.inverseBindMatrices.map((matrix) => [...matrix] as Mat4),
      ...(skin.skeletonRoot !== undefined ? { skeletonRoot: skin.skeletonRoot } : {}),
      bones: skin.skeleton.bones.map((bone) => ({
        name: bone.name,
        parentIndex: bone.parentIndex,
        translation: [...bone.translation] as Vec3,
        rotation: [...bone.rotation] as Quat,
        scale: [...bone.scale] as Vec3,
        inverseBindMatrix: [...bone.inverseBindMatrix] as Mat4
      }))
    })),
    animations: animations.map((animation) => animation.toJSON())
  };
}
