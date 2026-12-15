import type { ForwardShadowMapOptions } from "../ForwardPass";
import type { RendererPostProcessOptions } from "../Renderer";
import type { TextureBinding } from "../TextureBinding";

export interface GodRayShadow {
  readonly light: "sun";
  readonly binding: TextureBinding;
  readonly matrix: Float32Array;
  readonly bias: number;
  readonly strength: number;
}

/** Bind the frame's directional shadow only. Never reuse a map from another frame or a local light. */
export function bindGodRayShadow(post: RendererPostProcessOptions, map: ForwardShadowMapOptions | null | undefined,
  sun: readonly number[] | undefined, skipped: (reason: string) => void): RendererPostProcessOptions {
  const pipeline = post.pipeline as { godRays?: { shadowLight?: string; shadow?: GodRayShadow } } | undefined;
  const rays = pipeline?.godRays;
  if (rays?.shadowLight !== "sun") return post;
  const texture = map?.texture.texture;
  let shadow: GodRayShadow | undefined;
  if (sun && map && !map.pointLight && texture && !texture.disposed && texture.dimension === "2d"
      && map.lightMatrix.length === 16 && map.lightMatrix.every(Number.isFinite)) {
    shadow = { light: "sun", binding: map.texture, matrix: Float32Array.from(map.lightMatrix),
      bias: map.bias ?? 0.001, strength: Math.max(0, Math.min(1, map.strength ?? 1)) };
  } else skipped("POST_GOD_RAYS_SHADOW_UNAVAILABLE:sun");
  return { ...post, pipeline: { ...pipeline, godRays: { ...rays, shadow } } };
}
