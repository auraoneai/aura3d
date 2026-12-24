// Split from nodes/types.ts (PRD-15 T3.9 max-file-lines): runtime/app-facing
// interfaces moved here verbatim; re-exported through ../types.js unchanged.

import type { AnimationPose } from "@aura3d/animation";
import type { AuraCollisionLayers, AuraPhysicsRuntime } from "../../PhysicsRuntime.js";
import type { AuraNodeBuilder } from "../builder.js";
import type { AuraPerformanceQuality } from "../../RootRuntimeSupport.js";
import type { AuraRuntimeNodeAnimationPoseBindingMetadata, AuraRuntimeNodeAnimationBindingMetadata, AuraRuntimeNodeBounds, AuraRuntimeNodeEffectAttachment, RuntimeNodeBoundsInput, RuntimeNodeMorphTargetWeights } from "../../RuntimeNodeHandle";
import type { AuraSceneBuilder, scene } from "../scene.js";
import type { PhysicsContinuousCollisionDescriptor } from "@aura3d/physics/solverless";
import type { GameAppRuntimeOptions } from "../../GameAppRuntime";
import type { createGameInput, GameInputOptions } from "../../GameRuntimeCore";
import type { SdfTextOcclusionPolicy, Geometry, InstancedPBRMaterial, InstancedUnlitMaterial, PBRMaterial, PortableShaderMaterial, TexturedPBRMaterial, TexturedUnlitMaterial, UnlitMaterial, CollectedLight } from "@aura3d/rendering";
import type { TypedGLBActor, TypedGLBActorEvidence } from "../../../production-runtime/TypedGLBActor.js";
import type { AuraModelMaterialHandle } from "../../../contracts/materials.js";
import type { animation } from "../animation.js";
import type { effects } from "../effects.composite.js";
import type { geometry } from "../geometry.js";
import type { interactions } from "../interactions.js";
import type { labels } from "../labels.js";
import type { performance } from "../../performanceEvidence.js";
import type { primitives } from "../primitives.js";
import type { renderer } from "../../rendererDiagnostics.js";
import type { camera } from "../camera.js";
import type { collectGameRuntimeEvidence as collectGameRuntimeEvidenceV105, GameRuntimeEvidence, GameRuntimeEvidenceOptions } from "../../GameEvidence";
import type { material } from "../material.js";
import type { assets } from "../../AssetDecoders.js";
import type {
  AuraAnimationSpec,
  AuraAssetProvenance,
  AuraAttributeUpdate,
  AuraBackend,
  AuraCameraMode,
  AuraColor,
  AuraCreateAppRendererOptions,
  AuraDiagnostics,
  AuraDynamicGeometrySpec,
  AuraEffectNode,
  AuraHelperBudgetId,
  AuraHelperPerformanceBudget,
  AuraInteractionNode,
  AuraLabelNode,
  AuraLayerMask,
  AuraLightType,
  AuraMaterialSpec,
  AuraModelNode,
  AuraPrimitiveNode,
  AuraRendererDiagnosticReport,
  AuraSceneNode,
  AuraSceneSnapshot,
  AuraTransformSpec,
  AuraUniformValue,
  AuraVec3
} from "../types.js";

/**
 * A summary of what a scene declares, returned by `collectAuraSceneEvidence` and found at
 * `app.diagnostics().evidence`: physics, interactions, camera, animation, labels, helper performance budgets, the
 * game-runtime and renderer reports, and the provenance of each model asset.
 */
export interface AuraSceneEvidence {
  readonly physics: {
    readonly worldAttached: boolean;
    readonly bodies: number;
    readonly colliders: number;
    readonly contacts: number;
    readonly steps: number;
    readonly resets: number;
    readonly nodesWithPhysics: number;
    readonly sensors: number;
  };
  readonly interactions: {
    readonly modes: readonly AuraInteractionNode["mode"][];
    readonly orbitEnabled: boolean;
    readonly hoverTargets: readonly string[];
    /** Nodes hover interactions mark as selected (`interactions.hover({ selected })`). */
    readonly hoverSelections: readonly string[];
    readonly dragTargets: readonly string[];
    readonly impulseTargets: readonly string[];
  };
  readonly camera: {
    readonly mode: AuraCameraMode;
    readonly orbitEnabled: boolean;
    readonly followTarget?: string;
    readonly captureTime?: number;
  };
  readonly animation: {
    readonly animatedNodes: number;
    readonly turntableEnabled: boolean;
    readonly walkEnabled: boolean;
    readonly clips: readonly string[];
  };
  readonly labels: {
    readonly count: number;
    readonly kinds: readonly AuraLabelNode["label"][];
    readonly occlusionAware: number;
    readonly collisionAvoidance: number;
  };
  readonly performance: {
    readonly budgets: readonly AuraHelperPerformanceBudget[];
    readonly helperCount: number;
    readonly nodeBudgetExceeded: readonly AuraHelperBudgetId[];
  };
  readonly gameRuntime: GameRuntimeEvidence;
  readonly rendering: AuraRendererDiagnosticReport;
  readonly assets: readonly AuraAssetProvenance[];
}

export interface AuraFrameInfo {
  readonly dt: number;
  readonly fixedDt: number;
  readonly time: number;
  readonly frame: number;
  readonly alpha: number;
  readonly paused: boolean;
  readonly source: "raf" | "manual" | "fixed";
  readonly substep: number;
  readonly substeps: number;
}

export type AuraFrameCallback = (frame: AuraFrameInfo) => void;

export interface AuraRuntimeNodeSnapshot {
  readonly id: string;
  readonly kind: AuraSceneNode["kind"];
  readonly name?: string;
  readonly tags: readonly string[];
  readonly position: AuraVec3;
  readonly pivot: AuraVec3;
  readonly rotation: AuraVec3;
  readonly scale: number | AuraVec3;
  readonly visible: boolean;
  readonly animation?: AuraAnimationSpec;
  readonly animationBinding?: AuraRuntimeNodeAnimationBindingMetadata;
  readonly animationPose?: AnimationPose;
  readonly animationPoseBinding?: AuraRuntimeNodeAnimationPoseBindingMetadata;
  readonly importedAssetEvidence?: AuraRuntimeNodeImportedAssetEvidence;
  readonly morphTargets?: RuntimeNodeMorphTargetWeights;
  readonly bounds?: AuraRuntimeNodeBounds;
  readonly effects?: readonly AuraRuntimeNodeEffectAttachment[];
  /** Live per-instance transforms (`setInstances`) on instanced and batched nodes. */
  readonly instances?: readonly AuraTransformSpec[];
  /** Dense per-instance column-major mat4s written by `setInstanceMatrices` (instanced primitive nodes only). */
  readonly instanceMatrices?: Float32Array;
  /** Dense per-instance linear RGBA written by `setInstanceMatrices`. */
  readonly instanceRgba?: Float32Array;
}

/** GU47 E-B: `handle.setLight` patch (PRD §3.1 E-B). */
export interface AuraLightPatch {
  /** Applied on the next frame. Camera edits are local-only and focus is spot-only. */
  readonly shadow?: Pick<import("../../../contracts/lighting.js").AuraLocalShadowOptions,
    "mapSize" | "camera" | "intensity" | "bias" | "normalBias" | "normalBiasUnits" | "filter" | "softness" | "filterQuality"> & {
    readonly autoUpdate?: boolean;
    readonly needsUpdate?: boolean;
  };
  readonly color?: string;
  /** three.js `HemisphereLight.color` spelling: alias of `color` (the sky colour); `color` wins. */
  readonly skyColor?: string;
  /** three.js `HemisphereLight.groundColor`: runtime ground colour patch for hemisphere lights. */
  readonly groundColor?: string;
  readonly intensity?: number;
  readonly power?: number;
  readonly distance?: number;
  readonly direction?: AuraVec3;
  readonly position?: AuraVec3;
}

/** GU47 E-B: `handle.setLight` options. */
export interface AuraLightTransitionOptions {
  readonly transitionSeconds?: number;
}

