/**
 * Linear sRGB coordinates of a colour a display can show may leave [0, 1]: Display-P3 red is (1.22, -0.04, -0.02) and the
 * Rec. 2020 primaries reach -0.59 and 1.66. Base and emissive colours accept that range, so `color(display-p3 ...)`
 * reaches a wide-gamut canvas; an sRGB canvas clips it.
 */
export function isDisplayColor(value: readonly number[]): boolean {
  return value.every((channel, index) => index > 2 ? channel >= 0 && channel <= 1 : channel >= -0.6 && channel <= 1.7);
}

/** Whether a material's base or emissive colour lies outside sRGB. */
export function hasWideGamutColor(material: { parameterSnapshot(): ReadonlyMap<string, unknown> }): boolean {
  const values = material.parameterSnapshot();
  return isBelowGamut(values.get("u_baseColor")) || isBelowGamut(values.get("u_emissiveColor"));
}

function isBelowGamut(color: unknown): boolean {
  const c = color as ArrayLike<number> | undefined;
  return c !== undefined && (c[0]! < 0 || c[1]! < 0 || c[2]! < 0);
}
