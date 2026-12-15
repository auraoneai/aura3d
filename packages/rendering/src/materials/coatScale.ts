/** The delta defaults to zero for existing single-scale materials and live scalar overrides. */
export function coatScale(value: unknown = 1): readonly [number, number] {
  const axes = typeof value === "number" ? [value, value] : value;
  if (!Array.isArray(axes) || axes.length !== 2 || !Number.isFinite(axes[0]) || !Number.isFinite(axes[1])) {
    throw new RangeError("clearcoatNormalScale must be a finite number or a pair of finite signed numbers");
  }
  return [axes[0], axes[1] - axes[0]];
}
