import { surface } from "../../materials/portableSurface.js";
export { surface };

/** The second weight set occupies locations 8 and 9. Eight-weight draws
 * therefore use the renderer's per-instance model matrix fallback. */
export type Influences = 0 | 4 | 8;

export function glslInputs(weights: Influences): string[] {
  if (!weights) return [];
  return ["#include <skinning_common>",
    "layout(location = 5) in vec4 a_joints;", "layout(location = 6) in vec4 a_weights;",
    ...(weights === 8 ? ["layout(location = 8) in vec4 a_joints1;", "layout(location = 9) in vec4 a_weights1;"] : [])];
}

export function wgslInputs(weights: Influences): string[] {
  return [
    ...(weights ? ["  @location(5) joints: vec4<f32>,", "  @location(6) weights: vec4<f32>,"] : []),
    ...(weights === 8 ? ["  @location(8) joints1: vec4<f32>,", "  @location(9) weights1: vec4<f32>,"]
      : [0, 1, 2, 3].map(i => `  @location(${8 + i}) a_instanceMatrix${i}: vec4<f32>,`))
  ];
}

export function glslTransform(weights: Influences, normal: boolean): string[] {
  return [
    `  mat4 clTransform = ${weights === 8 ? "mat4(1.0)" : "instanceMatrix"};`,
    ...(weights ? [
      `  float clWeight = dot(a_weights, vec4(1.0))${weights === 8 ? " + dot(a_weights1, vec4(1.0))" : ""};`,
      `  if (clWeight > 0.0001) clTransform *= a3dSkinMatrix${weights}(a_joints, a_weights${weights === 8 ? ", a_joints1, a_weights1" : ""});`
    ] : []),
    ...(normal ? [
      "  mat3 clBasis = mat3(clTransform);",
      "  objectNormal = abs(determinant(clBasis)) > 1e-12 ? transpose(inverse(clBasis)) * objectNormal : clBasis * objectNormal;"
    ] : []),
    "  vec4 worldPosition = modelMatrix * clTransform * vec4(transformed, 1.0);"
  ];
}

export function wgslTransform(weights: Influences, normal: boolean): string[] {
  return [
    weights === 8 ? "  var clTransform = mat4x4<f32>(vec4f(1,0,0,0),vec4f(0,1,0,0),vec4f(0,0,1,0),vec4f(0,0,0,1));"
      : "  var clTransform = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);",
    ...(weights ? [
      `  let clWeight = dot(weights, vec4f(1.0))${weights === 8 ? " + dot(weights1, vec4f(1.0))" : ""};`,
      `  if (clWeight > 0.0001) { clTransform = clTransform * (auraGraphSkin4(joints, weights)${weights === 8 ? " + auraGraphSkin4(joints1, weights1)" : ""}); }`
    ] : []),
    ...(normal ? [
      "  let clA = clTransform[0].xyz; let clB = clTransform[1].xyz; let clC = clTransform[2].xyz;",
      "  let clCo = mat3x3f(cross(clB, clC), cross(clC, clA), cross(clA, clB));",
      "  let clDet = dot(clA, clCo[0]);",
      "  if (abs(clDet) > 1e-12) { objectNormal = (clCo * objectNormal) / clDet; } else { objectNormal = mat3x3f(clA, clB, clC) * objectNormal; }"
    ] : []),
    "  var worldPosition = aura.u_modelMatrix * clTransform * vec4<f32>(transformed, 1.0);"
  ];
}

// Derivatives must execute before alpha discard. The raster Y axis is reversed on WebGPU.
export const faceGlsl = "  vec3 clFace = cross(dFdx(worldPosition), dFdy(worldPosition));";
export const faceWgsl = "  let clFace = cross(dpdy(worldPosition), dpdx(worldPosition));";
// A light assigned to the atlas must never be shadowed a second time by a legacy map.
export const localGlsl = `    if (u_lightData[base + 4].w > 0.5 && u_localShadowParams.x > 0.0) {
      attenuation *= auraGraphAtlasShadow(kind, u_lightData[base + 4].w, positionRange.xyz, worldPosition, N, L);
    } else if (kind > 0.5 && spotShadow.z > 0.5) {
      if (kind < 1.5 && distance(positionRange.xyz, u_pointShadowLightPosition) < 0.0001) attenuation *= pointPunctualVisibility(worldPosition, N);
      if (kind > 1.5 && distance(positionRange.xyz, u_spotShadowLightPosition) < 0.0001 && dot(directionKind.xyz, u_spotShadowLightDirection) > 0.9999) attenuation *= spotPunctualVisibility(worldPosition, N);
    }`;
