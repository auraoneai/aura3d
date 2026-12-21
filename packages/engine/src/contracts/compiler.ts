/**
 * C-36 — SceneCompiler extension points (CONTRACTS.md). Provider: PRD 15.
 * Seam: `agent-api/compiler/` and `agent-api/nodes/` (PR 0b). Flag: A3D_QR_COMPILER,
 * sub-flag A3D_QR_STRICT.
 */

import type { PrdId, QrFlagName, QrFlags } from "@aura3d/rendering/contracts";
import { defineContractSlot, type ContractSlot } from "@aura3d/rendering/contracts";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { AuraSceneSnapshot } from "../agent-api/nodes/types.js";
import type { AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry } from "../agent-api/nodes/types/runtime.js";
import { resolveQrFlags } from "./flags.js";

export type AuraDegradationCode = "renderer-mount-failed" | "texture-upgrade-failed" | "sdf-text-fallback" | "pose-apply-failed" | "clip-apply-failed" | "morph-apply-failed" | "foot-planting-failed" | "extension-lobe-pending" | "capability-degraded" | "option-ignored";
export interface AuraDegradation { readonly code: AuraDegradationCode; readonly nodeId?: string; readonly message: string; readonly cause?: unknown; readonly frame: number; readonly ownerPrd?: number; }
export type AuraCompiledFeature = "lights.directional" | "lights.point" | "lights.spot" | "lights.ambient" | "lights.hemisphere" | "environment.ibl" | "environment.background" | "shadows.directional" | "shadows.csm" | "shadows.spot" | "shadows.point" | "fog" | "post.bloom" | "post.ao" | "post.ssr" | "post.dof" | "post.taa" | "post.smaa" | "post.fxaa" | "post.colorGrade" | "instancing" | "skinning" | "morph" | "text.sdf" | "particles" | "water" | "sky.dayNight" | "weather" | `${"world" | "vfx" | "look"}.${string}`;
export interface SceneCompileContext { readonly renderer: unknown /* Renderer */; readonly assets: unknown /* AuraAssetResolver */; readonly quality: unknown /* AuraQualityTierSettings */ & { readonly tier: AuraQualityTier }; readonly strict: boolean; readonly flags: QrFlags; degrade(d: Omit<AuraDegradation, "frame">): void; }
export interface CompiledActor { readonly nodeId: string; dispose(): void; }
export interface CompiledScene { readonly snapshotVersion: number; readonly source: unknown /* RenderSource */; readonly actors: readonly CompiledActor[]; readonly features: ReadonlySet<AuraCompiledFeature>; readonly degradations: readonly AuraDegradation[]; dispose(): void; }
export interface NodeHandler<N extends { readonly kind: string }> {
  readonly kind: N["kind"]; readonly owner: PrdId; readonly flag?: QrFlagName;
  compile(node: N, ctx: SceneCompileContext, out: RenderSourceContributions): void | Promise<void>;
  update?(node: N, handle: AuraRuntimeNodeHandle | undefined, ctx: SceneCompileContext, out: RenderSourceContributions, timeSeconds: number): void;
  dispose?(node: N): void;
}
export interface RenderSourceContributions { addItems(items: readonly unknown[] /* RenderItem */): void; addLights(lights: readonly unknown[] /* CollectedLight */): void; set<K extends string>(field: K, value: unknown): void; feature(f: AuraCompiledFeature): void; }
/** Node kinds: open registry via declaration merging (PR 0a declares every kind in the catalog). */
export interface AuraNodeKindMap { model: unknown; primitive: unknown; group: unknown; light: unknown; effect: unknown; interaction: unknown; label: unknown; environment: unknown;  // existing (index.ts:1474-1482)
  sky: unknown; look: unknown; probe: unknown; biome: unknown; "time-of-day": unknown; wind: unknown; terrain: unknown; water: unknown; scatter: unknown; grass: unknown;
  // threejs-parity (docs/workflows/threejs-parity-gaps.md §5.0): declared so a
  // lane's registerNodeHandler can win; the default handlers fail closed with
  // "parity-not-implemented" until the lane's real handler lands.
  line: unknown; points: unknown; sprite: unknown; batched: unknown;
  // AD-15 (P2): lens flare — compiled per frame by `compiler/lensFlare.ts` (camera-dependent).
  lensflare: unknown; "gaussian-splat": unknown; "scalar-volume": unknown;
  // 6.4.2: declarative world, urban, weather, and PCG builders (`compiler/v64WorldHandlers.ts`).
  "living-flock": unknown; "living-fireflies": unknown; "living-leaves": unknown; "living-understory": unknown; "living-crowd": unknown;
  flowerMeadow: unknown; "neon-sign": unknown; branchingLightning: unknown; snowCover: unknown; aeolianSurface: unknown;
  "pcg-biome-graph": unknown; pcg: unknown;
  // Kinds added after 6.4 are optional members, so code that spells out the whole map keeps compiling.
  // `world.clouds(...)`: raymarched cloud layer drawn by the prd07 sky pass (`compiler/sky.ts`).
  "world-clouds"?: unknown;
  // World systems with per-frame GPU state (`compiler/worldSystemHandlers.ts`, lazily loaded).
  "interactive-grass"?: unknown; "living-tree"?: unknown; "living-foliage-rustle"?: unknown; "aura-world-terrain-dem"?: unknown;
  // Runtime-updated world fields and weather volumes (`compiler/worldFieldHandlers.ts`, lazily loaded).
  paintSurface?: unknown; groundTrail?: unknown; tireTrails?: unknown; volumetricTornado?: unknown; occludedRain?: unknown; }

