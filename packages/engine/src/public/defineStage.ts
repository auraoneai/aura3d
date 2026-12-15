import { createAuraApp } from "../agent-api/app/createAuraApp.js";
import { defineStageWithApp } from "./defineStageCore.js";
import type { lights } from "../agent-api/nodes/lights.js";
import type {
  AuraApp, AuraAppTarget, AuraBuiltinPrimitive, AuraCameraSpec, AuraColor, AuraCreateAppOptions,
  AuraPrimitiveOptions, AuraVec3
} from "../agent-api/nodes/types.js";

export interface StageObject extends Pick<AuraPrimitiveOptions,
  "size" | "params" | "position" | "rotation" | "scale" | "castShadow" | "receiveShadow" | "material"> {
  readonly shape: AuraBuiltinPrimitive;
  /** PBR base color shorthand. Use either color or a complete material. */
  readonly color?: AuraColor;
  /** Euler rotation rates in radians per second, relative to the initial rotation. */
  readonly spin?: AuraVec3;
}

/**
 * An isolated convex primitive using color shorthand, standard geometry,
 * no shadows and only ambient light (0 < intensity <= 1) previews in
 * neutral color without automatic post effects. Pass `effects: {}` to use
 * the app's tier defaults including grading and vignette. Other stages use
 * those defaults unless explicitly configured.
 */
export interface StageOptions extends Pick<AuraCreateAppOptions, "effects" | "pixelRatio" | "quality"> {
  readonly background?: AuraColor;
  readonly camera?: Omit<AuraCameraSpec, "mode">;
  readonly ambient?: number;
  /** Optional key light. Use shadow to control filtering, resolution and the shadow box. */
  readonly directional?: Parameters<typeof lights.directional>[0];
  /** Keys are the runtime IDs used by app.nodes. */
  readonly objects: Readonly<Record<string, StageObject>>;
}

export interface MountedStage {
  readonly app: AuraApp;
  /** Advance by the given number of seconds and draw once. */
  frame(dt: number): void;
  dispose(): Promise<void>;
}

/**
 * Make a reusable, externally clocked scene for previews, scrubbers and render loops.
 * Each mount owns an independent app and clock. Await dispose() before reusing a canvas.
 *
 * @example
 * const mount = defineStage({
 *   ambient: 0.7,
 *   directional: { position: [3, 4, 0], intensity: 3, shadow: true },
 *   objects: { globe: { shape: "sphere", spin: [0, 0.2, 0] }, floor: { shape: "plane", position: [0, -1, 0] } }
 * });
 * const preview = await mount(canvas);
 * preview.frame(1 / 60);
 * await preview.dispose();
 */
export function defineStage(options: StageOptions): (target: AuraAppTarget) => Promise<MountedStage> {
  return defineStageWithApp(createAuraApp, options);
}
