/** Fail-open shadow-atlas slot sampler (evicted lights read lit) for `shadows.atlas` in `@aura3d/engine` (agent-api/packs/virtualShadows.ts). */
export const SHADOW_ATLAS_FAIL_OPEN_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform sampler2DShadow u_shadowAtlas;
uniform vec4 u_atlasSlotUv; // xy=origin, zw=size (z <= 0 => fail-open lit 1.0)
uniform vec2 u_atlasParams; // x=texelSize, y=softPcfRadius
in vec3 v_lightUvDepth;
out vec4 outColor;

float sampleAtlasSlotFailOpen(vec3 uvd, vec4 slotUv) {
  if (slotUv.z <= 0.0 || slotUv.w <= 0.0) return 1.0; // fail-open evicted light -> lit
  if (any(lessThan(uvd.xy, vec2(0.0))) || any(greaterThan(uvd.xy, vec2(1.0))) || uvd.z > 1.0) return 1.0;
  vec2 baseUv = slotUv.xy + clamp(uvd.xy, vec2(0.01), vec2(0.99)) * slotUv.zw;
  float r = u_atlasParams.x * u_atlasParams.y;
  float z = clamp(uvd.z, 0.0, 1.0);
  return 0.25 * (
    texture(u_shadowAtlas, vec3(baseUv + vec2(-r, -r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2( r, -r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2(-r,  r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2( r,  r), z))
  );
}
void main() {
  float vis = sampleAtlasSlotFailOpen(v_lightUvDepth, u_atlasSlotUv);
  outColor = vec4(vis, vis, vis, 1.0);
}
`;
