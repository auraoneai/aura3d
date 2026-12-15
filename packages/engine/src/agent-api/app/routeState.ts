import type { AuraSceneSnapshot } from "../nodes/types.js";
import type { MutableDiagnostics } from "../diagnostics.js";
import { snapshotDiagnostics } from "../diagnostics.js";

/*
 * Apps that published the legacy page-global route state (body dataset + window.__AURA3D_ROUTE_READY__).
 * Embedded instances opt out with `routeState: false`; the rest are tracked so the page globals are
 * cleared when the last publisher is disposed instead of outliving every app.
 */
const routePublishers = new Set<MutableDiagnostics>();
const settled = new Map<MutableDiagnostics, { status: "ready" | "error"; snapshot: AuraSceneSnapshot }>();
let active: MutableDiagnostics | undefined;

/** Marks `owner` as a publisher of page-global route state. Called once per app that has not opted out. */
export function enrollRouteState(owner: MutableDiagnostics): void {
  // A new publisher must not inherit a stopped game shell's marker.
  if (!routePublishers.size && typeof document !== "undefined") {
    const dataset = document.body?.dataset;
    if (dataset?.aura3dReady === "false") delete dataset.aura3dReady;
  }
  routePublishers.add(owner);
}

/** Stops `owner` publishing and clears the page globals when it was the last publisher. */
export function releaseRouteState(owner: MutableDiagnostics): void {
  if (!routePublishers.delete(owner)) return;
  resetRouteState(owner);
  // A background shell can set the page marker to false in its termination
  // listener even when the published scene belongs to another app.
  if (!routePublishers.size || typeof document === "undefined") return;
  const dataset = document.body?.dataset;
  if (dataset?.aura3dReady !== "false") return;
  if (active) dataset.aura3dReady = settled.get(active)!.status === "ready" ? "true" : "error";
  else delete dataset.aura3dReady;
}

/** Withdraw a superseded frame. Restore the most recently settled live peer, if any. */
export function resetRouteState(owner: MutableDiagnostics): void {
  settled.delete(owner);
  if (owner !== active) return;
  active = undefined;
  for (const peer of settled.keys()) active = peer;
  if (active) {
    const prior = settled.get(active)!;
    publish(prior.status, prior.snapshot, active);
    return;
  }
  if (typeof document !== "undefined" && document.body) {
    const dataset = document.body.dataset;
    // The engine publishes true/error. An explicit false belongs to the
    // shell and signals a completed shutdown only on the final release.
    if (routePublishers.size || dataset.aura3dReady !== "false") delete dataset.aura3dReady;
    delete dataset.aura3dDrawCalls;
    delete dataset.aura3dRuntimeBackend;
    delete dataset.aura3dRendererMode;
  }
  if (typeof window !== "undefined") delete (window as unknown as { __AURA3D_ROUTE_READY__?: unknown }).__AURA3D_ROUTE_READY__;
}

export function markRouteReady(snapshot: AuraSceneSnapshot, diagnostics: MutableDiagnostics): void {
  markRouteState("ready", snapshot, diagnostics);
}

export function markRouteError(snapshot: AuraSceneSnapshot, diagnostics: MutableDiagnostics): void {
  markRouteState("error", snapshot, diagnostics);
}

/** Only the app whose scene is published can refresh its live counters. */
export function updateRouteDiagnostics(diagnostics: MutableDiagnostics): void {
  if (active !== diagnostics) return;
  if (typeof document !== "undefined" && document.body?.dataset.aura3dReady !== undefined) {
    // Backend and mode are constants of a mount and are written by markRouteState; reading them here
    // would force the full renderer report to be rebuilt every frame.
    // Written every frame, but the value is usually the same as last frame's: a DOM attribute write (mutation record,
    // style invalidation) is only worth issuing when the number changed.
    const drawCalls = String(diagnostics.drawCalls);
    const dataset = document.body.dataset;
    if (dataset.aura3dDrawCalls !== drawCalls) dataset.aura3dDrawCalls = drawCalls;
  }
}

function markRouteState(status: "ready" | "error", snapshot: AuraSceneSnapshot, diagnostics: MutableDiagnostics): void {
  // An app that opted out (`routeState: false`) or was already disposed never writes the page globals.
  if (!routePublishers.has(diagnostics)) return;
  settled.delete(diagnostics);
  settled.set(diagnostics, { status, snapshot });
  active = diagnostics;
  publish(status, snapshot, diagnostics);
}

function publish(status: "ready" | "error", snapshot: AuraSceneSnapshot, diagnostics: MutableDiagnostics): void {
  if (typeof document !== "undefined" && document.body) {
    document.body.dataset.aura3dReady = status === "ready" ? "true" : "error";
    document.body.dataset.aura3dDrawCalls = String(diagnostics.drawCalls);
    document.body.dataset.aura3dRuntimeBackend = diagnostics.renderer.runtime.backend;
    document.body.dataset.aura3dRendererMode = diagnostics.renderer.rendererMode;
  }
  if (typeof window !== "undefined") {
    (window as unknown as { __AURA3D_ROUTE_READY__?: unknown }).__AURA3D_ROUTE_READY__ = {
      status,
      scene: snapshot,
      diagnostics: snapshotDiagnostics(diagnostics)
    };
  }
}
