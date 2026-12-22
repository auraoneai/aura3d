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

/**
 * Five to eight cascades (a packed `shadows.vsm` clipmap, `VirtualShadowClipmap.ts` `vsmLevelLayout`): the far splits,
 * blend starts, normal biases and PCSS radii of levels 4..7 live in a second vec4 (`u_csm*2`, `material.csm*2`) and their
 * matrices in `u_csmMatrices2` / `material.csmMatrices2`.
 */
export const CASCADE_SELECT_PACKED_GLSL = `${CASCADE_SELECT_GLSL}
float a3dCsmLane(vec4 near, vec4 far, int i) {
  return i < 4 ? near[i] : far[i - 4];
}
int a3dCascadeIndex8(float depth, vec4 splits, vec4 splits2, int count) {
  int cascade = 0;
  for (int i = 0; i < 7; ++i) {
    if (i + 1 >= count || depth <= a3dCsmLane(splits, splits2, i)) break;
    cascade += 1;
  }
  return cascade;
}`;

export const CASCADE_SELECT_PACKED_WGSL = `${CASCADE_SELECT_WGSL}
fn a3dCsmLane(near: vec4f, far: vec4f, i: u32) -> f32 {
  if (i < 4u) { return near[i]; }
  return far[i - 4u];
}
fn a3dCascadeIndex8(depth: f32, splits: vec4f, splits2: vec4f, count: i32) -> u32 {
  var cascade = 0u;
  for (var i = 0u; i < 7u; i++) {
    if (i32(i + 1u) >= count || depth <= a3dCsmLane(splits, splits2, i)) { break; }
    cascade += 1u;
  }
  return cascade;
}`;

/** Cascade textures a receiver of `count` cascades binds: one per cascade up to four, then two cascades per texture. */
export function cascadeTextureCount(count: number): number {
  return count > 4 ? Math.ceil(count / 2) : count;
}

