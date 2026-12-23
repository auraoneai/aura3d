// PRD-07 P4-T2 — `a3d_prd07_fog` chunk source (§8.4, C-21 FOG_CHUNK).
// Uniform-block variant: PRD 07 programs include this chunk and bind the
// u_fog* uniforms packed by HeightFog.packV2 (rendering side, CPU mirror in
// HeightFog.ts). Modes: 0 off, 1 height, 2 exp, 3 exp2, 4 linear,
// 5 absorption, 6 legacy-parity.
//
// Mode-6 slot aliasing (parity rule, §6.6): while forward geometry is on the
// legacy path this chunk evaluates the original distance-based fog, reading
// the packLegacy layout written into the same uniforms:
//   u_fogA = (legacyDensity, heightFalloff, heightReference, legacyMode)
//   u_fogB = (near, far, maxOpacity, 0)
// so sky/VFX/geometry never seam.

const fogUniformHeader = `
#ifndef A3D_PRD07_FOG_CHUNK
#define A3D_PRD07_FOG_CHUNK
#ifndef A3D_MAX_FOG_VOLUMES
#define A3D_MAX_FOG_VOLUMES 8
#endif
uniform vec4 u_fogA;   // σ_d, σ_h, b, h0 — mode 6: density, heightFalloff, heightReference, legacyMode
uniform vec4 u_fogB;   // start, maxOpacity, sunInscatter, anisotropy g — mode 6: near, far, maxOpacity, 0
// #880: the C-02 generator's fog_default chunk already declares u_fogColor
`;

