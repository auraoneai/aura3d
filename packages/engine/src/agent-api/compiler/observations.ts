import { resolveVarianceShadow } from "./varianceShadow.js";
// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) from agent-api/index.ts.
// 4.0 Live Fix E3: createProductionRuntimeCollectedLights gained the
// flag-gated physical-descriptor path (see below).

import type { AuraVec3, AuraSceneNode, AuraModelNode, AuraPrimitiveNode, AuraRendererRuntimeObservation, ProductionRuntimePrimitiveEntry } from "../nodes/types.js";
import type { CollectedLight, RenderDeviceDiagnostics, RendererShadowOptions } from "@aura3d/rendering";
import { createAssetProvenance } from "../diagnostics.js";
import { formatDiagnosticError } from "../sanitizeDiagnostics.js";
import { rotationXYZ } from "../sceneMath.js";
import { normalizeTextureBudgetBytes } from "../app/rendererOptions.js";
import { colorToLinearRgb } from "../colorUtils.js";
import type { AuraLightNode, AuraSceneSnapshot, ProductionRuntimeLightDescriptor } from "../nodes/types.js";
import type { AuraDegradation } from "../../contracts/compiler.js";
import { normalize3 } from "../sceneMath.js";
import { flattenNodesWithLineWorldMatrices } from "./sceneGraph.js";
import { isHandlerDrawnWorldKind } from "./handlers.js";
import { authoredRectTwoSided, bindAuthoredLight, collectPrd02Lights, createProductionRuntimeCollectedLight, createProductionRuntimeFallbackLights, createProductionRuntimeStudioLightDescriptors, prd02DescriptorNode, prd02LightingOn } from "./lights.js";
import { describeTextureStreamingResidency } from "./primitives.js";
import { mediaMatches } from "../platform.js";
import { MAX_LOCAL_SHADOW_LIGHTS, QUALITY_TIERS, type AuraQualityTier } from "@aura3d/rendering/contracts";

interface AuraProductionBridgeEligibility {
  readonly eligible: boolean;
  readonly typedModelCount: number;
  readonly unsafeModelCount: number;
  readonly inlineModelCount: number;
  readonly primitiveCount: number;
  readonly effectCount: number;
  readonly reasons: readonly string[];
  /** Models declared with `model.unverifiedUrl(url)`: loaded with no SHA-256 check, by explicit opt-in. */
  readonly unverifiedUrlModelCount: number;
}

export function analyzeProductionBridgeEligibility(nodes: readonly AuraSceneNode[]): AuraProductionBridgeEligibility {
  const modelNodes = nodes.filter(isRenderableModelNode);
  const typedModelCount = modelNodes.filter((node) => createAssetProvenance(node.asset).source === "typed-aura-assets-manifest").length;
  // A model declared with `model.unverifiedUrl(url)` is an explicit opt-in: it loads, and is counted on its own.
  const unverifiedUrlModelCount = modelNodes.filter((node) => createAssetProvenance(node.asset).unverifiedOptIn === true).length;
  const unsafeModelCount = modelNodes.filter((node) => createAssetProvenance(node.asset).source === "unsafe-url").length - unverifiedUrlModelCount;
  const inlineModelCount = modelNodes.filter((node) => createAssetProvenance(node.asset).source === "inline-definition").length;
  const primitiveCount = nodes.filter((node) => node.kind === "primitive").length;
  const effectCount = nodes.filter((node) => node.kind === "effect").length;
  const reasons: string[] = [];
  if (unsafeModelCount > 0) reasons.push("unsafeModelUrl and remote/raw model URLs are blocked from the production bridge");
  if (inlineModelCount > 0) reasons.push("inline model definitions without manifest hashes are blocked from the production bridge");
  if (nodes.some((node) => node.kind === "gaussian-splat" && createAssetProvenance(node.asset).source !== "typed-aura-assets-manifest")) {
    reasons.push("Gaussian splats require typed manifest assets with hashes and durable provenance");
  }
  if (nodes.some((node) => node.kind === "scalar-volume" && createAssetProvenance(node.asset).source !== "typed-aura-assets-manifest")) {
    reasons.push("Scalar volumes require typed manifest assets with hashes and durable provenance");
  }
  return {
    eligible: reasons.length === 0,
    typedModelCount,
    unsafeModelCount,
    inlineModelCount,
    primitiveCount,
    effectCount,
    reasons,
    unverifiedUrlModelCount
  };
}

export function isRenderableModelNode(node: AuraSceneNode): node is AuraModelNode {
  // Format support belongs to the selected per-app adapter, not this geometry
  // predicate. Dropping an unknown extension here would silently hide a model.
  return node.kind === "model" && node.visible !== false && Boolean(node.asset.url);
}

/** Models that need a loaded actor at mount: a model hidden at mount that has a runtime handle can be shown later through
 * `setVisible(true)` (D1-01, pooled projectile). Module-private on purpose (patch releases keep declarations unchanged);
 * kept identical in observations.ts, compileScene.ts and renderer.ts. */
function isMountableModelNode(node: AuraSceneNode): node is AuraModelNode {
  return node.kind === "model" && Boolean(node.asset.url) && (node.visible !== false || node.runtime?.id !== undefined);
}

