// Full-runtime `createAuraApp` path: the lazily booting facade (pending nodes, input, namespaces, asset channel) and the
// cached-core fast path. `createAuraApp.ts` dispatches minimal scenes to the direct WebGL2 kernel and everything else
// here; `defineStage` imports this module lazily so its minimal boot carries only the kernel.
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
import { normalizeMinimalSnapshot } from "./directWebGL2Kernel.js";
import { createLazyComputeSurface } from "./lazyComputeSurface.js";
import type { AuraComputeDeviceSource, AuraComputeSurface } from "../nodes/compute.js";
import { pendingAttachLocal, quaternionToEuler } from "./pendingSceneGraph.js";
import { validateHdriNode } from "../nodes/assets.js";
import { bindAppAssetEventScope, createAppAssetEventScope, unbindAppAssetEventScope } from "../assetEvents.js";
import { bindMountedAuraApp, declarePendingAppFlags, PENDING_RUNTIME_HANDLE_LIVE } from "./mountedApp.js";
import { hasPendingGameEffects } from "../vfx/pendingGameEffects.js";
import { bindAppLoading, createAppLoading, PREMOUNT_ASSET_CHANNEL, type PremountAssetChannel } from "../loading/appLoading.js";
import {
  composeWorldMatrixWithLookAt, decomposeMatrix, identityMat4Into, localMatrixOf, lookAtWorldQuaternion, multiplyMat4Into,
  quaternionConjugate, quaternionMultiply
} from "../sceneGraphCore.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { formatDiagnosticError, sanitizeDiagnosticText } from "../sanitizeDiagnostics.js";
import { createOnDemandPhysicsFacade } from "../physics/onDemandPhysics.js";
import type { AuraCollisionLayers } from "../PhysicsRuntime.js";
import { readinessErrorCode, readyStrictOutcome } from "./readinessOutcome.js";
import { adoptLiveAuraApp, registerAuraApp, unregisterAuraApp } from "./liveApps.js";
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
  /** Removed before the mount, or replaced by a pre-mount `setScene`: the handle is retired, as a core handle would be. */
  retired?: boolean;
  /** The core handle this entry was bound to when the app mounted (a later remove or scene change retires that one). */
  live?: AuraRuntimeNodeHandle;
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
const DEFERRED_HANDLE_EXTRA = S("play updateAttribute");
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
  // Errors raised while the facade runs the app itself (pre-mount frame callbacks, calls replayed at mount): reported
  // once each, like the core app's, and kept at the head of `diagnostics().errors` after the mount.
  const premountErrors: string[] = [];
  const reportedPremountErrors = new Set<string>();
  const errorText = (error: unknown): string => {
    if (error instanceof Error) {
      try {
        const message: unknown = error.message;
        if (typeof message === "string") return sanitizeDiagnosticText(message);
      } catch { /* Fall through to the accessor-safe formatter. */ }
    }
    return formatDiagnosticError(error);
  };
  const reportPremountError = (message: string): void => {
    if (reportedPremountErrors.has(message)) return;
    if (reportedPremountErrors.size >= 128) reportedPremountErrors.delete(reportedPremountErrors.values().next().value!);
    reportedPremountErrors.add(message);
    if (premountErrors.length >= 128) premountErrors.shift();
    premountErrors.push(message);
    if (typeof console !== "undefined") console.error(`[aura3d] ${message}`);
  };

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
    // The core handle this one was bound to at mount; never another node that later reuses the id.
    const live = (): AuraRuntimeNodeHandle | undefined => entry.live;
    // A handle removed before the mount (or whose scene a pre-mount `setScene` replaced) is retired, as on the core.
    const writable = (): void => {
      if (entry.retired) {
        throw Object.assign(new Error(`RUNTIME_NODE_RETIRED: runtime node "${entry.id}" is no longer mounted.`), { code: "RUNTIME_NODE_RETIRED" });
      }
    };
    const queue = (fn: (t: AuraRuntimeNodeHandle) => void): void => { writable(); entry.queuedCalls.push(fn); entry.version += 1; };
    const mut = (fn: (t: AuraRuntimeNodeHandle) => void, local?: () => void) => {
      const t = live();
      if (t) fn(t);
      else { writable(); local?.(); queue(fn); }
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
      writable();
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
    const baseHandle: Record<string | symbol, unknown> = {
      get [PENDING_RUNTIME_HANDLE_LIVE]() { return entry.live; },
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
      setScale(v: number | AuraVec3) { const t = live(); if (t) t.setScale(v); else { writable(); entry.scale = normalizeScaleValue(v); entry.dirtyTransform = true; entry.version += 1; } return proxyHandle; },
      setTransform(tr: AuraTransformSpec & { readonly pivot?: AuraVec3 }) {
        const t = live();
        if (t) { t.setTransform(tr); return proxyHandle; }
        writable();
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
        writable();
        entry.pendingInstances = { transforms: cloneArg(transforms) as AuraTransformSpec[], ...(colors !== undefined ? { colors: [...colors] } : {}) };
        entry.pendingInstanceMatrices = undefined;
        entry.version += 1;
        return proxyHandle;
      },
      setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array) {
        const t = live();
        if (t) { t.setInstanceMatrices(matrices, count, rgba); return proxyHandle; }
        writable();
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
      // three.js Object3D lookups over the pending hierarchy (the node itself, then its id-carrying descendants).
      getObjectByName: (name: string) => {
        const t = live(); if (t?.getObjectByName) return t.getObjectByName(name);
        let found: AuraRuntimeNodeHandle | undefined;
        (baseHandle.traverse as (cb: (h: AuraRuntimeNodeHandle) => boolean | void) => void)((h) => { if (h.name === name) { found = h; return false; } return undefined; });
        return found;
      },
      getObjectById: (id: string) => {
        const t = live(); if (t?.getObjectById) return t.getObjectById(id);
        let found: AuraRuntimeNodeHandle | undefined;
        (baseHandle.traverse as (cb: (h: AuraRuntimeNodeHandle) => boolean | void) => void)((h) => { if (h.id === id) { found = h; return false; } return undefined; });
        return found;
      },
      getObjectByProperty: (name: string, value: unknown) => {
        const t = live(); if (t?.getObjectByProperty) return t.getObjectByProperty(name, value);
        let found: AuraRuntimeNodeHandle | undefined;
        (baseHandle.traverse as (cb: (h: AuraRuntimeNodeHandle) => boolean | void) => void)((h) => {
          const own = (h as unknown as Record<string, unknown>)[name];
          const actual = own !== undefined && typeof own !== "function" ? own : h.userData[name];
          if (actual === value) { found = h; return false; }
          return undefined;
        });
        return found;
      },
      traverseVisible: (cb: (h: AuraRuntimeNodeHandle) => boolean | void) => {
        const t = live(); if (t?.traverseVisible) { t.traverseVisible(cb); return; }
        // A hidden node hides its whole sub-tree; `false` stops the walk.
        const visit = (e: PendingNodeEntry): boolean => {
          if (!e.visible) return true;
          const h = e === entry ? proxyHandle : pendingHandles.get(e.id);
          if (h && cb(h) === false) return false;
          for (const child of e.children) if (!visit(child)) return false;
          return true;
        };
        visit(entry);
      },
      traverseAncestors: (cb: (h: AuraRuntimeNodeHandle) => boolean | void) => {
        const t = live(); if (t?.traverseAncestors) { t.traverseAncestors(cb); return; }
        for (let parent = entry.parent; parent; parent = parent.parent) {
          const h = pendingHandles.get(parent.id);
          if (h && cb(h) === false) return;
        }
      },
      // Turns the node's forward axis (-Z) toward a world point over the pending hierarchy, written as its Euler
      // rotation exactly like the mounted handle's lookAt (so later world queries and the mount see the same pose).
      lookAt: (target: AuraVec3, up: AuraVec3 = [0, 1, 0]) => {
        const t = live(); if (t?.lookAt) { t.lookAt(target, up); return proxyHandle; }
        if (target.length !== 3 || !target.every(Number.isFinite)) throw new RangeError("Aura3D lookAt requires a finite vec3 target.");
        if (up.length !== 3 || !up.every(Number.isFinite)) throw new RangeError("Aura3D lookAt requires a finite vec3 up vector.");
        writable();
        const world = worldMatrix();
        const eye: AuraVec3 = [world[12]!, world[13]!, world[14]!];
        if (Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]) < 1e-12) return proxyHandle;
        let rotation = lookAtWorldQuaternion(eye, [target[0], target[1], target[2]], [up[0], up[1], up[2]]);
        if (entry.parent || entry.between) {
          const parentWorld = entry.parent ? pendingWorldMatrix(entry.parent, new Float32Array(16)) : identityMat4Into(new Float32Array(16));
          if (entry.between) { const p = new Float32Array(16); multiplyMat4Into(p, parentWorld, entry.between); parentWorld.set(p); }
          rotation = quaternionMultiply(quaternionConjugate(decomposeMatrix(parentWorld).quaternion), rotation);
        }
        const euler = quaternionToEuler(rotation, entry.rotationOrder ?? "ZYX");
        setVec(entry.rotation, euler[0], euler[1], euler[2]);
        return proxyHandle;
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
        if (live() || !childEntry) return mut((n) => { n.attach(childEntry?.live ?? realApp?.nodes.get(cid) ?? child); });
        writable();
        if (childEntry.retired) throw Object.assign(new Error(`RUNTIME_NODE_RETIRED: runtime node "${cid}" is no longer mounted.`), { code: "RUNTIME_NODE_RETIRED" });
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

    /** Retire a pending entry and its id-carrying sub-tree (a removed core node takes its descendants with it). */
    const retirePendingEntry = (entry: PendingNodeEntry): void => {
      if (entry.parent) {
        const siblings = entry.parent.children;
        const index = siblings.indexOf(entry);
        if (index >= 0) siblings.splice(index, 1);
      }
      const visit = (e: PendingNodeEntry): void => {
        e.retired = true;
        if (pendingEntries.get(e.id) === e) { pendingEntries.delete(e.id); pendingHandles.delete(e.id); }
        for (const child of e.children) visit(child);
      };
      visit(entry);
    };
    const registerPendingNode = (raw: AuraSceneNode, parentId?: string): AuraRuntimeNodeHandle | undefined => {
      const id = raw && typeof raw === "object" && "runtime" in raw ? (raw as { readonly runtime?: { readonly id?: string } }).runtime?.id : undefined;
      if (!id) return undefined;
      // The subtree's id-carrying nodes, linked under `parent` (`nodes.add(node, { parent })`) like the core registry.
      const parent = parentId !== undefined ? pendingEntries.get(parentId) : undefined;
      const added = new Map<string, PendingNodeEntry>();
      collectPendingRuntimeNodes([raw], added, parent, undefined, parent === undefined);
      for (const [addedId, entry] of added) {
        // An added node that reuses a live id replaces it: the earlier handle is retired.
        const replaced = pendingEntries.get(addedId);
        if (replaced && replaced !== entry) retirePendingEntry(replaced);
        pendingEntries.set(addedId, entry);
        pendingHandles.set(addedId, makePendingHandle(entry));
      }
      return pendingHandles.get(id);
    };
    const rebuildPendingNodes = (snapshot: AuraSceneSnapshot): void => {
      // The replaced scene's handles are retired; the new scene gets fresh ones (as a core `setScene` does).
      for (const entry of pendingEntries.values()) entry.retired = true;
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

  // `readiness()` waiters registered before the core app exists. The core takes them over when it mounts; before that
  // a pre-mount `setScene` supersedes them, `dispose()` settles them as disposed and a failed boot as failed.
  interface PremountReadinessWaiter { readonly options: AuraReadinessOptions; settle(outcome: AuraReadyOutcome): void }
  const premountReadiness = new Set<PremountReadinessWaiter>();
  const settlePremountReadiness = (outcome: AuraReadyOutcome): void => {
    for (const waiter of [...premountReadiness]) waiter.settle(outcome);
  };
  const bootFailureOutcome = (): AuraReadyOutcome => ({
    state: "failed",
    code: readinessErrorCode(bootError, "runtime-load-failed"),
    message: formatDiagnosticError(bootError ?? new Error("Aura3D runtime failed to load."))
  });

  const adoptCore = (mounted: AuraApp): void => {
    realApp = mounted;
    bindMountedAuraApp(facade, mounted);
    // The live-app registry keeps listing the handle the caller holds.
    adoptLiveAuraApp(facade, mounted);
    releasePendingFlags();
    // A queued call that throws on the core app would have thrown at its call site on a booted app. It is reported
    // (console and `diagnostics().errors`) and the rest of the queue still replays, so one bad call cannot leave the
    // app half adopted.
    const replay = (run: () => void): void => {
      try { run(); } catch (error) { reportPremountError(`Queued call failed when the app mounted: ${errorText(error)}`); }
    };
    for (const op of pendingNodeOps.splice(0, pendingNodeOps.length)) replay(() => op(mounted));
    // Re-parent first; each child's dirty local transform (already relative to its parent) is applied below.
    for (const [parentId, childId] of pendingAttachOrder.splice(0, pendingAttachOrder.length)) {
      const liveParent = mounted.nodes.get(parentId), liveChild = mounted.nodes.get(childId);
      if (liveParent && liveChild) replay(() => { liveParent.attach(liveChild); });
    }
    for (const [id, entry] of pendingEntries) {
      const targetNode = mounted.nodes.get(id);
      if (!targetNode) continue;
      // From here on the pending handle is this core handle (identity-bound, so a later id reuse is not followed).
      entry.live = targetNode;
      if (entry.dirtyTransform) replay(() => { targetNode.setTransform({ position: entry.position, rotation: entry.rotation, scale: entry.scale, pivot: entry.pivot }); });
      if (entry.pendingInstances) replay(() => { targetNode.setInstances(entry.pendingInstances!.transforms, entry.pendingInstances!.colors); });
      if (entry.pendingInstanceMatrices) replay(() => { targetNode.setInstanceMatrices(entry.pendingInstanceMatrices!.matrices, entry.pendingInstanceMatrices!.count, entry.pendingInstanceMatrices!.rgba); });
      if (Object.keys(entry.userData).length > 0) Object.assign(targetNode.userData, entry.userData);
      for (const call of entry.queuedCalls.splice(0, entry.queuedCalls.length)) replay(() => call(targetNode));
    }
    for (const call of pendingAppCalls.splice(0, pendingAppCalls.length)) replay(() => call(mounted));
    replay(() => physicsHandoff.flush());
    for (const cb of frameCallbacks) realUnsubs.set(cb, mounted.onFrame(cb));
    if (pauseTouched) { if (paused) mounted.pause(); else mounted.resume(); }
    // Pre-mount readiness waiters now wait on the core app's mount.
    for (const waiter of [...premountReadiness]) {
      premountReadiness.delete(waiter);
      mounted.readiness(waiter.options).then(waiter.settle, (error: unknown) => {
        waiter.settle({ state: "failed", code: readinessErrorCode(error), message: formatDiagnosticError(error) });
      });
    }
  };

  /** The core app once it exists (`undefined` when the facade was disposed first or the boot failed, see `bootError`). */
  // Started from a resolved promise, so it never runs before the facade below is constructed.
  const corePromise: Promise<AuraApp | undefined> = Promise.resolve().then(async () => {
    try {
      const { core, physicsAccess } = await loadFullRuntime(needsPhysics, explicitPhysicsAccess);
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
      // Construction errors the core app throws synchronously (scene validation, physics staging) land here: the
      // cached-core path throws them from `createAuraApp`; this path rejects `ready()` and fails `readiness()`.
      const mounted = core.createAuraAppWithPhysicsWorldAccess(physicsAccess, mountTarget, {
        ...options,
        scene: currentSceneInput,
        ...(assetChannel ? { [PREMOUNT_ASSET_CHANNEL]: assetChannel } : {})
      });
      if (disposed) { mounted.dispose(); return undefined; }
      adoptCore(mounted);
      return mounted;
    } catch (error: unknown) {
      releasePendingFlags();
      bootError = error instanceof Error ? error : new Error(String(error));
      // No core app adopted the channel: close it so pending and later app-owned loads settle as cancelled.
      assetChannel?.scope.dispose();
      // The app never came alive: it leaves the live-app registry, as a construction that threw never joined it.
      unregisterAuraApp(facade);
      if (!disposed) settlePremountReadiness(bootFailureOutcome());
      return undefined;
    }
  });
  /** The core app once it exists and its first `ready()` has settled. */
  const bootPromise: Promise<AuraApp | undefined> = corePromise.then(async (mounted) => {
    if (mounted && !disposed) await mounted.ready();
    return mounted;
  });
  void bootPromise.catch(() => undefined);

  let pendingNodesVersion = 0;
  const nodesFacade = {
    ids: () => realApp?.nodes.ids() ?? [...pendingHandles.keys()],
    has: (id: string) => realApp?.nodes.has(id) ?? pendingHandles.has(id),
    get: (id: string) => realApp?.nodes.get(id) ?? pendingHandles.get(id),
    require: (id: string) => {
      if (realApp) return realApp.nodes.require(id);
      const found = pendingHandles.get(id);
      if (!found) {
        throw new AuraRuntimeError(
          "missing-asset",
          `Aura3D runtime node "${id}" was not found. Suggested fix: add .runtime({ id: "${id}" }) to the model, primitive, group, or label you want to mutate.`
        );
      }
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
      if (built && sceneDeclaresPhysicsNodes([built])) pendingNodesDeclarePhysics = true;
      pendingNodesVersion += 1;
      const parentId = typeof addOptions === "string" ? addOptions : addOptions?.parent;
      return (built ? registerPendingNode(built, parentId) : undefined) as AuraRuntimeNodeHandle;
    },
    remove(idOrHandle: string | AuraRuntimeNodeHandle) {
      if (realApp) return Boolean(callOn(realApp.nodes, "remove", [idOrHandle]));
      // The public registry accepts an id or a handle; a pending handle carries its runtime id.
      const id = typeof idOrHandle === "string" ? idOrHandle : idOrHandle?.id;
      if (typeof id !== "string") return false;
      // A handle removes only the node it names: a retired handle whose id was reused removes nothing.
      if (typeof idOrHandle !== "string" && pendingHandles.get(id) !== idOrHandle) return false;
      const removed = pendingEntries.get(id);
      if (!removed) return false;
      pendingNodeOps.push((mounted) => { callOn(mounted.nodes, "remove", [id]); });
      retirePendingEntry(removed);
      pendingNodesVersion += 1;
      return true;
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
      for (const cb of [...frameCallbacks]) {
        // Disposal or an unsubscribe may occur in an earlier callback.
        if (disposed) break;
        if (!frameCallbacks.has(cb)) continue;
        // As on the core app: a throwing callback is reported once and the others (and later frames) keep running.
        try { cb(info); } catch (error) { reportPremountError(`onFrame callback threw: ${errorText(error)}`); }
      }
    }
  };

  const fallbackBackend: AuraBackend = !target ? "headless" : options.renderer?.backend === "webgpu" ? "webgpu" : "webgl2";

  // `app.physics` before the core app exists, with the documented on-demand semantics (docs/concepts/physics.md):
  // collision/trigger handlers queue, `step()` / `contacts()` return `[]`, every other member throws a typed
  // `PHYSICS_NOT_READY` (or the boot failure), and `await app.physics.ready()` loads the runtime. The same object stays
  // `app.physics` after the mount and forwards every member to the core app's physics runtime.
  const physicsHandoff = createOnDemandPhysicsFacade({
    isReady: () => realApp !== undefined,
    async load() {
      const mounted = realApp ?? (await corePromise);
      if (bootError) throw bootError;
      if (!mounted) throw new Error("Aura3D app was disposed.");
      await mounted.physics?.ready?.();
    },
    failure: () => bootError,
    real: () => realApp!.physics,
    layers: (options.physics as { readonly layers?: AuraCollisionLayers } | undefined)?.layers
  });
  // Declared bodies the core app will stage at mount: the initial or replacement scene's, or nodes added before it.
  let pendingNodesDeclarePhysics = false;
  const premountBodiesDeclared = (): boolean => pendingNodesDeclarePhysics || sceneDeclaresPhysicsNodes(currentSnapshot.nodes);
  // With no declared body the empty registry is the true pre-mount answer (no body can exist until `createBody`, which
  // needs the runtime); with declared bodies pending, every read throws the typed PHYSICS_NOT_READY.
  const emptyBodies = { ids: () => [], all: () => [], has: () => false, get: () => undefined };
  const physicsFacade = new Proxy(physicsHandoff.facade as object, {
    get(target, key) {
      if (key === "bodies" && !realApp && !bootError && !premountBodiesDeclared()) {
        const pending = Reflect.get(target, key) as Record<string, unknown>;
        return new Proxy(emptyBodies, {
          get: (empty, member) => (typeof member === "string" && member in empty) ? Reflect.get(empty, member) : Reflect.get(pending, member)
        });
      }
      return Reflect.get(target, key);
    },
    has: (target, key) => Reflect.has(target, key)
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
    // Before mount: the on-demand pre-mount surface. Once mounted, the core app's own `app.physics` (same identity and
    // getter, so e.g. a missing backend throws PHYSICS_BACKEND_MISSING from the read, as on a core app).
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
      else {
        rebuildPendingNodes(currentSnapshot);
        // Readiness asked for the replaced scene is superseded, as a core `setScene` supersedes the mount in flight.
        settlePremountReadiness({ state: "superseded" });
      }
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
    // A boot that failed (the core app's construction threw, or the runtime could not load) rejects with that error:
    // the same error `createAuraApp` throws synchronously once the runtime is cached.
    ready: async (): Promise<void> => {
      const mounted = realApp ?? (await corePromise);
      if (disposed) return;
      if (bootError) throw bootError;
      if (mounted) await mounted.ready();
    },
    // Same outcomes as the core app's `readiness()`. Before the core exists a waiter is cancelled by its signal,
    // superseded by a `setScene`, settled by `dispose()`, failed by a failed boot, and otherwise handed to the core.
    readiness(opts: AuraReadinessOptions = {}): Promise<AuraReadyOutcome> {
      if (realApp) return realApp.readiness(opts);
      if (disposed) return Promise.resolve({ state: "disposed" });
      if (opts.signal?.aborted) return Promise.resolve({ state: "cancelled" });
      if (bootError) return Promise.resolve(bootFailureOutcome());
      return new Promise<AuraReadyOutcome>((resolve) => {
        let settled = false;
        const signal = opts.signal;
        const waiter: PremountReadinessWaiter = {
          options: opts,
          settle(outcome) {
            if (settled) return;
            settled = true;
            premountReadiness.delete(waiter);
            signal?.removeEventListener("abort", onAbort);
            resolve(outcome);
          }
        };
        const onAbort = (): void => waiter.settle({ state: "cancelled" });
        signal?.addEventListener("abort", onAbort, { once: true });
        premountReadiness.add(waiter);
      });
    },
    readyStrict: async (opts?: AuraReadinessOptions) => readyStrictOutcome(await base.readiness(opts)),
    // Core-app members a caller may read before the mount: no compile has run yet, and no renderer can capture.
    compileEvidence: () => realApp ? (realApp.compileEvidence?.() ?? {}) : {},
    getFrameCapture: (frame: object, captureOptions?: Parameters<NonNullable<AuraApp["getFrameCapture"]>>[1]) => {
      if (!realApp?.getFrameCapture) throw new Error("No idle renderer available for frame capture");
      return realApp.getFrameCapture(frame, captureOptions);
    },
    contextLossSupport: () => realApp?.contextLossSupport?.() ?? { loss: false, restore: false, method: "none" as const },
    renderTermination: () => realApp?.renderTermination?.(),
    diagnostics: (): AuraDiagnostics => {
      if (realApp) {
        const mounted = realApp.diagnostics();
        return premountErrors.length ? { ...mounted, errors: [...premountErrors, ...mounted.errors] } : mounted;
      }
      // Before the mount: the required `AuraDiagnostics` fields with nothing drawn yet (the renderer report and scene
      // evidence belong to the core app and appear once it exists).
      return {
        backend: fallbackBackend,
        fps: 0,
        drawCalls: 0,
        renderSize: [0, 0],
        assets: [],
        errors: [...premountErrors, ...(bootError ? [errorText(bootError)] : [])],
        warnings: [],
        stats: { frame: frameCount, drawCalls: 0, triangles: 0 }
      } as AuraDiagnostics;
    },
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
    dispose() {
      disposed = true; releasePendingFlags(); cleanupDeferred();
      if (realApp) { realApp.dispose(); unregisterAuraApp(facade); }
      else { closeAssetChannel(); unregisterAuraApp(facade); settlePremountReadiness({ state: "disposed" }); createdCanvas?.remove(); }
    },
    async disposeAsync(): Promise<void> {
      if (realApp) { disposed = true; cleanupDeferred(); try { return await realApp.disposeAsync(); } finally { unregisterAuraApp(facade); } }
      if (disposed) return;
      disposed = true;
      releasePendingFlags();
      closeAssetChannel();
      unregisterAuraApp(facade);
      settlePremountReadiness({ state: "disposed" });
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
        // `getFrameCapture(frame)` matches the frame token by identity, so that argument is never copied.
        if (isDeferredQueuedAppMethod(prop)) return (...a: unknown[]) => { const c = a.map((arg, index) => prop === "requestFrameCapture" && index === 0 ? arg : cloneArg(arg)); queueAppCall((m) => { callOn(m, prop, c); }); };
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
  // Live on the page from creation, like a core app (`auraAppRegistry`, `__AURA3D_LIVE_APPS__` for route-state apps);
  // the core app it boots is adopted under this handle. A worker app registers its worker-backed app itself once that
  // resolves (as the core's worker path does), so it is not listed twice.
  if (options.worker === undefined) registerAuraApp(facade, { publish: options.routeState !== false });
  return facade;
}

/**
 * The full runtime for a scene the direct WebGL2 kernel does not draw (`tryCreateMinimalAuraApp` returned no app): the
 * already-loaded core when its module and lanes are cached, else the lazily booting facade.
 */
export function createFullAuraApp(target: AuraAppTarget, snapshot: AuraSceneSnapshot, options: AuraCreateAppOptions, _physicsAccess?: PhysicsWorldAccess): AuraApp {
  if (cachedCoreModule && cachedLanesLoaded) {
    const access = _physicsAccess ?? gPhys() ?? cachedPhysicsAccess ?? createOnDemandPhysicsAccess();
    return cachedCoreModule.createAuraAppWithPhysicsWorldAccess(access, target, options);
  }
  return createDeferredFullAuraApp(target, snapshot, options, _physicsAccess);
}
