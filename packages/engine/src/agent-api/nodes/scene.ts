// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — WP-3b pure leaf: zero static
// value-imports from `@aura3d/rendering`, `@aura3d/assets`, `compiler/`, or
// `sceneMath.ts`, keeping minimal `scene()` consumers free of the full renderer
// and asset-loader graph.

import type {
  AuraColor,
  AuraMaterialSpec,
  AuraSceneBackgroundImage,
  AuraSceneNode,
  AuraPhysicsWorldController,
  AuraCameraSpec,
  AuraCameraFrameAssetOptions,
  AuraTimelineSpec,
  AuraSceneSnapshot
} from "./types.js";
import type { ClippingGroup, ClippingGroupInput, ClippingPlane } from "@aura3d/rendering";
import type { loadObjectDocument as LoadObjectDocumentFn } from "@aura3d/assets/object-document";
import { depthSurfaceKeys } from "./depthPreviewTarget.js";
import { AURA_NORMALIZED_MODEL_MAX_DIMENSION, boundsFromAsset, boundsHeight, boundsMaxDimension, boundsSize } from "../SceneGroundingUtils.js";
import { AuraNodeBuilder, toSceneNode } from "./builder.js";
import { envSourceBuilders } from "./environments.js";
import { isStudioMaterial } from "./studioMaterial.js";
import { camera } from "./cameraBridge.js";
import { applyOrbitInteraction } from "./orbitInteraction.js";
import { autoFrameOptionsOf, resolveAutoFrameSpec } from "../camera/autoFrame.js";
import {
  assertPureAuraColorOption,
  assertPureCustomMaterialSpec,
  isPositiveFinite,
  lowerLookNode,
  resolveCameraClippingPure,
  resolveQrFlagOnPure
} from "../sceneMathCore.js";
import { dropShadowedLookFill } from "../looks/lookFill.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { assertSceneMountable } from "./generatorOnly.js";
import type { AuraClipGroup, AuraClipGroupSnapshot, AuraClipScope } from "./clipping.js";

const DEFAULT_SCENE_BACKGROUND: AuraColor = "#070b12";
const OBJECT_DOCUMENT_LOADER_KEY = Symbol.for("aura3d.assets.loadObjectDocument");

/* ------------------------------------------------------------------------- */
/* Pure clipping validation (matches packages/rendering/src/ClippingPlanes)  */
/* ------------------------------------------------------------------------- */

function normalizeClippingPlanePure(plane: ClippingPlane): ClippingPlane {
  if (!Array.isArray(plane) || plane.length !== 4 || !plane.every(Number.isFinite)) {
    throw new RangeError("Clipping plane must contain four finite coefficients.");
  }
  const scale = Math.max(Math.abs(plane[0]), Math.abs(plane[1]), Math.abs(plane[2]));
  if (scale === 0) throw new RangeError("Clipping plane normal must be nonzero.");
  const x = plane[0] / scale;
  const y = plane[1] / scale;
  const z = plane[2] / scale;
  const length = Math.hypot(x, y, z);
  const constant = (plane[3] / scale) / length;
  if (!Number.isFinite(constant)) throw new RangeError("Clipping plane normalized constant is out of range.");
  return [x / length, y / length, z / length, constant];
}

function validateClippingGroupPure(input: ClippingGroupInput, scope: AuraClipScope): ClippingGroup {
  if (!input || typeof input !== "object" || !Array.isArray(input.planes)) {
    throw new TypeError("Clipping group must include a planes array.");
  }
  if (scope !== "global" && scope !== "material") throw new RangeError("Invalid clipping group scope.");
  if (input.scope !== undefined && input.scope !== scope) throw new RangeError(`Expected a ${scope} clipping group.`);
  const space = input.space ?? "world";
  const combine = input.combine ?? "intersection";
  const clipShadows = input.clipShadows ?? false;
  const enabled = input.enabled ?? true;
  if (space !== "world" && space !== "local") throw new RangeError("Clipping space must be world or local.");
  if (scope === "global" && space !== "world") throw new RangeError("Global clipping planes must use world space.");
  if (combine !== "intersection" && combine !== "union") throw new RangeError("Clipping combination must be intersection or union.");
  if (typeof clipShadows !== "boolean" || typeof enabled !== "boolean" || (input.disposed !== undefined && typeof input.disposed !== "boolean")) {
    throw new TypeError("Clipping enabled, disposed and clipShadows must be boolean.");
  }
  return { planes: input.planes.map(normalizeClippingPlanePure), space, combine, clipShadows, enabled: enabled && !input.disposed };
}

