// WP-3 minimal direct-path dispatcher + lazy full-core bootstrap (zero static physics/renderer edges).
import type {
  AuraApp,
  AuraAppTarget,
  AuraBackend,
  AuraColor,
  AuraCreateAppOptions,
  AuraDiagnostics,
  AuraFrameCallback,
  AuraLayerMask,
  AuraMaterialSpec,
  AuraSceneNode,
  AuraSceneSnapshot,
  AuraTransformSpec,
  AuraVec3
} from "../nodes/types.js";
import type {
  AuraReadinessOptions,
  AuraReadyOutcome,
  AuraRuntimeNodeHandle,
  AuraRuntimeNodeRegistry
} from "../nodes/types/runtime.js";
import type {
  AuraRuntimeNodeEffectAttachment,
  RuntimeNodeMorphTargetWeights
} from "../RuntimeNodeHandle.js";
import type { AuraSceneBuilder } from "../nodes/scene.js";
import type { GameInputController, GameInputOptions, GameInputReplayEvent, GameInputSnapshot } from "../GameRuntimeCore.js";
import type { PhysicsWorldAccess, PhysicsWorldConstructor } from "../physics/PhysicsWorldAccess.js";
import {
  createDirectWebGL2Kernel,
  isMinimalDirectWebGL2Scene,
  normalizeMinimalSnapshot
} from "./directWebGL2Kernel.js";

export { createDirectWebGL2Kernel, isMinimalDirectWebGL2Scene } from "./directWebGL2Kernel.js";
import { createLazyComputeSurface } from "./lazyComputeSurface.js";
import type { AuraComputeDeviceSource, AuraComputeSurface } from "../nodes/compute.js";
import { pendingAttachLocal } from "./pendingSceneGraph.js";
import { assertNoRemovedRendererSurface } from "../../contracts/runtimeError.js";
import { validateHdriNode } from "../nodes/assets.js";
import { bindAppAssetEventScope, createAppAssetEventScope, unbindAppAssetEventScope } from "../assetEvents.js";
import { bindMountedAuraApp, declarePendingAppFlags } from "./mountedApp.js";
import { hasPendingGameEffects } from "../vfx/pendingGameEffects.js";
import { bindAppLoading, createAppLoading, PREMOUNT_ASSET_CHANNEL, type PremountAssetChannel } from "../loading/appLoading.js";
import { composeWorldMatrixWithLookAt, decomposeMatrix, identityMat4Into, localMatrixOf, multiplyMat4Into } from "../sceneGraphCore.js";
import type { AuraEulerOrder, AuraQuat } from "../../contracts/sceneGraph.js";

const DEFAULT_PHYSICS_ACCESS_KEY = Symbol.for("aura3d.physics.defaultAccess");
/** Same key as GameEvidence's GAME_RUNTIME_EVIDENCE_COLLECTOR_KEY; read lazily so this file keeps no edge to it. */
const GAME_RUNTIME_EVIDENCE_COLLECTOR_KEY = Symbol.for("aura3d.game.collectRuntimeEvidence");
const gPhys = (): PhysicsWorldAccess | undefined =>
  (globalThis as Record<symbol, PhysicsWorldAccess | undefined>)[DEFAULT_PHYSICS_ACCESS_KEY];

/** Register a custom/synchronous physics world access hook without adding a static import edge to `createAuraApp`. */
export function registerDefaultPhysicsWorldAccess(access: PhysicsWorldAccess): void {
  (globalThis as Record<symbol, PhysicsWorldAccess | undefined>)[DEFAULT_PHYSICS_ACCESS_KEY] = access;
}

function createOnDemandPhysicsAccess(): PhysicsWorldAccess {
  let loaded: PhysicsWorldAccess | undefined;
  let pending: Promise<void> | undefined;
  return {
    loadMode: "on-demand",
    preload(): Promise<void> {
      const registered = gPhys();
      if (registered) return (loaded = registered).preload();
      if (loaded) return loaded.preload();
      if (!pending) {
        pending = import("../../public/legacy-physics-access.js").then(async (mod) => {
          loaded = mod.legacyPhysicsWorldAccess;
          await loaded.preload();
        });
        void pending.catch(() => { pending = undefined; });
      }
      return pending;
    },
    requireReady(): PhysicsWorldConstructor {
      const active = gPhys() ?? loaded;
      if (active) return active.requireReady();
      throw new Error("Physics is not preloaded. Await preloadPhysics() before constructing a physics world.");
    }
  };
}

function sceneDeclaresPhysicsNodes(nodes: readonly AuraSceneNode[]): boolean {
  for (const raw of nodes) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.kind === "group") {
      if (Array.isArray(raw.children) && sceneDeclaresPhysicsNodes(raw.children)) return true;
      continue;
    }
    if ((raw.kind === "primitive" || raw.kind === "model") && (raw as { readonly physics?: unknown }).physics !== undefined) {
      return true;
    }
  }
  return false;
}

/**
 * True when `qualityRebuild.flags` explicitly turns the VFX lane on (`["vfx"]`, `"vfx,..."`, `"all"`,
 * `{ A3D_QR_VFX: true }`): the caller asked for the effects system, scene content or not.
 */
function effectsLaneRequested(options: AuraCreateAppOptions): boolean {
  const flags = (options as { readonly qualityRebuild?: { readonly flags?: unknown } }).qualityRebuild?.flags;
  const tokenOn = (token: string): boolean => {
    const t = token.trim();
    return t === "all" || t === "vfx" || t.startsWith("vfx.");
  };
  if (typeof flags === "string") return flags.split(",").some(tokenOn);
  if (Array.isArray(flags)) return flags.some((token) => typeof token === "string" && tokenOn(token));
  if (flags && typeof flags === "object") {
    const value = (flags as Record<string, unknown>).A3D_QR_VFX;
    return value === true || value === "on" || value === "1" || value === 1;
  }
  return false;
}

type FullCoreModule = typeof import("./createAuraAppCore.js");

let cachedCoreModule: FullCoreModule | undefined;
let cachedLanesLoaded = false;
let cachedPhysicsAccess: PhysicsWorldAccess | undefined;

async function loadFullRuntime(
  needsPhysics: boolean,
  explicitPhysicsAccess?: PhysicsWorldAccess
): Promise<{ readonly core: FullCoreModule; readonly physicsAccess: PhysicsWorldAccess }> {
  const registered = explicitPhysicsAccess ?? gPhys();
  const tasks: [Promise<unknown>, Promise<FullCoreModule>, Promise<PhysicsWorldAccess>] = [
    cachedLanesLoaded ? Promise.resolve() : import("../../lanes/core.js").then(() => { cachedLanesLoaded = true; }),
    cachedCoreModule ? Promise.resolve(cachedCoreModule) : import("./createAuraAppCore.js").then((m) => { cachedCoreModule = m; return m; }),
    registered
      ? Promise.resolve(registered)
      : needsPhysics
        ? (cachedPhysicsAccess
            ? Promise.resolve(cachedPhysicsAccess)
            : import("../../public/legacy-physics-access.js").then((m) => {
                cachedPhysicsAccess = m.legacyPhysicsWorldAccess;
                return cachedPhysicsAccess;
              }))
        : Promise.resolve(createOnDemandPhysicsAccess())
  ];
  const [, core, physicsAccess] = await Promise.all(tasks);
  return { core, physicsAccess };
}

interface PendingNodeEntry {
  readonly id: string;
  readonly kind: AuraSceneNode["kind"];
  readonly name?: string;
  readonly tags: readonly string[];
  position: [number, number, number];
  pivot: [number, number, number];
  rotation: [number, number, number];
  scale: number | [number, number, number];
  visible: boolean;
  version: number;
  dirtyTransform: boolean;
  pendingInstances?: { readonly transforms: AuraTransformSpec[]; readonly colors?: AuraColor[] };
  pendingInstanceMatrices?: { readonly matrices: Float32Array; readonly count: number; readonly rgba?: Float32Array };
  morphTargets: Record<string, number>;
  effectsList: AuraRuntimeNodeEffectAttachment[];
  renderOrder: number;
  frustumCulled: boolean;
  /** Layer mask (three.js Layers; default channel 0). Applied to the live handle when the app mounts. */
  layers: number;
  userData: Record<string, unknown>;
  readonly queuedCalls: Array<(target: AuraRuntimeNodeHandle) => void>;
  /**
   * Authored quaternion / Euler order (of `rotation`, default "ZYX") / lookAt: the local matrix reads them exactly as
   * the mounted registry does. A pre-mount `attach` folds the quaternion and lookAt into `rotation`.
   */
  quaternion?: AuraQuat;
  readonly rotationOrder?: AuraEulerOrder;
  lookAt?: AuraVec3;
  /**
   * Nearest ancestor that carries a runtime id (its pending transform is live), when any: the scene's own nesting, or
   * the node a pre-mount `attach` put this one under (replayed onto the live handles at mount).
   */
  parent?: PendingNodeEntry;
  /** Product of the static local matrices of the id-less groups between `parent` (or the scene root) and this node. */
  between?: Float32Array;
  /** True when no group encloses the node (the mounted registry's own-lookAt rule applies only then). */
  topLevel: boolean;
  /** Pending entries whose `parent` is this one, in scene order (pre-mount `traverse`). */
  readonly children: PendingNodeEntry[];
}

