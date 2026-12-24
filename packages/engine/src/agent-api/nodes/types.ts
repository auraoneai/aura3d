// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AnimationPose } from "@aura3d/animation";
import type { AuraCustomGeometrySpec, AuraCustomVertexAttributeData, AuraCustomVertexAttributeSpec, AuraText3DGeometry, AuraVec2Attribute } from "../RootGeometry.js";
import type { AuraNodeBuilder } from "./builder.js";
import type { AuraClipGroup, AuraClipGroupSnapshot } from "./clipping.js";
import type { AuraPerformanceQuality } from "../RootRuntimeSupport.js";
import type { AuraRuntimeNodeAnimationPoseBindingMetadata, AuraRuntimeNodeAnimationBindingMetadata, AuraRuntimeNodeBounds, AuraRuntimeNodeEffectAttachment, RuntimeNodeBoundsInput, RuntimeNodeMorphTargetWeights } from "../RuntimeNodeHandle";
import type { AuraSceneBuilder, scene } from "./scene.js";
import type { Collider, ColliderDescriptor, CollisionEvent, Constraint, ConstraintDescriptor, Contact, DebugLine, PhysicsBackendSelection, PhysicsShape, PhysicsSnapshot, RaycastHit, RaycastOptions, RigidBody, RigidBodyDescriptor, PhysicsVehicleController, PhysicsWheelSpec, PhysicsWheelState, PhysicsWheelCommand, PhysicsWheelTuning, PhysicsVehicleAxis, PhysicsCharacterController, PhysicsCharacterControllerDescriptor, PhysicsCharacterMovement, RigidBodyType, ScenePhysicsNode, SphereCastHit } from "@aura3d/physics/solverless";
import type { GameAssetBoundPlatformerLevel, GameAssetBoundRacingRoute, GameKitRect, GameKitVec2, GamePlatformerCheckpoint } from "../GameGenreKits";
import type { GameHudBindingKind, GameRuntimeSubsystemOwnership, createCombatWorld, createGameCameraDirector, createGameEffects, createGameInput, createGameKinematicBody, GameInputOptions } from "../GameRuntimeCore";
import type { GamePlatformerSceneBinding, GameRacingSceneBinding } from "../GameSceneGeometryBindings";
import type { GltfBounds } from "./types/runtime.js";
import type { LabelTelemetry, TextBucketSummary } from "../LabelTelemetry.js";
import type { ProjectedLabel } from "../WorldLabelRenderer.js";
import type { PublicPlatformerGeometryContract, PublicRacingGeometryContract } from "../PublicGameGeometry";
import type { SdfTextOcclusionPolicy, Geometry, InstancedPBRMaterial, PBRMaterial, TexturedPBRMaterial, CollectedLight, RenderDeviceDiagnostics, RendererPostprocessExecutionMode, WrinkleMapHook, Texture, ShaderDataType, UniformDataValue } from "@aura3d/rendering";
import type { TypedGLBActor, TypedGLBActorEvidence } from "../../production-runtime/TypedGLBActor.js";
import type { WebGLPrimitive } from "./types/runtime.js";
import type { animation } from "./animation.js";
import type { auraAssetRefBrand } from "./assets.js";
import type { character } from "./character.js";
import type { effects } from "./effects.composite.js";
import type { geometry } from "./geometry.js";
import type { groups } from "./groups.js";
import type { interactions } from "./interactions.js";
import type { labels } from "./labels.js";
import type { performance } from "../performanceEvidence.js";
import type { primitive, primitives } from "./primitives.js";
import type { renderer } from "../rendererDiagnostics.js";
import type { text3D } from "./text3d.js";
import type { timeline } from "./timeline.js";
import type { ui } from "./ui.js";
import type { camera } from "./camera.js";
import type { GameRuntimeSourceEvidence } from "../GameEvidence";
import type { instances } from "./instances.js";
import type { lights } from "./lights.js";
import type { material } from "./material.js";
import type { shadows } from "./shadows.js";
import type { assets } from "../AssetDecoders.js";
import type { cameraPreset } from "../CameraPresetLibrary.js";
import type { footPlanting } from "../FootPlanting.js";

export type AuraVec3 = readonly [number, number, number];

export type AuraColor = `#${string}` | string;

/** GU47 E-C: `"lut"` = a `.cube` colour LUT (`aura3d assets add <file.cube> --type lut`, `colorGrade({ lut })`). */
export type AuraAssetType = "model" | "texture" | "environment" | "audio" | "navigation" | "lut" | "gaussian-splat" | "photometric" | "scalar-volume";

/** glTF is built in; other model formats require an explicitly registered adapter. */
export type AuraModelFormat = "glb" | "gltf" | (string & {});

export type AuraTextureFormat = "png" | "jpg" | "jpeg" | "webp" | "ktx2";

export type AuraProceduralTextureKind =
  | "fabric-normal"
  | "rubber-roughness"
  | "brushed-metal-anisotropy"
  | "plastic-micro-scratch"
  /** 6.0 terrain detail normals for the `normal` slot: grass blades in clumps, ridged rock, wind-ripple sand, clumpy soil with pebbles. */
  | "grass-normal"
  | "rock-normal"
  | "sand-ripple-normal"
  | "soil-normal"
  /** 6.1.5 procedural surface microstructures (automotive flakes, forged/machined metals, leather, asphalt, verdigris patina). */
  | "car-paint-flakes-normal"
  | "damascus-steel-roughness"
  | "galvanized-zinc-roughness"
  | "radial-brushed-anisotropy"
  | "powder-coat-normal"
  | "cast-iron-normal"
  | "tooled-leather-normal"
  | "asphalt-aggregate-normal"
  | "verdigris-patina-roughness"
  /** 6.2.1 architectural, industrial & organic seamless toroidal PBR surface textures. */
  | "carbon-fiber-twill-normal"
  | "diamond-plate-normal"
  | "brick-masonry-normal"
  | "ceramic-tile-normal"
  | "marble-vein-roughness"
  | "terrazzo-aggregate-roughness"
  | "woven-fabric-normal"
  | "tree-bark-normal"
  | "sand-ripples-normal";

export interface AuraProceduralTextureSpec {
  readonly kind: "aura-procedural-texture";
  readonly texture: AuraProceduralTextureKind;
  readonly scale: number;
  readonly strength: number;
  readonly contrast?: number;
  readonly direction?: AuraVec3;
  readonly colorA?: AuraColor;
  readonly colorB?: AuraColor;
}

export type AuraMaterialTextureInput = AuraAssetRef<"texture"> | AuraProceduralTextureSpec | AuraTextureRef;

/**
 * Per-map UV transform for the C1 textured-PBR slots (muse3jsparity-PRD C1).
 * Offset/scale apply in UV units, rotation in radians, matching the native
 * per-slot `*TextureTransform` uniforms.
 */
export interface AuraTextureTransform {
  readonly matrix?: import("./textureMapping.js").AuraTextureMatrix;
  readonly offset?: readonly [number, number];
  readonly scale?: readonly [number, number];
  readonly rotation?: number;
}

export interface AuraAssetDefinition {
  /** EXR environment selection. Deep compositing requires explicit opt-in. */
  readonly exr?: import("../exrEnvironment.js").EnvironmentExrOptions;
  readonly type: AuraAssetType;
  readonly format: string;
  /** Adapter, version and conversion provenance of the admitted output. */
  readonly formatMetadata?: import("@aura3d/assets").FormatMetadata;
  readonly url: string;
  readonly hash?: string;
  readonly sha256?: string;
  /** Integrity for the root asset and, when declared, its dependent resources. */
  readonly integrity?: import("@aura3d/assets").AssetRequestOptions["integrity"];
  /** Fetch policy applied to this asset and its dependencies. */
  readonly request?: import("@aura3d/assets").AssetRequestOptions;
  readonly bounds?: AuraVec3;
  readonly sizeBytes?: number;
  readonly optional?: boolean;
  readonly metadata?: AuraAssetMetadata;
  // C-17 additions (PR 0a, PRD 05)
  readonly variants?: import("../../contracts/assets").AuraAssetVariants;
  readonly requiredDecoders?: readonly import("../../contracts/assets").AuraAssetRequiredDecoder[];
  readonly lods?: readonly import("../../contracts/assets").AuraAssetLodLevel[];
  readonly colliderUrl?: string;
  readonly budget?: import("../../contracts/assets").AuraAssetBudget;
  /**
   * Set by `model.unverifiedUrl(url)`: this model is fetched from its URL with no SHA-256 check. The typed path
   * (`defineModelAssets`, `aura3d assets add`) leaves it unset and stays integrity-checked.
   */
  readonly unverifiedUrl?: true;
}