export interface AnyNodeHandler {
  readonly kind: string;
  readonly owner: PrdId;
  readonly flag?: QrFlagName;
  compile(node: { readonly kind: string }, ctx: SceneCompileContext, out: RenderSourceContributions): void | Promise<void>;
  update?(node: { readonly kind: string }, handle: AuraRuntimeNodeHandle | undefined, ctx: SceneCompileContext, out: RenderSourceContributions, timeSeconds: number): void;
  dispose?(node: { readonly kind: string }): void;
}

const nodeHandlers = new Map<string, AnyNodeHandler>();

export function registerNodeHandler<K extends keyof AuraNodeKindMap>(handler: NodeHandler<{ readonly kind: K & string }>): () => void {   // duplicate kind throws unless flag differs and only one is active
  const kind = String(handler.kind);
  const existing = nodeHandlers.get(kind);
  if (existing && existing.flag === handler.flag) {
    throw new Error(`NODE_HANDLER_DUPLICATE:${kind}`);
  }
  nodeHandlers.set(kind, handler as AnyNodeHandler);
  return () => {
    if (nodeHandlers.get(kind) === handler) nodeHandlers.delete(kind);
  };
}

export function nodeHandlerFor(kind: string): AnyNodeHandler | undefined {
  return nodeHandlers.get(kind);
}

export function nodeHandlersAll(): readonly AnyNodeHandler[] {
  return [...nodeHandlers.values()];
}

/**
 * Option fields a builder accepts that no runtime code path reads yet. Lane records in
 * `agent-api/compiler/diagnosticOnly.prdNN.ts` merge into this table when their lane barrel loads.
 *
 * The PR 0a seeds that used to live here (`transform.rotationOrder`/`quaternion`, `light.power`,
 * `material.doubleSided`, `model.materialOverrides`, `model.variant`, `animation.fallback`/`layer`/`blendMode`/
 * `additiveReference`/`mask`/`weight`/`restPoseReset`) are all consumed and were removed.
 * `tests/unit/contracts/diagnostic-only-drift.test.ts` cross-checks every entry of this table and of every lane
 * record against the code: an entry whose consumer exists, or an entry with no recorded proof that it is unread,
 * fails the test.
 */
