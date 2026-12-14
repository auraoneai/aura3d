export const sharpenRamp = [64, 64, 68, 76, 90, 98, 102, 102];

export function referenceRcas(center: number[], ring: readonly number[][], sharpness: number): { rgb: number[]; lobe: number } {
  if (sharpness === 2 || center[3] === 0) return { rgb: center.slice(0, 3), lobe: 0 };
  const weights = center.slice(0, 3).map((v, channel) => {
    const samples = ring.map(p => v + (p[channel]! - v) * p[3]! / 255);
    const lo = Math.min(...samples);
    const hi = Math.max(...samples);
    return Math.max(-Math.min(lo, v) / (4 * hi || Infinity), -(255 - Math.max(hi, v)) / (4 * (255 - lo) || Infinity));
  });
  const lobe = Math.max(-3 / 16, Math.min(0, Math.max(...weights))) * 2 ** -sharpness;
  return { lobe, rgb: center.slice(0, 3).map((v, c) => Math.min(255, Math.max(0,
    (v + lobe * ring.reduce((sum, p) => sum + v + (p[c]! - v) * p[3]! / 255, 0)) / (1 + 4 * lobe)
  ))) };
}