export interface AuraRuntimeNodeHandle {
  readonly id: string;
  readonly kind: AuraSceneNode["kind"];
  readonly name?: string;
  readonly tags: readonly string[];
  /** C-37 (PRD 15): per-node version counter, incremented by every mutator on the handle. */
  readonly version: number;
  /**
   * Position in the parent's space (three.js `Object3D.position`), like `rotation`, `scale` and every transform setter.
   * A node inside a group is parent-local, models and primitives included since 5.7.0 (they read and wrote world
   * coordinates before). `getWorldPosition()` / `getWorldQuaternion()` / `getWorldScale()` give the world pose.
   */
  position: AuraVec3;
  /** Rotation and scale origin in local coordinates. */
  readonly pivot: AuraVec3;
  rotation: AuraVec3;
  scale: number | AuraVec3;
  visible: boolean;
  /** Parent-local, like `position`: a node inside a moving group keeps this offset from it. */
  setPosition(x: number, y: number, z: number): this;
  setPivot(x: number, y: number, z: number): this;
  setTransform(transform: { readonly position?: AuraVec3; readonly rotation?: AuraVec3; readonly scale?: number | AuraVec3; readonly pivot?: AuraVec3 }): this;
  translate(x: number, y: number, z: number): this;
  setRotation(x: number, y: number, z: number): this;
  /** Sprites only. Origin is the lower-left corner. */
  setCenter?(x: number, y: number): this;
  setScale(scale: number | AuraVec3): this;
  setVisible(visible: boolean): this;
  /** Reshape font-backed world text and update its mounted resources on the next frame. */
  setText(text: string): this;
  setMaterial(material: AuraMaterialSpec): this;
  /**
   * three.js `material.color.set(c)` / `light.color.set(c)`: a light node writes `setLight({ color })`, a primitive or
   * instance node writes `setMaterial({ ...material, color })`. Models, groups and shader materials throw a
   * RangeError naming the call to use (handle.materials, setUniform).
   *
   * `setColor`, `setIntensity`, `setOpacity` and `setEmissive` are optional in the type (added in 5.3.0, a minor release:
   * existing implementations of this interface stay valid). Every handle the engine returns has them, so call them as
   * `handle.setColor?.(c)` (or `handle.setColor!(c)`).
   */
  setColor?(color: AuraColor): this;
  /** three.js `light.intensity = v`: light nodes only (`setLight({ intensity })`); other kinds throw and name `setEmissive`. */
  setIntensity?(intensity: number): this;
  /** three.js `material.opacity = a`: `setMaterial({ ...material, opacity })`; Aura3D blends whenever opacity < 1. */
  setOpacity?(opacity: number): this;
  /** three.js `material.emissive.set(c)` (+ `emissiveIntensity`): `setMaterial({ ...material, emissive, emissiveIntensity })`. */
  setEmissive?(color: AuraColor, intensity?: number): this;
  /**
   * GU47 E-B (light nodes; attached under A3D_QR_LIGHTING): retune the light at runtime. Every field is optional and
   * absolute: `color` (sRGB, blended in linear light), `intensity`, `power` (lumens-style unit converted with the
   * light's kind, point: power / 4π, spot: power / π, rect: power / (π·width·height); takes precedence over
   * `intensity` for point and spot lights), `distance` (range), `direction` (aims a directional / spot light; the aim then stays fixed while the
   * light moves, where an unpatched light re-aims at its authored target) and `position` (written through
   * `setPosition`). With `transitionSeconds` the change blends linearly from the value shown on the next frame;
   * otherwise it applies on the next frame. Ambient / hemisphere / probe lights take `color` and `intensity`.
   * Every light node follows `setPosition` each frame, and `setVisible(false)` removes its light and shadow.
   */
  setLight?(patch: AuraLightPatch, opts?: AuraLightTransitionOptions): void;
  /** GU47 (declared by E-B, implemented by E-H): a named part of a model node as its own handle. */
  part?(name: string): AuraRuntimeNodeHandle | undefined;
  /** Authored material controls on main-thread models when the materials feature is enabled. */
  readonly materials?: AuraModelMaterialHandle;
  setInstances(transforms: readonly AuraTransformSpec[], colors?: readonly AuraColor[]): this;
  /**
   * Dense per-frame instance write: `matrices` holds `count` column-major mat4s (T·R·S per instance, without the
   * node `size`, which the compiler folds in), `rgba` optionally holds `count` linear RGBA colors. The arrays are
   * copied into node-owned storage that is reused while `count` stays the same, so a steady-state call allocates
   * nothing and no per-instance object is built. `count` may not exceed the declared instance capacity.
   */
  setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array): this;
  play(clip: string, options?: Omit<AuraAnimationSpec, "clip">): this;
  setAnimation(animation: AuraAnimationSpec | undefined): this;
  setAnimationBinding(binding: AuraRuntimeNodeAnimationBindingMetadata | undefined): this;
  setAnimationPose(pose: AnimationPose | undefined, metadata?: AuraRuntimeNodeAnimationPoseBindingMetadata): this;
  animationPose(): AnimationPose | undefined;
  setImportedAssetEvidence(evidence: AuraRuntimeNodeImportedAssetEvidence | undefined): this;
  importedAssetEvidence(): AuraRuntimeNodeImportedAssetEvidence | undefined;
  setMorphTarget(name: string, weight: number): this;
  setMorphTargets(weights: RuntimeNodeMorphTargetWeights): this;
  morphTargets(): RuntimeNodeMorphTargetWeights;
  /** First-class named morph-influence API: read a target's weight (omit `weight`), or set it (e.g. `node.morphInfluence("smile", 0.8)`). */
  morphInfluence(name: string, weight?: number): this | number;
  bounds(): AuraRuntimeNodeBounds;
  attachEffect(effect: AuraRuntimeNodeEffectAttachment): this;
  effects(): readonly AuraRuntimeNodeEffectAttachment[];
  snapshot(): AuraRuntimeNodeSnapshot;
  // ── threejs-parity (§5.0, task B-01) — frozen handle members; optional until the owning lane lands (C-38 convention).
  /** SG-09 (L7): three's Object3D.renderOrder — draw-order override applied at collect time. Default 0. */
  renderOrder: number;
  /** SG-09 (L7): three's Object3D.frustumCulled. Default true. */
  frustumCulled: boolean;
  /** SG-09/SR-04 (L7): three's Object3D.layers — bitmask tested against the camera's mask. */
  readonly layers: AuraLayerMask;
  /** SG-09 (L7): three's Object3D.userData — free-form author metadata. */
  readonly userData: Record<string, unknown>;
  /** SG-09 (L7): depth-first visit of this node's subtree (self included). */
  traverse(callback: (handle: AuraRuntimeNodeHandle) => boolean | void): void;
  /** SG-09 (L7): world-space transforms resolved through the parent chain. */
  getWorldPosition(): AuraVec3;
  getWorldQuaternion(): import("../../../contracts/sceneGraph").AuraQuat;
  getWorldScale(): AuraVec3;
  /** SG-09 (L7): re-parent `child` under this node preserving its world transform (three's Object3D.attach). */
  attach(child: AuraRuntimeNodeHandle): this;
  /** SH-02 (L1): write a `material.custom` uniform without recompiling the program. */
  setUniform?(name: string, value: AuraUniformValue): this;
  /** SG-05 (L2): replace the node's geometry; reallocates only when vertex count changes. */
  setGeometry?(geometry: AuraDynamicGeometrySpec): this;
  /** SG-05 (L2): per-frame partial attribute upload ("position" | "normal" | "color" | "uv" | custom name). */
  updateAttribute?(name: string, update: AuraAttributeUpdate): this;
  /** SA-05 (L8): morph-target name → index dictionary (three's morphTargetDictionary). */
  morphTargetDictionary?(): Record<string, number>;
  /**
   * Turn the node so its forward axis (local -Z, the camera convention the `lookAt` node option uses) faces a
   * point in world coordinates. A parent's rotation is accounted for. A target at the node's own position leaves
   * the rotation unchanged.
   *
   * @example
   * ```ts
   * import { createAuraApp, primitives, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp("#app", { scene: scene().add(primitives.cone({ name: "turret" }).runtime({ id: "turret" })) });
   * await app.ready();
   * app.nodes.require("turret").lookAt?.([4, 0, -3]);
   * ```
   */
  lookAt?(target: AuraVec3, up?: AuraVec3): this;
  /**
   * The direction the node faces in world coordinates, as a unit vector: its local -Z axis, the axis `lookAt`
   * points at the target.
   *
   * @example
   * ```ts
   * import { createAuraApp, primitives, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp("#app", { scene: scene().add(primitives.box({ name: "crate" }).runtime({ id: "crate" })) });
   * await app.ready();
   * console.log(app.nodes.require("crate").getWorldDirection?.()); // [0, 0, -1]
   * ```
   */
  getWorldDirection?(): AuraVec3;
  /**
   * Convert a point from the node's local coordinates to world coordinates.
   *
   * @example
   * ```ts
   * import { createAuraApp, primitives, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp("#app", { scene: scene().add(primitives.box({ name: "crate", position: [2, 0, 0] }).runtime({ id: "crate" })) });
   * await app.ready();
   * console.log(app.nodes.require("crate").localToWorld?.([0, 1, 0])); // [2, 1, 0]
   * ```
   */
  localToWorld?(point: AuraVec3): AuraVec3;
  /**
   * Convert a point from world coordinates to the node's local coordinates.
   *
   * @example
   * ```ts
   * import { createAuraApp, primitives, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp("#app", { scene: scene().add(primitives.box({ name: "crate", position: [2, 0, 0] }).runtime({ id: "crate" })) });
   * await app.ready();
   * console.log(app.nodes.require("crate").worldToLocal?.([2, 1, 0])); // [0, 1, 0]
   * ```
   */
  worldToLocal?(point: AuraVec3): AuraVec3;
  /**
   * The first node in this node's sub-tree (itself included) with the given name, or `undefined`.
   *
   * @example
   * ```ts
   * import { createAuraApp, group, primitives, scene } from "@aura3d/engine";
   *
   * const car = group("car", [primitives.cylinder({ name: "wheel" })]).runtime({ id: "car" });
   * const app = createAuraApp("#app", { scene: scene().add(car) });
   * await app.ready();
   * const wheel = app.nodes.require("car").getObjectByName?.("wheel");
   * ```
   */
  getObjectByName?(name: string): AuraRuntimeNodeHandle | undefined;
  /**
   * The node in this node's sub-tree (itself included) with the given runtime id, or `undefined`.
   *
   * @example
   * ```ts
   * import { createAuraApp, group, primitives, scene } from "@aura3d/engine";
   *
   * const car = group("car", [primitives.cylinder({ name: "wheel" }).runtime({ id: "wheel-fl" })]).runtime({ id: "car" });
   * const app = createAuraApp("#app", { scene: scene().add(car) });
   * await app.ready();
   * const wheel = app.nodes.require("car").getObjectById?.("wheel-fl");
   * ```
   */
  getObjectById?(id: string): AuraRuntimeNodeHandle | undefined;
  /**
   * The first node in this node's sub-tree whose property `name` equals `value`. The property is read from the
   * handle (`kind`, `name`, `visible`, `renderOrder`, ...) and, when the handle has no such member, from its
   * `userData`.
   *
   * @example
   * ```ts
   * import { createAuraApp, group, primitives, scene } from "@aura3d/engine";
   *
   * const level = group("level", [primitives.box({ name: "door", userData: { role: "exit" } })]).runtime({ id: "level" });
   * const app = createAuraApp("#app", { scene: scene().add(level) });
   * await app.ready();
   * const exit = app.nodes.require("level").getObjectByProperty?.("role", "exit");
   * ```
   */
  getObjectByProperty?(name: string, value: unknown): AuraRuntimeNodeHandle | undefined;
  /**
   * Visit this node and its descendants, skipping every sub-tree whose root is hidden. Return `false` from the
   * callback to stop.
   *
   * @example
   * ```ts
   * import { createAuraApp, group, primitives, scene } from "@aura3d/engine";
   *
   * const level = group("level", [primitives.box({ name: "door" })]).runtime({ id: "level" });
   * const app = createAuraApp("#app", { scene: scene().add(level) });
   * await app.ready();
   * const names: (string | undefined)[] = [];
   * app.nodes.require("level").traverseVisible?.((node) => { names.push(node.name); });
   * ```
   */
  traverseVisible?(callback: (handle: AuraRuntimeNodeHandle) => boolean | void): void;
  /**
   * Visit this node's parent, then its parent, up to the top. The node itself is not visited. Return `false` from
   * the callback to stop.
   *
   * @example
   * ```ts
   * import { createAuraApp, group, primitives, scene } from "@aura3d/engine";
   *
   * const car = group("car", [primitives.cylinder({ name: "wheel" }).runtime({ id: "wheel" })]).runtime({ id: "car" });
   * const app = createAuraApp("#app", { scene: scene().add(car) });
   * await app.ready();
   * app.nodes.require("wheel").traverseAncestors?.((node) => { console.log(node.id); }); // "car"
   * ```
   */
  traverseAncestors?(callback: (handle: AuraRuntimeNodeHandle) => boolean | void): void;
}