export const DIAGNOSTIC_ONLY_FIELDS: Readonly<Record<string, { readonly reason: string; readonly ownerPrd: number }>> = {};

export interface OptionCoverageRow {
  readonly builder: string;
  readonly field: string;
  readonly probeValueA: unknown;
  readonly probeValueB: unknown;
  readonly ownerPrd: number;
  readonly beforeOptions?: readonly string[];
  /** Evidence level: runtime names a consumer, compile-only verifies lowering. */
  readonly disposition?: "runtime" | "compile-only" | "unsupported" | "unverified";
  /** Named consumer or observable effect, when known. */
  readonly observation?: string;
  /** Actionable error for unsupported fields, or missing evidence for unverified fields. */
  readonly reason?: string;
}

const optionCoverage = new Map<string, OptionCoverageRow>();

export function registerOptionCoverage(rows: readonly OptionCoverageRow[]): void {
  for (const row of rows) {
    optionCoverage.set(`${row.builder}.${row.field}`, row);
  }
}

export function optionCoverageRows(): readonly OptionCoverageRow[] {
  return [...optionCoverage.values()];
}

export interface CompilerImpl {
  compile(snapshot: AuraSceneSnapshot, ctx: SceneCompileContext): Promise<CompiledScene>;
  update(compiled: CompiledScene, snapshot: AuraSceneSnapshot, runtime: AuraRuntimeNodeRegistry, timeSeconds: number): unknown;
}

const stubCompiledScene = (): CompiledScene => ({
  snapshotVersion: 0,
  source: null,
  actors: [],
  features: new Set<AuraCompiledFeature>(),
  degradations: [{ code: "capability-degraded", message: "compiler stub: no impl bound", frame: 0 }],
  dispose(): void { /* noop */ }
});

const stubCompilerImpl: CompilerImpl = {
  compile: async () => stubCompiledScene(),
  update: (compiled) => compiled.source
};

/**
 * C-36 slot (PRD-15 T3.11): `packages/engine/src/lanes/prd15.ts` calls
 * `compilerSlot.provide(real)` once; `compileScene` selects real iff
 * `ctx.flags.on("A3D_QR_COMPILER")`, else the stub. `updateCompiledScene`
 * routes to the real impl once provided — the real impl no-ops on compiled
 * scenes it did not produce, so flag-off mounts keep stub semantics.
 */
export const compilerSlot: ContractSlot<CompilerImpl> = defineContractSlot(
  "C-36", "prd15", "A3D_QR_COMPILER", stubCompilerImpl
);

let compileSceneImpl: ((snapshot: AuraSceneSnapshot, ctx: SceneCompileContext) => Promise<CompiledScene>) | null = null;

/** PR 0b seam: `agent-api/compiler/` binds the moved createProductionRuntime* path. */
export function setCompilerImpl(
  compile: (snapshot: AuraSceneSnapshot, ctx: SceneCompileContext) => Promise<CompiledScene>,
  update: (compiled: CompiledScene, snapshot: AuraSceneSnapshot, runtime: AuraRuntimeNodeRegistry, timeSeconds: number) => unknown
): void {
  compileSceneImpl = compile;
  void update; // superseded by compilerSlot; retained for export-surface parity
}

let coreLanesLoading: Promise<unknown> | null = null;

/**
 * Bind the core lanes (`lanes/core.ts`: the real C-36 compiler plus the
 * lighting, post, camera and output lanes every mount needs) on first use.
 * `createAuraApp` loads the same module before it mounts; a direct
 * `compileScene` caller (tests, tools, headless consumers of the public
 * `compileScene` export) has no app, so without this the call resolved to the
 * flag-off compiler's empty scene even with `A3D_QR_COMPILER` on. Loaded with
 * `import()` so the minimal boot path never pulls the compiler graph eagerly.
 */
function ensureCoreLanes(): Promise<unknown> {
  coreLanesLoading ??= import("../lanes/core.js").catch((error: unknown) => {
    coreLanesLoading = null;
    throw error;
  });
  return coreLanesLoading;
}

