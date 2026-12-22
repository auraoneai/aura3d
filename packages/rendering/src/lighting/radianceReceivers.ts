/** An octahedral unit normal in one float32-exact number, 1..65536 (0 means no surface). The shaders unpack it. */
export function packCellNormal(normal: readonly [number, number, number]): number {
  const s = Math.abs(normal[0]) + Math.abs(normal[1]) + Math.abs(normal[2]) || 1;
  let x = normal[0] / s, y = normal[1] / s;
  if (normal[2] < 0) {
    const fx = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1), fy = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1);
    x = fx; y = fy;
  }
  return 1 + Math.round((x * 0.5 + 0.5) * 255) * 256 + Math.round((y * 0.5 + 0.5) * 255);
}

/** Passes a changed light or scene keeps of the receiver average: enough history to stay smooth, about half a second of lag. */
export const RECEIVER_CHANGE_HISTORY = 32;
export const RECEIVER_MAX_HISTORY = 1024;
