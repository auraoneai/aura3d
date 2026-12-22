// Texture-reference checks and sRGB colour parsing without renderer imports: split from sceneMathCore.ts, which every app loads at startup.
import type { AuraTextureRef, AuraTextureTransform } from "./nodes/types.js";
import { FULL_COLOR_PARSER_KEY, parseMinimalSrgb } from "./sceneMathCore.js";
import type { FullColorParserBridge } from "./sceneMathCore.js";

export function parsePureAuraColorSrgb(color: string | number): readonly [number, number, number, number] {
  const full = (globalThis as Record<symbol, FullColorParserBridge | undefined>)[FULL_COLOR_PARSER_KEY];
  return full ? full.parseSrgb(color) : parseMinimalSrgb(color);
}

export function isAuraTextureRefPure(input: unknown): input is AuraTextureRef {
  return typeof input === "object" && input !== null && (input as { kind?: string }).kind === "aura-texture-ref";
}

export function auraTextureRefTransformPure(ref: AuraTextureRef): AuraTextureTransform {
  if (ref.matrix) {
    const m = ref.matrix;
    const rotation = Math.atan2(m[1], m[0]);
    const scale: [number, number] = [Math.hypot(m[0], m[1]), m[4] * Math.cos(rotation) - m[3] * Math.sin(rotation)];
    return { matrix: m, offset: [m[6], m[7]], scale, rotation };
  }
  const [sx, sy] = ref.repeat, [cx, cy] = ref.center, [ox, oy] = ref.offset;
  const c = Math.cos(ref.rotation), s = Math.sin(ref.rotation);
  return { offset: [ox + cx - (c * sx * cx - s * sy * cy), oy + cy - (s * sx * cx + c * sy * cy)], scale: [sx, sy], rotation: -ref.rotation };
}
