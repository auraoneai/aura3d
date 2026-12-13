export const vibranceSwatches = [[128, 128, 128], [153, 128, 128], [230, 26, 26]] as const;

// three.js r187 src/math/ColorManagement.js:186–195.
export function decodeSrgbByte(byte: number): number {
  const c = byte / 255;
  return c < 0.04045 ? c * 0.0773993808 : (c * 0.9478672986 + 0.0521327014) ** 2.4;
}

// three.js r187 src/nodes/display/ColorAdjustment.js:60–69.
export function referenceVibranceBytes(swatch: readonly number[], amount: number): number[] {
  const linear = swatch.map(decodeSrgbByte);
  const peak = Math.max(...linear);
  const mean = linear.reduce((sum, value) => sum + value, 0) / 3;
  const weight = -3 * amount * (peak - mean);
  return linear.map(value => {
    const corrected = Math.max(0, value + (peak - value) * weight);
    return 255 * (corrected < 0.0031308 ? 12.92 * corrected : 1.055 * corrected ** 0.41666 - 0.055);
  });
}
