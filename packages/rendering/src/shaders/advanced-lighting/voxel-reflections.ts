/**
 * Voxel-traced reflections for the generated forward programs (`a3d.voxelReflections`).
 *
 * The volume is a `VoxelIndirectLighting` render texture (a packed RGBA32F pyramid of premultiplied surface
 * radiance and coverage; see `VoxelIndirectRenderData`). `a3dVoxelReflection` traces the mirror direction
 * `reflect(-V, N)` from the shaded point: below the mirror roughness threshold it walks base cells (a 3D DDA in
 * cell steps), above it it marches a cone whose half-angle follows roughness, sampling the pyramid levels.
 * It returns the reflected radiance and its coverage (1 - transmittance); the caller blends the result over the
 * environment specular by coverage, so off-screen and probe-only surfaces get real reflections and a miss keeps
 * the environment. Screen-space reflections composite over this forward result afterwards (SSR first where the
 * ray is on screen, voxels for the misses).
 *
 * Uniforms: `min` = (bounds min, mirror roughness threshold), `max` = (bounds max, max distance),
 * `resolution` = (cells xyz, level count), `levels[7]` = (dims xyz, texel offset), `config` = (max steps, 0, 0, 0).
 */
export const VOXEL_REFLECTION_GLSL = /* glsl */ `
vec4 a3dVoxelReflLoad(sampler2D source, ivec3 index, vec4 level) {
  ivec3 dims = ivec3(level.xyz);
  index = clamp(index, ivec3(0), dims - 1);
  int flatIndex = int(level.w) + ((index.z * dims.y + index.y) * dims.x + index.x);
  int width = textureSize(source, 0).x;
  return texelFetch(source, ivec2(flatIndex % width, flatIndex / width), 0);
}
vec4 a3dVoxelReflLevel(sampler2D source, vec3 point, vec3 boundsMin, vec3 boundsMax, ivec3 resolution, vec4 level, float scale) {
  ivec3 dims = ivec3(level.xyz);
  vec3 p = (point - boundsMin) / (boundsMax - boundsMin) * vec3(resolution) / scale - 0.5;
  ivec3 lo = ivec3(floor(p));
  vec3 f = clamp(p - vec3(lo), 0.0, 1.0);
  vec4 a = mix(a3dVoxelReflLoad(source, lo, level), a3dVoxelReflLoad(source, lo + ivec3(1, 0, 0), level), f.x);
  vec4 b = mix(a3dVoxelReflLoad(source, lo + ivec3(0, 1, 0), level), a3dVoxelReflLoad(source, lo + ivec3(1, 1, 0), level), f.x);
  vec4 c = mix(a3dVoxelReflLoad(source, lo + ivec3(0, 0, 1), level), a3dVoxelReflLoad(source, lo + ivec3(1, 0, 1), level), f.x);
  vec4 d = mix(a3dVoxelReflLoad(source, lo + ivec3(0, 1, 1), level), a3dVoxelReflLoad(source, lo + ivec3(1, 1, 1), level), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}
vec4 a3dVoxelReflection(sampler2D source, vec3 world, vec3 normal, vec3 view, float roughness,
                        vec4 minParams, vec4 maxParams, vec4 resolutionParams, vec4 levels[7], vec4 config) {
  vec3 boundsMin = minParams.xyz, boundsMax = maxParams.xyz;
  if (any(lessThan(world, boundsMin)) || any(greaterThan(world, boundsMax))) return vec4(0.0);
  ivec3 resolution = ivec3(resolutionParams.xyz);
  int levelCount = int(resolutionParams.w);
  vec3 cell = (boundsMax - boundsMin) / vec3(resolution);
  vec3 n = normalize(normal);
  vec3 direction = normalize(reflect(-normalize(view), n));
  // Leave the receiver's own cell along the normal before marching.
  vec3 origin = world + n * max(cell.x, max(cell.y, cell.z)) * 1.01;
  float exitDistance = maxParams.w;
  for (int axis = 0; axis < 3; axis += 1) {
    if (abs(direction[axis]) > 1e-6) {
      float d0 = (boundsMin[axis] - origin[axis]) / direction[axis];
      float d1 = (boundsMax[axis] - origin[axis]) / direction[axis];
      exitDistance = min(exitDistance, max(d0, d1));
    }
  }
  float base = 1.0 / length(direction / cell);
  bool mirror = roughness < minParams.w;
  float halfAngle = clamp(roughness * roughness * 1.2, 0.02, 0.9);
  float distance = base * 0.5;
  float transmittance = 1.0;
  vec3 radiance = vec3(0.0);
  int maxSteps = int(config.x);
  for (int step = 0; step < 256; step += 1) {
    if (step >= maxSteps || distance > exitDistance || transmittance <= 0.01) break;
    vec3 point = origin + direction * distance;
    vec4 value;
    if (mirror) {
      value = a3dVoxelReflLoad(source, ivec3(floor((point - boundsMin) / cell)), levels[0]);
      distance += base;
    } else {
      float diameter = max(base, 2.0 * distance * tan(halfAngle));
      float lod = clamp(log2(diameter / base), 0.0, float(levelCount - 1));
      int low = int(floor(lod));
      int high = min(levelCount - 1, low + 1);
      vec4 a = a3dVoxelReflLevel(source, point, boundsMin, boundsMax, resolution, levels[low], exp2(float(low)));
      vec4 b = a3dVoxelReflLevel(source, point, boundsMin, boundsMax, resolution, levels[high], exp2(float(high)));
      value = mix(a, b, lod - float(low));
      distance += max(base, diameter * 0.5);
    }
    radiance += transmittance * value.rgb;
    transmittance *= 1.0 - clamp(value.a, 0.0, 1.0);
  }
  float coverage = 1.0 - transmittance;
  // Radiance is premultiplied coverage; normalise so a partially covered hit keeps its colour.
  return vec4(coverage > 1e-4 ? radiance / coverage : vec3(0.0), coverage);
}
`;

