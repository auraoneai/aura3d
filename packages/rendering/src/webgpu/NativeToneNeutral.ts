// three.js r187 parity, step s04b: the neutral tone curve of the WebGPU tone pass.
//
// `toneMapping: "neutral"` has two curves (`output/neutralToneCurve.ts`). The WebGL2 present and the output pass pick
// the one the device selects: Khronos PBR Neutral for an app on the plain look, the per-channel curve for every other
// app. The WebGPU tone pass always ran the per-channel curve, so a plain app drew scene white at sRGB 198 on WebGPU
// and at 239 on WebGL2. This module gives the tone pass the same selection.

import type { NeutralToneCurve } from "../output/neutralToneCurve";

/** Operator id of the per-channel neutral curve in the WebGPU tone pass. */
export const WEBGPU_TONE_NEUTRAL_LEGACY = 6;
/** Operator id of Khronos PBR Neutral in the WebGPU tone pass. */
export const WEBGPU_TONE_NEUTRAL_KHRONOS = 8;

/** The tone-pass operator id for `toneMapping: "neutral"` under the curve the device selects. */
export function webgpuNeutralToneOperatorId(curve: NeutralToneCurve): number {
  return curve === "khronos" ? WEBGPU_TONE_NEUTRAL_KHRONOS : WEBGPU_TONE_NEUTRAL_LEGACY;
}

/**
 * Khronos PBR Neutral on exposed, non-negative linear sRGB: the same coupled transform as the output pass
 * (`a3dToneNeutral` in `output/ToneMappingOperators.wgsl.ts`) and the WebGL2 present (`pbrNeutralToneMap`). It is the
 * identity below the 0.76 knee apart from the dark offset, and compresses the peak channel above it while keeping hue.
 */
export const WEBGPU_TONE_NEUTRAL_KHRONOS_WGSL = `
fn a3dNativeToneNeutralKhronos(color: vec3<f32>) -> vec3<f32> {
 let minimum = min(color.r, min(color.g, color.b));
 let offset = select(0.04, minimum * (1.0 - 6.25 * minimum), minimum < 0.08);
 let shifted = color - vec3<f32>(offset);
 let peak = max(shifted.r, max(shifted.g, shifted.b));
 let knee = 0.76;
 if (peak < knee) { return shifted; }
 let shoulder = 1.0 - knee;
 let compressed = 1.0 - shoulder * shoulder / (peak + shoulder - knee);
 let scaled = shifted * (compressed / peak);
 let keepColor = 1.0 / (1.0 + 0.15 * (peak - compressed));
 return vec3<f32>(compressed) + (scaled - vec3<f32>(compressed)) * keepColor;
}`;