export function isWebGLRenderableNode(node: AuraSceneNode): node is AuraModelNode | AuraPrimitiveNode | import("../nodes/gaussianSplat.js").AuraGaussianSplatNode | import("../nodes/scalarVolume.js").AuraScalarVolumeNode {
  return isMountableModelNode(node)
    || node.kind === "primitive"
    // threejs-parity L5/L6: these kinds compile to real RenderItems through
    // the C-36 handlers (lines.ts / batched.ts). Without them here a scene
    // built only of lines/points/sprites mounted the canvas2d diagnostic
    // preview and drew a gradient schematic instead of the authored nodes.
    || node.kind === "line"
    || node.kind === "points"
    || node.kind === "sprite"
    || node.kind === "batched"
    || node.kind === "gaussian-splat"
    || node.kind === "scalar-volume";
}

/**
 * PRD-10 world nodes the production renderer draws through the prd10 frame
 * contributor (terrain CDLOD, water surface, grass) or, for `scatter`, through
 * the instances.model nodes it lowers to at flatten time. They are not
 * `AuraSceneNode` kinds in the type union, so this reads `kind` as a string.
 */
const WEBGL_WORLD_NODE_KINDS: ReadonlySet<string> = new Set(["terrain", "water", "grass", "scatter"]);
const isWorldContentKind = (kind: string): boolean => WEBGL_WORLD_NODE_KINDS.has(kind) || isHandlerDrawnWorldKind(kind);

/**
 * True when the scene declares content only WebGL can draw: a renderable
 * model/primitive or a PRD-10 world node. A scene made only of world nodes
 * (e.g. terrain + sky) previously counted as "nothing renderable" and mounted
 * the diagnostic canvas2d backend, so its terrain never drew (#1175).
 */
export function declaresWebGLContent(nodes: readonly AuraSceneNode[]): boolean {
  return nodes.some(isWebGLRenderableNode) || countWorldContentNodes(nodes) > 0;
}

/** Number of PRD-10 world content nodes (terrain/water/grass) — real renderable content drawn by the prd10 contributor. */
export function countWorldContentNodes(nodes: readonly AuraSceneNode[]): number {
  return nodes.filter((node) => isWorldContentKind((node as { readonly kind: string }).kind)).length;
}

/**
 * threejs-parity L5/L6 kinds whose handlers emit their own RenderItems
 * through compile contributions — they draw without adding to
 * `primitiveCount`/`meshCount`, exactly like the prd10 contributor.
 */
const PARITY_CONTRIBUTOR_KINDS: ReadonlySet<string> = new Set(["line", "points", "sprite", "batched", "gaussian-splat"]);

/**
 * Nodes whose draws arrive through a contributor rather than the mesh-
 * primitive list: PRD-10 world nodes plus parity line/points/sprite/batched
 * nodes. A scene made only of these previously failed "requires at least one
 * real mesh primitive" at frame validation and never ran a frame.
 */
export function countContributorContentNodes(nodes: readonly AuraSceneNode[]): number {
  return nodes.filter((node) => {
    const kind = (node as { readonly kind: string }).kind;
    return isWorldContentKind(kind) || PARITY_CONTRIBUTOR_KINDS.has(kind);
  }).length;
}

/**
 * Translates a public `effects.fog(...)` node into renderer forward-pass fog.
 *
 * Without this the root bridge never set `environmentFog`, so `effects.fog()` was
 * accepted by the scene builder, reported as `fog.enabled` in diagnostics, and
 * changed exactly zero pixels through `createAuraApp`. Returning `false` when no
 * fog node is authored keeps the unfogged path unchanged.
 */





export function resolveNativeBloomRadius(authoredRadius: number | undefined): number {
  const radius = authoredRadius ?? 0.38;
  const normalizedKernel = radius <= 1 ? Math.round(radius * 8) : Math.round(radius);
  return Math.max(1, Math.min(4, normalizedKernel));
}

/**
 * Shadow bias is compared in normalized light-depth space. Directional maps use
 * an orthographic projection, so their existing scene-radius/texel heuristic is
 * world-linear. A spot map is perspective: applying that world-space value at
 * the far end of its cone erased legitimate caster/receiver separation (Aura
 * Clash measured 0.00147 normalized depth versus the old 0.004 constant bias),
 * and the default slope term could erase the remainder on a vertical receiver.
 * Keep the established directional/point policy intact and use a bounded
 * fraction of one normalized spot-map texel for both perspective terms.
 */
export function resolveProductionRuntimeShadowTuning(
  kind: CollectedLight["kind"] | undefined,
  size: number,
  sceneRadius: number
): { readonly bias: number; readonly slopeBias?: number } {
  if (!Number.isInteger(size) || size <= 0) throw new RangeError("Shadow-map size must be a positive integer.");
  if (!Number.isFinite(sceneRadius) || sceneRadius <= 0) throw new RangeError("Shadow scene radius must be finite and positive.");
  if (kind === "spot") {
    return {
      bias: clampNumber(0.15 / size, 0.00005, 0.00035),
      slopeBias: 0.12
    };
  }
  const texelWorldSize = (sceneRadius * 2) / size;
  return { bias: clampNumber(texelWorldSize * 0.55, 0.00035, 0.004) };
}

/**
 * Device-observed shadow state. `requested` comes from the submitted shadow
 * options, but `mapRendered`/`mapSampled` come only from what the device
 * actually did: a shadow depth target has to exist and a shader has to bind and
 * sample it. This is what stops the root report from publishing an unconditional
 * `shadows.enabled: true`.
 */
