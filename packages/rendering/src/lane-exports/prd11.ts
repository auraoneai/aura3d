/**
 * Side-effect-free exports and explicit registrar for rendering lane prd11
 * (telemetry, render-target pool, resource registry, batching, quality governor, context restore).
 */

import { frameStatsSlot, renderTargetPoolSlot, type DeviceCounters, type FrameStatsSample } from "../contracts/device";
import { resourceRegistrySlot } from "../contracts/rendererFactory";
import { registerFrameContributor, type FrameContributorContext } from "../contracts/frameGraph";
import type { AuraQualityTierSettings } from "../contracts/quality";
import type { QrFlags } from "../contracts/core";
import { BaseRenderPass, type RenderPassContext } from "../RenderPass";
import { RenderDeviceError, type RenderDevice } from "../RenderDevice";
import { resourceDisposalPending } from "../ResourceLifecycle";
import { setRendererQrFlags } from "../renderer/FrameGraph";
import { FrameStats, diffDeviceCounters } from "../quality/FrameStats";
import { attachFrameInspectionCancel, commitFrameInspectionView, pauseFrameInspectionRange } from "../quality/FrameInspectionTiming";
import { frameStatsForDevice } from "../quality/DeviceProbe";
import { RenderTargetPool } from "../resources/RenderTargetPool";
import { beginPrd11CounterFrame, installPrd11DeviceCounters, webgl2DeviceHost } from "../webgl2/Counters";
import { prd11BatchingFrameContributor, prd11LatestBatchPlanReport } from "../renderer/CullingBatching";
import { registerPrd11DrawIdShader } from "../batching/shaders/drawId.glsl";
import { registerPrd11InstanceEmissiveShader } from "../batching/shaders/instanceEmissive.glsl";
import { prd11TickQualityControllers } from "../quality/QualityController";
import { sharedResourceRegistry } from "../resources/ResourceRegistry";
import { installDeviceRestoreRebuild } from "../renderer/DeviceLifecycle";

/** Everything the `frame`/`quality`/`renderer.batching` diagnostics sections need, keyed by device. */
export interface Prd11FrameTelemetry {
  readonly device: RenderDevice;
  readonly stats: FrameStats;
  lastSample: FrameStatsSample | null;
  /** Counters at the last completed frame boundary (per-frame fields = that frame's totals). */
  counters: DeviceCounters | null;
  countersDelta: DeviceCounters | null;
  width: number;
  height: number;
  frameIndex: number;
  tier: AuraQualityTierSettings | null;
}

const telemetryByDevice = new WeakMap<RenderDevice, Prd11FrameTelemetry>();
let latestTelemetry: Prd11FrameTelemetry | null = null;

export function prd11TelemetryForDevice(device: RenderDevice): Prd11FrameTelemetry {
  const existing = telemetryByDevice.get(device);
  if (existing) return existing;
  const telemetry: Prd11FrameTelemetry = {
    device,
    stats: frameStatsForDevice(device, 240),
    lastSample: null,
    counters: null,
    countersDelta: null,
    width: 0,
    height: 0,
    frameIndex: 0,
    tier: null
  };
  telemetryByDevice.set(device, telemetry);
  return telemetry;
}