const fogFunctions = `uniform vec3 u_fogColor;
#endif
uniform vec3 u_fogAbsorption; uniform float u_fogMode;  // 0 off,1 height,2 exp,3 exp2,4 linear,5 absorption,6 legacy-parity
uniform float u_fogNear; uniform float u_fogFar;                               // linear (mode 4) + legacy-parity distances
uniform vec4 u_fogVolumes[2 * A3D_MAX_FOG_VOLUMES];             // centre.xyz+shape, halfSize.xyz+density
uniform vec4 u_fogNoise;        // atmosphere.volumetric.noise: scale (1/m), strength, 0, 0 — strength 0 (unbound) = off
uniform vec3 u_fogNoiseOffset;  // wind · speed · t (m)
#ifndef A3D_PRD07_FOG_ENV_UNIFORMS
#define A3D_PRD07_FOG_ENV_UNIFORMS
uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
#endif

float a3dHeightFogTau(vec3 c, vec3 v, float d) {
  float dd = max(d - u_fogB.x, 0.0);
  float tau = u_fogA.x * dd;
  float k = u_fogA.z * v.y * dd;
  float line = abs(k) < 1e-4 ? 1.0 : (1.0 - exp(-k)) / k;
  tau += u_fogA.y * exp(-u_fogA.z * (c.y - u_fogA.w)) * dd * line;
  return tau;
}

// Value noise shared bit-for-bit with the froxel inject pass (a3dVolNoise) and its CPU mirror volumetricValueNoise.
uint a3dFogNoiseHash(uint xIn) {
  uint x = xIn + 0x6d2b79f5u;
  uint t = (x ^ (x >> 15u)) * (1u | x);
  t = (t + ((t ^ (t >> 7u)) * (61u | t))) ^ t;
  return t ^ (t >> 14u);
}
float a3dFogNoiseLattice(ivec3 cell) {
  ivec3 c = cell & ivec3(255);
  return float(a3dFogNoiseHash(uint((c.x * 3) ^ (c.y * 7) ^ (c.z * 13)))) * (1.0 / 4294967296.0);
}
float a3dFogValueNoise(vec3 p) {
  ivec3 ip = ivec3(floor(p));
  vec3 fp = fract(p);
  vec3 u = fp * fp * (3.0 - 2.0 * fp);
  float x00 = mix(a3dFogNoiseLattice(ip), a3dFogNoiseLattice(ip + ivec3(1, 0, 0)), u.x);
  float x10 = mix(a3dFogNoiseLattice(ip + ivec3(0, 1, 0)), a3dFogNoiseLattice(ip + ivec3(1, 1, 0)), u.x);
  float x01 = mix(a3dFogNoiseLattice(ip + ivec3(0, 0, 1)), a3dFogNoiseLattice(ip + ivec3(1, 0, 1)), u.x);
  float x11 = mix(a3dFogNoiseLattice(ip + ivec3(0, 1, 1)), a3dFogNoiseLattice(ip + ivec3(1, 1, 1)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}
// Analytic fog density noise: the froxel medium multiplier averaged over 4 midpoints of the view ray (CPU twin
// analyticFogNoiseFactor). 1 when no noise is bound.
float a3dFogNoiseFactor(vec3 c, vec3 v, float d) {
  if (u_fogNoise.y <= 0.0 || d <= 0.0) return 1.0;
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec3 p = c + v * (d * (float(i) + 0.5) * 0.25);
    sum += max(0.0, 1.0 + (a3dFogValueNoise((p - u_fogNoiseOffset) * u_fogNoise.x) * 2.0 - 1.0) * u_fogNoise.y);
  }
  return sum * 0.25;
}

float a3dFogVolumesTau(vec3 c, vec3 v, float d) {
  float tau = 0.0;
  for (int i = 0; i < A3D_MAX_FOG_VOLUMES; i++) {
    vec4 a = u_fogVolumes[i * 2];
    vec4 b = u_fogVolumes[i * 2 + 1];
    if (b.w <= 0.0) continue;
    vec3 lo = a.xyz - b.xyz;
    vec3 hi = a.xyz + b.xyz;
    float t0 = 0.0;
    float t1 = d;
    bool hit = true;
    for (int axis = 0; axis < 3; axis++) {
      float o = c[axis] - a.xyz[axis];
      float dv = v[axis];
      float half_ = b.xyz[axis];
      if (abs(dv) < 1e-9) {
        if (abs(o) > half_) { hit = false; }
        continue;
      }
      float ta = (-half_ - o) / dv;
      float tb = (half_ - o) / dv;
      t0 = max(t0, min(ta, tb));
      t1 = min(t1, max(ta, tb));
    }
    if (a.w > 0.5) {
      // ellipsoid → unit-sphere quadratic
      vec3 os = (c - a.xyz) / max(b.xyz, vec3(1e-9));
      vec3 vs = v / max(b.xyz, vec3(1e-9));
      float qa = dot(vs, vs);
      if (qa < 1e-12) { hit = false; }
      float qb = dot(os, vs);
      float qc = dot(os, os) - 1.0;
      float qd = qb * qb - qa * qc;
      if (qd < 0.0 || !hit) { hit = false; }
      else {
        float qr = sqrt(qd);
        t0 = max((-qb - qr) / qa, 0.0);
        t1 = min((-qb + qr) / qa, d);
      }
    } else {
      t0 = max(t0, 0.0);
      t1 = min(t1, d);
    }
    if (hit && t1 > t0) tau += (t1 - t0) * b.w;
  }
  return tau;
}

`;

// The published chunk below keeps its text; the engine's own chunk leaves unused density noise out of forward programs.
const guardedFogFunctions = fogFunctions
  .replace("// Value noise shared", `// A forward program (A3D_FOG) carries the noise only while the live fog has some; every other consumer always does.
#if defined(A3D_FOG) && !defined(A3D_FOG_NOISE)
#define a3dFogNoiseFactor(c, v, d) 1.0
#else
$&`)
  .replace("  return sum * 0.25;\n}\n", "$&#endif\n");

const legacyFogFactorBody = `  float distanceToCamera = length(u_cameraPosition - worldPosition);
  float factor = 0.0;
  float legacyMode = u_fogA.w;
  if (legacyMode < 1.5) {
    factor = (distanceToCamera - u_fogB.x) / max(u_fogB.y - u_fogB.x, 0.000001);
  } else if (legacyMode < 2.5) {
    factor = 1.0 - exp(-max(u_fogA.x, 0.0) * distanceToCamera);
  } else {
    float scaledDensity = max(u_fogA.x, 0.0) * distanceToCamera;
    factor = 1.0 - exp(-(scaledDensity * scaledDensity));
  }
  float heightMultiplier = u_fogA.y > 0.0
    ? exp(-max(0.0, worldPosition.y - u_fogA.z) * u_fogA.y)
    : 1.0;
  vec3 noiseRay = worldPosition - u_cameraPosition;
  float noiseDistance = length(noiseRay);
  float fogNoiseK = a3dFogNoiseFactor(u_cameraPosition, noiseRay / max(noiseDistance, 1e-5), noiseDistance);
  return clamp(factor * heightMultiplier * fogNoiseK, 0.0, 1.0) * clamp(u_fogB.z, 0.0, 1.0);
}

`;