export function createProductionRuntimeShadowObservation(
  shadowOptions: RendererShadowOptions,
  diagnostics: RenderDeviceDiagnostics,
  observed: Readonly<Record<string, unknown>> | null
): NonNullable<AuraRendererRuntimeObservation["shadow"]> {
  const nativeShadowMapBindings = diagnostics.nativeShadowMapBindings ?? 0;
  const mapRendered = Boolean(shadowOptions.enabled) && observed !== null && (diagnostics.shadowRenderTargetsAllocated ?? 0) > 0;
  return {
    requested: Boolean(shadowOptions.enabled),
    observed,
    mapRendered,
    mapSampled: mapRendered && nativeShadowMapBindings > 0,
    mapSize: shadowOptions.size,
    label: shadowOptions.label,
    nativeShadowMapBindings,
    shadowRenderTargetsAllocated: diagnostics.shadowRenderTargetsAllocated ?? 0
  };
}

/**
 * M2 texture streaming observation (muse3jsparity-PRD): funds the
 * post-upgrade texture table (SDF label images + C1 upgrades) against the
 * budget with distance-prioritized residency. Empty table = nothing to fund.
 */
export function createProductionTexturesObservation(
  entries: readonly ProductionRuntimePrimitiveEntry[],
  cameraEye: AuraVec3,
  budgetBytes: number
): NonNullable<AuraRendererRuntimeObservation["textures"]> {
  const budget = normalizeTextureBudgetBytes(budgetBytes);
  // Node names are labels, not keys: two live primitives may share one (e.g. a
  // runtime-added replacement next to its predecessor). Each entry is a
  // distinct streaming candidate, so a repeated name gets a per-entry suffix.
  const usedLabels = new Set<string>();
  const table = entries.flatMap((entry, entryIndex) => {
    const name = entry.node.name || `primitive-${entryIndex}`;
    let label = name;
    for (let n = 2; usedLabels.has(label); n += 1) label = `${name}~${n}`;
    usedLabels.add(label);
    return entry.resources
      .filter((resource) => resource.textureMipBytes.length > 0)
      .map((resource, resourceIndex) => {
        const position = entry.node.position ?? [0, 0, 0];
        return {
          id: `${label}#${resourceIndex}`,
          mipBytesCoarseToFine: resource.textureMipBytes,
          distanceMeters: Math.hypot(
            cameraEye[0] - position[0], cameraEye[1] - position[1], cameraEye[2] - position[2])
        };
      });
  });
  if (table.length === 0) {
    return {
      budgetBytes: budget,
      usedBytes: 0,
      requestedBytes: 0,
      overBudget: false,
      overBudgetBytes: 0,
      residentEntries: 0,
      evictedEntries: []
    };
  }
  const residency = describeTextureStreamingResidency(table, budget);
  return {
    budgetBytes: budget,
    usedBytes: residency.usedBytes,
    requestedBytes: residency.requestedBytes,
    overBudget: residency.overBudget,
    overBudgetBytes: residency.overBudgetBytes,
    residentEntries: residency.residents.filter((resident) => resident.residentLevels > 0).length,
    evictedEntries: [...residency.evicted]
  };
}

/**
 * The temporal post stages that executed on the last frame, read from the C-31 stage trace
 * (`diagnostics().post.stagesRan`). Both backends run TAA and motion blur as v2 stages rather than legacy
 * passes: WebGL2 records `S5:history:*` / `S5:seed:*` when the resolve draws (`S5:skip:*` when it cannot),
 * WebGPU records `S5:taa`; both record `S7:motion-blur-<samples>x<tile>` and the S7 velocity source.
 */
export function executedTemporalStages(stagesRan: readonly string[] = []): {
  readonly taa: boolean;
  readonly motionBlur: boolean;
  readonly motionBlurVelocity?: "object" | "override" | "camera";
} {
  const taa = stagesRan.some((stage) => stage === "S5:taa" || stage.startsWith("S5:history:") || stage.startsWith("S5:seed:"));
  const motionBlur = stagesRan.some((stage) => stage.startsWith("S7:motion-blur-"));
  const source = stagesRan.find((stage) => stage.startsWith("S7:velocity-") || stage === "S7:camera-only-fallback");
  const motionBlurVelocity = source === undefined ? undefined
    : source === "S7:velocity-object" ? "object" as const
      : source === "S7:camera-only-fallback" ? "camera" as const : "override" as const;
  return { taa, motionBlur, ...(motionBlurVelocity ? { motionBlurVelocity } : {}) };
}

/** One renderer view's post stage trace and the chain that served its last frame (`Renderer.postDiagnosticViews`). */
export interface ProductionPostStageView {
  readonly stagesRan: readonly string[];
  readonly outcome: string | null;
}

/**
 * True for a frame whose temporal stages can only run as v2 stages: the WebGL2 v2 graph (`outcome` `"v2"`) or the
 * native WebGPU route (`"legacy-chain:backend"`, where TAA is S5 and motion blur S7 of the WGSL chain).
 */
function temporalStageAuthoritative(outcome: string | null): boolean {
  return outcome === "v2" || outcome === "legacy-chain:backend";
}

/**
 * Device-observed postprocess state for `app.diagnostics().renderer.runtime.postprocess`. `actualPasses` lists the
 * passes the frame ran. On frames served by the WebGL2 v2 graph or the native WebGPU route, `taa` and `motion-blur`
 * come from the stage trace (`views[].stagesRan`): they are listed exactly when S5 / S7 executed, whatever the
 * legacy plan (`postprocessPassNames`) says. Other frames (flag off, compat.post "3.0", v2 modules loading) keep the
 * planned names. `temporalStages` reports the same S5 / S7 facts and the S7 velocity source.
 */