/** `model({ nodeTransforms })` entry: a named node's local position, Euler XYZ rotation (radians) and scale. */
export interface AuraModelNodeTransform {
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface AuraAssetBoundsMetadata {
  readonly min?: readonly number[];
  readonly max?: readonly number[];
  readonly size?: readonly number[];
  readonly center?: readonly number[];
  readonly maxDimension?: number;
  readonly [key: string]: unknown;
}

export interface AuraAssetMetadata {
  readonly [key: string]: unknown;
  readonly materials?: readonly string[];
  readonly animations?: readonly string[];
  readonly animationClips?: readonly string[];
  readonly textures?: readonly string[];
  /** Manifest-relative source path retained by the generated asset map. */
  readonly sourcePath?: string;
  /** Published `/aura-assets/` output path retained by the generated asset map. */
  readonly outputPath?: string;
  readonly boundsMetadata?: AuraAssetBoundsMetadata;
  readonly thumbnailUrl?: string;
  readonly license?: string;
  readonly author?: string;
  readonly provenance?: {
    readonly sourceUrl?: string;
    readonly [key: string]: unknown;
  };
}

/**
 * Identity half of {@link AuraAssetRef}: the `kind`/`id`/`type` fields and the
 * engine-private brand only `defineAuraAssets` sets. A named, exported
 * interface so a consumer's emitted declarations (`declaration: true`) can name
 * an inferred `{ a: assets.robot }` type without reaching the private brand
 * symbol (TS4023). Type-only; it grants no way to construct a ref.
 */
export interface AuraAssetRefIdentity<
  TType extends AuraAssetType = AuraAssetType,
  TId extends string = string
> {
  readonly kind: "aura-asset-ref";
  readonly id: TId;
  readonly type: TType;
  readonly [auraAssetRefBrand]: {
    readonly type: TType;
    readonly id: TId;
  };
}

export type AuraAssetRef<
  TType extends AuraAssetType = AuraAssetType,
  TId extends string = string
> = AuraAssetDefinition & AuraAssetRefIdentity<TType, TId>;

export type AuraAssetMap<T extends Record<string, AuraAssetDefinition>> = {
  readonly [K in keyof T]: AuraAssetRef<T[K]["type"], Extract<K, string>> & T[K];
};

export interface AuraTransformSpec {
  readonly position?: AuraVec3;
  /** Local point around which rotation and scale are applied. Defaults to the origin. */
  readonly pivot?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
  readonly lookAt?: AuraVec3;
  /** C-06 (PR 0a): Euler order, default "ZYX" = today's behaviour. */
  readonly rotationOrder?: import("../../contracts/sceneGraph").AuraEulerOrder;
  /** C-06 (PR 0a): wins over `rotation` when set. */
  readonly quaternion?: import("../../contracts/sceneGraph").AuraQuat;
  // ── threejs-parity (docs/workflows/threejs-parity-gaps.md §5.0) — SG-09/SR-04 base-node fields, frozen at B; L7 lands the impl.
  /** Draw-order override; higher renders later (three's Object3D.renderOrder). */
  readonly renderOrder?: number;
  /** Opt out of frustum culling for this node (three's Object3D.frustumCulled). */
  readonly frustumCulled?: boolean;
  /** Camera/raycast layer membership as a bitmask (three's Layers.mask). */
  readonly layers?: number;
  /** Free-form author metadata carried on the node (three's Object3D.userData). */
  readonly userData?: Record<string, unknown>;
}

export interface AuraMaterialSpec {
  /** Application metadata. Does not change shader identity. */
  readonly userData?: Readonly<Record<string, unknown>>;
  /** False keeps this surface when a scene override is active. */
  readonly allowOverride?: boolean;
  readonly shadowLightIds?: readonly string[];
  /** Multiply by geometry RGBA independently of instance tint. Auto uses compatible color attributes. */
  readonly vertexColors?: "auto" | "on" | "off";
  /** Uniform graph evaluated by the native points and sprite draw handlers. */
  readonly primitiveGraph?: import("./primitiveGraph.js").PrimitiveGraph;
  readonly name?: string;
  /**
   * Material-scope retained half-spaces. `clipping.material(...)` creates a
   * live group; JSON scene snapshots contain an independent group snapshot.
   * Material planes may use world or object-local coordinates. They compose
   * with scene clipping, and affect shadows only when `clipShadows` is true.
   */
  readonly clipping?: AuraClipGroup | AuraClipGroupSnapshot;
  /**
   * Draw the surface with a solar shader instead of PBR (paired GLSL + WGSL, `nodes/material.solar.ts`):
   * `"solar-sun"` is an opaque animated photosphere, `"solar-corona"` an additive translucent halo. The shader reads
   * `coreColor`, `rimColor`, `noiseStrength`, `falloff`, `color` / `emissive`, `emissiveIntensity` and `opacity`;
   * texture maps and `unlit` are reported as OPTION_IGNORED.
   */
  readonly shader?: "solar-sun" | "solar-corona";
  readonly color?: AuraColor;
  /** Solar shaders: colour at the disc centre (sun) or next to the sun (corona). Needs `shader`. */
  readonly coreColor?: AuraColor;
  /** Solar shaders: colour at the limb (sun) or the outer edge of the halo (corona). Needs `shader`. */
  readonly rimColor?: AuraColor;
  /** Solar shaders: animated granulation / streamer amplitude, 0 to 1 (sun 0.18, corona 0.14). Needs `shader`. */
  readonly noiseStrength?: number;
  /** Solar shaders: limb-darkening exponent (sun, default 1.4) or halo fade exponent (corona, default 2.7), 0.05 to 16. Needs `shader`. */
  readonly falloff?: number;
  readonly roughness?: number;
  /** Diffuse lobe roughness, independent from specular roughness. */
  readonly diffuseRoughness?: number;
  readonly retroreflection?: number;
  readonly metallic?: number;
  readonly metalness?: number;
  readonly emissive?: AuraColor;
  readonly emissiveIntensity?: number;
  /** Default to linear radiance units. legacy-6.0 restores the 1.35 primitive multiplier. */
  readonly emissiveProfile?: "linear-6.1" | "legacy-6.0";
  readonly opacity?: number;
  /**
   * three.js `side`. `material.pbr` / `material.metal` map `"double"` to `doubleSided: true` and `"front"` to the default; `"back"`
   * draws back faces only (front faces are culled) on every material builder. An explicit `doubleSided` wins.
   */
  readonly side?: "front" | "back" | "double";
  readonly transmission?: number;
  /** Diffuse backlighting, independent from specular transmission (0..1). */
  readonly diffuseTransmission?: number;
  /** Resolved, serialized optical profile for skin and hair. */
  readonly characterSurface?: import("@aura3d/rendering").CharacterSurface;
  /** Linear RGB tint of the light scattered through the surface. */
  readonly diffuseTransmissionColor?: readonly [number, number, number];
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
  readonly thickness?: number;
  readonly ior?: number;
  readonly sheen?: number;
  readonly sheenRoughness?: number;
  readonly sheenColor?: AuraColor;
  readonly iridescence?: number;
  readonly iridescenceIOR?: number;
  readonly iridescenceThicknessRange?: readonly [number, number];
  readonly iridescenceThicknessMinimum?: number;
  readonly iridescenceThicknessMaximum?: number;
  readonly anisotropy?: number;
  readonly anisotropyRotation?: number;
  /**
   * Desired texture sampler anisotropy (muse3jsparity-PRD C3). Defaults to 8;
   * the request snaps to a device step and the renderer clamps to the device
   * maximum at upload time, so low-capability devices fold down safely.
   */
  readonly textureAnisotropy?: number;
  readonly attenuationColor?: AuraColor;
  readonly attenuationDistance?: number;
  /** P3 physical-extension bounded warnings, stamped by `material.physical` (muse3jsparity-PRD): surfaced by capability diagnostics, never silent. */
  readonly physicalWarnings?: readonly string[];
  readonly envMapIntensity?: number;
  /** Borrow a camera capture, linear HDR equirectangular/cube handle or prefiltered probe. */
  readonly envMap?: { readonly cubeCamera: string; readonly texture?: never; readonly probe?: never }
    | { readonly texture: AuraTextureRef; readonly cubeCamera?: never; readonly probe?: never }
    | { readonly probe: NonNullable<import("@aura3d/rendering").EnvironmentLightingOptions["environmentProbe"]>; readonly texture?: never; readonly cubeCamera?: never };
  /** Environment yaw in radians. The same source and mip chain can be shared by many materials. */
  readonly envMapRotation?: number;
  readonly normal?: AuraMaterialTextureInput;
  readonly normalScale?: number | readonly [number, number];
  readonly normalMapType?: "tangent" | "object";
  readonly roughnessMap?: AuraMaterialTextureInput;
  /** Linear data map modulating the diffuse-lobe roughness. */
  readonly diffuseRoughnessMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  /** Linear height map and height scale for bump perturbation. */
  readonly bumpMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  readonly bumpFactor?: number;
  readonly metalnessMap?: AuraMaterialTextureInput;
  /** Base-color image asset or live texture handle, including a compute storage texture. */
  readonly texture?: AuraAssetRef<"texture"> | AuraTextureRef;
  /** Occlusion (AO/lightmap) slot: scalar is the strength 0..1, asset ref is the occlusion map. */
  readonly occlusionMap?: AuraMaterialTextureInput;
  readonly occlusionStrength?: number;
  /** Emissive map slot: multiplied by `emissive` (default white when only the map is set) × `emissiveIntensity`. */
  readonly emissiveMap?: AuraMaterialTextureInput;
  /**
   * glTF extension maps, as a typed texture asset or a runtime texture (`texture.data`, `texture.canvas`, ...). Data
   * channels are linear; sheen colour is sRGB. Channels follow the KHR extensions: clearcoat R, clearcoat roughness G,
   * sheen colour RGB, sheen roughness A, iridescence R, iridescence thickness G (mixed between the thickness range).
   */
  readonly clearcoatMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  readonly clearcoatRoughnessMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  readonly clearcoatNormalMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  readonly clearcoatNormalScale?: number | readonly [number, number];
  readonly sheenColorMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  readonly sheenRoughnessMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  readonly iridescenceMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  readonly iridescenceThicknessMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  readonly anisotropyMap?: AuraAssetRef<"texture"> | AuraTextureRef;
  /**
   * Per-slot UV set selection for the native texCoord selector (muse3jsparity-PRD C1).
   * 0 samples the authored unwrap, 1 the procedural 2x tiling unwrap.
   */
  readonly texCoords?: {
    readonly baseColor?: 0 | 1;
    readonly normal?: 0 | 1;
    readonly metallicRoughness?: 0 | 1;
    readonly diffuseRoughness?: 0 | 1;
    readonly bump?: 0 | 1;
    readonly occlusion?: 0 | 1;
    readonly emissive?: 0 | 1;
    readonly clearcoat?: 0 | 1;
    readonly clearcoatRoughness?: 0 | 1;
    readonly clearcoatNormal?: 0 | 1;
    readonly sheenColor?: 0 | 1;
    readonly sheenRoughness?: 0 | 1;
    readonly iridescence?: 0 | 1;
    readonly iridescenceThickness?: 0 | 1;
    readonly anisotropy?: 0 | 1;
    readonly specularIntensity?: 0 | 1;
    readonly specularColor?: 0 | 1;
    readonly transmission?: 0 | 1;
    readonly thickness?: 0 | 1;
    /** UV set of `displacementMap`, default 0. */
    readonly displacementMap?: 0 | 1;
    /** UV set of `alphaMap`, default 0. */
    readonly alphaMap?: 0 | 1;
    /** UV set of `lightMap`, default 1 (the second set). */
    readonly lightMap?: 0 | 1;
  };
  /** Per-slot UV transforms, passed through to the native per-slot transform uniforms. */
  readonly texTransforms?: {
    readonly baseColor?: AuraTextureTransform;
    readonly normal?: AuraTextureTransform;
    readonly metallicRoughness?: AuraTextureTransform;
    readonly roughness?: AuraTextureTransform;
    readonly metalness?: AuraTextureTransform;
    readonly diffuseRoughness?: AuraTextureTransform;
    readonly bump?: AuraTextureTransform;
    readonly occlusion?: AuraTextureTransform;
    readonly emissive?: AuraTextureTransform;
    readonly clearcoat?: AuraTextureTransform;
    readonly clearcoatRoughness?: AuraTextureTransform;
    readonly clearcoatNormal?: AuraTextureTransform;
    readonly sheenColor?: AuraTextureTransform;
    readonly sheenRoughness?: AuraTextureTransform;
    readonly iridescence?: AuraTextureTransform;
    readonly iridescenceThickness?: AuraTextureTransform;
    readonly anisotropy?: AuraTextureTransform;
    readonly specularIntensity?: AuraTextureTransform;
    readonly specularColor?: AuraTextureTransform;
    readonly transmission?: AuraTextureTransform;
    readonly thickness?: AuraTextureTransform;
  };
  // C-15 additions (PR 0a; owner tags per CONTRACTS.md)
  /** C-04 (PRD 01): named blend state. */
  readonly blend?: import("@aura3d/rendering/contracts").AuraBlendMode;
  /** PRD 01. */
  readonly depthWrite?: boolean;
  /** PRD 04: KHR_materials_specular. */
  readonly specularIntensity?: number;
  readonly specularColor?: AuraColor;
  readonly specularIntensityMap?: AuraMaterialTextureInput;
  readonly specularColorMap?: AuraMaterialTextureInput;
  /** PRD 04. */
  readonly dispersion?: number;
  readonly transmissionMap?: AuraMaterialTextureInput;
  readonly thicknessMap?: AuraMaterialTextureInput;
  /** PRD 04: alpha handling. */
  readonly alphaMode?: "opaque" | "mask" | "blend";
  readonly alphaCutoff?: number;
  readonly alphaToCoverage?: boolean;
  readonly doubleSided?: boolean;
  readonly unlit?: boolean;
  /** C-12 (PRD 02): per-material / per-slot sampler overrides. */
  readonly sampling?: import("@aura3d/rendering/contracts").AuraTextureSampling;
  readonly slotSampling?: Partial<Record<import("../../contracts/materials").AuraMaterialTextureSlot, import("@aura3d/rendering/contracts").AuraTextureSampling>>;
  /**
   * PRD 10 C-10: mark the emission as a practical light (lamp, sign, sun prop). Each frame the emission strength
   * (`emissiveIntensity`, or the solar shader's intensity) is multiplied by the world practical scale: the
   * `world.timeOfDay` sun factor (0.25 in full daylight up to 1.4 at night) times the `world.biome` rig's
   * `practicalScale` (`overrides: { practicalScale }`, default 1). Without biome or time-of-day nodes the scale is 1.
   */
  readonly practical?: boolean;
  // ── threejs-parity (docs/workflows/threejs-parity-gaps.md §5.0) — SR-02/SH-02, frozen at B.
  /** Per-material fog opt-out (SR-02): `false` excludes the material from scene fog (three's Material.fog). */
  readonly fog?: boolean;
  /** Native depth previews are distinct from authored portable custom shaders. */
  readonly kind?: "custom" | "depth-preview";
  /** SH-02 payload: the portable custom-shader spec (see AuraCustomMaterialSpec). */
  readonly custom?: AuraCustomMaterialSpec;
  /** Immutable preview-range snapshot created by `material.depth`. */
  readonly depthPreview?: {
    readonly packing?: "normalized" | "packed";
    readonly near: number;
    readonly far: number;
    readonly side: "front" | "back" | "double";
  };
  // ── GameUpgrades47 (4.7.0) additions, PRD §3.1 E-C / E-D. Optional; absent = today's behaviour.
  /**
   * GU47 E-D: fresnel rim term on the forward PBR program (see `AuraMaterialRimSpec`). Also on `material.toon`,
   * `model(asset, { material: { rim } })` and `materialOverrides: [{ rim }]`. A material without `rim` compiles to
   * the same program as before.
   */
  readonly rim?: AuraMaterialRimSpec;
  /**
   * GU47 E-C: selective-bloom weight in 0..2, default 1 (today's bloom). The bloom prefilter
   * (`NativeBloomPyramid`) scales this material's contribution by it: 0 keeps a bright wall out of bloom,
   * 2 doubles an emissive lamp's glow. Values outside 0..2 are clamped.
   */
  readonly bloom?: number;
  // three.js r187 parity (s04): per-material render state. Types and defaults: `nodes/materialRenderOptions.ts`.
  /** `false` draws without testing against the depth buffer (three.js `depthTest`). Default `true`. */
  readonly depthTest?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["depthTest"];
  /** Draw both sides of a blended triangle in one pass (true) or back then front (false). Defaults to one pass. */
  readonly forceSinglePass?: boolean;
  /** Use stable world-space stochastic coverage for translucent surfaces. */
  readonly alphaHash?: boolean;
  /** Source RGB is already multiplied by its alpha. */
  readonly premultipliedAlpha?: boolean;
  /** Override opacity-based transparent queue selection. Explicit blend mode wins. */
  readonly transparent?: boolean;
  /** Override the output stage's dither for this surface. Omit to inherit the frame setting. */
  readonly dithering?: boolean;
  /** Set false for display-referred linear colors that bypass exposure and the tone curve. */
  readonly toneMapped?: boolean;
  /** Depth comparison (three.js `depthFunc`). Default `"less-equal"`. */
  readonly depthFunc?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["depthFunc"];
  /** Depth offset for coplanar surfaces such as decals (three.js `polygonOffset`, `polygonOffsetFactor`, `polygonOffsetUnits`). */
  readonly polygonOffset?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["polygonOffset"];
  /** Colour channels the material writes: `false` for none, or `[red, green, blue, alpha]` (three.js `colorWrite`). */
  readonly colorWrite?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["colorWrite"];
  /** Stencil test and write state (three.js `stencilWrite`, `stencilFunc`, `stencilRef`, masks and operations). */
  readonly stencil?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["stencil"];
  /** Custom blend equation and factors (three.js `CustomBlending`). Wins over `blend` and `alphaMode`. */
  readonly blendEquation?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["blendEquation"];
  /**
   * `true` lights each triangle with its own face normal, so facets show (three.js `flatShading`). Works on any
   * geometry, including one with smooth vertex normals, without rebuilding it. No effect on an unlit material.
   * Default `false`.
   *
   * @example
   * ```ts
   * import { material, primitives } from "@aura3d/engine";
   * const gem = primitives.sphere({ params: { widthSegments: 8, heightSegments: 6 }, material: material.pbr({ color: "#7dd3fc", flatShading: true }) });
   * ```
   */
  readonly flatShading?: boolean;
  /** Faces that cast this material's shadow: `"front"`, `"back"` or `"double"` (three.js `shadowSide`). Default: the faces the material shows. */
  readonly shadowSide?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["shadowSide"];
  /**
   * `true` draws the edges of the mesh's triangles as lines and leaves the faces empty (three.js `wireframe`). The
   * lines use the material's own colour, lighting and depth state, and can be switched on a live material with
   * `handle.setMaterial`. Lines are one pixel wide: WebGL2 and WebGPU do not draw wider ones (use `lines.fat` for a
   * thick outline). Shadows are still cast by the solid mesh. Default `false`.
   *
   * @example
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const cage = primitives.sphere({ size: 2, material: material.pbr({ color: "#7dd3fc", unlit: true, wireframe: true }) });
   * scene().add(cage);
   */
  readonly wireframe?: boolean;
  /**
   * Height map that moves each vertex along its normal by `red * displacementScale + displacementBias` (three.js
   * `displacementMap`). The mesh needs enough vertices to show it, and the shadow it casts follows the moved shape.
   * Takes a texture handle. Lit materials only.
   *
   * @example
   * ```ts
   * import { material, primitives, texture } from "@aura3d/engine";
   * const height = texture.data({ width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]) });
   * const relief = primitives.plane({ params: { widthSegments: 64, heightSegments: 64 }, material: material.pbr({ displacementMap: height, displacementScale: 0.3 }) });
   * ```
   */
  readonly displacementMap?: AuraTextureRef;
  /**
   * Distance in mesh units that a white `displacementMap` texel moves a vertex (three.js `displacementScale`). Default 1.
   *
   * @example
   * ```ts
   * import { material, texture } from "@aura3d/engine";
   * const height = texture.data({ width: 1, height: 1, data: new Uint8Array([128, 128, 128, 255]) });
   * const shallow = material.pbr({ displacementMap: height, displacementScale: 0.05 });
   * ```
   */
  readonly displacementScale?: number;
  /**
   * Distance added to every displaced vertex, so a mid-grey map can leave the surface in place (three.js
   * `displacementBias`). Default 0.
   *
   * @example
   * ```ts
   * import { material, texture } from "@aura3d/engine";
   * const height = texture.data({ width: 1, height: 1, data: new Uint8Array([128, 128, 128, 255]) });
   * const centred = material.pbr({ displacementMap: height, displacementScale: 0.2, displacementBias: -0.1 });
   * ```
   */
  readonly displacementBias?: number;
  /**
   * Opacity map: its green channel multiplies the material's alpha (three.js `alphaMap`). It shows with blending
   * (`opacity` below 1 or `alphaMode: "blend"`) or with an alpha cutoff. Takes a texture handle. Lit materials only.
   *
   * @example
   * ```ts
   * import { material, texture } from "@aura3d/engine";
   * const mask = texture.data({ width: 2, height: 1, data: new Uint8Array([0, 255, 0, 255, 0, 0, 0, 255]) });
   * const decal = material.pbr({ color: "#ff5533", alphaMap: mask, alphaMode: "blend" });
   * ```
   */
  readonly alphaMap?: AuraTextureRef;
  /**
   * Baked lighting added to the surface's diffuse light (three.js `lightMap`). It reads the second UV set unless
   * `texCoords: { lightMap: 0 }` says otherwise, and the first set on a mesh that has only one. Takes a texture
   * handle. Lit materials only.
   *
   * @example
   * ```ts
   * import { material, texture } from "@aura3d/engine";
   * const bake = texture.data({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]) });
   * const wall = material.pbr({ color: "#cccccc", lightMap: bake, lightMapIntensity: 2 });
   * ```
   */
  readonly lightMap?: AuraTextureRef;
  /**
   * Scale of `lightMap` (three.js `lightMapIntensity`). A white texel at intensity 1 adds `colour / pi` to a
   * non-metal surface, as in three.js. Default 1.
   *
   * @example
   * ```ts
   * import { material, texture } from "@aura3d/engine";
   * const bake = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
   * const dim = material.pbr({ lightMap: bake, lightMapIntensity: 0.5 });
   * ```
   */
  readonly lightMapIntensity?: number;
}

/**
 * GU47 E-D (PRD §3.1): `rim: { color, power?, intensity? }`. Adds `color * intensity * (1 - N·V)^power` to the
 * surface's emitted light (no light needed), so a character or ball reads against a busy backdrop.
 * `power` defaults to 3 (clamped to 0.1..16; higher = thinner rim), `intensity` to 1 (clamped to 0..16).
 */
export interface AuraMaterialRimSpec {
  readonly color: AuraColor;
  readonly power?: number;
  readonly intensity?: number;
}

/**
 * GU47 E-D (PRD §3.1): `material.toon(opts)`. Cel-shaded surface lit by every scene light (sun shadow included),
 * banded into `steps` (1..8, default 3) between `shadowColor` and `color`, plus a soft hemisphere fill and the optional
 * fresnel `rim`. `ramp` (a texture asset, a 1D gradient read left = unlit to right = fully lit) replaces the bands: the
 * colour is `color * ramp(light)`. Scene fog applies; it casts shadows with its own vertex stage and works on
 * instanced nodes. `color` defaults to "#d7dee8", `shadowColor` to `color` at 35%.
 */
export interface AuraToonMaterialOptions {
  readonly flatShading?: boolean;
  readonly color?: AuraColor;
  readonly steps?: number;
  readonly ramp?: AuraAssetRef<"texture">;
  readonly shadowColor?: AuraColor;
  readonly rim?: AuraMaterialSpec["rim"];
}

/**
 * GU47 E-D: what a per-instance colour (`instances.*({ colors })`) multiplies. `"base"` (default, today's behaviour):
 * the base colour. `"emissive"`: the emissive term only (the base keeps the material colour), so each instance glows its
 * own colour. `"both"`: base and emissive. The option lives on `instances.*` (lane E-G); the shader side is E-D's.
 */
export type AuraInstanceColorTarget = "base" | "emissive" | "both";

export interface AuraEditableMaterialParameters {
  readonly kind: "aura-material-parameters";
  readonly name: string;
  readonly material: AuraMaterialSpec;
  readonly roughness: number;
  readonly metallic: number;
  readonly metalness: number;
  readonly transmission: number;
  readonly clearcoat: number;
  readonly clearcoatRoughness: number;
  readonly thickness: number;
  readonly ior: number;
  readonly sheen: number;
  readonly iridescence: number;
  readonly anisotropy: number;
  readonly envMapIntensity: number;
  readonly emissiveIntensity: number;
}

export interface AuraMaterialInspectorParameter {
  readonly name: keyof AuraMaterialSpec | "metalness";
  readonly value: number | string | boolean | readonly number[] | undefined;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly visible: boolean;
}

export interface AuraMaterialInspectorPanel {
  readonly kind: "aura-material-inspector";
  readonly name: string;
  readonly material: AuraMaterialSpec;
  readonly parameters: readonly AuraMaterialInspectorParameter[];
  readonly liveValues: Record<string, number | string | boolean | readonly number[] | undefined>;
  readonly summary: string;
}

export interface AuraMaterialVisualQAResult {
  readonly passes: boolean;
  readonly score: number;
  readonly classes: readonly string[];
  readonly plinths: number;
  readonly labels: number;
  readonly reflectionCards: number;
  readonly chromeReflectsEnvironment: boolean;
  readonly glassTransparent: boolean;
  readonly rubberNonReflective: boolean;
  readonly emissiveGlows: boolean;
  readonly clearcoatLayeredHighlight: boolean;
  readonly minimumMaterialDistance: number;
  readonly problems: readonly string[];
}

export type AuraMaterialCapabilityFeatureId =
  | "base-color"
  | "base-color-texture"
  | "metallic-roughness"
  | "normal-map"
  | "occlusion-map"
  | "emissive"
  | "alpha"
  | "double-sided"
  | "clearcoat"
  | "sheen"
  | "transmission"
  | "variants"
  | "hdr-ibl"
  | "shadow-maps";

export type AuraMaterialCapabilitySupport = "supported" | "partial" | "metadata-only" | "unsupported" | "internal";

export interface AuraMaterialCapabilityFeature {
  readonly id: AuraMaterialCapabilityFeatureId;
  readonly label: string;
  readonly rootSafeApi: AuraMaterialCapabilitySupport;
  readonly productionRuntime: AuraMaterialCapabilitySupport;
  readonly requested: boolean;
  readonly evidence: string;
  readonly claimRule: string;
}

export interface AuraMaterialCapabilityDiagnostics {
  readonly kind: "aura-material-capability-diagnostics";
  readonly rendererPath: "root-createAuraApp";
  readonly requestedFeatures: readonly AuraMaterialCapabilityFeatureId[];
  readonly unsupportedRequestedFeatures: readonly AuraMaterialCapabilityFeatureId[];
  readonly partialRequestedFeatures: readonly AuraMaterialCapabilityFeatureId[];
  readonly features: readonly AuraMaterialCapabilityFeature[];
  readonly warnings: readonly string[];
  readonly claimBoundary: string;
}

export type AuraMaterialCapabilityInput =
  | AuraMaterialSpec
  | readonly AuraMaterialSpec[]
  | AuraSceneBuilder
  | AuraSceneSnapshot
  | readonly AuraSceneNode[]
  | undefined;

export type AuraModelRole =
  | "primaryCharacter"
  | "primaryVehicle"
  | "primaryWorld"
  | "primaryTrack"
  | "setDressing"
  | "debug"
  | "collider"
  | "uiOnly";

export type AuraModelScaleMode = "normalized" | "fit" | "world";

export interface AuraModelOptions extends AuraTransformSpec {
  readonly name?: string;
  readonly material?: AuraMaterialSpec;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  readonly visible?: boolean;
  readonly role?: AuraModelRole;
  readonly scaleMode?: AuraModelScaleMode;
  readonly targetHeight?: number;
  readonly targetMaxDimension?: number;
  readonly targetLength?: number;
  readonly physics?: AuraNodePhysicsSpec;
  /** Exact glTF node names to suppress when composing a typed model into a route. */
  readonly hiddenNodeNames?: readonly string[];
  /**
   * Local transform edits for named nodes inside the model, keyed by exact glTF node name (for a bridged three.js
   * asset, its stable id). Each set field replaces that node's authored local value; unset fields keep it. Applied
   * once at load, so an animation channel that drives the same property still wins while its clip plays.
   */
  readonly nodeTransforms?: Readonly<Record<string, AuraModelNodeTransform>>;
  /** C-15 (PR 0a, PRD 04): material override table. */
  readonly materialOverrides?: readonly import("../../contracts/materials").AuraModelMaterialOverride[];
  /** C-15 (PR 0a, PRD 04): named material variant. */
  readonly variant?: string;
  /** C-17 (PR 0a, PRD 05): LOD control; widened union accepts the authored form too. */
  readonly lod?: false | "auto" | import("../../contracts/assets").AuraAssetLodOption | AuraRootLodSpec;
  /** C-17 (PR 0a, PRD 05): collider resolution. */
  readonly collider?: "auto" | "bounds" | false;
  /**
   * Wrinkle-detail hook (E1 face-rig demo): per-frame the engine resolves
   * `resolveWrinkleMapStrength(liveMorphWeights, wrinkle)` and uploads it as
   * `u_wrinkleStrength` on shaders that declare it (skinned-lit family), modulating
   * procedural normal detail. No authored wrinkle texture required; strength 0 renders
   * exactly as without the hook. `textureUniform` is accepted but currently unused.
   */
  readonly wrinkle?: WrinkleMapHook;
  /**
   * Use the lights authored inside the model file (glTF `KHR_lights_punctual`).
   *
   * `false` (the default) drops them, as every release so far has: the scene is lit only by its own `lights.*` nodes
   * and environment. `true` adds them to the scene: each light sits where its node sits in the model, so it follows
   * the model's position, rotation, scale and animation, and it is hidden with its node. Directional, point and spot
   * lights are supported; a point or spot light without `range` reaches to infinity, as the specification says. The
   * file's intensity is used as written, as three.js does: a directional light of intensity 1 lights a facing surface
   * like `lights.directional({ intensity: 1 })`, and a point or spot light's intensity falls off with the squared
   * distance. Each model instance gets the lights in its own placement. "replace" removes external lights
   * for the frame while retaining other models' lights. Shadow selectors use the glTF light definition index,
   * optionally restricted to a particular glTF node and zero-based model instance. No shadows by default.
   *
   * @example
   * import { model, scene } from "@aura3d/engine";
   *
   * const lamp = model.unverifiedUrl("/models/street-lamp.glb");
   * scene().add(model(lamp, { name: "lamp", position: [2, 0, 0], embeddedLights: true }));
   */
  readonly embeddedLights?: boolean | "additive" | "replace" | {
    readonly mode: "additive" | "replace";
    readonly shadows?: readonly { readonly light: number; readonly node?: number; readonly instance?: number }[];
  };
}

export interface AuraPrimitiveOptions extends AuraTransformSpec {
  readonly name?: string;
  readonly material?: AuraMaterialSpec;
  readonly size?: number | AuraVec3;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  readonly physics?: AuraNodePhysicsSpec;
  readonly instances?: readonly AuraTransformSpec[];
  readonly instanceColors?: readonly AuraColor[];
  readonly geometry?: AuraCustomGeometrySpec;
  readonly text3D?: Omit<AuraText3DGeometry, "geometry">;
  readonly lod?: AuraRootLodSpec;
  /** threejs-parity SG-03: per-kind generator params for the widened primitive union. */
  readonly params?: AuraPrimitiveParams;
}

/** All built-in kinds supported by the primitive generator registry. */
export type AuraBuiltinPrimitive =
  | "box" | "sphere" | "plane" | "cylinder" | "capsule" | "torus"
  | "cone" | "circle" | "ring" | "tube" | "lathe" | "extrude" | "shape"
  | "torusKnot" | "polyhedron" | "roundedBox";

/**
 * threejs-parity SG-03: per-kind generator parameters for the widened
 * `AuraBuiltinPrimitive` union (three's constructor args, mapped to named
 * fields). Frozen at B; lane L2 consumes them in `R/geometry/*` generators.
 */
export interface AuraPrimitiveParams {
  /** Generate stable axis face slots on a box or side and cap slots on a cylinder. */
  readonly materialGroups?: boolean;
  /** Plane layout, default XZ facing +Y. XY faces +Z. */
  readonly orientation?: "xz" | "xy";
  /** Rounded box UV parameterization: uniform `"grid"` (default) or `"arcLength"`. */
  readonly uvLayout?: "grid" | "arcLength";
  /** Torus major arc in radians. radialSegments divides the ring, tubularSegments divides the tube. */
  readonly arc?: number;
  /** Capsule straight section length, excluding both hemispheres. */
  readonly bodyHeight?: number;
  readonly segments?: number;
  /** Mesh radius. Cone: base radius, default 0.5 (unit-sized like the cylinder; it was 1 before, pass 1 for that look). Circle, torusKnot, polyhedron and tube default to 1. */
  readonly radius?: number;
  readonly radiusTop?: number;
  readonly radiusBottom?: number;
  readonly height?: number;
  readonly radialSegments?: number;
  readonly heightSegments?: number;
  readonly widthSegments?: number;
  /** box depth tessellation. */
  readonly depthSegments?: number;
  /** capsule hemisphere ring count. */
  readonly capSegments?: number;
  /** cylinder / cone: omit the end caps. */
  readonly openEnded?: boolean;
  /** torus tube radius ratio (the torusKnot tube is `tubeRadius`). */
  readonly tube?: number;
  readonly innerRadius?: number;
  readonly outerRadius?: number;
  readonly thetaStart?: number;
  readonly thetaLength?: number;
  readonly thetaSegments?: number;
  readonly phiStart?: number;
  readonly phiLength?: number;
  readonly phiSegments?: number;
  readonly tubularSegments?: number;
  /** torusKnot tube radius (three's `tube` arg — renamed to avoid colliding with the `"tube"` kind). */
  readonly tubeRadius?: number;
  /** torusKnot winding parameters. */
  readonly p?: number;
  readonly q?: number;
  /** polyhedron subdivision detail. */
  readonly detail?: number;
  /** polyhedron variant (covers tetra/octa/icosa/dodecahedron). */
  readonly variant?: "tetrahedron" | "octahedron" | "icosahedron" | "dodecahedron";
  /** tube/extrude path — a frozen `Curve` (M/Curves.ts) or an explicit point list. */
  readonly path?: unknown;
  /** Alternate spelling for an extrusion path (three's `extrudePath`); specify only one. */
  readonly extrudePath?: unknown;
  /** Lathe radius-height profile. Legacy triples must have Z = 0. */
  readonly points?: readonly (readonly [number, number] | AuraVec3)[];
  /** `shape` kind outline — a frozen `Shape` (L3) or point list. */
  readonly shape?: unknown;
  /** Map each extrusion vertex to a finite UV pair. */
  readonly uvGenerator?: import("@aura3d/rendering").ExtrudeParityParams["uvGenerator"];
  /** Segments per curve when sampling a planar or extruded outline. Defaults to 12. */
  readonly curveSegments?: number;
  /** Straight extrusion without bevel settings or a path sweep; `bevelEnabled: false` is allowed. Omit for existing behavior. */
  readonly extrusionMode?: "linear";
  readonly depth?: number;
  readonly steps?: number;
  readonly bevelEnabled?: boolean;
  readonly bevelThickness?: number;
  readonly bevelSize?: number;
  readonly bevelOffset?: number;
  readonly bevelSegments?: number;
  /** closed loop for `tube`. */
  readonly closed?: boolean;
}

export interface AuraRootLodLevelSpec {
  readonly name: string;
  readonly maxDistance?: number;
  readonly primitive?: AuraBuiltinPrimitive;
  readonly geometry?: AuraCustomGeometrySpec;
  readonly material?: AuraMaterialSpec;
}

export interface AuraRootLodSpec {
  readonly levels: readonly AuraRootLodLevelSpec[];
  readonly hysteresis?: number;
}

/**
 * threejs-parity L7/SG-11: mixed-child LOD — each level is an arbitrary node
 * subtree (primitives, models, nested groups), not just a primitive swap.
 * Consumed by `groups.lod`; visibility switches per frame in the production
 * render input (see `lodMarkers.ts`).
 */
export interface AuraLodLevelSpec {
  readonly name?: string;
  readonly maxDistance?: number;
  readonly children: readonly AuraNodeInput[];
}

export interface AuraLodGroupSpec extends AuraTransformSpec {
  readonly name?: string;
  readonly levels: readonly AuraLodLevelSpec[];
  readonly hysteresis?: number;
}

export interface AuraAnimationSpec {
  readonly clip?: string;
  readonly loop?: boolean;
  readonly restart?: boolean;
  readonly speed?: number;
  readonly startTime?: number;
  readonly duration?: number;
  readonly easing?: "linear" | "easeInOut";
  readonly captureTime?: number;
  readonly orbitCenter?: AuraVec3;
  readonly orbitPhase?: number;
  readonly orbitRadius?: number;
  readonly joint?: AuraCharacterJointName;
  readonly chain?: "root" | "left-arm" | "right-arm" | "left-leg" | "right-leg";
  readonly rootBob?: boolean;
  readonly jointHierarchy?: boolean;
  // C-19 additions (PR 0a, PRD 06)
  readonly crossFade?: number | false;
  readonly transition?: "crossfade" | "inertialize";
  readonly warp?: boolean;
  readonly syncGroup?: string;
  readonly layer?: string;
  readonly blendMode?: "override" | "additive";
  readonly additiveReference?: { readonly clip?: string; readonly time?: number };
  readonly mask?: import("../../contracts/animation").AuraBoneMaskSpec;
  readonly weight?: number;
  readonly rootMotion?: import("../../contracts/animation").AuraRootMotionSpec | false;
  readonly fallback?: "error" | "first";
  readonly restPoseReset?: boolean;
}

export interface AuraRuntimeNodeSpec {
  readonly id: string;
  readonly tags?: readonly string[];
  readonly mutable?: boolean;
}

export interface AuraInteractionSpec {
  readonly cursor?: string;
  readonly onClick?: string;
  readonly onHover?: string;
}

export type AuraCharacterClipName = "idle" | "walk" | "run" | "wave" | "turn" | "pose" | "benchmark-pose";

export type AuraCharacterStyle = "simple" | "athletic" | "robot" | "mannequin";

export type AuraCharacterPose = "mid-stride" | "planted-foot" | "side-view" | "three-quarter";

export type AuraCharacterJointName =
  | "root"
  | "pelvis"
  | "spine"
  | "neck"
  | "head"
  | "left-shoulder"
  | "left-elbow"
  | "left-wrist"
  | "right-shoulder"
  | "right-elbow"
  | "right-wrist"
  | "left-hip"
  | "left-knee"
  | "left-ankle"
  | "right-hip"
  | "right-knee"
  | "right-ankle";

export interface AuraCharacterJoint {
  readonly name: AuraCharacterJointName;
  readonly parent?: AuraCharacterJointName;
  readonly position: AuraVec3;
}

export interface AuraCharacterClip {
  readonly name: AuraCharacterClipName;
  readonly duration: number;
  readonly captureTime: number;
  readonly loop: boolean;
}

export interface AuraCharacterSkeleton {
  readonly kind: "aura-character-skeleton";
  readonly style: AuraCharacterStyle;
  readonly joints: readonly AuraCharacterJoint[];
  readonly clips: readonly AuraCharacterClip[];
}

export interface AuraCharacterRigSpec {
  readonly skeleton: AuraCharacterSkeleton;
  readonly clip: AuraCharacterClipName;
  readonly pose: AuraCharacterPose;
  readonly rootBob?: boolean;
  readonly limbSwing?: "joint-hierarchy";
  readonly footPlanting?: AuraCharacterFootPlantingSpec;
  readonly rootMotion?: AuraCharacterRootMotionSpec;
  readonly constraints?: AuraCharacterConstraintCorrectionSpec;
}

export interface AuraCharacterFootPlantingSpec {
  readonly enabled: boolean;
  readonly groundY: number;
  readonly plantedFeet: readonly ("left" | "right")[];
  readonly captureTime: number;
  readonly evidence: string;
}

export interface AuraCharacterRootMotionSpec {
  readonly enabled: boolean;
  readonly bodyBob: boolean;
  readonly torsoMovesAsSingleBody: boolean;
  readonly strideLength: number;
  readonly evidence: string;
}

export interface AuraCharacterConstraintCorrectionSpec {
  readonly enabled: boolean;
  readonly correctedChains: readonly ("spine" | "left-arm" | "right-arm" | "left-leg" | "right-leg")[];
  readonly maxJointGap: number;
  readonly evidence: string;
}

export interface AuraCharacterVisualQAGap {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly distance: number;
  readonly maxDistance: number;
}

export interface AuraCharacterVisualQAResult {
  readonly connected: boolean;
  readonly impossibleProportions: boolean;
  readonly score: number;
  readonly gaps: readonly AuraCharacterVisualQAGap[];
  readonly problems: readonly string[];
}

export type AuraProceduralHumanMeshPartName =
  | "torso"
  | "pelvis"
  | "neck"
  | "head"
  | "left-shoulder"
  | "right-shoulder"
  | "left-upper-arm"
  | "left-lower-arm"
  | "right-upper-arm"
  | "right-lower-arm"
  | "left-hand"
  | "right-hand"
  | "left-hip"
  | "right-hip"
  | "left-upper-leg"
  | "left-lower-leg"
  | "right-upper-leg"
  | "right-lower-leg"
  | "left-foot"
  | "right-foot";

export interface AuraProceduralHumanMeshPart {
  readonly name: AuraProceduralHumanMeshPartName;
  readonly parent?: AuraProceduralHumanMeshPartName;
  readonly joint: AuraCharacterJointName;
  readonly center: AuraVec3;
  readonly size: AuraVec3;
  readonly vertices: readonly AuraVec3[];
  readonly indices: readonly number[];
  readonly material: AuraMaterialSpec;
}

export interface AuraProceduralHumanMeshDescriptor {
  readonly kind: "aura-procedural-human-mesh";
  readonly style: AuraCharacterStyle;
  readonly skeleton: AuraCharacterSkeleton;
  readonly clips: readonly AuraCharacterClip[];
  readonly parts: readonly AuraProceduralHumanMeshPart[];
  readonly evidence: readonly string[];
}

export type AuraHelperBudgetId =
  | "physicsPlayground"
  | "particleFountain"
  | "solarSystem"
  | "dataBars3D"
  | "neonTunnel"
  | "miniGolfHole"
  | "materialSwatches"
  | "cityBlock"
  | "lowPolyHumanoid"
  | "primitiveHumanoid"
  | "productStage";

export interface AuraHelperPerformanceBudget {
  readonly helper: AuraHelperBudgetId;
  readonly maxDrawCalls: number;
  readonly maxNodes: number;
  readonly targetFpsP50: number;
  readonly maxBundleBytes?: number;
  readonly evidence: string;
}

export type AuraSceneNode =
  | AuraModelNode
  | AuraPrimitiveNode
  | AuraGroupNode
  | AuraLightNode
  | AuraEffectNode
  | AuraInteractionNode
  | AuraLabelNode
  | AuraEnvironmentNode
  // threejs-parity (§5.0): line/points/sprite compile to a
  // `parity-not-implemented` (A3D_PARITY_LINES) validate error until L6 lands;
  // `batched` is live under A3D_PARITY_BATCHING (parity-L5 `batchedNodeHandler`).
  | AuraLineNode
  | AuraPointsNode
  | AuraSpriteNode
  | AuraBatchedNode
  // threejs-parity L7 (SC-01/AD-15): cube-camera + mirror surface nodes compile
  // through `compiler/paritySurfaces.ts` into renderer-owned captures.
  | import("./cameras.js").AuraCubeCameraNode
  | import("./gaussianSplat.js").AuraGaussianSplatNode
  | import("./scalarVolume.js").AuraScalarVolumeNode
  | import("./surfaces.js").AuraMirrorSurfaceNode
  | import("./surfaces.js").AuraGlassSurfaceNode
  // threejs-parity AD-15 (P2): lens flare, compiled per frame by `compiler/lensFlare.ts`.
  | import("./lensFlare.js").AuraLensFlareNode;

export interface AuraModelNode extends AuraTransformSpec {
  readonly kind: "model";
  readonly lod?: AuraModelOptions["lod"];
  readonly collider?: AuraModelOptions["collider"];
  /** `OPTION_IGNORED` notes for options the builder does not read; the compiler reports each as an `option-ignored` degradation. */
  readonly ignoredOptions?: readonly string[];
  readonly name?: string;
  readonly asset: AuraAssetRef<"model">;
  readonly material?: AuraMaterialSpec;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly visible: boolean;
  /** P2 model instancing (muse3jsparity-PRD): per-instance transforms consumed at mount exactly like primitive nodes. */
  readonly instances?: readonly AuraTransformSpec[];
  readonly instanceColors?: readonly AuraColor[];
  /** GU47 E-D: what `instanceColors` multiply; stamped by `instances.model({ instanceColorTarget })` (lane E-G). Absent = `"base"`. */
  readonly instanceColorTarget?: AuraInstanceColorTarget;
  /** Per-instance distance LOD of `instances.model({ lod })`: level `k` draws while the instance is within `levels[k].maxDistance`. */
  readonly instanceLod?: { readonly levels: readonly { readonly maxDistance: number }[]; readonly hysteresis?: number };
  /**
   * `instances.model` draw options (`static`, `chunkSize`, `shadowLod`, `impostor`, `maxInstancesPerDraw`), normalized.
   * Present only when one is set; the production render input then draws the batch through
   * `instances-model/InstancedModelBatching.ts`.
   */
  readonly instanceBatching?: import("../../instances-model/InstancedModelBatching.js").AuraInstanceBatchingSpec;
  /** P2 culling telemetry stamped by `instances.model`: centroid + bounding radius over instance positions. */
  readonly instanceCulling?: { readonly instanceCount: number; readonly centroid: AuraVec3; readonly boundingRadius: number; readonly cullable: true };
  /** P2 D1 fallback diagnostic stamped by `instances.model` when the material is not instancing-aware. */
  readonly instancedModelWarning?: string;
  /** S5-WP19-04: `OPTION_IGNORED` notes for options `instances.model` accepts but the runtime does not apply; reported like `ignoredOptions`. */
  readonly unappliedOptions?: readonly string[];
  readonly role?: AuraModelRole;
  readonly scaleMode?: AuraModelScaleMode;
  readonly targetHeight?: number;
  readonly targetMaxDimension?: number;
  readonly targetLength?: number;
  readonly animation?: AuraAnimationSpec;
  readonly interaction?: AuraInteractionSpec;
  readonly physics?: AuraNodePhysicsSpec;
  readonly hiddenNodeNames?: readonly string[];
  readonly nodeTransforms?: Readonly<Record<string, AuraModelNodeTransform>>;
  readonly materialOverrides?: readonly import("../../contracts/materials").AuraModelMaterialOverride[];
  readonly variant?: string;
  readonly runtime?: AuraRuntimeNodeSpec;
  /** Wrinkle-detail hook; see `AuraModelOptions.wrinkle`. */
  readonly wrinkle?: WrinkleMapHook;
  /**
   * Lights authored inside the model file join the scene; see `AuraModelOptions.embeddedLights`. Recorded only when on.
   *
   * @example
   * import { model } from "@aura3d/engine";
   *
   * const node = model(model.unverifiedUrl("/models/lamp.glb"), { embeddedLights: true }).toJSON();
   * console.log(node.embeddedLights === true);
   */
  readonly embeddedLights?: Exclude<AuraModelOptions["embeddedLights"], false | undefined>;
}

export interface AuraPrimitiveNode extends AuraTransformSpec {
  readonly kind: "primitive";
  readonly primitive: AuraBuiltinPrimitive | "custom";
  /** `OPTION_IGNORED` notes for options the builder does not read; the compiler reports each as an `option-ignored` degradation. */
  readonly ignoredOptions?: readonly string[];
  readonly name?: string;
  readonly material?: AuraMaterialSpec;
  readonly size?: number | AuraVec3;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  readonly animation?: AuraAnimationSpec;
  readonly interaction?: AuraInteractionSpec;
  readonly physics?: AuraNodePhysicsSpec;
  readonly runtime?: AuraRuntimeNodeSpec;
  readonly instances?: readonly AuraTransformSpec[];
  readonly instanceColors?: readonly AuraColor[];
  readonly instanceAttributes?: readonly import("./instanceAttributes.js").InstanceField[];
  /** GU47 E-D: what `instanceColors` multiply; stamped by `instances.*({ instanceColorTarget })` (lane E-G). Absent = `"base"`. */
  readonly instanceColorTarget?: AuraInstanceColorTarget;
  readonly geometry?: AuraCustomGeometrySpec;
  readonly text3D?: Omit<AuraText3DGeometry, "geometry">;
  readonly lod?: AuraRootLodSpec;
  /** threejs-parity SG-03: per-kind generator params for the widened primitive union. */
  readonly params?: AuraPrimitiveParams;
}

export interface AuraGroupNode extends AuraTransformSpec {
  readonly clippingGroup?: import("./clipping").AuraClipGroup;
  readonly bundleGroup?: { readonly revision: number };
  readonly kind: "group";
  readonly name?: string;
  readonly children: readonly AuraSceneNode[];
  readonly animation?: AuraAnimationSpec;
  readonly character?: AuraCharacterRigSpec;
  readonly runtime?: AuraRuntimeNodeSpec;
}

export type AuraLightType = "ambient" | "directional" | "point" | "studio" | "rect" | "softbox" | "spot" | "hemisphere" | "probe";

export interface AuraLightNode extends AuraTransformSpec {
  readonly runtime?: AuraRuntimeNodeSpec;
  readonly kind: "light";
  readonly light: AuraLightType;
  readonly name?: string;
  readonly color?: AuraColor;
  readonly intensity: number;
  readonly width?: number;
  readonly height?: number;
  /** Rect/softbox emission from both sides; omitted is one-sided. */
  readonly twoSided?: boolean;
  /**
   * Rect lights (`lights.area({ shape })`): emitter shape inside the `width` x `height` bounding rectangle. `disc` is
   * the inscribed ellipse, `sphere` a sphere of radius `width / 2`, `tube` a capsule along `areaRight` of segment
   * length `width` and radius `height / 2`. Omitted is `rect`.
   */
  readonly areaShape?: "rect" | "disc" | "sphere" | "tube";
  /** Rect lights: the emitter's right axis (the tube axis), world space. Omitted derives it from the direction. */
  readonly areaRight?: AuraVec3;
  /** Rect lights: specular anisotropy along `areaRight` in [-0.95, 0.95] (`lights.area({ anisotropic })`). */
  readonly anisotropy?: number;
  /** Rect lights: emission texture multiplied into the light's colour over the emitter (`lights.area({ textured })`). */
  readonly areaTexture?: AuraTextureRef;
  /** Directional/spot target, resolved in world space each frame. Coincident positions use the mount direction. */
  readonly targetHandle?: Pick<import("./types/runtime.js").AuraRuntimeNodeHandle, "id">;
  readonly target?: AuraVec3;
  readonly angle?: number;
  readonly penumbra?: number;
  readonly distance?: number;
  readonly decay?: number;
  /** C-10 (PR 0a): source power in lumens (point/spot). */
  readonly power?: number;
  /**
   * World-space SH9 coefficients in interleaved RGB order (27 numbers).
   * The default is incident radiance. Irradiance inputs are already cosine-convolved.
   */
  readonly sh?: readonly number[];
  readonly shSpace?: "radiance" | "irradiance";
  readonly photometricProfile?: import("../../contracts/lighting").AuraPhotometricProfile;
  readonly projectedImage?: import("../../contracts/lighting").AuraProjectedLightImage;
  /** C-10 (PR 0a): shadow options; boolean stays accepted. */
  readonly shadow?: boolean | import("../../contracts/lighting").AuraLocalShadowOptions | import("../../contracts/lighting").AuraDirectionalShadowOptions;
}

export type AuraEffectType =
  | "fog" | "bloom" | "rain" | "particles" | "ambient-occlusion" | "contact-occlusion" | "indirect-light"
  | "virtual-shadow-maps" | "shadow-atlas" | "ray-traced-shadows"
  | "color-grade" | "anti-alias" | "outline" | "film-grain"
  | "screen-space-reflections" | "depth-of-field" | "motion-blur" | "volumetric-fog" | "god-rays" | "snow"
  | "flipbook-sprite" | "light-beam" | "fogVolume"
  | "pixelation" | "halftone" | "dot-screen" | "glitch" | "transition" | "lens-dirt" | "mask" | "clear-mask" | "afterimage"
  /**
   * Scene-lighting systems consumed by the renderer's forward lighting, not by the post chain:
   * `lighting.clustered` (froxel light culling options), `effects.globalIllumination({ model: "ddgi" | "auto" })`
   * (ray-traced irradiance probes), `lighting.bakeLightMap` (baked indirect lightmaps) and
   * `lighting.radianceCache` (world-space voxel radiance cache) and `effects.voxelReflections({ fallbackWithSsr: false })`.
   */
  | "clustered-lighting" | "global-illumination" | "lightmap-bake" | "radiance-cache" | "voxel-reflections";

export type AuraParticleMaterialMode = "additive-glow" | "soft-alpha" | "spark" | "smoke" | "splash" | "dust" | "star";

export interface AuraEffectNode extends AuraTransformSpec {
  readonly kind: "effect";
  readonly effect: AuraEffectType;
  readonly name?: string;
  readonly animation?: AuraAnimationSpec;
  readonly intensity?: number;
  /** Scalar post-effect or particle size, particle size range, or fog volume full extents. */
  readonly size?: number | readonly [number, number] | AuraVec3;
  /** Native display-space effect parameters. */
  readonly angle?: number;
  readonly strength?: number;
  readonly seed?: number;
  readonly texture?: AuraTextureRef;
  readonly progress?: number;
  readonly transitionFrom?: AuraTextureRef;
  readonly mask?: AuraTextureRef;
  readonly softness?: number;
  readonly cutoff?: number;
  readonly invert?: boolean;
  readonly opacity?: number;
  readonly decay?: number;
  readonly density?: number;
  readonly color?: AuraColor;
  /** Color of occluded silhouettes in a targeted outline. Requires scene depth. */
  readonly hiddenInkColor?: AuraColor;
  readonly speed?: number;
  readonly wind?: AuraVec3;
  readonly particleCount?: number;
  readonly emitter?: "fountain" | "swirl" | "ambient";
  readonly radius?: number;
  readonly height?: number;
  readonly threshold?: number;
  readonly antiBlowout?: boolean;
  readonly maxIntensity?: number;
  /** Bloom spread in [0, 1] on the v2 post chain (replaces the deprecated bloom `radius`). */
  readonly scatter?: number;
  /** Native bloom path (muse3jsparity-PRD A1): performance keeps the legacy single-scale ping-pong; balanced/cinematic use the mip pyramid. */
  readonly quality?: "performance" | "balanced" | "cinematic";
  /** HDR bright-extract knee width in [0, 0.5]; 0 keeps the hard threshold step. */
  readonly softKnee?: number;
  /** LDR composite highlight shoulder in [0, 1]; 0 keeps the legacy clamp. */
  readonly shoulder?: number;
  /** Color-grade exposure multiplier (muse3jsparity-PRD A3). */
  readonly exposure?: number;
  /** Color-grade contrast around mid-grey (muse3jsparity-PRD A3). */
  readonly contrast?: number;
  /** Color-grade saturation multiplier (muse3jsparity-PRD A3). */
  readonly saturation?: number;
  /**
   * Color-grade shadow-range multiplier (scalar, or per channel through `effects.colorGrade`): the S10 linear grade
   * weights it by a log-luminance shadow mask (`hdrGradeUniforms.ts`) on WebGL2 and WebGPU. The legacy chains
   * (`compat.post: "3.0"`, A3D_QR_POST off) run the same linear grade before tone mapping, so it renders on every chain.
   */
  readonly shadows?: number;
  /** Color-grade highlight-range multiplier, applied by the S10 linear grade like `shadows` (every post chain). */
  readonly highlights?: number;
  /** S10b display grade, supplied as a served cube, a typed asset reference or a baked table. */
  readonly lut?: string | AuraAssetRef<"lut"> | import("@aura3d/assets/importers").BakedColorLut;
  /** Effect-specific anti-aliasing, ambient occlusion or indirect light mode. */
  readonly mode?: "sao" | "gtao" | "ssao" | "screen" | "fxaa" | "taa" | "ssaa" | "off";
  /** SSAA draws 2^sampleLevel subpixel samples per simulation frame (0–5, default 2). */
  readonly sampleLevel?: number;
  /** Select FXAA even on a multisample-capable tier. */
  readonly exact?: boolean;
  /** SMAA edge signal. Default is max color and alpha contrast. */
  readonly edgeMode?: "color" | "luma" | "alpha";
  /** Combine SMAA with the view's jittered temporal resolve. */
  readonly jittered?: boolean;
  /**
   * CCR-03-3 (additive, PRD-03): the option keys the caller actually passed to
   * the effect factory. Inert — never consumed by the legacy bridge; the v2
   * bridge and flag-on tier-AA resolution use it to tell authored fields from
   * factory defaults (e.g. an `antiAlias` node whose `postAuthored` lacks
   * `mode` counts as `auto`).
   */
  readonly postAuthored?: readonly string[];
  /**
   * PRD-03 §7.1 (additive): the authored bloom `intensity` before the legacy
   * `antiBlowout`/`maxIntensity` cap. Present only when the cap changed the
   * value. Inert on the legacy bridge; the v2 chain (flag `A3D_QR_POST`)
   * maps `antiBlowout`/`maxIntensity` to `clampLuminance` instead of capping
   * intensity, so it composites this value.
   */
  readonly postIntensity?: number;
  /**
   * CCR-03-11 (additive, PRD-03 §8.8): motion-blur v2 fields. `shutter` is the
   * exposure fraction override (falls back to `intensity`); `samples` is the
   * 8|12|16 set, `tileSize` 16|20, `timeScale` the C-23 per-node scale. The
   * factory in `nodes/effects.ts` (lane-07 file) passes them through.
   */
  readonly shutter?: number;
  readonly samples?: number;
  readonly tileSize?: number;
  readonly timeScale?: number;
  /** CCR-03-11 §8.3: AO/CO falloff exponent + multi-bounce flag for the v2 GTAO bag. */
  readonly falloff?: number;
  readonly multiBounce?: boolean;
  /** Spiral obscurance bias and depth discontinuity cutoff, in scene units. */
  readonly bias?: number;
  readonly depthCutoff?: number;
  readonly thickness?: number;
  readonly distanceExponent?: number;
  readonly normalSource?: "depth" | "shading";
  readonly output?: "raw" | "filtered" | "composite";
  readonly directions?: 2 | 4;
  readonly steps?: 4 | 6;
  readonly noiseSeed?: number;
  readonly minDistance?: number;
  readonly maxDistance?: number;

