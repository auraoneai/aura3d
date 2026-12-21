/**
 * Single-map sun shadow receivers (legacy PBR / skinned / toon / visual shaders, the `a3d_shadow` author chunk and the
 * `material.shadow` catchers built on it, the native WebGPU PBR programs) reading one level of a packed `shadows.vsm`
 * clipmap (5..8 levels, two levels side by side per texture, `VirtualShadowClipmap.ts` `vsmLevelLayout`).
 *
 * `u_shadowMapPacked` is 0 for an ordinary map (taps unchanged), 1 for the left half and 2 for the right half. The light
 * matrix and `u_shadowMapTexelSize` stay level-local; `a3dShadowPackedUv` clamps each tap to the level's outermost texel
 * centres and maps it into the half, so no filter tap reads the neighbouring level and a fragment outside the level
 * keeps the receiver's own out-of-map test (lit).
 */
export const PACKED_SUN_MAP_UNIFORM = "u_shadowMapPacked";

/** GLSL: declare after `u_shadowMapTexelSize`. */
export const PACKED_SUN_MAP_GLSL = `uniform float u_shadowMapPacked;
vec2 a3dShadowPackedUv(vec2 uv) {
  if (u_shadowMapPacked < 0.5) return uv;
  float edge = 0.5 * u_shadowMapTexelSize.y;
  return vec2((clamp(uv.x, edge, 1.0 - edge) + step(1.5, u_shadowMapPacked)) * 0.5, uv.y);
}`;

/** WGSL: `packed` is the receiver's `u_shadowMapPacked`, `texelY` its level-local texel height. */
export const PACKED_SUN_MAP_WGSL = `fn a3dShadowPackedUv(uv: vec2<f32>, packed: f32, texelY: f32) -> vec2<f32> {
  if (packed < 0.5) { return uv; }
  let edge = 0.5 * texelY;
  return vec2<f32>((clamp(uv.x, edge, 1.0 - edge) + step(1.5, packed)) * 0.5, uv.y);
}`;

/**
 * Adds packed-half clamping to a GLSL single-map receiver: the uniform and helper after the `u_shadowMapTexelSize`
 * declaration, and every `texture(u_shadowMapTexture, uv + offset | tap)` tap routed through `a3dShadowPackedUv`.
 */
export function withPackedSunMapGlsl(source: string): string {
  const declaration = "uniform vec2 u_shadowMapTexelSize;";
  const index = source.indexOf(declaration);
  if (index < 0) throw new Error("Packed sun map receiver needs a u_shadowMapTexelSize declaration");
  const declared = `${source.slice(0, index + declaration.length)}\n${PACKED_SUN_MAP_GLSL}${source.slice(index + declaration.length)}`;
  return declared
    .replaceAll("texture(u_shadowMapTexture, uv + offset)", "texture(u_shadowMapTexture, a3dShadowPackedUv(uv + offset))")
    .replaceAll("texture(u_shadowMapTexture, uv + tap)", "texture(u_shadowMapTexture, a3dShadowPackedUv(uv + tap))");
}