export function createProductionRuntimePostprocessObservation(
  diagnostics: RenderDeviceDiagnostics,
  views?: readonly ProductionPostStageView[]
): AuraRendererRuntimeObservation["postprocess"] {
  const planned = diagnostics.postprocessPassNames ?? [];
  const traced = views?.filter((view) => temporalStageAuthoritative(view.outcome)) ?? [];
  const temporal = traced.length > 0 ? executedTemporalStages(traced.flatMap((view) => view.stagesRan)) : undefined;
  const actualPasses = temporal
    ? [
      ...planned.filter((name) => name !== "taa" && name !== "motion-blur"),
      ...(temporal.motionBlur ? ["motion-blur"] : []),
      ...(temporal.taa ? ["taa"] : [])
    ]
    : planned;
  const pixelBacked = actualPasses.length > 0 && diagnostics.lastError === null;
  return {
    renderPass: actualPasses.length > 0,
    outputPass: pixelBacked,
    bloomPass: actualPasses.includes("bloom"),
    ambientOcclusionPass: actualPasses.includes("ssao"),
    contactOcclusionReceiver: actualPasses.includes("contact-shadow"),
    pixelBacked,
    actualPasses,
    fallbackPasses: pixelBacked ? [] : ["direct-render"],
    targetFormat: diagnostics.postprocessTargetFormat,
    executionMode: diagnostics.postprocessPlan?.executionMode ?? "unknown",
    ...(temporal ? { temporalStages: temporal } : {})
  };
}

export interface ProductionRuntimeCollectedLightsOptions {
  /**
   * A hemisphere light is non-punctual irradiance: it reaches the renderer through the environment path
   * (`createProductionRuntimeEnvironment`), never as a direct light. Left unset the legacy descriptor
   * builder below keeps turning it into a rect spot proxy, which the flag-off goldens pin.
   */
  readonly hemisphereAsEnvironment?: boolean;
  /**
   * GU47 E-B: quality tier whose `shadow.localShadowLights` caps the local shadow casters on the physical path
   * (low 1, medium 1, high 2, ultra 4; over-budget lights warn LOCAL_SHADOW_BUDGET_EXCEEDED). Default: the PRD-02 shadow config's own resolution ("medium" on a coarse
   * pointer, else "high").
   */
  readonly shadowTier?: AuraQualityTier;
  /**
   * `lighting.maxShadowedLights` of the app: the most spot and point lights that cast a shadow at once (capped at 6),
   * replacing the tier's `localShadowLights`. Setting it also gives each of those lights its own atlas block with its
   * own `shadow.mapSize` and `shadow.camera` (`CollectedLight.localShadow`). Unset keeps the tier cap and shared tiles.
   */
  readonly maxLocalShadowLights?: number;
}

let scopedLocalShadowLightBudget: number | undefined;

/**
 * Runs `collect` with `budget` as the `maxLocalShadowLights` of every `createProductionRuntimeCollectedLights` call
 * inside it that does not name its own (the app's `lighting.maxShadowedLights` at mount). `undefined` changes nothing.
 */
export function withLocalShadowLightBudget<T>(budget: number | undefined, collect: () => T): T {
  const previous = scopedLocalShadowLightBudget;
  scopedLocalShadowLightBudget = budget;
  try {
    return collect();
  } finally {
    scopedLocalShadowLightBudget = previous;
  }
}

/**
 * `lighting.maxShadowedLights` validated: unset stays unset, a whole number >= 0 passes and is capped at 6 (the option
 * was accepted and unread before, so a larger value an app already passes keeps mounting). Anything else throws.
 */
export function resolveMaxLocalShadowLights(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new RangeError(`MAX_SHADOWED_LIGHTS_INVALID: lighting.maxShadowedLights must be a whole number >= 0 (at most ${MAX_LOCAL_SHADOW_LIGHTS} lights cast), got ${String(value)}`);
  }
  return Math.min(MAX_LOCAL_SHADOW_LIGHTS, value);
}

export { resolveLocalShadowSettings } from "./localShadowSettings.js";
import { resolveLocalShadowSettings } from "./localShadowSettings.js";
import { advancedShadowNodes } from "./shadows.js";

/** The tier `createPrd02ShadowOptions` resolves when none is given (compiler/shadows.ts `prd02ResolveTier`). */
function defaultShadowTier(): AuraQualityTier {
  return mediaMatches("(pointer: coarse)") ? "medium" : "high";
}

/** Options accepted by light builders whose renderer bindings are not available yet. */
export function unsupportedLightModulationDegradations(
  nodes: readonly AuraSceneNode[],
  options?: { readonly deferPhotometricProfiles?: boolean; readonly deferProjectedSpotImages?: boolean }
): readonly Omit<AuraDegradation, "frame">[] {
  const degradations: Omit<AuraDegradation, "frame">[] = [];
  for (const node of nodes) {
    if (node.kind !== "light" || (node.light !== "point" && node.light !== "spot")) continue;
    const missing: string[] = [];
    if (node.photometricProfile !== undefined && options?.deferPhotometricProfiles !== true) missing.push("photometricProfile");
    if (node.light === "spot" && node.projectedImage !== undefined && options?.deferProjectedSpotImages !== true) missing.push("projectedImage");
    if (missing.length === 0) continue;
    const fallback = (options?.deferPhotometricProfiles === true && node.photometricProfile !== undefined) ||
      (options?.deferProjectedSpotImages === true && node.light === "spot" && node.projectedImage !== undefined)
      ? "non-strict mode retains the light without this option."
      : "non-strict mode uses the ordinary scalar light without these options.";
    degradations.push({
      code: "capability-degraded",
      nodeId: (node as { readonly runtime?: { readonly id?: string } }).runtime?.id ?? node.name ?? `${node.light} light`,
      message: `LIGHT_MODULATION_UNSUPPORTED: ${missing.join(" and ")} cannot yet be applied to a ${node.light} light; ${fallback}`
    });
  }
  return degradations;
}

