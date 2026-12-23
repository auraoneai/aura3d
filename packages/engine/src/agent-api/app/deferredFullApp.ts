// Full-runtime `createAuraApp` path: a synchronous facade that loads the lane core and the core app on demand
// (`deferredBoot.ts`) and answers, queues or fails loudly until they exist. `createAuraApp.ts` dispatches minimal scenes
// to the direct WebGL2 kernel and everything else here; `defineStage` imports this module lazily.
//
// Only what a caller may use before the mount lives here: this module is in every app's startup chunk.
import type {
  AuraApp, AuraAppTarget, AuraBackend, AuraCreateAppOptions, AuraDiagnostics, AuraFrameCallback, AuraSceneNode, AuraSceneSnapshot
} from "../nodes/types.js";
import type { AuraReadinessOptions, AuraReadyOutcome, AuraRuntimeNodeHandle } from "../nodes/types/runtime.js";
import type { AuraComputeDeviceSource, AuraComputeSurface } from "../nodes/compute.js";
import type { GameInputController, GameInputOptions, GameInputReplayEvent } from "../GameRuntimeCore.js";
import type { PhysicsWorldAccess } from "../physics/PhysicsWorldAccess.js";
import type { AuraCollisionLayers } from "../PhysicsRuntime.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { normalizeMinimalSnapshot } from "./directWebGL2Kernel.js";
import { COMPUTE_SURFACE_FACTORY, type ComputeSurfaceFactory } from "./computeSurfaceFactory.js";
import { validateHdriNode } from "../nodes/assets.js";
import { drawnSceneNode } from "../nodes/sceneNodeLowering.js";
import { bindAssetEventChannel, openAssetEventChannel, unbindAssetEventChannel } from "../assetEventChannel.js";
import { declarePendingAppFlags } from "./pendingAppFlags.js";
import { bindAppLoading, createAppLoading, type PremountAssetChannel } from "../loading/appLoading.js";
import { createOnDemandPhysicsFacade } from "../physics/onDemandPhysics.js";
import { readinessErrorCode, readyStrictOutcome } from "./readinessOutcome.js";
import { registerAuraApp, unregisterAuraApp } from "./liveApps.js";
import { cloneArg, collectLocalNodes, localNodeHandle, localNodeRegistry, retireLocalNode, type LocalNode, type LocalNodeHost } from "./localNodes.js";
import { registeredPhysicsAccess } from "./registeredPhysicsAccess.js";
import { createPremountErrors, type DeferredAppState, type PremountWaiter } from "./deferredState.js";
import { forwarding } from "./forwarding.js";

export { registerDefaultPhysicsWorldAccess } from "./registeredPhysicsAccess.js";

type Method = (...args: unknown[]) => unknown;
type Members = Record<string, unknown>;
type Lookup = (app: AuraApp) => unknown;

/** Same key as GameEvidence's GAME_RUNTIME_EVIDENCE_COLLECTOR_KEY; read lazily so this file keeps no edge to it. */
const GAME_RUNTIME_EVIDENCE_COLLECTOR_KEY = Symbol.for("aura3d.game.collectRuntimeEvidence");

/** The boot chunk once it has loaded: later apps are core apps, created synchronously. */
let runtime: typeof import("./deferredBoot.js") | undefined;
const loadRuntime = async (): Promise<typeof import("./deferredBoot.js")> =>
  (runtime = (await Promise.all([import("./deferredBoot.js"), import("../../lanes/core.js")]))[0]);

function declaresPhysics(nodes: readonly AuraSceneNode[]): boolean {
  return nodes.some((node) => node?.kind === "group"
    ? declaresPhysics(node.children ?? [])
    : (node?.kind === "primitive" || node?.kind === "model") && (node as { readonly physics?: unknown }).physics !== undefined);
}

