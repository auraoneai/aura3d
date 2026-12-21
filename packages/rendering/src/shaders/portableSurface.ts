import { localFilterGlsl, localFilterWgsl } from "../program/chunks/local_filter";
import { VARIANCE_RECEIVER_GLSL, VARIANCE_RECEIVER_WGSL } from "../shadows/VarianceReceiver";

// Shared by graph and classic programs. Keep the raw atlas coordinate conventions,
// bias, filtering and tagged variance comparison identical on each backend.
export const GRAPH_SKINNING_WGSL = `
fn auraGraphJoint(raw: f32) -> mat4x4<f32> {
  let joint = clamp(i32(raw), 0, max(i32(aura.u_jointCount) - 1, 0));
  if (aura.u_jointPaletteMode > 0.5) {
    let first = joint * 4;
    let width = max(i32(aura.u_jointPaletteTextureSize.x), 1);
    let row = first / width;
    let column = first - row * width;
    return mat4x4<f32>(
      textureLoad(u_jointPaletteTextureTexture, vec2<i32>(column, row), 0),
      textureLoad(u_jointPaletteTextureTexture, vec2<i32>(column + 1, row), 0),
      textureLoad(u_jointPaletteTextureTexture, vec2<i32>(column + 2, row), 0),
      textureLoad(u_jointPaletteTextureTexture, vec2<i32>(column + 3, row), 0));
  }
  return aura.u_jointMatrices[u32(min(joint, 95))];
}
fn auraGraphSkin4(joints: vec4<f32>, weights: vec4<f32>) -> mat4x4<f32> {
  return auraGraphJoint(joints.x) * weights.x + auraGraphJoint(joints.y) * weights.y
    + auraGraphJoint(joints.z) * weights.z + auraGraphJoint(joints.w) * weights.w;
}`;

export const ATLAS_UNIFORMS = `uniform sampler2D u_localShadowAtlas;
uniform mat4 u_localShadowMatrices[6];
uniform vec4 u_localShadowRects[6];
uniform vec4 u_localShadowReceivers[6];
uniform vec4 u_localShadowTexelScale[2];
uniform vec4 u_localShadowParams;
uniform vec2 u_localShadowAtlasTexel;`;