/** Match the app degradation sink's warning format for current live nodes. */
export function formatLightModulationWarning(degradation: Omit<AuraDegradation, "frame">): string {
  return `[${degradation.code}]${degradation.nodeId ? ` ${degradation.nodeId}` : ""} ${degradation.message}`;
}

export function createProductionRuntimeCollectedLights(
  snapshot: AuraSceneSnapshot,
  flags?: { on(name: string): boolean },
  options?: ProductionRuntimeCollectedLightsOptions
): readonly CollectedLight[] {
  const flattened = flattenNodesWithLineWorldMatrices(snapshot.nodes);
  // E3 stage 1: physical (PRD-02 §6.3) descriptors reach the root renderer
  // only when BOTH lanes are on. A3D_QR_LIGHTING is default-on while
  // A3D_QR_COMPILER is dev, so shipped scenes keep the legacy descriptors
  // byte-identical until captures promote the conjunction away. Ambient and
  // hemisphere resolve through the environment path in both modes.
  const varianceRequested = flattened.some(node => node.kind === "light" && typeof node.shadow === "object" && node.shadow?.filter === "vsm");
  if (varianceRequested && !prd02LightingOn(flags)) throw new RangeError("SHADOW_VSM_LIGHTING_REQUIRED: variance maps require physical lighting");
  if (varianceRequested || (flags !== undefined && flags.on("A3D_QR_COMPILER") && prd02LightingOn(flags))) {
    const physical = collectPrd02Lights({ ...snapshot, nodes: flattened }).descriptors;
    if (physical.length === 0) return createProductionRuntimeFallbackLights(flags);
    // GU47 E-B: the PRD-02 shadow system renders the sun plus local tiles, so the physical path selects the single
    // legacy caster plus up to the tier's `localShadowLights` explicitly shadowed spot / point lights.
    // `shadows.atlas({ maxLocalLights })` replaces the tier budget (capped at the renderer's slot count) and gives every
    // local caster its own atlas block sized by the node's `maxTileSize`, with its `softPcfRadius` as default softness.
    const atlas = advancedShadowNodes(snapshot).atlas;
    const tier = options?.shadowTier ?? defaultShadowTier();
    const perLightShadows = resolveMaxLocalShadowLights(options?.maxLocalShadowLights ?? scopedLocalShadowLightBudget
      ?? (atlas ? Math.min(MAX_LOCAL_SHADOW_LIGHTS, atlas.maxLocalLights) : undefined));
    const localShadowLights = perLightShadows ?? QUALITY_TIERS[tier].shadow.localShadowLights;
    // Rect area lights cast through the local atlas like spots (`rectShadowSettings`): real PCSS over the projected
    // emitter, and a two-sided rect renders a second, opposite tile.
    // An unrequested rect never takes a caster slot (it would steal the implicit sun's), as before rect shadows existed.
    const shadowCandidates = physical.map((descriptor, index) => ({ descriptor, index }))
      .filter(({ descriptor }) => descriptor.kind !== "rect-area" || (descriptor.shadowRequested && descriptor.shadowDisabled !== true));
    const selection = resolveProductionShadowCasterSelection(shadowCandidates.map(({ descriptor }) => descriptor), localShadowLights);
    const casters = new Set(selection.indices.map((index) => shadowCandidates[index]!.index));
    if (selection.dropped.length > 0) {
      warnLocalShadowBudgetOnce(selection.dropped.map((index) => physical[shadowCandidates[index]!.index]!.name), localShadowLights,
        perLightShadows !== undefined ? (atlas ? "shadows.atlas" : "lighting.maxShadowedLights") : `the ${tier} tier`);
    }
    return physical.map((descriptor, index) => {
      const collected = createProductionRuntimeCollectedLight(descriptor, casters.has(index));
      const variance = resolveVarianceShadow(collected.kind, descriptor.shadowOptions);
      const local = collected.castsShadow && (collected.kind === "spot" || collected.kind === "point" || collected.kind === "rect-area");
      const atlasDefaults = atlas && local ? {
        sharedTile: false,
        mapSize: Math.max(atlas.minTileSize, Math.min(atlas.maxTileSize, (descriptor.shadowOptions as { mapSize?: number } | undefined)?.mapSize ?? atlas.maxTileSize)),
        softness: atlas.softPcfRadius
      } : undefined;
      const rectDefaults = collected.kind === "rect-area" && local ? rectShadowSettings(collected) : undefined;
      const light = (perLightShadows !== undefined || descriptor.shadowOptions !== undefined || rectDefaults) && local
        ? { ...collected, localShadow: { ...rectDefaults, ...atlasDefaults, ...resolveLocalShadowSettings(descriptor.shadowOptions), ...(variance ? { variance } : {}) } }
        : collected;
      // GU47 E-B: the per-frame light update drives this light from the node's runtime handle.
      const node = prd02DescriptorNode(descriptor);
      return node ? bindAuthoredLight(light, node, 0, (position) => productionRuntimeLightDirection(node, position)) : light;
    });
  }
  const authoredLights = flattened.filter((node): node is AuraLightNode => node.kind === "light");
  const authored = authoredLights.flatMap((node, index) =>
    createProductionRuntimeLightDescriptors(node, index, options).map((descriptor, part) => ({ node, descriptor, part }))
  );
  const descriptors = authored.map((entry) => entry.descriptor);
  if (descriptors.length === 0) return createProductionRuntimeFallbackLights(flags);

  // A legacy area light is a spot proxy. One spot shadow map cannot cover
  // its new back cone, so a two-sided proxy must not occupy a caster slot.
  const shadowCandidates = descriptors.map((descriptor, index) => ({ descriptor, index }))
    .filter(({ descriptor }) => descriptor.twoSided !== true);
  const shadowCasterIndex = shadowCandidates[resolveProductionShadowCasterIndex(shadowCandidates.map(({ descriptor }) => descriptor))]?.index ?? -1;
  return authored.map(({ node, descriptor, part }, index) =>
    bindAuthoredLight(createProductionRuntimeCollectedLight(descriptor, index === shadowCasterIndex), node, part, legacyLightAim(node, part))
  );
}