/**
 * What is known about a model that was imported onto a runtime node: its asset id, skeleton, clips and active clip,
 * skinning palette, morph targets and their weights, bounds, render item counts and diagnostics. Read it from a
 * runtime node handle, or build one with `createRuntimeNodeImportedAssetEvidence`.
 */
export interface AuraRuntimeNodeImportedAssetEvidence {
  readonly kind: "aura-runtime-node-imported-asset-evidence";
  readonly assetId: string;
  readonly nodeId?: string | undefined;
  readonly skeleton?: {
    readonly boneCount: number;
    readonly boneNames: readonly string[];
  } | undefined;
  readonly clips: readonly string[];
  readonly activeClip?: string | undefined;
  readonly skinningPalette?: {
    readonly jointCount: number;
    readonly matrixCount: number;
    readonly updated: boolean;
  } | undefined;
  readonly morphTargets: readonly string[];
  readonly activeMorphTargets: RuntimeNodeMorphTargetWeights;
  readonly missingMorphTargets: readonly string[];
  readonly bounds?: AuraRuntimeNodeBounds | undefined;
  /**
   * World-space bounds of the posed (skinned) mesh for the submitted frame.
   * Opt-in per node via the `aura:evidence-deformed-bounds` runtime tag,
   * because it evaluates the skinned envelope on the CPU.
   */
  readonly deformedBounds?: AuraRuntimeNodeBounds | undefined;
  readonly renderItemCount: number;
  readonly skinnedRenderItemCount: number;
  readonly morphRenderItemCount: number;
  readonly lastMaterialTracksApplied?: number | undefined;
  readonly lastLightTracksApplied?: number | undefined;
  readonly lastFootPlantingGroundedFeet?: number | undefined;
  readonly lastFootPlantingTargetError?: number | undefined;
  readonly lastFootPlantingHipOffset?: number | undefined;
  readonly lastFootPlantingMissingLegs?: readonly string[] | undefined;
  readonly lastFootPlantingDeformation?: TypedGLBActorEvidence["lastFootPlantingDeformation"];
  readonly lastFootPlantingSurfaces?: TypedGLBActorEvidence["lastFootPlantingSurfaces"];
  readonly lastFootPlantingFeet?: readonly { readonly side: "left" | "right"; readonly worldPosition: readonly [number, number, number]; readonly contactError: number; readonly locked: boolean }[] | undefined;
  readonly footPlantingConfigured?: boolean | undefined;
  readonly diagnostics: readonly AuraRuntimeNodeImportedAssetDiagnostic[];
}

export interface AuraRuntimeNodeImportedAssetDiagnostic {
  readonly severity: "info" | "warning" | "error";
  readonly code:
    | "missing-clip"
    | "missing-bone"
    | "missing-morph"
    | "missing-skeleton"
    | "missing-skinning-palette"
    | "missing-render-items";
  readonly message: string;
}

/**
 * The facts `createRuntimeNodeImportedAssetEvidence` turns into an evidence record. Only `assetId` is required. The
 * three `required*` lists name clips, bones and morph targets that must be present; each missing one becomes an error
 * diagnostic.
 */
export interface AuraRuntimeNodeImportedAssetEvidenceInput {
  readonly assetId: string;
  readonly nodeId?: string | undefined;
  readonly skeletonBones?: readonly string[] | undefined;
  readonly clips?: readonly string[] | undefined;
  readonly activeClip?: string | undefined;
  readonly skinningPalette?: {
    readonly jointCount: number;
    readonly matrixCount?: number | undefined;
    readonly updated?: boolean | undefined;
  } | undefined;
  readonly morphTargets?: readonly string[] | undefined;
  readonly activeMorphTargets?: RuntimeNodeMorphTargetWeights | undefined;
  readonly missingMorphTargets?: readonly string[] | undefined;
  readonly bounds?: AuraRuntimeNodeBounds | RuntimeNodeBoundsInput | undefined;
  readonly deformedBounds?: AuraRuntimeNodeBounds | undefined;
  readonly renderItemCount?: number | undefined;
  readonly skinnedRenderItemCount?: number | undefined;
  readonly morphRenderItemCount?: number | undefined;
  readonly lastMaterialTracksApplied?: number | undefined;
  readonly lastLightTracksApplied?: number | undefined;
  readonly lastFootPlantingGroundedFeet?: number | undefined;
  readonly lastFootPlantingTargetError?: number | undefined;
  readonly lastFootPlantingHipOffset?: number | undefined;
  readonly lastFootPlantingMissingLegs?: readonly string[] | undefined;
  readonly lastFootPlantingDeformation?: TypedGLBActorEvidence["lastFootPlantingDeformation"];
  readonly lastFootPlantingSurfaces?: TypedGLBActorEvidence["lastFootPlantingSurfaces"];
  readonly lastFootPlantingFeet?: readonly { readonly side: "left" | "right"; readonly worldPosition: readonly [number, number, number]; readonly contactError: number; readonly locked: boolean }[] | undefined;
  readonly footPlantingConfigured?: boolean | undefined;
  readonly requiredClips?: readonly string[] | undefined;
  readonly requiredBones?: readonly string[] | undefined;
  readonly requiredMorphTargets?: readonly string[] | undefined;
}

/** Mounted nodes implement sprite controls even when an older adapter omits them. */
export interface MountedRuntimeNodeHandle extends AuraRuntimeNodeHandle {
  /** Sprites only. A single angle rotates the billboard in its screen plane. */
  setRotation(radians: number): this;
  setRotation(x: number, y: number, z: number): this;
  setCenter(x: number, y: number): this;
}

export interface AuraRuntimeNodeRegistry<T extends AuraRuntimeNodeHandle = AuraRuntimeNodeHandle> {
  get(id: string): T | undefined;
  require(id: string): T;
  has(id: string): boolean;
  ids(): readonly string[];
  all(): readonly T[];
  // C-37 merge (PR 0a, optional until PRD 15's real add/remove lands)
  add?(node: AuraSceneNode | AuraNodeBuilder<AuraSceneNode> | import("../sceneNodeLowering.js").AuraDescriptorInput, options?: { readonly parent?: string }): T;
  remove?(idOrHandle: string | AuraRuntimeNodeHandle): boolean;
  readonly version?: number;
}

export interface AuraRuntimeState {
  readonly paused: boolean;
  readonly frame: number;
  readonly time: number;
  readonly fixedDt: number;
  readonly alpha: number;
}

/** Observable outcome of waiting for a requested mount stage. */
export type AuraReadyOutcome =
  | { readonly state: "ready"; readonly stage: "renderer" | "first-frame"; readonly backend: "webgl2" | "webgpu" }
  | { readonly state: "failed"; readonly code: string; readonly message: string }
  | { readonly state: "cancelled" | "disposed" }
  | { readonly state: "superseded" };