function isLiveClipGroup(value: unknown): value is AuraClipGroup {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "aura-clip-group" &&
    typeof (value as { update?: unknown }).update === "function" &&
    typeof (value as { dispose?: unknown }).dispose === "function"
  );
}

/* ------------------------------------------------------------------------- */
/* Pure overrideMaterial helpers (matches nodes/overrideMaterial.ts)         */
/* ------------------------------------------------------------------------- */

const OVERRIDE_OWNER = "scene().overrideMaterial";

function assertAuraOverrideMaterialPure(spec: unknown): asserts spec is AuraMaterialSpec {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
    throw new AuraRuntimeError("invalid-material-spec", `${OVERRIDE_OWNER} expects a material spec such as material.pbr({...}) or material.custom({...}), or null to clear it`);
  }
  const record = spec as Record<string, unknown>;
  if (typeof record.toJSON === "function") {
    throw new AuraRuntimeError("invalid-material-spec", `${OVERRIDE_OWNER} received a node/builder, not a material spec`);
  }
  if (record.kind === "depth-preview") {
    if (!record.depthPreview) throw new AuraRuntimeError("invalid-material-spec", "Missing depth preview range");
    return;
  }
  if (record.kind !== undefined && record.kind !== "custom") {
    throw new AuraRuntimeError("invalid-material-spec", `${OVERRIDE_OWNER} received a "${String(record.kind)}" object, not a material spec`);
  }
  if (record.kind === "custom") assertPureCustomMaterialSpec(record.custom, OVERRIDE_OWNER);
}

function replaceMaterial(original: AuraMaterialSpec | undefined, spec: AuraMaterialSpec): AuraMaterialSpec | undefined {
  if (original?.allowOverride === false) return original;
  if (spec.kind !== "depth-preview" || !spec.depthPreview) return spec;
  const retained = Object.fromEntries(depthSurfaceKeys.flatMap((key) => (original?.[key] === undefined ? [] : [[key, original[key]]])));
  if (original?.alphaMode === "mask" && original.alphaCutoff === undefined) retained.alphaCutoff = 0.5;
  return { ...retained, ...spec, depthPreview: { packing: "normalized", ...spec.depthPreview } };
}

function overrideNodePure(node: AuraSceneNode, spec: AuraMaterialSpec): AuraSceneNode {
  if (node.kind === "group") return { ...node, children: node.children.map((child) => overrideNodePure(child, spec)) };
  if (spec.primitiveGraph) {
    const outputs = spec.primitiveGraph.graph.outputs;
    if ((node.kind === "sprite" && outputs?.spriteRotation) || (node.kind === "points" && outputs?.pointSize)) {
      return { ...node, material: replaceMaterial(node.material, spec) };
    }
    return node;
  }
  switch (node.kind) {
    case "primitive": {
      if (node.text3D || node.geometry?.topology === "points") return node;
      const lod = node.lod && {
        ...node.lod,
        levels: node.lod.levels.map((level) => ({
          ...level,
          material: replaceMaterial(level.material ?? node.material, spec)
        }))
      };
      return { ...node, material: replaceMaterial(node.material, spec), ...(lod ? { lod } : {}) };
    }
    case "model": {
      if (node.material?.allowOverride === false) return node;
      const { materialOverrides, ...rest } = node;
      const exempt = materialOverrides?.filter((slot) => slot.material?.allowOverride === false);
      return { ...rest, material: replaceMaterial(node.material, spec), ...(exempt?.length ? { materialOverrides: exempt } : {}) };
    }
    case "sprite":
      return spec.kind === "depth-preview" ? { ...node, material: replaceMaterial(node.material, spec) } : node;
    case "batched":
      return { ...node, material: replaceMaterial(node.material, spec) };
    default:
      return node;
  }
}

