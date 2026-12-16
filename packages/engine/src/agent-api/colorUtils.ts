// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts. The only change is the
// flag-gated 01-S5 delegation (compiler/color.ts); with A3D_QR_CORE off the bodies run unchanged.

import type { AuraColor } from "./nodes/types.js";
import { prd01ColorLinear, prd01ColorSrgb } from "./compiler/color.js";

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}

export function multiplyRgb(
  color: readonly [number, number, number],
  tint: readonly [number, number, number]
): readonly [number, number, number] {
  return [color[0] * tint[0], color[1] * tint[1], color[2] * tint[2]];
}

export function colorToRgba(color: AuraColor): readonly [number, number, number, number] {
  const [r, g, b, a] = colorToClearColor(color);
  return [r, g, b, a];
}

export function colorToClearColor(color: AuraColor): readonly [number, number, number, number] {
  // Every CSS colour form parses; an invalid value throws COLOR_INVALID (never a silent near-black fallback).
  return prd01ColorSrgb(color);
}

function colorToLinearClearColor(color: AuraColor): readonly [number, number, number, number] {
  return prd01ColorLinear(color);
}

export function colorToLinearRgba(color: AuraColor): readonly [number, number, number, number] {
  return colorToLinearClearColor(color);
}

export function colorToAcesInputClearColor(color: AuraColor): readonly [number, number, number, number] {
  const [red, green, blue, alpha] = colorToLinearClearColor(color);
  const fitted = multiplyMat3Vec3([
    0.6430382486, 0.3111867518, 0.0457754574,
    0.0592686904, 0.9314364869, 0.0092949157,
    0.0059619013, 0.0639290157, 0.9301183842
  ], [red, green, blue]).map(inverseAcesFit) as [number, number, number];
  const input = multiplyMat3Vec3([
    1.7647409720, -0.6757776782, -0.0889632938,
    -0.1470278520, 1.1602515117, -0.0132236597,
    -0.0363368301, -0.1624364369, 1.1987732670
  ], fitted);
  // The renderer's fitted ACES shoulder is effectively linear only above the
  // toe. Preserve very dark authored display colors through that toe while
  // leaving mid/high display colors at the full inverse-transform energy.
  const displayPeak = Math.max(red, green, blue);
  const toeCompensation = 0.6 + 0.06 * smoothstepNumber(0.08, 0.55, displayPeak);
  return [Math.max(0, input[0] * toeCompensation), Math.max(0, input[1] * toeCompensation), Math.max(0, input[2] * toeCompensation), alpha];
}

/**
 * Inverse of Khronos PBR Neutral (the N3 plain look's output): the linear clear colour that the output's neutral tone
 * map presents as the authored display colour. Exact for every display colour the curve can produce; channels the curve
 * cannot reach (below the dark offset of the others) clamp to zero.
 */
export function neutralToneMapInverse(display: readonly [number, number, number]): [number, number, number] {
  const knee = 0.76;
  const shoulder = 1 - knee;
  const out = display.map((v) => clampNumber(v, 0, 0.9999)) as [number, number, number];
  const outPeak = Math.max(out[0], out[1], out[2]);
  let shifted: [number, number, number] = out;
  if (outPeak >= knee) {
    // Forward: o = c + (s * c / p - c) * k with c = compressed peak, k = 1 / (1 + 0.15 (p - c)); the peak channel maps to c.
    const compressed = outPeak;
    const peak = shoulder * shoulder / (1 - compressed) - shoulder + knee;
    const keep = 1 / (1 + 0.15 * (peak - compressed));
    shifted = out.map((o) => ((o - compressed) / keep + compressed) * (peak / compressed)) as [number, number, number];
  }
  // Forward offset from the input minimum m: m (1 - 6.25 m) below 0.08 (so the minimum maps to 6.25 m^2), else 0.04.
  const shiftedMin = Math.max(0, Math.min(shifted[0], shifted[1], shifted[2]));
  const inputMin = shiftedMin < 0.04 ? Math.sqrt(shiftedMin / 6.25) : shiftedMin + 0.04;
  const offset = inputMin < 0.08 ? inputMin * (1 - 6.25 * inputMin) : 0.04;
  return shifted.map((v) => Math.max(0, v + offset)) as [number, number, number];
}

/** `colorToAcesInputClearColor` for the plain look's PBR Neutral output. */
export function colorToNeutralInputClearColor(color: AuraColor): readonly [number, number, number, number] {
  const [red, green, blue, alpha] = colorToLinearClearColor(color);
  const [r, g, b] = neutralToneMapInverse([red, green, blue]);
  return [r, g, b, alpha];
}

function smoothstepNumber(edge0: number, edge1: number, value: number): number {
  const t = clampNumber((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function inverseAcesFit(target: number): number {
  const a = target * 0.983729 - 1;
  const b = target * 0.432951 - 0.0245786;
  const c = target * 0.238081 + 0.000090537;
  const discriminant = Math.max(0, b * b - 4 * a * c);
  const first = (-b + Math.sqrt(discriminant)) / (2 * a);
  const second = (-b - Math.sqrt(discriminant)) / (2 * a);
  return Math.max(0, first, second);
}

function multiplyMat3Vec3(matrix: readonly number[], vector: readonly [number, number, number]): [number, number, number] {
  return [
    matrix[0]! * vector[0] + matrix[1]! * vector[1] + matrix[2]! * vector[2],
    matrix[3]! * vector[0] + matrix[4]! * vector[1] + matrix[5]! * vector[2],
    matrix[6]! * vector[0] + matrix[7]! * vector[1] + matrix[8]! * vector[2]
  ];
}

export function colorToLinearRgb(color: AuraColor): readonly [number, number, number] {
  const [red, green, blue] = colorToLinearClearColor(color);
  return [red, green, blue];
}

export function colorWithAlpha(color: AuraColor, alpha: number): string {
  const [r, g, b] = colorToClearColor(color);
  return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${Math.min(1, Math.max(0, alpha))})`;
}