/**
 * GU47 E-B handoff (eint EB-4): collected lights for light nodes added at runtime (`app.nodes.add(lights.*)` on the
 * compiled path), built and bound like the mount's (`createProductionRuntimeCollectedLights`), so they render and their
 * handle (`setLight`, `setPosition`, `setVisible`) drives them. Never the fallback rig and never a shadow caster (the
 * mount selected the frame's casters). Ambient / hemisphere / probe nodes yield none: the environment path reads them
 * from the live snapshot. One entry per node that produced lights, keyed by the node object passed in.
 */
export function createRuntimeAddedCollectedLights(
  nodes: readonly AuraSceneNode[],
  flags?: { on(name: string): boolean },
  options?: ProductionRuntimeCollectedLightsOptions
): { readonly node: AuraLightNode; readonly lights: readonly CollectedLight[] }[] {
  const physical = flags !== undefined && flags.on("A3D_QR_COMPILER") && prd02LightingOn(flags);
  const added: { readonly node: AuraLightNode; readonly lights: readonly CollectedLight[] }[] = [];
  nodes.forEach((candidate, index) => {
    if (candidate.kind !== "light") return;
    const node = candidate as AuraLightNode;
    const lights = physical
      ? collectPrd02Lights({ nodes: [node] } as unknown as AuraSceneSnapshot).descriptors.map((descriptor) =>
        bindAuthoredLight(createProductionRuntimeCollectedLight(descriptor, false), node, 0, (position) => productionRuntimeLightDirection(node, position)))
      : createProductionRuntimeLightDescriptors(node, index, options).map((descriptor, part) =>
        bindAuthoredLight(createProductionRuntimeCollectedLight(descriptor, false), node, part, legacyLightAim(node, part)));
    if (lights.length > 0) added.push({ node, lights });
  });
  return added;
}

/** The legacy descriptor builder's aim rule per light (GU47 E-B re-aims a moved light the same way it was built). */
function legacyLightAim(node: AuraLightNode, part: number): (position: AuraVec3) => AuraVec3 {
  if (node.light === "spot") {
    if (!node.target && !node.lookAt && node.rotation) {
      return (position) => productionRuntimeLightDirection(node, position);
    }
    const target = node.target ?? node.lookAt ?? [0, 0.75, 0];
    return (position) => normalizedDirection(position, target);
  }
  if (node.light === "studio" && part > 0) {
    const target = node.lookAt ?? [0, 0.75, 0];
    return (position) => normalizedDirection(position, target);
  }
  return (position) => productionRuntimeLightDirection(node, position);
}

/**
 * GU47 E-B multi-caster selection (pure): the single N1 caster (`resolveProductionShadowCasterIndex`, so one-caster
 * scenes are unchanged) plus explicitly shadowed local (spot / point) lights until `localShadowLights` local casters
 * are selected, in shadow-priority, then intensity, then authored order. The single caster keeps its slot even on a
 * tier with no local slots (a scene whose only shadow request is one spot keeps that spot's shadow on Low). No second
 * directional and no unrequested light is added. Returns ascending light indices.
 */
const localShadowBudgetWarnings = new Set<string>();
/** One console warning per distinct over-budget set: shadowed lights past the budget still light the scene but cast no shadow. */
function warnLocalShadowBudgetOnce(names: readonly string[], budget: number, source: string): void {
  const message = `LOCAL_SHADOW_BUDGET_EXCEEDED: ${names.length} shadowed spot/point/rect light(s) exceed the local shadow budget of ${budget} set by ${source} and cast no shadow: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ", ..." : ""}. Raise it with shadows.atlas({ maxLocalLights }) or lighting.maxShadowedLights (at most ${MAX_LOCAL_SHADOW_LIGHTS}), or set shadow: false on the less important lights.`;
  if (localShadowBudgetWarnings.has(message)) return;
  localShadowBudgetWarnings.add(message);
  console.warn(message);
}

/**
 * Local-atlas shadow settings of a rect area light: a spot-style tile from the emitter centre along its normal with a
 * 120 degree field. Receivers run area-light PCSS against it (`shadows/AreaShadowPcss.ts` in the renderer): a blocker
 * search over the emitter projected from the receiver onto the tile's near plane, then a filter whose kernel is the
 * emitter scaled by the receiver-to-blocker distance, so contact shadows stay sharp and far ones widen with the panel.
 * `softness` here is only the fallback PCF radius for receivers without the PCSS program. A two-sided panel renders a
 * second tile facing the other way. Receivers more than 60 degrees off the emitter normal are outside the tile and stay lit.
 */
