import { localFilterGlsl } from "./local_filter";
import { VARIANCE_RECEIVER_GLSL } from "../../shadows/VarianceReceiver";
/**
 * `shadow_forward` chunk — directional/spot shadow-map receive for the
 * generated forward program (#1225).
 *
 * The generated program (A3D_QR_CORE, default-on since #1238) replaced the
 * legacy `aura3d/pbr-direct` shader for allow-listed materials, but its
 * `fragment:lights` loop never sampled a shadow map: `forward/Lighting.ts`
 * only binds `u_shadowMap*` when the program reflects them, so the bridged
 * prd02 cascade (and the flag-off legacy map) was dropped and every capture
 * was byte-identical to its no-shadows control.
 *
 * This chunk declares the legacy forward uniforms and the legacy
 * `a3dForwardShadowFactor`, text-identical to ShaderLibraryCore.ts (a unit
 * test pins the two), so the bound map is sampled exactly like the legacy
 * shader does. Emitted only when the draw has a shadow map
 * (`features.shadows.cascades > 0`). Point-light cube shadows stay legacy-only.
 *
 * `u_shadowMapNormalBias` (world units, three.js `shadow.normalBias`) offsets
 * the receiver along its normal before the lookup; 0 keeps the legacy result.
 */

export const SHADOW_FORWARD_FACTOR_GLSL = /* glsl */ `float a3dForwardShadowFactor(vec3 worldPosition, vec3 normal, vec3 lightDirection) {
  if (u_shadowMapEnabled < 0.5) return 1.0;
  vec4 lightPosition = u_shadowMapMatrix * vec4(worldPosition, 1.0);
  vec3 projected = lightPosition.xyz / max(lightPosition.w, 0.0001);
  vec2 uv = projected.xy * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  vec3 receiverNormal = normalize(normal);
  vec3 receiverLightDirection = lightDirection / max(length(lightDirection), 0.0001);
  float normalDotLight = clamp(abs(dot(receiverNormal, receiverLightDirection)), 0.0, 1.0);
  float slopeTangent = min(sqrt(max(1.0 - normalDotLight * normalDotLight, 0.0)) / max(normalDotLight, 0.05), 8.0);
  float slopeTexelBias = slopeTangent * u_shadowMapSlopeBias * max(u_shadowMapTexelSize.x, u_shadowMapTexelSize.y);
  float projectedDepth = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  float shadowed = 0.0;
  float totalWeight = 0.0;
  int sampleCount = clamp(int(u_shadowPcfSampleCount), 1, 32);
  for (int i = 0; i < 32; ++i) {
    if (i >= sampleCount) break;
    vec4 sampleData = u_shadowPcfSamples[i];
    float weight = max(sampleData.z, 0.0);
    vec2 offset = sampleData.xy * u_shadowMapTexelSize;
    vec4 moments = texture(u_shadowMapTexture, uv + offset);
    float sampleTexelDistance = max(1.0, length(sampleData.xy));
    float receiverDepth = projectedDepth - u_shadowMapBias - slopeTexelBias * sampleTexelDistance;
    float occluded = receiverDepth > moments.r ? 1.0 : 0.0;
    if (moments.a < 0.0) {
      float gap = max(0.0, receiverDepth - (moments.r + moments.b));
      float variance = max(moments.g * moments.g, 1e-8);
      float bleed = clamp(-moments.a - 1.0, 0.0, 0.99);
      occluded = 1.0 - clamp((variance / (variance + gap * gap) - bleed) / (1.0 - bleed), 0.0, 1.0);
    }
    shadowed += occluded * weight;
    totalWeight += weight;
  }
  float occlusion = totalWeight > 0.0 ? shadowed / totalWeight : 0.0;
  return mix(1.0, 1.0 - occlusion, clamp(u_shadowMapStrength, 0.0, 1.0));
}`;