export const ATLAS_GLSL = `float auraGraphAtlasCompare(vec2 uv, float reference) {
  vec2 pixel = uv / u_localShadowAtlasTexel - 0.5;
  vec2 base = floor(pixel);
  vec2 f = fract(pixel);
  vec2 origin = (base + 0.5) * u_localShadowAtlasTexel;
  float a = a3dShadowVisibility(texture(u_localShadowAtlas, origin), reference);
  float b = a3dShadowVisibility(texture(u_localShadowAtlas, origin + vec2(u_localShadowAtlasTexel.x, 0.0)), reference);
  float c = a3dShadowVisibility(texture(u_localShadowAtlas, origin + vec2(0.0, u_localShadowAtlasTexel.y)), reference);
  float d = a3dShadowVisibility(texture(u_localShadowAtlas, origin + u_localShadowAtlasTexel), reference);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
${localFilterGlsl("auraGraphAtlasCompare(uv, reference)", "a3dShadowVisibility(texture(u_localShadowAtlas, tap), reference)")}
vec3 auraGraphLocalCubeFaceView(vec3 d, int face) {
  if (face == 0) return vec3(-d.z, -d.y, -d.x);
  if (face == 1) return vec3(d.z, -d.y, d.x);
  if (face == 2) return vec3(d.x, d.z, -d.y);
  if (face == 3) return vec3(d.x, -d.z, d.y);
  if (face == 4) return vec3(d.x, -d.y, -d.z);
  return vec3(-d.x, -d.y, d.z);
}

// face < 0: a tile whose matrix takes world positions (every spot, and a point light's tile outside the block plan).
vec4 auraGraphLocalShadowClip(int tile, int face, vec3 lightPosition, vec3 point) {
  return u_localShadowMatrices[tile] * vec4(face < 0 ? point : auraGraphLocalCubeFaceView(point - lightPosition, face), 1.0);
}

float auraGraphAtlasShadow(float kind, float slot, vec3 lightPosition, vec3 world, vec3 n, vec3 l) {
  if (u_localShadowParams.x <= 0.0 || slot < 0.5 || kind < 0.5 || kind > 3.5) return 1.0;
  int tile = int(slot + 0.5) - 1;
  int face = -1;
  if (kind < 1.5) {
    vec3 direction = world - lightPosition;
    vec3 a = abs(direction);
    int cubeFace = a.x >= a.y && a.x >= a.z ? (direction.x >= 0.0 ? 0 : 1) : (a.y >= a.z ? (direction.y >= 0.0 ? 2 : 3) : (direction.z >= 0.0 ? 4 : 5));
    if (u_localShadowTexelScale[1].z > 0.5) face = cubeFace; else tile += cubeFace;
  }
  if (tile < 0 || tile >= 6) return 1.0;
  vec4 axis = auraGraphLocalShadowClip(tile, face, lightPosition, world);
  // A two-sided rect light's back tile is the next tile, looking the opposite way from the same centre: a receiver
  // behind the front tile (w <= 0) whose next tile mirrors that depth takes the back tile.
  if (kind > 2.5 && axis.w <= 0.0 && tile < 5) {
    vec4 back = auraGraphLocalShadowClip(tile + 1, -1, lightPosition, world);
    if (back.w > 0.0 && abs(back.w + axis.w) <= 0.001 * max(1.0, back.w)) { tile += 1; axis = back; }
  }
  if (axis.w <= 0.0) return 1.0;
  float texelWorld = axis.w * u_localShadowTexelScale[tile / 4][tile - (tile / 4) * 4];
  float nl = clamp(abs(dot(n, l)), 0.0, 1.0);
  float slope = min(sqrt(max(1.0 - nl * nl, 0.0)) / max(nl, 0.05), 8.0);
  vec4 tuning = u_localShadowReceivers[tile];
  vec3 receiver = world + n * (tuning.z * (mod(tuning.w, 4.0) >= 2.0 ? 1.0 : texelWorld));
  vec4 projectedPosition = auraGraphLocalShadowClip(tile, face, lightPosition, receiver);
  if (projectedPosition.w <= 0.0) return 1.0;
  vec3 projected = projectedPosition.xyz / projectedPosition.w;
  if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z < 0.0 || projected.z > 1.0) return 1.0;
  vec3 biased = receiver + l * (texelWorld * ((mod(tuning.w, 2.0) > 0.5 ? 0.0 : u_localShadowParams.y) + u_localShadowParams.z * slope));
  vec4 biasedPosition = auraGraphLocalShadowClip(tile, face, lightPosition, biased);
  float reference = clamp(biasedPosition.z / max(biasedPosition.w, 0.0001) - tuning.y, 0.0, 1.0);
  vec4 rect = u_localShadowRects[tile];
  if (face >= 0) {
    vec2 cell = rect.zw / vec2(3.0, 2.0);
    rect = vec4(rect.xy + cell * vec2(float(face - (face / 3) * 3), float(face / 3)), cell);
  }
  vec2 halfTexel = 0.5 * u_localShadowAtlasTexel;
  vec2 uv = clamp(rect.xy + projected.xy * rect.zw, rect.xy + halfTexel, rect.xy + rect.zw - halfTexel);
  return mix(1.0, a3dLocalFilter(uv, reference, rect, tuning.w), clamp(u_localShadowParams.x * tuning.x, 0.0, 1.0));
}`;

