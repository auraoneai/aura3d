import type { Texture, Sampler } from "@aura3d/rendering";
import type { AuraTextureRef, AuraTextureTransform } from "../nodes/types.js";
import { AuraRuntimeError } from "../compiler/errors.js";
import { auraTextureRefSampler, auraTextureRefTransform } from "./textureBinding.js";

export const productionTextureImageStates = new WeakMap<ProductionTextureImage, "live" | "released">();
export type ProductionTextureImage = ImageBitmap | (HTMLImageElement & { close(): void });
/**
 * Handle → device texture backings. The frozen `AuraTextureRef` type cannot
 * carry the `Texture`, so the compiler resolves it through this registry —
 * `resolveAuraTextureRef` in `compiler/textures.ts` is the only consumer.
 */
export const textureHandleBackings = new WeakMap<AuraTextureRef, Texture>();

/** Distinguish an unbacked reference from a handle whose owned texture was disposed. */
export function auraTextureRefBackingStatus(ref: AuraTextureRef): "missing" | "disposed" | "live" {
  const backing = textureHandleBackings.get(ref);
  return backing === undefined ? "missing" : backing.disposed ? "disposed" : "live";
}

/** Internal bridge (compiler/textures.ts): the live `Texture` behind a ref. */
export function auraTextureRefTexture(ref: AuraTextureRef | null | undefined): Texture | null {
  if (!ref || ref.kind !== "aura-texture-ref") return null;
  const backing = textureHandleBackings.get(ref);
  return backing && !backing.disposed ? backing : null;
}

export interface AuraTextureRefBinding {
  readonly texture: Texture;
  readonly sampler: Sampler;
  readonly transform: AuraTextureTransform;
}

/**
 * Resolve a live handle to its device binding. Throws `unsupported-texture`
 * (fail-closed — a dropped handle would silently render magenta/white rather
 * than the authored image) when the handle has no backing texture, e.g. after
 * `dispose()`.
 */
export function resolveAuraTextureRef(ref: AuraTextureRef): AuraTextureRefBinding {
  const texture = auraTextureRefTexture(ref);
  if (!texture) {
    throw new AuraRuntimeError(
      "unsupported-texture",
      `texture handle "${ref.id}" has no backing device texture (disposed or never uploaded)`
    );
  }
  if (texture.source && productionTextureImageStates.get(texture.source as ProductionTextureImage) === "released") {
    throw new AuraRuntimeError("unsupported-texture", `texture handle "${ref.id}" references a released shared texture image`);
  }
  return { texture, sampler: auraTextureRefSampler(ref), transform: auraTextureRefTransform(ref) };
}