/** Local matrix of a pending node from its current pre-mount fields (`localMatrixOf`, the registry's composition). */
function pendingLocalMatrix(entry: PendingNodeEntry, out: Float32Array): Float32Array {
  const spec: AuraTransformSpec & { readonly pivot?: AuraVec3; readonly lookAt?: AuraVec3 } = {
    position: entry.position,
    rotation: entry.rotation,
    scale: entry.scale,
    pivot: entry.pivot,
    ...(entry.quaternion ? { quaternion: entry.quaternion } : {}),
    ...(entry.rotationOrder ? { rotationOrder: entry.rotationOrder } : {}),
    ...(entry.lookAt ? { lookAt: entry.lookAt } : {})
  } as AuraTransformSpec;
  // An unparented model/primitive's own lookAt rotates it in place (runtimeNodes `parityL7WorldMatrix`).
  if (entry.topLevel && entry.lookAt && (entry.kind === "model" || entry.kind === "primitive")) return composeWorldMatrixWithLookAt(null, spec, out);
  return localMatrixOf(spec, out);
}

/**
 * Pre-mount world matrix of a pending node: parent world x id-less group locals x own local, the same composition the
 * mounted registry runs (`parityL7WorldMatrix`), so `getWorldPosition()` and friends answer identically before and after mount.
 */
function pendingWorldMatrix(entry: PendingNodeEntry, out: Float32Array): Float32Array {
  const local = pendingLocalMatrix(entry, new Float32Array(16));
  const parent = entry.parent ? pendingWorldMatrix(entry.parent, new Float32Array(16)) : identityMat4Into(new Float32Array(16));
  if (entry.between) { const p = new Float32Array(16); multiplyMat4Into(p, parent, entry.between); parent.set(p); }
  multiplyMat4Into(out, parent, local);
  return out;
}

function invertMat4(m: Float32Array): Float32Array {
  const out = new Float32Array(16);
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!, a03 = m[3]!, a10 = m[4]!, a11 = m[5]!, a12 = m[6]!, a13 = m[7]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!, a23 = m[11]!, a30 = m[12]!, a31 = m[13]!, a32 = m[14]!, a33 = m[15]!;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return out;
  const d = 1 / det;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * d; out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * d;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * d; out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * d;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * d; out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * d;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * d; out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * d;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * d; out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * d;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * d; out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * d;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * d; out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * d;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * d; out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * d;
  return out;
}

function transformPoint(m: Float32Array, v: readonly number[]): AuraVec3 {
  return [
    m[0]! * v[0]! + m[4]! * v[1]! + m[8]! * v[2]! + m[12]!,
    m[1]! * v[0]! + m[5]! * v[1]! + m[9]! * v[2]! + m[13]!,
    m[2]! * v[0]! + m[6]! * v[1]! + m[10]! * v[2]! + m[14]!
  ];
}

function normalizeScaleValue(value: number | AuraVec3 | undefined): number | [number, number, number] {
  if (typeof value === "number") return value;
  if (Array.isArray(value)) return [value[0], value[1], value[2]];
  return 1;
}

function createPendingNodeEntry(node: AuraSceneNode & {
  readonly runtime?: { readonly id?: string; readonly tags?: readonly string[] };
  readonly name?: string;
  readonly position?: AuraVec3;
  readonly pivot?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
  readonly renderOrder?: number;
  readonly frustumCulled?: boolean;
  readonly layers?: number;
  readonly userData?: Record<string, unknown>;
  readonly quaternion?: AuraQuat;
  readonly rotationOrder?: AuraEulerOrder;
  readonly lookAt?: AuraVec3;
}, link: { readonly parent?: PendingNodeEntry; readonly between?: Float32Array; readonly topLevel: boolean } = { topLevel: true }): PendingNodeEntry {
  const vec = (v?: AuraVec3): [number, number, number] => (v ? [v[0], v[1], v[2]] : [0, 0, 0]);
  return {
    id: node.runtime!.id!,
    kind: node.kind,
    name: node.name,
    tags: node.runtime?.tags ? [...node.runtime.tags] : [],
    position: vec(node.position),
    pivot: vec(node.pivot),
    rotation: vec(node.rotation),
    scale: normalizeScaleValue(node.scale),
    visible: true,
    version: 0,
    dirtyTransform: false,
    morphTargets: {},
    effectsList: [],
    renderOrder: node.renderOrder ?? 0,
    frustumCulled: node.frustumCulled ?? true,
    layers: typeof node.layers === "number" ? node.layers >>> 0 : 1,
    userData: node.userData ? { ...node.userData } : {},
    queuedCalls: [],
    ...(node.quaternion ? { quaternion: [node.quaternion[0], node.quaternion[1], node.quaternion[2], node.quaternion[3]] as AuraQuat } : {}),
    ...(node.rotationOrder ? { rotationOrder: node.rotationOrder } : {}),
    ...(Array.isArray(node.lookAt) && node.lookAt.length === 3 ? { lookAt: [node.lookAt[0], node.lookAt[1], node.lookAt[2]] as AuraVec3 } : {}),
    ...(link.parent ? { parent: link.parent } : {}),
    ...(link.between ? { between: link.between } : {}),
    topLevel: link.topLevel,
    children: []
  };
}

/**
 * Index every node with a runtime id, linking each to its nearest id-carrying ancestor and to the static matrix of the
 * id-less groups in between, so pre-mount world queries compose parents like the mounted registry (which gives every
 * group a handle).
 */
function collectPendingRuntimeNodes(
  nodes: readonly AuraSceneNode[],
  out: Map<string, PendingNodeEntry>,
  parent?: PendingNodeEntry,
  between?: Float32Array,
  topLevel = true
): void {
  for (const raw of nodes) {
    if (!raw || typeof raw !== "object") continue;
    const node = raw as AuraSceneNode & {
      readonly runtime?: { readonly id?: string; readonly tags?: readonly string[] };
      readonly name?: string;
      readonly position?: AuraVec3;
      readonly pivot?: AuraVec3;
      readonly rotation?: AuraVec3;
      readonly scale?: number | AuraVec3;
      readonly renderOrder?: number;
      readonly frustumCulled?: boolean;
      readonly layers?: number;
      readonly userData?: Record<string, unknown>;
    };
    let entry: PendingNodeEntry | undefined;
    if (node.runtime?.id) {
      entry = createPendingNodeEntry(node, { ...(parent ? { parent } : {}), ...(between ? { between } : {}), topLevel });
      out.set(node.runtime.id, entry);
      parent?.children.push(entry);
    }
    if (node.kind === "group" && Array.isArray(node.children)) {
      if (entry) collectPendingRuntimeNodes(node.children, out, entry, undefined, false);
      else {
        const local = localMatrixOf(node as AuraTransformSpec, new Float32Array(16));
        let next = local;
        if (between) { next = new Float32Array(16); multiplyMat4Into(next, between, local); }
        collectPendingRuntimeNodes(node.children, out, parent, next, false);
      }
    }
  }
}

function cloneArg<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneArg) as unknown as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = cloneArg(v);
    return out as T;
  }
  return value;
}

