/** Keep the legacy scalar uniform live for animation. Only a tuple overrides Y. */
export function normalOptions(scale: number | readonly [number, number] = 1, type: "object" | "tangent" = "tangent") {
  const pair = typeof scale !== "number";
  if (pair ? !Array.isArray(scale) || scale.length !== 2 || !Number.isFinite(scale[0]) || !Number.isFinite(scale[1])
    : !Number.isFinite(scale) || scale < 0) {
    throw new RangeError("normalScale must be a finite non-negative scalar or two signed finite components");
  }
  if (type !== "object" && type !== "tangent") throw new RangeError("normalMapType must be tangent or object");
  return { u_normalScale: pair ? scale[0] : scale, u_normalAxes: [pair ? scale[1] : 0, pair ? 1 : 0, type === "object" ? 1 : 0, 0] as const };
}