function applyOverrideMaterialPure(nodes: readonly AuraSceneNode[], spec: AuraMaterialSpec): AuraSceneNode[] {
  return nodes.map((node) => overrideNodePure(node, spec));
}

/** What the scene's nodes say about studio materials: any studio-material hint, and whether an environment or look is authored. */
function scanStudioMaterials(nodes: readonly AuraSceneNode[]): { readonly hinted: boolean; readonly authored: boolean; readonly glass: boolean } {
  let hinted = false;
  let authored = false;
  let glass = false;
  const visit = (node: unknown, depth: number): void => {
    if (depth > 12 || node === null || typeof node !== "object") return;
    const record = node as { kind?: unknown; material?: { transmission?: unknown } | undefined; children?: unknown };
    if (record.kind === "environment" || record.kind === "look") authored = true;
    if (isStudioMaterial(record.material)) {
      hinted = true;
      if (typeof record.material?.transmission === "number" && record.material.transmission > 0) glass = true;
    }
    if (Array.isArray(record.children)) for (const child of record.children) visit(child, depth + 1);
  };
  for (const node of nodes) visit(node, 0);
  return { hinted, authored, glass };
}

/** True when no node is an environment and some node's material carries the studio-material hint. */
function needsSoftboxEnvironment(nodes: readonly AuraSceneNode[]): boolean {
  const { hinted, authored } = scanStudioMaterials(nodes);
  return hinted && !authored;
}

/** True when some node's material came from `material.studioGlass` (used to opt that scene into physical transmission). */
export function sceneUsesStudioGlass(nodes: readonly AuraSceneNode[]): boolean {
  return scanStudioMaterials(nodes).glass;
}

const LIVE_SCENE_CLIPPING: unique symbol = Symbol("aura3d.liveSceneClipping");
const LIVE_MATERIAL_CLIPPING: unique symbol = Symbol("aura3d.liveMaterialClipping");
interface LiveClippingBinding {
  readonly group: AuraClipGroup;
  readonly snapshot: AuraClipGroupSnapshot;
  readonly fingerprint: string;
}
type SceneWithLiveClipping = AuraSceneSnapshot & { readonly [LIVE_SCENE_CLIPPING]?: LiveClippingBinding };
type MaterialWithLiveClipping = AuraMaterialSpec & { readonly [LIVE_MATERIAL_CLIPPING]?: LiveClippingBinding };

function liveClipping(
  binding: LiveClippingBinding | undefined,
  current: AuraClipGroup | AuraClipGroupSnapshot | undefined
): AuraClipGroup | AuraClipGroupSnapshot | undefined {
  return binding && binding.snapshot === current && binding.fingerprint === JSON.stringify(current) ? binding.group : current;
}

/** Internal rendering seam: JSON-loaded snapshots naturally fall back to their copied state. */
export function getSceneClipping(snapshot: AuraSceneSnapshot): AuraClipGroup | AuraClipGroupSnapshot | undefined {
  return liveClipping((snapshot as SceneWithLiveClipping)[LIVE_SCENE_CLIPPING], snapshot.clipping);
}

/** Internal rendering seam for a copied material in a scene snapshot. */
export function getMaterialClipping(material: AuraMaterialSpec | undefined): AuraClipGroup | AuraClipGroupSnapshot | undefined {
  const value = material && liveClipping((material as MaterialWithLiveClipping)[LIVE_MATERIAL_CLIPPING], material.clipping);
  if (value !== undefined) snapshotClipping(value, "material");
  return value;
}

