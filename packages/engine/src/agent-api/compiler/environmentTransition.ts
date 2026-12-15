import type { EnvironmentProbe } from "@aura3d/rendering/contracts";
import type { AuraAssetRef } from "../nodes/types.js";
import type { AuraEnvironmentSwapOptions } from "../../contracts/lighting.js";
import { resolveHdriSource, type RuntimeHdriSource } from "../nodes/hdriSource.js";

export interface EnvironmentTransition {
  readonly texture: AuraAssetRef<"texture">;
  readonly reflectionTexture?: AuraAssetRef<"texture">;
  readonly url: string;
  readonly background?: boolean;
  readonly intensity?: number;
  readonly rotation?: number;
  readonly seconds: number;
  readonly throughBlack: boolean;
  phase: "loading" | "blend" | "fade-out" | "fade-in" | "complete" | "failed";
  start?: number;
  weight: number;
  gain: number;
  /** Owned by the mounted scene until promoted or cancelled. */
  preload?: { readonly cache: object; probe?: EnvironmentProbe; failed?: boolean };
}

export function createEnvironmentTransition(source: RuntimeHdriSource, opts: AuraEnvironmentSwapOptions = {}): EnvironmentTransition {
  const typed = source && typeof source === "object" && ("kind" in source || "type" in source || "id" in source);
  if (!opts || typeof opts !== "object" || "url" in opts || "texture" in opts || "reflectionUrl" in opts ||
    (typed ? "reflectionUrl" in source || "texture" in source || "reflectionTexture" in source : opts.reflectionTexture !== undefined)) {
    throw Object.assign(new TypeError("HDRI_SOURCE_INVALID: runtime texture references cannot be mixed with URL options"), { code: "HDRI_SOURCE_INVALID" });
  }
  const { texture, reflectionTexture } = resolveHdriSource(typed ? { texture: source, reflectionTexture: opts.reflectionTexture } : source);
  const url = texture.url;
  const seconds = opts.crossfadeSeconds ?? 0;
  if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError("setEnvironment crossfadeSeconds expects a finite number >= 0");
  if (opts.intensity !== undefined && (!Number.isFinite(opts.intensity) || opts.intensity < 0)) throw new RangeError("Invalid setEnvironment intensity");
  if (opts.rotationDeg !== undefined && !Number.isFinite(opts.rotationDeg)) throw new RangeError("Invalid setEnvironment rotationDeg");
  if (opts.crossfadeMode !== undefined && opts.crossfadeMode !== "radiance" && opts.crossfadeMode !== "through-black") throw new RangeError("Invalid setEnvironment crossfadeMode");
  return {
    texture, url, seconds, throughBlack: opts.crossfadeMode === "through-black",
    ...(reflectionTexture ? { reflectionTexture } : {}),
    ...(opts.background !== undefined ? { background: opts.background } : {}),
    ...(opts.intensity !== undefined ? { intensity: opts.intensity } : {}),
    ...(opts.rotationDeg !== undefined ? { rotation: opts.rotationDeg * (Math.PI / 180) } : {}),
    phase: "loading", weight: 0, gain: 1
  };
}

/** The transition clock starts at readiness. No amount of delayed loading dims the outgoing probe. */
export function advanceEnvironmentTransition(swap: EnvironmentTransition, time: number, outcome?: "ready" | "failed"): void {
  if (swap.phase === "failed" || swap.phase === "complete") return;
  if (swap.phase === "loading") {
    if (outcome === undefined) return;
    if (outcome === "failed") { swap.phase = "failed"; return; }
    swap.start = time;
  }
  const t = swap.seconds === 0 ? 1 : Math.max(0, Math.min(1, (time - swap.start!) / swap.seconds));
  swap.weight = swap.throughBlack ? Number(t >= 0.5) : t;
  swap.gain = swap.throughBlack ? Math.abs(1 - 2 * t) : 1;
  swap.phase = t >= 1 ? "complete" : !swap.throughBlack ? "blend" : t < 0.5 ? "fade-out" : "fade-in";
}
