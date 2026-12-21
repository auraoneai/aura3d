// `app.readiness()` / `app.readyStrict()` outcome helpers shared by the core app and the lazily booting
// `createAuraApp` facade, so both answer with the same codes and the same strict errors. A dependency-free leaf.
import type { AuraReadyOutcome } from "../nodes/types/runtime.js";

/** A safe readiness code from an error's `code` (word characters, dots and dashes), else `fallback`. */
export function readinessErrorCode(error: unknown, fallback = "renderer-mount-failed"): string {
  try {
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === "string" && /^[\w.-]{1,80}$/.test(code)) return code;
  } catch { /* A hostile error getter is not a reason to lose readiness. */ }
  return fallback;
}

/** `readyStrict()` from a readiness outcome: the ready outcome itself, or the typed error for every other state. */
export function readyStrictOutcome(outcome: AuraReadyOutcome): Extract<AuraReadyOutcome, { readonly state: "ready" }> {
  if (outcome.state === "ready") return outcome;
  const message = outcome.state === "failed" ? outcome.message : `Aura3D readiness ${outcome.state}.`;
  const error = new Error(message);
  error.name = outcome.state === "cancelled" ? "AbortError" : "AuraReadinessError";
  Object.assign(error, { code: outcome.state === "failed" ? outcome.code : outcome.state });
  throw error;
}
