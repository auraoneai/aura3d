/**
 * Load-only consumer of VoxelIndirectLighting.renderData(). `levels` contains
 * at most seven vec4s (dimensions xyz, flat-texel offset), with scale 2^level.
 * The caller validates the complete pyramid, bounds, quality limits and live
 * RGBA32F 2D resource before invoking this function. Texels contain linear
 * radiance premultiplied by opacity; no hardware float filtering is required.
 *
 * Matches the bounded CPU hemisphere-cone approximation, including weighted
 * odd-sized mip-cell centers, anisotropic cells and front-to-back composition.
 * The result converts unit-albedo exit radiance to irradiance (E = pi * L).
 * Its alpha is an independent spatial influence, not voxel opacity.
 */
export const NATIVE_VOXEL_GLSL = /* glsl */ `
vec4 a3dNativeVoxelLoad(sampler2D source, ivec3 index, vec4 level) {
  ivec3 dims = ivec3(level.xyz);
  int flatIndex = int(level.w) + ((index.z * dims.y + index.y) * dims.x + index.x);
  int width = textureSize(source, 0).x;
  return texelFetch(source, ivec2(flatIndex % width, flatIndex / width), 0);
}

float a3dNativeVoxelCenter(int index, float scale, int resolution) {
  return (float(index) * scale + min(float(index + 1) * scale, float(resolution))) * 0.5;
}

vec4 a3dNativeVoxelLevel(sampler2D source, vec3 point, vec3 boundsMin, vec3 boundsMax,
                          ivec3 resolution, vec4 level, int levelIndex) {
  ivec3 dims = ivec3(level.xyz);
  float scale = exp2(float(levelIndex));
  vec3 p = (point - boundsMin) / (boundsMax - boundsMin) * vec3(resolution);
  ivec3 lo = ivec3(0), hi = ivec3(0);
  vec3 f = vec3(0.0);
  for (int axis = 0; axis < 3; axis += 1) {
    int last = dims[axis] - 1;
    if (last == 0 || p[axis] <= a3dNativeVoxelCenter(0, scale, resolution[axis])) {
      lo[axis] = 0; hi[axis] = 0;
    } else if (p[axis] >= a3dNativeVoxelCenter(last, scale, resolution[axis])) {
      lo[axis] = last; hi[axis] = last;
    } else {
      int raw = clamp(int(floor(p[axis] / scale - 0.5)), 0, last - 1);
      lo[axis] = raw; hi[axis] = raw + 1;
      float first = a3dNativeVoxelCenter(raw, scale, resolution[axis]);
      float second = a3dNativeVoxelCenter(raw + 1, scale, resolution[axis]);
      f[axis] = (p[axis] - first) / (second - first);
    }
  }
  vec4 a = mix(a3dNativeVoxelLoad(source, ivec3(lo.x, lo.y, lo.z), level), a3dNativeVoxelLoad(source, ivec3(hi.x, lo.y, lo.z), level), f.x);
  vec4 b = mix(a3dNativeVoxelLoad(source, ivec3(lo.x, hi.y, lo.z), level), a3dNativeVoxelLoad(source, ivec3(hi.x, hi.y, lo.z), level), f.x);
  vec4 c = mix(a3dNativeVoxelLoad(source, ivec3(lo.x, lo.y, hi.z), level), a3dNativeVoxelLoad(source, ivec3(hi.x, lo.y, hi.z), level), f.x);
  vec4 d = mix(a3dNativeVoxelLoad(source, ivec3(lo.x, hi.y, hi.z), level), a3dNativeVoxelLoad(source, ivec3(hi.x, hi.y, hi.z), level), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}

vec3 a3dNativeVoxelCone(sampler2D source, vec3 origin, vec3 direction, vec3 boundsMin, vec3 boundsMax,
                        ivec3 resolution, vec4 levels[7], int levelCount, int maxSteps,
                        float maxDistance, float halfAngle) {
  vec3 cell = (boundsMax - boundsMin) / vec3(resolution);
  direction = normalize(direction);
  float distance = min(maxDistance, min(cell.x, min(cell.y, cell.z)) * 0.5);
  float exitDistance = maxDistance;
  for (int axis = 0; axis < 3; axis += 1) {
    if (abs(direction[axis]) < 1e-12) {
      if (origin[axis] < boundsMin[axis] || origin[axis] > boundsMax[axis]) return vec3(0.0);
    } else {
      float d0 = (boundsMin[axis] - origin[axis]) / direction[axis];
      float d1 = (boundsMax[axis] - origin[axis]) / direction[axis];
      distance = max(distance, min(d0, d1));
      exitDistance = min(exitDistance, max(d0, d1));
    }
  }
  if (distance > exitDistance) return vec3(0.0);
  float base = 1.0 / length(direction / cell);
  float transmittance = 1.0;
  vec3 radiance = vec3(0.0);
  ivec3 lastCell = ivec3(-1);
  for (int step = 0; step < 128; step += 1) {
    if (step >= maxSteps || distance > exitDistance || transmittance <= 1e-4) break;
    if (halfAngle == 0.0) {
      ivec3 coord = clamp(ivec3(floor((origin + direction * distance - boundsMin) / cell)), ivec3(0), resolution - ivec3(1));
      if (any(notEqual(coord, lastCell))) {
        vec4 value = a3dNativeVoxelLoad(source, coord, levels[0]);
        radiance += transmittance * value.rgb;
        transmittance *= 1.0 - value.a;
        lastCell = coord;
      }
      distance += base;
      continue;
    }
    float diameter = max(base, 2.0 * distance * tan(halfAngle));
    float lod = clamp(log2(diameter / base), 0.0, float(levelCount - 1));
    int low = int(floor(lod));
    int high = min(levelCount - 1, low + 1);
    vec3 point = origin + direction * distance;
    vec4 a = a3dNativeVoxelLevel(source, point, boundsMin, boundsMax, resolution, levels[low], low);
    vec4 b = a3dNativeVoxelLevel(source, point, boundsMin, boundsMax, resolution, levels[high], high);
    vec4 sampleValue = mix(a, b, lod - float(low));
    radiance += transmittance * sampleValue.rgb;
    transmittance *= 1.0 - clamp(sampleValue.a, 0.0, 1.0);
    distance += max(base, diameter * 0.5);
  }
  return radiance;
}

// Irradiance the radiance cache gathered per surface cell (one block of texels after the pyramid: rgb, and the cell's
// packed octahedral normal, 0 for no surface), interpolated between the cells around the receiver that face its way.
// w = 0: no such cell, and the caller traces cones.
vec4 a3dNativeVoxelCellIrradiance(sampler2D source, vec3 world, vec3 n, vec3 boundsMin, vec3 boundsMax,
                                  ivec3 resolution, vec4 levels[7], int levelCount) {
  vec4 lastLevel = levels[levelCount - 1];
  vec4 block = vec4(vec3(resolution), lastLevel.w + lastLevel.x * lastLevel.y * lastLevel.z);
  vec3 p = (world - boundsMin) / (boundsMax - boundsMin) * vec3(resolution) - 0.5;
  ivec3 lower = ivec3(floor(p));
  vec3 f = p - vec3(lower);
  vec4 total = vec4(0.0);
  for (int corner = 0; corner < 8; corner += 1) {
    ivec3 offset = ivec3(corner & 1, (corner >> 1) & 1, corner >> 2);
    ivec3 cellIndex = lower + offset;
    if (any(lessThan(cellIndex, ivec3(0))) || any(greaterThanEqual(cellIndex, resolution))) continue;
    vec4 value = a3dNativeVoxelLoad(source, cellIndex, block);
    if (value.w < 0.5) continue;
    vec2 e = vec2(floor((value.w - 1.0) / 256.0), mod(value.w - 1.0, 256.0)) / 255.0 * 2.0 - 1.0;
    vec3 normal = vec3(e, 1.0 - abs(e.x) - abs(e.y));
    float fold = max(-normal.z, 0.0);
    normal.x += normal.x >= 0.0 ? -fold : fold;
    normal.y += normal.y >= 0.0 ? -fold : fold;
    float facing = max(dot(normalize(normal), n), 0.0);
    vec3 weights = mix(1.0 - f, f, vec3(offset));
    float weight = max(weights.x * weights.y * weights.z, 1e-4) * facing * facing * step(0.25, facing);
    total += vec4(value.rgb, 1.0) * weight;
  }
  return total.w > 1e-6 ? vec4(total.rgb / total.w, 1.0) : vec4(0.0);
}

vec4 a3dNativeVoxelIrradiance(sampler2D source, vec3 world, vec3 normal, vec3 boundsMin, vec3 boundsMax,
                              ivec3 resolution, vec4 levels[7], int levelCount, int maxSteps,
                              int hemisphereCones, float maxDistance) {
  if (any(lessThan(world, boundsMin)) || any(greaterThan(world, boundsMax))) return vec4(0.0);
  float length2 = dot(normal, normal);
  if (!(length2 > 1e-20)) return vec4(0.0);
  vec3 n = normal * inversesqrt(length2);
  vec3 up = abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(up, n));
  vec3 bitangent = cross(n, tangent);
  // Below -100: per-cell irradiance follows the pyramid.
  if (hemisphereCones < -100) {
    vec4 cached = a3dNativeVoxelCellIrradiance(source, world, n, boundsMin, boundsMax, resolution, levels, levelCount);
    if (cached.w > 0.5) return cached;
    hemisphereCones += 100;
  }
  bool sceneVisibility = hemisphereCones < 0;
  hemisphereCones = abs(hemisphereCones);
  vec3 origin = world;
  if (sceneVisibility) {
    vec3 cell = (boundsMax - boundsMin) / vec3(resolution);
    ivec3 coord = ivec3(floor((world - boundsMin) / cell));
    if (all(lessThan(coord, resolution)) && a3dNativeVoxelLoad(source, coord, levels[0]).a > 0.0) {
      vec3 rate = abs(n / cell);
      origin += n / max(rate.x, max(rate.y, rate.z));
    }
  }
  vec3 total = vec3(0.0);
  float weightSum = 0.0;
  for (int cone = 0; cone < 9; cone += 1) {
    if (cone >= hemisphereCones) break;
    float ring = cone == 0 ? 0.0 : 0.7071067811865476;
    float weight = cone == 0 ? 1.0 : 0.7071067811865476;
    float azimuth = 6.283185307179586 * float(cone - 1) / float(max(1, hemisphereCones - 1));
    vec3 direction = n * weight + tangent * (cos(azimuth) * ring) + bitangent * (sin(azimuth) * ring);
    float halfAngle = hemisphereCones == 1 ? 0.7853981633974483 : 0.5235987755982988;
    vec3 side = normalize(cross(abs(direction.y) < 0.9 ? vec3(0,1,0) : vec3(1,0,0), direction));
    for (int ray = 0; ray < 3; ray += 1) {
      if (!sceneVisibility && ray > 0) break;
      float spread = (ray == 0 ? 0.0 : ray == 1 ? -1.0 : 1.0) * tan(halfAngle * 0.5);
      float gain = sceneVisibility ? (ray == 0 ? 0.5 : 0.25) : 1.0;
      total += weight * gain * a3dNativeVoxelCone(source, origin, direction + side * spread, boundsMin, boundsMax, resolution,
                                                 levels, levelCount, maxSteps, maxDistance, sceneVisibility ? 0.0 : halfAngle);
    }
    weightSum += weight;
  }
  return vec4(3.141592653589793 * total / weightSum, 1.0);
}
`;