export const SHADOW_FORWARD_CHUNK_GLSL = /* glsl */ `
uniform sampler2D u_shadowMapTexture;
uniform float u_shadowMapEnabled;
uniform mat4 u_shadowMapMatrix;
uniform float u_shadowMapStrength;
uniform float u_shadowMapBias;
uniform float u_shadowMapSlopeBias;
uniform vec2 u_shadowMapTexelSize;
uniform float u_shadowPcfSampleCount;
uniform vec4 u_shadowPcfSamples[32];
uniform float u_shadowMapNormalBias;

${SHADOW_FORWARD_FACTOR_GLSL}

// Legacy gate (ShaderLibraryCore light loop): spotShadowLayer.z marks the
// shadow-casting light; directional (kind 0) and spot (kind 2) sample the
// forward map, point (kind 1) and rect (> 2.5, packed z = 0) do not.
float a3dForwardLightShadow(float kind, float castsShadow, vec3 worldPosition, vec3 normal, vec3 lightDirection) {
  if (castsShadow < 0.5 || (kind > 0.5 && kind < 1.5) || kind > 2.5) return 1.0;
#ifdef A3D_LEGACY_SPOT_SHADOW
  // A separate spot packet identifies its own light; the shared map must not
  // also shadow it (or apply the sun's map to other spots).
  if (kind > 1.5) return 1.0;
#endif
  vec3 offsetPosition = worldPosition + normalize(normal) * u_shadowMapNormalBias;
  return a3dForwardShadowFactor(offsetPosition, normal, lightDirection);
}
`;

/**
 * The contact-hardening (PCSS) sun-shadow functions over the forward `u_shadowMap*` uniforms and `u_shadowPcss`
 * (declared by the including chunk): `a3dShadowDiskTap`, `a3dShadowPlaneDepthGradient` and
 * `a3dForwardShadowFactorPcss(normalBiasedWorldPosition, normal)`. Shared by the generated program's
 * `shadow_contact_hardening` chunk and the `material.custom` author chunk `a3d_shadow`, so every receiver of the sun's map
 * takes the same blocker search and filter.
 */
export const SHADOW_PCSS_FACTOR_GLSL = /* glsl */ `
// Tap i of a count-tap disk of radius 1 (golden-angle spiral), turned by a per-pixel angle.
vec2 a3dShadowDiskTap(int index, float count, float rotation) {
  float angle = float(index) * 2.39996323 + rotation;
  return sqrt(max((float(index) + 0.5) / max(count, 1.0), 0.0)) * vec2(cos(angle), sin(angle));
}

// Depth change of the receiver's plane per unit of shadow-map UV. The sun's map is orthographic, so the rows of the
// light matrix are constant: a UV step is a world step inside the plane, and its depth follows from the depth row.
vec2 a3dShadowPlaneDepthGradient(vec3 normal) {
  vec3 rowU = vec3(u_shadowMapMatrix[0][0], u_shadowMapMatrix[1][0], u_shadowMapMatrix[2][0]);
  vec3 rowV = vec3(u_shadowMapMatrix[0][1], u_shadowMapMatrix[1][1], u_shadowMapMatrix[2][1]);
  vec3 rowD = vec3(u_shadowMapMatrix[0][2], u_shadowMapMatrix[1][2], u_shadowMapMatrix[2][2]);
  vec3 vCrossN = cross(rowV, normal);
  float det = dot(rowU, vCrossN);
  float scale = length(rowU) * length(rowV);
  if (abs(det) <= 0.0001 * scale) return vec2(0.0);
  vec2 gradient = vec2(dot(rowD, vCrossN), dot(rowD, cross(normal, rowU))) / det;
  // A plane almost edge-on to the light: cap the slope at tangent 8, like the fixed-kernel path.
  float cap = 8.0 * length(rowD) / max(min(length(rowU), length(rowV)), 0.000001);
  float magnitude = length(gradient);
  return magnitude > cap ? gradient * (cap / magnitude) : gradient;
}

float a3dForwardShadowFactorPcss(vec3 worldPosition, vec3 normal) {
  if (u_shadowMapEnabled < 0.5) return 1.0;
  vec4 lightPosition = u_shadowMapMatrix * vec4(worldPosition, 1.0);
  vec3 projected = lightPosition.xyz / max(lightPosition.w, 0.0001);
  vec2 uv = projected.xy * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  float projectedDepth = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  vec2 gradient = a3dShadowPlaneDepthGradient(normal / max(length(normal), 0.0001));
  // Stored depth is constant over a texel, so the receiver keeps one texel of plane slope as margin.
  float bias = u_shadowMapBias + (abs(gradient.x) * u_shadowMapTexelSize.x + abs(gradient.y) * u_shadowMapTexelSize.y);
  float rotation = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  // Blocker search: the mean depth distance from the occluders in reach to the receiver's plane.
  int blockers = u_shadowPcss.w > 0.5 ? 8 : 16;
  int taps = u_shadowPcss.w > 1.5 ? 12 : blockers * 2;
  float searchRadius = clamp(projectedDepth * u_shadowPcss.x, u_shadowPcss.y, u_shadowPcss.z);
  float occluderDistance = 0.0;
  float occluders = 0.0;
  for (int i = 0; i < blockers; ++i) {
    vec2 tap = a3dShadowDiskTap(i, float(blockers), rotation) * searchRadius * u_shadowMapTexelSize;
    float gap = projectedDepth + dot(gradient, tap) - bias - texture(u_shadowMapTexture, uv + tap).r;
    if (gap > 0.0) { occluderDistance += gap; occluders += 1.0; }
  }
  if (occluders < 0.5) return 1.0;
  // Penumbra estimate: the radius grows with the distance between the occluder and the receiver.
  float radius = clamp(occluderDistance / occluders * u_shadowPcss.x, u_shadowPcss.y, u_shadowPcss.z);
  float shadowed = 0.0;
  for (int i = 0; i < taps; ++i) {
    vec2 tap = a3dShadowDiskTap(i, float(taps), rotation) * radius * u_shadowMapTexelSize;
    shadowed += projectedDepth + dot(gradient, tap) - bias > texture(u_shadowMapTexture, uv + tap).r ? 1.0 : 0.0;
  }
  return mix(1.0, 1.0 - shadowed / float(taps), clamp(u_shadowMapStrength, 0.0, 1.0));
}

`;