export const localWgsl = `    if (aura.u_lightData[base + 4u].w > 0.5 && aura.u_localShadowParams.x > 0.0) {
      attenuation *= auraGraphAtlasShadow(kind, aura.u_lightData[base + 4u].w, positionRange.xyz, worldPosition, N, L);
    } else if (kind > 0.5 && spotShadow.z > 0.5) {
      if (kind < 1.5 && distance(positionRange.xyz, aura.u_pointShadowLightPosition) < 0.0001) { attenuation *= pointPunctualVisibility(worldPosition, N); }
      if (kind > 1.5 && distance(positionRange.xyz, aura.u_spotShadowLightPosition) < 0.0001 && dot(directionKind.xyz, aura.u_spotShadowLightDirection) > 0.9999) { attenuation *= spotPunctualVisibility(worldPosition, N); }
    }`;

// Integrate the projected solid angle of a rectangular emitter with a 2x2 Gauss rule.
export const areaGlsl = `    if (kind > 2.5) {
      for (int j = 0; j < 4; ++j) {
        vec2 offset = vec2((j & 1) == 0 ? -1.0 : 1.0, j < 2 ? -1.0 : 1.0) * spotShadow.xy * 0.288675135;
        vec3 delta = positionRange.xyz + offset.x * u_lightData[base + 4].xyz + offset.y * areaUp.xyz - worldPosition;
        float d2 = max(dot(delta, delta), 1e-8);
        vec3 L = delta * inversesqrt(d2);
        float facing = dot(directionKind.xyz, -L);
        vec3 radiance = colorIntensity.rgb * colorIntensity.a * (areaUp.w > 0.5 ? abs(facing) : max(facing, 0.0)) * (spotShadow.x * spotShadow.y * 0.25 / d2);`;
export const areaWgsl = `    if (kind > 2.5) {
      for (var j = 0; j < 4; j++) {
        let offset = vec2f(select(1.0, -1.0, (j & 1) == 0), select(1.0, -1.0, j < 2)) * spotShadow.xy * 0.288675135;
        let delta = positionRange.xyz + offset.x * aura.u_lightData[base + 4u].xyz + offset.y * areaUp.xyz - worldPosition;
        let d2 = max(dot(delta, delta), 1e-8);
        let L = delta * inverseSqrt(d2);
        let facing = dot(directionKind.xyz, -L);
        let radiance = colorIntensity.rgb * colorIntensity.a * select(max(facing, 0.0), abs(facing), areaUp.w > 0.5) * (spotShadow.x * spotShadow.y * 0.25 / d2);`;
export const endArea = "      }\n      continue;\n    }";

export const depthGlsl = "  outColor = vec4(vec3(gl_FragCoord.z), 1.0);";
export const depthWgsl = "  let a3dFragCoord = fragCoord; return vec4f(a3dFragCoord.z, a3dFragCoord.z, a3dFragCoord.z, 1.0);";

export const matcapGlsl = `  vec3 clView = normalize(mat3(viewMatrix) * V);
  vec3 clRight = abs(clView.y) > 0.999999 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(clView.z, 0.0, -clView.x));
  vec3 clEyeN = normalize(mat3(viewMatrix) * N);
  vec2 viewNormal = vec2(dot(clRight, clEyeN), dot(cross(clView, clRight), clEyeN)) * 0.99;
  vec4 sampleColor = texture(matcapMap, viewNormal.xy * 0.5 + 0.5);
  vec3 rgb = matcapDecodeSrgb > 0.5 ? specialMatcapLinear(sampleColor.rgb) : sampleColor.rgb;
  vec3 outgoingLight = rgb * diffuseColor.rgb;
  diffuseColor.a *= sampleColor.a;`;
export const matcapWgsl = `  let clView = normalize((aura.u_viewMatrix * vec4f(V, 0.0)).xyz);
  var clRight = vec3f(1.0, 0.0, 0.0);
  if (abs(clView.y) <= 0.999999) { clRight = normalize(vec3f(clView.z, 0.0, -clView.x)); }
  let clEyeN = normalize((aura.u_viewMatrix * vec4f(N, 0.0)).xyz);
  let viewNormal = vec2f(dot(clRight, clEyeN), dot(cross(clView, clRight), clEyeN)) * 0.99;
  let sampleColor = textureSample(u_matcapMapTexture, u_matcapMapSampler, viewNormal.xy * 0.5 + vec2<f32>(0.5));
  let rgb = select(sampleColor.rgb, specialMatcapLinear(sampleColor.rgb), aura.u_matcapDecodeSrgb > 0.5);
  var outgoingLight = rgb * diffuseColor.rgb;
  diffuseColor.a *= sampleColor.a;`;
