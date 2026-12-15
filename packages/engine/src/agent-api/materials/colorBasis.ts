import { convertColorPrimaries, type A3DColorPrimaries } from "@aura3d/rendering";

export function colorBasis(from: A3DColorPrimaries, to: A3DColorPrimaries) {
  const red = convertColorPrimaries([1, 0, 0], from, to);
  if (from === to) return undefined;
  return [red, convertColorPrimaries([0, 1, 0], from, to), convertColorPrimaries([0, 0, 1], from, to)] as const;
}