// Keep one filter implementation per backend. Only the texture, transform,
// normal offset and PCSS conversion depend on the fit. The remaining kernel
// and receiver parameters are shared by all maps for this directional light.
export function cascadeReceiverGlsl(count: number, filter: string, pcss: boolean): string {
  if (count < 2) return filter;
  if (count > 4) return packedCascadeReceiverGlsl(count, filter, pcss);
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
  float d = max(dot(u_csmDepth, vec4(world, 1.0)), 0.0);
  if (u_csmDepth == vec4(0.0)) d = length(world - u_cameraPositionNear.xyz);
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
  if (count > 4) return packedCascadeReceiverWgsl(count, filter, pcss);
  const taps = Array.from({ length: count }, (_, i) => {
    const map = i === 0 ? "u_shadowMapTexture" : `u_csmMap${i}`;
    return `if (SEL == ${i}u) { return textureSampleLevel(${map}Texture, ${map}Sampler, uv, 0.0); }`;
  });
  const functions = filter
    .replace(/textureSampleLevel\(u_shadowMapTextureTexture, u_shadowMapTextureSampler, (vec2f\([^)]*\)), 0\.0\)/g, "a3dCascadeSample($1)")
    .replaceAll("material.shadowMatrix", "material.csmMatrices[a3dSplit]")
    .replaceAll("material.shadowTexel.z", "material.csmNormal[a3dSplit]")
    .replaceAll("material.localShadowTexel.z", "material.csmRadius[a3dSplit]");
  // An if chain, not a switch: Metal (Chrome on Apple GPUs) compiles a switch that samples a texture per case into a
  // program several times slower across the whole draw, even in lights that never take the shadow lookup.
  return `${CASCADE_SELECT_WGSL}
var<private> a3dSplit: u32;
fn a3dCascadeSample(uv: vec2f) -> vec4f {
  ${taps.map((tap) => tap.replace("SEL", "a3dSplit")).join("\n  ")}
  return vec4f(1.0);
}
${functions}
fn a3dSampleSplit(world: vec3f, n: vec3f, l: vec3f, frag: vec2f, sun: bool) -> f32 {
  ${pcss ? "if (sun && material.csmRadius[a3dSplit] > 0.0) { return generatedForwardShadowPcss(world, n, frag); }" : ""}
  return generatedForwardShadow(world, n, l);
}
fn a3dCascadeVisibility(world: vec3f, n: vec3f, l: vec3f, frag: vec2f, sun: bool) -> f32 {
  var d = max(dot(material.csmDepth, vec4f(world, 1.0)), 0.0);
  if (all(material.csmDepth == vec4f(0.0))) { d = length(world - frame.cameraPositionNear.xyz); }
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


/**
 * 5..8 cascades, two per texture: cascade `c` lives in texture `c >> 1` (`u_shadowMapTexture`, `u_csmMap1..3`), left half
 * for even `c`, right half for odd. Matrices and filters stay cascade-local (uv 0..1 over the cascade); the sample helper
 * clamps u to the cascade's outermost texel centres and maps it into its half, so every tap behaves like clamp-to-edge
 * on a map of its own and no filter reads the neighbouring cascade.
 */
function packedCascadeReceiverGlsl(count: number, filter: string, pcss: boolean): string {
  const textures = cascadeTextureCount(count);
  const extra = Array.from({ length: textures - 1 }, (_, i) => i + 1);
  const call = `a3dForwardLightShadow${pcss ? "Pcss" : ""}(kind, castsShadow, world, normal, direction)`;
  const functions = filter.slice(filter.indexOf("float a3dForwardShadowFactor("))
    .replaceAll("texture(u_shadowMapTexture, ", "a3dCascadeSample(")
    .replaceAll("u_shadowMapMatrix", "a3dCascadeMatrix()")
    .replaceAll("u_shadowMapNormalBias", "a3dCsmLane(u_csmNormal, u_csmNormal2, a3dSplit)")
    .replaceAll("u_shadowPcss.x", "a3dCsmLane(u_csmRadius, u_csmRadius2, a3dSplit)");
  return `${filter.slice(0, filter.indexOf("float a3dForwardShadowFactor("))}