export function rectShadowSettings(light: CollectedLight): { readonly softness: number; readonly sharedTile: true } {
  const size = Math.max(light.width ?? 1, light.height ?? 1);
  return { softness: Math.max(1, Math.min(8, 2 + 3 * size)), sharedTile: true };
}

/** Caster selection plus the explicitly shadowed local lights that the budget left out (see `resolveProductionShadowCasterIndices`). */
export function resolveProductionShadowCasterSelection(
  descriptors: Parameters<typeof resolveProductionShadowCasterIndices>[0],
  localShadowLights: number
): { readonly indices: readonly number[]; readonly dropped: readonly number[] } {
  const indices = resolveProductionShadowCasterIndices(descriptors, localShadowLights);
  const kept = new Set(indices);
  const dropped = descriptors
    .map((descriptor, index) => ({ descriptor, index }))
    .filter(({ descriptor, index }) => !kept.has(index) && isLocalShadowKind(descriptor.kind) && descriptor.shadowRequested && descriptor.shadowDisabled !== true)
    .map(({ index }) => index);
  return { indices, dropped };
}

function isLocalShadowKind(kind: string): boolean {
  return kind === "spot" || kind === "point" || kind === "rect-area";
}

export function resolveProductionShadowCasterIndices(
  descriptors: readonly {
    readonly kind: string;
    readonly shadowPriority: number;
    readonly shadowRequested: boolean;
    readonly shadowDisabled?: boolean;
    readonly intensity: number;
  }[],
  localShadowLights: number
): readonly number[] {
  const primary = resolveProductionShadowCasterIndex(descriptors);
  if (primary < 0) return [];
  const isLocal = isLocalShadowKind;
  const slots = Math.max(0, Math.floor(Number.isFinite(localShadowLights) ? localShadowLights : 0)) - (isLocal(descriptors[primary]!.kind) ? 1 : 0);
  if (slots <= 0) return [primary];
  const extra = descriptors
    .map((descriptor, index) => ({ descriptor, index }))
    .filter(({ descriptor, index }) => index !== primary && isLocal(descriptor.kind) && descriptor.shadowRequested && descriptor.shadowDisabled !== true)
    .sort((a, b) => b.descriptor.shadowPriority - a.descriptor.shadowPriority || b.descriptor.intensity - a.descriptor.intensity || a.index - b.index)
    .slice(0, slots)
    .map(({ index }) => index);
  return [primary, ...extra].sort((a, b) => a - b);
}

/**
 * N1 caster selection (pure, unit-tested): an explicit `shadow: true`
 * request wins the single caster slot over unrequested lights; ties and
 * all-unrequested scenes keep the legacy priority-then-intensity order.
 */
export function resolveProductionShadowCasterIndex(
  descriptors: readonly {
    readonly shadowPriority: number;
    readonly shadowRequested: boolean;
    readonly shadowDisabled?: boolean;
    readonly intensity: number;
  }[]
): number {
  const explicitlyRequested = descriptors
    .map((descriptor, index) => ({ descriptor, index }))
    .filter(({ descriptor }) => descriptor.shadowRequested);
  // An authored false is scene-level opt-out when no light is explicitly
  // requested. Otherwise another unspecified light would silently take the
  // legacy caster slot and make `shadow: false` visually ineffective.
  if (explicitlyRequested.length === 0 && descriptors.some((descriptor) => descriptor.shadowDisabled === true)) {
    return -1;
  }
  const candidates = explicitlyRequested.length > 0
    ? explicitlyRequested
    : descriptors.map((descriptor, index) => ({ descriptor, index }));
  return candidates.reduce((selected, candidate) => {
    if (selected === undefined) return candidate;
    if (candidate.descriptor.shadowPriority !== selected.descriptor.shadowPriority) {
      return candidate.descriptor.shadowPriority > selected.descriptor.shadowPriority ? candidate : selected;
    }
    return candidate.descriptor.intensity > selected.descriptor.intensity ? candidate : selected;
  }, undefined as { readonly descriptor: typeof descriptors[number]; readonly index: number } | undefined)?.index ?? -1;
}

