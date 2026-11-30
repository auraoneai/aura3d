/**
 * Which tone curve a generated forward program runs when it writes straight to the canvas (the direct render path:
 * no post chain, no OutputPass, see `quality/DirectPath.ts`).
 *
 * - `"aces"` (default): the fitted ACES curve the direct path has always encoded with.
 * - `"neutral"`: Khronos PBR Neutral at exposure 1, the curve the output pass runs for the engine's plain look
 *   (`NeutralToneMapping`). With it a plain scene draws the same picture on the direct path as on the HDR target.
 *
 * Per device, so one app's choice never reaches another canvas. WebGL2 generated programs only: the WebGPU direct
 * encode keeps its own curve, and the engine never selects `"neutral"` there.
 */
import { TONE_MAPPING_OPERATORS_GLSL } from "./ToneMappingOperators.glsl";

/**
 * The two direct-path tone curves.
 *
 * @example
 * const tone: DirectOutputTone = "neutral";
 * setDirectOutputTone(renderer.device, tone);
 */
export type DirectOutputTone = "aces" | "neutral";

const tones = new WeakMap<object, DirectOutputTone>();

/**
 * Select the direct-path tone curve for one device.
 *
 * @example
 * setDirectOutputTone(renderer.device, "neutral");
 */
export function setDirectOutputTone(device: object, tone: DirectOutputTone): void {
  if (tone === "aces") tones.delete(device);
  else tones.set(device, tone);
}

/**
 * The direct-path tone curve selected for `device` (`"aces"` when none was set).
 *
 * @example
 * if (directOutputTone(renderer.device) === "neutral") console.log("plain look on the direct path");
 */
export function directOutputTone(device?: object | null): DirectOutputTone {
  return (device ? tones.get(device) : undefined) ?? "aces";
}

/**
 * Feature bit (in `ProgramFeatures.features`) next to `a3d.output.srgb`: the value `"neutral"` selects the Khronos PBR
 * Neutral encode. Absent on every other program, so their keys and sources are unchanged.
 *
 * @example
 * const features = { "a3d.output.srgb": true, [PROGRAM_OUTPUT_TONE_FEATURE]: "neutral" };
 */
export const PROGRAM_OUTPUT_TONE_FEATURE = "a3d.output.tone";

const NEUTRAL_ANCHOR = "vec3 NeutralToneMapping(vec3 color) {";

/** The output pass's own `NeutralToneMapping` function, so the two routes can never drift apart. */
function neutralToneMappingGlsl(): string {
  const start = TONE_MAPPING_OPERATORS_GLSL.indexOf(NEUTRAL_ANCHOR);
  if (start < 0 || TONE_MAPPING_OPERATORS_GLSL.indexOf(NEUTRAL_ANCHOR, start + 1) >= 0) {
    throw new Error("Output tone operators must define NeutralToneMapping exactly once");
  }
  return TONE_MAPPING_OPERATORS_GLSL.slice(start);
}

/**
 * `a3dEncodeForCanvas` for the `"neutral"` direct output: Khronos PBR Neutral at exposure 1, then the sRGB OETF.
 * Same shape as the ACES chunk (`OUTPUT_SRGB_CHUNK_GLSL`): negative input clamps to zero, the result clamps to [0, 1].
 */
export const OUTPUT_SRGB_NEUTRAL_CHUNK_GLSL = `${neutralToneMappingGlsl()}
vec3 a3dEncodeForCanvas(vec3 linear) {
  vec3 c = clamp(NeutralToneMapping(max(linear, vec3(0.0))), 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}`;