/**
 * `shadow_contact_hardening` chunk: the contact-hardening (PCSS) sun shadow. Emitted after `shadow_forward` only for a
 * draw whose shadow map asks for it (`SHADOW_CONTACT_HARDENING_FEATURE`, set from `ForwardShadowMapOptions.pcss`), so
 * every other program keeps its text. The light loop of such a program calls `a3dForwardLightShadowPcss`.
 */
export const SHADOW_CONTACT_HARDENING_CHUNK_GLSL = /* glsl */ `
// Contact-hardening sun shadow (PCSS, shadows/ContactHardening.ts). u_shadowPcss.x is the penumbra radius in texels
// per unit of shadow-map depth between the occluder and the receiver (0 turns this path off); y and z are the smallest
// and the largest radius in texels.
uniform vec4 u_shadowPcss;
${SHADOW_PCSS_FACTOR_GLSL}// The sun takes the blocker-search path; every other light keeps a3dForwardLightShadow.
float a3dForwardLightShadowPcss(float kind, float castsShadow, vec3 worldPosition, vec3 normal, vec3 lightDirection) {
  if (castsShadow >= 0.5 && kind < 0.5 && u_shadowPcss.x > 0.0) {
    return a3dForwardShadowFactorPcss(worldPosition + normalize(normal) * u_shadowMapNormalBias, normal);
  }
  return a3dForwardLightShadow(kind, castsShadow, worldPosition, normal, lightDirection);
}
`;

/** Independent point/spot packets use one 2D depth atlas each. Only selected
 * packets are declared so an inactive map consumes no texture unit. */