const S = (list: string): ReadonlySet<string> => new Set(list.split(" "));
const DEFERRED_HANDLE_EXTRA = S("play lookAt updateAttribute");
const DEFERRED_NAMESPACES = S("camera xr effects atmosphere lighting feel post output quality time world loading");
const DEFERRED_QUEUED_APP_EXTRA = S("resize cutCamera requestFrameCapture");
const DEFERRED_BOOL_APP_METHODS = S("deviceLost forceContextLoss forceContextRestore");
const DEFERRED_ASYNC_APP_METHODS = S("precompile capture exportScene lookSignature inspectFrame");
const NS_ASYNC = S("whenReady capture updateProbe rebakeIrradiance whenIdle isSupported enter exit");
const NS_HANDLE = S("addChain burst spawn decal play");
const INPUT_BOOL_METHODS = S("pressed held released buffered consume combo");
const INPUT_QUEUE_METHODS = S("press release setAction clearReplay");
const INPUT_FWD_METHODS = S("activeDevice prompt recordedDeviceState");
const isDeferredHandleMethod = (p: string): boolean => p.startsWith("set") || DEFERRED_HANDLE_EXTRA.has(p);
const isDeferredQueuedAppMethod = (p: string): boolean => p.startsWith("set") || DEFERRED_QUEUED_APP_EXTRA.has(p);
const isDeferredUnsubAppMethod = (p: string): boolean => p === "addPostPass" || (p.startsWith("on") && p !== "onFrame");
const isNsUnsub = (p: string): boolean => p === "subscribe" || p.startsWith("on") || p.startsWith("attach") || p.startsWith("add");
const noop = () => {};
const NS_STATIC: Record<string, unknown> = {
  "quality.tier": "high",
  "effects.liveCount": 0,
  "effects.presets": {},
  "camera.presented": () => ({ position: [0, 1.6, 5], target: [0, 1, 0], up: [0, 1, 0], roll: 0, fov: 50, near: 0.1, far: 1000 }),
  "atmosphere.state": () => ({ fog: null, sky: null, wetness: 0 }),
  "feel.evidence": () => ({ emitted: 0, executed: {} }),
  "world.raycast": () => [],
  "loading.itemsLoaded": 0,
  "loading.itemsTotal": 0,
  "loading.itemsFailed": 0,
  "loading.loading": false,
  "loading.items": () => [],
  "loading.snapshot": () => ({ loaded: 0, total: 0, pending: 0, failed: 0, active: false, progress: 1 }),
  "time.scale": 1,
  "time.hitStopRemaining": 0
};
const isBaseVirtual = (p: string): boolean =>
  DEFERRED_NAMESPACES.has(p) || isDeferredQueuedAppMethod(p) || isDeferredUnsubAppMethod(p)
  || DEFERRED_BOOL_APP_METHODS.has(p) || DEFERRED_ASYNC_APP_METHODS.has(p);

/**
 * Synchronous `AuraApp` facade that lazily imports `lanes/core.js` + `createAuraAppCore.js`
 * for non-minimal scenes while preserving synchronous pre-mount calls (`input`, `onFrame`,
 * `nodes`, `post`, `output`, `effects`, `camera`, `atmosphere`, `lighting`, `feel`, `quality`,
 * `xr`, `time`, `world`, `loading`, `pause`, `resume`, `dispose`).
 */
function mountDeferredCanvas(target: AuraAppTarget): { readonly canvas?: HTMLCanvasElement; readonly created?: HTMLCanvasElement } {
  const el = target && typeof document !== "undefined" ? (typeof target === "string" ? document.querySelector(target) : target) : null;
  if (!el || typeof HTMLElement === "undefined" || !(el instanceof HTMLElement)) return {};
  if (typeof HTMLCanvasElement !== "undefined" && el instanceof HTMLCanvasElement) return { canvas: el };
  const c = document.createElement("canvas");
  c.dataset.aura3dCanvas = "true";
  el.append(c);
  return { canvas: c, created: c };
}

