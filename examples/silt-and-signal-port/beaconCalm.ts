/**
 * Flash safety for things that pass close to the chase camera (WCAG 2.3.1), presentation only.
 *
 * The signal ring is 48 m wide and glows. From afar it leads the way; in the last metres its bright rim and halo swept over a
 * third of the screen and vanished at the pass, several changes a second. So the glow sinks to a thin veil of about the
 * scenery's own brightness as the camera comes near, and is back in full at the next ring.
 */
import { material, type AuraMaterialSpec } from "@aura3d/engine";

/** Distance (m) from the camera to the ring's centre: the veil up to the first value, the full glow from the second on. */
export const BEACON_NEAR = [60, 120] as const;
const LEVELS = 12;
/** Emission and opacity of the prefab's parts from afar, and right in front of the camera. */
export const BEACON_GLOW = {
  rim: { far: [3.4, 0.999], near: [0.6, 0.25] },
  halo: { far: [2.6, 0.999], near: [0.3, 0.12] }
} as const;
export type BeaconPart = keyof typeof BEACON_GLOW;

/** 0 (veil) to `LEVELS` (full glow). In steps, so the material is only written when it changes. */
export function beaconLevel(distance: number): number {
  const t = Math.max(0, Math.min(1, (distance - BEACON_NEAR[0]) / (BEACON_NEAR[1] - BEACON_NEAR[0])));
  return Math.round(t * t * (3 - 2 * t) * LEVELS);
}

/**
 * One material per level, built once. Every level blends (opacity below 1) and writes depth, so no level needs another
 * program and the ink outline stays.
 */
export function beaconMaterials(part: BeaconPart, color: string): readonly AuraMaterialSpec[] {
  const { far, near } = BEACON_GLOW[part];
  return Array.from({ length: LEVELS + 1 }, (_, i) => {
    const t = i / LEVELS;
    return material.emissive({ color, emissiveIntensity: near[0] * (far[0] / near[0]) ** t, opacity: near[1] + (far[1] - near[1]) * t, depthWrite: true });
  });
}

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** The colour an instance tint gives a material (their product in linear light), for a single mesh that has no tint. */
export function tintedColor(base: string, tint: string): string {
  const channel = (hex: string, i: number): number => toLinear(parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255);
  return "#" + [0, 1, 2].map((i) => Math.round(255 * toSrgb(channel(base, i) * channel(tint, i))).toString(16).padStart(2, "0")).join("");
}