export const normalGlsl = `  mat3 basis = mat3(viewMatrix);
  vec3 c0 = cross(basis[1], basis[2]);
  vec3 c1 = cross(basis[2], basis[0]);
  vec3 c2 = cross(basis[0], basis[1]);
  float viewDet = dot(basis[0], c0);
  vec3 viewNormal = vec3(0.0);
  if (abs(viewDet) > 1.0e-12 && abs(viewDet) < 3.0e38) {
    vec3 rawViewN = mat3(c0, c1, c2) * N * (viewDet < 0.0 ? -1.0 : 1.0);
    float largest = max(max(abs(rawViewN.x), abs(rawViewN.y)), abs(rawViewN.z));
    if (largest > 0.0 && all(lessThanEqual(abs(rawViewN), vec3(3.0e38)))) {
      vec3 scaled = rawViewN / largest;
      viewNormal = scaled * inversesqrt(dot(scaled, scaled));
    }
  }
  vec3 outgoingLight = clamp(viewNormal * 0.5 + 0.5, 0.0, 1.0);`;
export const normalWgsl = `  let x = aura.u_viewMatrix[0].xyz;
  let y = aura.u_viewMatrix[1].xyz;
  let z = aura.u_viewMatrix[2].xyz;
  let co = mat3x3f(cross(y,z),cross(z,x),cross(x,y));
  let viewDet = dot(x, co[0]);
  var viewNormal = vec3f(0.0);
  if (abs(viewDet) > 1.0e-12 && abs(viewDet) < 3.0e38) {
    let rawViewN = (co * N) * select(-1.0, 1.0, viewDet > 0.0);
    let largest = max(max(abs(rawViewN.x), abs(rawViewN.y)), abs(rawViewN.z));
    if (largest > 0.0 && all(abs(rawViewN) <= vec3f(3.0e38))) {
      let scaled = rawViewN / largest;
      viewNormal = scaled * inverseSqrt(dot(scaled, scaled));
    }
  }
  var outgoingLight = clamp(viewNormal * 0.5 + vec3f(0.5), vec3f(0.0), vec3f(1.0));`;
export const distanceGlsl = `  float distVal = clamp((length(worldPosition - u_distanceOrigin) - u_distanceNear) / max(u_distanceFar - u_distanceNear, 1e-6), 0.0, 1.0);
  vec3 outgoingLight = vec3(distVal);`;
export const distanceWgsl = `  let distVal = clamp((length(worldPosition - aura.u_distanceOrigin) - aura.u_distanceNear) / max(aura.u_distanceFar - aura.u_distanceNear, 1e-6), 0.0, 1.0);
  var outgoingLight = vec3<f32>(distVal);`;
export const shadowDistanceGlsl = "  float shadowDist = clamp(length(worldPosition - u_shadowPoint.xyz) / max(u_shadowPoint.w, 1e-6), 0.0, 1.0);\n  outColor = vec4(vec3(shadowDist), 1.0);";
export const shadowDistanceWgsl = "  let shadowDist = clamp(length(worldPosition - aura.u_shadowPoint.xyz) / max(aura.u_shadowPoint.w, 1e-6), 0.0, 1.0);\n  return vec4f(vec3f(shadowDist), 1.0);";
export const matcapDecodeGlsl = `vec3 specialMatcapLinear(vec3 value) {
  vec3 lo = value / 12.92;
  vec3 hi = pow((value + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, lessThanEqual(value, vec3(0.04045)));
}`;
export const matcapDecodeWgsl = `fn specialMatcapLinear(value: vec3<f32>) -> vec3<f32> {
  let low = value / 12.92;
  let high = pow((value + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
  return select(high, low, value <= vec3<f32>(0.04045));
}`;

// Keep existing setUniform names on banded and matcap instances.
export function surfaceNames(source: string, banded: boolean, matcap: boolean): string {
  if (matcap) return source.replaceAll("u_clColor", "u_matcapColor").replaceAll("u_clOpacity", "u_matcapOpacity");
  if (!banded) return source;
  return source.replaceAll("u_clColor", "u_toonColor").replaceAll("aura.u_clOpacity", "1.0").replaceAll("u_clOpacity", "1.0")
    .replaceAll("u_clToonSteps", "u_toonSteps").replaceAll("u_clRim", "u_toonRim").replaceAll("u_clGradientMap", "u_toonRamp");
}
export const shadowBandGlsl = "  outgoingLight += u_toonShadowColor * (vec3(1.0) - clamp(clDirectDiffuse, 0.0, 1.0));";
export const shadowBandWgsl = "  outgoingLight += aura.u_toonShadowColor * (vec3f(1.0) - clamp(clDirectDiffuse, vec3f(0.0), vec3f(1.0)));";