  /** Screen-space indirect light receiver reflectance and offscreen irradiance. */
  readonly diffuseColor?: AuraColor;
  readonly probeColor?: AuraColor;
  /** CCR-03-11 §8.9: metric DoF controls — metres, f-stop, focal length (mm). */
  readonly focusDistance?: number;
  readonly fStop?: number;
  /** Sensor height in mm, 1–100 (24 by default). Lens bounds are 0.01–1000 mm,
   * f/0.1–128, focus beyond focal length + 1 mm and at most 100 km, CoC 0–64 px. */
  readonly sensorHeightMm?: number;
  readonly focalLength?: number;
  /** CCR-03-11 §8.6: authored TAA sharpening override (defaults 0.2 at Ultra). */
  readonly sharpness?: number;
  /** Outline width in pixels, 1-6 (muse3jsparity-PRD A3). */
  readonly width?: number;
  /** Depth-of-field focus as a linear-distance fraction, 0 = near, 1 = far (muse3jsparity-PRD A3). */
  readonly focus?: number;
  /** Depth-of-field blur-band width derived control in [0, 1] (muse3jsparity-PRD A3). */
  readonly aperture?: number;
  /** Depth-of-field maximum blur radius in pixels (muse3jsparity-PRD A3). */
  readonly maxBlur?: number;
  /** Volumetric-fog quality (muse3jsparity-PRD A5): "off" keeps forward exp2 fog only, never submits the inscatter pass. */
  readonly volumetricQuality?: "off" | "balanced" | "quality" | "ultra";
  /**
   * Volumetric-fog light anchor. Two numbers: a radial anchor in UV for the forward inscatter (muse3jsparity-PRD A5;
   * defaults to the upper third). Three numbers (GU47 pass 4): a world point the v2 god-ray stage projects each frame
   * (default: the strongest directional key's direction). Each consumer ignores the other form.
   */
  readonly lightPosition?: readonly [number, number] | readonly [number, number, number];
  /** Volumetric height falloff (muse3jsparity-PRD A5); 0 disables the height gate. */
  readonly heightFalloff?: number;
  /** Volumetric height reference in world units (muse3jsparity-PRD A5). */
  readonly heightReference?: number;
  /** Lane 514 `effects.godRays`: unit direction TOWARD the light for the S4 stage when the source is a directional light. */
  readonly godRayShadow?: "sun";
  readonly godRayDirection?: AuraVec3;
  readonly emissionRate?: number;
  readonly gravity?: number;
  readonly groundCollision?: boolean;
  readonly lifetimeColorRamp?: readonly AuraColor[];
  readonly materialMode?: AuraParticleMaterialMode;
  readonly texturedBillboard?: boolean;
  readonly sizeOverLife?: readonly number[];
  readonly alphaOverLife?: readonly number[];
  readonly velocityOverLife?: readonly number[];
  readonly turbulence?: number;
  readonly noise?: number;
  readonly splashes?: boolean;
  readonly mist?: boolean;
  /** Flipbook sprite sheet columns (muse3jsparity-PRD D4); validated fail-loud by resolveFlipbookUv. */
  readonly spriteColumns?: number;
  /** Flipbook sprite sheet rows (muse3jsparity-PRD D4). */
  readonly spriteRows?: number;
  /** Flipbook playback rate in frames per second (muse3jsparity-PRD D4). */
  readonly frameRate?: number;
  /** Light-beam start point in world units (muse3jsparity-PRD D4). */
  readonly from?: AuraVec3;
  /** Light-beam end point in world units (muse3jsparity-PRD D4). */
  readonly to?: AuraVec3;
  /** Light-beam width in world units (muse3jsparity-PRD D4). */
  readonly widthWorld?: number;
  /** Light-beam quad-strip segment count (muse3jsparity-PRD D4). */
  readonly segmentCount?: number;
}

export interface AuraParticleBudgetDiagnostics {
  readonly kind: "aura-particle-budget";
  readonly effectCount: number;
  readonly totalParticles: number;
  readonly estimatedDrawCalls: number;
  readonly heuristicUpdateCostMs: number;
  /** Last measured `particles` scope ms; null until a live frame reports. */
  readonly measuredUpdateMs: number | null;
  readonly modes: readonly AuraParticleMaterialMode[];
  readonly texturedBillboards: number;
}

export interface AuraLabelNode extends AuraTransformSpec {
  readonly kind: "label";
  readonly label: "billboard" | "anchor" | "axis-tick" | "callout" | "hud";
  readonly name?: string;
  readonly text: string;
  readonly target?: string;
  /**
   * World point the label is attached to.
   *
   * `position` is where the label box sits; `anchorWorldPosition` is what a
   * leader line points at. When omitted the label anchors to its own position.
   * Both are projected every frame by the world-label layer, so a label tracks
   * its subject as the camera moves.
   */
  readonly anchorWorldPosition?: AuraVec3;
  /** Behaviour when the anchor projects outside the viewport. Defaults to "clamp". */
  readonly offscreenPolicy?: "hide" | "clamp" | "draw";
  readonly color?: AuraColor;
  readonly background?: AuraColor;
  readonly size?: number;
  readonly leader?: boolean;
  readonly screenAnchor?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  readonly occlusionAware?: boolean;
  /** What happens while something covers the subject: `"dim"` lowers the opacity (default), `"hide"` removes the label. */
  readonly occlusionPolicy?: "dim" | "hide";
  readonly collisionAvoidance?: boolean;
  readonly animation?: AuraAnimationSpec;
  readonly runtime?: AuraRuntimeNodeSpec;
}

export interface AuraEnvironmentNode {
  readonly kind: "environment";
  readonly environment: "studio" | "material-lab" | "product-hero" | "night-cinematic" | "metal-studio" | "glass-studio" | "hdri";
  readonly name?: string;
  readonly intensity: number;
  readonly color?: AuraColor;
  /**
   * B3 root HDRI input (muse3jsparity-PRD). Only meaningful with
   * `environment: "hdri"`: a Radiance `.hdr` asset ref resolved post-mount
   * through the HDR→cubemap→GGX→BRDF-LUT chain. Scalar/procedural first
   * frames stay honest; `iblPixelBacked` reports the swap.
   */
  readonly texture?: AuraAssetRef<"texture">;
  /**
   * B3 second probe slot (muse3jsparity-PRD). Optional reflection `.hdr`:
   * the diffuse/illumination term keeps sampling `texture` (roughest mip)
   * while the specular term samples `reflectionTexture` (sharper mips).
   * Absent, both terms sample `texture` (single probe).
   */
  readonly reflectionTexture?: AuraAssetRef<"texture">;
  /**
   * M3 HDRI rotation (muse3jsparity-PRD) in radians. Forwards into the
   * production HDR chain (`environmentMapRotation`); 0 keeps B3 behavior.
   */
  readonly rotation?: import("@aura3d/scene").EnvironmentRotation;
}

export type AuraSceneCategory =
  | "product"
  | "material"
  | "neon"
  | "city-night"
  | "city-day"
  | "space"
  | "physics"
  | "chart"
  | "game";

export interface AuraRendererColorManagementPreset {
  readonly kind: "aura-renderer-color-management";
  readonly workflow: "linear";
  /** Default policy in this preset, not an observation of a mounted output. */
  readonly outputColorSpace: "srgb";
  readonly toneMapping: "aces-filmic";
  readonly defaultExposure: number;
  readonly notes: readonly string[];
}

export interface AuraSceneExposurePreset {
  readonly category: AuraSceneCategory;
  readonly exposure: number;
  readonly evidence: string;
}

export interface AuraEnvironmentMapPreset {
  readonly id: AuraEnvironmentNode["environment"];
  readonly label: string;
  readonly purpose: readonly string[];
  readonly intensity: number;
  readonly color: AuraColor;
  readonly evidence: string;
}

export interface AuraRendererQualityPreset {
  readonly kind: "aura-renderer-quality";
  readonly id: "interactive" | "screenshot";
  readonly antialiasing: "msaa" | "msaa-plus-high-dpi";
  readonly shadowMap: "pcf-soft";
  readonly pixelRatio: number;
  readonly preserveDrawingBuffer: boolean;
  readonly maxRecommendedDrawCalls: number;
  readonly evidence: string;
}

export type AuraRendererQualityProfileId = "safe-basic" | "production" | "cinematic" | "experimental-webgpu";

export interface AuraRendererQualityProfile {
  readonly kind: "aura-renderer-quality-profile";
  readonly id: AuraRendererQualityProfileId;
  readonly label: string;
  readonly rendererMode: "safe-basic" | "production";
  readonly status: "supported" | "fallback-only" | "experimental";
  readonly antialiasing: "msaa" | "msaa-plus-high-dpi";
  readonly pixelRatio: number;
  readonly preserveDrawingBuffer: boolean;
  /**
   * @deprecated CCR-15-1 (PRD-15 T5.7): profile values move to lane 11's
   * `renderer.quality` surface; removed in 4.0.0. See Q-11-6.
   */
  readonly maxRecommendedDrawCalls: number;
  /**
   * @deprecated CCR-15-1 (PRD-15 T5.7): feature requests move to
   * `renderer.quality`; removed in 4.0.0. See Q-11-6.
   */
  readonly requestedFeatures: readonly string[];
  /**
   * @deprecated CCR-15-1 (PRD-15 T5.7): root-surface capability rows move to
   * `renderer.quality`; removed in 4.0.0. See Q-11-6.
   */
  readonly supportedInRoot: readonly string[];
  /**
   * @deprecated CCR-15-1 (PRD-15 T5.7): root-surface capability rows move to
   * `renderer.quality`; removed in 4.0.0. See Q-11-6.
   */
  readonly blockedInRoot: readonly string[];
  /**
   * @deprecated CCR-15-1 (PRD-15 T5.7): claim-boundary text moves to the
   * quality-level evidence surface; removed in 4.0.0. See Q-11-6.
   */
  readonly claimBoundary: string;
}

export interface AuraCreateAppRendererOptions {
  /** Borrow an existing WebGL2 context on this exact canvas until disposal. The host retains ownership. */
  readonly context?: WebGL2RenderingContext;
  /** Opt in to per-view admission of measured punctual-light profiles. Default false. */
  readonly photometricProfiles?: boolean;
  /**
   * Opt in to projected spotlight images on direct and tiled forward draws.
   * Each image uses one hash-verified, straight/opaque RGBA8 PVR level with
   * at most 1,048,576 pixels and a maximum dimension of 2048. Each view can
   * project up to eight spots within its texture unit budget. Unavailable
   * variants report a degradation or throw in strict mode. Default false.
   */
  readonly projectedSpotImages?: boolean;
  /**
   * @deprecated CCR-15-1 (PRD-15 T4.5): use `quality` for feature levels.
   * Removed in 4.0.0 — under A3D_QR_STRICT it throws `AuraMigrationError`.
   */
  readonly mode?: "safe-basic" | "production";
  /**
   * @deprecated CCR-15-1 (PRD-15 T4.5): no fallback renderer exists; use
   * `quality` for feature levels. Removed in 4.0.0 — under A3D_QR_STRICT it
   * throws `AuraMigrationError`.
   */
  readonly fallback?: "safe-basic";
  readonly qualityProfile?: AuraRendererQualityProfileId;
  /**
   * M2 texture streaming budget in bytes (muse3jsparity-PRD). Funds the
   * distance-prioritized mip residency; the unfunded tail surfaces as
   * over-budget telemetry instead of silent thrash. Default 256 MiB.
   */
  readonly textureBudgetBytes?: number;
  /**
   * Opt in to device-local GPU residency for static glTF textures with decoded
   * 2D mip bytes. KTX2 data is fetched and transcoded before residency begins;
   * this does not enable network-range streaming. Source-backed images use
   * ordinary uploads, reported as unmanaged, under the same device byte cap.
   * A semantic one-pixel fallback is charged until a resident mip is ready.
   */
  readonly textureResidency?: { readonly budgetBytes: number };
  /**
   * Optional per-device sampled-texture admission limits. The device may
   * downscale newly admitted textures or reject them when they cannot fit.
   * `textureBudgetBytes` above remains observation-only.
   */
  readonly textureBudgetPolicy?: {
    readonly maxBytes?: number;
    readonly maxDimension?: number;
  };
  /** Select a native drawing path and whether an unsupported request may fall back. */
  readonly drawingPath?: {
    readonly mode: "forward" | "deferred" | "meshlet" | "visibility";
    readonly allowFallback?: boolean;
  };
  /**
   * Bloom pass fusion under `quality: "auto"` / `"cinematic"` (`production` never fuses). `"separable"` (default) keeps the
   * draw-removing folds that add no fill; `"fused-2d"` blurs mips 1..4 in one 2-D pass each and is opt-in until a real-GPU
   * receipt exists. `?aura3d-bloom-fusion=` overrides. Reported as `diagnostics().renderPath.bloomFusion`.
   */
  readonly bloomFusion?: import("@aura3d/rendering/contracts").AuraBloomFusion;
  // C-38 additions (PR 0a, all optional)
  readonly quality?: unknown /* C-27 AuraQualityOptions (prd11) */;
  readonly output?: import("../../contracts/output").AuraOutputOptions;
  /**
   * Canvas resolution policy. `pixelRatio` (a number, or `"device"` for `min(devicePixelRatio, cap)`) sets the backing
   * ratio and `maxPixelRatio` narrows the tier cap; a top-level `pixelRatio` option still wins. `dynamic` (default true)
   * lets the runtime quality governor lower the render scale under load; `false` keeps the backing size fixed.
   * `minRenderScale` floors that automatic scale, `targetFrameMs` is the governor's frame budget when `targetFrameRate`
   * is unset, and `allowSubCssResolution` (default false) lets the scale fall below one backing pixel per CSS pixel.
   */
  readonly resolution?: import("@aura3d/rendering").AuraResolutionOptions | AuraUncheckedRendererValue;
  /**
   * Forward-target multisampling: `4` (or `true`) asks for 4x MSAA, `1` (or `false`) for none. The request pins the
   * sample count the post chain resolves (on both backends) and the canvas `antialias` attribute on the direct path.
   * A 4x request the tier or the pixel guard cannot honour falls back to SMAA and is reported in
   * `diagnostics().rendererMount.msaa` (and as an `MSAA_REQUEST_UNAVAILABLE` warning). Unset keeps the tier default.
   */
  readonly msaa?: AuraRendererMsaaOption | AuraUncheckedRendererValue;
  /**
   * Warm shader programs and native pipelines after the renderer mounts and before the first frame is presented, so the
   * first frame (and `readiness({ stage: "first-frame" })`) is not reached on a cold shader cache. `true` warms the
   * mounted scene; an options object also warms anticipated light counts / fog-environment combinations and sets the
   * time limit (default 15 s). Works on WebGL2 (programs) and WebGPU (render pipelines). The outcome is
   * `diagnostics().rendererMount.precompile`; a failure fails the mount under `strictMount`, otherwise it is a
   * `RENDERER_PRECOMPILE_FAILED` warning and the first frame compiles on demand.
   */
  readonly compile?: boolean | import("@aura3d/rendering").RendererPrecompileOptions | AuraUncheckedRendererValue;
  /**
   * Fail the mount on its first error: a renderer mount failure, a mount-time degradation from the scene compile, a
   * failed `compile` warmup, or a first frame that fails or times out. `app.ready()` then rejects with an
   * `AuraRuntimeError("renderer-mount-failed")` and the error overlay is shown. Unlike the app-wide `strict`, it does
   * not make colour parsing strict, throw on later shader failures or degradations, or raise migration errors.
   * Default: `strict` (then `A3D_QR_STRICT`).
   */
  readonly strictMount?: boolean;
  /**
   * GPU debugging aids, off by default. `true` turns on both. `labels`: WebGPU passes run inside named debug groups
   * (visible in browser GPU captures); WebGL2 has no label API, so `diagnostics().rendererMount.debug.labels` reports
   * `"unsupported"` there. `validation`: WebGL2 checks `gl.getError()` after every upload and draw; WebGPU wraps every
   * frame in a validation error scope and listens for uncaptured errors. Errors go to `diagnostics().errors`. Both cost
   * frame time (validation forces GPU syncs on WebGL2), so keep them to debugging sessions.
   */
  readonly debug?: boolean | AuraRendererDebugOptions | AuraUncheckedRendererValue;
  readonly renderScale?: number;
  /** WebGL2 is the default; auto tries WebGPU first. */
  readonly backend?: "webgl2" | "webgpu" | "auto";
  /** Whether an unavailable requested backend may fall back to WebGL2. */
  readonly allowFallback?: boolean;
  /** Required WebGPU adapter features, checked before device initialization. */
  readonly requiredFeatures?: readonly string[];
  readonly adaptive?: unknown /* prd11 */;
  /** Automatic quality only. "p95" retains the 6.0 trimmed mean. "p95-120" uses the rolling 120-frame p95. */
  readonly runtimeQualityPolicy?: "p95" | "p95-120" | "legacy" | "off";
  readonly targetFrameRate?: number;
  readonly batching?: unknown /* prd11 */;
  readonly vfx?: unknown /* C-20 (prd07) */;
  readonly vfxOverrides?: Readonly<Record<string, unknown>>;
  readonly skinnedShadows?: boolean /* C-19 (prd06) */;
  readonly morph?: "gpu" | "cpu" /* C-19 (prd06) */;
  readonly skinnedPbr?: "unified" | "fork" /* C-19 (prd06) */;
  readonly materialStrictness?: "warn" | "strict" /* C-15 (prd04) */;
  /** What to do with a draw whose shader failed to compile/link: `skip` (default, plus a diagnostic), `magenta` (flat debug colour; default with `?diag=1`) or `throw` (strict). */
  readonly shaderFailures?: "skip" | "magenta" | "throw";
  readonly materialModel?: "legacy" | "physical-r185" /* C-15 (prd04) */;
  readonly transmission?: "auto" | "env" | "off" /* C-15 (prd04) */;
  readonly alphaToCoverage?: boolean /* C-15 (prd04) */;
  readonly debugView?: import("../../contracts/materials").AuraRendererMaterialOptions["debugView"];
}

export interface AuraBackendSelectionDiagnostics {
  readonly requested: "webgl2" | "webgpu" | "auto";
  readonly active: "webgl2" | "webgpu";
  readonly fallbackReason?: string;
  readonly missingFeatures: readonly string[];
  readonly deviceLost: boolean;
}

/**
 * Whole-frame timing of one inspected render call. `gpuMs` is the sum of
 * consecutive non-overlapping timer-query ranges (views plus non-view work);
 * it is null with `gpuReason` when unsupported, pending or discarded.
 */
export interface AuraRendererFrameTiming {
  /** WebGPU render and compute timestamps for this exact inspected device frame. */
  readonly nativePasses?: NonNullable<ReturnType<import("@aura3d/rendering").Renderer["getFrameInspectionHistory"]>[number]["gpuViewTiming"]>["nativePasses"];
  readonly frameNumber: number;
  readonly cpuMs: number | null;
  readonly gpuMs: number | null;
  readonly gpuReason?: string;
  readonly views: readonly { readonly viewId: string | number; readonly gpuMs: number | null }[];
}

/**
 * The renderer section of app diagnostics (`app.diagnostics().renderer`): renderer mode and quality profile, scene
 * category, exposure and tone mapping, and the state of bloom, shadows, occlusion, fog, post-processing, the
 * environment, text and the texture budget, with warnings. Fields named `requested` describe what the scene asks for;
 * `runtime.mounted` and the `rendered`, `mapSampled` and `pixelBacked` flags describe what a mounted renderer
 * reported.
 */
export interface AuraRendererDiagnosticReport {
  /** Present only for an explicit request to capture linear radiance and object IDs. */
  readonly frameCapture?: "pending" | "available" | "unavailable";
  readonly deviceCapabilities?: RenderDeviceDiagnostics["deviceCapabilities"];
  readonly passSurfaces?: RenderDeviceDiagnostics["passSurfaces"];
  /** Frame-wide device totals and per-view material guide execution. Draw IDs are bounded forward candidates. */
  readonly frameResources?: {
    readonly frameNumber: number;
    readonly submitted: boolean;
    readonly passes: readonly string[];
    readonly bytes: number | null;
    readonly programCompileCount: number | null;
    readonly cpuTimeMs: number | null;
    readonly gpuTimeMs: number | null;
    readonly gpuTimeReason: string | null;
    readonly views: readonly {
      readonly view: string | number;
      readonly drawIds: readonly string[];
      readonly requested: boolean;
      readonly resolved: boolean;
      readonly executed: boolean;
      readonly reason: string | null;
    }[];
  };
  readonly kind: "aura-renderer-diagnostics";
  readonly backendSelection?: AuraBackendSelectionDiagnostics;
  /** Skipped forward draws from the latest render, with a bounded list of the affected draws. */
  readonly pendingProgramDraws?: RenderDeviceDiagnostics["pendingProgramDraws"];
  readonly runtimeQuality?: Pick<import("@aura3d/rendering").RuntimeQualityCanvasState, "rung" | "decisions">;
  /** Latest whole-frame CPU/GPU timing from the mounted renderer's inspector. */
  readonly frameTiming?: AuraRendererFrameTiming;
  /**
   * Negotiated production root-camera depth; this is not pixel-backed
   * evidence. A mounted runtime reports the renderer's active frame convention
   * (including the device-negotiated reversed-Z `precision`).
   */
  readonly depth?: import("@aura3d/rendering").DepthConvention;
  readonly colorManagement: AuraRendererColorManagementPreset;
  readonly rendererMode: "safe-basic" | "production";
  readonly fallbackMode?: "safe-basic";
  readonly qualityProfile: AuraRendererQualityProfile;
  readonly sceneCategory: AuraSceneCategory;
  readonly exposure: AuraSceneExposurePreset;
  readonly toneMapping: "aces-filmic";
  /** Device-observed canvas color space, or unknown when it cannot be verified.
   * This is not a claim about physical display capabilities or pixels. */
  readonly outputColorSpace: "srgb" | "display-p3" | "unknown";
  readonly linearWorkflow: true;
  readonly bloom: {
    readonly enabled: boolean;
    readonly rendered: boolean;
    readonly intensity: number;
    readonly threshold: number;
    readonly radius: number;
    readonly antiBlowout: boolean;
    readonly quality?: "performance" | "balanced" | "cinematic";
  };
  readonly shadows: {
    /** True only when a mounted runtime actually sampled a shadow map. */
    readonly enabled: boolean;
    /** The scene asked for shadows: a shadow-casting light was collected. */
    readonly requested: boolean;
    /** A shadow depth target was allocated and rendered by the device. */
    readonly mapRendered: boolean;
    /** A shader actually bound and sampled the shadow map. */
    readonly mapSampled: boolean;
    readonly mapSize?: number;
    readonly label?: string;
    readonly nativeShadowMapBindings: number;
    readonly shadowRenderTargetsAllocated: number;
    /** Submitted cascade matrices/point atlas state; null before a real shadow frame. */
    readonly observed: Readonly<Record<string, unknown>> | null;
    readonly contactShadows: number;
    readonly mapType: "pcf-soft";
    /**
     * N1 authored spot shadow state (muse3jsparity-PRD). `requested` is the
     * author intent (`lights.spot({ shadow: true })` winning the caster
     * slot); `spotPixelBacked` additionally requires the device-observed
     * map signals — never declared from intent alone.
     */
    readonly spot?: {
      readonly requested: boolean;
      readonly casterIsSpot: boolean;
      readonly casterName?: string;
      readonly angle?: number;
      readonly penumbra?: number;
      readonly range?: number;
      readonly atlasResolution?: number;
      readonly atlasReason?: string;
      readonly spotPixelBacked: boolean;
      readonly reason: string;
    };
  };
  readonly occlusion: {
    readonly enabled: boolean;
    readonly contactOcclusion: boolean;
    readonly ambientOcclusion: boolean;
    readonly evidence: string;
  };
  readonly fog: {
    readonly enabled: boolean;
    readonly density: number;
    readonly preset: "none" | "depth" | "volumetric";
  };
  readonly postprocess: {
    readonly enabled: boolean;
    readonly requested: boolean;
    readonly renderPass: boolean;
    readonly outputPass: boolean;
    readonly bloomPass: boolean;
    readonly ambientOcclusionPass: boolean;
    readonly contactOcclusionReceiver: boolean;
    readonly pixelBacked: boolean;
    readonly runtimeStatus: "not-mounted" | "active" | "fallback" | "disabled";
    readonly requestedPasses: readonly string[];
    readonly actualPasses: readonly string[];
    readonly fallbackPasses: readonly string[];
    /** Device-observed render-target format used by the mounted composer. */
    readonly targetFormat?: "rgba8" | "rgba16f" | "rgba32f";
    /** Device-observed postprocess execution path (muse3jsparity-PRD A1). */
    readonly executionMode: RendererPostprocessExecutionMode | "unknown";
    readonly evidence: string;
  };
  readonly runtime: {
    readonly mounted: boolean;
    readonly backend: "scene-plan" | "webgl2-agent-runtime" | "production-runtime";
    readonly postprocessVerified: boolean;
    readonly passNames: readonly string[];
    readonly warnings: readonly string[];
    readonly nativeInstancedSubmissions: number;
    readonly nativeTemporalPasses?: number;
    readonly nativeTemporalBindings?: number;
    readonly submittedObjects: number;
    readonly visibleObjects: number;
    readonly culledObjects: number;
    readonly frustumTestedObjects: number;
    /** Most recent native bloom execution observed on the device (muse3jsparity-PRD A1); null until a native bloom pass runs. */
    readonly bloom: RenderDeviceDiagnostics["bloom"];
    /** C3 sampler anisotropy telemetry: uploads issued and device maximum (1 when unsupported). */
    readonly samplerAnisotropyUploads?: number;
    readonly maxTextureAnisotropy?: number;
    /**
     * Ray-traced scene lighting (`effects.globalIllumination` DDGI, `lighting.radianceCache`, `effects.voxelReflections`,
     * `lighting.bakeLightMap`): where rays are traced (`"webgpu-compute"` or `"cpu"`), the scene BVH, GPU timing and
     * per-system state including the DDGI convergence metric `ddgi.relativeChange`. Null without those nodes.
     */
    readonly sceneLighting?: AuraSceneLightingReport | null;
    readonly lodSelections: readonly {
      readonly nodeName: string;
      readonly levelIndex: number;
      readonly levelName: string;
    }[];
    /** C1 per-material textured diagnostics; pixelBacked only after the post-mount upgrade swaps materials. */
    readonly texturedMaterials: readonly {
      readonly nodeName: string;
      readonly levelName: string;
      readonly status: "none" | "pending" | "textured" | "fallback";
      readonly slots: readonly string[];
      readonly pixelBacked: boolean;
      readonly warnings: readonly string[];
      /** GU47 e6: last step the textured upgrade reached (`start`, `fetch <url>`, `decoded`, `done`, `failed`). */
      readonly stage?: string;
      /** GU47 e6: ms since the upgrade started, present only while `status` is `pending`. */
      readonly pendingMs?: number;
    }[];
  };
  readonly environment: {
    readonly enabled: boolean;
    readonly preset?: AuraEnvironmentNode["environment"];
    readonly intensity?: number;
    readonly evidence: string;
    /** B3: true only after the HDRI chain swaps the live lighting object. */
    readonly iblPixelBacked: boolean;
    readonly hdriStatus: "none" | "pending" | "ready" | "fallback";
    /** Compiled environment-probe state, including explicit scene captures. */
    readonly probeStatus?: "pending" | "ready" | "fallback";
    /** Bound cube label, e.g. env-neutral-floor before the env-preset-neutral room arrives. */
    readonly probeIdentity?: string;
    readonly dualProbe?: boolean;
  };
  /**
   * G1 SDF world-text state (muse3jsparity-PRD). `textPixelBacked` is true
   * only when the atlas-derived label texture uploaded AND SDF quads were
   * submitted this frame — layout alone never backs pixels.
   */
  readonly text: {
    readonly sdfTexts: number;
    readonly textPixelBacked: boolean;
    readonly quadCount: number;
    readonly lastOpacity: number;
    readonly reason: string;
  };
  /**
   * Without `textureResidency`, this is the legacy primitive-texture plan.
   * `mode: "device-residency"` reports actual device charges and tracked
   * glTF bindings; unmanaged textures are listed separately.
   */
  readonly textures: {
    readonly mode?: "device-residency";
    readonly budgetBytes: number;
    readonly usedBytes: number;
    readonly requestedBytes: number;
    readonly overBudget: boolean;
    readonly overBudgetBytes: number;
    readonly residentEntries: number;
    readonly evictedEntries: readonly string[];
    readonly residentBytes?: number;
    readonly retiringBytes?: number;
    readonly loadingEntries?: number;
    readonly unmanagedEntries?: readonly string[];
    /** Logical textures currently served by a prepared device fallback. */
    readonly fallbackEntries?: number;
    readonly bindings?: readonly {
      readonly label: string;
      /** Finest visible source mip (0 is full resolution), null if unavailable. */
      readonly visibleMip: number | null;
      readonly fallback: boolean;
      /** Milliseconds from budget assignment to publication of the visible promotion. */
      readonly promotionLatencyMs: number | null;
    }[];
    readonly errors?: readonly string[];
  };
  readonly antialiasing: AuraRendererQualityPreset["antialiasing"];
  readonly screenshotQuality: AuraRendererQualityPreset;
  readonly materialCapabilities: AuraMaterialCapabilityDiagnostics;
  readonly warnings: readonly string[];
}

declare global {
  // Some TypeScript DOM libs expose <strong> as HTMLElement only. Agents often
  // use this element for HUD counters, so keep that code portable.
  interface HTMLStrongElement extends HTMLElement {}
}

export interface AuraInteractionNode {
  readonly kind: "interaction";
  readonly mode: "orbit" | "pointer" | "keyboard" | "drag-vector" | "click-impulse" | "hover";
  readonly target?: string;
  /** `interactions.orbit({ target: [x, y, z] })`: world point the orbit camera pivots around (applied by `scene().toJSON()`). */
  readonly targetPoint?: AuraVec3;
  /** `interactions.orbit({ position })`: world-space eye of the orbit camera. */
  readonly orbitPosition?: AuraVec3;
  /** `interactions.orbit({ autoRotate })`: orbit speed in radians per second around the pivot. */
  readonly autoRotate?: number;
  /** `OPTION_IGNORED` notes for options the builder does not read; the compiler reports each as an `option-ignored` degradation. */
  readonly ignoredOptions?: readonly string[];
  readonly vector?: AuraVec3;
  readonly impulse?: number;
  readonly selected?: string;
}

export type AuraPhysicsShapeKind = "box" | "sphere" | "capsule" | "plane";

export interface AuraNodePhysicsSpec {
  readonly type?: RigidBodyType;
  readonly shape?: AuraPhysicsShapeKind | PhysicsShape;
  readonly mass?: number;
  readonly friction?: number;
  readonly restitution?: number;
  readonly density?: number;
  readonly sensor?: boolean;
  readonly halfExtents?: AuraVec3;
  readonly radius?: number;
  readonly halfHeight?: number;
  readonly normal?: AuraVec3;
  readonly constant?: number;
}

export interface AuraPhysicsStepOptions {
  readonly dt?: number;
  readonly steps?: number;
}

export interface AuraPhysicsDebugSnapshot {
  readonly bodyCount: number;
  readonly colliderCount: number;
  readonly contactCount: number;
  readonly sleepingBodyCount: number;
  readonly lines: readonly DebugLine[];
  readonly nodes: readonly AuraSceneNode[];
}

export interface AuraPhysicsSceneSummary {
  readonly kind: "aura-physics-world";
  readonly backend: PhysicsBackendSelection;
  readonly bodies: number;
  readonly colliders: number;
  readonly contacts: number;
  readonly steps: number;
  readonly resets: number;
  readonly debugLines: number;
  readonly snapshot: PhysicsSnapshot;
}

/** Public vehicle/character aliases. Named `Aura*` so a route never imports the solver package. */
export type AuraPhysicsWheelSpec = PhysicsWheelSpec;

export type AuraPhysicsWheelTuning = PhysicsWheelTuning;

export type AuraPhysicsWheelCommand = PhysicsWheelCommand;

export type AuraPhysicsWheelState = PhysicsWheelState;

export type AuraPhysicsVehicleAxis = PhysicsVehicleAxis;

export type AuraPhysicsVehicleController = PhysicsVehicleController;

export type AuraPhysicsCharacterDescriptor = PhysicsCharacterControllerDescriptor;

export type AuraPhysicsCharacterMovement = PhysicsCharacterMovement;

export type AuraPhysicsCharacterController = PhysicsCharacterController;

export interface AuraPhysicsWorldController {
  readonly kind: "aura-physics-world";
  createBody(options?: RigidBodyDescriptor & { readonly shape?: PhysicsShape; readonly sensor?: boolean; readonly material?: ColliderDescriptor["material"]; readonly filter?: ColliderDescriptor["filter"] }): RigidBody;
  /** Resolve a live body by id; the public handle remains stable across reset. */
  getBody(id: number): RigidBody | undefined;
  createCollider(body: RigidBody | number, descriptor: ColliderDescriptor): Collider;
  createConstraint(descriptor: ConstraintDescriptor): Constraint;
  /**
   * Suspension-backed physical vehicle on a chassis body.
   *
   * The controller is replayed on `reset()`, so a restart rebuilds the wheels and
   * their tuning against the fresh world instead of leaving a stale solver handle
   * bound to a destroyed chassis.
   */
  createVehicleController(chassis: RigidBody | number, wheels?: readonly AuraPhysicsWheelSpec[]): AuraPhysicsVehicleController;
  /** Solver-backed character: grounding, slope limits, auto-step and snap-to-ground. */
  createCharacterController(body: RigidBody | number, descriptor?: AuraPhysicsCharacterDescriptor): AuraPhysicsCharacterController;
  bindNode(body: RigidBody | number, node: ScenePhysicsNode, mode?: "dynamic" | "kinematic"): void;
  unbindNode(body: RigidBody | number): void;
  step(options?: number | AuraPhysicsStepOptions): readonly CollisionEvent[];
  reset(): void;
  dispose(): void;
  contacts(): readonly Contact[];
  liveContactCount(): number;
  raycast(origin: AuraVec3, direction: AuraVec3, options?: RaycastOptions): RaycastHit | undefined;
  sphereCast(origin: AuraVec3, radius: number, direction: AuraVec3, options?: RaycastOptions): SphereCastHit | undefined;
  debug(): AuraPhysicsDebugSnapshot;
  debugNodes(): readonly AuraSceneNode[];
  snapshot(): AuraPhysicsSceneSummary;
}

export type AuraNodeInput = AuraNodeBuilder<AuraSceneNode> | AuraSceneNode;

export type AuraCameraMode = "perspective" | "orbit" | "dolly" | "follow" | "path" | "flythrough" | "orthographic" | "isometric";

export interface AuraCameraSpec {
  readonly mode: AuraCameraMode;
  readonly position?: AuraVec3;
  readonly target?: AuraVec3;
  /** Camera up direction; defaults to positive Y. */
  readonly up?: AuraVec3;
  /**
   * Camera roll in radians about the eye-to-target axis, applied to `up` when the view matrix is built (main view,
   * camera arrays, stereo eyes and the retained fast path). Same convention as `app.camera.setRoll`. 0 or unset
   * leaves the view unchanged.
   */
  readonly roll?: number;
  readonly offset?: AuraVec3;
  readonly targetOffset?: AuraVec3;
  readonly offsetMode?: "scene" | "target-yaw";
  readonly fov?: number;
  /** Focal length in millimetres overrides fov when provided. */
  readonly focalLength?: number;
  /** Film gauge in millimetres used with focalLength (default 35). */
  readonly filmGauge?: number;
  readonly filmOffset?: number;
  /** Sub-view coordinates in pixels, measured from the top left. */
  readonly viewOffset?: { readonly fullWidth: number; readonly fullHeight: number; readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /**
   * Depth convention for the whole frame (experimental for nonstandard modes:
   * source-tested only, no real-GPU evidence yet).
   * - "standard" (default): near = 0, far = 1, compare less-equal.
   * - "reversed": near = 1, far = 0, clear 0, compare greater-equal. Material
   *   depth compares stay authored in standard terms and are flipped by the
   *   renderer. Precision "full" when the device rasterizes a zero-to-one
   *   reversed projection into float depth (WebGL2 with EXT_clip_control and
   *   renderer-owned scene targets); otherwise "reduced" (no EXT_clip_control,
   *   WebGPU's in-shader clip remap, or a fixed-point canvas attachment).
   * - "logarithmic": generated programs write ln(d / near) / ln(far / near)
   *   as fragment depth on WebGL2 and WebGPU (disables early depth testing).
   *   Requires finite 0 < near < far.
   * All modes require a finite far. `allowFallback` is validated and retained.
   */
  readonly depth?: { readonly mode?: "standard" | "reversed" | "logarithmic"; readonly allowFallback?: boolean };
  /** Positive near clipping distance in world units; defaults to 0.05. */
  readonly near?: number;
  /** Far clipping distance in world units, greater than near; defaults to 100. */
  readonly far?: number;
  /**
   * SR-04: three's `camera.layers` as a bitmask. Nodes whose `layers` mask does
   * not intersect it (runtime handle `.layers`) are absent from the frame.
   * Unset = no layer filtering.
   */
  readonly layers?: number;
  readonly distance?: number;
  /** Orbit mode: orbit speed in radians per second around the target (set by `interactions.orbit({ autoRotate })`). */
  readonly autoRotate?: number;
  readonly from?: AuraVec3;
  readonly to?: AuraVec3;
  readonly seconds?: number;
  readonly targetNode?: string;
  readonly easing?: "linear" | "easeInOut";
  readonly captureTime?: number;
  readonly smoothing?: number;
  readonly subjectEmphasis?: number;
  /**
   * Half-height of the orthographic frustum, in world units.
   *
   * Orthographic projection has no field of view, so this is what sets image
   * scale: the camera sees `orthographicSize` units above and below its target
   * regardless of how far away it sits. Horizontal extent follows from the
   * viewport aspect, which keeps the image square-on rather than stretched.
   * Ignored by every perspective mode.
   */
  readonly orthographicSize?: number;
}

export interface AuraBoundsSpec {
  readonly min: AuraVec3;
  readonly max: AuraVec3;
}

export interface AuraCameraFrameAssetOptions {
  readonly targetHeight?: number;
  readonly targetMaxDimension?: number;
  readonly targetLength?: number;
  readonly position?: AuraVec3;
  readonly floorY?: number;
  readonly target?: AuraVec3;
  readonly padding?: number;
  readonly fov?: number;
  readonly azimuth?: number;
  readonly elevation?: number;
  readonly minDistance?: number;
}

export interface AuraTimelineSpec {
  readonly mode: "loop" | "once";
  readonly seconds?: number;
  readonly startTime?: number;
  readonly duration?: number;
  readonly loop?: boolean;
  readonly easing?: "linear" | "easeInOut";
  readonly captureTime?: number;
}

export type AuraEnvironmentOptions = Partial<Omit<AuraEnvironmentNode, "kind" | "environment">>;

export interface AuraRendererRuntimeObservation {
  readonly mounted: boolean;
  readonly backend: "scene-plan" | "webgl2-agent-runtime" | "production-runtime";
  /** Active canvas color space observed from this mounted device, not authored intent. */
  readonly outputColorSpace?: AuraRendererDiagnosticReport["outputColorSpace"];
  /** The renderer's active frame depth convention (clip range, storage and precision). */
  readonly depth?: import("@aura3d/rendering").DepthConvention;
  readonly frameTiming?: AuraRendererFrameTiming;
  /**
   * The post chain serving this mount: `"v2"` (default, A3D_QR_POST), `"compat-legacy"` (`compat.post: "3.0"`) or
   * `"flag-off-legacy"` (A3D_QR_POST off). Every colour-grade field renders on all three.
   */
  readonly postChain?: "v2" | "compat-legacy" | "flag-off-legacy";
  readonly postprocess: {
    readonly renderPass: boolean;
    readonly outputPass: boolean;
    readonly bloomPass: boolean;
    readonly ambientOcclusionPass: boolean;
    readonly contactOcclusionReceiver: boolean;
    readonly pixelBacked: boolean;
    readonly actualPasses: readonly string[];
    readonly fallbackPasses: readonly string[];
    readonly targetFormat?: "rgba8" | "rgba16f" | "rgba32f";
    /** Device-observed postprocess execution path (muse3jsparity-PRD A1). */
    readonly executionMode: RendererPostprocessExecutionMode | "unknown";
    /**
     * Temporal v2 stages that executed on the last frame (S5 TAA, S7 motion blur and its velocity source), read from
     * the renderer's stage trace. Absent when the frame did not enter the v2 HDR stages.
     */
    readonly temporalStages?: {
      readonly taa: boolean;
      readonly motionBlur: boolean;
      readonly motionBlurVelocity?: "object" | "override" | "camera";
    };
  };
  readonly environment?: {
    readonly enabled: boolean;
    readonly preset?: AuraEnvironmentNode["environment"] | string;
    readonly intensity?: number;
    readonly evidence: string;
    /** B3: true only after the HDRI chain swaps the live lighting object. */
    readonly iblPixelBacked?: boolean;
    readonly hdriStatus?: "none" | "pending" | "ready" | "fallback";
    readonly probeStatus?: "pending" | "ready" | "fallback";
    /** Bound cube label, e.g. env-neutral-floor before the env-preset-neutral room arrives. */
    readonly probeIdentity?: string;
    readonly dualProbe?: boolean;
    readonly hdriRotation?: number;
  };
  /**
   * Device-observed shadow-map activity. This exists because the root report
   * previously published `shadows.enabled: true` unconditionally, which is a
   * source-authored boolean rather than evidence that any shadow map was
   * rendered or sampled.
   */
  readonly shadow?: {
    readonly requested: boolean;
    readonly mapRendered: boolean;
    readonly mapSampled: boolean;
    readonly mapSize?: number;
    readonly label?: string;
    readonly nativeShadowMapBindings?: number;
    readonly shadowRenderTargetsAllocated?: number;
    readonly observed?: Readonly<Record<string, unknown>> | null;
    /**
     * N1 authored spot shadow state (muse3jsparity-PRD). `spotPixelBacked`
     * requires the device-observed map signals on a spot caster.
     */
    readonly spot?: {
      readonly requested: boolean;
      readonly casterIsSpot: boolean;
      readonly casterName?: string;
      readonly angle?: number;
      readonly penumbra?: number;
      readonly range?: number;
      readonly atlasResolution?: number;
      readonly atlasReason?: string;
      readonly spotPixelBacked: boolean;
      readonly reason: string;
    };
  };
  /** G1 SDF text observation, computed from the mounted primitive entries. */
  readonly text?: {
    readonly sdfTexts: number;
    readonly textPixelBacked: boolean;
    readonly quadCount: number;
    readonly lastOpacity: number;
    readonly reason: string;
  };
  /** Legacy primitive plan, or actual per-device residency when opted in. */
  readonly textures?: {
    readonly mode?: "device-residency";
    readonly budgetBytes: number;
    readonly usedBytes: number;
    readonly requestedBytes: number;
    readonly overBudget: boolean;
    readonly overBudgetBytes: number;
    readonly residentEntries: number;
    readonly evictedEntries: readonly string[];
    readonly residentBytes?: number;
    readonly retiringBytes?: number;
    readonly loadingEntries?: number;
    readonly unmanagedEntries?: readonly string[];
    /** Logical textures currently served by a prepared device fallback. */
    readonly fallbackEntries?: number;
    readonly bindings?: readonly {
      readonly label: string;
      /** Finest visible source mip (0 is full resolution), null if unavailable. */
      readonly visibleMip: number | null;
      readonly fallback: boolean;
      /** Milliseconds from budget assignment to publication of the visible promotion. */
      readonly promotionLatencyMs: number | null;
    }[];
    readonly errors?: readonly string[];
  };
  readonly warnings?: readonly string[];
  readonly deviceDiagnostics?: Pick<RenderDeviceDiagnostics, "nativeTemporalPasses" | "nativeTemporalBindings" | "nativeInstancedSubmissions" | "submittedObjects" | "visibleObjects" | "culledObjects" | "frustumTestedObjects" | "bloom" | "samplerAnisotropyUploads" | "maxTextureAnisotropy">;
  /**
   * Ray-traced scene lighting (`effects.globalIllumination` DDGI, `lighting.radianceCache`, `effects.voxelReflections`,
   * `lighting.bakeLightMap`): where rays are traced (`"webgpu-compute"` or `"cpu"`), the scene BVH, GPU timing and
   * per-system state including the DDGI convergence metric `ddgi.relativeChange`. Null without those nodes.
   */
  readonly sceneLighting?: AuraSceneLightingReport | null;
  readonly lodSelections?: readonly {
    readonly nodeName: string;
    readonly levelIndex: number;
    readonly levelName: string;
  }[];
  /**
   * C1 per-material textured diagnostics. pixelBacked is true only after the
   * post-mount upgrade swaps in the TexturedPBRMaterial (scalar first frames
   * report false, never a premature true).
   */
  readonly texturedMaterials?: readonly {
    readonly nodeName: string;
    readonly levelName: string;
    readonly status: "none" | "pending" | "textured" | "fallback";
    readonly slots: readonly string[];
    readonly pixelBacked: boolean;
    readonly warnings: readonly string[];
    /** GU47 e6: last step the textured upgrade reached (`start`, `fetch <url>`, `decoded`, `done`, `failed`). */
    readonly stage?: string;
    /** GU47 e6: ms since the upgrade started, present only while `status` is `pending`. */
    readonly pendingMs?: number;
  }[];
}

/**
 * threejs-parity L7/SG-10: `scene().background({ texture | cube })` — three's
 * `scene.background = Texture | CubeTexture`. Painted by the renderer's
 * environment-background pass; never enables IBL (unlike `scene.environment`).
 */
export type AuraSceneBackgroundImage =
  | {
      /** Equirect 2D texture background — url string or texture asset ref. */
      readonly texture: AuraMaterialTextureInput | string;
      readonly intensity?: number;
      /** Background rotation in radians (three's `backgroundRotation`). */
      readonly rotation?: import("@aura3d/scene").EnvironmentRotation;
    }
  | {
      /** Cubemap background — exactly six faces, px nx py ny pz nz order. */
      readonly cube: {
        readonly faces: readonly (AuraAssetRef<"texture"> | string)[];
        readonly intensity?: number;
        readonly rotation?: import("@aura3d/scene").EnvironmentRotation;
      };
    };

export interface AuraSceneSnapshot {
  readonly transparencyMode?: "sorted" | "weighted";
  readonly schema: "aura3d-scene-snapshot/1.0";
  /** JSON-safe scene-wide clipping state, in world coordinates. */
  readonly clipping?: AuraClipGroupSnapshot;
  readonly background: AuraColor;
  /**
   * The look backdrop choice, present when the scene sets no explicit `background(...)` and a look supplies one.
   * `toJSON()` resolves `background` with the URL/env `A3D_QR_LOOKS` flag (no app exists yet); `createAuraApp`
   * re-resolves it against the app's own flag set (`qualityRebuild.flags`, URL, env), so `qualityRebuild: ["-looks"]`
   * clears `look` back to `base` and the reverse. Informational for every other reader.
   */
  readonly lookBackground?: { readonly look: AuraColor; readonly base: AuraColor };
  /**
   * threejs-parity L7/SG-10: texture/cube background (three's `scene.background`).
   * Wins over the `background` clear colour once its bitmaps decode.
   */
  readonly backgroundImage?: AuraSceneBackgroundImage;
  /**
   * PRD-01 C-05: `scene().background(color, { toneMapped: false })` opt-out —
   * the background shows the authored sRGB colour exactly instead of being
   * tone-mapped with the scene (the default). Omitted unless `false`.
   */
  readonly backgroundToneMapped?: false;
  /**
   * threejs-parity SG-10: `scene().overrideMaterial(spec)`. Informational —
   * `nodes` already carry the override on every mesh-like node.
   */
  readonly overrideMaterial?: AuraMaterialSpec;
  readonly camera: AuraCameraSpec;
  readonly timeline?: AuraTimelineSpec;
  readonly physics?: AuraPhysicsSceneSummary;
  readonly nodes: readonly AuraSceneNode[];
  readonly diagnostics: {
    readonly enabled: boolean;
  };
}

export type CityBlockTimeOfDay = "day" | "night";

export type AuraCityCameraPreset = "overview" | "street-level" | "cinematic-night";

export interface AuraCityBlockOptions {
  readonly blocks?: number;
  readonly litWindows?: boolean;
  readonly timeOfDay?: CityBlockTimeOfDay;
}

/**
 * What the last time-of-day switch of a city block changed: the time of day before and after, the controller's
 * revision number after the switch, and up to 18 names of nodes that exist in the new build and not in the old one.
 */
export interface AuraCityStateChangeEvidence {
  readonly from: CityBlockTimeOfDay;
  readonly to: CityBlockTimeOfDay;
  readonly revision: number;
  readonly changedNodeNames: readonly string[];
}

export interface AuraCityInstancingPlan {
  readonly kind: "aura-city-instancing-plan";
  readonly rendererPath: "productionRuntimeNativeInstancing";
  readonly windows: number;
  readonly props: number;
  readonly roadMarkings: number;
  readonly lights: number;
  readonly nativeInstanceGroups: number;
  readonly nativeInstances: number;
  readonly groups: readonly string[];
  readonly instanced: boolean;
}

export interface AuraCityVisualQAResult {
  readonly passes: boolean;
  readonly score: number;
  readonly buildings: number;
  readonly windows: number;
  readonly streets: number;
  readonly crosswalks: number;
  readonly lights: number;
  readonly props: number;
  readonly facadeDetails: number;
  readonly dayNightChanged: boolean;
  readonly instancing: AuraCityInstancingPlan;
  readonly problems: readonly string[];
}

export interface AuraCityStateController {
  readonly kind: "aura-city-state";
  readonly blocks: number;
  readonly litWindows: boolean;
  readonly timeOfDay: CityBlockTimeOfDay;
  readonly revision: number;
  readonly lastChange?: AuraCityStateChangeEvidence;
  setTimeOfDay(next: CityBlockTimeOfDay): readonly AuraSceneNode[];
  toggleTimeOfDay(): readonly AuraSceneNode[];
  scene(): AuraSceneBuilder;
  applyTo(builder: AuraSceneBuilder): AuraSceneBuilder;
  nodes(): readonly AuraSceneNode[];
}

export interface AuraSolarSystemPrefabOptions {
  readonly orbitSegments?: number;
  readonly starCount?: number;
  readonly dustCount?: number;
  readonly capturePhase?: number;
  readonly labels?: "attached" | "none";
}

export type AuraSolarPlanetMaterialPreset = "rocky" | "gas-giant" | "ice" | "moon" | "ringed" | "lava-venus";

export interface AuraSolarVisualQAResult {
  readonly passes: boolean;
  readonly score: number;
  readonly planets: number;
  readonly materialPresets: readonly AuraSolarPlanetMaterialPreset[];
  readonly orbitSegments: number;
  readonly labels: number;
  readonly leaderLines: number;
  readonly stars: number;
  readonly dust: number;
  readonly hasSunCorona: boolean;
  readonly hasBloom: boolean;
  readonly deterministicCapturePhase: boolean;
  readonly problems: readonly string[];
}

export type AuraNeonPalettePreset = "cyan-magenta" | "sunset-grid" | "acid-aurora";

export interface AuraNeonTunnelOptions {
  readonly rings?: number;
  readonly palette?: AuraNeonPalettePreset;
  readonly bloomIntensity?: number;
  readonly captureFrame?: number;
}

export interface AuraNeonVisualQAResult {
  readonly passes: boolean;
  readonly score: number;
  readonly ringCount: number;
  readonly hasFog: boolean;
  readonly hasBloom: boolean;
  readonly hasReflections: boolean;
  readonly hasDepthCues: boolean;
  readonly overexposureRisk: boolean;
  readonly problems: readonly string[];
}

export interface AuraPrimitiveHumanoidPrefabOptions {
  readonly showJoints?: boolean;
  readonly motionTrail?: boolean;
  readonly clip?: AuraCharacterClipName;
  readonly pose?: AuraCharacterPose;
  readonly style?: AuraCharacterStyle;
}

export interface AuraDataBars3DPrefabOptions {
  readonly grid?: number;
  readonly selected?: false | {
    readonly row?: number;
    readonly col?: number;
  };
  readonly dataset?: readonly (readonly number[])[];
  readonly title?: string;
  readonly subtitle?: string;
  readonly units?: string;
  readonly valueRange?: readonly [number, number];
  readonly theme?: AuraChartTheme;
  readonly colorScale?: readonly AuraColor[];
}

export type AuraChartTheme = "dark-analytics" | "light-analytics" | "neon-analytics";

export interface AuraChartVisualQAResult {
  readonly passes: boolean;
  readonly score: number;
  readonly bars: number;
  readonly labels: number;
  readonly legends: number;
  readonly selectedOutlines: number;
  readonly problems: readonly string[];
}

export type AuraProductStageStyle = "hero-clean" | "clean" | "inspection";

export interface AuraProductViewerOptions {
  readonly stageStyle?: AuraProductStageStyle;
  readonly provenanceBadge?: boolean;
  readonly captureFrame?: number;
}

export interface AuraProductPlacement {
  readonly kind: "aura-product-placement";
  readonly assetId: string;
  readonly bounds: AuraVec3;
  readonly position: AuraVec3;
  readonly scale: number;
  readonly plinthSeatY: number;
  readonly centered: boolean;
  readonly seatedOnPlinth: boolean;
  readonly normalizedFromBounds: boolean;
}

export interface AuraProductDiagnostics {
  readonly kind: "aura-product-diagnostics";
  readonly stageStyle: AuraProductStageStyle;
  readonly placement: AuraProductPlacement;
  readonly provenance: AuraAssetProvenance;
  readonly orbitEnabled: boolean;
  readonly turntableEnabled: boolean;
  readonly turntableCaptureFrame: number;
  readonly inspectionGuidesVisible: boolean;
  readonly provenanceBadgeVisible: boolean;
  readonly cleanHeroMode: boolean;
}

export interface AuraProductVisualQAResult {
  readonly passes: boolean;
  readonly score: number;
  readonly modelCount: number;
  readonly softboxes: number;
  readonly reflectionCards: number;
  readonly contactShadows: number;
  readonly materialReadabilityCues: number;
  readonly inspectionGuides: number;
  readonly cleanHeroMode: boolean;
  readonly centeredAndSeated: boolean;
  readonly typedAssetProvenance: boolean;
  readonly problems: readonly string[];
}

export interface AuraMiniGolfMetrics {
  readonly physicsBackend: string;
  readonly deterministicReplayId: string;
  readonly replayFrame: number;
  readonly captureTime: number;
  readonly shots: number;
  readonly score: number;
  readonly collisions: number;
  readonly contacts: number;
  readonly cupTriggered: boolean;
  readonly resets: number;
  readonly selected: string;
  readonly aimVector: AuraVec3;
  readonly ballPosition: AuraVec3;
  readonly followCameraTarget: string;
  readonly settled: boolean;
}

export interface AuraMiniGolfStateController {
  readonly kind: "aura-mini-golf-state";
  shoot(options?: { readonly vector?: AuraVec3; readonly power?: number }): AuraMiniGolfMetrics;
  step(steps?: number): AuraMiniGolfMetrics;
  reset(): AuraMiniGolfMetrics;
  nodes(): readonly AuraSceneNode[];
  snapshot(): AuraMiniGolfMetrics;
}

export interface AuraMiniGolfPointerPoint {
  readonly x: number;
  readonly y: number;
}

export interface AuraMiniGolfShotInput {
  readonly vector: AuraVec3;
  readonly power: number;
}

export interface AuraGameLoopPlan {
  readonly kind: "aura-game-loop-plan";
  readonly fixedDt: number;
  readonly maxSubSteps: number;
  readonly timeScale: number;
}

export interface AuraGameInputPlan {
  readonly kind: "aura-game-input-plan";
  readonly actions: Record<string, readonly string[]>;
  readonly axes: Record<string, AuraGameInputAxisBinding>;
  readonly bufferMs: number;
}

export interface AuraGameInputAxisBinding {
  readonly negative?: string;
  readonly positive?: string;
}

export interface AuraGameInputActionState {
  readonly pressed: boolean;
  readonly held: boolean;
  readonly released: boolean;
  readonly buffered: boolean;
  readonly value: number;
}

export interface AuraGameInputReplayEvent {
  readonly frame: number;
  readonly time: number;
  readonly type: "press" | "release";
  readonly binding: string;
}

export interface AuraGameInputSnapshot {
  readonly kind: "aura-game-input-snapshot";
  readonly frame: number;
  readonly time: number;
  readonly activeBindings: readonly string[];
  readonly actions: Record<string, AuraGameInputActionState>;
}

export interface AuraGameInputController extends AuraGameInputPlan {
  update(dt?: number): AuraGameInputSnapshot;
  snapshot(): AuraGameInputSnapshot;
  pressed(action: string): boolean;
  held(action: string): boolean;
  released(action: string): boolean;
  buffered(action: string, windowMs?: number): boolean;
  axis(name: string, negativeAction?: string, positiveAction?: string): number;
  press(binding: string): void;
  release(binding: string): void;
  setAction(action: string, held: boolean): void;
  recorded(): readonly AuraGameInputReplayEvent[];
  replay(events: readonly AuraGameInputReplayEvent[]): AuraGameInputSnapshot;
  clearReplay(): void;
  dispose(): void;
}

/**
 * A narrower typing of the game-runtime evidence record and the declared return type of `collectGameRuntimeEvidence`:
 * the frame loop, the runtime node ids and a flag per wired system are required, and the input, physics, collision,
 * animation, effects, camera, assets, stage, HUD and accessibility sections are optional. The object returned at run
 * time is the full `GameRuntimeEvidence`.
 */
export interface AuraGameRuntimeEvidence {
  readonly kind: "aura-game-runtime-evidence";
  readonly source?: GameRuntimeSourceEvidence;
  readonly ownership?: readonly GameRuntimeSubsystemOwnership[];
  readonly loop: {
    readonly frame: number;
    readonly time: number;
    readonly paused: boolean;
  };
  readonly runtimeNodes: {
    readonly count: number;
    readonly ids: readonly string[];
  };
  readonly systems: {
    readonly mutableNodes: boolean;
    readonly frameLoop: boolean;
    readonly inputPlan: boolean;
    readonly physicsPlan: boolean;
    readonly animationPlan: boolean;
    readonly effectsPlan: boolean;
    readonly cameraPlan: boolean;
    readonly collisionPlan?: boolean;
    readonly stagePlan?: boolean;
  };
  readonly input?: {
    readonly configured: boolean;
    readonly actions: readonly string[];
    readonly axes: readonly string[];
    readonly activeBindings: readonly string[];
    readonly frame: number;
  };
  readonly physics?: {
    readonly kinematicBodies: number;
    readonly groundedBodies: number;
  };
  readonly collision?: {
    readonly combatWorld: boolean;
    readonly actors: number;
    readonly activeAttacks: number;
    readonly events: number;
  };
  readonly animation?: {
    readonly controllers: number;
    readonly activeClips: readonly string[];
    readonly eventCount: number;
  };
  readonly effects?: {
    readonly active: number;
    readonly spawned: number;
    readonly pooled: number;
  };
  readonly camera?: {
    readonly active: boolean;
    readonly fov?: number;
    readonly zoom?: number;
    readonly shake?: number;
    readonly reducedMotion?: boolean;
  };
  readonly assets?: {
    readonly typedAssets: number;
    readonly missingAssets: readonly string[];
  };
  readonly stage?: {
    readonly id?: string;
    readonly safeZones: boolean;
    readonly bounds?: unknown;
    readonly warnings: readonly string[];
  };
  readonly hud?: {
    readonly bindings: number;
    readonly kinds: readonly GameHudBindingKind[];
    readonly targetIds: readonly string[];
    readonly debugToggles: number;
    readonly interactive: number;
    readonly warnings: readonly string[];
  };
  readonly accessibility?: {
    readonly sources: number;
    readonly labels: number;
    readonly focusScopes: number;
    readonly reducedMotion: boolean;
    readonly reducedFlash: boolean;
    readonly highContrast: boolean;
    readonly pauseControls: boolean;
    readonly warnings: readonly string[];
  };
  readonly warnings?: readonly string[];
}

/*
 * WS-3.1 — `createGameInputController` deleted here: 175 lines, ZERO consumers, and a second keyboard
 * service.
 *
 * Found while enforcing WS-3.1's stated invariant — *a single runtime input service owns keyboard state for
 * a mounted Aura3D application*. The ownership test flagged a `keydown` attachment in this file that was
 * not `GameRuntime`'s, and `grep -rn createGameInputController` across packages, apps, examples, tests and
 * tools returns exactly its own definition.
 *
 * It was a simpler duplicate of `GameRuntime.ts`'s `createGameInput`: same action-mapping concept, its own
 * `activeBindings`/`previousHeld`/`pressedEdges` state, its own `window` listeners, and a subtly different
 * `update()` — no press history, so no `combo()`, and no pointer or gamepad handling. Anything that had
 * reached it would have got quietly weaker input semantics than `game.input()` provides.
 *
 * This is precisely the R12 duplicate-ownership class the PRD names, in the one place it is least visible:
 * not two packages, but two functions in the same file, one of which nothing called.
 */

export interface AuraGameRules {
  readonly kind: "aura-game-rules";
  readonly gravity: number;
  readonly roundSeconds: number;
  readonly maxHealth: number;
  readonly maxGuard: number;
  readonly maxMeter: number;
  readonly stageBounds: {
    readonly minX: number;
    readonly maxX: number;
  };
}

export interface AuraGameRuntimeOptions {
  readonly loop?: Partial<Omit<AuraGameLoopPlan, "kind">> | undefined;
  readonly input?: GameInputOptions | undefined;
  readonly rules?: Partial<Omit<AuraGameRules, "kind">> | undefined;
  readonly effectPoolSize?: number | undefined;
}

export interface AuraGameRuntime {
  readonly kind: "aura-game-runtime";
  readonly loop: AuraGameLoopPlan;
  readonly rules: AuraGameRules;
  readonly input?: ReturnType<typeof createGameInput> | undefined;
  readonly combat: ReturnType<typeof createCombatWorld>;
  readonly camera: ReturnType<typeof createGameCameraDirector>;
  readonly effects: ReturnType<typeof createGameEffects>;
  readonly bodies: readonly ReturnType<typeof createGameKinematicBody>[];
}

export interface AuraRacingPresentationTrackOptions {
  readonly sceneBinding: GameRacingSceneBinding;
  readonly route: GameAssetBoundRacingRoute;
  readonly mode?: "standalone" | "asset-overlay" | "game-circuit";
  readonly guideVisibility?: "public" | "evidence" | "full";
  readonly roadY?: number;
  readonly roadColor?: AuraColor;
  readonly terrainColor?: AuraColor;
  readonly curbColor?: AuraColor;
  readonly laneColor?: AuraColor;
}

export interface AuraRacingRoadMeshOptions extends Omit<AuraRacingPresentationTrackOptions, "guideVisibility"> {
  readonly includeTerrain?: boolean;
  readonly pitLaneColor?: AuraColor;
  readonly markingVisibility?: "full" | "subtle" | "none";
  readonly terrainPaddingScale?: number;
}

export interface AuraRacingCheckpointGateOptions {
  readonly sceneBinding: GameRacingSceneBinding;
  readonly route: GameAssetBoundRacingRoute;
  readonly progress: number;
  readonly index?: number;
  readonly mode?: "scene-bound" | "asset-bound";
  readonly roadY?: number;
  readonly roadWidth?: number;
  readonly gateColor?: AuraColor;
  readonly accentColor?: AuraColor;
  readonly lightColor?: AuraColor;
}

export interface AuraRacingStartFinishOptions {
  readonly sceneBinding: GameRacingSceneBinding;
  readonly route: GameAssetBoundRacingRoute;
  readonly mode?: "scene-bound" | "asset-bound";
  readonly roadY?: number;
  readonly roadWidth?: number;
  readonly checkerColorA?: AuraColor;
  readonly checkerColorB?: AuraColor;
  readonly gantryColor?: AuraColor;
  readonly lightColor?: AuraColor;
}

export interface AuraPublicRacingPresentationOptions extends Omit<AuraRacingRoadMeshOptions, "mode"> {
  readonly checkpointColor?: AuraColor;
  readonly checkpointAccentColor?: AuraColor;
  readonly startLightColor?: AuraColor;
}

export interface AuraRacingPresentationCertificationInput extends PublicRacingGeometryContract {
  readonly presentation?: {
    readonly roadMeshNodes?: number;
    readonly checkpointGateNodes?: number;
    readonly startFinishNodes?: number;
    readonly cameraMode?: "follow" | "perspective" | "overview";
    readonly debugMarkerCount?: number;
  };
}

export interface AuraPlatformerPresentationSurfaceOptions {
  readonly sceneBinding: GamePlatformerSceneBinding;
  readonly level: GameAssetBoundPlatformerLevel;
  readonly mode?: "standalone" | "asset-overlay" | "game-level";
  readonly guideVisibility?: "public" | "evidence" | "full";
  readonly platformColor?: AuraColor;
  readonly platformTrimColor?: AuraColor;
  readonly checkpointColor?: AuraColor;
  readonly hazardColor?: AuraColor;
  readonly collectibleColor?: AuraColor;
  readonly finishColor?: AuraColor;
  readonly includeBackdrop?: boolean;
}

export type AuraPlatformerPublicSurfaceMode = "scene-bound" | "asset-bound" | "game-level";

export interface AuraPublicPlatformerPresentationOptions extends Omit<AuraPlatformerPresentationSurfaceOptions, "mode" | "guideVisibility"> {}

export interface AuraPlatformerSurfaceMeshOptions {
  readonly sceneBinding: GamePlatformerSceneBinding;
  readonly surface: GameKitRect;
  readonly mode?: AuraPlatformerPublicSurfaceMode;
  readonly color?: AuraColor;
  readonly trimColor?: AuraColor;
}

export interface AuraPlatformerHazardOptions {
  readonly sceneBinding: GamePlatformerSceneBinding;
  readonly hazard: GameKitRect;
  readonly mode?: AuraPlatformerPublicSurfaceMode;
  readonly color?: AuraColor;
}

export interface AuraPlatformerCheckpointOptions {
  readonly sceneBinding: GamePlatformerSceneBinding;
  readonly checkpoint: GamePlatformerCheckpoint;
  readonly color?: AuraColor;
}

export interface AuraPlatformerFinishOptions {
  readonly sceneBinding: GamePlatformerSceneBinding;
  readonly finish: GameKitVec2 & { readonly id?: string };
  readonly color?: AuraColor;
}

export interface AuraPlatformerPresentationCertificationInput extends PublicPlatformerGeometryContract {
  readonly presentation?: {
    readonly groundMeshNodes?: number;
    readonly platformMeshNodes?: number;
    readonly hazardNodes?: number;
    readonly checkpointNodes?: number;
    readonly finishNodes?: number;
    readonly cameraMode?: "follow" | "perspective" | "establishing";
    readonly debugMarkerCount?: number;
    readonly characterGrounded?: boolean;
  };
}

export interface AuraCityBrowserRuntimeState {
  readonly kind: "aura-city-browser-runtime";
  readonly mounted: true;
  readonly timeOfDay: CityBlockTimeOfDay;
  readonly revision: number;
  readonly changedNodeNames: readonly string[];
}

export interface AuraCityDayNightToggleOptions {
  readonly onChange?: (timeOfDay: CityBlockTimeOfDay, state: AuraCityBrowserRuntimeState) => void;
}

export type AuraSceneKitId =
  | "physicsPlayground"
  | "particleFountain"
  | "solarSystem"
  | "neonTunnel"
  | "dataViz"
  | "miniGolf"
  | "materialLab"
  | "cityBlock"
  | "humanoidWalk"
  | "productViewer";

export interface AuraSceneKitCustomizeOptions {
  readonly dataset?: readonly (readonly number[])[];
  readonly colors?: readonly AuraColor[];
  readonly camera?: AuraCameraSpec;
  readonly timeOfDay?: CityBlockTimeOfDay;
  readonly particleCount?: number;
  readonly emissionRate?: number;
  readonly materialSettings?: Partial<AuraMaterialSpec>;
  readonly animationState?: AuraCharacterClipName | string;
  readonly asset?: AuraAssetRef<"model">;
  readonly stageStyle?: AuraProductStageStyle;
  readonly captureFrame?: number;
  readonly blocks?: number;
  readonly cubes?: number;
}

export interface AuraSceneKitDiagnostics {
  readonly kind: "aura-scene-kit-diagnostics";
  readonly id: AuraSceneKitId;
  readonly nodeCount: number;
  readonly lightCount: number;
  readonly effectCount: number;
  readonly interactionCount: number;
  readonly uiCount: number;
  readonly cameraMode: AuraCameraMode;
  readonly structuralScore?: number;
  readonly problems: readonly string[];
  readonly performance: AuraSceneKitPerformanceDiagnostics;
}

export interface AuraSceneKitPerformanceDiagnostics {
  readonly kind: "aura-scene-kit-performance-diagnostics";
  readonly drawCalls: AuraSceneKitDrawCallBudget;
  readonly bundle: AuraSceneKitBundleBudget;
  readonly fps: AuraSceneKitFpsBudget;
  readonly instancing: AuraSceneKitInstancingEvidence;
  readonly lod: AuraSceneKitLodEvidence;
  readonly lazyLoading: AuraSceneKitLazyLoadingPlan;
}

export interface AuraSceneKitDrawCallBudget {
  readonly kind: "aura-scene-kit-draw-call-budget";
  readonly maxDrawCalls: number;
  readonly estimatedDrawCalls: number;
  readonly pass: boolean;
  readonly evidence: string;
}

export interface AuraSceneKitBundleBudget {
  readonly kind: "aura-scene-kit-bundle-budget";
  readonly maxGzipBytes: number;
  readonly estimatedGzipBytes: number;
  readonly pass: boolean;
  readonly evidence: string;
}

export interface AuraSceneKitFpsBudget {
  readonly kind: "aura-scene-kit-fps-budget";
  readonly targetP50Fps: number;
  readonly calibrationRequired: boolean;
  readonly p50Metric: "metrics.p50Fps";
  readonly calibrationSource: "benchmark/runner/fps-calibration.mjs";
}

/**
 * One group of repeated objects in a scene kit, such as window panels or particle billboards: how many instances it
 * has and the estimated draw calls with and without instancing. The estimates come from counting node names in the
 * kit; they are not measured from the renderer.
 */
export interface AuraSceneKitInstancingFamilyEvidence {
  readonly family: string;
  readonly instanceCount: number;
  readonly estimatedDrawCallsWithoutInstancing: number;
  readonly estimatedDrawCallsWithInstancing: number;
  readonly evidence: string;
}

/**
 * The instancing estimate of a scene kit: its groups of repeated objects and the summed draw-call estimates with and
 * without instancing. `applied` is true when at least one group has more than one instance. These are estimates from
 * the kit's node names, not renderer measurements.
 */
export interface AuraSceneKitInstancingEvidence {
  readonly kind: "aura-scene-kit-instancing-evidence";
  readonly applied: boolean;
  readonly families: readonly AuraSceneKitInstancingFamilyEvidence[];
  readonly estimatedDrawCallsWithoutInstancing: number;
  readonly estimatedDrawCallsWithInstancing: number;
  readonly estimatedDrawCallSavings: number;
}

/**
 * The level-of-detail description of a scene kit: the strategy name and its levels in words. It is a fixed
 * description chosen by kit id and is not measured from a running scene.
 */
export interface AuraSceneKitLodEvidence {
  readonly kind: "aura-scene-kit-lod-evidence";
  readonly applied: boolean;
  readonly strategy: "dense-impostors" | "bounded-static-scene";
  readonly levels: readonly string[];
  readonly evidence: string;
}

export type AuraSceneKitLazySystemId =
  | "physics-backend"
  | "product-gltf-loader"
  | "postprocess"
  | "character-rig";

export interface AuraSceneKitLazyLoadingEntry {
  readonly system: AuraSceneKitLazySystemId;
  readonly trigger: string;
  readonly loadedByDefault: false;
  readonly evidence: string;
}

export interface AuraSceneKitLazyLoadingPlan {
  readonly kind: "aura-scene-kit-lazy-loading-plan";
  readonly systems: readonly AuraSceneKitLazyLoadingEntry[];
  readonly allOptional: boolean;
}

/**
 * The load state of one subsystem the engine loads on demand: whether it was requested and loaded, how many times,
 * the reason given for the last request and the duration of the last load in milliseconds.
 */
export interface AuraLazySystemEvidence {
  readonly kind: "aura-lazy-system-evidence";
  readonly system: AuraSceneKitLazySystemId;
  readonly requested: boolean;
  readonly loaded: boolean;
  readonly requestCount: number;
  readonly loadCount: number;
  readonly lastReason?: string;
  readonly lastLoadMs?: number;
}

export interface AuraSceneKit {
  readonly kind: "aura-scene-kit";
  readonly id: AuraSceneKitId;
  readonly nodes: readonly AuraSceneNode[];
  readonly camera: AuraCameraSpec;
  readonly lights: readonly AuraSceneNode[];
  readonly effects: readonly AuraSceneNode[];
  readonly interactions: readonly AuraSceneNode[];
  readonly ui: readonly AuraSceneNode[];
  readonly diagnostics: AuraSceneKitDiagnostics;
  readonly evidence: readonly string[];
  readonly acceptanceEvidence: readonly string[];
  scene(): AuraSceneBuilder;
  toAppOptions(): AuraCreateAppOptions;
  customize(options: AuraSceneKitCustomizeOptions): AuraSceneKit;
}

export interface AuraSceneKitBudgetDefaults {
  readonly maxDrawCalls: number;
  readonly estimatedDrawCalls: number;
  readonly maxGzipBytes: number;
  readonly estimatedGzipBytes: number;
  readonly targetP50Fps: number;
  readonly evidence: string;
}

export type AuraPromptSceneType = "product-viewer" | "cinematic-scene" | "mini-game" | "material-studio";

export type AuraPromptEffectId = "rain" | "fog" | "bloom" | "particles" | "wet-reflection" | "motion-trail" | "hud";

export type AuraPromptCameraPreset = "product-orbit" | "cinematic-dolly" | "game-board" | "material-inspection";

export type AuraPromptLightingPreset = "studio-softbox" | "neon-practicals" | "game-readable" | "material-studio";

export type AuraPromptInteractionMode = "orbit" | "keyboard" | "pointer";

export interface AuraPromptResolvedSubject {
  readonly asset: AuraAssetRef<"model">;
  readonly label?: string;
}

export interface AuraPromptIntentSubject {
  readonly intent: string;
  readonly constraints?: {
    readonly maxTriangles?: number;
    readonly license?: readonly ("CC0" | "CC-BY")[];
    readonly animated?: boolean;
  };
  readonly label?: string;
}

export type AuraPromptPlanSubject = AuraPromptResolvedSubject | AuraPromptIntentSubject;

export interface AuraPromptSubjectResolver {
  resolve(query: {
    text: string;
    constraints?: AuraPromptIntentSubject["constraints"];
  }): Promise<{ asset: AuraAssetRef<"model"> } | null>;
}

export interface AuraPromptPlan {
  readonly sceneType: AuraPromptSceneType;
  readonly subject: AuraPromptPlanSubject;
  readonly style?: string;
  readonly environment?: string;
  readonly camera?: {
    readonly preset: AuraPromptCameraPreset;
    readonly note?: string;
  };
  readonly lighting?: {
    readonly preset: AuraPromptLightingPreset;
    readonly note?: string;
  };
  readonly effects?: readonly AuraPromptEffectId[];
  readonly interaction?: AuraPromptInteractionMode;
  readonly acceptanceCriteria: readonly string[];
  readonly negativeCriteria?: readonly string[];
}

/**
 * The report that comes with a scene compiled from a prompt plan: the scene type and recipe used, the subject asset,
 * the camera and lighting presets, the effects, the plan's acceptance and negative criteria, and warnings.
 * `visualSystems` lists what the compiled scene contains, and `repairHints` holds the look-lint findings for it plus
 * one line per plan value that was rejected.
 */
export interface AuraPromptPlanReport {
  readonly schema: "aura3d-prompt-plan-report/1.0";
  readonly sceneType: AuraPromptSceneType;
  readonly subjectAssetId: string;
  readonly recipe: AuraPromptSceneType;
  readonly cameraPreset: AuraPromptCameraPreset;
  readonly lightingPreset: AuraPromptLightingPreset;
  readonly effects: readonly AuraPromptEffectId[];
  readonly acceptanceCriteria: readonly string[];
  readonly negativeCriteria: readonly string[];
  readonly warnings: readonly string[];
  readonly visualSystems: readonly string[];
  readonly repairHints: readonly string[];
}

export interface AuraCompiledPromptPlan {
  readonly scene: AuraSceneBuilder;
  readonly report: AuraPromptPlanReport;
}

/**
 * Which backend a mounted app is drawing with.
 *
 * `"canvas2d"` is **internal and diagnostic-only** (WS-2.5). It is never selected for a scene that
 * declares renderable content: such a scene either renders through WebGL2/WebGPU or raises a diagnosable
 * error. It appears here because `diagnostics().backend` can still report it for a scene with nothing to
 * render, and hiding that would make the diagnostic less useful, not more honest.
 *
 * Do not treat a `"canvas2d"` reading as a render. See `renderDiagnosticPreviewToCanvas`.
 */
export type AuraBackend = "webgl2" | "webgpu" | "canvas2d" | "headless";

/**
 * `renderer.resolution`, `msaa`, `compile` and `debug` took any value before 6.5.0 and did nothing, so any value still
 * compiles. A value the option cannot use is dropped with an `OPTION_IGNORED` warning; under `strict` or `strictMount` it
 * throws.
 */
export type AuraUncheckedRendererValue = {} | null;

/** `renderer.msaa`: a sample count (1 or 4), a boolean, or `{ samples }`. */
export type AuraRendererMsaaOption = boolean | 1 | 4 | { readonly samples: 1 | 4 };

/** `renderer.debug` options. */
export interface AuraRendererDebugOptions {
  /** Named GPU debug groups around render passes (WebGPU). Default false. */
  readonly labels?: boolean;
  /** Per-call WebGL2 error checks / per-frame WebGPU validation error scopes. Default false. */
  readonly validation?: boolean;
}

/** `app.diagnostics().rendererMount`: the outcome of the mount-time renderer options. */
export interface AuraRendererMountDiagnostics {
  /** `renderer.compile`: the pre-first-frame program/pipeline warmup. `status` is `"failed"` when it threw. */
  readonly precompile?: {
    readonly status: "compiled" | "failed";
    readonly compiledPrograms: number;
    readonly durationMs: number;
    readonly fallbackReasons: readonly string[];
    readonly error?: string;
  };
  /** `renderer.debug`: what each requested aid actually does on the active backend. */
  readonly debug?: {
    readonly backend: "webgl2" | "webgpu";
    /** `"active"`, or `"unsupported"` (WebGL2 has no debug-label API, so labels are not emitted there). */
    readonly labels: "active" | "unsupported" | "off";
    /** `"active"`: WebGL2 `gl.getError()` after every upload and draw, or WebGPU validation error scopes per frame. */
    readonly validation: "active" | "off";
    /** Validation errors captured so far (each also appears once in `errors`). */
    readonly validationErrors: number;
  };
  /** `renderer.msaa`: the requested forward sample count and the one the frame resolved to. */
  readonly msaa?: { readonly requested: 1 | 4; readonly resolved: number | null; readonly reason?: string };
}

export interface AuraDiagnostics {
  readonly backend: AuraBackend;
  readonly backendSelection?: AuraBackendSelectionDiagnostics;
  readonly fps: number;
  readonly drawCalls: number;
  readonly renderSize: readonly [number, number];
  readonly assets: readonly AuraAssetLoadState[];
  readonly evidence?: AuraSceneEvidence;
  readonly renderer?: AuraRendererDiagnosticReport;
  /** Which pipeline the last mount took (`"direct"` canvas MSAA or `"hdr-msaa"` offscreen target) and why. */
  readonly renderPath?: {
    readonly path: "direct" | "hdr-msaa";
    readonly quality: "auto" | "production" | "safe-basic" | "cinematic";
    readonly reason: string;
    /** Bloom pass fusion mode that applies to this mount: `"separable"` (default) or `"fused-2d"` when a fused bloom pass can run (quality `auto`/`cinematic`, HDR route, scene has a bloom effect); `"off"` otherwise (`production`, the direct path, the legacy LDR route, or no bloom effect). */
    readonly bloomFusion?: import("@aura3d/rendering/contracts").AuraBloomFusion | "off";
  };
  /**
   * 6.0 visual defaults of the last mount: which of ambient occlusion, screen-space reflections and contact-hardening
   * sun shadows run by default, which the app opted out of (`effects`), which the tier leaves off, and which the runtime
   * quality governor has stepped down after a measured frame-budget overrun.
   */
  readonly visualDefaults?: import("../app/visualDefaults.js").AuraVisualDefaultsReport;
  /** What the last mount did for `renderer.compile`, `renderer.debug` and `renderer.msaa`; absent when none was set. */
  readonly rendererMount?: AuraRendererMountDiagnostics;
  readonly warnings: readonly string[];
  readonly errors: readonly string[];
  /**
   * Custom shaders that failed to compile or link (or have no WGSL twin on WebGPU): stable code, material name,
   * stage, the driver log and the offending source lines. Each also appears once in `errors`; the failing item
   * is skipped (or drawn magenta with `?diag=1`) while every other draw continues. Present only when non-empty.
   */
  readonly shaderFailures?: readonly import("@aura3d/rendering").ShaderFailureRecord[];
  /**
   * Labels the world-label layer actually placed on screen this frame, with their
   * projected pixel positions and visibility.
   *
   * This distinguishes "a label node exists in the scene" from "a label is drawn
   * where the user can read it". Every production callout was silently dropped
   * while evidence counted the nodes, so the counted-node signal is not enough.
   */
  readonly labels?: readonly ProjectedLabel[];
  readonly labelTelemetry?: LabelTelemetry;
  readonly textBuckets?: TextBucketSummary;
  // C-31 section keys (PR 0a, all optional; populated by registered sections)
  readonly output?: unknown; readonly resolution?: unknown; readonly programs?: unknown; readonly frameAllocations?: unknown;
  /**
   * Weighted blended order-independent transparency outcome for the last frame, present when the scene requested
   * `scene().transparencyMode("weighted")`: `{ requested: "weighted", mode: "weighted" | "sorted" | "failed", code?, reason? }`.
   * `mode: "sorted"` carries a stable `WEIGHTED_TRANSPARENCY_*` code naming what kept the group on sorted transparency.
   * `null` before the first frame or for the default sorted mode.
   */
  readonly transparency?: import("../../lanes/prd01/diagnostics.js").AuraTransparencyDiagnostics | null;
  readonly lighting?: unknown; readonly shadows?: unknown;
  readonly post?: unknown; readonly exposure?: unknown;
  readonly materials?: unknown;
  readonly animation?: unknown;
  readonly effects?: unknown; readonly atmosphere?: unknown;
  readonly camera?: unknown; readonly loop?: unknown;
  readonly game?: unknown;
  readonly world?: unknown;
  readonly frame?: unknown; readonly "renderer.batching"?: unknown; readonly quality?: unknown;
  readonly appliedLook?: import("../../contracts/diagnostics").AppliedLookReport; readonly frameTiming?: unknown;
  readonly look?: unknown;
  readonly lookDiagnostics?: import("../../contracts/looks.js").AuraLookDiagnostics;
  readonly degradations?: readonly import("../../contracts/compiler").AuraDegradation[];
  readonly compiledFeatures?: readonly string[];
  readonly qrFlags?: readonly string[];
  /**
   * GU47 E-D (budget rows, PRD §3.2): triangles the renderer submitted in the last rendered frame, every pass
   * (forward, shadow cascades, probes), the same counter as `app.info.render.triangles`. Present once a frame rendered.
   */
  readonly triangles?: number;
  /**
   * GU47 E-D (budget rows, PRD §3.2): bytes of GPU texture memory the renderer holds (uploaded textures plus
   * render-target colour attachments, as counted by the device). Present once a frame rendered.
   */
  readonly textureBytes?: number;
}

export interface AuraAssetProvenance {
  readonly source: "typed-aura-assets-manifest" | "unsafe-url" | "inline-definition";
  readonly id: string;
  readonly url: string;
  readonly hash?: string;
  readonly bounds?: AuraVec3;
  /** True for a model declared with `model.unverifiedUrl(url)`: the renderer loads it with no SHA-256 check. */
  readonly unverifiedOptIn?: true;
}

export interface AuraAssetLoadState {
  readonly id: string;
  readonly type: AuraAssetType;
  /** The URL loaded: for a C-17 `"source"` / `"mobile"` variant, the variant file's URL. */
  readonly url: string;
  /** C-17 (`createAuraApp({ assets: { variant } })`): the variant whose file this model loads. Models only. */
  readonly variant?: "optimized" | "source" | "mobile";
  readonly status: "ready" | "optional-missing" | "error";
  readonly hash?: string;
  readonly provenance?: AuraAssetProvenance;
  readonly message?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// threejs-parity frozen types (docs/workflows/threejs-parity-gaps.md §5.0,
// task B-01). Written once by lane B; read-only for every other lane until the
// §7.3 integration checkpoint. Each lane compiles its kind to a
// `parity-not-implemented` validate error until its real path lands.
// ─────────────────────────────────────────────────────────────────────────────

/** ST-01/ST-02 (L4): live texture handle returned by `texture.*`. Field writes apply on the next upload; `needsUpdate` bumps the device revision exactly once. */
export type AuraTextureWrapMode = "clamp" | "repeat" | "mirror";
export type AuraTextureMinFilter = "nearest" | "linear" | "nearest-mipmap-nearest" | "linear-mipmap-nearest" | "nearest-mipmap-linear" | "linear-mipmap-linear";
export type AuraTextureMagFilter = "nearest" | "linear";
export type AuraTextureColorSpace = "srgb" | "linear";

export interface AuraTextureRef {
  channel?: 0 | 1;
  matrix?: import("./textureMapping.js").AuraTextureMatrix;
  mapping?: import("./textureMapping.js").AuraTextureMapping;
  premultiplyAlpha?: boolean;
  readonly kind: "aura-texture-ref";
  /** Stable handle id — also usable anywhere an `AuraAssetRef<"texture">` id is accepted. */
  readonly id: string;
  wrapS: AuraTextureWrapMode;
  wrapT: AuraTextureWrapMode;
  wrapR?: AuraTextureWrapMode;
  repeat: readonly [number, number];
  offset: readonly [number, number];
  /** UV rotation in radians around `center`. */
  rotation: number;
  center: readonly [number, number];
  anisotropy: number;
  minFilter: AuraTextureMinFilter;
  magFilter: AuraTextureMagFilter;
  generateMipmaps: boolean;
  colorSpace: AuraTextureColorSpace;
  flipY: boolean;
  /** Set true after mutating pixels/source; cleared by the device once the revision uploads. */
  needsUpdate: boolean;
  dispose(): void;
}

/** ST-03 (L4): create opts per `texture.*` factory; `source` is the live canvas/video/image. */
export interface AuraTextureDataOptions {
  /** Byte distance between consecutive source rows. Defaults to tightly packed. */
  readonly bytesPerRow?: number;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray | Float32Array | Uint16Array | Uint32Array | Int8Array | Int16Array | Int32Array;
  /**
   * Pixel format. Beside `rgba8`, `rgba16f` and `rgba32f` this accepts every
   * uncompressed colour format of the engine's format table, stored on the GPU
   * as written: `rg8`, `r16f`, `rg16f`, `r32f`, `rg32f`, the packed
   * `r11f_g11f_b10f`, `rgb9e5`, `rgb10a2` and `rgb10a2ui` (one `Uint32Array`
   * word per texel), and the integer formats `r8ui` ... `rgba32i`.
   * `rgb8` always expands to RGBA8. `r8` expands by default.
   */
  readonly format?: "rgba8" | "rgb8" | "r8" | "rgba16f" | "rgba32f" | "depth24" | AuraTextureDataFormat;
  readonly colorSpace?: AuraTextureColorSpace;
  /**
   * `r8` only. The default (true) keeps the long-standing behaviour: the one
   * channel is copied into red, green and blue of an RGBA8 texture (a
   * luminance texture, four bytes per texel). Pass false to store a real
   * single-channel `r8` texture (one byte per texel; a shader reads the value
   * in red, with green and blue 0 and alpha 1).
   */
  readonly expand?: boolean;
}
/** Uncompressed colour formats a data texture stores on the GPU as written (see `AuraTextureDataOptions.format`). */
export type AuraTextureDataFormat = Exclude<import("@aura3d/rendering").ColorTextureFormat, "rgba8" | "rgba16f" | "rgba32f" | "r8">;
export interface AuraTextureCanvasOptions { readonly canvas: unknown; readonly colorSpace?: AuraTextureColorSpace; readonly flipY?: boolean; }
export interface AuraTextureVideoOptions { readonly video: unknown; readonly colorSpace?: AuraTextureColorSpace; }
export interface AuraTextureCompressedOptions {
  readonly colorSpace?: AuraTextureColorSpace;
  readonly fallbackMipmaps?: readonly { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint16Array }[];
  readonly mipmaps: readonly { readonly data: Uint8Array; readonly width: number; readonly height: number }[]; readonly format: string; }
export interface AuraTextureDepthOptions { readonly width: number; readonly height: number; }
export interface AuraTextureCubeOptions { readonly faces: readonly unknown[]; readonly colorSpace?: AuraTextureColorSpace; }
export interface AuraTextureDataArrayOptions extends Omit<AuraTextureDataOptions, "width" | "height" | "data"> {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly data: Uint8Array | Uint8ClampedArray | Float32Array | Uint16Array | Uint32Array | Int8Array | Int16Array | Int32Array;
  readonly wrapR?: AuraTextureWrapMode;
}
export interface AuraTextureLoadOptions {
  /** Borrow a KTX2 registry configured for the target GPU. Defaults to the attached app registry, then RGBA8. */
  readonly decoderRegistry?: import("@aura3d/assets/browser").AssetDecoderRegistry;
  /** Linear Radiance / OpenEXR storage precision, default half. */
  readonly hdrType?: "half" | "float";
  readonly exr?: Pick<import("@aura3d/assets/browser").AuraEXRParseOptions, "part" | "layer" | "level" | "outputFormat">;
  readonly colorSpace?: AuraTextureColorSpace;
  /** Defaults to true for images and false for HDR/EXR. KTX2 uses its encoded orientation and rejects true. */
  readonly flipY?: boolean;
  readonly anisotropy?: number;
  readonly app?: AuraApp;
  readonly signal?: AbortSignal;
  readonly request?: import("@aura3d/assets").AssetRequestOptions;
  /** Byte progress for this operation only. Cube events identify the face by URL. */
  readonly onProgress?: (event: import("./types/runtime.js").AuraAssetProgressEvent) => void;
}

// ── SH-02 custom material (L1) ─────────────────────────────────────────────

export type AuraCustomUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4" | "color3" | "mat3" | "mat4" | "texture2d" | "texture2d-array" | "textureCube" | "texture-cube" | "texture3d" | import("@aura3d/rendering").DepthBindingKind;
/** Recursive data requires an explicit schema and initial value; WebGL cannot upload it. */
export type AuraCustomUniformSpec = AuraCustomUniformType
  | { readonly type: AuraCustomUniformType; readonly value?: unknown }
  | AuraCustomTextureAssetUniformSpec
  | { readonly type: "data"; readonly dataType: ShaderDataType; readonly value: UniformDataValue };
/**
 * A texture uniform with an upload colour space. `"srgb"` uploads a typed texture asset as sRGB, so the sampler returns
 * linear colour and filters in linear space. `"linear"` (the default without this field) samples the stored bytes as
 * they are. A `texture.*` handle carries its own `colorSpace` and ignores this field.
 *
 * @example
 * const uniforms = { albedo: { type: "texture2d", value: assets.bricks, colorSpace: "srgb" } } as const;
 */
export interface AuraCustomTextureAssetUniformSpec {
  readonly type: AuraCustomUniformType;
  readonly value?: unknown;
  readonly colorSpace: "srgb" | "linear";
}
/** Runtime material uniform write (handle.setUniform). */
export type AuraUniformValue = UniformDataValue | AuraVec3 | readonly AuraVec3[] | AuraTextureRef | AuraAssetRef<"texture"> | Texture;

interface AuraCustomStagePair {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
}

/**
 * SH-02 (L1): `material.custom(spec)` payload. GLSL is required —
 * `createAuraApp` mounts WebGL2 (PRD C2); `wgsl` is optional and runs only on
 * the WebGPU backend. A WGSL-only spec must fail `validate` (binding rule
 * 1.4.2). `patch` (SH-09) replaces named shader chunks and salts the cache key.
 *
 * Names the generated GLSL prelude provides, so you declare none of them
 * (a name you declare yourself wins over the alias):
 * - both stages: `uTime` (float seconds), `uResolution` (vec2), `modelMatrix`,
 *   `viewMatrix`, `projectionMatrix`, `modelViewMatrix`,
 *   `modelViewProjectionMatrix` (mat4), `normalMatrix` (mat3),
 *   `cameraPosition` (vec3). The `u_`-prefixed forms (`u_time`,
 *   `u_modelViewProjection`, ...) are the underlying uniforms.
 * - vertex stage only, and only declared when the source uses them:
 *   `position` (vec3), `normal` (vec3), `uv` (vec2). The default vertex stage
 *   is `gl_Position = u_modelViewProjection * vec4(position, 1.0);`.
 * - every key of `uniforms` becomes a uniform of that name (`foo` lowers to
 *   `u_foo` with a `#define foo u_foo`); names above are reserved and rejected.
 *
 * Not provided: the fragment output. Declare it yourself (the examples use
 * `out vec4 outColor;`) and write to it. The GLSL ES 3.00 version directive is added for you.
 */
export interface AuraCustomMaterialSpec {
  /** Ordered engine-provided mat4 fields at the beginning of a raw block. */
  readonly rawTransforms?: readonly ("u_modelViewProjection" | "u_modelMatrix" | "u_normalMatrix" | "u_geometryMatrix")[];
  /** Shared typed blocks retained by the forward and depth programs. */
  readonly uniformGroups?: readonly import("@aura3d/rendering").UniformsGroup[];
  /** Fail at construction when a required program feature is absent. */
  readonly requiredFeatures?: readonly ("paired" | "depth" | "skinning" | "uniformGroups")[];
  /** Program identity controlled by the author independently of uniform writes. */
  readonly programRevision?: string;
  /** Custom shadow program, compiled with the forward uniform schema. */
  readonly depthStages?: AuraCustomStagePair;
  /** Paired custom programs using the standard joint palette and vertex locations. */
  readonly skinningStages?: Readonly<Record<"four" | "eight", { readonly forward: AuraCustomStagePair; readonly depth: AuraCustomStagePair }>>;
  /** When present, both shader pairs are complete and must pass through unchanged. */
  readonly rawAttributes?: Readonly<Record<string, number>>;
  readonly glsl: { readonly vertex?: string; readonly fragment: string };
  readonly wgsl?: { readonly vertex?: string; readonly fragment?: string };
  readonly uniforms?: Readonly<Record<string, AuraCustomUniformSpec>>;
  /** Map authored uniform names to validated shader identifiers. */
  readonly uniformAliases?: Readonly<Record<string, string>>;
  readonly defines?: Readonly<Record<string, string | number | boolean>>;
  /** Default GLSL fragment float precision. Explicit shader declarations take precedence. */
  readonly precision?: "highp" | "mediump" | "lowp";
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly depthTest?: boolean;
  readonly side?: "front" | "back" | "double";
  readonly blending?: "normal" | "additive" | "subtractive" | "multiply" | "custom";
  readonly fog?: boolean;
  /** SH-09: `#include <name>` chunk replacement map; salts the program cache key. */
  readonly patch?: Readonly<Record<string, string>>;
  /** WGSL include replacements. GLSL replacements are never reused as WGSL. */
  readonly wgslPatch?: Readonly<Record<string, string>>;
  /**
   * Receive the key light's sun shadow. Adds `#include <a3d_shadow>` to the fragment shader and binds `u_a3dSunDirection`, so
   * `a3dSunShadowAuto(worldPos, normal)` returns 1 in light and less than 1 in shadow. Multiply your lit term by it.
   * Honours the light's `shadow` options (cascades, bias, normalBias, filter). GLSL only.
   */
  readonly receiveShadow?: boolean;
  /**
   * Read the opaque scene depth in the fragment stage (soft intersections, depth fades, thickness, shoreline foam).
   * Adds `#include <a3d_scene_depth>` to both fragment stages (GLSL and WGSL), which provides:
   *
   * - `a3dSoftDepthFade(fragCoord, worldPos, distance)`: 0 where the fragment touches opaque geometry, rising to 1 at
   *   `distance` metres in front of it (pass `gl_FragCoord.xy` / the WGSL `@builtin(position)` `.xy`).
   * - `a3dSceneLinearDepth(fragCoord)`: view-space distance to the opaque surface behind the fragment (`1e30` over sky).
   * - `a3dViewDepth(worldPos)`, `a3dSceneDepthAvailable()`, `a3dLinearizeSceneDepth(stored)`.
   *
   * The depth is the renderer's single-sample snapshot of the opaque pass (`aura.scene.depth.copy`), so it is bound for
   * materials that draw after it in the transparent phase (`transparent: true` or a blending mode). A frame with such a
   * material renders through the graph that produces the snapshot on WebGL2 and WebGPU (the default `createAuraApp`
   * route and postprocess chains). For an opaque material, a device without sampleable depth textures, or a frame
   * drawn straight to the canvas with `A3D_QR_CORE` off, `a3dSceneDepthAvailable()` is false and `a3dSoftDepthFade`
   * returns 1 (the material draws without the soft edge). Uniforms `u_a3dSceneDepth`, `u_a3dSceneDepthInfo` and `u_a3dSceneDepthSize`
   * are reserved.
   *
   * @example
   * material.custom({
   *   transparent: true, depthWrite: false, sceneDepth: true,
   *   glsl: { fragment: "in vec3 vWorld; out vec4 c; void main(){ c = vec4(1.0) * a3dSoftDepthFade(gl_FragCoord.xy, vWorld, 0.5); }", vertex: "..." }
   * })
   */
  readonly sceneDepth?: boolean;
  /** Portable per-light visibility. Call a3dLightVisibility(index, world, normal, screen)
   * in both fragment stages, with gl_FragCoord.xyz or the WGSL position.xyz. */
  readonly lightVisibility?: boolean;
  /**
   * GU47 E-D: cast shadows with the author vertex shader. The shadow depth pass then runs this material's
   * `glsl.vertex` (the matrix built-ins carry the light's view-projection) with a depth-only fragment, so vertex
   * displacement (sway, wind, waves) moves the shadow too. Absent or false: the plain position-only depth program
   * (today's behaviour). Whether the node casts at all is still the node's `castShadow`. GLSL only.
   */
  readonly castShadow?: boolean;
  /** Paired depth fragments. Both stages inherit the visible vertex shader, uniforms and varyings.
   * Write projected depth in RGB and discard uncovered fragments as in the visible stage. */
  readonly shadowDepth?: { readonly glsl: string; readonly wgsl: string };
  /** Point-face override. u_shadowPoint.xyz is the light position, .w is the shadow far plane.
   * Use radial distance for coverage and preserve projected depth for the atlas comparison. */
  readonly shadowDistance?: { readonly glsl: string; readonly wgsl: string };
  // three.js r187 parity (s04): per-material render state. Types and defaults: `nodes/materialRenderOptions.ts`.
  /** Draw both sides of a blended triangle in one pass (true) or back then front (false). Defaults to one pass. */
  readonly forceSinglePass?: boolean;
  readonly dithering?: boolean;
  readonly toneMapped?: boolean;
  /** Depth comparison (three.js `depthFunc`). Default `"less-equal"`. */
  readonly depthFunc?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["depthFunc"];
  /** Depth offset for coplanar surfaces such as decals (three.js `polygonOffset`, `polygonOffsetFactor`, `polygonOffsetUnits`). */
  readonly polygonOffset?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["polygonOffset"];
  /** Colour channels the shader writes: `false` for none, or `[red, green, blue, alpha]` (three.js `colorWrite`). */
  readonly colorWrite?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["colorWrite"];
  /** Stencil test and write state (three.js `stencilWrite`, `stencilFunc`, `stencilRef`, masks and operations). */
  readonly stencil?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["stencil"];
  /** Blend equation and factors for `blending: "custom"` (three.js `CustomBlending`). Setting it alone also selects custom blending. */
  readonly blendEquation?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["blendEquation"];
  /** Faces that cast this material's shadow: `"front"`, `"back"` or `"double"` (three.js `shadowSide`). Default: the faces `side` shows. */
  readonly shadowSide?: import("./materialRenderOptions.js").AuraMaterialRenderOptions["shadowSide"];
  /**
   * `true` draws the edges of the mesh's triangles as lines with this shader and leaves the faces empty (three.js
   * `wireframe`). Lines are one pixel wide. Default `false`.
   *
   * @example
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const shader = { glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(0.2, 1.0, 0.6, 1.0); }" } };
   * scene().add(primitives.box({ material: material.custom({ ...shader, wireframe: true }) }));
   */
  readonly wireframe?: boolean;
}

// ── SG-05 dynamic geometry (L2) ────────────────────────────────────────────

export type AuraIndexArray = Uint16Array | Uint32Array | readonly number[];
export type AuraAttributeArray = Float32Array | readonly number[] | readonly AuraVec3[] | readonly (readonly [number, number])[];

/** SG-05 (L2): `geometry.dynamic(spec)` / `handle.setGeometry(spec)` — accepts typed arrays or tuples. */
export interface AuraDynamicGeometrySpec {
  /** Authored local bounds retained when replacing vertex data with setGeometry. */
  readonly bounds?: AuraCustomGeometrySpec["bounds"];
  readonly positions: Float32Array | readonly number[] | readonly AuraVec3[];
  readonly normals?: Float32Array | readonly number[] | readonly AuraVec3[];
  readonly tangents?: AuraCustomGeometrySpec["tangents"];
  readonly uvs?: Float32Array | readonly (readonly [number, number])[];
  readonly uv1s?: AuraVec2Attribute;
  readonly colors?: Float32Array | readonly AuraColor[];
  readonly indices?: AuraIndexArray;
  /** R-23: author-named per-vertex attributes (three `setAttribute(name, BufferAttribute)`), bound by name in `material.custom` GLSL. */
  readonly attributes?: Readonly<Record<string, AuraCustomVertexAttributeSpec>>;
  /** R-23: `"points"` draws one point per vertex (three `Points`); the vertex shader sets gl_PointSize. */
  readonly topology?: "triangles" | "points";
  readonly groups?: readonly { readonly start: number; readonly count: number; readonly materialIndex?: number }[];
  readonly drawRange?: { readonly start: number; readonly count: number };
  readonly morphTargets?: readonly {
    readonly name?: string;
    readonly positions: Float32Array | readonly number[];
    readonly normals?: Float32Array | readonly number[];
    readonly tangents?: Float32Array | readonly number[];
  }[];
}
/** SG-05: per-frame partial attribute write; never reallocates when length is unchanged. */
export interface AuraAttributeUpdate {
  readonly array: AuraCustomVertexAttributeData;
  /** Element offset into the attribute (default 0). */
  readonly offset?: number;
  /** Skip full-buffer CPU bounds recalculation when pre-authored `bounds` already enclose dynamic vertices. */
  readonly skipBoundsRefresh?: boolean;
}

// ── SG-09 / SR-04 handle + spec members (L7) ───────────────────────────────

/** three's `Layers` shape, frozen for the node handle (SR-04). */
export interface AuraLayerMask {
  mask: number;
  set(channel: number): void;
  enable(channel: number): void;
  enableAll(): void;
  disable(channel: number): void;
  disableAll(): void;
  toggle(channel: number): void;
  test(layers: AuraLayerMask | { mask: number }): boolean;
  isEnabled(channel: number): boolean;
}

// ── New node kinds (L5/L6) ─────────────────────────────────────────────────

/** SG-06/AD-08 (L6): `lines.line/loop/segments/fat`. Compile → `parity-not-implemented` until L6 lands. */
export interface AuraLineNode extends AuraTransformSpec {
  /** Terminal cap. Only the two outer ends of a polyline receive caps. */
  readonly cap?: "butt" | "round" | "square";
  /** Fill the turn with a round join or leave adjacent segments butt-ended. */
  readonly join?: "round" | "none";
  readonly nodes?: import("./lines.js").AuraLineNodes;
  /** Two neighbouring face controls per pair of endpoints. */
  readonly controls?: readonly AuraVec3[];
  readonly kind: "line";
  readonly line: "line" | "loop" | "segments" | "fat";
  readonly name?: string;
  /**
   * Cast a shadow. An alpha-tested (`alphaTest`) or blended (`transparent`, translucent colour) caster cuts its
   * footprint out of the shadow: points by their round / mapped / masked screen footprint, sprites by their map and
   * mask, lines by their stroke alpha (hashed when blended). Absent: points and blended strokes do not cast; opaque
   * sprites and strokes do. With `shadows.rayTraced` points, sprites and lines are traced as sun-facing quads of their
   * on-screen (or world) size, cut by the same alpha.
   */
  readonly castShadow?: boolean;
  readonly positions: readonly AuraVec3[] | readonly number[] | Float32Array;
  /** Per-point colors; presence enables vertex coloring. */
  readonly colors?: readonly AuraColor[];
  readonly material?: AuraMaterialSpec;
  /** `fat` or `segments`: CSS pixel width (worldUnits:false) or world width (true). */
  readonly width?: number;
  readonly worldUnits?: boolean;
  readonly dashed?: boolean;
  readonly dashSize?: number;
  readonly gapSize?: number;
  readonly dashOffset?: number;
  readonly dashScale?: number;
  readonly alphaToCoverage?: boolean;
  readonly linearColors?: readonly (readonly [number, number, number, number])[];
  readonly distances?: readonly number[];
  readonly explicitDistances?: boolean;
  readonly visible?: boolean;
  readonly runtime?: AuraRuntimeNodeSpec;
}

/** SG-07 (L6): `points({...})`. Compile → `parity-not-implemented` until L6 lands. */
export interface AuraPointsNode extends AuraTransformSpec {
  readonly kind: "points";
  readonly name?: string;
  /**
   * Cast a shadow. An alpha-tested (`alphaTest`) or blended (`transparent`, translucent colour) caster cuts its
   * footprint out of the shadow: points by their round / mapped / masked screen footprint, sprites by their map and
   * mask, lines by their stroke alpha (hashed when blended). Absent: points and blended strokes do not cast; opaque
   * sprites and strokes do. With `shadows.rayTraced` points, sprites and lines are traced as sun-facing quads of their
   * on-screen (or world) size, cut by the same alpha.
   */
  readonly castShadow?: boolean;
  readonly positions: readonly AuraVec3[] | readonly number[] | Float32Array;
  /** CSS color strings (one per point) or typed linear RGBA: packed bytes / `Uint32Array` words / `Float32Array`. */
  readonly colors?: readonly AuraColor[] | Uint8Array | Uint8ClampedArray | Uint32Array | Float32Array;
  /** E6-00 §4: `points.stream(...)` declaration (capacity + layout, no payload). `positions` is empty for stream nodes. */
  readonly stream?: import("./pointStream.js").AuraPointStreamNodeSpec;
  readonly size?: number;
  readonly sizeAttenuation?: boolean;
  /** Maximum attenuated diameter as a fraction of target height, (0, 1]. Default 0.12. */
  readonly maxScreen?: number;
  /** Device-pixel limit for native points. Explicit limits use quads for depth-dependent sizes. */
  readonly maxPointSize?: number;
  /** Draw each point as a disc (fragments outside the inscribed circle are discarded) instead of a square. Default false. */
  readonly round?: boolean;
  readonly map?: AuraMaterialTextureInput;
  /** Green channel multiplies opacity. Both live handles retain their own sampler and UV transform. */
  readonly alphaMap?: AuraMaterialTextureInput;
  readonly alphaTest?: number;
  readonly transparent?: boolean;
  readonly material?: AuraMaterialSpec;
  readonly visible?: boolean;
  readonly runtime?: AuraRuntimeNodeSpec;
}

/** SG-08 (L6): `sprites.sprite({...})`. Compile → `parity-not-implemented` until L6 lands. */
export interface AuraSpriteNode extends AuraTransformSpec {
  readonly kind: "sprite";
  readonly name?: string;
  /**
   * Cast a shadow. An alpha-tested (`alphaTest`) or blended (`transparent`, translucent colour) caster cuts its
   * footprint out of the shadow: points by their round / mapped / masked screen footprint, sprites by their map and
   * mask, lines by their stroke alpha (hashed when blended). Absent: points and blended strokes do not cast; opaque
   * sprites and strokes do. With `shadows.rayTraced` points, sprites and lines are traced as sun-facing quads of their
   * on-screen (or world) size, cut by the same alpha.
   */
  readonly castShadow?: boolean;
  readonly map?: AuraMaterialTextureInput;
  /** Green channel multiplies opacity. Both live handles retain their own sampler and UV transform. */
  readonly alphaMap?: AuraMaterialTextureInput;
  readonly alphaTest?: number;
  /** Anchor point in [0,1]² (three's Sprite.center; default [0.5, 0.5]). */
  readonly center?: readonly [number, number];
  /** Screen-plane rotation in radians (three's SpriteMaterial.rotation). */
  readonly spriteRotation?: number;
  readonly sizeAttenuation?: boolean;
  readonly color?: AuraColor;
  readonly material?: AuraMaterialSpec;
  readonly visible?: boolean;
  readonly runtime?: AuraRuntimeNodeSpec;
}

/**
 * SG-02 (L5): `batched.mesh({...})` — multi-geometry instancing. Rendered by
 * `batchedNodeHandler` under `A3D_PARITY_BATCHING` (flag off → the flag-off
 * `parityPending` default keeps the `parity-not-implemented` validate error).
 */
export interface AuraBatchedNode extends AuraTransformSpec {
  readonly kind: "batched";
  readonly name?: string;
  /**
   * Stable id binding the node to its `BatchedMeshState` (builder clones
   * spread-copy the node, so the id — not object identity — is the key).
   * `batched.mesh` generates one; authored nodes may omit it (then
   * `runtime.id` binds, else a fresh id materializes at compile).
   */
  readonly batchedId?: string;
  readonly maxInstances: number;
  readonly maxVertices?: number;
  readonly maxIndices?: number;
  readonly material?: AuraMaterialSpec;
  /**
   * Draw route: "auto" = packed multi-draw on the generated-program path,
   * per-geometry instancing elsewhere; "multi-draw"/"loop" request the packed
   * route explicitly (degrading to "instanced" when unavailable); "instanced"
   * forces one draw per geometry.
   */
  readonly multiDraw?: "auto" | "multi-draw" | "loop" | "instanced";
  /** Initial geometry pool entries (primitives by name, or custom geometry). */
  readonly geometries?: readonly (AuraBuiltinPrimitive | AuraCustomGeometrySpec)[];
  readonly instances?: readonly AuraTransformSpec[];
  readonly instanceColors?: readonly AuraColor[];
  /** Whether live batch members are sorted before submission (three.js `BatchedMesh.sortObjects`, default `true`). */
  readonly sortObjects?: boolean;
  /** Whether each member is frustum-culled individually (three.js `BatchedMesh.perObjectFrustumCulled`, default `true`). */
  readonly perObjectFrustumCulled?: boolean;
  readonly visible?: boolean;
  readonly runtime?: AuraRuntimeNodeSpec;
}

import type {
  AuraApp,
  AuraAppRegistry,
  AuraAppTarget,
  AuraCreateAppOptions,
  AuraCreateGameAppOptions,
  AuraDiagnosticsOptions,
  AuraFountainParticleLayer,
  AuraFrameCallback,
  AuraFrameInfo,
  AuraRuntimeNodeHandle,
  AuraRuntimeNodeImportedAssetDiagnostic,
  AuraRuntimeNodeImportedAssetEvidence,
  AuraRuntimeNodeImportedAssetEvidenceInput,
  AuraRuntimeNodeRegistry,
  AuraRuntimeNodeSnapshot,
  AuraRuntimeState,
  AuraSceneEvidence,
  AuraScreenshot,
  AuraScreenshotOptions,
  AuraFrameCapture,
  AuraFrameCaptureDisplay,
  AuraFrameCaptureOptions,
  ProductionRuntimeActorEntry,
  ProductionRuntimeLightDescriptor,
  ProductionRuntimePrimitiveEntry,
  ProductionRuntimePrimitiveResource,
  ProductionRuntimePrimitiveState,
  WebGLModel,
  WebGLRenderController,
  WebGLSceneRenderer
} from "./types/runtime.js";

export type {
  AuraSceneEvidence,
  AuraFrameInfo,
  AuraFrameCallback,
  AuraRenderTermination,
  AuraRuntimeNodeSnapshot,
  AuraRuntimeNodeHandle,
  AuraRuntimeNodeImportedAssetEvidence,
  AuraRuntimeNodeImportedAssetDiagnostic,
  AuraRuntimeNodeImportedAssetEvidenceInput,
  AuraRuntimeNodeRegistry,
  AuraRuntimeState,
  AuraApp,
  AuraCreateAppOptions,
  AuraCreateGameAppOptions,
  AuraDiagnosticsOptions,
  AuraScreenshot,
  AuraScreenshotOptions,
  AuraFrameCapture,
  AuraFrameCaptureDisplay,
  AuraFrameCaptureOptions,
  AuraAppTarget,
  AuraAppRegistry,
  WebGLRenderController,
  ProductionRuntimeActorEntry,
  ProductionRuntimePrimitiveEntry,
  ProductionRuntimePrimitiveResource,
  ProductionRuntimePrimitiveState,
  ProductionRuntimeLightDescriptor,
  AuraFountainParticleLayer,
  WebGLSceneRenderer,
  WebGLModel
} from "./types/runtime.js";

/** One `lighting.bakeLightMap` target in `AuraSceneLightingReport.lightmaps`. */
export interface AuraSceneLightingLightmapReport {
  readonly name: string;
  /** "baking" until the first pass is applied; "refining" while the full-sample pass runs; then "complete". */
  readonly state: "pending" | "baking" | "refining" | "complete" | "failed";
  readonly samples: number;
  readonly resolution: number;
  readonly error?: string;
}

/** Ray-traced scene lighting state (`diagnostics().renderer.runtime.sceneLighting`). */
export interface AuraSceneLightingReport {
  /** Where scene rays are traced: WebGPU compute kernels or the CPU tracer. */
  readonly backend: "webgpu-compute" | "cpu";
  /** The scene BVH: triangles traced (all of them), nodes, last build time and where it ran. */
  readonly bvh: null | {
    readonly triangles: number;
    readonly nodes: number;
    readonly state: "ready" | "building";
    readonly lastBuildMs: number;
    readonly site: "main-thread" | "worker" | "refit";
    readonly refits: number;
  };
  /**
   * WebGPU path: GPU time of the last measured frame's GI compute passes and the dispatches of the last frame. On a device
   * without timestamp queries (`gpuTiming: "queue-completion"`) the time runs from the GI submit until the queue drained.
   */
  readonly gpu: null | {
    readonly lastGpuMs: number | null;
    readonly gpuTiming?: "timestamp" | "queue-completion";
    readonly dispatches: readonly { readonly kernel: string; readonly groups: readonly [number, number] }[];
  };
  readonly lightmaps: readonly AuraSceneLightingLightmapReport[];
  readonly voxelReflections: null | {
    readonly resolution: number;
    readonly sharedWithRadianceCache: boolean;
    readonly stampedDraws: number;
  };
  readonly radianceCache: null | {
    readonly resolution: number;
    readonly surfaceCells: number;
    readonly completedPasses: number;
    readonly lastUpdateMs: number;
    readonly stampedDraws: number;
  };
  readonly ddgi: null | {
    readonly probes: number;
    readonly convergedProbes: number;
    readonly inactiveProbes: number;
    readonly lastUpdateMs: number;
    /** Rays per probe update. */
    readonly raysPerFrame: number;
    /** Probes traced per frame (all probes on WebGPU unless the ray budget is smaller). */
    readonly probesPerFrame: number;
    /** `Σ|ΔE| / Σ|E|` of the last update's irradiance texels; converged below 0.02. */
    readonly relativeChange: number;
    readonly triangles: number;
    readonly stampedDraws: number;
    readonly unlitDraws: number;
  };
}
