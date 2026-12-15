// PRD-04 • Aura3D legacy clearcoat normal scaling and sampling chunks.
export const LEGACY_COAT_SCALE = `uniform float u_clearcoatNormalScale;
uniform float u_clearcoatNormalYDelta;`;

export const LEGACY_COAT_SAMPLE = `
  clearcoatNormalSample.xy *= vec2(u_clearcoatNormalScale, u_clearcoatNormalScale + u_clearcoatNormalYDelta);
  vec3 sampledClearcoatNormal = a3dTexturedPbrApplyNormalSample(geometryNormal, v_tangent, clearcoatNormalSample, 1.0);
  if (!gl_FrontFacing) sampledClearcoatNormal = -sampledClearcoatNormal;
  clearcoatNormalDirection = normalize(mix(mappedNormal, sampledClearcoatNormal, clearcoatNormalTextureWeight));`;
