import { geometry } from "@aura3d/engine";
import { roundedBoxSpec } from "./diorama-terrain.js";

export type SoftBoxOptions = NonNullable<Parameters<typeof geometry.custom>[1]> & {
  readonly size: readonly [number, number, number];
  /** Edge radius in metres. Thin boxes get less, so opposite edges never meet. */
  readonly radius: number;
};

/** The radius a box of this size really gets. */
export function softBoxRadius(size: readonly [number, number, number], radius: number): number {
  return Math.min(radius, Math.min(...size) * 0.35);
}

/** A box with rounded edges and the same outer size, for props near the camera where a sharp edge looks hard. */
export function softBox({ size, radius, ...options }: SoftBoxOptions): ReturnType<typeof geometry.custom> {
  return geometry.custom(roundedBoxSpec(size[0], size[1], size[2], softBoxRadius(size, radius)), options);
}