/** Telemetry of the device that rendered most recently; `null` before any tier-flagged frame. */
export function prd11LatestTelemetry(): Prd11FrameTelemetry | null {
  return latestTelemetry;
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

interface FrameStatsTicket {
  readonly telemetry: Prd11FrameTelemetry;
  readonly handle: object;
  readonly blackboard: object;
  readonly sequence: number;
  inspectionBinding?: object;
}

const frameTickets = new WeakMap<object, FrameStatsTicket>();
const frameAttempts = new WeakMap<object, object>();
const telemetrySequence = new WeakMap<Prd11FrameTelemetry, number>();
const completedTelemetrySequence = new WeakMap<Prd11FrameTelemetry, number>();

class FrameStatsEndPass extends BaseRenderPass {
  constructor(private readonly ticket: FrameStatsTicket) {
    super("prd11.frameStats.end", [], []);
  }

  execute(_ctx: RenderPassContext): void {
    const { blackboard, telemetry, handle, sequence } = this.ticket;
    if (frameTickets.get(blackboard) !== this.ticket) return;
    frameTickets.delete(blackboard);
    const sample = telemetry.stats.endTracked(handle);
    if (!sample) return;

    if (this.ticket.inspectionBinding && !frameTickets.has(blackboard)) {
      commitFrameInspectionView(blackboard, sample, telemetry.stats, this.ticket.inspectionBinding);
    }

    if (sequence <= (completedTelemetrySequence.get(telemetry) ?? 0)) return;
    const counters = telemetry.device.counters?.() ?? null;
    if (sequence <= (completedTelemetrySequence.get(telemetry) ?? 0)) return;
    const previous = telemetry.counters;
    telemetry.counters = counters;
    telemetry.countersDelta = counters && previous ? diffDeviceCounters(previous, counters) : counters;
    telemetry.lastSample = sample;
    completedTelemetrySequence.set(telemetry, sequence);
    latestTelemetry = telemetry;
  }
}

const renderTargetPools = new WeakMap<RenderDevice, RenderTargetPool>();
const retiredRenderTargetDevices = new WeakSet<RenderDevice>();

interface PoolDisposal {
  readonly pool: RenderTargetPool;
  readonly registry: ReturnType<typeof sharedResourceRegistry>;
  unregistered: boolean;
  disposed: boolean;
  disposing: boolean;
}

interface DeviceDisposalAttempt {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
  state: "pending" | "resolved" | "rejected";
  observing: boolean;
}

function deviceDisposalAttempt(): DeviceDisposalAttempt {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((accept, fail) => { resolve = accept; reject = fail; });
  void promise.catch(() => {});
  return { promise, resolve, reject, state: "pending", observing: false };
}

interface DeviceDisposal {
  started: boolean;
  disposing: boolean;
  nativeDisposed: boolean;
  attempt?: DeviceDisposalAttempt;
  finish?: () => void;
  pool?: PoolDisposal;
  restore?: { readonly unsubscribe: () => void; disposed: boolean };
}

const deviceDisposals = new WeakMap<RenderDevice, DeviceDisposal>();

function deviceDisposalFor(device: RenderDevice): DeviceDisposal {
  const existing = deviceDisposals.get(device);
  if (existing) return existing;
  const state: DeviceDisposal = { started: false, disposing: false, nativeDisposed: false };
  const originalDispose = device.dispose.bind(device);
  const nativeWhenDisposed = device.whenDisposed?.bind(device);
  let prototype: object | null = device;
  let descriptor: PropertyDescriptor | undefined;
  while (prototype && !descriptor) {
    descriptor = Object.getOwnPropertyDescriptor(prototype, resourceDisposalPending);
    prototype = Object.getPrototypeOf(prototype) as object | null;
  }
  let nativePendingValue: unknown = descriptor && "value" in descriptor ? descriptor.value : undefined;
  const nativePending = (): boolean => descriptor?.get
    ? descriptor.get.call(device) === true
    : nativePendingValue === true;
  const cleanupFinished = (): boolean => state.started && !state.disposing && state.nativeDisposed
    && (!state.restore || state.restore.disposed)
    && (!state.pool || (state.pool.unregistered && state.pool.disposed && !state.pool.disposing
      && !state.pool.pool[resourceDisposalPending]))
    && !nativePending();
  const finished = (): boolean => cleanupFinished() && state.attempt?.state === "resolved";
  const finish = (): void => {
    if (finished() && state.pool && renderTargetPools.get(device) === state.pool.pool) {
      renderTargetPools.delete(device);
    }
  };
  state.finish = finish;
  const rejectAttempt = (attempt: DeviceDisposalAttempt, error: unknown): void => {
    if (attempt.state !== "pending") return;
    attempt.state = "rejected";
    attempt.reject(error);
  };
  const resolveAttempt = (attempt: DeviceDisposalAttempt): void => {
    if (attempt.state !== "pending") return;
    if (!cleanupFinished()) throw new RenderDeviceError("Render device disposal is incomplete.", "DISPOSAL_INCOMPLETE");
    attempt.state = "resolved";
    try {
      finish();
      if (state.attempt !== attempt || !finished()) {
        throw new RenderDeviceError("Render device disposal is incomplete.", "DISPOSAL_INCOMPLETE");
      }
    } catch (error) {
      attempt.state = "pending";
      throw error;
    }
    attempt.resolve();
  };
  const observeAttempt = (attempt: DeviceDisposalAttempt): void => {
    if (attempt.state !== "pending" || attempt.observing) return;
    attempt.observing = true;
    try {
      const pending: Promise<void>[] = [];
      if (nativeWhenDisposed) {
        try {
          const receipt = nativeWhenDisposed().catch((error: unknown) => {
            if (state.attempt === attempt) state.nativeDisposed = false;
            throw error;
          });
          void receipt.catch(() => {});
          pending.push(receipt);
        } catch (error) {
          state.nativeDisposed = false;
          throw error;
        }
      }
      if (state.pool && (state.pool.disposed || state.pool.disposing)) {
        pending.push(state.pool.pool.whenDisposed());
      }
      void Promise.all(pending).then(() => {
        if (attempt.state !== "pending") return;
        try { resolveAttempt(attempt); } catch (error) { rejectAttempt(attempt, error); }
      }, (error: unknown) => rejectAttempt(attempt, error));
    } catch (error) {
      rejectAttempt(attempt, error);
    }
  };

  device.whenDisposed = (): Promise<void> => {
    if (!state.started) {
      return nativeWhenDisposed?.()
        ?? Promise.reject(new RenderDeviceError("Render device disposal has not started.", "DISPOSAL_NOT_STARTED"));
    }
    const attempt = state.attempt;
    if (!attempt) return Promise.reject(new RenderDeviceError("Render device disposal is incomplete.", "DISPOSAL_INCOMPLETE"));
    if (attempt.state === "resolved" && (!finished()
      || (device as RenderDevice & { readonly [resourceDisposalPending]?: boolean })[resourceDisposalPending] === true)) {
      return Promise.reject(new RenderDeviceError("Render device disposal requires another attempt.", "DISPOSAL_INCOMPLETE"));
    }
    return attempt.promise.then(() => {
      if ((device as RenderDevice & { readonly [resourceDisposalPending]?: boolean })[resourceDisposalPending] === true) {
        throw new RenderDeviceError("Render device disposal is incomplete.", "DISPOSAL_INCOMPLETE");
      }
    });
  };

  const ownPending = Object.getOwnPropertyDescriptor(device, resourceDisposalPending);
  if (!ownPending || ownPending.configurable) {
    Object.defineProperty(device, resourceDisposalPending, {
      configurable: true,
      enumerable: ownPending?.enumerable ?? false,
      get: () => (state.started && !finished()) || nativePending(),
      ...(descriptor?.set
        ? { set: (value: unknown) => descriptor!.set!.call(device, value) }
        : descriptor && "value" in descriptor && descriptor.writable
          ? { set: (value: unknown) => { nativePendingValue = value; } }
          : {})
    });
  }

  device.dispose = (): void => {
    if (state.disposing || finished()) return;
    if (!state.attempt || state.attempt.state === "rejected" || state.attempt.state === "resolved") {
      state.attempt = deviceDisposalAttempt();
    }
    const attempt = state.attempt;
    state.started = true;
    retiredRenderTargetDevices.add(device);
    state.disposing = true;
    const errors: unknown[] = [];
    try {
      if (state.restore && !state.restore.disposed) {
        try { state.restore.unsubscribe(); state.restore.disposed = true; } catch (error) { errors.push(error); }
      }
      const owned = state.pool;
      if (owned && !owned.unregistered) {
        try { owned.registry.unregister(owned.pool); owned.unregistered = true; } catch (error) { errors.push(error); }
      }
      let nativeAttempted = false;
      if (!state.nativeDisposed || nativePending()) {
        nativeAttempted = true;
        try {
          originalDispose();
          state.nativeDisposed = device.disposed;
        } catch (error) {
          state.nativeDisposed = false;
          errors.push(error);
        }
      }
      if (owned && (!owned.disposed || owned.pool[resourceDisposalPending]) && !owned.disposing) {
        try {
          if (nativeAttempted && device.kind === "webgpu" && device.disposed) {
            owned.pool.dispose({ deviceDisposalAttempted: true });
          } else {
            owned.pool.dispose();
          }
        } catch (error) {
          if (error instanceof AggregateError) errors.push(...error.errors);
          else errors.push(error);
        }
      }
    } finally {
      state.disposing = false;
    }
    if (errors.length) {
      const error = new AggregateError(errors, "Render device disposal failed.");
      rejectAttempt(attempt, error);
      throw error;
    }
    try {
      if (cleanupFinished() && (!nativeWhenDisposed || descriptor?.get !== undefined)) {
        resolveAttempt(attempt);
      } else {
        observeAttempt(attempt);
      }
    } catch (error) {
      rejectAttempt(attempt, error);
      throw error;
    }
  };
  deviceDisposals.set(device, state);
  return state;
}

function retainPoolForDevice(device: RenderDevice, pool: RenderTargetPool, registry: ReturnType<typeof sharedResourceRegistry>): void {
  const state = deviceDisposalFor(device);
  const owned: PoolDisposal = { pool, registry, unregistered: false, disposed: false, disposing: false };
  state.pool = owned;
  const dispose = pool.dispose.bind(pool);
  pool.dispose = (options): void => {
    if (owned.disposing) return;
    owned.disposing = true;
    try {
      dispose(options);
      owned.disposed = true;
      void pool.whenDisposed().then(() => state.finish?.(), () => {});
    } finally { owned.disposing = false; }
    state.finish?.();
  };
}

export function prd11RenderTargetPoolFor(device: RenderDevice): RenderTargetPool {
  if (device.disposed || retiredRenderTargetDevices.has(device)) {
    throw new RenderDeviceError("Cannot create a target pool for a disposed device.", "DISPOSED_DEVICE");
  }
  const existing = renderTargetPools.get(device);
  if (existing) return existing;
  const pool = new RenderTargetPool(device);
  renderTargetPools.set(device, pool);
  const registry = sharedResourceRegistry();
  registry.register(pool, {
    kind: "a3d-prd11-rt-pool",
    device,
    rebuild: () => { if (!retiredRenderTargetDevices.has(device)) pool.rebuildForRestore(); }
  });
  retainPoolForDevice(device, pool, registry);
  return pool;
}

const restoreInstalled = new WeakSet<RenderDevice>();
let registered = false;

export function registerPrd11RenderingLane(): void {
  if (registered) return;
  registered = true;

  if (!frameStatsSlot.provided) frameStatsSlot.provide((capacity = 240) => new FrameStats(capacity));
  if (!renderTargetPoolSlot.provided) renderTargetPoolSlot.provide(prd11RenderTargetPoolFor);
  if (!resourceRegistrySlot.provided) resourceRegistrySlot.provide(() => sharedResourceRegistry());

  registerPrd11DrawIdShader();
  registerPrd11InstanceEmissiveShader();

  registerFrameContributor({
    id: "prd11.frameStats",
    owner: "prd11",
    flag: "A3D_QR_TIERS",
    phases: ["collect", "after-output"],
    order: -1000,
    collect(items, ctx: FrameContributorContext) {
      const blackboard = ctx.blackboard;
      const attempt = {};
      frameAttempts.set(blackboard, attempt);
      const previousTicket = frameTickets.get(blackboard);
      if (previousTicket) {
        frameTickets.delete(blackboard);
        previousTicket.telemetry.stats.cancelTracked(previousTicket.handle);
      }
      if (frameAttempts.get(blackboard) !== attempt) return items;
      const telemetry = prd11TelemetryForDevice(ctx.device);
      installPrd11DeviceCounters(ctx.device);
      beginPrd11CounterFrame(ctx.device);
      telemetry.width = ctx.width;
      telemetry.height = ctx.height;
      telemetry.frameIndex = ctx.frameIndex;
      telemetry.tier = ctx.tier;
      const sequence = (telemetrySequence.get(telemetry) ?? 0) + 1;
      telemetrySequence.set(telemetry, sequence);
      pauseFrameInspectionRange(blackboard);
      const handle = telemetry.stats.beginTracked(nowMs());
      if (frameAttempts.get(blackboard) !== attempt) {
        telemetry.stats.cancelTracked(handle);
        return items;
      }
      const ticket: FrameStatsTicket = { telemetry, handle, blackboard, sequence };
      frameTickets.set(blackboard, ticket);
      ticket.inspectionBinding = attachFrameInspectionCancel(blackboard, () => {
        if (frameTickets.get(blackboard) !== ticket) return;
        frameTickets.delete(blackboard);
        if (frameAttempts.get(blackboard) === attempt) frameAttempts.delete(blackboard);
        telemetry.stats.cancelTracked(handle);
      });
      latestTelemetry = telemetry;
      return items;
    },
    passes(phase, ctx: FrameContributorContext) {
      if (phase !== "after-output") return [];
      const ticket = frameTickets.get(ctx.blackboard);
      if (!ticket || ticket.telemetry.device !== ctx.device) return [];
      return [new FrameStatsEndPass(ticket)];
    }
  });

  registerFrameContributor(prd11BatchingFrameContributor);

  registerFrameContributor({
    id: "prd11.governor",
    owner: "prd11",
    flag: "A3D_QR_TIERS_GOVERNOR",
    phases: ["collect"],
    order: 950,
    collect(items, ctx: FrameContributorContext) {
      const last = prd11TelemetryForDevice(ctx.device).lastSample;
      if (last) {
        prd11TickQualityControllers(ctx.device.probe, last.intervalMs, last.gpuMs);
      } else {
        prd11TickQualityControllers(ctx.device.probe, 0, null);
      }
      return items;
    }
  });

  registerFrameContributor({
    id: "prd11.contextRestore",
    owner: "prd11",
    flag: "A3D_QR_TIERS",
    phases: ["collect"],
    order: -990,
    collect(items, ctx: FrameContributorContext) {
      if (ctx.device.disposed || retiredRenderTargetDevices.has(ctx.device)) return items;
      if (!restoreInstalled.has(ctx.device)) {
        if (!webgl2DeviceHost(ctx.device)?.lifecycle) return items;
        restoreInstalled.add(ctx.device);
        const unsubscribe = installDeviceRestoreRebuild(ctx.device, {
          registry: sharedResourceRegistry(),
          flags: ctx.flags
        });
        deviceDisposalFor(ctx.device).restore = { unsubscribe, disposed: false };
      }
      return items;
    }
  });
}

/**
 * @deprecated T11-GLOBALFLAGS: writes the global last-writer-wins store and so
 * arms every app on the page. The engine no longer calls it; renderers take
 * per-device flags through `Renderer.create({ qrFlags })` (T0-28). Kept one
 * release for external callers.
 */
export function prd11SetRendererQrFlags(flags: QrFlags): void {
  setRendererQrFlags(flags);
}

export { prd11LatestBatchPlanReport };

export {
  AuraQuality,
  prd11LatestQualityDiagnostics,
  registerAuraQualityController
} from "../quality/QualityController";
export type { AuraQualityControllerEnv, QualityDiagnostics } from "../quality/QualityController";
export {
  RUNTIME_QUALITY_LADDER,
  RuntimeQualityGovernor,
  bindRuntimeQualityDevice,
  clearRuntimeQualityState,
  ensureRuntimeQualityState,
  runtimeQualityDeviceStateFor,
  runtimeQualityStateFor
} from "../quality/RuntimeQualityGovernor";
export type {
  RuntimeQualityCanvasState,
  RuntimeQualityGovernorOptions,
  RuntimeQualityRung,
  RuntimeQualityRungAllocation,
  RuntimeQualitySample,
  RuntimeQualityStepResult
} from "../quality/RuntimeQualityGovernor";

export { ResourceRegistry, sharedResourceRegistry } from "../resources/ResourceRegistry";
export type { ResourceDescriptor } from "../resources/ResourceRegistry";
export { retainDecodedSourcesForRestore } from "../quality/RetentionPolicy";
export { installDeviceRestoreRebuild } from "../renderer/DeviceLifecycle";
export type { DeviceRestoreRebuildOptions } from "../renderer/DeviceLifecycle";