function createProductionRuntimeLightDescriptors(
  node: AuraLightNode,
  authoredIndex: number,
  options?: ProductionRuntimeCollectedLightsOptions
): readonly ProductionRuntimeLightDescriptor[] {
  const name = node.name?.trim() || `aura-authored-${node.light}-${authoredIndex + 1}`;
  const color = colorToLinearRgb(node.color ?? "#ffffff");
  const intensity = nonNegativeFinite(node.intensity);
  const position = productionRuntimeLightPosition(node);
  const direction = productionRuntimeLightDirection(node, position);

  if (node.light === "ambient") {
    // CollectedLight intentionally represents direct lights only. Ambient light remains
    // environment-lighting intent and does not masquerade as a directional light.
    return [];
  }
  if (node.light === "probe" || (node.light === "hemisphere" && options?.hemisphereAsEnvironment === true)) {
    // threejs-parity AD-16: LightProbe is non-punctual irradiance — it rides
    // the hemisphere channel (collectPrd02Lights), not a direct descriptor.
    // A hemisphere light is the same kind of light (see hemisphereAsEnvironment).
    return [];
  }
  if (node.light === "directional") {
    return [{
      kind: "directional",
      name,
      color,
      intensity,
      position,
      direction,
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      shadowPriority: 3,
      shadowRequested: node.shadow === true,
      shadowDisabled: node.shadow === false,
      authoredLight: node.light
    }];
  }
  if (node.light === "point") {
    return [{
      kind: "point",
      name,
      color,
      intensity,
      position,
      direction,
      range: 10 * productionRuntimeLightMaxScale(node.scale),
      spotAngle: 0,
      penumbra: 0,
      shadowPriority: 1,
      shadowRequested: false,
      authoredLight: node.light
    }];
  }
  if (node.light === "studio") {
    return createProductionRuntimeStudioLightDescriptors(node, name, color, intensity, position);
  }
  if (node.light === "spot") {
    // N1 (muse3jsparity-PRD): authored spot with an explicit cone. The aim
    // target wins over lookAt; the direction feeds the B1 spot shadow path
    // and the A5 volumetric dominant-light selection.
    return [{
      kind: "spot",
      name,
      color,
      intensity,
      position,
      direction: legacyLightAim(node, 0)(position),
      range: Math.max(1, node.distance ?? 12),
      spotAngle: clampNumber(node.angle ?? Math.PI / 6, 0.08, Math.PI / 2 - 0.01),
      penumbra: clampNumber(node.penumbra ?? 0.4, 0, 1),
      shadowPriority: 2,
      shadowRequested: node.shadow === true,
      shadowDisabled: node.shadow === false,
      authoredLight: node.light
    }];
  }

  const width = positiveFinite(node.width, node.light === "softbox" ? 2.4 : 2.2)
    * productionRuntimeLightAxisScale(node.scale, 0);
  const height = positiveFinite(node.height, node.light === "softbox" ? 1.6 : 1.2)
    * productionRuntimeLightAxisScale(node.scale, 1);
  const target = node.target ?? node.lookAt ?? [0, 0.75, 0];
  const targetDistance = Math.max(0.001, Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]));
  const halfDiagonal = Math.hypot(width, height) / 2;
  return [{
    kind: "spot",
    name: `${name}-${node.light}-spot-proxy`,
    color,
    intensity,
    position,
    direction,
    range: Math.max(1, targetDistance + halfDiagonal * 2),
    spotAngle: clampNumber(Math.atan2(halfDiagonal, targetDistance), 0.08, Math.PI / 2 - 0.01),
    penumbra: node.light === "softbox" ? 0.78 : 0.42,
    shadowPriority: 2,
    shadowRequested: false,
    authoredLight: node.light,
    authoredWidth: width,
    authoredHeight: height,
    ...((node.light === "rect" || node.light === "softbox") && authoredRectTwoSided(node) ? { twoSided: true } : {})
  }];
}

function productionRuntimeLightPosition(node: AuraLightNode): AuraVec3 {
  const fallback: AuraVec3 =
    node.light === "directional" ? [3, 4, 3]
      : node.light === "point" ? [2, 2.5, 1.5]
        : node.light === "studio" ? [0, 3, 4]
          : node.light === "softbox" ? [-2.2, 2.4, 2.2]
            : node.light === "rect" ? [0, 2.6, 1.8]
              : [0, 0, 0];
  const position = node.position ?? fallback;
  return position.map((component, index) => Number.isFinite(component) ? component : fallback[index]) as unknown as AuraVec3;
}

export function productionRuntimeLightDirection(node: AuraLightNode, position: AuraVec3): AuraVec3 {
  // Explicit targets define the forward axis for punctual and area lights.
  // Keep the existing lookAt/rotation order when no target was authored.
  if ((node.light === "directional" || node.light === "point" || node.light === "spot" ||
       node.light === "rect" || node.light === "softbox") && node.target) {
    return normalizedDirection(position, node.target);
  }
  if (node.lookAt) {
    const direction = normalizedDirection(position, node.lookAt);
    if (length3(direction) > 0) return direction;
  }
  if (node.rotation) {
    const matrix = rotationXYZ(node.rotation);
    return normalize3([-matrix[8]!, -matrix[9]!, -matrix[10]!]);
  }
  if (length3(position) > 0.000001) return normalize3([-position[0], -position[1], -position[2]]);
  return [0, -1, 0];
}

export function quaternionFromForwardDirection(direction: AuraVec3): readonly [number, number, number, number] {
  const target = normalize3(direction);
  const dot = clampNumber(-target[2], -1, 1);
  if (dot > 0.999999) return [0, 0, 0, 1];
  if (dot < -0.999999) return [0, 1, 0, 0];
  const quaternion: readonly [number, number, number, number] = [target[1], -target[0], 0, 1 + dot];
  const length = Math.hypot(...quaternion) || 1;
  return [
    quaternion[0] / length,
    quaternion[1] / length,
    quaternion[2] / length,
    quaternion[3] / length
  ];
}

export function normalizedDirection(from: AuraVec3, to: AuraVec3): AuraVec3 {
  const direction: AuraVec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  return length3(direction) > 0.000001 ? normalize3(direction) : [0, -1, 0];
}

function length3(value: AuraVec3): number {
  return Math.hypot(value[0], value[1], value[2]);
}

function productionRuntimeLightMaxScale(scale: number | AuraVec3 | undefined): number {
  return Math.max(
    productionRuntimeLightAxisScale(scale, 0),
    productionRuntimeLightAxisScale(scale, 1),
    productionRuntimeLightAxisScale(scale, 2)
  );
}

function productionRuntimeLightAxisScale(scale: number | AuraVec3 | undefined, axis: 0 | 1 | 2): number {
  const value = typeof scale === "number" ? scale : scale?.[axis] ?? 1;
  return positiveFinite(Math.abs(value), 1);
}

export function nonNegativeFinite(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function positiveFinite(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}

export function productionRenderErrorMessage(error: unknown): string {
  return formatDiagnosticError(error);
}
