/** Both graph and generated PBR shaders use inclusive far splits, then crossfade
 * into the next map only in the interval covered by both fits. */
export const CASCADE_SELECT_GLSL = `
int a3dCascadeIndex(float depth, vec4 splits, int count) {
  int cascade = 0;
  for (int i = 0; i < 3; ++i) {
    if (i + 1 >= count || depth <= splits[i]) break;
    cascade += 1;
  }
  return cascade;
}
float a3dCascadeWeight(float depth, float start, float end) {
  return start < end ? smoothstep(start, end, depth) : 0.0;
}`;

export const CASCADE_SELECT_WGSL = `
fn a3dCascadeIndex(depth: f32, splits: vec4f, count: i32) -> u32 {
  var cascade = 0u;
  for (var i = 0u; i < 3u; i++) {
    if (i32(i + 1u) >= count || depth <= splits[i]) { break; }
    cascade += 1u;
  }
  return cascade;
}
fn a3dCascadeWeight(depth: f32, start: f32, end: f32) -> f32 {
  if (start >= end) { return 0.0; }
  return smoothstep(start, end, depth);
}`;

// Keep one filter implementation per backend. Only the texture, transform,
// normal offset and PCSS conversion depend on the fit. The remaining kernel
// and receiver parameters are shared by all maps for this directional light.
export function cascadeReceiverGlsl(count: number, filter: string, pcss: boolean): string {
  if (count < 2) return filter;
  const extra = Array.from({ length: count - 1 }, (_, i) => i + 1);
  const call = `a3dForwardLightShadow${pcss ? "Pcss" : ""}(kind, castsShadow, world, normal, direction)`;
  const functions = filter.slice(filter.indexOf("float a3dForwardShadowFactor("))
    .replaceAll("texture(u_shadowMapTexture, ", "a3dCascadeSample(")
    .replaceAll("u_shadowMapMatrix", "a3dCascadeMatrix()")
    .replaceAll("u_shadowMapNormalBias", "u_csmNormal[a3dSplit]")
    .replaceAll("u_shadowPcss.x", "u_csmRadius[a3dSplit]");
  return `${filter.slice(0, filter.indexOf("float a3dForwardShadowFactor("))}
uniform vec4 u_csmFar;
uniform vec4 u_csmStart;
uniform vec4 u_csmNormal;
uniform vec4 u_csmRadius;
uniform vec4 u_csmDepth;
uniform mat4 u_csmMatrices[4];
${extra.map(i => `uniform sampler2D u_csmMap${i};`).join("\n")}
${CASCADE_SELECT_GLSL}
int a3dSplit;
mat4 a3dCascadeMatrix() {
  return a3dSplit == 0 ? u_shadowMapMatrix : u_csmMatrices[a3dSplit];
}
vec4 a3dCascadeSample(vec2 uv) {
  ${extra.map(i => `if (a3dSplit == ${i}) return textureLod(u_csmMap${i}, uv, 0.0);`).join("\n  ")}
  return textureLod(u_shadowMapTexture, uv, 0.0);
}
${functions}
float a3dCascadeVisibility(float kind, float castsShadow, vec3 world, vec3 normal, vec3 direction) {
  float d = u_csmDepth.w < 0.0 && u_csmDepth.xyz == vec3(0.0) ? 0.0 : u_csmDepth.xyz == vec3(0.0) ? length(world - u_cameraPositionNear.xyz) : max(dot(u_csmDepth, vec4(world, 1.0)), 0.0);
  a3dSplit = a3dCascadeIndex(d, u_csmFar, ${count});
  float visibility = ${call};
  float w = a3dCascadeWeight(d, u_csmStart[a3dSplit], u_csmFar[a3dSplit]);
  if (w > 0.0 && a3dSplit < ${count - 1}) {
    a3dSplit++;
    return mix(visibility, ${call}, w);
  }
  return visibility;
}`;
}

export function cascadeReceiverWgsl(count: number, filter: string, pcss: boolean): string {
  if (count < 2) return filter;
  const taps = Array.from({ length: count }, (_, i) => {
    const map = i === 0 ? "u_shadowMapTexture" : `u_csmMap${i}`;
    return `case ${i}u: { return textureSampleLevel(${map}Texture, ${map}Sampler, uv, 0.0); }`;
  });
  const functions = filter
    .replace(/textureSampleLevel\(u_shadowMapTextureTexture, u_shadowMapTextureSampler, (vec2f\([^)]*\)), 0\.0\)/g, "a3dCascadeSample($1)")
    .replaceAll("material.shadowMatrix", "material.csmMatrices[a3dSplit]")
    .replaceAll("material.shadowTexel.z", "material.csmNormal[a3dSplit]")
    .replaceAll("material.localShadowTexel.z", "material.csmRadius[a3dSplit]");
  return `${CASCADE_SELECT_WGSL}
var<private> a3dSplit: u32;
fn a3dCascadeSample(uv: vec2f) -> vec4f {
  switch a3dSplit {
    ${taps.join("\n    ")}
    default: { return vec4f(1.0); }
  }
}
${functions}
fn a3dSampleSplit(world: vec3f, n: vec3f, l: vec3f, frag: vec2f, sun: bool) -> f32 {
  ${pcss ? "if (sun && material.csmRadius[a3dSplit] > 0.0) { return generatedForwardShadowPcss(world, n, frag); }" : ""}
  return generatedForwardShadow(world, n, l);
}
fn a3dCascadeVisibility(world: vec3f, n: vec3f, l: vec3f, frag: vec2f, sun: bool) -> f32 {
  let d = select(max(dot(material.csmDepth, vec4f(world, 1.0)), 0.0), select(length(world - frame.cameraPositionNear.xyz), 0.0, material.csmDepth.w < 0.0), all(material.csmDepth.xyz == vec3f(0.0)));
  a3dSplit = a3dCascadeIndex(d, material.csmFar, ${count});
  let visibility = a3dSampleSplit(world, n, l, frag, sun);
  let w = a3dCascadeWeight(d, material.csmStart[a3dSplit], material.csmFar[a3dSplit]);
  if (w > 0.0 && a3dSplit < ${count - 1}u) {
    a3dSplit += 1u;
    return mix(visibility, a3dSampleSplit(world, n, l, frag, sun), w);
  }
  return visibility;
}`;
}