uniform vec4 u_csmFar;
uniform vec4 u_csmStart;
uniform vec4 u_csmNormal;
uniform vec4 u_csmRadius;
uniform vec4 u_csmDepth;
uniform vec4 u_csmFar2;
uniform vec4 u_csmStart2;
uniform vec4 u_csmNormal2;
uniform vec4 u_csmRadius2;
uniform mat4 u_csmMatrices[4];
uniform mat4 u_csmMatrices2[4];
${extra.map(i => `uniform sampler2D u_csmMap${i};`).join("\n")}
${CASCADE_SELECT_PACKED_GLSL}
int a3dSplit;
mat4 a3dCascadeMatrix() {
  if (a3dSplit == 0) return u_shadowMapMatrix;
  return a3dSplit < 4 ? u_csmMatrices[a3dSplit] : u_csmMatrices2[a3dSplit - 4];
}
vec4 a3dCascadeSample(vec2 uv) {
  int a3dTarget = a3dSplit / 2;
  float edge = 0.5 / float(textureSize(u_shadowMapTexture, 0).y);
  vec2 packedUv = vec2((clamp(uv.x, edge, 1.0 - edge) + float(a3dSplit - 2 * a3dTarget)) * 0.5, uv.y);
  ${extra.map(i => `if (a3dTarget == ${i}) return textureLod(u_csmMap${i}, packedUv, 0.0);`).join("\n  ")}
  return textureLod(u_shadowMapTexture, packedUv, 0.0);
}
${functions}
float a3dCascadeVisibility(float kind, float castsShadow, vec3 world, vec3 normal, vec3 direction) {
  float d = max(dot(u_csmDepth, vec4(world, 1.0)), 0.0);
  if (u_csmDepth == vec4(0.0)) d = length(world - u_cameraPositionNear.xyz);
  a3dSplit = a3dCascadeIndex8(d, u_csmFar, u_csmFar2, ${count});
  float visibility = ${call};
  float w = a3dCascadeWeight(d, a3dCsmLane(u_csmStart, u_csmStart2, a3dSplit), a3dCsmLane(u_csmFar, u_csmFar2, a3dSplit));
  if (w > 0.0 && a3dSplit < ${count - 1}) {
    a3dSplit++;
    return mix(visibility, ${call}, w);
  }
  return visibility;
}`;
}

function packedCascadeReceiverWgsl(count: number, filter: string, pcss: boolean): string {
  const textures = cascadeTextureCount(count);
  const taps = Array.from({ length: textures }, (_, i) => {
    const map = i === 0 ? "u_shadowMapTexture" : `u_csmMap${i}`;
    return `if (SEL == ${i}u) { return textureSampleLevel(${map}Texture, ${map}Sampler, packedUv, 0.0); }`;
  });
  const functions = filter
    .replace(/textureSampleLevel\(u_shadowMapTextureTexture, u_shadowMapTextureSampler, (vec2f\([^)]*\)), 0\.0\)/g, "a3dCascadeSample($1)")
    .replaceAll("material.shadowMatrix", "a3dCsmMatrix(a3dSplit)")
    .replaceAll("material.shadowTexel.z", "a3dCsmLane(material.csmNormal, material.csmNormal2, a3dSplit)")
    .replaceAll("material.localShadowTexel.z", "a3dCsmLane(material.csmRadius, material.csmRadius2, a3dSplit)");
  // An if chain, not a switch: Metal (Chrome on Apple GPUs) compiles a switch that samples a texture per case into a
  // program several times slower across the whole draw, even in lights that never take the shadow lookup.
  return `${CASCADE_SELECT_PACKED_WGSL}
var<private> a3dSplit: u32;
fn a3dCsmMatrix(i: u32) -> mat4x4f {
  if (i < 4u) { return material.csmMatrices[i]; }
  return material.csmMatrices2[i - 4u];
}
fn a3dCascadeSample(uv: vec2f) -> vec4f {
  let edge = 0.5 / f32(textureDimensions(u_shadowMapTextureTexture, 0).y);
  let packedUv = vec2f((clamp(uv.x, edge, 1.0 - edge) + f32(a3dSplit & 1u)) * 0.5, uv.y);
  let level = a3dSplit >> 1u;
  ${taps.map((tap) => tap.replace("SEL", "level")).join("\n  ")}
  return vec4f(1.0);
}
${functions}
fn a3dSampleSplit(world: vec3f, n: vec3f, l: vec3f, frag: vec2f, sun: bool) -> f32 {
  ${pcss ? "if (sun && a3dCsmLane(material.csmRadius, material.csmRadius2, a3dSplit) > 0.0) { return generatedForwardShadowPcss(world, n, frag); }" : ""}
  return generatedForwardShadow(world, n, l);
}
fn a3dCascadeVisibility(world: vec3f, n: vec3f, l: vec3f, frag: vec2f, sun: bool) -> f32 {
  var d = max(dot(material.csmDepth, vec4f(world, 1.0)), 0.0);
  if (all(material.csmDepth == vec4f(0.0))) { d = length(world - frame.cameraPositionNear.xyz); }
  a3dSplit = a3dCascadeIndex8(d, material.csmFar, material.csmFar2, ${count});
  let visibility = a3dSampleSplit(world, n, l, frag, sun);
  let w = a3dCascadeWeight(d, a3dCsmLane(material.csmStart, material.csmStart2, a3dSplit), a3dCsmLane(material.csmFar, material.csmFar2, a3dSplit));
  if (w > 0.0 && a3dSplit < ${count - 1}u) {
    a3dSplit += 1u;
    return mix(visibility, a3dSampleSplit(world, n, l, frag, sun), w);
  }
  return visibility;
}`;
}