const fogInscatter = `vec3 a3dFogInscatter(vec3 v) {
  float g = u_fogB.w; float mu = dot(v, u_sunDirection);
  float hg = (1.0 - g * g) / (12.5663706 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  return u_fogColor + u_sunColor * hg * u_fogB.z;
}

`;

const fogChunkEnd = `#endif // A3D_PRD07_FOG_CHUNK
`;

/** The shader source shipped in 5.8.1. */
export const PRD07_FOG_CHUNK_GLSL = `${fogUniformHeader}// (same meaning) under FOG_LINEAR / FOG_EXP2 / FOG_HEIGHT and is emitted
// before feature declarations, so share it instead of redeclaring.
#if !defined(FOG_LINEAR) && !defined(FOG_EXP2) && !defined(FOG_HEIGHT)
${fogFunctions}float a3dLegacyFogFactor(vec3 worldPosition) {
  // u_fogMode == 6.0 — verbatim a3dEnvironmentFogFactor over the aliased slots.
${legacyFogFactorBody}float a3dFogAmount(vec3 worldPos) {
  if (u_fogMode == 6.0) return a3dLegacyFogFactor(worldPos);
  vec3 r = worldPos - u_cameraPosition; float d = length(r); vec3 v = r / max(d, 1e-5);
  float tau = (u_fogMode == 1.0) ? a3dHeightFogTau(u_cameraPosition, v, d)
            : (u_fogMode == 2.0) ? u_fogA.x * d
            : (u_fogMode == 3.0) ? (u_fogA.x * d) * (u_fogA.x * d) : 0.0;
  tau += a3dFogVolumesTau(u_cameraPosition, v, d);
  float fogNoiseK = a3dFogNoiseFactor(u_cameraPosition, v, d);
  float f = (u_fogMode == 4.0) ? clamp(clamp((d - u_fogNear) / (u_fogFar - u_fogNear), 0.0, 1.0) * fogNoiseK, 0.0, 1.0) : 1.0 - exp(-tau * fogNoiseK);
  return min(f, u_fogB.y);
}

${fogInscatter}vec3 a3dApplyFog(vec3 color, vec3 worldPos) {                  // stable entry point (PRD 10)
  if (u_fogMode == 0.0) return color;
  vec3 r = worldPos - u_cameraPosition; vec3 v = normalize(r);
  if (u_fogMode == 5.0) { float len = length(r); vec3 T = exp(-u_fogAbsorption * len * a3dFogNoiseFactor(u_cameraPosition, r / max(len, 1e-5), len)); return color * T + u_fogColor * (1.0 - T); }
#if defined(FOG_VOLUMETRIC)
  // Consumer contract: a FOG_VOLUMETRIC program defines a3dSampleFroxel()
  // before this chunk. Forward programs never set FOG_VOLUMETRIC; the froxel
  // volume is composited there by VolumetricFogPass apply (§8.7).
  vec4 s = a3dSampleFroxel(worldPos);                          // rgb inscatter, a transmittance
  color = color * s.a + s.rgb;                                 // near part from the volume
#endif
  float f = a3dFogAmount(worldPos);
  // Mode 6 (legacy parity): the legacy formula has no sun inscatter — u_fogB.z
  // is maxOpacity, NOT sunInscatter. Blend to the plain fog colour.
  vec3 fogged = (u_fogMode == 6.0) ? u_fogColor : a3dFogInscatter(v);
  return mix(color, fogged, f);
}
${fogChunkEnd}` as const;