export const ATLAS_WGSL = `fn auraGraphAtlasDepth(uv: vec2<f32>) -> vec4f {
  return textureSampleLevel(u_localShadowAtlasTexture, u_localShadowAtlasSampler, vec2<f32>(uv.x, 1.0 - uv.y), 0.0);
}
fn auraGraphAtlasCompare(uv: vec2<f32>, reference: f32) -> f32 {
  let texel = aura.u_localShadowAtlasTexel;
  let pixel = uv / texel - vec2<f32>(0.5);
  let base = floor(pixel);
  let f = fract(pixel);
  let origin = (base + vec2<f32>(0.5)) * texel;
  let a = a3dShadowVisibility(auraGraphAtlasDepth(origin), reference);
  let b = a3dShadowVisibility(auraGraphAtlasDepth(origin + vec2<f32>(texel.x, 0.0)), reference);
  let c = a3dShadowVisibility(auraGraphAtlasDepth(origin + vec2<f32>(0.0, texel.y)), reference);
  let d = a3dShadowVisibility(auraGraphAtlasDepth(origin + texel), reference);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
${localFilterWgsl("auraGraph", "aura.u_localShadowAtlasTexel")}
fn auraGraphLocalCubeFaceView(d: vec3f, face: i32) -> vec3f {
  if (face == 0) { return vec3f(-d.z, -d.y, -d.x); }
  if (face == 1) { return vec3f(d.z, -d.y, d.x); }
  if (face == 2) { return vec3f(d.x, d.z, -d.y); }
  if (face == 3) { return vec3f(d.x, -d.z, d.y); }
  if (face == 4) { return vec3f(d.x, -d.y, -d.z); }
  return vec3f(-d.x, -d.y, d.z);
}
fn auraGraphLocalShadowClip(tile: i32, face: i32, lightPosition: vec3f, point: vec3f) -> vec4f {
  var local = point;
  if (face >= 0) { local = auraGraphLocalCubeFaceView(point - lightPosition, face); }
  return aura.u_localShadowMatrices[u32(tile)] * vec4f(local, 1.0);
}
fn auraGraphAtlasShadow(kind: f32, slot: f32, lightPosition: vec3<f32>, world: vec3<f32>, n: vec3<f32>, l: vec3<f32>) -> f32 {
  if (aura.u_localShadowParams.x <= 0.0 || slot < 0.5 || kind < 0.5 || kind > 3.5) { return 1.0; }
  var tile = i32(slot + 0.5) - 1;
  var cubeFace = -1;
  if (kind < 1.5) {
    let direction = world - lightPosition;
    let a = abs(direction);
    var face = 0;
    if (a.x >= a.y && a.x >= a.z) { face = select(1, 0, direction.x >= 0.0); }
    else if (a.y >= a.z) { face = select(3, 2, direction.y >= 0.0); }
    else { face = select(5, 4, direction.z >= 0.0); }
    if (aura.u_localShadowTexelScale[1].z > 0.5) { cubeFace = face; } else { tile += face; }
  }
  if (tile < 0 || tile >= 6) { return 1.0; }
  var axis = auraGraphLocalShadowClip(tile, cubeFace, lightPosition, world);
  if (kind > 2.5 && axis.w <= 0.0 && tile < 5) {
    let back = auraGraphLocalShadowClip(tile + 1, -1, lightPosition, world);
    if (back.w > 0.0 && abs(back.w + axis.w) <= 0.001 * max(1.0, back.w)) { tile += 1; axis = back; }
  }
  if (axis.w <= 0.0) { return 1.0; }
  let row = u32(tile / 4);
  let texelWorld = axis.w * aura.u_localShadowTexelScale[row][u32(tile % 4)];
  let nl = clamp(abs(dot(n, l)), 0.0, 1.0);
  let slope = min(sqrt(max(1.0 - nl * nl, 0.0)) / max(nl, 0.05), 8.0);
  let tuning = aura.u_localShadowReceivers[u32(tile)];
  let receiver = world + n * (tuning.z * select(texelWorld, 1.0, (u32(tuning.w) & 2u) != 0u));
  let projectedPosition = auraGraphLocalShadowClip(tile, cubeFace, lightPosition, receiver);
  if (projectedPosition.w <= 0.0) { return 1.0; }
  let projected = projectedPosition.xyz / projectedPosition.w;
  if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z < 0.0 || projected.z > 1.0) { return 1.0; }
  let biased = receiver + l * (texelWorld * (select(aura.u_localShadowParams.y, 0.0, (u32(tuning.w) & 1u) != 0u) + aura.u_localShadowParams.z * slope));
  let biasedPosition = auraGraphLocalShadowClip(tile, cubeFace, lightPosition, biased);
  let reference = clamp(biasedPosition.z / max(biasedPosition.w, 0.0001) - tuning.y, 0.0, 1.0);
  var rect = aura.u_localShadowRects[u32(tile)];
  if (cubeFace >= 0) {
    let cell = rect.zw / vec2f(3.0, 2.0);
    rect = vec4f(rect.xy + cell * vec2f(f32(cubeFace % 3), f32(cubeFace / 3)), cell);
  }
  let halfTexel = 0.5 * aura.u_localShadowAtlasTexel;
  let uv = clamp(rect.xy + projected.xy * rect.zw, rect.xy + halfTexel, rect.xy + rect.zw - halfTexel);
  return mix(1.0, a3dLocalFilter(uv, reference, rect, tuning.w), clamp(aura.u_localShadowParams.x * tuning.x, 0.0, 1.0));
}`;
export const portableSurface = Object.freeze({
  skinningWgsl: GRAPH_SKINNING_WGSL,
  localShadowGlsl: [ATLAS_UNIFORMS, VARIANCE_RECEIVER_GLSL, ATLAS_GLSL].join("\n"),
  localShadowWgsl: [VARIANCE_RECEIVER_WGSL, ATLAS_WGSL].join("\n")
});
