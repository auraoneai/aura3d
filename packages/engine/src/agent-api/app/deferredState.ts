/** What the lazily booting `createAuraApp` facade (`deferredFullApp.ts`) shares with the boot chunk (`deferredBoot.ts`). */
import type { AuraApp, AuraAppTarget, AuraCreateAppOptions, AuraFrameCallback, AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";
import type { AuraReadinessOptions, AuraReadyOutcome } from "../nodes/types/runtime.js";
import type { AuraSceneBuilder } from "../nodes/scene.js";
import type { PhysicsWorldAccess } from "../physics/PhysicsWorldAccess.js";
import type { PremountAssetChannel } from "../loading/appLoading.js";
import type { LocalNode } from "./localNodes.js";

/** A `readiness()` call made before the core app exists. */
export interface PremountWaiter {
  readonly options: AuraReadinessOptions;
  settle(outcome: AuraReadyOutcome): void;
}

export interface DeferredAppState {
  readonly facade: AuraApp;
  readonly target: AuraAppTarget;
  readonly options: AuraCreateAppOptions;
  readonly channel?: PremountAssetChannel;
  /** World access given by the caller, or the static one already loading for a scene that declares physics. */
  readonly physicsAccess?: PhysicsWorldAccess | Promise<PhysicsWorldAccess>;
  scene: AuraSceneBuilder | AuraSceneSnapshot;
  nodes: readonly AuraSceneNode[];
  /** `app.effects` was used before the boot. */
  effects?: boolean;
  disposed?: boolean;
  /** Set once the caller paused or resumed the app. */
  paused?: boolean;
  /** Pending runtime nodes by id. */
  readonly index: Map<string, LocalNode>;
  /** `nodes.add` / `nodes.remove` in call order. */
  readonly nodeCalls: Array<(app: AuraApp) => void>;
  readonly attaches: Array<readonly [parent: LocalNode, child: LocalNode]>;
  readonly appCalls: Array<(app: AuraApp) => void>;
  readonly frameCallbacks: Set<AuraFrameCallback>;
  readonly waiters: Set<PremountWaiter>;
  flushPhysics(): void;
  releaseFlags(): void;
  /** Failures reported before the full runtime loaded, for `diagnostics().errors`. */
  readonly errors: PremountErrors;
  /** The core app, once it exists. */
  app?: AuraApp;
}

export interface PremountErrors {
  report(prefix: string, error: unknown): void;
  list(): string[];
  text(error: unknown): string;
  /** The full formatter arrived: failures kept as "details withheld" get their text. */
  format(formatter: (error: unknown) => string): void;
}

const MAX_ERRORS = 128;

/**
 * Text of an error before the diagnostic sanitizer has loaded. A message that could carry a URL, a credential or a
 * header is withheld until the sanitizer can redact it.
 */
function plainErrorText(error: unknown): string | undefined {
  try {
    const text = typeof error === "string" ? error : (error as { readonly message?: unknown } | null)?.message;
    if (typeof text === "string" && text.length < 2048 && !/[?#=@&]|\/\/|data:|blob:|bearer|basic|header|cookie|auth|pass|secret|token|key|credential|signature/i.test(text)) return text;
  } catch { /* A hostile getter: withheld like any other text. */ }
  return undefined;
}

export function createPremountErrors(): PremountErrors {
  const entries: { readonly prefix: string; readonly error: unknown; text: string; withheld: boolean }[] = [];
  let formatter: ((error: unknown) => string) | undefined;
  const print = (text: string): void => { if (typeof console !== "undefined") console.error(`[aura3d] ${text}`); };
  const known = (error: unknown): string | undefined => formatter ? formatter(error) : plainErrorText(error);
  const textOf = (error: unknown): string => known(error) ?? "details withheld until the runtime has loaded";
  return {
    text: textOf,
    report(prefix, error) {
      const text = `${prefix}: ${textOf(error)}`, withheld = known(error) === undefined;
      // Each failure is reported once, like the core app's.
      if (entries.some((entry) => entry.text === text && (!withheld || entry.error === error))) return;
      if (entries.length >= MAX_ERRORS) entries.shift();
      entries.push({ prefix, error, text, withheld });
      print(text);
    },
    list: () => entries.map((entry) => entry.text),
    format(next) {
      formatter = next;
      for (const entry of entries) {
        if (!entry.withheld) continue;
        entry.withheld = false;
        print(entry.text = `${entry.prefix}: ${next(entry.error)}`);
      }
    }
  };
}