export const PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL = `${fogUniformHeader}// (same meaning) under FOG_LINEAR / FOG_EXP / FOG_EXP2 / FOG_HEIGHT and is emitted
// before feature declarations, so share it instead of redeclaring.
#if !defined(FOG_LINEAR) && !defined(FOG_EXP) && !defined(FOG_EXP2) && !defined(FOG_HEIGHT)
${guardedFogFunctions}float a3dLegacyFogFactor(vec3 worldPosition) {
  // u_fogMode == 6.0 — distance-based fog over the aliased slots.
${legacyFogFactorBody}float a3dFogAmount(vec3 worldPos, float viewDepth) {
  if (u_fogMode == 6.0) return a3dLegacyFogFactor(worldPos);
  vec3 r = worldPos - u_cameraPosition; float d = length(r); vec3 v = r / max(d, 1e-5);
  float depth = viewDepth >= 0.0 && u_fogAbsorption.x < 0.5 ? viewDepth : d;
  float tau = (u_fogMode == 1.0) ? a3dHeightFogTau(u_cameraPosition, v, d)
            : (u_fogMode == 2.0) ? u_fogA.x * depth
            : (u_fogMode == 3.0) ? (u_fogA.x * depth) * (u_fogA.x * depth) : 0.0;
  tau += a3dFogVolumesTau(u_cameraPosition, v, d);
  float fogNoiseK = a3dFogNoiseFactor(u_cameraPosition, v, d);
  float f = 1.0 - exp(-tau * fogNoiseK);
  if (u_fogMode == 4.0) {
    f = viewDepth >= 0.0 && u_fogAbsorption.y < 0.5 ? smoothstep(u_fogNear, u_fogFar, depth)
      : clamp((depth - u_fogNear) / (u_fogFar - u_fogNear), 0.0, 1.0);
    f = clamp(f * fogNoiseK, 0.0, 1.0);
  }
  return min(f, u_fogB.y);
}

float a3dFogAmount(vec3 worldPos) { return a3dFogAmount(worldPos, -1.0); }

${fogInscatter}vec3 a3dApplyFogAtDepth(vec3 color, vec3 worldPos, float viewDepth) {
  if (u_fogMode == 0.0) return color;
  vec3 r = worldPos - u_cameraPosition; vec3 v = normalize(r);
  if (u_fogMode == 5.0) { float len = length(r); vec3 T = exp(-u_fogAbsorption * len * a3dFogNoiseFactor(u_cameraPosition, r / max(len, 1e-5), len)); return color * T + u_fogColor * (1.0 - T); }
#if defined(FOG_VOLUMETRIC)
  // Consumer contract: a FOG_VOLUMETRIC program defines a3dSampleFroxel()
  // before this chunk. Forward programs never set FOG_VOLUMETRIC; the froxel
  // volume is composited there by VolumetricFogPass apply (§8.7).
  vec4 s = a3dSampleFroxel(worldPos);                          // rgb inscatter, a transmittance
  color = color * s.a + s.rgb;                                 // near part from the volume
#endif
  float f = a3dFogAmount(worldPos, viewDepth);
  // Mode 6 (legacy parity): the legacy formula has no sun inscatter — u_fogB.z
  // is maxOpacity, NOT sunInscatter. Blend to the plain fog colour.
  vec3 fogged = (u_fogMode == 6.0) ? u_fogColor : a3dFogInscatter(v);
  return mix(color, fogged, f);
}
vec3 a3dApplyFog(vec3 color, vec3 worldPos) { return a3dApplyFogAtDepth(color, worldPos, -1.0); }
${fogChunkEnd}` as const;

export const PRD07_FOG_SHADER_MARKER = "a3d_prd07_fog_v2";

/**
 * #880 / T0-05 — `fragment:fog` call chunk (statements only, inside `main()`).
 * The declarations above are the pars chunk at `fragment:pars`; this replaces
 * the generator's default fog body (`a3dColor`, `v_worldPosition` are the
 * C-02 forward fragment's names).
 */
export const PRD07_FOG_APPLY_CHUNK_GLSL = `
#ifdef A3D_FOG
  float a3dViewDepth = max(-(u_view * vec4(v_worldPosition, 1.0)).z, 0.0);
  a3dColor = a3dApplyFogAtDepth(a3dColor, v_worldPosition, a3dViewDepth);
#endif
`;