const has = (list: string, name: string): boolean => ` ${list} `.includes(` ${name} `);
const startsWith = (name: string, ...prefixes: readonly string[]): boolean => prefixes.some((prefix) => name.startsWith(prefix));
const noop = (): void => {};
const NAMESPACES = "camera xr effects atmosphere lighting feel post output quality time world loading";
const BOOLEAN_METHODS = "deviceLost forceContextLoss forceContextRestore";
const ASYNC_METHODS = "precompile capture exportScene lookSignature inspectFrame";
const presentedPose = () => ({ position: [0, 1.6, 5], target: [0, 1, 0], up: [0, 1, 0], roll: 0, fov: 50, near: 0.1, far: 1000 });
/** What a namespace member answers before the core app exists; every other member queues or waits. */
const NAMESPACE_ANSWERS: Members = {
  "quality.tier": "high",
  "effects.liveCount": 0,
  "effects.presets": {},
  "camera.presented": presentedPose,
  // `game.juice` reads the layers right after it adds a shake, which can be before the mount.
  "camera.evidence": () => ({ kind: "aura-camera-presented", rig: "", pose: presentedPose(), viewProjection: [], layers: [], cutThisFrame: false }),
  "atmosphere.state": () => ({ fog: null, sky: null, wetness: 0 }),
  "feel.evidence": () => ({ emitted: 0, executed: {} }),
  "world.raycast": () => [],
  "time.scale": 1,
  "time.hitStopRemaining": 0
};

const callOn = (owner: unknown, method: string, args: readonly unknown[]): unknown => {
  const fn = owner && typeof owner === "object" ? Reflect.get(owner, method) as unknown : undefined;
  return typeof fn === "function" ? fn.apply(owner, args) as unknown : undefined;
};

function mountCanvas(target: AuraAppTarget): { readonly canvas?: HTMLCanvasElement; readonly created?: HTMLCanvasElement } {
  const el = target && typeof document !== "undefined" ? (typeof target === "string" ? document.querySelector(target) : target) : null;
  if (!el || typeof HTMLElement === "undefined" || !(el instanceof HTMLElement)) return {};
  if (typeof HTMLCanvasElement !== "undefined" && el instanceof HTMLCanvasElement) return { canvas: el };
  const created = document.createElement("canvas");
  created.dataset.aura3dCanvas = "true";
  el.append(created);
  return { canvas: created, created };
}

/**
 * The app's asset channel exists from the first call, as on the core app: `app.loading` answers and
 * `texture.load(url, { app })` joins it before the full runtime loads. A worker app owns its channel in the worker
 * runtime, so it keeps the queued `loading` namespace until it mounts. Invalid `loading` options throw, as on the core.
 */
function openPremountChannel(options: AuraCreateAppOptions): PremountAssetChannel | undefined {
  if (options.worker !== undefined) return undefined;
  const scope = openAssetEventChannel({ onAssetProgress: options.onAssetProgress, onAssetError: options.onAssetError });
  const loading = createAppLoading(options.loading, scope.signal);
  bindAppLoading(scope, loading);
  return { scope, loading };
}