/** WGSL twin of `VOXEL_REFLECTION_GLSL`. */
export const VOXEL_REFLECTION_WGSL = /* wgsl */ `
fn a3dVoxelReflLoad(source: texture_2d<f32>, inputIndex: vec3i, level: vec4f) -> vec4f {
  let dims = vec3i(level.xyz);
  let index = clamp(inputIndex, vec3i(0), dims - vec3i(1));
  let flatIndex = i32(level.w) + ((index.z * dims.y + index.y) * dims.x + index.x);
  let width = i32(textureDimensions(source).x);
  return textureLoad(source, vec2i(flatIndex % width, flatIndex / width), 0);
}
fn a3dVoxelReflLevel(source: texture_2d<f32>, point: vec3f, boundsMin: vec3f, boundsMax: vec3f, resolution: vec3i, level: vec4f, scale: f32) -> vec4f {
  let p = (point - boundsMin) / (boundsMax - boundsMin) * vec3f(resolution) / scale - vec3f(0.5);
  let lo = vec3i(floor(p));
  let f = clamp(p - vec3f(lo), vec3f(0.0), vec3f(1.0));
  let a = mix(a3dVoxelReflLoad(source, lo, level), a3dVoxelReflLoad(source, lo + vec3i(1, 0, 0), level), f.x);
  let b = mix(a3dVoxelReflLoad(source, lo + vec3i(0, 1, 0), level), a3dVoxelReflLoad(source, lo + vec3i(1, 1, 0), level), f.x);
  let c = mix(a3dVoxelReflLoad(source, lo + vec3i(0, 0, 1), level), a3dVoxelReflLoad(source, lo + vec3i(1, 0, 1), level), f.x);
  let d = mix(a3dVoxelReflLoad(source, lo + vec3i(0, 1, 1), level), a3dVoxelReflLoad(source, lo + vec3i(1, 1, 1), level), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}
fn a3dVoxelReflection(source: texture_2d<f32>, world: vec3f, normal: vec3f, view: vec3f, roughness: f32,
                      minParams: vec4f, maxParams: vec4f, resolutionParams: vec4f, levels: array<vec4f, 7>, config: vec4f) -> vec4f {
  let boundsMin = minParams.xyz;
  let boundsMax = maxParams.xyz;
  if (any(world < boundsMin) || any(world > boundsMax)) { return vec4f(0.0); }
  let resolution = vec3i(resolutionParams.xyz);
  let levelCount = i32(resolutionParams.w);
  let cell = (boundsMax - boundsMin) / vec3f(resolution);
  let n = normalize(normal);
  let direction = normalize(reflect(-normalize(view), n));
  let origin = world + n * max(cell.x, max(cell.y, cell.z)) * 1.01;
  var exitDistance = maxParams.w;
  for (var axis = 0; axis < 3; axis += 1) {
    if (abs(direction[axis]) > 1e-6) {
      let d0 = (boundsMin[axis] - origin[axis]) / direction[axis];
      let d1 = (boundsMax[axis] - origin[axis]) / direction[axis];
      exitDistance = min(exitDistance, max(d0, d1));
    }
  }
  let base = 1.0 / length(direction / cell);
  let mirror = roughness < minParams.w;
  let halfAngle = clamp(roughness * roughness * 1.2, 0.02, 0.9);
  var voxelLevels = levels;
  var distance = base * 0.5;
  var transmittance = 1.0;
  var radiance = vec3f(0.0);
  let maxSteps = i32(config.x);
  for (var step = 0; step < 256; step += 1) {
    if (step >= maxSteps || distance > exitDistance || transmittance <= 0.01) { break; }
    let point = origin + direction * distance;
    var value: vec4f;
    if (mirror) {
      value = a3dVoxelReflLoad(source, vec3i(floor((point - boundsMin) / cell)), voxelLevels[0]);
      distance += base;
    } else {
      let diameter = max(base, 2.0 * distance * tan(halfAngle));
      let lod = clamp(log2(diameter / base), 0.0, f32(levelCount - 1));
      let low = i32(floor(lod));
      let high = min(levelCount - 1, low + 1);
      let a = a3dVoxelReflLevel(source, point, boundsMin, boundsMax, resolution, voxelLevels[low], exp2(f32(low)));
      let b = a3dVoxelReflLevel(source, point, boundsMin, boundsMax, resolution, voxelLevels[high], exp2(f32(high)));
      value = mix(a, b, lod - f32(low));
      distance += max(base, diameter * 0.5);
    }
    radiance += transmittance * value.rgb;
    transmittance *= 1.0 - clamp(value.a, 0.0, 1.0);
  }
  let coverage = 1.0 - transmittance;
  return vec4f(select(vec3f(0.0), radiance / max(coverage, 1e-4), coverage > 1e-4), coverage);
}
`;