function createDeferredFullAuraApp(
  target: AuraAppTarget,
  initialSnapshot: AuraSceneSnapshot,
  options: AuraCreateAppOptions,
  explicitPhysicsAccess?: PhysicsWorldAccess
): AuraApp {
  // The app's asset channel exists from the first call, as on the core app: `app.loading` answers and
  // `texture.load(url, { app })` joins it before the full runtime loads. A worker app owns its channel in the worker
  // runtime, so it keeps the queued `loading` namespace until it mounts. Invalid `loading` options throw here, as on the core.
  let assetChannel: PremountAssetChannel | undefined;
  if (options.worker === undefined) {
    const scope = createAppAssetEventScope({ onAssetProgress: options.onAssetProgress, onAssetError: options.onAssetError });
    try {
      const loading = createAppLoading(options.loading, scope.signal);
      bindAppLoading(scope, loading);
      assetChannel = { scope, loading };
    } catch (error) {
      scope.dispose();
      throw error;
    }
  }
  const { canvas: mountedCanvas, created: createdCanvas } = mountDeferredCanvas(target);
  const mountTarget: AuraAppTarget = mountedCanvas ?? target;
  let realApp: AuraApp | undefined;
  let disposed = false;
  let effectsRequested = false;
  let releasePendingFlags: () => void = () => {};
  let bootError: Error | undefined;
  let currentSceneInput: AuraSceneBuilder | AuraSceneSnapshot = options.scene;
  let currentSnapshot = initialSnapshot;
  let paused = options.autoStart === false;
  let pauseTouched = false;
  let frameCount = 0;
  let elapsedTime = 0;

  const pendingEntries = new Map<string, PendingNodeEntry>();
  const pendingHandles = new Map<string, AuraRuntimeNodeHandle>();
  const pendingNodeOps: Array<(mounted: AuraApp) => void> = [];
  const pendingAppCalls: Array<(mounted: AuraApp) => void> = [];
  const deferredInputDisposers = new Set<() => void>();
  const frameCallbacks = new Set<AuraFrameCallback>();
  const realUnsubs = new Map<AuraFrameCallback, () => void>();
  const nsCache = new Map<string, Record<string, unknown>>();

  const queueAppCall = (fn: (mounted: AuraApp) => void): void => {
    if (!disposed) { if (realApp) fn(realApp); else pendingAppCalls.push(fn); }
  };

  const queueUnsubCall = (attach: (mounted: AuraApp) => (() => void) | void): (() => void) => {
    let active = true;
    let realUnsub: (() => void) | undefined;
    const run = (mounted: AuraApp) => {
      if (!active || disposed) return;
      const u = attach(mounted);
      if (typeof u === "function") realUnsub = u;
    };
    if (realApp) run(realApp);
    else if (!disposed) pendingAppCalls.push(run);
    return () => { active = false; realUnsub?.(); realUnsub = undefined; };
  };

  const deferOverlay = (spec: unknown, targetKey?: "output") => {
    const recv = targetKey ? realApp?.output : realApp;
    if (recv?.setOutputOverlay) return recv.setOutputOverlay(spec as never);
    const copy = cloneArg(spec);
    queueAppCall((m) => { (targetKey ? m.output : m)?.setOutputOverlay?.(copy as never); });
    return { applied: true as const };
  };

  const callOn = (obj: unknown, method: string, args: unknown[]): unknown => {
    const fn = obj && typeof obj === "object" ? Reflect.get(obj, method) : undefined;
    return typeof fn === "function" ? (fn as (...a: unknown[]) => unknown).apply(obj, args) : undefined;
  };
  const boundProp = (obj: object, prop: PropertyKey): unknown => {
    const v = Reflect.get(obj, prop);
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(obj) : v;
  };

  const nsOf = (mounted: AuraApp | undefined, key: string): Record<string, unknown> | undefined =>
    mounted ? ((mounted as unknown as Record<string, unknown>)[key] as Record<string, unknown> | undefined) : undefined;

  const requireMounted = async (): Promise<AuraApp> => {
    const mounted = realApp ?? (await bootPromise);
    if (disposed) throw new Error("Aura3D app was disposed.");
    if (bootError) throw bootError;
    if (!mounted) throw new Error("Aura3D runtime failed to load.");
    return mounted;
  };

  const asyncForward = <T>(resolveTarget: (m: AuraApp) => unknown, method: string, fallback?: () => T) => async (...args: unknown[]): Promise<T> => {
    const mounted = realApp ?? (await bootPromise);
    if (bootError) throw bootError;
    const recv = mounted ? resolveTarget(mounted) : undefined;
    if (!recv || typeof Reflect.get(recv as object, method) !== "function") {
      if (fallback) return fallback();
      throw new Error(`Aura3D ${method} is unavailable.`);
    }
    return callOn(recv, method, args) as Promise<T>;
  };

  const makeDeferredHandleProxy = (createReal: (mounted: AuraApp) => Record<string, unknown> | undefined): Record<string, unknown> => {
    let realTarget: Record<string, unknown> | undefined;
    const queued: Array<(t: Record<string, unknown>) => void> = [];
    const bind = (mounted: AuraApp) => {
      if (disposed) return;
      realTarget = createReal(mounted);
      if (realTarget) for (const fn of queued.splice(0, queued.length)) fn(realTarget);
    };
    if (realApp) bind(realApp);
    else if (!disposed) pendingAppCalls.push(bind);
    return new Proxy({}, {
      get(_t, prop) {
        if (realTarget) return boundProp(realTarget, prop);
        if (typeof prop !== "string" || prop === "then") return undefined;
        return (...args: unknown[]) => realTarget ? callOn(realTarget, prop, args) : (queued.push((t) => { callOn(t, prop, args); }), undefined);
      }
    });
  };

  /** Pending attaches in call order: replayed onto the live handles at mount, before each entry's local transform. */
  const pendingAttachOrder: Array<readonly [parentId: string, childId: string]> = [];

  const makePendingHandle = (entry: PendingNodeEntry): AuraRuntimeNodeHandle => {
    const live = (): AuraRuntimeNodeHandle | undefined => realApp?.nodes.get(entry.id);
    const queue = (fn: (t: AuraRuntimeNodeHandle) => void): void => { entry.queuedCalls.push(fn); entry.version += 1; };
    const mut = (fn: (t: AuraRuntimeNodeHandle) => void, local?: () => void) => {
      const t = live();
      if (t) fn(t);
      else { local?.(); queue(fn); }
      return proxyHandle;
    };
    // Before mount the mask lives on the entry; each change queues the same write for the live handle.
    const validChannel = (channel: number): boolean => Number.isInteger(channel) && channel >= 0 && channel <= 31;
    const writeMask = (next: number): void => {
      const value = next >>> 0;
      mut((n) => { n.layers.mask = value; }, () => { entry.layers = value; entry.version += 1; });
    };
    const pendingLayers: AuraLayerMask = {
      get mask() { return entry.layers; },
      set mask(value: number) { writeMask(value); },
      set(channel: number) { if (validChannel(channel)) writeMask(1 << channel); },
      enable(channel: number) { if (validChannel(channel)) writeMask(entry.layers | (1 << channel)); },
      enableAll() { writeMask(0xffffffff); },
      disable(channel: number) { if (validChannel(channel)) writeMask(entry.layers & ~(1 << channel)); },
      disableAll() { writeMask(0); },
      toggle(channel: number) { if (validChannel(channel)) writeMask(entry.layers ^ (1 << channel)); },
      test(layers: AuraLayerMask | { mask: number }) { return (entry.layers & layers.mask) !== 0; },
      isEnabled(channel: number) { return validChannel(channel) && (entry.layers & (1 << channel)) !== 0; }
    };
    const setVec = (dst: [number, number, number], x: number, y: number, z: number): void => {
      dst[0] = x; dst[1] = y; dst[2] = z; entry.dirtyTransform = true; entry.version += 1;
    };
    const vecMethod = (key: "setPosition" | "setPivot" | "setRotation" | "translate", dst: [number, number, number], add = false) =>
      (x: number, y: number, z: number) => {
        const t = live();
        if (t) t[key](x, y, z);
        else setVec(dst, add ? dst[0] + x : x, add ? dst[1] + y : y, add ? dst[2] + z : z);
        return proxyHandle;
      };
    const worldMatrix = (): Float32Array => pendingWorldMatrix(entry, new Float32Array(16));
    const baseHandle: Record<string, unknown> = {
      get id() { return entry.id; },
      get kind() { return entry.kind; },
      get name() { return entry.name; },
      get tags() { return entry.tags; },
      get version() { return live()?.version ?? entry.version; },
      get position(): AuraVec3 { return live()?.position ?? [...entry.position] as AuraVec3; },
      set position(v: AuraVec3) { (baseHandle.setPosition as (x: number, y: number, z: number) => void)(v[0], v[1], v[2]); },
      get pivot(): AuraVec3 { return live()?.pivot ?? [...entry.pivot] as AuraVec3; },
      get rotation(): AuraVec3 { return live()?.rotation ?? [...entry.rotation] as AuraVec3; },
      set rotation(v: AuraVec3) { (baseHandle.setRotation as (x: number, y: number, z: number) => void)(v[0], v[1], v[2]); },
      get scale(): number | AuraVec3 { return live()?.scale ?? (Array.isArray(entry.scale) ? [...entry.scale] as AuraVec3 : entry.scale); },
      set scale(v: number | AuraVec3) { (baseHandle.setScale as (s: number | AuraVec3) => void)(v); },
      get visible() { return live()?.visible ?? entry.visible; },
      set visible(v: boolean) { (baseHandle.setVisible as (vis: boolean) => void)(v); },
      get renderOrder() { return live()?.renderOrder ?? entry.renderOrder; },
      set renderOrder(v: number) { mut((n) => { n.renderOrder = v; }, () => { entry.renderOrder = v; }); },
      get frustumCulled() { return live()?.frustumCulled ?? entry.frustumCulled; },
      set frustumCulled(v: boolean) { const b = Boolean(v); mut((n) => { n.frustumCulled = b; }, () => { entry.frustumCulled = b; }); },
      get layers(): AuraLayerMask { return live()?.layers ?? pendingLayers; },
      get userData() { return live()?.userData ?? entry.userData; },
      setPosition: vecMethod("setPosition", entry.position),
      setPivot: vecMethod("setPivot", entry.pivot),
      translate: vecMethod("translate", entry.position, true),
      setRotation: vecMethod("setRotation", entry.rotation),
      setScale(v: number | AuraVec3) { const t = live(); if (t) t.setScale(v); else { entry.scale = normalizeScaleValue(v); entry.dirtyTransform = true; entry.version += 1; } return proxyHandle; },
      setTransform(tr: AuraTransformSpec & { readonly pivot?: AuraVec3 }) {
        const t = live();
        if (t) { t.setTransform(tr); return proxyHandle; }
        if (tr.position) setVec(entry.position, tr.position[0], tr.position[1], tr.position[2]);
        if (tr.rotation) setVec(entry.rotation, tr.rotation[0], tr.rotation[1], tr.rotation[2]);
        if (tr.scale !== undefined) entry.scale = normalizeScaleValue(tr.scale);
        if (tr.pivot) setVec(entry.pivot, tr.pivot[0], tr.pivot[1], tr.pivot[2]);
        entry.dirtyTransform = true; entry.version += 1;
        return proxyHandle;
      },
      setVisible(v: boolean) { const b = Boolean(v); return mut((n) => { n.setVisible(b); }, () => { entry.visible = b; }); },
      setMaterial(m: AuraMaterialSpec) { return mut((n) => { n.setMaterial(m); }); },
      setInstances(transforms: readonly AuraTransformSpec[], colors?: readonly AuraColor[]) {
        const t = live();
        if (t) { t.setInstances(transforms, colors); return proxyHandle; }
        entry.pendingInstances = { transforms: cloneArg(transforms) as AuraTransformSpec[], ...(colors !== undefined ? { colors: [...colors] } : {}) };
        entry.pendingInstanceMatrices = undefined;
        entry.version += 1;
        return proxyHandle;
      },
      setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array) {
        const t = live();
        if (t) { t.setInstanceMatrices(matrices, count, rgba); return proxyHandle; }
        const n = Math.max(0, count | 0);
        entry.pendingInstanceMatrices = { matrices: matrices.slice(0, n * 16), count: n, ...(rgba ? { rgba: rgba.slice(0, n * 4) } : {}) };
        entry.pendingInstances = undefined;
        entry.version += 1;
        return proxyHandle;
      },
      animationPose: () => live()?.animationPose(),
      setMorphTarget: (name: string, w: number) => mut((n) => { n.setMorphTarget(name, w); }, () => { entry.morphTargets[name] = w; }),
      setMorphTargets(weights: RuntimeNodeMorphTargetWeights) { const c = { ...weights }; return mut((n) => { n.setMorphTargets(c); }, () => { entry.morphTargets = { ...c }; }); },
      setMorphWeights(weights: RuntimeNodeMorphTargetWeights | readonly number[]) {
        const c = cloneArg(weights);
        return mut(
          (n) => { if (typeof Reflect.get(n as object, "setMorphWeights") === "function") callOn(n, "setMorphWeights", [c]); else if (!Array.isArray(c)) n.setMorphTargets(c as RuntimeNodeMorphTargetWeights); },
          () => { if (!Array.isArray(c)) entry.morphTargets = { ...(c as RuntimeNodeMorphTargetWeights) }; }
        );
      },
      morphTargets: (): RuntimeNodeMorphTargetWeights => live()?.morphTargets() ?? { ...entry.morphTargets },
      morphInfluence(name: string, w?: number) {
        const t = live(); if (t) return t.morphInfluence(name, w);
        return w === undefined ? (entry.morphTargets[name] ?? 0) : mut((n) => { n.morphInfluence(name, w); }, () => { entry.morphTargets[name] = w; });
      },
      attachEffect: (fx: AuraRuntimeNodeEffectAttachment) => mut((n) => { n.attachEffect(fx); }, () => { entry.effectsList.push(fx); }),
      detachEffect(fx: string | AuraRuntimeNodeEffectAttachment) {
        const id = typeof fx === "string" ? fx : (fx as { readonly id?: string }).id;
        return mut((n) => { callOn(n, "detachEffect", [fx]); }, () => { entry.effectsList = entry.effectsList.filter((e) => e !== fx && (id === undefined || (e as { readonly id?: string }).id !== id)); });
      },
      effects: (): readonly AuraRuntimeNodeEffectAttachment[] => live()?.effects() ?? [...entry.effectsList],
      importedAssetEvidence: () => live()?.importedAssetEvidence(),
      bounds: () => {
        const t = live(); if (t) return t.bounds();
        const c = transformPoint(worldMatrix(), [0, 0, 0]);
        return { min: [c[0] - 0.5, c[1] - 0.5, c[2] - 0.5] as AuraVec3, max: [c[0] + 0.5, c[1] + 0.5, c[2] + 0.5] as AuraVec3, center: c, size: [1, 1, 1] as AuraVec3, radius: 0.8660254037844386 };
      },
      part: (name: string) => live()?.part?.(name),
      traverse: (cb: (h: AuraRuntimeNodeHandle) => boolean | void) => {
        const t = live(); if (t) { t.traverse(cb); return; }
        // Pre-mount: this node, then its id-carrying descendants depth first; `false` stops the walk.
        const visit = (e: PendingNodeEntry): boolean => {
          const h = e === entry ? proxyHandle : pendingHandles.get(e.id);
          if (h && cb(h) === false) return false;
          for (const child of e.children) if (!visit(child)) return false;
          return true;
        };
        visit(entry);
      },
      getWorldPosition: (): AuraVec3 => { const t = live(); if (t) return t.getWorldPosition(); return [...decomposeMatrix(worldMatrix()).position] as AuraVec3; },
      getWorldQuaternion: (): readonly [number, number, number, number] => { const t = live(); if (t) return t.getWorldQuaternion(); return decomposeMatrix(worldMatrix()).quaternion; },
      getWorldScale: (): AuraVec3 => { const t = live(); if (t) return t.getWorldScale(); return [...decomposeMatrix(worldMatrix()).scale] as AuraVec3; },
      getWorldDirection: (): AuraVec3 => {
        const t = live(); if (t?.getWorldDirection) return t.getWorldDirection();
        const m = worldMatrix();
        const length = Math.hypot(m[8]!, m[9]!, m[10]!);
        return length > 0 ? [-m[8]! / length, -m[9]! / length, -m[10]! / length] : [0, 0, -1];
      },
      localToWorld: (point: AuraVec3): AuraVec3 => {
        const t = live(); if (t?.localToWorld) return t.localToWorld(point);
        if (point.length !== 3 || !point.every(Number.isFinite)) throw new RangeError("Aura3D localToWorld requires a finite vec3.");
        return transformPoint(worldMatrix(), point);
      },
      worldToLocal: (point: AuraVec3): AuraVec3 => {
        const t = live(); if (t?.worldToLocal) return t.worldToLocal(point);
        if (point.length !== 3 || !point.every(Number.isFinite)) throw new RangeError("Aura3D worldToLocal requires a finite vec3.");
        return transformPoint(invertMat4(worldMatrix()), point);
      },
      // Before mount `attach` follows three.js Object3D.attach over the pending hierarchy (world transform kept) and
      // is replayed onto the live handles at mount, before each entry's local transform.
      attach: (child: AuraRuntimeNodeHandle) => {
        const cid = child.id;
        const childEntry = pendingEntries.get(cid);
        if (live() || !childEntry) return mut((n) => { n.attach(realApp?.nodes.get(cid) ?? child); });
        if (childEntry === entry) throw new Error("Aura3D attach() cannot attach a node to itself.");
        for (let ancestor: PendingNodeEntry | undefined = entry; ancestor; ancestor = ancestor.parent) {
          if (ancestor === childEntry) throw new Error("PARENTED_TRANSFORM_CYCLE: cannot attach an ancestor beneath its descendant.");
        }
        // local = inverse(parentWorld) * childWorld, expressed as TRS in the child's Euler order with its pivot kept.
        const next = pendingAttachLocal(
          Float64Array.from(pendingWorldMatrix(entry, new Float32Array(16))),
          Float64Array.from(pendingWorldMatrix(childEntry, new Float32Array(16))),
          childEntry
        );
        childEntry.position[0] = next.position[0]; childEntry.position[1] = next.position[1]; childEntry.position[2] = next.position[2];
        childEntry.rotation[0] = next.rotation[0]; childEntry.rotation[1] = next.rotation[1]; childEntry.rotation[2] = next.rotation[2];
        childEntry.scale = next.scale;
        delete childEntry.quaternion;
        delete childEntry.lookAt;
        const previous = childEntry.parent;
        if (previous) previous.children.splice(previous.children.indexOf(childEntry), 1);
        childEntry.parent = entry;
        delete childEntry.between;
        childEntry.topLevel = false;
        entry.children.push(childEntry);
        childEntry.dirtyTransform = true; childEntry.version += 1; entry.version += 1;
        pendingAttachOrder.push([entry.id, cid]);
        return proxyHandle;
      },
      snapshot: () => live()?.snapshot() ?? {
        id: entry.id, kind: entry.kind, name: entry.name, tags: entry.tags,
        position: [...entry.position] as AuraVec3, pivot: [...entry.pivot] as AuraVec3, rotation: [...entry.rotation] as AuraVec3,
        scale: Array.isArray(entry.scale) ? ([...entry.scale] as AuraVec3) : entry.scale, visible: entry.visible,
        ...(entry.pendingInstances ? { instances: entry.pendingInstances.transforms } : {}),
        ...(entry.pendingInstanceMatrices ? { instanceMatrices: entry.pendingInstanceMatrices.matrices, ...(entry.pendingInstanceMatrices.rgba ? { instanceRgba: entry.pendingInstanceMatrices.rgba } : {}) } : {}),
        ...(Object.keys(entry.morphTargets).length ? { morphTargets: { ...entry.morphTargets } } : {}),
        ...(entry.effectsList.length ? { effects: [...entry.effectsList] } : {})
      }
    };
    const proxyHandle: AuraRuntimeNodeHandle = new Proxy(baseHandle as unknown as AuraRuntimeNodeHandle, {
      has: (targetObj, prop) => Reflect.has(targetObj, prop) || (typeof prop === "string" && isDeferredHandleMethod(prop)) || Boolean(live() && Reflect.has(live() as object, prop)),
      get(targetObj, prop, receiver) {
        if (Reflect.has(targetObj, prop)) return Reflect.get(targetObj, prop, receiver);
        const t = live();
        if (t) return boundProp(t as object, prop);
        if (typeof prop === "string" && isDeferredHandleMethod(prop)) {
          return (...args: unknown[]) => {
            const active = live();
            if (active) { callOn(active, prop, args); return proxyHandle; }
            const copied = args.map(cloneArg);
            queue((n) => { callOn(n, prop, copied); });
            return proxyHandle;
          };
        }
        return undefined;
      }
    });
    return proxyHandle;
  };

    const registerPendingNode = (raw: AuraSceneNode, parentId?: string): AuraRuntimeNodeHandle | undefined => {
      const id = raw && typeof raw === "object" && "runtime" in raw ? (raw as { readonly runtime?: { readonly id?: string } }).runtime?.id : undefined;
      if (!id) return undefined;
      // The subtree's id-carrying nodes, linked under `parent` (`nodes.add(node, { parent })`) like the core registry.
      const parent = parentId !== undefined ? pendingEntries.get(parentId) : undefined;
      const added = new Map<string, PendingNodeEntry>();
      collectPendingRuntimeNodes([raw], added, parent, undefined, parent === undefined);
      for (const [addedId, entry] of added) {
        pendingEntries.set(addedId, entry);
        pendingHandles.set(addedId, makePendingHandle(entry));
      }
      return pendingHandles.get(id);
    };
    const rebuildPendingNodes = (snapshot: AuraSceneSnapshot): void => {
      pendingEntries.clear();
      pendingHandles.clear();
      pendingNodeOps.length = 0;
      pendingAttachOrder.length = 0;
      collectPendingRuntimeNodes(snapshot.nodes, pendingEntries);
      for (const [id, entry] of pendingEntries) pendingHandles.set(id, makePendingHandle(entry));
    };
  rebuildPendingNodes(currentSnapshot);

  const createDeferredInputController = (inputOptions: GameInputOptions): GameInputController => {
    if (realApp) return realApp.input(inputOptions);
    let realInput: GameInputController | undefined;
    let inputDisposed = false;
    let localFrame = 0;
    const queued: Array<(ctrl: GameInputController) => void> = [];
    const actionsCopy = cloneArg(inputOptions?.actions ?? {}) as Record<string, readonly string[]>;
    const axesCopy = inputOptions?.axes ? { ...inputOptions.axes } : {};
    const bufferMs = inputOptions?.bufferMs ?? 120;

    pendingAppCalls.push((mounted) => {
      if (inputDisposed || disposed) return;
      realInput = mounted.input(inputOptions);
      for (const fn of queued.splice(0, queued.length)) fn(realInput);
    });
    const disposeLocal = (): void => {
      if (inputDisposed) return;
      inputDisposed = true;
      queued.length = 0;
      deferredInputDisposers.delete(disposeLocal);
      realInput?.dispose();
    };
    deferredInputDisposers.add(disposeLocal);
    const runOrQueue = (fn: (ctrl: GameInputController) => void): void => {
      if (!inputDisposed) { if (realInput) fn(realInput); else queued.push(fn); }
    };
    const snap = () => ({ kind: "aura-game-input-snapshot", frame: localFrame, timeMs: 0, pressed: [], held: [], released: [], buffered: [], axes: {}, activeBindings: [], eventCount: 0 } as unknown as GameInputSnapshot);
    const inputBase = {
      kind: "aura-game-input-plan" as const,
      get actions() { return realInput?.actions ?? actionsCopy; },
      get axes() { return realInput?.axes ?? axesCopy; },
      get bufferMs() { return realInput?.bufferMs ?? bufferMs; },
      touch: new Proxy({}, { get: (_t, pr) => typeof pr === "string" ? (...a: unknown[]) => runOrQueue((c) => { callOn(c.touch, pr, a); }) : undefined }),
      update: (dt?: number) => realInput?.update(dt) ?? (localFrame += 1, snap()),
      snapshot: () => realInput?.snapshot() ?? snap(),
      axis: (name: string, neg?: string, pos?: string) => realInput?.axis(name, neg, pos) ?? 0,
      recorded: () => realInput?.recorded() ?? [],
      replay: (events: readonly GameInputReplayEvent[], dt?: number, deviceState?: never) => realInput?.replay(events, dt, deviceState) ?? (runOrQueue((c) => { c.replay([...events], dt, deviceState); }), snap()),
      dispose: disposeLocal
    };
    return new Proxy(inputBase as unknown as GameInputController, {
      get(targetObj, prop, receiver) {
        if (Reflect.has(targetObj, prop)) return Reflect.get(targetObj, prop, receiver);
        if (typeof prop === "string") {
          if (INPUT_BOOL_METHODS.has(prop)) return (...a: unknown[]) => Boolean(realInput && callOn(realInput, prop, a));
          if (INPUT_QUEUE_METHODS.has(prop)) return (...a: unknown[]) => runOrQueue((c) => { callOn(c, prop, a); });
          if (INPUT_FWD_METHODS.has(prop)) return (...a: unknown[]) => callOn(realInput, prop, a);
        }
        return undefined;
      }
    });
  };

  const getDeferredNs = (key: string): Record<string, unknown> => {
    const live = nsOf(realApp, key);
    if (live) return live;
    if (key === "effects") effectsRequested = true;
    let cached = nsCache.get(key);
    if (cached) return cached;
    cached = new Proxy({}, {
      get(_t, prop) {
        const ns = nsOf(realApp, key);
        if (ns) return boundProp(ns, prop);
        if (typeof prop !== "string" || prop === "then") return undefined;
        const staticKey = `${key}.${prop}`;
        if (staticKey in NS_STATIC) return NS_STATIC[staticKey];
        if (key === "camera" && (prop === "shake" || prop === "punch" || prop === "fovKick")) {
          return new Proxy({}, {
            get: (_l, m) => typeof m === "string" && m !== "then"
              ? (...a: unknown[]) => { queueAppCall((mounted) => { callOn(nsOf(mounted, "camera")?.[prop], m, a); }); }
              : undefined
          });
        }
        if (key === "output" && prop === "setOutputOverlay") return (spec: unknown) => deferOverlay(spec, "output");
        if (key === "effects" && prop === "trail") {
          return (trailTarget: unknown, opts: unknown) => {
            const rid = typeof trailTarget === "object" && trailTarget !== null && "id" in trailTarget ? String((trailTarget as { readonly id: unknown }).id) : undefined;
            return makeDeferredHandleProxy((mounted) => mounted.effects?.trail?.((rid ? (mounted.nodes.get(rid) ?? trailTarget) : trailTarget) as never, opts as never) as unknown as Record<string, unknown> | undefined);
          };
        }
        if (NS_HANDLE.has(prop)) return (...a: unknown[]) => makeDeferredHandleProxy((mounted) => callOn(nsOf(mounted, key), prop, a) as Record<string, unknown> | undefined);
        if (isNsUnsub(prop)) return (...a: unknown[]) => queueUnsubCall((mounted) => callOn(nsOf(mounted, key), prop, a) as (() => void) | void);
        if (NS_ASYNC.has(prop)) return asyncForward((m) => nsOf(m, key), prop, prop === "isSupported" ? () => false : prop === "capture" || prop === "enter" ? undefined : () => undefined);
        return (...args: unknown[]) => {
          const activeNs = nsOf(realApp, key);
          if (activeNs) return callOn(activeNs, prop, args);
          const copied = args.map(cloneArg);
          queueAppCall((mounted) => { callOn(nsOf(mounted, key), prop, copied); });
          return undefined;
        };
      },
      set(_t, prop, value) {
        const ns = nsOf(realApp, key);
        if (ns) { Reflect.set(ns, prop, value); return true; }
        queueAppCall((mounted) => { const targetNs = nsOf(mounted, key); if (targetNs) Reflect.set(targetNs, prop, value); });
        return true;
      }
    });
    nsCache.set(key, cached);
    return cached;
  };

  const needsPhysics = options.physics !== undefined || sceneDeclaresPhysicsNodes(initialSnapshot.nodes);

  const bootPromise: Promise<AuraApp | undefined> = loadFullRuntime(needsPhysics, explicitPhysicsAccess).then(
    async ({ core, physicsAccess }) => {
      if (disposed) return undefined;
      // Optional lanes the scene needs (prd07 effects, prd10 world, prd13 looks, ...) register their app
      // extensions and per-app systems at core-app creation. The renderer mount loads them too, but a
      // headless app (`createAuraApp(null, ...)`) never mounts one, so without this its particles had no
      // effect system and `app.effects` stayed the stub.
      // A caller that reached for `app.effects` before the boot finished (runtime bursts with no effect
      // node in the scene), or created a `createGameEffects()` controller waiting for an app to adopt it,
      // gets the effects lane too, so its queued calls replay on the pooled API.
      const lanes = await import("../../lanes/optionalLoader.js");
      await Promise.all([
        lanes.ensureOptionalLanesForScene(currentSnapshot.nodes),
        effectsRequested || hasPendingGameEffects() || effectsLaneRequested(options) ? lanes.ensureEffectsLane() : undefined
      ]);
      if (disposed) return undefined;
      const mounted = core.createAuraAppWithPhysicsWorldAccess(physicsAccess, mountTarget, {
        ...options,
        scene: currentSceneInput,
        ...(assetChannel ? { [PREMOUNT_ASSET_CHANNEL]: assetChannel } : {})
      });
      if (disposed) { mounted.dispose(); return undefined; }
      realApp = mounted;
      bindMountedAuraApp(facade, mounted);
      releasePendingFlags();
      for (const op of pendingNodeOps.splice(0, pendingNodeOps.length)) op(mounted);
      // Re-parent first; each child's dirty local transform (already relative to its parent) is applied below.
      for (const [parentId, childId] of pendingAttachOrder.splice(0, pendingAttachOrder.length)) {
        const liveParent = mounted.nodes.get(parentId), liveChild = mounted.nodes.get(childId);
        if (liveParent && liveChild) liveParent.attach(liveChild);
      }
      for (const [id, entry] of pendingEntries) {
        const targetNode = mounted.nodes.get(id);
        if (!targetNode) continue;
        if (entry.dirtyTransform) targetNode.setTransform({ position: entry.position, rotation: entry.rotation, scale: entry.scale, pivot: entry.pivot });
        if (entry.pendingInstances) targetNode.setInstances(entry.pendingInstances.transforms, entry.pendingInstances.colors);
        if (entry.pendingInstanceMatrices) targetNode.setInstanceMatrices(entry.pendingInstanceMatrices.matrices, entry.pendingInstanceMatrices.count, entry.pendingInstanceMatrices.rgba);
        if (Object.keys(entry.userData).length > 0) Object.assign(targetNode.userData, entry.userData);
        for (const call of entry.queuedCalls.splice(0, entry.queuedCalls.length)) call(targetNode);
      }
      for (const call of pendingAppCalls.splice(0, pendingAppCalls.length)) call(mounted);
      for (const cb of frameCallbacks) realUnsubs.set(cb, mounted.onFrame(cb));
      if (pauseTouched) { if (paused) mounted.pause(); else mounted.resume(); }
      await mounted.ready();
      return mounted;
    },
    (error: unknown) => {
      releasePendingFlags();
      bootError = error instanceof Error ? error : new Error(String(error));
      // No core app adopted the channel: close it so pending and later app-owned loads settle as cancelled.
      assetChannel?.scope.dispose();
      return undefined;
    }
  );
  void bootPromise.catch(() => undefined);

  let pendingNodesVersion = 0;
  const nodesFacade = {
    ids: () => realApp?.nodes.ids() ?? [...pendingHandles.keys()],
    has: (id: string) => realApp?.nodes.has(id) ?? pendingHandles.has(id),
    get: (id: string) => realApp?.nodes.get(id) ?? pendingHandles.get(id),
    require: (id: string) => {
      if (realApp) return realApp.nodes.require(id);
      const found = pendingHandles.get(id);
      if (!found) throw new Error(`Aura3D runtime node "${id}" was not found in the active scene.`);
      return found;
    },
    all: () => realApp?.nodes.all() ?? [...pendingHandles.values()],
    add(node: AuraSceneNode | { build(): AuraSceneNode }, addOptions?: string | { readonly parent?: string }): AuraRuntimeNodeHandle {
      if (realApp) return callOn(realApp.nodes, "add", [node, addOptions]) as AuraRuntimeNodeHandle;
      pendingNodeOps.push((mounted) => { callOn(mounted.nodes, "add", [node, addOptions]); });
      // Same builder rule as the core registry: a builder serialises through toJSON() (and carries no `kind`).
      const candidate = node as { readonly kind?: unknown; toJSON?: () => AuraSceneNode; build?: () => AuraSceneNode } | undefined;
      const built = candidate && typeof candidate === "object" && !("kind" in candidate)
        ? (typeof candidate.toJSON === "function" ? candidate.toJSON() : typeof candidate.build === "function" ? candidate.build() : undefined)
        : (node as AuraSceneNode | undefined);
      pendingNodesVersion += 1;
      const parentId = typeof addOptions === "string" ? addOptions : addOptions?.parent;
      return (built ? registerPendingNode(built, parentId) : undefined) as AuraRuntimeNodeHandle;
    },
    remove(idOrHandle: string | AuraRuntimeNodeHandle) {
      if (realApp) return Boolean(callOn(realApp.nodes, "remove", [idOrHandle]));
      // The public registry accepts an id or a handle; a pending handle carries its runtime id.
      const id = typeof idOrHandle === "string" ? idOrHandle : idOrHandle?.id;
      if (typeof id !== "string") return false;
      pendingNodeOps.push((mounted) => { callOn(mounted.nodes, "remove", [id]); });
      const existed = pendingHandles.delete(id);
      const removed = pendingEntries.get(id);
      if (removed?.parent) removed.parent.children.splice(removed.parent.children.indexOf(removed), 1);
      pendingEntries.delete(id);
      if (existed) pendingNodesVersion += 1;
      return existed;
    },
    /** Increments on add/remove, as on the core registry. */
    get version() { return realApp ? (realApp.nodes.version ?? 0) : pendingNodesVersion; }
  } as unknown as AuraRuntimeNodeRegistry<AuraRuntimeNodeHandle>;

  const runPendingStep = (dt: number): void => {
    const safeDt = Number.isFinite(dt) && dt >= 0 ? dt : 1 / 60;
    frameCount += 1;
    elapsedTime += safeDt;
    if (frameCallbacks.size > 0) {
      const info = { dt: safeDt, fixedDt: 1 / 60, time: elapsedTime, frame: frameCount, alpha: 1, paused, source: "manual" as const, substep: 0, substeps: 1 };
      for (const cb of [...frameCallbacks]) cb(info);
    }
  };

  const fallbackBackend: AuraBackend = !target ? "headless" : options.renderer?.backend === "webgpu" ? "webgpu" : "webgl2";

  const physicsFacade = new Proxy({
    ready: async () => { const mounted = realApp ?? (await bootPromise); if (bootError) throw bootError; await mounted?.physics?.ready?.(); },
    onCollision: (listener: (...args: unknown[]) => void) => queueUnsubCall((m) => m.physics?.onCollision?.(listener as never)),
    get bodies() {
      return realApp?.physics?.bodies ?? {
        ids: () => [], has: () => false, get: () => undefined, all: () => [],
        require: (id: string) => { throw new Error(`Aura3D physics body "${id}" is not ready yet. Await app.physics.ready() or app.ready().`); }
      };
    },
    step: (dt = 1 / 60) => realApp?.physics?.step?.(dt),
    contacts: () => realApp?.physics?.contacts?.() ?? []
  }, {
    get(targetObj, prop, receiver) {
      if (realApp?.physics && prop !== "ready" && prop !== "onCollision") {
        const value = boundProp(realApp.physics as object, prop);
        if (value !== undefined) return value;
      }
      return Reflect.has(targetObj, prop) ? Reflect.get(targetObj, prop, receiver) : undefined;
    }
  });

  // Before the core adopts it the facade owns the channel; afterwards the core app's disposal closes it.
  const closeAssetChannel = (): void => { if (assetChannel) unbindAppAssetEventScope(facade); };
  let pendingCompute: AuraComputeSurface | undefined;
  const cleanupDeferred = (): void => {
    pendingCompute?.dispose();
    for (const disposeInput of [...deferredInputDisposers]) disposeInput();
    deferredInputDisposers.clear();
    pendingNodeOps.length = 0;
    pendingAppCalls.length = 0;
    frameCallbacks.clear();
    realUnsubs.clear();
  };

  const base = {
    [Symbol.for("a3d.deferredRealApp")]: () => realApp,
    get canvas() { return realApp?.canvas ?? mountedCanvas; },
    get scene() { return realApp ? realApp.scene : currentSnapshot; },
    get backend(): AuraBackend { return realApp ? realApp.backend : fallbackBackend; },
    get info() { return realApp?.info; },
    // Once mounted, the core registry itself (same identity and full surface as a core app's `app.nodes`).
    get nodes() { return realApp ? realApp.nodes : nodesFacade; },
    get loading() { return realApp ? realApp.loading : assetChannel ? assetChannel.loading.api : getDeferredNs("loading") as unknown as AuraApp["loading"]; },
    get runtime() { return realApp ? realApp.runtime : { paused, frame: frameCount, time: elapsedTime, fps: 60, dt: 1 / 60 }; },
    // Before mount (or in a headless app that never mounts): a lazy surface of its own. Once code holds it, it
    // stays the app's surface, bound to the mounted renderer's device when the app mounts with WebGPU.
    get compute() {
      if (realApp && !pendingCompute) return realApp.compute;
      pendingCompute ??= createLazyComputeSurface(
        () => (realApp ? realApp.backend : fallbackBackend),
        () => (realApp as unknown as Record<symbol, { readonly device?: AuraComputeDeviceSource } | undefined> | undefined)?.[Symbol.for("a3d.prd01.renderer")]?.device
      ).surface;
      return pendingCompute;
    },
    get physics() { return realApp ? realApp.physics : (physicsFacade as unknown as AuraApp["physics"]); },
    input: (inputOptions: GameInputOptions): GameInputController => createDeferredInputController(inputOptions),
    setOutputOverlay: (overlaySpec: Record<string, unknown>) => deferOverlay(overlaySpec),
    screenshot: (screenshotOptions?: Parameters<AuraApp["screenshot"]>[0]) => realApp ? realApp.screenshot(screenshotOptions) : ({ width: 0, height: 0, dataUrl: "", backend: fallbackBackend } as unknown as ReturnType<AuraApp["screenshot"]>),
    screenshotAsync: async (screenshotOptions?: Parameters<AuraApp["screenshot"]>[0]) => { const m = await requireMounted(); return m.screenshotAsync ? m.screenshotAsync(screenshotOptions) : m.screenshot(screenshotOptions); },
    setScene(next: AuraSceneBuilder | AuraSceneSnapshot) {
      const normalized = normalizeMinimalSnapshot(next);
      // Same up-front HDRI texture-ref check the mounted core performs, so an invalid replacement made before the
      // core mounts throws HDRI_TEXTURE_INVALID and leaves the previous scene in place instead of failing later.
      if (!realApp) for (const node of normalized.nodes) validateHdriNode(node);
      currentSceneInput = next;
      currentSnapshot = normalized;
      if (realApp) realApp.setScene(next);
      else rebuildPendingNodes(currentSnapshot);
    },
    onFrame(cb: AuraFrameCallback) {
      if (disposed) return () => {};
      frameCallbacks.add(cb);
      if (realApp) realUnsubs.set(cb, realApp.onFrame(cb));
      return () => { frameCallbacks.delete(cb); const u = realUnsubs.get(cb); if (u) { realUnsubs.delete(cb); u(); } };
    },
    offFrame(cb: AuraFrameCallback) {
      frameCallbacks.delete(cb);
      const u = realUnsubs.get(cb);
      if (u) { realUnsubs.delete(cb); u(); } else realApp?.offFrame(cb);
    },
    pause() { paused = true; pauseTouched = true; realApp?.pause(); },
    resume() { paused = false; pauseTouched = true; realApp?.resume(); },
    // The core app decides once it exists (it throws after disposal); before that a disposed facade throws the same.
    advance(dt = 1 / 60) { if (realApp) realApp.advance(dt); else if (disposed) throw new Error("Aura3D app is disposed."); else runPendingStep(dt); },
    step(dt = 1 / 60) { if (realApp) realApp.step(dt); else if (disposed) throw new Error("Aura3D app is disposed."); else runPendingStep(dt); },
    stepAsync: async (dt = 1 / 60): Promise<void> => (await requireMounted()).stepAsync(dt),
    // Once the core app exists it owns readiness: a `setScene()` remount is in flight there, so awaiting only the
    // boot would resolve before the replacement scene has a renderer (and `step()` would draw nothing).
    ready: async (): Promise<void> => {
      const mounted = realApp ?? (await bootPromise);
      if (mounted && !disposed) await mounted.ready();
    },
    async readiness(opts?: AuraReadinessOptions): Promise<AuraReadyOutcome> {
      const mounted = realApp ?? (await bootPromise);
      if (disposed) return { state: "disposed", revision: 1 } as unknown as AuraReadyOutcome;
      if (bootError || !mounted) return { state: "failed", revision: 1, error: bootError ?? new Error("Aura3D runtime failed to load.") } as unknown as AuraReadyOutcome;
      return mounted.readiness(opts);
    },
    readyStrict: async (opts?: AuraReadinessOptions) => (await requireMounted()).readyStrict(opts),
    // Core-app members a caller may read before the mount: no compile has run yet, and no renderer can capture.
    compileEvidence: () => realApp ? (realApp.compileEvidence?.() ?? {}) : {},
    getFrameCapture: (frame: object, captureOptions?: Parameters<NonNullable<AuraApp["getFrameCapture"]>>[1]) => {
      if (!realApp?.getFrameCapture) throw new Error("No idle renderer available for frame capture");
      return realApp.getFrameCapture(frame, captureOptions);
    },
    contextLossSupport: () => realApp?.contextLossSupport?.() ?? { loss: false, restore: false, method: "none" as const },
    renderTermination: () => realApp?.renderTermination?.(),
    diagnostics: (): AuraDiagnostics => realApp ? realApp.diagnostics() : ({ backend: fallbackBackend, errors: bootError ? [bootError.message] : [], warnings: [], stats: { frame: frameCount, drawCalls: 0, triangles: 0 } } as unknown as AuraDiagnostics),
    evidence: (o?: unknown) => {
      if (realApp) return realApp.evidence(o as never);
      // Not mounted yet (or never, in Node): collect from the pending nodes and the facade clock so the
      // caller's input/bodies/collision/combat/HUD evidence is not dropped. GameEvidence registers the collector.
      const collect = (globalThis as Record<symbol, unknown>)[GAME_RUNTIME_EVIDENCE_COLLECTOR_KEY];
      if (typeof collect === "function") {
        return collect({ runtime: { paused, frame: frameCount, time: elapsedTime }, nodes: nodesFacade }, o ?? {}) as never;
      }
      return ({ kind: "aura-game-runtime-evidence", backend: fallbackBackend, frame: frameCount, time: elapsedTime, warnings: [], errors: [] } as never);
    },
    dispose() { disposed = true; releasePendingFlags(); cleanupDeferred(); if (realApp) realApp.dispose(); else { closeAssetChannel(); createdCanvas?.remove(); } },
    async disposeAsync(): Promise<void> {
      if (realApp) { disposed = true; cleanupDeferred(); return realApp.disposeAsync(); }
      if (disposed) return;
      disposed = true;
      releasePendingFlags();
      closeAssetChannel();
      const mounted = await bootPromise;
      if (mounted) await mounted.disposeAsync(); else createdCanvas?.remove();
      cleanupDeferred();
    }
  };

  const facade = new Proxy(base as unknown as AuraApp, {
    has: (targetObj, prop) => Reflect.has(targetObj, prop) || (typeof prop === "string" && isBaseVirtual(prop)) || Boolean(realApp && Reflect.has(realApp as object, prop)),
    get(targetObj, prop, receiver) {
      if (Reflect.has(targetObj, prop)) return Reflect.get(targetObj, prop, receiver);
      if (typeof prop === "string") {
        if (DEFERRED_NAMESPACES.has(prop)) return getDeferredNs(prop);
        if (isDeferredUnsubAppMethod(prop)) return (...a: unknown[]) => queueUnsubCall((m) => callOn(m, prop, a) as (() => void) | void);
        if (isDeferredQueuedAppMethod(prop)) return (...a: unknown[]) => { const c = a.map(cloneArg); queueAppCall((m) => { callOn(m, prop, c); }); };
        if (DEFERRED_BOOL_APP_METHODS.has(prop)) return () => Boolean(callOn(realApp, prop, []));
        if (DEFERRED_ASYNC_APP_METHODS.has(prop)) {
          const fallback: (() => unknown) | undefined =
            prop === "precompile" ? () => ({ compiledPrograms: 0, durationMs: 0 })
              : prop === "lookSignature" ? () => ""
                : undefined;
          return asyncForward<unknown>((m) => m, prop, fallback);
        }
      }
      if (realApp) return boundProp(realApp as object, prop);
      return undefined;
    }
  });
  // World builders called before the boot finishes decide with this app's declared flags (world/flags.ts).
  releasePendingFlags = declarePendingAppFlags(facade, (options as { readonly qualityRebuild?: unknown }).qualityRebuild ?? null);
  // The app's asset channel exists from the first call: `texture.load(url, { app })` joins it before the core
  // app exists, and the core adopts the same scope and manager when it mounts.
  if (assetChannel) bindAppAssetEventScope(facade, assetChannel.scope);
  return facade;
}

export function createAuraApp(target: AuraAppTarget, options: AuraCreateAppOptions, _physicsAccess?: PhysicsWorldAccess): AuraApp {
  // T4.5: an explicit `strict: true` caller gets the migration error synchronously, before the
  // lazy-boot facade would raise it inside the async core import. `A3D_QR_STRICT` (flag/URL)
  // callers are checked by the core mount with the same helper.
  if (options.strict === true) assertNoRemovedRendererSurface(options.renderer);
  const snapshot = normalizeMinimalSnapshot(options.scene);
  if (!_physicsAccess && target != null && isMinimalDirectWebGL2Scene(snapshot, options)) {
    return createDirectWebGL2Kernel(target, snapshot, options);
  }
  if (cachedCoreModule && cachedLanesLoaded) {
    const access = _physicsAccess ?? gPhys() ?? cachedPhysicsAccess ?? createOnDemandPhysicsAccess();
    return cachedCoreModule.createAuraAppWithPhysicsWorldAccess(access, target, options);
  }
  return createDeferredFullAuraApp(target, snapshot, options, _physicsAccess);
}