function snapshotClipping(value: AuraClipGroup | AuraClipGroupSnapshot, scope: AuraClipScope): AuraClipGroupSnapshot {
  if (!value || typeof value !== "object" || value.kind !== "aura-clip-group") {
    throw new TypeError(`Expected a ${scope} clipping group created by clipping.${scope}().`);
  }
  if (value.scope !== scope) throw new RangeError(`Expected a ${scope} clipping group.`);
  if (!Number.isSafeInteger(value.revision) || value.revision < 0 || typeof value.disposed !== "boolean") {
    throw new TypeError("Clipping snapshot requires a nonnegative revision and boolean disposed state.");
  }
  const validated = validateClippingGroupPure(value, scope);
  return { kind: "aura-clip-group", scope, revision: value.revision, disposed: value.disposed, ...validated };
}

/** Copy only clipping-bearing materials, preserving all unrelated node identity. */
function snapshotMaterial(material: AuraMaterialSpec): AuraMaterialSpec {
  const clipping = getMaterialClipping(material);
  if (clipping === undefined) return material;
  const snapshot = snapshotClipping(clipping, "material");
  const copy: MaterialWithLiveClipping = {
    ...material,
    clipping: snapshot,
    ...(isLiveClipGroup(clipping)
      ? { [LIVE_MATERIAL_CLIPPING]: { group: clipping, snapshot, fingerprint: JSON.stringify(snapshot) } }
      : { [LIVE_MATERIAL_CLIPPING]: undefined })
  };
  return copy;
}

function snapshotNodeMaterials(node: AuraSceneNode): AuraSceneNode {
  if (node.kind === "group") {
    const children = node.children.map(snapshotNodeMaterials);
    return children.some((child, index) => child !== node.children[index]) ? { ...node, children } : node;
  }
  let result: AuraSceneNode = node;
  if ("material" in node && node.material) {
    const material = snapshotMaterial(node.material);
    if (material !== node.material) result = { ...node, material } as AuraSceneNode;
  }
  if (node.kind === "primitive" && node.lod) {
    const levels = node.lod.levels.map((level) => {
      if (!level.material) return level;
      const material = snapshotMaterial(level.material);
      return material === level.material ? level : { ...level, material };
    });
    if (levels.some((level, index) => level !== node.lod!.levels[index])) {
      result = { ...result, lod: { ...node.lod, levels } } as AuraSceneNode;
    }
  }
  return result;
}

function lookBackdrop(nodes: readonly AuraSceneNode[]): AuraColor | undefined {
  let found: AuraColor | undefined;
  for (const raw of nodes) {
    const node = lowerLookNode(raw)?.[0] ?? raw;
    const group = node as { kind?: string; name?: string; background?: AuraColor };
    if (group.kind === "group" && typeof group.name === "string" && group.name.startsWith("aura-look:") && group.background !== undefined) {
      found = group.background;
    }
  }
  return found;
}

function looksFlagOn(): boolean {
  const env = typeof process !== "undefined" && process.env ? process.env : {};
  const url = typeof location !== "undefined" ? location.href : undefined;
  return resolveQrFlagOnPure("A3D_QR_LOOKS", { url, env });
}

/**
 * Re-resolve a snapshot's look backdrop against an app's resolved `A3D_QR_LOOKS` value (`snapshot.lookBackground`).
 * Returns the same snapshot when nothing changes or the scene has no look backdrop.
 */
export function applyLookBackground<T extends AuraSceneSnapshot>(snapshot: T, looksOn: boolean): T {
  const choice = snapshot.lookBackground;
  if (!choice) return snapshot;
  const background = looksOn ? choice.look : choice.base;
  return background === snapshot.background ? snapshot : { ...snapshot, background };
}

export function resolveFrameAssetRenderScale(bounds: ReturnType<typeof boundsFromAsset>, options: AuraCameraFrameAssetOptions): number {
  const size = boundsSize(bounds);
  const height = Math.max(0.001, boundsHeight(bounds));
  const horizontalLength = Math.max(0.001, size[0], size[2]);
  const maxDimension = Math.max(0.001, boundsMaxDimension(bounds));
  if (isPositiveFinite(options.targetHeight)) return options.targetHeight / height;
  if (isPositiveFinite(options.targetLength)) return options.targetLength / horizontalLength;
  if (isPositiveFinite(options.targetMaxDimension)) return options.targetMaxDimension / maxDimension;
  return AURA_NORMALIZED_MODEL_MAX_DIMENSION / maxDimension;
}

