// WP-3 minimal direct-path dispatcher + lazy full-core bootstrap (zero static physics/renderer edges).
import type {
  AuraApp,
  AuraAppTarget,
  AuraBackend,
  AuraCreateAppOptions,
  AuraDiagnostics,
  AuraFrameCallback,
  AuraMaterialSpec,
  AuraSceneNode,
  AuraSceneSnapshot,
  AuraTransformSpec,
  AuraVec3
} from "../nodes/types.js";
import type { AuraReadinessOptions, AuraReadyOutcome, AuraRenderTermination, AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry } from "../nodes/types/runtime.js";
import type { AuraSceneBuilder } from "../nodes/scene.js";
import type { PhysicsWorldAccess, PhysicsWorldConstructor } from "../physics/PhysicsWorldAccess.js";
import {
  createDirectWebGL2Kernel,
  isMinimalDirectWebGL2Scene,
  normalizeMinimalSnapshot
} from "./directWebGL2Kernel.js";

export { createDirectWebGL2Kernel, isMinimalDirectWebGL2Scene } from "./directWebGL2Kernel.js";

const DEFAULT_PHYSICS_ACCESS_KEY = Symbol.for("aura3d.physics.defaultAccess");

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
      const registered = (globalThis as Record<symbol, PhysicsWorldAccess | undefined>)[DEFAULT_PHYSICS_ACCESS_KEY];
      if (registered) {
        loaded = registered;
        return registered.preload();
      }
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
      const registered = (globalThis as Record<symbol, PhysicsWorldAccess | undefined>)[DEFAULT_PHYSICS_ACCESS_KEY];
      if (registered) return registered.requireReady();
      if (loaded) return loaded.requireReady();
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

type FullCoreModule = typeof import("./createAuraAppCore.js");

let cachedCoreModule: FullCoreModule | undefined;
let cachedLanesLoaded = false;
let cachedPhysicsAccess: PhysicsWorldAccess | undefined;

async function loadFullRuntime(needsPhysics: boolean): Promise<{ readonly core: FullCoreModule; readonly physicsAccess: PhysicsWorldAccess }> {
  const registered = (globalThis as Record<symbol, PhysicsWorldAccess | undefined>)[DEFAULT_PHYSICS_ACCESS_KEY];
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
  dirtyVisible: boolean;
  pendingMaterial?: AuraMaterialSpec;
}

function normalizeScaleValue(value: number | AuraVec3 | undefined): number | [number, number, number] {
  if (typeof value === "number") return value;
  if (Array.isArray(value)) return [value[0], value[1], value[2]];
  return 1;
}

function collectPendingRuntimeNodes(nodes: readonly AuraSceneNode[], out: Map<string, PendingNodeEntry>): void {
  for (const raw of nodes) {
    if (!raw || typeof raw !== "object") continue;
    const node = raw as AuraSceneNode & {
      readonly runtime?: { readonly id?: string; readonly tags?: readonly string[] };
      readonly name?: string;
      readonly position?: AuraVec3;
      readonly pivot?: AuraVec3;
      readonly rotation?: AuraVec3;
      readonly scale?: number | AuraVec3;
    };
    if (node.runtime?.id) {
      const pos = node.position ?? [0, 0, 0];
      const piv = node.pivot ?? [0, 0, 0];
      const rot = node.rotation ?? [0, 0, 0];
      out.set(node.runtime.id, {
        id: node.runtime.id,
        kind: node.kind,
        name: node.name,
        tags: node.runtime.tags ? [...node.runtime.tags] : [],
        position: [pos[0], pos[1], pos[2]],
        pivot: [piv[0], piv[1], piv[2]],
        rotation: [rot[0], rot[1], rot[2]],
        scale: normalizeScaleValue(node.scale),
        visible: true,
        version: 0,
        dirtyTransform: false,
        dirtyVisible: false
      });
    }
    if (node.kind === "group" && Array.isArray(node.children)) {
      collectPendingRuntimeNodes(node.children, out);
    }
  }
}

