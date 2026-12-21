import type { AuraApp } from "../nodes/types.js";

export interface PendingGameEffects {
  readonly label: string;
  readonly bind: (app: AuraApp) => void;
}

const liveApps = new Set<AuraApp>();
const flagOnByApp = new WeakMap<AuraApp, boolean>();
const pendingGameEffects = new Set<PendingGameEffects>();
let gameEffectsUnboundReason: string | null = null;
let noteUnboundDiagnostic: ((app: AuraApp, label: string, reason: string) => void) | undefined;

export function setPendingGameEffectsDiagnosticSink(
  sink: (app: AuraApp, label: string, reason: string) => void
): void {
  noteUnboundDiagnostic = sink;
}

export function registerLivePrd07App(app: AuraApp, flagOn: boolean): void {
  flagOnByApp.set(app, flagOn);
  liveApps.add(app);
  adoptPendingGameEffects();
}

export function unregisterLivePrd07App(app: AuraApp): void {
  liveApps.delete(app);
  flagOnByApp.delete(app);
}

export function registerPendingGameEffects(rec: PendingGameEffects): void {
  pendingGameEffects.add(rec);
  adoptGameEffects(rec);
}

function adoptGameEffects(rec: PendingGameEffects): void {
  const flagOn = [...liveApps].filter((a) => flagOnByApp.get(a) === true);
  if (flagOn.length === 1) {
    pendingGameEffects.delete(rec);
    rec.bind(flagOn[0]!);
    gameEffectsUnboundReason = null;
    return;
  }
  if (liveApps.size === 0) return;
  const reason = `game-effects "${rec.label}" cannot bind: ${flagOn.length} flag-on apps live`;
  gameEffectsUnboundReason = reason;
  for (const app of liveApps) {
    noteUnboundDiagnostic?.(app, rec.label, reason);
  }
}

export function adoptPendingGameEffects(): void {
  for (const rec of [...pendingGameEffects]) adoptGameEffects(rec);
}

/** True while a `createGameEffects()` controller waits for a flag-on app to adopt it. */
export function hasPendingGameEffects(): boolean {
  return pendingGameEffects.size > 0;
}

export function gameEffectsUnbound(): string | null {
  return gameEffectsUnboundReason;
}

/** True when this app's effects extension ran under A3D_QR_VFX (real API). */
export function prd07FlagOnFor(app: object): boolean {
  return flagOnByApp.get(app as AuraApp) === true;
}

export function unregisterPendingGameEffects(rec: PendingGameEffects): void {
  pendingGameEffects.delete(rec);
}

/** Test hook — clears live apps + pending controllers between cases. */
export function resetPrd07AppRegistry(): void {
  liveApps.clear();
  pendingGameEffects.clear();
  gameEffectsUnboundReason = null;
}