export class AuraSceneBuilder {
  private readonly nodes: AuraSceneNode[] = [];
  private backgroundColor: AuraColor = DEFAULT_SCENE_BACKGROUND;
  private transparency?: "sorted" | "weighted";

  /**
   * Choose how blended (alpha) surfaces combine. `"sorted"` (the default) draws
   * transparent objects back to front. `"weighted"` uses weighted blended
   * order-independent transparency on WebGL2 (with `EXT_float_blend`) and
   * WebGPU: accumulation and revealage passes tested against the opaque depth,
   * then a composite, so intersecting and overlapping transparent surfaces
   * blend without popping. It works with every generated material (unlit,
   * PBR, physical, textured incl. emissive and normal maps, vertex colours,
   * skinned, morphed and instanced meshes) and with `material.custom` shaders
   * (their fragment colour is wrapped in the weighted outputs), with shadows,
   * image lighting, fog, clipping, MSAA (the opaque depth is resolved), TAA,
   * depth of field, transmission (composited after the transmissive draws),
   * splats, volumes, multi-view, reversed and logarithmic depth, per-draw
   * callbacks (run once per frame) and any group size. A direct-canvas frame
   * renders into a private HDR target for it. An explicit `renderOrder`
   * composites each order as its own weighted group, in order; additive and
   * multiply blends are order independent and draw in their own pass. The
   * outcome is in `app.diagnostics().transparency`; a group keeps sorted
   * transparency, with a stable `WEIGHTED_TRANSPARENCY_*` code, only when the
   * device cannot render and blend RGBA16F or sample depth, or a custom shader
   * cannot be wrapped (several colour outputs, a depth write, raw WGSL).
   */
  transparencyMode(mode: "sorted" | "weighted"): this {
    if (mode !== "sorted" && mode !== "weighted") throw new AuraRuntimeError("invalid-scene-options", "Expected sorted or weighted transparency");
    this.transparency = mode;
    return this;
  }

  private backgroundExplicit = false;
  private backgroundToneMapped = true;
  private backgroundImageSpec: AuraSceneBackgroundImage | undefined;
  private cameraSpec: AuraCameraSpec = camera.orbit();
  private cameraChosen = false;
  private timelineSpec: AuraTimelineSpec | undefined;
  private physicsController: AuraPhysicsWorldController | undefined;
  private diagnosticsEnabled = false;
  private overrideMaterialSpec: AuraMaterialSpec | undefined;
  private clippingGroup: AuraClipGroup | AuraClipGroupSnapshot | undefined;

  /** Attach a scene-wide world-space group, or clear it with `null`. */
  clipping(next: AuraClipGroup | AuraClipGroupSnapshot | null): this {
    if (next === null) {
      this.clippingGroup = undefined;
      return this;
    }
    const copied = snapshotClipping(next, "global");
    this.clippingGroup = isLiveClipGroup(next) ? next : copied;
    return this;
  }

  overrideMaterial(spec: AuraMaterialSpec | null): this {
    if (spec === null) {
      this.overrideMaterialSpec = undefined;
      return this;
    }
    assertAuraOverrideMaterialPure(spec);
    snapshotMaterial(spec);
    this.overrideMaterialSpec = spec;
    return this;
  }

  background(
    color: AuraColor | AuraSceneBackgroundImage,
    options: { readonly toneMapped?: boolean } = {}
  ): this {
    if (color !== null && typeof color === "object" && ("texture" in color || "cube" in color)) {
      this.backgroundImageSpec = color;
      this.backgroundExplicit = true;
      this.backgroundToneMapped = options.toneMapped !== false;
      return this;
    }
    assertPureAuraColorOption(color, "scene().background(color)");
    this.backgroundColor = color as AuraColor;
    this.backgroundImageSpec = undefined;
    this.backgroundExplicit = true;
    this.backgroundToneMapped = options.toneMapped !== false;
    return this;
  }

