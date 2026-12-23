// Linear colour parsing without the full CSS parser: split from sceneMathCore.ts, which every app loads at startup.
import { FULL_COLOR_PARSER_KEY, parseMinimalSrgb, srgbToLinearChannelPure } from "./sceneMathCore.js";
import type { FullColorParserBridge } from "./sceneMathCore.js";

let p3Probe: OffscreenCanvasRenderingContext2D | undefined;

/** Linear sRGB coordinates (some outside [0, 1]) of a CSS colour outside sRGB, read back from a Display-P3 canvas; undefined for one inside it. */
function wideGamutLinear(color: string): readonly [number, number, number] | undefined {
  if (typeof OffscreenCanvas === "undefined") return undefined;
  const probe = p3Probe ??= new OffscreenCanvas(1, 1).getContext("2d", { colorSpace: "display-p3" })!;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = color;
  probe.globalAlpha = 1;
  probe.fillRect(0, 0, 1, 1);
  const image = probe.getImageData(0, 0, 1, 1);
  if (image.colorSpace !== "display-p3" || image.data[3] === 0) return undefined;
  const [r, g, b] = [...image.data].map((v) => srgbToLinearChannelPure(v / 255)) as [number, number, number];
  const linear = [1.22494 * r - 0.22494 * g, -0.042057 * r + 1.042057 * g, -0.019638 * r - 0.078636 * g + 1.098274 * b] as const;
  return linear.some((v) => v < -0.004 || v > 1.004) ? linear : undefined;
}

/**
 * Linear RGBA of a CSS colour. Until the full parser has loaded (the first scene of a production bundle), a form that can
 * lie outside sRGB (`color()`, `oklch()`, `lab()`, ...) keeps its Display-P3 value instead of the nearest sRGB one.
 */
export function parsePureAuraColorLinear(color: string | number): readonly [number, number, number, number] {
  const full = (globalThis as Record<symbol, FullColorParserBridge | undefined>)[FULL_COLOR_PARSER_KEY];
  if (full) return full.parseLinear(color);
  const [r, g, b, a] = parseMinimalSrgb(color);
  const wide = typeof color === "string" && /^\s*(?!rgb|hsl|hwb)[a-z-]+\(/i.test(color) ? wideGamutLinear(color) : undefined;
  return wide ? [...wide, a] : [srgbToLinearChannelPure(r), srgbToLinearChannelPure(g), srgbToLinearChannelPure(b), a];
}
