/**
 * contact_shadow_mask — forward-shading consumer of the screen-space contact-shadow mask (beat-three.js PRD-2 WP-4).
 *
 * The mask is an atlas of RGBA layers; every marched light (shadow-casting directional, spot or point) owns one
 * channel. A draw that receives a published mask is compiled with `A3D_CONTACT_MASK_LIGHTS`: then
 * `a3dContactShadowLightFactor(lightIndex)` looks the light up in `u_contactShadowLightSlots` (slot + 1 per forward
 * light index, 0 = not marched) and returns that light's visibility, which the caller multiplies into that light's
 * contribution only. Ambient and environment light never see it. Strength 0 returns exactly 1.0.
 *
 * Without the define (no mask for the draw) the chunk keeps its pre-6.x text: `a3dContactShadowMaskFactor(kind)`
 * returns 1.0 whenever the strength is 0, so draws without `effects.contactShadows()` compile and shade unchanged.
 */
export const CONTACT_SHADOW_MASK_CHUNK_ID = "contact_shadow_mask";

/**
 * Per-light lookup (`u_contactShadowMaskLayout`, `u_contactShadowLightSlots[16]` = slot + 1 for forward light indices
 * 0..63, 0 = not marched). Shared by the legacy chunk above and generated GLSL programs.
 * @internal
 */
export const CONTACT_SHADOW_LIGHT_FACTOR_GLSL = /* glsl */ `uniform vec4 u_contactShadowMaskLayout;
uniform vec4 u_contactShadowLightSlots[16];
float a3dContactShadowLightFactor(int lightIndex) {
  if (u_contactShadowMaskStrength <= 0.0 || lightIndex < 0 || lightIndex >= 64) return 1.0;
  int row = lightIndex / 4;
  float slotPlusOne = u_contactShadowLightSlots[row][lightIndex - row * 4];
  if (slotPlusOne < 0.5) return 1.0;
  int slot = int(slotPlusOne + 0.5) - 1;
  int layer = slot / 4;
  int columns = max(int(u_contactShadowMaskLayout.x + 0.5), 1);
  vec2 grid = vec2(float(columns), max(u_contactShadowMaskLayout.y, 1.0));
  vec2 cell = vec2(float(layer - (layer / columns) * columns), float(layer / columns));
  vec2 halfTexel = 0.5 / max(u_contactShadowMaskLayout.zw, vec2(1.0));
  vec2 local = clamp(gl_FragCoord.xy / u_contactShadowMaskViewport, halfTexel, vec2(1.0) - halfTexel);
  float mask = textureLod(u_contactShadowMask, (cell + local) / grid, 0.0)[slot - layer * 4];
  return mix(1.0, mask, clamp(u_contactShadowMaskStrength, 0.0, 1.0));
}`;

export const CONTACT_SHADOW_MASK_GLSL = /* glsl */ `
uniform sampler2D u_contactShadowMask;
uniform float u_contactShadowMaskStrength;
uniform vec2 u_contactShadowMaskViewport;
uniform float u_contactShadowLightIndex;
#ifdef A3D_CONTACT_MASK_LIGHTS
${CONTACT_SHADOW_LIGHT_FACTOR_GLSL}
float a3dContactShadowMaskFactor(float kind) { return 1.0; }
#else
float a3dContactShadowMaskFactor(float kind) {
  if (kind > 0.5 || u_contactShadowMaskStrength <= 0.0) return 1.0;
  float mask = texture(u_contactShadowMask, gl_FragCoord.xy / u_contactShadowMaskViewport).r;
  return mix(1.0, mask, clamp(u_contactShadowMaskStrength, 0.0, 1.0));
}
#endif
`;

/** Generated GLSL programs: the mask uniforms plus the per-light lookup, no single-light path. @internal */
export const CONTACT_SHADOW_MASK_LIGHTS_GLSL = /* glsl */ `
uniform sampler2D u_contactShadowMask;
uniform float u_contactShadowMaskStrength;
uniform vec2 u_contactShadowMaskViewport;
uniform float u_contactShadowLightIndex;
${CONTACT_SHADOW_LIGHT_FACTOR_GLSL}
`;

/**
 * WGSL twin of `a3dContactShadowLightFactor`. `slots` is an `array<vec4f, 16>` expression, `layout` the
 * (columns, rows, layer width, layer height) vector, `strength` and `viewport` the mask strength and forward target size.
 * @internal
 */
export function contactShadowLightFactorWgsl(fnName: string, texture: string, sampler: string, slots: string, layout: string, strength: string, viewport: string): string {
  return `fn ${fnName}(lightIndex: i32, fragment: vec2<f32>) -> f32 {
  if (${strength} <= 0.0 || lightIndex < 0 || lightIndex >= 64) { return 1.0; }
  let row = lightIndex / 4;
  let slotPlusOne = ${slots}[row][lightIndex - row * 4];
  if (slotPlusOne < 0.5) { return 1.0; }
  let slot = i32(slotPlusOne + 0.5) - 1;
  let layer = slot / 4;
  let columns = max(i32(${layout}.x + 0.5), 1);
  let grid = vec2<f32>(f32(columns), max(${layout}.y, 1.0));
  let cell = vec2<f32>(f32(layer - (layer / columns) * columns), f32(layer / columns));
  let halfTexel = vec2<f32>(0.5) / max(${layout}.zw, vec2<f32>(1.0));
  let local = clamp(fragment / ${viewport}, halfTexel, vec2<f32>(1.0) - halfTexel);
  let mask = textureSampleLevel(${texture}, ${sampler}, (cell + local) / grid, 0.0)[slot - layer * 4];
  return mix(1.0, mask, clamp(${strength}, 0.0, 1.0));
}`;
}