/**
 * Synchronous `AuraApp` facade that lazily imports `lanes/core.js` + `createAuraAppCore.js`
 * for non-minimal scenes while preserving synchronous pre-mount calls (`onFrame`, `nodes`, `pause`, `resume`, `dispose`).
 */
function createDeferredFullAuraApp(
  target: AuraAppTarget,
  initialSnapshot: AuraSceneSnapshot,
  options: AuraCreateAppOptions
): AuraApp {
  let realApp: AuraApp | undefined;
  let disposed = false;
  let bootError: Error | undefined;
  let currentSceneInput: AuraSceneBuilder | AuraSceneSnapshot = options.scene;
  let currentSnapshot = initialSnapshot;
  let paused = options.autoStart === false;
  let pauseTouched = false;
  let frameCount = 0;
  let elapsedTime = 0;

  const pendingEntries = new Map<string, PendingNodeEntry>();
  const pendingHandles = new Map<string, AuraRuntimeNodeHandle>();
  const frameCallbacks = new Set<AuraFrameCallback>();
  const realUnsubs = new Map<AuraFrameCallback, () => void>();
  const lostListeners = new Set<() => void>();
  const restoredListeners = new Set<() => void>();
  const terminationListeners = new Set<(event: AuraRenderTermination) => void>();
  const collisionListeners = new Set<(...args: unknown[]) => void>();
  const collisionUnsubs = new Map<(...args: unknown[]) => void, () => void>();

  const makePendingHandle = (entry: PendingNodeEntry): AuraRuntimeNodeHandle => {
    const live = (): AuraRuntimeNodeHandle | undefined => realApp?.nodes.get(entry.id);
    const handle = {
      get id() { return entry.id; },
      get kind() { return entry.kind; },
      get name() { return entry.name; },
      get tags() { return entry.tags; },
      get version() { return live()?.version ?? entry.version; },
      get position(): AuraVec3 { return live()?.position ?? [entry.position[0], entry.position[1], entry.position[2]]; },
      set position(v: AuraVec3) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.position = v; return; }
        entry.position[0] = v[0]; entry.position[1] = v[1]; entry.position[2] = v[2];
        entry.dirtyTransform = true; entry.version += 1;
      },
      get pivot(): AuraVec3 { return live()?.pivot ?? [entry.pivot[0], entry.pivot[1], entry.pivot[2]]; },
      get rotation(): AuraVec3 { return live()?.rotation ?? [entry.rotation[0], entry.rotation[1], entry.rotation[2]]; },
      set rotation(v: AuraVec3) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.rotation = v; return; }
        entry.rotation[0] = v[0]; entry.rotation[1] = v[1]; entry.rotation[2] = v[2];
        entry.dirtyTransform = true; entry.version += 1;
      },
      get scale(): number | AuraVec3 { return live()?.scale ?? (Array.isArray(entry.scale) ? [...entry.scale] as AuraVec3 : entry.scale); },
      set scale(v: number | AuraVec3) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.scale = v; return; }
        entry.scale = normalizeScaleValue(v);
        entry.dirtyTransform = true; entry.version += 1;
      },
      get visible() { return live()?.visible ?? entry.visible; },
      set visible(v: boolean) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.visible = v; return; }
        entry.visible = Boolean(v);
        entry.dirtyVisible = true; entry.version += 1;
      },
      setPosition(x: number, y: number, z: number) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.setPosition(x, y, z); return handle; }
        entry.position[0] = x; entry.position[1] = y; entry.position[2] = z;
        entry.dirtyTransform = true; entry.version += 1;
        return handle;
      },
      setPivot(x: number, y: number, z: number) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.setPivot(x, y, z); return handle; }
        entry.pivot[0] = x; entry.pivot[1] = y; entry.pivot[2] = z;
        entry.dirtyTransform = true; entry.version += 1;
        return handle;
      },
      translate(x: number, y: number, z: number) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.translate(x, y, z); return handle; }
        entry.position[0] += x; entry.position[1] += y; entry.position[2] += z;
        entry.dirtyTransform = true; entry.version += 1;
        return handle;
      },
      setRotation(x: number, y: number, z: number) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.setRotation(x, y, z); return handle; }
        entry.rotation[0] = x; entry.rotation[1] = y; entry.rotation[2] = z;
        entry.dirtyTransform = true; entry.version += 1;
        return handle;
      },
      setScale(value: number | AuraVec3) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.setScale(value); return handle; }
        entry.scale = normalizeScaleValue(value);
        entry.dirtyTransform = true; entry.version += 1;
        return handle;
      },
      setTransform(transform: AuraTransformSpec & { readonly pivot?: AuraVec3 }) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.setTransform(transform); return handle; }
        if (transform.position) {
          entry.position[0] = transform.position[0]; entry.position[1] = transform.position[1]; entry.position[2] = transform.position[2];
        }
        if (transform.rotation) {
          entry.rotation[0] = transform.rotation[0]; entry.rotation[1] = transform.rotation[1]; entry.rotation[2] = transform.rotation[2];
        }
        if (transform.scale !== undefined) {
          entry.scale = normalizeScaleValue(transform.scale);
        }
        if (transform.pivot) {
          entry.pivot[0] = transform.pivot[0]; entry.pivot[1] = transform.pivot[1]; entry.pivot[2] = transform.pivot[2];
        }
        entry.dirtyTransform = true; entry.version += 1;
        return handle;
      },
      setVisible(visible: boolean) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.setVisible(visible); return handle; }
        entry.visible = Boolean(visible);
        entry.dirtyVisible = true; entry.version += 1;
        return handle;
      },
      setMaterial(mat: AuraMaterialSpec) {
        const targetHandle = live();
        if (targetHandle) { targetHandle.setMaterial(mat); return handle; }
        entry.pendingMaterial = mat; entry.version += 1;
        return handle;
      },
      snapshot() {
        const targetHandle = live();
        if (targetHandle) return targetHandle.snapshot();
        return {
          id: entry.id,
          kind: entry.kind,
          name: entry.name,
          tags: entry.tags,
          position: [entry.position[0], entry.position[1], entry.position[2]] as AuraVec3,
          pivot: [entry.pivot[0], entry.pivot[1], entry.pivot[2]] as AuraVec3,
          rotation: [entry.rotation[0], entry.rotation[1], entry.rotation[2]] as AuraVec3,
          scale: Array.isArray(entry.scale) ? ([...entry.scale] as AuraVec3) : entry.scale,
          visible: entry.visible
        };
      }
    };
    return handle as unknown as AuraRuntimeNodeHandle;
  };

  const rebuildPendingNodes = (snapshot: AuraSceneSnapshot): void => {
    pendingEntries.clear();
    pendingHandles.clear();
    collectPendingRuntimeNodes(snapshot.nodes, pendingEntries);
    for (const [id, entry] of pendingEntries) {
      pendingHandles.set(id, makePendingHandle(entry));
    }
  };
  rebuildPendingNodes(currentSnapshot);

  const needsPhysics = options.physics !== undefined || sceneDeclaresPhysicsNodes(initialSnapshot.nodes);

  const bootPromise: Promise<AuraApp | undefined> = loadFullRuntime(needsPhysics).then(
    async ({ core, physicsAccess }) => {
      if (disposed) return undefined;
      const mounted = core.createAuraAppWithPhysicsWorldAccess(physicsAccess, target, {
        ...options,
        scene: currentSceneInput
      });
      if (disposed) {
        mounted.dispose();
        return undefined;
      }
      realApp = mounted;
      for (const [id, entry] of pendingEntries) {
        const targetNode = mounted.nodes.get(id);
        if (!targetNode) continue;
        if (entry.dirtyTransform) {
          targetNode.setTransform({
            position: entry.position,
            rotation: entry.rotation,
            scale: entry.scale,
            pivot: entry.pivot
          });
        }
        if (entry.dirtyVisible) targetNode.setVisible(entry.visible);
        if (entry.pendingMaterial) targetNode.setMaterial(entry.pendingMaterial);
      }
      for (const cb of frameCallbacks) {
        realUnsubs.set(cb, mounted.onFrame(cb));
      }
      for (const listener of lostListeners) mounted.onDeviceLost(listener);
      for (const listener of restoredListeners) mounted.onDeviceRestored(listener);
      if (mounted.onRenderTermination) {
        for (const listener of terminationListeners) mounted.onRenderTermination(listener);
      }
      if (mounted.physics && typeof mounted.physics.onCollision === "function") {
        for (const listener of collisionListeners) {
          const unsub = mounted.physics.onCollision(listener as never);
          if (typeof unsub === "function") collisionUnsubs.set(listener, unsub);
        }
      }
      if (pauseTouched) {
        if (paused) mounted.pause();
        else mounted.resume();
      }
      await mounted.ready();
      return mounted;
    },
    (error: unknown) => {
      bootError = error instanceof Error ? error : new Error(String(error));
      return undefined;
    }
  );
  void bootPromise.catch(() => undefined);

  const nodesFacade: AuraRuntimeNodeRegistry<AuraRuntimeNodeHandle> = {
    ids: () => (realApp ? realApp.nodes.ids() : [...pendingHandles.keys()]),
    has: (id: string) => (realApp ? realApp.nodes.has(id) : pendingHandles.has(id)),
    get: (id: string) => (realApp ? realApp.nodes.get(id) : pendingHandles.get(id)),
    require: (id: string) => {
      if (realApp) return realApp.nodes.require(id);
      const found = pendingHandles.get(id);
      if (!found) throw new Error(`Aura3D runtime node "${id}" was not found in the active scene.`);
      return found;
    },
    all: () => (realApp ? realApp.nodes.all() : [...pendingHandles.values()])
  };

  const runPendingStep = (dt: number): void => {
    const safeDt = Number.isFinite(dt) && dt >= 0 ? dt : 1 / 60;
    frameCount += 1;
    elapsedTime += safeDt;
    if (frameCallbacks.size > 0) {
      const info = {
        dt: safeDt,
        fixedDt: 1 / 60,
        time: elapsedTime,
        frame: frameCount,
        alpha: 1,
        paused,
        source: "manual" as const,
        substep: 0,
        substeps: 1
      };
      for (const cb of [...frameCallbacks]) cb(info);
    }
  };

  const fallbackBackend: AuraBackend = !target
    ? "headless"
    : options.renderer?.backend === "webgpu"
      ? "webgpu"
      : "webgl2";

  const physicsFacade = new Proxy({
    ready: async () => {
      const mounted = realApp ?? (await bootPromise);
      if (bootError) throw bootError;
      if (mounted?.physics?.ready) await mounted.physics.ready();
    },
    onCollision(listener: (...args: unknown[]) => void) {
      collisionListeners.add(listener);
      if (realApp?.physics && typeof realApp.physics.onCollision === "function") {
        const unsub = realApp.physics.onCollision(listener as never);
        if (typeof unsub === "function") collisionUnsubs.set(listener, unsub);
      }
      return () => {
        collisionListeners.delete(listener);
        const unsub = collisionUnsubs.get(listener);
        if (unsub) {
          collisionUnsubs.delete(listener);
          unsub();
        }
      };
    },
    get bodies() {
      if (realApp?.physics) return realApp.physics.bodies;
      return {
        ids: () => [],
        has: () => false,
        get: () => undefined,
        all: () => [],
        require: (id: string) => {
          throw new Error(`Aura3D physics body "${id}" is not ready yet. Await app.physics.ready() or app.ready().`);
        }
      };
    },
    step(dt = 1 / 60) {
      return realApp?.physics?.step?.(dt);
    },
    contacts() {
      return realApp?.physics?.contacts ? realApp.physics.contacts() : [];
    }
  }, {
    get(targetObj, prop, receiver) {
      if (realApp?.physics && prop !== "ready" && prop !== "onCollision") {
        const value = Reflect.get(realApp.physics as object, prop);
        if (value !== undefined) {
          return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(realApp.physics) : value;
        }
      }
      if (Reflect.has(targetObj, prop)) return Reflect.get(targetObj, prop, receiver);
      return undefined;
    }
  });

  const base = {
    get canvas() { return realApp?.canvas; },
    get scene() { return realApp ? realApp.scene : currentSnapshot; },
    get backend(): AuraBackend { return realApp ? realApp.backend : fallbackBackend; },
    get nodes() { return nodesFacade; },
    get runtime() {
      return realApp ? realApp.runtime : { paused, frame: frameCount, time: elapsedTime, fps: 60, dt: 1 / 60 };
    },
    get compute() {
      return realApp?.compute;
    },
    get physics() {
      return realApp ? realApp.physics : (physicsFacade as unknown as AuraApp["physics"]);
    },
    setScene(next: AuraSceneBuilder | AuraSceneSnapshot) {
      currentSceneInput = next;
      currentSnapshot = normalizeMinimalSnapshot(next);
      if (realApp) {
        realApp.setScene(next);
        return;
      }
      rebuildPendingNodes(currentSnapshot);
    },
    onFrame(cb: AuraFrameCallback) {
      frameCallbacks.add(cb);
      if (realApp) {
        const unsub = realApp.onFrame(cb);
        realUnsubs.set(cb, unsub);
        return () => {
          frameCallbacks.delete(cb);
          realUnsubs.delete(cb);
          unsub();
        };
      }
      return () => {
        frameCallbacks.delete(cb);
        const unsub = realUnsubs.get(cb);
        if (unsub) {
          realUnsubs.delete(cb);
          unsub();
        }
      };
    },
    offFrame(cb: AuraFrameCallback) {
      frameCallbacks.delete(cb);
      const unsub = realUnsubs.get(cb);
      if (unsub) {
        realUnsubs.delete(cb);
        unsub();
      } else if (realApp) {
        realApp.offFrame(cb);
      }
    },
    pause() {
      paused = true;
      pauseTouched = true;
      realApp?.pause();
    },
    resume() {
      paused = false;
      pauseTouched = true;
      realApp?.resume();
    },
    advance(dt = 1 / 60) {
      if (disposed) return;
      if (realApp) { realApp.advance(dt); return; }
      runPendingStep(dt);
    },
    step(dt = 1 / 60) {
      if (disposed) return;
      if (realApp) { realApp.step(dt); return; }
      runPendingStep(dt);
    },
    async stepAsync(dt = 1 / 60): Promise<void> {
      if (disposed) throw new Error("Aura3D app was disposed.");
      const mounted = realApp ?? (await bootPromise);
      if (bootError) throw bootError;
      if (!mounted || disposed) throw new Error("Aura3D app is unavailable.");
      return mounted.stepAsync(dt);
    },
    async ready(): Promise<void> {
      await bootPromise;
    },
    async readiness(opts?: AuraReadinessOptions): Promise<AuraReadyOutcome> {
      const mounted = realApp ?? (await bootPromise);
      if (disposed) return { state: "disposed", revision: 1 } as unknown as AuraReadyOutcome;
      if (bootError || !mounted) {
        return { state: "failed", revision: 1, error: bootError ?? new Error("Aura3D runtime failed to load.") } as unknown as AuraReadyOutcome;
      }
      return mounted.readiness(opts);
    },
    async readyStrict(opts?: AuraReadinessOptions): Promise<Extract<AuraReadyOutcome, { readonly state: "ready" }>> {
      const mounted = realApp ?? (await bootPromise);
      if (disposed) throw new Error("Aura3D app was disposed.");
      if (bootError) throw bootError;
      if (!mounted) throw new Error("Aura3D runtime failed to load.");
      return mounted.readyStrict(opts);
    },
    onDeviceLost(listener: () => void) {
      lostListeners.add(listener);
      const unsub = realApp?.onDeviceLost(listener);
      return () => {
        lostListeners.delete(listener);
        unsub?.();
      };
    },
    onDeviceRestored(listener: () => void) {
      restoredListeners.add(listener);
      const unsub = realApp?.onDeviceRestored(listener);
      return () => {
        restoredListeners.delete(listener);
        unsub?.();
      };
    },
    deviceLost() {
      return realApp ? realApp.deviceLost() : false;
    },
    contextLossSupport() {
      return realApp?.contextLossSupport ? realApp.contextLossSupport() : { loss: false, restore: false, method: "none" as const };
    },
    forceContextLoss() {
      return realApp?.forceContextLoss ? realApp.forceContextLoss() : false;
    },
    forceContextRestore() {
      return realApp?.forceContextRestore ? realApp.forceContextRestore() : false;
    },
    onShaderError(listener: (failure: unknown) => void) {
      let realUnsub: (() => void) | undefined;
      let active = true;
      if (realApp?.onShaderError) {
        realUnsub = realApp.onShaderError(listener as never);
      } else {
        void bootPromise.then((mounted) => {
          if (active && mounted?.onShaderError) {
            realUnsub = mounted.onShaderError(listener as never);
          }
        });
      }
      return () => {
        active = false;
        realUnsub?.();
      };
    },
    onRenderTermination(listener: (event: AuraRenderTermination) => void) {
      terminationListeners.add(listener);
      const unsub = realApp?.onRenderTermination?.(listener);
      return () => {
        terminationListeners.delete(listener);
        unsub?.();
      };
    },
    renderTermination() {
      return realApp?.renderTermination?.();
    },
    diagnostics(): AuraDiagnostics {
      if (realApp) return realApp.diagnostics();
      return {
        backend: fallbackBackend,
        errors: bootError ? [bootError.message] : [],
        warnings: [],
        stats: { frame: frameCount, drawCalls: 0, triangles: 0 }
      } as unknown as AuraDiagnostics;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      realApp?.dispose();
      frameCallbacks.clear();
      realUnsubs.clear();
      lostListeners.clear();
      restoredListeners.clear();
      terminationListeners.clear();
    },
    async disposeAsync(): Promise<void> {
      if (disposed) return;
      disposed = true;
      if (realApp) await realApp.disposeAsync();
      else {
        const mounted = await bootPromise;
        await mounted?.disposeAsync();
      }
      frameCallbacks.clear();
      realUnsubs.clear();
      lostListeners.clear();
      restoredListeners.clear();
      terminationListeners.clear();
    }
  };

  return new Proxy(base as unknown as AuraApp, {
    get(targetObj, prop, receiver) {
      if (Reflect.has(targetObj, prop)) {
        return Reflect.get(targetObj, prop, receiver);
      }
      if (realApp) {
        const value = Reflect.get(realApp as object, prop);
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(realApp) : value;
      }
      return undefined;
    }
  });
}

export function createAuraApp(target: AuraAppTarget, options: AuraCreateAppOptions): AuraApp {
  const snapshot = normalizeMinimalSnapshot(options.scene);
  if (target != null && isMinimalDirectWebGL2Scene(snapshot, options)) {
    return createDirectWebGL2Kernel(target, snapshot, options);
  }
  if (cachedCoreModule && cachedLanesLoaded) {
    const registered = (globalThis as Record<symbol, PhysicsWorldAccess | undefined>)[DEFAULT_PHYSICS_ACCESS_KEY];
    const access = registered ?? cachedPhysicsAccess ?? createOnDemandPhysicsAccess();
    return cachedCoreModule.createAuraAppWithPhysicsWorldAccess(access, target, options);
  }
  return createDeferredFullAuraApp(target, snapshot, options);
}