  add(
    node:
      | AuraNodeBuilder<AuraSceneNode>
      | AuraSceneNode
      | { readonly kind: keyof import("../../contracts/compiler.js").AuraNodeKindMap }
      | { readonly toJSON: () => { readonly kind: keyof import("../../contracts/compiler.js").AuraNodeKindMap } }
  ): this {
    const resolved = toSceneNode(node as AuraNodeBuilder<AuraSceneNode> | AuraSceneNode);
    assertSceneMountable(resolved, "scene().add");
    this.nodes.push(resolved);
    return this;
  }

  addMany(
    nodes: readonly (
      | AuraNodeBuilder<AuraSceneNode>
      | AuraSceneNode
      | { readonly kind: keyof import("../../contracts/compiler.js").AuraNodeKindMap }
      | { readonly toJSON: () => { readonly kind: keyof import("../../contracts/compiler.js").AuraNodeKindMap } }
    )[]
  ): this {
    for (const node of nodes) this.add(node);
    return this;
  }

  camera(next: AuraCameraSpec): this {
    resolveCameraClippingPure(next);
    this.cameraSpec = next;
    this.cameraChosen = true;
    return this;
  }

  timeline(next: AuraTimelineSpec): this {
    this.timelineSpec = next;
    return this;
  }

  physics(next: AuraPhysicsWorldController): this {
    this.physicsController = next;
    return this;
  }

  diagnostics(enabled = true): this {
    this.diagnosticsEnabled = enabled;
    return this;
  }

  toJSON(): AuraSceneSnapshot {
    const clipping = this.clippingGroup;
    const lookBackdropColor = this.backgroundExplicit ? undefined : lookBackdrop(this.nodes);
    const clippingSnapshot = clipping ? snapshotClipping(clipping, "global") : undefined;
    const lookNodes = dropShadowedLookFill(this.overrideMaterialSpec ? applyOverrideMaterialPure(this.nodes, this.overrideMaterialSpec) : [...this.nodes]);
    const nodes = needsSoftboxEnvironment(lookNodes)
      ? [...lookNodes, toSceneNode(envSourceBuilders.studio({ preset: "softbox", name: "softbox studio ibl environment (studio material default)" }))]
      : lookNodes;
    return {
      schema: "aura3d-scene-snapshot/1.0",
      ...(clippingSnapshot ? { clipping: clippingSnapshot } : {}),
      ...(isLiveClipGroup(clipping) && clippingSnapshot
        ? { [LIVE_SCENE_CLIPPING]: { group: clipping, snapshot: clippingSnapshot, fingerprint: JSON.stringify(clippingSnapshot) } }
        : {}),
      ...(this.transparency ? { transparencyMode: this.transparency } : {}),
      // URL/env flag here (no app yet); createAuraApp re-resolves with its own flag set through `lookBackground`.
      background: lookBackdropColor !== undefined && looksFlagOn() ? lookBackdropColor : this.backgroundColor,
      ...(lookBackdropColor !== undefined ? { lookBackground: { look: lookBackdropColor, base: this.backgroundColor } } : {}),
      ...(this.backgroundImageSpec ? { backgroundImage: this.backgroundImageSpec } : {}),
      ...(this.backgroundToneMapped ? {} : { backgroundToneMapped: false as const }),
      camera: applyOrbitInteraction(this.resolvedCamera(), this.nodes),
      timeline: this.timelineSpec,
      physics: this.physicsController?.snapshot(),
      ...(this.overrideMaterialSpec ? { overrideMaterial: snapshotMaterial(this.overrideMaterialSpec) } : {}),
      nodes: nodes.map(snapshotNodeMaterials),
      diagnostics: {
        enabled: this.diagnosticsEnabled
      }
    };
  }

  private resolvedCamera(): AuraCameraSpec {
    const auto = this.cameraChosen ? autoFrameOptionsOf(this.cameraSpec) : {};
    if (!auto) return this.cameraSpec;
    return resolveAutoFrameSpec(this.nodes, auto, (pose) => camera.orbit(pose)) ?? this.cameraSpec;
  }

