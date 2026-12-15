import { Sampler } from "@aura3d/rendering";
import type { AuraTextureRef, AuraTextureTransform } from "../nodes/types.js";

export function isAuraTextureRef(input: unknown): input is AuraTextureRef {
  return typeof input === "object" && input !== null && (input as { kind?: string }).kind === "aura-texture-ref";
}

/**
 * ST-02: three's per-texture sampler fields → `Sampler`. Wrap S/T stay
 * separate (no single-wrap collapse), min/mag map through
 * `Sampler.fromThree`, anisotropy is preserved. `generateMipmaps` is a
 * texture-storage property (it decides whether mip storage exists) and is
 * applied at Texture construction in `nodes/texture.ts`, not here.
 */
export function auraTextureRefSampler(ref: AuraTextureRef): Sampler {
  return Sampler.fromThree({
    wrapS: ref.wrapS,
    wrapT: ref.wrapT,
    wrapR: ref.wrapR ?? "clamp",
    minFilter: ref.minFilter,
    magFilter: ref.magFilter,
    anisotropy: ref.anisotropy
  });
}

/**
 * ST-02: three `texture.matrix` semantics → engine `AuraTextureTransform`.
 *
 * three applies `uv' = offset + center + L·(uv − center)` where
 * `L = R_three(rotation)·S(repeat)` and `R_three = [[c, −s],[s, c]]` in
 * bottom-left UV space. The engine applies `uv' = offset' + L'·uv` with
 * `L' = R_gltf(rot')·S` where `R_gltf(φ) = [[cosφ, sinφ],[−sinφ, cosφ]]` in
 * glTF's top-left UV space (materials/features.ts `uvTransformMatrix`) —
 * numerically `R_gltf(φ) = R_three(−φ)`, so the authored rotation negates.
 * Folding the center anchor into the offset:
 *   offset' = offset + center − L·center
 */
export function auraTextureRefTransform(ref: AuraTextureRef): AuraTextureTransform {
  if (ref.matrix) {
    const m = ref.matrix;
    const rotation = Math.atan2(m[1], m[0]);
    const scale: [number, number] = [Math.hypot(m[0], m[1]), m[4] * Math.cos(rotation) - m[3] * Math.sin(rotation)];
    return { matrix: m, offset: [m[6], m[7]], scale, rotation };
  }
  const [sx, sy] = ref.repeat;
  const [cx, cy] = ref.center;
  const [ox, oy] = ref.offset;
  const c = Math.cos(ref.rotation);
  const s = Math.sin(ref.rotation);
  // L·center with three's matrix (L = [[c·sx, −s·sy],[s·sx, c·sy]]):
  const lcx = c * sx * cx - s * sy * cy;
  const lcy = s * sx * cx + c * sy * cy;
  return {
    offset: [ox + cx - lcx, oy + cy - lcy],
    scale: [sx, sy],
    rotation: -ref.rotation
  };
}
