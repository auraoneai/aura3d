// Controllers waiting for a flag-on app: the part of pendingGameEffects.ts the app facade reads at startup.
import type { AuraApp } from "../nodes/types.js";

export interface PendingGameEffects {
  readonly label: string;
  readonly bind: (app: AuraApp) => void;
}

export const pendingGameEffects = new Set<PendingGameEffects>();

/** True while a `createGameEffects()` controller waits for a flag-on app to adopt it. */
export function hasPendingGameEffects(): boolean {
  return pendingGameEffects.size > 0;
}