/** The terminal state of one renderer mount, identified by its app-local revision. */
export type AuraRenderTermination =
  | { readonly state: "failed"; readonly revision: number; readonly code: string; readonly message: string }
  | { readonly state: "device-lost" | "superseded" | "disposed"; readonly revision: number };

export interface AuraReadinessOptions {
  readonly stage?: "renderer" | "first-frame";
  readonly signal?: AbortSignal;
}

export interface AuraApp {
  /**
   * Arm the next main view before step/stepAsync.
   *
   * Without `objectIds` (or with an empty map) the capture is the linear HDR radiance alone. That works for every scene
   * the renderer draws through its HDR target, whether or not its nodes have runtime ids, and `ids` is all zero.
   *
   * With entries, keys are runtime IDs or "runtimeId#material:Name" for imported material overrides, and every
   * drawn node that has a runtime id must be listed. Zero marks occluders. Use "$background" to identify uncovered
   * pixels (default zero). Nodes without a runtime id are occluders too (ID 0); the capture's `unidentified` counts
   * them, including those the ID pass cannot draw (blended or custom-shader surfaces), which `ids` sees through.
   * The same opaque frame object must be passed to getFrameCapture after submission.
   */
  requestFrameCapture?(frame: object, objectIds?: ReadonlyMap<string, number>, options?: { readonly includeNormals?: boolean }): void;
  /**
   * Borrow same-frame native attachments for a device probe without drawing again.
   * Pass `{ includeLabels: true }` to also receive the label overlay for that frame, and `{ tonemapped: true }` for the
   * presented display-referred frame (labels composited when both are set); see {@link AuraFrameCaptureOptions}.
   */
  getFrameCapture?(frame: object, options?: AuraFrameCaptureOptions): AuraFrameCapture;
  /** Capture the mounted scene independently of draw culling. Pass the snapshot to @aura3d/assets/exporters. */
  exportScene(options?: { signal?: AbortSignal }): Promise<import("@aura3d/assets/exporters").AuraExportScene>;
  readonly canvas?: HTMLCanvasElement;
  readonly scene: AuraSceneSnapshot;
  readonly backend: AuraBackend;
  readonly execution?: {
    readonly requested: "worker";
    readonly active: "worker" | "main-thread";
    readonly fallbackReason?: string;
  };
  readonly nodes: AuraRuntimeNodeRegistry<MountedRuntimeNodeHandle>;
  /** SH-04 (L1-12): WebGPU-only compute (WGSL). Every call throws `compute-requires-webgpu` until a WebGPU device is bound with `app.compute.bind(...)`. */
  readonly compute: import("../compute.js").AuraComputeSurface;
  readonly runtime: AuraRuntimeState;
  /**
   * The live physics simulation for this app.
   *
   * This is the seam that makes `@aura3d/engine` a game engine rather than a scene
   * declaration format. Before it existed, `.physics({ type: "dynamic" })` let a developer
   * watch a box fall and nothing else: no force, no collision callback, no raycast, no
   * joint. Every genre outside the four bundled kits had no path at all.
   *
   * Bodies declared on scene nodes are registered here under their node name, so
   * `app.physics.bodies.require("crate").applyImpulse([4, 0, 0])` works with no extra setup.
   */
  readonly physics: AuraPhysicsRuntime;
  setScene(scene: AuraSceneBuilder | AuraSceneSnapshot): void;
  /** Apply native renderer quality between completed frames; rejects unsupported particle owners. */
  setPerformanceQuality(settings: AuraPerformanceQuality): void;
  onFrame(callback: AuraFrameCallback): () => void;
  offFrame(callback: AuraFrameCallback): void;
  input(options: GameInputOptions): ReturnType<typeof createGameInput>;
  workerInput?(): Pick<import("../../app/workerProtocol.js").AuraWorkerInput, "pointers" | "keys" | "timestamp">;
  /**
   * Worker apps (K3): nearest node under a point in canvas CSS pixels, answered on the main thread from the host
   * scene mirror (bounds by default, `mode: "mesh"` for exact primitive triangles). Undefined on main-thread apps.
   */
  pick?(x: number, y: number, options?: import("../../app/workerNodes.js").AuraWorkerPickOptions): import("../../SceneQueries.js").SceneQueryHit | undefined;
  /** Worker apps: the picking view-projection (standard depth) for the current camera and canvas aspect. */
  viewProjection?(): Float32Array;
  recoverWorker?(): Promise<void>;
  pause(): void;
  resume(): void;
  /**
   * Resolves once the renderer has finished mounting and a frame can be drawn.
   *
   * WS-2.9. The production WebGL renderer mounts asynchronously, so immediately after
   * `createAuraApp` returns there is a window in which nothing can be drawn yet. `step(dt)` used to
   * fall through to a Canvas-2D path in that window and render nothing, with no warning — a blank
   * image for anyone writing a headless capture or a deterministic test.
   *
   * Awaiting this is the fix, and it exists because a warning that says "wait for the mount" is
   * useless without a way to wait:
   *
   * ```ts
   * const app = createAuraApp(canvas, { scene, autoStart: false });
   * void app.ready().then(() => {
   *   app.step(1 / 60);         // now renders
   * });
   * ```
   *
   * Or await it inside a function: `async function main() { ...; await app.ready(); app.step(1 / 60); } void main();`.
   * Never `await app.ready()` at module top level: a default Vite production build puts the engine
   * modules in the entry chunk and the lazily loaded engine chunks import that entry back, so an entry
   * suspended on the await never finishes evaluating, the mount never settles and the page stays black
   * (`vite dev` hides it). `aura3d validate` reports this as `LINT_TOP_LEVEL_AWAIT_READY`.
   *
   * Resolves immediately for a scene with no async mount, and resolves — rather than rejecting — if
   * the mount fails, because the failure is already reported through `diagnostics().errors` and a
   * rejection here would make the common `await app.ready()` call throw for a diagnosable condition.
   */
  ready(): Promise<void>;
  /** Wait for an explicit mount outcome without converting failure to success. */
  readiness(options?: AuraReadinessOptions): Promise<AuraReadyOutcome>;
  /** Resolve only on readiness; rejects on failure, cancellation, disposal or supersession. */
  readyStrict(options?: AuraReadinessOptions): Promise<Extract<AuraReadyOutcome, { readonly state: "ready" }>>;
  /**
   * Subscribe to terminal outcomes of renderer mounts, including a render failure
   * after an earlier blank frame. Subscriptions persist across scene remounts and
   * do not replay; subscribe first, then inspect `renderTermination()` to avoid
   * missing an already-recorded outcome. The event revision identifies the mount
   * which ended. Supersession is reported after the replacement mount becomes current.
   */
  onRenderTermination?(listener: (event: AuraRenderTermination) => void): () => void;
  /** Current mount's terminal outcome, or the final disposal outcome. */
  renderTermination?(): AuraRenderTermination | undefined;
  /**
   * This app's compiler audit evidence (shadow tap tier, dense shadow cap, shadow proxies), keyed by
   * the historical page-global names. Apps created with `routeState: false` (embedded) record it only
   * here; publishing apps also mirror it to `globalThis` while they are alive.
   */
  compileEvidence?(): import("../../compiler/compileEvidence.js").AuraCompileEvidence;
  /**
   * Subscribe to WebGL context loss. Returns an unsubscribe function.
   *
   * WS-2.6. A lost context is not something a developer can prevent — the browser reclaims GPU
   * resources under memory pressure, on driver reset, or when a tab is backgrounded too long. What they
   * can do is be told, and until 1.6 they could not be: `WebGL2Device` has tracked and handled
   * `webglcontextlost` for a long time, but nothing surfaced it, so the only symptom reaching a
   * developer was a canvas that stopped updating.
   *
   * That distinction is why the parity table listed this as a gap while the listeners existed. The
   * device layer was never the gap; the absence of a public signal was.
   *
   * ```ts
   * app.onDeviceLost(() => showReconnectingOverlay());
   * app.onDeviceRestored(() => hideReconnectingOverlay());
   * ```
   *
   * Registering before the renderer has mounted is safe: the subscription is held and attached when the
   * device arrives, so a caller does not have to await `ready()` first.
   */
  onDeviceLost(listener: () => void): () => void;
  /** Subscribe to WebGL context restoration. Returns an unsubscribe function. See {@link onDeviceLost}. */
  onDeviceRestored(listener: () => void): () => void;
  /** True while the WebGL context is lost, so a caller can check state rather than only react to events. */
  deviceLost(): boolean;
  /**
   * Be told when a shader of this app fails to compile or link, or has no
   * WGSL twin on WebGPU (three's `renderer.debug.onShaderError`). The callback
   * runs once per distinct shader and stage with a record that carries a
   * stable `code`, the material name, the stage, the driver log and the
   * offending source lines. The failed item
   * is skipped and every other draw continues, as before. Returns an
   * unsubscribe function. Safe to call before the renderer has mounted.
   *
   * @example
   * ```ts
   * import { createAuraApp, material, primitives, scene } from "@aura3d/engine";
   *
   * const broken = material.custom({ glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(undefinedName, 1.0); }" } });
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ material: broken })) });
   * app.onShaderError?.((failure) => {
   *   console.warn(`${failure.code} in "${failure.material}" (${failure.stage}): ${failure.message}`);
   * });
   * ```
   */
  onShaderError?(listener: (failure: import("@aura3d/rendering").ShaderFailureRecord) => void): () => void;
  /**
   * Lose the rendering context now, to test recovery code (three's
   * `renderer.forceContextLoss()`). On WebGL2 the browser dispatches the real
   * `webglcontextlost` event, so `onDeviceLost` handlers, `deviceLost()` and
   * the engine's own recovery behave as they do for a driver reset. On WebGPU
   * the device is destroyed and the app mounts a replacement on its own, then
   * calls the `onDeviceRestored` handlers. Returns false when there is nothing
   * to lose yet (the renderer has not mounted) or the context is already lost.
   * Throws an `AuraRuntimeError` with code `context-loss-unsupported` when the
   * renderer cannot force a loss (a worker app, or a device without
   * `WEBGL_lose_context`); `contextLossSupport()` answers that up front.
   *
   * @example
   * ```ts
   * import { createAuraApp, primitives, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
   * app.onDeviceLost(() => console.log("lost: pause gameplay, show an overlay"));
   * app.onDeviceRestored(() => console.log("restored: the scene is mounted again"));
   * void app.ready().then(() => {
   *   app.forceContextLoss?.();
   *   setTimeout(() => app.forceContextRestore?.(), 500);
   * });
   * ```
   */
  forceContextLoss?(): boolean;
  /**
   * Ask the browser to restore a context lost by `forceContextLoss` (three's
   * `renderer.forceContextRestore()`). Asynchronous: `onDeviceRestored`
   * handlers run when the context is back, after which the engine mounts the
   * scene again. Returns false when the context is not lost. WebGL2 only: a
   * WebGPU app recovers by itself after `forceContextLoss`, and this throws
   * `context-restore-unsupported` there.
   *
   * @example
   * ```ts
   * import { createAuraApp, primitives, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
   * async function loseAndRestore(): Promise<void> {
   *   await app.ready();
   *   const restored = new Promise<void>((resolve) => { app.onDeviceRestored(() => resolve()); });
   *   app.forceContextLoss?.();
   *   await new Promise((resolve) => setTimeout(resolve, 100));
   *   if (app.contextLossSupport?.().restore) app.forceContextRestore?.();
   *   await restored;
   * }
   * void loseAndRestore();
   * ```
   */
  forceContextRestore?(): boolean;
  /**
   * Whether this app can force a context loss and a restore, and how the loss
   * is produced: `"WEBGL_lose_context"` (loss and restore), `"GPUDevice.destroy"`
   * (loss; the app replaces the device by itself) or `"none"`.
   *
   * @example
   * ```ts
   * import { createAuraApp, primitives, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
   * void app.ready().then(() => {
   *   const support = app.contextLossSupport?.();
   *   console.log(support?.method, support?.loss, support?.restore);
   * });
   * ```
   */
  contextLossSupport?(): import("@aura3d/rendering").ContextLossSupport;
  /**
   * Advance deterministic application state without presenting a rendered frame.
   *
   * This runs the same `onFrame` callbacks and app-owned physics step as {@link step},
   * but deliberately skips renderer submission. Use it for fixed-step simulation,
   * replay, and evidence runs that only need pixels at named milestones; call
   * `step(0)` when a milestone should be presented.
   */
  advance(dt?: number): void;
  step(dt?: number): void;
  /** Submit a native asynchronous production frame. Rejects unavailable or disposed renderers. */
  stepAsync(dt?: number): Promise<void>;
  /** Wait for pending submissions and release renderer resources. */
  disposeAsync(): Promise<void>;
  /** Inspect the last renderer submission. Color readback is explicitly opt-in. */
  inspectFrame?: InspectMountedFrame;
  diagnostics(): AuraDiagnostics;
  evidence(options?: GameRuntimeEvidenceOptions): ReturnType<typeof collectGameRuntimeEvidenceV105>;
  /** Re-render the current state and read the canvas as PNG. `{ includeLabels: true }` burns labels in (see {@link AuraScreenshotOptions}). */
  screenshot(options?: AuraScreenshotOptions): AuraScreenshot;
  /**
   * Like {@link screenshot}, but first waits for pending `stepAsync()` calls and any in-flight async frame, then re-renders the
   * current state and reads the canvas in the same task. `screenshot()` cannot re-render while an async frame is in flight.
   * `{ includeLabels: true }` burns labels in and waits for the burn-in module if needed.
   */
  screenshotAsync?(options?: AuraScreenshotOptions): Promise<AuraScreenshot>;
  dispose(): void;
  // C-38 extension surface (PR 0a, all optional until providers register)
  readonly lighting?: import("../../../contracts/app").AuraAppExtensionMap["lighting"];
  readonly camera?: import("../../../contracts/app").AuraAppExtensionMap["camera"];
  readonly time?: import("../../../contracts/app").AuraAppExtensionMap["time"];
  readonly feel?: import("../../../contracts/app").AuraAppExtensionMap["feel"];
  readonly effects?: import("../../../contracts/app").AuraAppExtensionMap["effects"];
  readonly atmosphere?: import("../../../contracts/app").AuraAppExtensionMap["atmosphere"];
  readonly world?: import("../../../contracts/app").AuraAppExtensionMap["world"];
  readonly quality?: import("../../../contracts/app").AuraAppExtensionMap["quality"];
  readonly output?: import("../../../contracts/app").AuraAppExtensionMap["output"];
  readonly post?: import("../../../contracts/app").AuraAppExtensionMap["post"];
  // C-38 flattened methods (PR 0a, all optional)
  setOutput?(output: Partial<import("../../../contracts/output").AuraOutputOptions>): void;
  setOutputOverlay?(overlay: import("../../../contracts/output").AuraOutputOverlay): { readonly applied: boolean; readonly reason?: "no-post-pass" | "disposed" | "dom-fallback" };
  capture?(options?: { readonly type?: "image-bitmap" | "png-blob" }): Promise<ImageBitmap | Blob>;
  onRendererError?(listener: (e: { readonly code: string; readonly message: string; readonly cause?: unknown }) => void): () => void;
  addPostPass?(p: import("../../../contracts/post").AuraCustomPostPass): () => void;
  /** SH-03 (L1): mutate a custom post-pass uniform without rebuilding the pass. */
  setPassUniform?(passName: string, key: string, value: number | readonly number[]): void;
  setQualityTier?(t: import("@aura3d/rendering/contracts").AuraQualityTier | "auto"): void;
  cutCamera?(): void;
  /**
   * Warm renderer programs without presenting a frame. Wait for sprite images requested by prior draws
   * (15 s limit unless timeoutMs is provided). Draw again to upload decoded images or use the fallback.
   */
  precompile?(snapshot?: AuraSceneSnapshot, options?: AuraPrecompileOptions): Promise<AuraPrecompileResult>;
  // ── threejs-parity (§5.0, task B-01) — frozen app members; optional until L7 lands them.
  /** SR-05 (L7): three's WebGLRenderer.info — render counters + resource memory. */
  readonly info?: AuraRendererInfo;
  /** SC-04: WebXR session runtime (enter/exit, events, per-eye rendering). See `xr.button()`. */
  readonly xr?: import("../../xr/types.js").AuraXRRuntime;
  /** SH-05 (L7): device-pixel-ratio override; applies on the next frame. */
  setPixelRatio?(ratio: number | { readonly max?: number; readonly min?: number }): void;
  /** SH-05 (L7): default clear color/alpha used when the scene has no background. */
  setClearColor?(color: AuraColor, alpha?: number): void;
  lookSignature?(): Promise<string>;
  lookManifest?(): unknown /* AuraLookManifest (prd09) */;
  onRender?(cb: (f: { readonly alpha: number; readonly realDt: number; readonly simTime: number }) => void): () => void;
  /** Loading manager: item counts and start / progress / load / error events across this app's assets. */
  readonly loading?: import("../../loading/appLoading.js").AuraAppLoading;
}