export function legacyPunctualShadowChunk(point: boolean, spot: boolean): string {
  if (!point && !spot) return "";
  return /* glsl */ `
float a3dLegacyPunctualPcf(sampler2D map, vec2 uv, float depth, vec3 normal, vec3 toLight,
    float bias, float slopeBias, vec2 texel, float count, vec4 taps[32], float strength) {
  float cosine = clamp(abs(dot(normalize(normal), normalize(toLight))), 0.0, 1.0);
  float tangent = min(sqrt(max(1.0 - cosine * cosine, 0.0)) / max(cosine, 0.05), 8.0);
  float slope = tangent * slopeBias * max(texel.x, texel.y);
  float blocked = 0.0, total = 0.0;
  for (int i = 0; i < 32; ++i) {
    if (i >= clamp(int(count), 1, 32)) break;
    vec4 tap = taps[i];
    float weight = max(tap.z, 0.0);
    float receiver = depth - bias - slope * max(1.0, length(tap.xy));
    blocked += (receiver > texture(map, uv + tap.xy * texel).r ? 1.0 : 0.0) * weight;
    total += weight;
  }
  return mix(1.0, 1.0 - (total > 0.0 ? blocked / total : 0.0), clamp(strength, 0.0, 1.0));
}
${point ? /* glsl */ `
uniform sampler2D u_pointShadowMapTexture;
uniform float u_pointShadowMapEnabled;
uniform vec3 u_pointShadowLightPosition;
uniform float u_pointShadowRange;
uniform mat4 u_pointShadowFaceMatrices[6];
uniform vec4 u_pointShadowFaceRects[6];
uniform float u_pointShadowStrength;
uniform float u_pointShadowBias;
uniform float u_pointShadowSlopeBias;
uniform vec2 u_pointShadowTexelSize;
uniform float u_pointShadowPcfSampleCount;
uniform vec4 u_pointShadowPcfSamples[32];
float a3dLegacyPointShadow(float kind, float castsShadow, vec3 lightPosition, vec3 world, vec3 normal, vec3 toLight) {
  if (u_pointShadowMapEnabled < 0.5 || castsShadow < 0.5 || kind < 0.5 || kind > 1.5 ||
      distance(lightPosition, u_pointShadowLightPosition) > 0.0001) return 1.0;
  vec3 delta = world - u_pointShadowLightPosition;
  if (length(delta) > u_pointShadowRange) return 1.0;
  vec3 a = abs(delta);
  int face = a.x >= a.y && a.x >= a.z ? (delta.x >= 0.0 ? 0 : 1) : (a.y >= a.z ? (delta.y >= 0.0 ? 2 : 3) : (delta.z >= 0.0 ? 4 : 5));
  vec4 clip = u_pointShadowFaceMatrices[face] * vec4(world, 1.0);
  vec3 projected = clip.xyz / max(clip.w, 0.0001);
  vec2 localUv = projected.xy * 0.5 + 0.5;
  if (any(lessThan(localUv, vec2(0.0))) || any(greaterThan(localUv, vec2(1.0)))) return 1.0;
  vec4 rect = u_pointShadowFaceRects[face];
  return a3dLegacyPunctualPcf(u_pointShadowMapTexture, rect.xy + localUv * rect.zw, projected.z * 0.5 + 0.5,
    normal, toLight, u_pointShadowBias, u_pointShadowSlopeBias, u_pointShadowTexelSize,
    u_pointShadowPcfSampleCount, u_pointShadowPcfSamples, u_pointShadowStrength);
}
` : ""}
${spot ? /* glsl */ `
uniform sampler2D u_spotShadowMapTexture;
uniform float u_spotShadowMapEnabled;
uniform vec3 u_spotShadowLightPosition;
uniform vec3 u_spotShadowLightDirection;
uniform mat4 u_spotShadowMatrix;
uniform vec2 u_spotShadowCone;
uniform float u_spotShadowRange;
uniform float u_spotShadowStrength;
uniform float u_spotShadowBias;
uniform float u_spotShadowSlopeBias;
uniform vec2 u_spotShadowTexelSize;
uniform float u_spotShadowPcfSampleCount;
uniform vec4 u_spotShadowPcfSamples[32];
float a3dLegacySpotShadow(float kind, float castsShadow, vec3 lightPosition, vec3 lightDirection, vec3 world, vec3 normal, vec3 toLight) {
  vec3 axis = u_spotShadowLightDirection / max(length(u_spotShadowLightDirection), 0.0001);
  vec3 lightAxis = lightDirection / max(length(lightDirection), 0.0001);
  if (u_spotShadowMapEnabled < 0.5 || castsShadow < 0.5 || kind < 1.5 || kind > 2.5 ||
      distance(lightPosition, u_spotShadowLightPosition) > 0.0001 || dot(axis, lightAxis) < 0.9999) return 1.0;
  vec3 delta = world - u_spotShadowLightPosition;
  float distanceToLight = max(length(delta), 0.0001);
  if (distanceToLight > u_spotShadowRange || dot(delta / distanceToLight, axis) < cos(u_spotShadowCone.x)) return 1.0;
  vec4 clip = u_spotShadowMatrix * vec4(world, 1.0);
  vec3 projected = clip.xyz / max(clip.w, 0.0001);
  vec2 uv = projected.xy * 0.5 + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 1.0;
  return a3dLegacyPunctualPcf(u_spotShadowMapTexture, uv, projected.z * 0.5 + 0.5,
    normal, toLight, u_spotShadowBias, u_spotShadowSlopeBias, u_spotShadowTexelSize,
    u_spotShadowPcfSampleCount, u_spotShadowPcfSamples, u_spotShadowStrength);
}
` : ""}
`;
}