  getPhysicsController(): AuraPhysicsWorldController | undefined {
    return this.physicsController;
  }
}

/** Optional one-shot construction for `scene({ ... })`; every field has a builder method with the same meaning. */
export interface AuraSceneInit {
  readonly transparencyMode?: "sorted" | "weighted";
  readonly children?: readonly (
    | AuraNodeBuilder<AuraSceneNode>
    | AuraSceneNode
    | { readonly kind: keyof import("../../contracts/compiler.js").AuraNodeKindMap }
    | { readonly toJSON: () => { readonly kind: keyof import("../../contracts/compiler.js").AuraNodeKindMap } }
  )[];
  readonly background?: AuraColor | AuraSceneBackgroundImage;
  readonly camera?: AuraCameraSpec;
  readonly timeline?: AuraTimelineSpec;
  readonly diagnostics?: boolean;
  /** Scene-wide world-space retained half-spaces. */
  readonly clipping?: AuraClipGroup | AuraClipGroupSnapshot;
}

const SCENE_INIT_KEYS = new Set(["children", "background", "camera", "timeline", "diagnostics", "clipping", "transparencyMode"]);

function unavailableObjectDocumentLoader(): never {
  throw new AuraRuntimeError(
    "invalid-scene-options",
    "scene.load requires `@aura3d/assets/object-document` (import `scene` from `@aura3d/assets/object-document` or load the full `@aura3d/engine` surface)."
  );
}

export interface AuraSceneFactory {
  (init?: AuraSceneInit): AuraSceneBuilder;
  /** Load an Object JSON document into a renderer-ready scene and owned resource libraries. */
  readonly load: typeof LoadObjectDocumentFn;
}

function createSceneBuilder(init?: AuraSceneInit): AuraSceneBuilder {
  const builder = new AuraSceneBuilder();
  if (init === undefined) return builder;
  if (init === null || typeof init !== "object" || Array.isArray(init)) {
    throw new AuraRuntimeError(
      "invalid-scene-options",
      "scene(init) takes an options object ({ children, background, camera, timeline, diagnostics, clipping }) or nothing. Suggested fix: scene().add(node) for one node, scene({ children: [...] }) for many."
    );
  }
  const unknown = Object.keys(init).filter((key) => !SCENE_INIT_KEYS.has(key));
  if (unknown.length > 0) {
    throw new AuraRuntimeError(
      "invalid-scene-options",
      `scene(init) does not understand ${unknown.map((key) => `"${key}"`).join(", ")}. Supported: children, background, camera, timeline, diagnostics, clipping.`
    );
  }
  if (init.children !== undefined) {
    if (!Array.isArray(init.children)) throw new AuraRuntimeError("invalid-scene-options", "scene({ children }) needs an array of nodes.");
    builder.addMany(init.children);
  }
  if (init.transparencyMode !== undefined) builder.transparencyMode(init.transparencyMode);
  if (init.background !== undefined) builder.background(init.background);
  if (init.camera !== undefined) builder.camera(init.camera);
  if (init.timeline !== undefined) builder.timeline(init.timeline);
  if (init.diagnostics !== undefined) builder.diagnostics(init.diagnostics);
  if (init.clipping !== undefined) builder.clipping(init.clipping);
  return builder;
}

/**
 * Resolve `scene.load` through the runtime loader registry populated by
 * `@aura3d/assets/object-document` (and `public/fullSurface.ts`) so minimal
 * `scene()` bundles never eagerly pull `@aura3d/assets` or `@aura3d/rendering`.
 */
Object.defineProperty(createSceneBuilder, "load", {
  enumerable: true,
  configurable: true,
  get(): typeof LoadObjectDocumentFn {
    return (
      (globalThis as Record<symbol, typeof LoadObjectDocumentFn | undefined>)[OBJECT_DOCUMENT_LOADER_KEY] ??
      (unavailableObjectDocumentLoader as unknown as typeof LoadObjectDocumentFn)
    );
  }
});

export const scene: AuraSceneFactory = createSceneBuilder as AuraSceneFactory;