export interface AuraCreateAppOptions {
  /** Native asynchronous presentation for the automatic loop; synchronous remains the default. */
  readonly frameMode?: "sync" | "async";
  readonly scene: AuraSceneBuilder | AuraSceneSnapshot;
  readonly worker?: {
    readonly createWorker: () => Worker;
    readonly fallback?: "error" | "main-thread";
    readonly disposeTimeoutMs?: number;
  };
  /**
   * Configuration for {@link AuraApp.physics}.
   *
   * `layers` has to be supplied here rather than per body, because a collision mask is only
   * meaningful relative to the complete set of layers: building the bitmask for "bullet"
   * requires knowing every layer that exists. Without this option a developer could call
   * `createCollisionLayers` and then have nowhere to put the result — which is exactly the
   * hole the clean-room top-down shooter hit, since "bullets hit enemies but not each other"
   * is the first thing any shooter needs.
   */
  readonly physics?: {
    readonly layers?: AuraCollisionLayers | undefined;
    /** World gravity. Defaults to `[0, -9.81, 0]`; top-down games usually want zero. */
    readonly gravity?: readonly [number, number, number] | undefined;
    /** Repeatability seed provenance (H1): recorded on the world, fail-loud unless a finite integer. */
    readonly seed?: number | undefined;
    /** Continuous-collision selection (H1): without this the app world never enables CCD. */
    readonly continuousCollision?: PhysicsContinuousCollisionDescriptor | undefined;
    /**
     * Write each dynamic body's position and rotation back to the runtime node it was declared on
     * (a node with `.runtime({ id })`) after every `app.physics.step()`. Off by default, so a route that
     * moves its own nodes is never overwritten. Without it, stepping `app.physics` moves bodies, not meshes.
     */
    readonly bindNodes?: boolean | undefined;
    /**
     * When the Rapier backend is loaded. Omitted (the default) follows the build: `eager` unless the app was built with
     * `aura3d({ physics: "lazy" })` (the `aura3d-physics-on-demand` condition), which makes it `on-demand`.
     *
     * `on-demand`: nothing is downloaded until a scene declares `.physics({...})` bodies or `app.physics` is first
     * touched. Until then (and until the backend finishes loading) declared bodies and `onCollision` / `onTrigger*`
     * handlers are queued and applied on load, `app.physics.step()` and `contacts()` return `[]`, and every other
     * `app.physics` call throws a typed `PHYSICS_NOT_READY` error; `await app.physics.ready?.()` (or `await app.ready()` once a load is in flight)
     * first. Setting it explicitly gives the same semantics in an eagerly loading build (dev and prod agree).
     * `eager` keeps the synchronous behaviour even in an on-demand build (it then behaves like the `aura3d-no-tla`
     * build: await `ensurePhysics()` before creating the app).
     */
    readonly load?: "eager" | "on-demand" | undefined;
  };
  readonly diagnostics?: boolean | AuraDiagnosticsOptions;
  /** Opt in before canvas acquisition. Auto prefers XRGPUBinding when available and WebGL2 otherwise. */
  readonly xr?: { readonly backend: "auto" | "webgl2" | "webgpu" };
  readonly renderer?: AuraCreateAppRendererOptions;
  /**
   * Native renderer quality applied before the first production frame. Use this
   * when a known device/capture budget must constrain the initial render; later
   * changes use {@link AuraApp.setPerformanceQuality} between completed frames.
   */
  readonly performanceQuality?: AuraPerformanceQuality;
  /**
   * Render pipeline selection. Default `"auto"`: scenes that author no
   * post-processing, HDR output control, transmission or custom shaders render in
   * one pass into the canvas's own MSAA framebuffer (`diagnostics().renderPath`
   * reports `"direct"` and why); everything else uses the HDR multisampled target.
   * `"production"` and `"cinematic"` always use the HDR target; `"safe-basic"` always
   * renders direct.
   */
  readonly quality?: import("@aura3d/rendering").AuraQualityMode;
  /**
   * 6.0: the 5.8/5.9 visual capabilities run by default (ambient occlusion from the `medium` tier, screen-space
   * reflections and contact-hardening sun shadows from `high`; off on `safe-basic`), and the runtime quality governor
   * steps them down on a measured frame-budget overrun. `false` turns every default off (the 5.9 picture, and the direct
   * path for plain scenes on `quality: "auto"`); `{ ambientOcclusion: false }` and the like turn one off. Effects the
   * scene authors itself are never changed. Reported by `app.diagnostics().visualDefaults`.
   */
  readonly effects?: false | import("../../app/visualDefaults.js").AuraVisualDefaultsOptions;
  /**
   * Keep the WebGL drawing buffer after presentation. Default false, except in
   * capture/evidence runs (`?capture=1`, `?qa=1`), where it is true.
   */
  readonly preserveDrawingBuffer?: boolean;
  readonly autoStart?: boolean;
  readonly resize?: boolean;
  /**
   * Publish page-global route state (`document.body.dataset.aura3d*`, `window.__AURA3D_ROUTE_READY__`,
   * `globalThis.__AURA3D_LIVE_APPS__`). Default `true` for route-health and capture tooling. Embedded
   * instances pass `false` so they never touch the host page; with `true` the globals are removed again
   * when the last publishing app is disposed.
   */
  readonly routeState?: boolean;
  /**
   * The page marker (`data-aura3d-ready`, `window.__AURA3D_ROUTE_READY__`) normally turns ready at the first complete
   * frame. With this promise it also waits until the promise settles. `createGame({ warmUp })` sets it for you.
   */
  readonly routeReadyAfter?: Promise<unknown>;
  // C-38 additions (PR 0a, all optional)
  readonly pixelRatio?: number | { readonly max?: number; readonly min?: number };
  /** `flags`: a flag list, `"all"` / `"none"`, or the record form (`{ A3D_QR_POST: true }`); see `resolveQrFlags`. */
  readonly qualityRebuild?: { readonly flags?: import("../../../contracts/flags").QrFlagInput; readonly allowUrlFlags?: boolean };
  readonly lighting?: import("../../../contracts/lighting").AuraLightingOptions;
  readonly output?: import("../../../contracts/output").AuraOutputOptions;
  /**
   * N3 plain look. A lit scene that authors no look, `output`, `lighting` or post effect renders through the PBR Neutral
   * output (authored colours stay close to what was asked for) and an `environments.neutral()` next to a hemisphere or
   * ambient light yields its diffuse fill to that light. `false` keeps the earlier default (ACES fit, stacked fill).
   * Default `true`; `looks.preset("plain")` asks for the same path explicitly.
   */
  readonly plainLook?: boolean;
  readonly assets?: import("../../../contracts/assets").AuraAssetsOption;
  /** Optional per-app native model adapters. Install only the formats this app uses. */
  readonly formatRegistry?: import("@aura3d/assets").FormatRegistry;
  readonly animation?: import("../../../contracts/animation").AuraCreateAppAnimationOptions;
  readonly camera?: import("../../../contracts/camera").AuraCameraOption;
  readonly accessibility?: { readonly reducedMotion?: boolean; readonly reducedFlash?: boolean; readonly highContrast?: boolean };
  readonly strict?: boolean;
  readonly onDegradation?: (d: import("../../../contracts/compiler").AuraDegradation) => void;
  readonly compat?: { readonly post?: "3.0" };
  readonly loop?: import("../../../contracts/time").AuraLoopOptions;
  // ── threejs-parity (§5.0, task B-01) — ST-06 (L4): asset load progress/error callbacks over AssetManager.
  readonly onAssetProgress?: (event: AuraAssetProgressEvent) => void;
  readonly onAssetError?: (event: AuraAssetErrorEvent) => void;
  /** Loading manager: URL modifier, base path, request defaults and item events for this app's assets (`app.loading`). */
  readonly loading?: import("../../loading/appLoading.js").AuraLoadingOptions;
}