function createDeferredFullAuraApp(
  target: AuraAppTarget,
  snapshot: AuraSceneSnapshot,
  options: AuraCreateAppOptions,
  explicitPhysicsAccess?: PhysicsWorldAccess
): AuraApp {
  const channel = openPremountChannel(options);
  const { canvas, created } = mountCanvas(target);
  const errors = createPremountErrors();
  const backend: AuraBackend = !target ? "headless" : options.renderer?.backend === "webgpu" ? "webgpu" : "webgl2";
  let bootError: Error | undefined;
  let frame = 0;
  let time = 0;
  let nodesVersion = 0;

  // ── Runtime nodes ─────────────────────────────────────────────────────────
  const index = new Map<string, LocalNode>();
  const host: LocalNodeHost = {
    index,
    onAttach: (parent, child) => { state.attaches.push([parent, child]); },
    // Every other setter of the core handle, queued for the mount with copied arguments.
    method: (entry, key) => startsWith(key, "set") || has("play updateAttribute", key) ? (...args) => {
      const handle = localNodeHandle(entry, host), copied = args.map(cloneArg);
      if (entry.retired) handle.setVisible(false); // throws RUNTIME_NODE_RETIRED
      entry.calls.push((live) => { callOn(live, key, copied); });
      entry.version += 1;
      return handle;
    } : undefined
  };
  const showScene = (next: AuraSceneSnapshot): void => {
    snapshot = next;
    // The replaced scene's handles are retired; the new scene gets fresh ones (as a core `setScene` does).
    for (const entry of index.values()) entry.retired = true;
    index.clear();
    collectLocalNodes(next.nodes, index);
  };
  showScene(snapshot);
  const nodes = forwarding<AuraApp["nodes"]>(() => state.app?.nodes, (key) => key === "version" ? nodesVersion : nodeMembers[key]);
  const nodeMembers: Members = {
    ...localNodeRegistry(host),
    add(node: AuraSceneNode | { build(): AuraSceneNode }, addOptions?: string | { readonly parent?: string }) {
      state.nodeCalls.push((app) => { callOn(app.nodes, "add", [node, addOptions]); });
      // Same builder rule as the core registry: a builder serialises through toJSON() (and carries no `kind`).
      const built = drawnSceneNode((node && typeof node === "object" && !("kind" in node) ? callOn(node, "toJSON", []) ?? callOn(node, "build", []) : node) as AuraSceneNode) as AuraSceneNode | undefined;
      nodesVersion += 1;
      if (!built) return undefined;
      state.nodes = [...state.nodes, built];
      const id = (built as { readonly runtime?: { readonly id?: string } }).runtime?.id;
      if (!id) return undefined;
      // The sub-tree's nodes, linked under `parent` like the core registry; an id that is reused retires its earlier handle.
      const added = new Map<string, LocalNode>();
      collectLocalNodes([built], added, index.get((typeof addOptions === "string" ? addOptions : addOptions?.parent) ?? ""));
      for (const [addedId, entry] of added) {
        const replaced = index.get(addedId);
        if (replaced) retireLocalNode(replaced, index);
        index.set(addedId, entry);
      }
      return localNodeHandle(added.get(id)!, host);
    },
    remove(removed: string | AuraRuntimeNodeHandle) {
      // A handle removes only the node it names: a retired handle whose id was reused removes nothing.
      const id = typeof removed === "string" ? removed : removed?.id, entry = index.get(id);
      if (!entry || (typeof removed !== "string" && entry.handle !== removed)) return false;
      state.nodeCalls.push((app) => { callOn(app.nodes, "remove", [id]); });
      retireLocalNode(entry, index);
      nodesVersion += 1;
      return true;
    }
  };

  // ── Queues ────────────────────────────────────────────────────────────────
  const whenMounted = (call: (app: AuraApp) => void): void => {
    if (!state.disposed) { if (state.app) call(state.app); else state.appCalls.push(call); }
  };
  const queued = (owner: Lookup, method: string, keep?: (index: number) => boolean): Method => (...args) => {
    const copied = args.map((arg, i) => keep?.(i) ? arg : cloneArg(arg));
    whenMounted((app) => { callOn(owner(app), method, copied); });
  };
  /** A call that returns an unsubscribe function. */
  const subscription = (owner: Lookup, method: string): Method => (...args) => {
    let active = true;
    let stop: unknown;
    whenMounted((app) => { if (active) stop = callOn(owner(app), method, args); });
    return () => {
      active = false;
      if (typeof stop === "function") stop();
      stop = undefined;
    };
  };
  const mounted = async (): Promise<AuraApp> => {
    const app = state.app ?? (await booted);
    if (state.disposed) throw new Error("Aura3D app was disposed.");
    if (!app) throw bootError ?? new Error("Aura3D runtime failed to load.");
    return app;
  };
  const awaited = (owner: Lookup, method: string, fallback?: () => unknown): Method => async (...args) => {
    const app = state.app ?? (await booted);
    if (bootError) throw bootError;
    const receiver = app && owner(app);
    if (receiver && typeof Reflect.get(receiver as object, method) === "function") return callOn(receiver, method, args);
    if (fallback) return fallback();
    throw new Error(`Aura3D ${method} is unavailable.`);
  };
  /** A handle the core app returns, such as an effect chain: its calls queue until it exists. */
  const deferredHandle = (create: Lookup): object => {
    let live: object | undefined;
    const calls: Array<() => void> = [];
    whenMounted((app) => {
      live = create(app) as object | undefined;
      if (live) for (const call of calls.splice(0)) call();
    });
    return forwarding(() => live, (key) => (...args: unknown[]) => { calls.push(() => { callOn(live, key, args); }); });
  };
  const overlay = (owner: Lookup): Method => (spec) => {
    queued(owner, "setOutputOverlay")(spec);
    return { applied: true };
  };

  // ── Namespaces ────────────────────────────────────────────────────────────
  const spaces = new Map<string, object>();
  const namespace = (key: string): object => {
    if (key === "effects") state.effects = true;
    const owner: Lookup = (app) => (app as unknown as Members)[key];
    let space = spaces.get(key);
    if (!space) spaces.set(key, space = forwarding(() => state.app && owner(state.app) as object | undefined, (name) => {
      const answer = `${key}.${name}`;
      if (answer in NAMESPACE_ANSWERS) return NAMESPACE_ANSWERS[answer];
      if (key === "loading" && has("itemsLoaded itemsTotal itemsFailed loading items", name)) return idleLoading?.[name];
      if (has("camera.shake camera.punch camera.fovKick", answer)) return forwarding(() => undefined, (method) => queued((app) => (owner(app) as Members | undefined)?.[name], method));
      if (answer === "output.setOutputOverlay") return overlay(owner);
      if (answer === "effects.trail") return (source: { readonly id?: unknown } | undefined, trail: unknown) => {
        const id = source?.id;
        return deferredHandle((app) => callOn(app.effects, "trail", [(id !== undefined && app.nodes.get(String(id))) || source, trail]));
      };
      if (has("addChain burst spawn decal play", name)) return (...args: unknown[]) => deferredHandle((app) => callOn(owner(app), name, args));
      if (name === "subscribe" || startsWith(name, "on", "attach", "add")) return subscription(owner, name);
      if (has("whenReady capture updateProbe rebakeIrradiance whenIdle isSupported enter exit", name)) {
        return awaited(owner, name, name === "isSupported" ? () => false : has("capture enter", name) ? undefined : noop);
      }
      return queued(owner, name);
    }, {
      set(name, value) {
        whenMounted((app) => { const live = owner(app) as object | undefined; if (live) Reflect.set(live, name, value); });
        return true;
      }
    }));
    return space;
  };

  /** Counts of a worker app's `loading` before its runtime, which owns the channel, has started. */
  const idleLoading = channel ? undefined : createAppLoading().api as unknown as Members;

  // ── Input ─────────────────────────────────────────────────────────────────
  const inputs = new Set<() => void>();
  const createInput = (inputOptions: GameInputOptions): GameInputController => {
    let live: GameInputController | undefined;
    let closed = false;
    let inputFrame = 0;
    const calls: Array<(input: GameInputController) => void> = [];
    whenMounted((app) => {
      if (closed) return;
      live = app.input(inputOptions);
      for (const call of calls.splice(0)) call(live);
    });
    const queue = (call: (input: GameInputController) => void): void => { if (!closed) { if (live) call(live); else calls.push(call); } };
    const snapshotOf = (): object => ({ kind: "aura-game-input-snapshot", frame: inputFrame, timeMs: 0, pressed: [], held: [], released: [], buffered: [], axes: {}, activeBindings: [], eventCount: 0 });
    const dispose = (): void => {
      if (closed) return;
      closed = true;
      calls.length = 0;
      inputs.delete(dispose);
      live?.dispose();
    };
    inputs.add(dispose);
    const members: Members = {
      kind: "aura-game-input-plan",
      actions: cloneArg(inputOptions?.actions ?? {}),
      axes: { ...inputOptions?.axes },
      bufferMs: inputOptions?.bufferMs ?? 120,
      touch: forwarding(() => live?.touch as object | undefined, (key) => (...args: unknown[]) => queue((input) => { callOn(input.touch, key, args); })),
      update: () => { inputFrame += 1; return snapshotOf(); },
      snapshot: snapshotOf,
      axis: () => 0,
      recorded: () => [],
      replay(events: readonly GameInputReplayEvent[], dt?: number, deviceState?: never) { queue((input) => { input.replay([...events], dt, deviceState); }); return snapshotOf(); }
    };
    return forwarding<GameInputController>(() => live, (key) => members[key]
      ?? (has("pressed held released buffered consume combo", key) ? () => false
        : has("press release setAction clearReplay", key) ? (...args: unknown[]) => queue((input) => { callOn(input, key, args); })
          : has("activeDevice prompt recordedDeviceState", key) ? noop : undefined), { own: { dispose } });
  };

  // ── Compute and physics ───────────────────────────────────────────────────
  // `app.compute` before the mount reports `available: false`. A page that loaded the compute module
  // gets a real surface at once, and it stays this app's surface, bound to the mounted renderer's device.
  let compute: AuraComputeSurface | undefined;
  let computeHeld = false;
  const createCompute = (): AuraComputeSurface | undefined =>
    compute ??= (globalThis as Record<symbol, ComputeSurfaceFactory | undefined>)[COMPUTE_SURFACE_FACTORY]?.(
      () => state.app?.backend ?? backend,
      () => (state.app as unknown as Record<symbol, { readonly device?: AuraComputeDeviceSource } | undefined> | undefined)?.[Symbol.for("a3d.prd01.renderer")]?.device
    );
  const pendingCompute = forwarding<AuraComputeSurface>(() => compute ?? state.app?.compute ?? createCompute(), (key) => has("available cleanupPending", key) ? false
    : key === "idle" ? async () => {}
      : key === "dispose" ? noop
        : key === "pipelineAsync" ? async (...args: unknown[]) => {
          await (await loadRuntime()).loadComputeSurface();
          return callOn(createCompute(), key, args);
        } : () => {
          throw new AuraRuntimeError("compute-requires-webgpu", `compute.${key} needs a WebGPU device, but none is bound (backend: "${backend}"). Select WebGPU for the app, or create a renderer with Renderer.create({ backend: "webgpu" }) and call compute.bind(renderer.device).`);
        });

  // `app.physics` before the core app exists, with the documented on-demand semantics (docs/concepts/physics.md). With
  // no declared body the empty registry is the true answer; with declared bodies pending, every read throws the typed
  // PHYSICS_NOT_READY.
  const physics = createOnDemandPhysicsFacade({
    isReady: () => state.app !== undefined,
    async load() {
      const app = state.app ?? (await core);
      if (!app) throw bootError ?? new Error("Aura3D app was disposed.");
      await app.physics?.ready?.();
    },
    failure: () => bootError,
    real: () => state.app!.physics,
    layers: (options.physics as { readonly layers?: AuraCollisionLayers } | undefined)?.layers,
    noBodies: () => !bootError && !declaresPhysics(state.nodes)
  });

  // ── Readiness ─────────────────────────────────────────────────────────────
  // Waiters registered before the core app exists are cancelled by their signal, superseded by a pre-mount `setScene`,
  // settled by `dispose()`, failed by a failed boot, and otherwise handed to the core app when it mounts.
  const waiters = new Set<PremountWaiter>();
  const settleWaiters = (outcome: AuraReadyOutcome): void => { for (const waiter of [...waiters]) waiter.settle(outcome); };
  const bootFailure = (): AuraReadyOutcome => ({
    state: "failed",
    code: readinessErrorCode(bootError, "runtime-load-failed"),
    message: runtime ? runtime.formatDiagnosticError(bootError) : "Error: Aura3D runtime failed to load."
  });
  const readiness = (request: AuraReadinessOptions = {}): Promise<AuraReadyOutcome> => new Promise((resolve) => {
    const { signal } = request;
    const cancel = (): void => waiter.settle({ state: "cancelled" });
    const waiter: PremountWaiter = {
      options: request,
      settle(outcome) {
        waiters.delete(waiter);
        signal?.removeEventListener("abort", cancel);
        resolve(outcome);
      }
    };
    if (state.disposed) resolve({ state: "disposed" });
    else if (signal?.aborted) cancel();
    else if (bootError) resolve(bootFailure());
    else {
      signal?.addEventListener("abort", cancel, { once: true });
      waiters.add(waiter);
    }
  });

  // ── The app ───────────────────────────────────────────────────────────────
  const step = (dt = 1 / 60): void => {
    if (state.disposed) throw new Error("Aura3D app is disposed.");
    const safeDt = Number.isFinite(dt) && dt >= 0 ? dt : 1 / 60, { frameCallbacks } = state;
    frame += 1;
    time += safeDt;
    const info = { dt: safeDt, fixedDt: 1 / 60, time, frame, alpha: 1, paused: paused(), source: "manual" as const, substep: 0, substeps: 1 };
    for (const callback of [...frameCallbacks]) {
      // Disposal or an unsubscribe may occur in an earlier callback.
      if (state.disposed || !frameCallbacks.has(callback)) continue;
      // As on the core app: a throwing callback is reported once and the others (and later frames) keep running.
      try { callback(info); } catch (error) { errors.report("onFrame callback threw", error); }
    }
  };
  const paused = (): boolean => state.paused ?? options.autoStart === false;
  const release = (): void => {
    state.disposed = true;
    state.releaseFlags();
    compute?.dispose();
    for (const dispose of [...inputs]) dispose();
    state.nodeCalls.length = state.appCalls.length = 0;
    state.frameCallbacks.clear();
    if (state.app) return;
    unregisterAuraApp(facade);
    // Before the core app adopts it the facade owns the channel; afterwards the core app's disposal closes it.
    if (channel) unbindAssetEventChannel(facade);
    settleWaiters({ state: "disposed" });
    created?.remove();
  };

  /** Members that answer for the facade itself, before and after the mount. */
  const own = {
    [Symbol.for("a3d.deferredRealApp")]: () => state.app,
    // Once code holds the pending surface, it stays the app's surface.
    get compute() {
      if (state.app && !computeHeld) return state.app.compute;
      computeHeld = true;
      return pendingCompute;
    },
    async ready(): Promise<void> {
      // The core app owns readiness once it exists: a `setScene()` remount may be in flight there. A boot that failed
      // rejects with its error, the same error `createAuraApp` throws synchronously once the runtime is cached.
      const app = state.disposed ? undefined : state.app ?? (await core);
      if (state.disposed) return;
      if (bootError) throw bootError;
      await app?.ready();
    },
    diagnostics(): AuraDiagnostics {
      const failures = errors.list(), live = state.app?.diagnostics();
      if (live) return failures.length ? { ...live, errors: [...failures, ...live.errors] } : live;
      // Nothing is drawn yet: the renderer report and scene evidence appear once the core app exists.
      return {
        backend, fps: 0, drawCalls: 0, renderSize: [0, 0], assets: [], errors: bootError ? [...failures, errors.text(bootError)] : failures,
        warnings: [], stats: { frame, drawCalls: 0, triangles: 0 }
      } as AuraDiagnostics;
    },
    dispose() {
      release();
      try { state.app?.dispose(); } finally { unregisterAuraApp(facade); }
    },
    async disposeAsync(): Promise<void> {
      const again = state.disposed && !state.app;
      release();
      try { if (!again) await (state.app ?? (await booted))?.disposeAsync(); } finally { unregisterAuraApp(facade); }
    }
  };
  const members: Members = {
    canvas,
    // The registry the core app replaces at mount.
    nodes,
    physics: physics.facade,
    input: createInput,
    onFrame(callback: AuraFrameCallback) {
      if (state.disposed) return noop;
      state.frameCallbacks.add(callback);
      return () => { state.frameCallbacks.delete(callback); state.app?.offFrame(callback); };
    },
    offFrame: (callback: AuraFrameCallback) => { state.frameCallbacks.delete(callback); },
    setScene(next: AuraCreateAppOptions["scene"]) {
      const normalized = normalizeMinimalSnapshot(next);
      // The up-front texture check of the mounted core: an invalid replacement throws and leaves the scene in place.
      normalized.nodes.forEach(validateHdriNode);
      state.scene = next;
      state.nodes = normalized.nodes;
      state.nodeCalls.length = state.attaches.length = 0;
      showScene(normalized);
      // Readiness asked for the replaced scene is superseded, as a core `setScene` supersedes the mount in flight.
      settleWaiters({ state: "superseded" });
    },
    pause: () => { state.paused = true; },
    resume: () => { state.paused = false; },
    advance: step,
    step,
    stepAsync: async (dt?: number) => (await mounted()).stepAsync(dt),
    readiness,
    readyStrict: async (request?: AuraReadinessOptions) => readyStrictOutcome(await readiness(request)),
    screenshot: () => ({ width: 0, height: 0, dataUrl: "", backend }),
    screenshotAsync: async (...args: Parameters<AuraApp["screenshot"]>) => { const app = await mounted(); return (app.screenshotAsync ?? app.screenshot)(...args); },
    setOutputOverlay: overlay((app) => app),
    // No compile has run yet, and no renderer can capture.
    compileEvidence: () => ({}),
    getFrameCapture() { throw new Error("No idle renderer available for frame capture"); },
    contextLossSupport: () => ({ loss: false, restore: false, method: "none" }),
    renderTermination: noop,
    evidence(request?: unknown) {
      // Collected from the pending nodes and the facade clock, so the caller's input, body, collision, combat and HUD
      // evidence is not dropped. GameEvidence registers the collector.
      const collect = (globalThis as Record<symbol, unknown>)[GAME_RUNTIME_EVIDENCE_COLLECTOR_KEY];
      return typeof collect === "function"
        ? collect({ runtime: { paused: paused(), frame, time }, nodes }, request ?? {}) as unknown
        : { kind: "aura-game-runtime-evidence", backend, frame, time, warnings: [], errors: [] };
    }
  };
  const root: Lookup = (app) => app;
  /** Members with no fixed answer: namespaces, setters and event subscriptions of the core app. */
  const pendingMember = (key: string): unknown => {
    if (key in members) return members[key];
    if (key === "scene") return snapshot;
    if (key === "backend") return backend;
    if (key === "runtime") return { paused: paused(), frame, time, fps: 60, dt: 1 / 60 };
    if (key === "loading" && channel) return channel.loading.api;
    if (has(NAMESPACES, key)) return namespace(key);
    if (key === "addPostPass" || startsWith(key, "on")) return subscription(root, key);
    // `getFrameCapture(frame)` matches the frame token by identity, so that argument is never copied.
    if (startsWith(key, "set") || has("resize cutCamera requestFrameCapture", key)) return queued(root, key, (i) => key === "requestFrameCapture" && i === 0);
    if (has(BOOLEAN_METHODS, key)) return () => false;
    if (has(ASYNC_METHODS, key)) {
      return awaited(root, key, key === "precompile" ? () => ({ compiledPrograms: 0, durationMs: 0 }) : key === "lookSignature" ? () => "" : undefined);
    }
    return undefined;
  };
  const facade = forwarding<AuraApp>(() => state.app, pendingMember, { 
    own, fallback: true, has: (key) => key === "effects" || pendingMember(key) !== undefined
  });

  const state: DeferredAppState = {
    facade, target: canvas ?? target, options, channel, scene: options.scene, nodes: snapshot.nodes, index,
    // The static physics entry loads next to the runtime, not after it.
    physicsAccess: explicitPhysicsAccess ?? registeredPhysicsAccess() ?? (options.physics !== undefined || declaresPhysics(snapshot.nodes)
      ? import("../../public/legacy-physics-access.js").then((module) => module.legacyPhysicsWorldAccess) : undefined),
    nodeCalls: [], attaches: [], appCalls: [], frameCallbacks: new Set(), waiters, errors, flushPhysics: () => physics.flush(),
    // World builders called before the boot finishes decide with this app's declared flags (world/flags.ts).
    releaseFlags: declarePendingAppFlags(facade, (options as { readonly qualityRebuild?: unknown }).qualityRebuild ?? null)
  };
  if (state.physicsAccess instanceof Promise) state.physicsAccess.catch(noop);
  /** The core app once it exists (`undefined` when the facade was disposed first or the boot failed, see `bootError`). */
  const core: Promise<AuraApp | undefined> = loadRuntime().then((module) => module.bootDeferredApp(state)).catch((error: unknown) => {
    bootError = error instanceof Error ? error : new Error(String(error));
    // No core app adopted the channel: close it so pending and later app-owned loads settle as cancelled.
    channel?.scope.dispose();
    // The app never came alive: it leaves the live-app registry, as a construction that threw never joined it.
    unregisterAuraApp(facade);
    state.releaseFlags();
    if (!state.disposed) settleWaiters(bootFailure());
    return undefined;
  });
  /** The core app once its first `ready()` has settled. */
  const booted = core.then(async (app) => {
    if (!state.disposed) await app?.ready();
    return app;
  });
  booted.catch(noop);

  if (channel) bindAssetEventChannel(facade, channel.scope);
  // Live on the page from creation, like a core app (`auraAppRegistry`, `__AURA3D_LIVE_APPS__` for route-state apps);
  // the core app it boots is adopted under this handle. A worker app registers its worker-backed app itself once that
  // resolves (as the core's worker path does), so it is not listed twice.
  if (options.worker === undefined) registerAuraApp(facade, { publish: options.routeState !== false });
  return facade;
}

/**
 * The full runtime for a scene the direct WebGL2 kernel does not draw (`tryCreateMinimalAuraApp` returned no app): the
 * core app when the runtime is already loaded, else the lazily booting facade.
 */
export function createFullAuraApp(target: AuraAppTarget, snapshot: AuraSceneSnapshot, options: AuraCreateAppOptions, physicsAccess?: PhysicsWorldAccess): AuraApp {
  return runtime?.createLoadedApp(target, options, physicsAccess) ?? createDeferredFullAuraApp(target, snapshot, options, physicsAccess);
}