/**
 * Compile a scene snapshot into a `CompiledScene`. With `A3D_QR_COMPILER` on
 * (the production default) this loads the core lanes on first use and runs
 * the real compiler; with it off it returns the contract's flag-off scene: no
 * render source and one `capability-degraded` degradation naming the cause.
 */
export async function compileScene(snapshot: AuraSceneSnapshot, ctx: SceneCompileContext): Promise<CompiledScene> {
  const flags = ctx?.flags ?? resolveQrFlags({});
  // Not keyed on `compilerSlot.provided`: importing `agent-api/compiler/compileScene.ts`
  // directly provides the slot without the lighting/environment lanes the
  // real compiler consumes (C-09 sources, probe factory), which produced a
  // scene with no environment probe.
  if (flags.on("A3D_QR_COMPILER") && Array.isArray(snapshot?.nodes)) await ensureCoreLanes();
  const impl = compilerSlot.get(flags);
  if (impl !== stubCompilerImpl && Array.isArray(snapshot?.nodes)) return impl.compile(snapshot, ctx);
  if (compileSceneImpl && Array.isArray(snapshot?.nodes)) return compileSceneImpl(snapshot, ctx);
  return stubCompilerImpl.compile(snapshot, ctx);
}

export function updateCompiledScene(compiled: CompiledScene, snapshot: AuraSceneSnapshot, runtime: AuraRuntimeNodeRegistry, timeSeconds: number, flags?: QrFlags): unknown /* RenderSource */ {
  if (compilerSlot.provided) {
    // T0-28: the mounting app's flags select the impl (the same flags that
    // picked it in compileScene); `all` stays the fallback for app-less callers.
    const impl = compilerSlot.get(flags ?? resolveQrFlags({ options: "all" }));
    return impl.update(compiled, snapshot, runtime, timeSeconds);
  }
  return compiled.source;
}

/**
 * The mounted state a real C-36 compiled scene carries (agent-api/compiler/compileScene.ts).
 * Declared here so the renderer and the runtime-node registry can consume it without
 * importing the impl — importing the impl would close an agent-api import cycle.
 */
export interface RuntimeCompiledSceneInternals {
  source: unknown /* RenderSource */ | null;
  lastInput: unknown /* ProductionRendererInput */ | null;
  actorEntries: readonly unknown[];
  primitiveEntries: readonly unknown[];
  /** Successfully acquired splat assets, including runtime additions. */
  readonly loadedSplatAssetIds?: readonly string[];
  /** Per acquired splat cloud: GPU (`gpuSort: true`) or CPU sort, with any fallback reason. */
  readonly splatSortStatus?: readonly { readonly assetId: string; readonly status: import("@aura3d/rendering").GaussianSplatGpuSortStatus }[];
  /** Successfully acquired scalar volumes, including runtime additions. */
  readonly loadedScalarVolumeAssetIds?: readonly string[];
  readonly hasOwnedScalarVolumes?: boolean;
  whenVolumeDisposalsSettled?(): Promise<void>;
  liveNodes: readonly import("../agent-api/nodes/types.js").AuraSceneNode[];
  addSubtree(node: import("../agent-api/nodes/types.js").AuraSceneNode, parentId?: string): void;
  removeSubtree(runtimeId: string): boolean;
  dispose(): void;
}

const runtimeCompiledInternals = new WeakMap<CompiledScene, RuntimeCompiledSceneInternals>();

/** Called by the real impl's constructor — self-binds its mounted internals. */
export function bindRuntimeCompiled(scene: CompiledScene, internals: RuntimeCompiledSceneInternals): void {
  runtimeCompiledInternals.set(scene, internals);
}

/** Runtime internals of a real-compiled scene, or null for stubs/foreign impls. */
export function asRuntimeCompiled(compiled: CompiledScene): RuntimeCompiledSceneInternals | null {
  return runtimeCompiledInternals.get(compiled) ?? null;
}