/** ST-06 (L4): per-item asset load progress (three's LoadingManager onProgress). */
export interface AuraAssetProgressEvent {
  readonly url?: string;
  readonly assetId?: string;
  readonly loaded: number;
  readonly total: number;
  readonly item?: string;
}

/** ST-06 (L4): per-item asset load failure (three's LoadingManager onError). */
export interface AuraAssetErrorEvent {
  readonly url?: string;
  readonly assetId?: string;
  readonly error: unknown;
  readonly message?: string;
}

// ── threejs-parity (§5.0, task B-01) — SR-05/SR-07 frozen result types.

/** SR-05 (L7): three's `WebGLRenderer.info` — per-frame render counters + live resource counts. */
export interface AuraRendererInfo {
  readonly render: {
    readonly calls: number;
    readonly triangles: number;
    readonly points: number;
    readonly lines: number;
    readonly frame: number;
  };
  readonly memory: {
    readonly geometries: number;
    readonly buffers?: number;
    readonly shaderModules?: number;
    readonly pipelines?: number;
    readonly textures: number;
    readonly renderTargets?: number;
    readonly programs?: number;
    /** 5.1: live GPU buffer bytes (vertex/index/uniform) when the device reports them. */
    readonly bufferBytes?: number;
    /** 5.1: resident texture bytes when the device reports them. */
    readonly textureBytes?: number;
  };
  readonly approximateGpuMemoryBytes?: number;
}

/** SR-07 (L7): `app.precompile()` result — how many programs/materials compiled ahead of first frame. */
export interface AuraPrecompileResult {
  readonly maxGeneratedVariantsPerView?: number | null;
  readonly variants?: readonly { readonly view: number; readonly key: string; readonly ready: boolean;
    readonly kind: "program" | "pipeline"; readonly fallbackReason?: string }[];
  readonly fallbackReasons?: readonly string[];
  readonly compiledPrograms: number;
  readonly durationMs: number;
}

/** Warm generated forward programs for the current scene and anticipated light configurations. */
export type AuraPrecompileOptions = import("@aura3d/rendering").RendererPrecompileOptions;

export interface AuraCreateGameAppOptions extends AuraCreateAppOptions {
  /**
   * K2: render the game in a worker while its loop, input and frame callbacks stay on the main thread. Node changes
   * made through `app.nodes` reach the worker once per frame. Scene physics, DOM labels and the diagnostics overlay
   * still need the main-thread renderer (use `fallback: "main-thread"`).
   */
  readonly worker?: AuraCreateAppOptions["worker"];
  readonly loop?: GameAppRuntimeOptions["loop"];
  readonly input?: GameAppRuntimeOptions["input"];
  readonly runtimeEvidence?: GameAppRuntimeOptions["evidence"];
}