/**
 * GU47 eint (E-B handoff EB-3): `shadow_local` chunk — PRD-02 local-light (spot / point) shadow tiles on the default
 * forward path. Emitted after `shadow_forward` only when the draw binds local tiles (`features.shadows.localShadows > 0`,
 * `ForwardShadowMapOptions.localShadows`). The forward pass packs each tiled light's first tile + 1 into the unused
 * `right.w` (`u_lightData[i * 6 + 4].w`) and clears its `castsShadow` gate, so `a3dForwardLightShadow` (the sun's
 * map) skips it and `a3dLocalLightShadow` samples its tile instead.
 *
 * The atlas holds the tiles' perspective depth (`shadows/ShadowAtlas.ts`; sampling matrices map world -> tile
 * [0,1]^3, clip w = depth along the tile axis). Biases are in tile texels at the receiver's depth: the receiver moves
 * along its normal, then toward the light (same tile UV, nearer depth) before the hardware 2x2 compare.
 */
function localShadowChunk(variance: boolean): string {
  return /* glsl */ `
uniform highp ${variance ? "sampler2D" : "sampler2DShadow"} u_localShadowAtlas;
uniform mat4 u_localShadowMatrices[6];
uniform vec4 u_localShadowRects[6];
uniform vec4 u_localShadowReceivers[6];
uniform vec4 u_localShadowTexelScale[2];
// x strength, y constant bias, z slope bias, w normal offset (bias terms in tile texels)
uniform vec4 u_localShadowParams;
uniform vec2 u_localShadowAtlasTexel;
${variance ? VARIANCE_RECEIVER_GLSL + `float a3dVarianceAtlasCompare(vec2 uv, float reference) {
  vec2 texel = u_localShadowAtlasTexel;
  vec2 pixel = uv / texel - 0.5;
  vec2 f = fract(pixel);
  vec2 origin = (floor(pixel) + 0.5) * texel;
  float a = a3dShadowVisibility(texture(u_localShadowAtlas, origin), reference);
  float b = a3dShadowVisibility(texture(u_localShadowAtlas, origin + vec2(texel.x, 0.0)), reference);
  float c = a3dShadowVisibility(texture(u_localShadowAtlas, origin + vec2(0.0, texel.y)), reference);
  float d = a3dShadowVisibility(texture(u_localShadowAtlas, origin + texel), reference);
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}` : ""}

// Block plan (u_localShadowTexelScale[1].z > 0.5, shadows/LocalShadowBlocks.ts): a point light owns one slot, its six
// cube faces packed 3 x 2 in the slot's rect. The slot matrix is the face projection alone, so the receiver is first
// turned into the face's view space (the rotation the face was drawn with).
vec3 a3dLocalCubeFaceView(vec3 d, int face) {
  if (face == 0) return vec3(-d.z, -d.y, -d.x);
  if (face == 1) return vec3(d.z, -d.y, d.x);
  if (face == 2) return vec3(d.x, d.z, -d.y);
  if (face == 3) return vec3(d.x, -d.z, d.y);
  if (face == 4) return vec3(d.x, -d.y, -d.z);
  return vec3(-d.x, -d.y, d.z);
}

// face < 0: a tile whose matrix takes world positions (every spot, and a point light's tile outside the block plan).
vec4 a3dLocalShadowClip(int tile, int face, vec3 lightPosition, vec3 point) {
  return u_localShadowMatrices[tile] * vec4(face < 0 ? point : a3dLocalCubeFaceView(point - lightPosition, face), 1.0);
}

${variance ? "" : `
float a3dLocalLegacyCompare(vec2 uv, float reference, vec4 rect) {
  if (u_localShadowTexelScale[1].w < 0.5) return texture(u_localShadowAtlas, vec3(uv, reference));
  vec2 texel = u_localShadowAtlasTexel;
  vec2 pixel = uv / texel - 0.5;
  vec2 f = fract(pixel);
  vec2 lo = max((floor(pixel) + 0.5) * texel, rect.xy + 0.5 * texel);
  vec2 hi = min(lo + texel, rect.xy + rect.zw - 0.5 * texel);
  float a = texture(u_localShadowAtlas, vec3(lo, reference));
  float b = texture(u_localShadowAtlas, vec3(hi.x, lo.y, reference));
  float c = texture(u_localShadowAtlas, vec3(lo.x, hi.y, reference));
  float d = texture(u_localShadowAtlas, vec3(hi, reference));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`}
${localFilterGlsl(variance ? "a3dVarianceAtlasCompare(uv, reference)" : "a3dLocalLegacyCompare(uv, reference, rect)",
    variance ? "a3dShadowVisibility(texture(u_localShadowAtlas, tap), reference)" : "texture(u_localShadowAtlas, vec3(tap, reference))")}
float a3dLocalShadowTile(int tile, int face, vec3 lightPosition, vec3 worldPosition, vec3 normal, vec3 toLight) {
  vec3 n = normalize(normal);
  vec4 axis = a3dLocalShadowClip(tile, face, lightPosition, worldPosition);
  if (axis.w <= 0.0) return 1.0;
  int scaleRow = tile / 4;
  float texelWorld = axis.w * u_localShadowTexelScale[scaleRow][tile - scaleRow * 4];
  float nDotL = clamp(abs(dot(n, toLight)), 0.0, 1.0);
  float slope = min(sqrt(max(1.0 - nDotL * nDotL, 0.0)) / max(nDotL, 0.05), 8.0);
  vec4 tuning = u_localShadowReceivers[tile];
  vec3 receiver = worldPosition + n * (tuning.z * (mod(tuning.w, 4.0) >= 2.0 ? 1.0 : texelWorld));
  vec4 tilePosition = a3dLocalShadowClip(tile, face, lightPosition, receiver);
  if (tilePosition.w <= 0.0) return 1.0;
  vec3 projected = tilePosition.xyz / tilePosition.w;
  if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z < 0.0 || projected.z > 1.0) return 1.0;
  vec3 biased = receiver + toLight * (texelWorld * ((mod(tuning.w, 2.0) > 0.5 ? 0.0 : u_localShadowParams.y) + u_localShadowParams.z * slope));
  vec4 biasedPosition = a3dLocalShadowClip(tile, face, lightPosition, biased);
  float reference = clamp(biasedPosition.z / max(biasedPosition.w, 0.0001) - tuning.y, 0.0, 1.0);
  vec4 rect = u_localShadowRects[tile];
  if (face >= 0) {
    vec2 cell = rect.zw / vec2(3.0, 2.0);
    rect = vec4(rect.xy + cell * vec2(float(face - (face / 3) * 3), float(face / 3)), cell);
  }
  vec2 halfTexel = 0.5 * u_localShadowAtlasTexel;
  vec2 uv = clamp(rect.xy + projected.xy * rect.zw, rect.xy + halfTexel, rect.xy + rect.zw - halfTexel);
  float lit = a3dLocalFilter(uv, reference, rect, tuning.w);
  return mix(1.0, lit, clamp(u_localShadowParams.x * tuning.x, 0.0, 1.0));
}

// slot = u_lightData[i * 6 + 4].w: 0 = no tile, k + 1 = the light's first tile k (a point light owns k .. k + 5,
// faces +X -X +Y -Y +Z -Z, the order ShadowAtlas plans them; on the block plan it owns slot k alone).
float a3dLocalLightShadow(float kind, float slot, vec3 lightPosition, vec3 worldPosition, vec3 normal, vec3 toLight) {
  if (slot < 0.5 || kind < 0.5 || kind > 3.5) return 1.0;
  int tile = int(slot + 0.5) - 1;
  int face = -1;
  if (kind < 1.5) {
    vec3 fromLight = worldPosition - lightPosition;
    vec3 a = abs(fromLight);
    int cubeFace = a.x >= a.y && a.x >= a.z ? (fromLight.x >= 0.0 ? 0 : 1) : (a.y >= a.z ? (fromLight.y >= 0.0 ? 2 : 3) : (fromLight.z >= 0.0 ? 4 : 5));
    if (u_localShadowTexelScale[1].z > 0.5) face = cubeFace; else tile += cubeFace;
  }
  if (tile < 0 || tile > 5) return 1.0;
  return a3dLocalShadowTile(tile, face, lightPosition, worldPosition, normal, toLight);
}
`;
}
export const SHADOW_LOCAL_CHUNK_GLSL = localShadowChunk(false);
export const SHADOW_VARIANCE_ATLAS_GLSL = localShadowChunk(true);