export interface AuraDiagnosticsOptions {
  readonly overlay?: boolean;
  readonly assetPanel?: boolean;
  readonly performancePanel?: boolean;
}

export interface AuraScreenshot {
  readonly mimeType: "image/png";
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

/** Options for `app.screenshot()` and `app.screenshotAsync()`. */
export interface AuraScreenshotOptions {
  /**
   * Burn the currently visible world and HUD labels (`labels.*`) into the image. Default `false`.
   *
   * Labels are a DOM layer above the canvas, so a plain readback never contains them. With this set the
   * capture redraws that layer's latest projection (`app.diagnostics().labels`) at backing-store
   * resolution: pill background and border, text at the label's font size and colour, leader line,
   * occlusion dimming, and the clamped and collision-resolved placement, scaled by
   * `canvas.width / cssWidth` (devicePixelRatio and render scale). Hidden and suppressed labels are not
   * drawn. A scene without labels returns the same image as without the option. Use
   * `labelBurnInInstructions()` to measure the exact boxes drawn.
   *
   * The burn-in module is loaded lazily, only for scenes that have labels, and always before any label can be
   * visible: the frame loop loads it before it mounts a scene's label layer (on mount, `setScene` and scene
   * updates alike). So the synchronous `screenshot({ includeLabels: true })` never waits for it, including
   * immediately after a `setScene` that adds labels (labels not yet mounted are not visible, so that frame is
   * the plain image). The only throw is `LABEL_BURN_IN_UNAVAILABLE`, when the module's chunk failed to load
   * (network/CSP; retried, `cause` set); `screenshotAsync()` waits for the retry.
   */
  readonly includeLabels?: boolean;
}

/** Options for `app.getFrameCapture()`. */
export interface AuraFrameCaptureOptions {
  /**
   * Also return `labels`: the visible world and HUD labels rasterized at the capture's resolution as a
   * straight-alpha RGBA8 overlay, plus the draw instructions. Default `false`.
   *
   * Native capture attachments hold linear HDR radiance, which labels (display-referred DOM text) cannot
   * be mixed into without being tone mapped with the scene. Without `tonemapped`, composite `labels.pixels`
   * with source-over after converting the radiance to display colour; with `tonemapped: true` the capture
   * also returns `display`, already composited. Placement matches `screenshot({ includeLabels: true })`.
   * Labels load with the scene (see {@link AuraScreenshotOptions.includeLabels}); throws
   * `LABEL_BURN_IN_UNAVAILABLE` only when the burn-in chunk failed to load, as the synchronous screenshot does.
   */
  readonly includeLabels?: boolean;
  /**
   * Also return `display`: the captured frame as the canvas presented it, display-referred RGBA8 (the frame's
   * own post chain, tone-mapping operator, exposure and output colour encoding, on WebGL2 and WebGPU alike),
   * with the visible labels composited over it when `includeLabels` is also set. Default `false`.
   *
   * The engine copies the presented canvas in the same task as the submission that resolved the capture
   * request (one canvas copy, only on capture frames), so this is the exact presented image, not a CPU
   * re-tonemap of `radiance`. Its size is the canvas backing size, which equals the capture attachments.
   * Throws `FRAME_CAPTURE_DISPLAY_UNAVAILABLE` if the presented frame could not be copied.
   */
  readonly tonemapped?: boolean;
}

/** Display-referred frame returned by `getFrameCapture(frame, { tonemapped: true })`. */
export interface AuraFrameCaptureDisplay {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha RGBA8, row 0 at the top (canvas order), `width * height * 4` bytes. */
  readonly pixels: Uint8ClampedArray;
  /** True when the visible labels were composited into `pixels` (`includeLabels: true` and at least one label visible). */
  readonly labelsComposited: boolean;
}

/**
 * A native frame capture. With `includeLabels` it carries `labels` (the overlay); with `tonemapped` it carries
 * `display` (the presented frame, labels composited when both are set).
 */
export type AuraFrameCapture = ReturnType<import("@aura3d/rendering").Renderer["getFrameCapture"]> & {
  readonly labels?: import("../../LabelBurnIn.js").AuraFrameCaptureLabels;
  readonly display?: AuraFrameCaptureDisplay;
};

export type AuraAppTarget = string | HTMLElement | HTMLCanvasElement | null | undefined;

/**
 * Control surface for every app mounted on this page.
 *
 * Exposed on `globalThis.__AURA3D_LIVE_APPS__` as well as being exported, so a Playwright
 * `page.evaluate` can reach it without the route having to opt in.
 */
export interface AuraAppRegistry {
  readonly kind: "aura3d-live-app-registry";
  /** Number of apps currently mounted. */
  count(): number;
  /** Pause every app's frame loop. Returns how many were paused. */
  pauseAll(): number;
  /** Resume every app's frame loop. */
  resumeAll(): number;
  /**
   * Pause every app and advance each by a fixed number of fixed-size steps.
   *
   * This is what makes a capture reproducible: rather than photographing an arbitrary moment of a
   * live loop, a caller settles every scene to a *named* frame — the same `steps` and `dt` always
   * produce the same state, so a screenshot hash becomes a stable thing to approve.
   */
  settle(steps?: number, dt?: number): number;
  all(): readonly AuraApp[];
}

type InspectMountedFrame = (options?: import("../../inspectFrame.js").FrameInspectionOptions) =>
  ReturnType<typeof import("../../inspectFrame.js").inspectFrame>;

export interface WebGLRenderController {
  requestFrameCapture?(frame: object, objectIds?: ReadonlyMap<string, number>, options?: { readonly includeNormals?: boolean }): void;
  getFrameCapture?(frame: object): ReturnType<import("@aura3d/rendering").Renderer["getFrameCapture"]>;
  /** The presented, display-referred image copied in the task that resolved the capture. */
  getFrameCaptureDisplay?(frame: object): import("../../compiler/frameCapture.js").FrameCaptureDisplayImage;
  exportResources?(): { actors: readonly ProductionRuntimeActorEntry[]; primitives: readonly ProductionRuntimePrimitiveEntry[] };
  inspectFrame?: InspectMountedFrame;
  diagnostics?(): AuraRendererDiagnosticReport | undefined;
  setPerformanceQuality?(settings: AuraPerformanceQuality): void;
  /** Advance renderer-owned actor animation/IK/evidence without presenting pixels. */
  update?(time: number): void;
  render(time?: number): void;
  renderAsync?(time: () => number): Promise<void>;
  busy?(): boolean;
  whenIdle?(): Promise<void>;
  /** True when a WebGPU mount with `frameMode` unset switched to asynchronous frames for probe capture. */
  autoAsyncFrames?(): boolean;
  /** Coalesce a single frame for an externally invalidated static scene. */
  invalidate?(): void;
  resetTemporalHistory?(reason: string): void;
  /** The next render redraws the instant just drawn (a screenshot) with that frame's temporal inputs. */
  rewindTemporalHistory?(): void;
  pause?(): void;
  resume?(): void;
  dispose(): void;
  /** WS-2.6 — device-loss subscription, when the backing renderer has a real WebGL2 device. */
  onDeviceLost?(listener: () => void): () => void;
  onDeviceRestored?(listener: () => void): () => void;
  deviceLost?(): boolean;
  /**
   * threejs-parity L7/SR-07: `app.precompile` — warms generated programs for
   * the current frame's draw records without presenting pixels.
   */
  precompile?(time?: number, options?: AuraPrecompileOptions): Promise<AuraPrecompileResult>;
  /** PRD-01 C-05 seam (Q-15-1): the lane Renderer, forwarded from WebGLSceneRenderer.auraRenderer. */
  readonly auraRenderer?: unknown;
}

export interface ProductionRuntimeActorEntry {
  readonly node: AuraModelNode;
  readonly actor: TypedGLBActor;
  rootMotionCursors?: Map<string, number>;
  /**
   * T3.7 (PRD-06 §6.8) — spec-level `animation.rootMotion` apply-mode state for
   * nodes without a runtime-node handle: the accumulated world-space offset and
   * yaw integrated into the node's model matrix each frame.
   */
  rootMotionOffset?: [number, number, number];
  rootMotionYaw?: number;
  /** Last spec-level root-motion consumption (also the "extract-only" report). */
  rootMotionReport?: {
    readonly requested: readonly [number, number, number];
    readonly accepted: readonly [number, number, number];
    readonly rejected: readonly [number, number, number];
    readonly yawDelta?: number;
  };
}

export interface ProductionRuntimePrimitiveEntry {
  readonly node: AuraPrimitiveNode;
  readonly resources: readonly ProductionRuntimePrimitiveResource[];
  currentLodIndex: number;
}

export interface ProductionRuntimePrimitiveResource {
  readonly geometry: Geometry;
  /** Coarser geometry for shadow depth passes; present only on dense instanced shadow casters (see `RenderItem.shadowGeometry`). */
  readonly shadowGeometry?: Geometry;
  /** SH-02 (L1): `PortableShaderMaterial` when `node.material` is a `material.custom` spec; unlit materials (`unlit: true`) use the unlit programs. */
  readonly material: PBRMaterial | InstancedPBRMaterial | PortableShaderMaterial | UnlitMaterial | InstancedUnlitMaterial;
  readonly bounds: GltfBounds;
  readonly name: string;
  /** Source material spec (for the C1 textured upgrade); undefined when the node carries none. */
  readonly materialSpec: AuraMaterialSpec | undefined;
  /** Effective primitive node (LOD level node when applicable) for scalar re-derivation on upgrade. */
  readonly sourceNode: AuraPrimitiveNode;
  /**
   * C1 textured upgrade slot. The sync factory always installs a scalar
   * material first; the post-mount upgrade swaps in a TexturedPBRMaterial
   * once authored texture refs resolve. Reads prefer this slot.
   */
  texturedMaterial: TexturedPBRMaterial | TexturedUnlitMaterial | null;
  /** Owns decoded bitmap and texture resources created by asynchronous upgrade. */
  textureDisposer?: () => void;
  /** C1 upgrade lifecycle: none (no texture inputs) → pending → textured | fallback. */
  textureStatus: "none" | "pending" | "textured" | "fallback";
  /** GU47 e6: last step the textured upgrade reached (diagnostics `stage`). */
  textureStage?: string;
  /** GU47 e6: clock (ms) when the upgrade went `pending` (diagnostics `pendingMs`). */
  texturePendingSince?: number;
  /** Native texture slots bound by the upgrade (subset of baseColor/normal/metallicRoughness). */
  textureSlots: readonly string[];
  /** Per-resource texture warnings (procedural inputs, fetch failures, skips). */
  textureWarnings: string[];
  /**
   * G1 SDF text state. Non-null only when the SDF sampler mounted this
   * resource as atlas-derived quads (textPixelBacked diagnostics source).
   */
  sdfText: {
    readonly quadCount: number;
    readonly imageBytes: number;
    readonly lodFadeNear?: number;
    readonly lodFadeFar?: number;
    readonly occlusionPolicy: SdfTextOcclusionPolicy;
    /** Last per-frame opacity written to the quad material (LOD x occlusion). */
    lastOpacity: number;
    /** Last per-frame visibility (occlusion hide policy skips submission). */
    lastVisible: boolean;
    /** True when quads were submitted on the last frame (pixel-backing leg). */
    lastSubmitted: boolean;
  } | null;
  /**
   * M2 streaming table: resident texture bytes on this resource (base +
   * full mip-chain estimate) feeding the distance-prioritized residency.
   */
  textureBytes: number;
  /** Coarse-to-fine mip-level bytes for the residency funding walk. */
  textureMipBytes: readonly number[];
}

export interface ProductionRuntimePrimitiveState {
  readonly node: AuraPrimitiveNode;
  readonly visible: boolean;
}

export interface ProductionRuntimeLightDescriptor {
  readonly kind: CollectedLight["kind"];
  readonly name: string;
  readonly color: readonly [number, number, number];
  readonly intensity: number;
  readonly position: AuraVec3;
  readonly direction: AuraVec3;
  readonly range: number;
  readonly spotAngle: number;
  readonly penumbra: number;
  readonly shadowPriority: number;
  /**
   * N1 explicit shadow request (`lights.spot({ shadow: true })`). Requested
   * descriptors outrank unrequested ones for the single caster slot; when
   * nobody requests, the legacy first-by-priority fallback applies
   * unchanged, so existing scenes render byte-identical maps. Explicit
   * `shadow: false` is retained separately so a negative control can disable
   * the map rather than falling back to an implicit caster.
   */
  readonly shadowRequested: boolean;
  readonly shadowDisabled?: boolean;
  readonly authoredLight: AuraLightType | "fallback";
  readonly authoredWidth?: number;
  readonly authoredHeight?: number;
  readonly twoSided?: boolean;
}

export type AuraFountainParticleLayer = "plume" | "splash" | "mist";

export interface WebGLSceneRenderer {
  requestFrameCapture?(frame: object, objectIds?: ReadonlyMap<string, number>, options?: { readonly includeNormals?: boolean }): void;
  getFrameCapture?(frame: object): ReturnType<import("@aura3d/rendering").Renderer["getFrameCapture"]>;
  /** The presented, display-referred image copied in the task that resolved the capture. */
  getFrameCaptureDisplay?(frame: object): import("../../compiler/frameCapture.js").FrameCaptureDisplayImage;
  exportResources?: WebGLRenderController["exportResources"];
  inspectFrame?: InspectMountedFrame;
  readonly backend: AuraBackend;
  readonly diagnostics: AuraRendererDiagnosticReport;
  /** Update CPU-owned runtime actor state without issuing a device submission. */
  update?(time: number): void;
  render(time: number): number;
  renderAsync?(time: number): Promise<number>;
  /**
   * True when the last submitted frame skipped or held draws because their generated programs were still compiling
   * (`pendingProgramDraws`). Until the first complete frame, such a frame does not count as presented for
   * `first-frame` readiness or `drawCalls`.
   */
  presentationIncomplete?(): boolean;
  /** Traced scene lighting (probes, caches, bakes) is still converging, so a still scene must keep drawing. */
  lightingSettling?(): boolean;
  /** Device-owned asynchronous resources changed their sampled bindings. */
  onResourceChange?(listener: () => void): () => void;
  resetTemporalHistory?(reason: string): void;
  /** The next render redraws the instant just drawn (a screenshot) with that frame's temporal inputs. */
  rewindTemporalHistory?(): void;
  /**
   * View-projection matrix for a frame.
   *
   * Exposed so the world-label layer projects labels with the *same* camera the
   * renderer drew with. Recomputing it independently is how a label layer drifts
   * away from the geometry it annotates.
   */
  viewProjection(time: number): Float32Array;
  /** Resize renderer-owned attachments after the canvas backing store changes. */
  resize?(width: number, height: number): void;
  /**
   * threejs-parity L7/SR-07: `renderer.precompile` — warms generated programs
   * for a frame's draw records without presenting pixels. Forwarded from the
   * renderer itself, not the compiled controller's frame path.
   */
  precompile?(time?: number, options?: AuraPrecompileOptions): Promise<AuraPrecompileResult>;
  /**
   * WS-2.6 — device-loss hooks, when this renderer is backed by a real WebGL2 device.
   *
   * Optional because the agent-runtime path owns its `WebGL2RenderingContext` directly rather than a
   * `WebGL2Device`, and the mock/headless paths have no device at all. A caller must therefore treat
   * absence as "no device to lose" rather than assuming the hooks exist.
   */
  onDeviceLost?(listener: () => void): () => void;
  onDeviceRestored?(listener: () => void): () => void;
  deviceLost?(): boolean;
  /**
   * PRD-01 C-05 seam (Q-15-1): the lane's `Renderer` when the backend is
   * WebGL2, so `app[Symbol.for("a3d.prd01.renderer")]` can reach the live
   * output surface. `unknown` here — the renderer type lives in
   * `@aura3d/rendering` and consumers narrow it themselves.
   */
  readonly auraRenderer?: unknown;
  dispose(): void;
  /** Completion of renderer-owned asynchronous resource retirement after disposal. */
  whenDisposed?(): Promise<void>;
}

/**
 * Axis-aligned bounds in model space (Live Fix E6: moved here from
 * compiler/gltfRuntime — shared types live with the runtime types, not in
 * the fallback loader scheduled for deletion).
 */
export interface GltfBounds {
  readonly min: AuraVec3;
  readonly max: AuraVec3;
}

/** GPU buffers for one primitive of the legacy WebGL fallback model. */
export interface WebGLPrimitive {
  readonly position: WebGLBuffer;
  readonly normal: WebGLBuffer;
  readonly uv?: WebGLBuffer;
  readonly vertexColor?: WebGLBuffer;
  readonly index?: WebGLBuffer;
  readonly count: number;
  readonly mode: number;
  readonly indexType?: number;
  readonly color?: readonly [number, number, number];
  readonly texture?: WebGLTexture;
  readonly metallicRoughnessTexture?: WebGLTexture;
  readonly occlusionTexture?: WebGLTexture;
  readonly emissiveTexture?: WebGLTexture;
  readonly metallic?: number;
  readonly roughness?: number;
  readonly emissive?: readonly [number, number, number];
  /*
   * WS-2.1a — the extended material surface, which this renderer previously had no way to receive.
   *
   * AuraMaterialSpec has accepted anisotropy, sheen, iridescence, clearcoat and transmission
   * for a long time, and this shader had no uniform for any of them, so every one was
   * silently discarded for primitives. Measured before the fix: `sheen: 1` and `sheen: 0` produced a
   * byte-identical frame.
   */
  readonly anisotropy?: number;
  readonly anisotropyRotation?: number;
  readonly sheen?: number;
  readonly sheenRoughness?: number;
  readonly sheenColor?: readonly [number, number, number];
  readonly iridescence?: number;
  readonly iridescenceIor?: number;
  readonly iridescenceThickness?: readonly [number, number];
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
  readonly modelMatrix?: (time: number) => Float32Array;
}

export interface WebGLModel {
  readonly node?: AuraModelNode | AuraPrimitiveNode | AuraEffectNode;
  readonly primitives: readonly WebGLPrimitive[];
  readonly bounds: GltfBounds;
  readonly color: readonly [number, number, number];
  readonly normalizeToUnit: boolean;
  readonly modelMatrix?: Float32Array;
  readonly update?: (time: number) => void;
}
