import type { PortableShaderBinding } from "../../../RenderDevice.js";
import { flowingWater } from "./flowingWater.js";

/** Shared surface graph. The flow node supplies tangent normals before lighting. */
export const waterRadiance = {
  normals: flowingWater,
  inputs: {
    normalScale: { name: "u_normalScale", kind: "float" },
    reflectionScale: { name: "u_reflectionScale", kind: "float" },
    distortion: { name: "u_reflectionDistort", kind: "float" },
    alpha: { name: "u_opacity", kind: "float" },
    sunDirection: { name: "u_sunDirection", kind: "vec3" },
    sunColor: { name: "u_sunColor", kind: "vec3" },
    sunGlint: { name: "u_sunGlint", kind: "float" }
  } satisfies Record<string, PortableShaderBinding>
} as const;

/** The reflected look-at basis reverses the horizontal axis. Texture V
 * also changes sign between the two native raster conventions. */
export function lowerWaterRadiance(language: "glsl" | "wgsl"): string {
  const wg = language === "wgsl";
  const u = wg ? "aura." : "";
  const field = (name: keyof typeof waterRadiance.inputs) => u + waterRadiance.inputs[name].name;
  const v2 = wg ? "vec2f" : "vec2";
  const v3 = wg ? "vec3f" : "vec3";
  const position = wg ? "in.worldPosition" : "v_worldPosition";
  const uv = v2 + "(1.0 - suv.x, suv.y) + n.xz * " + v2 + "(-1.0, " + (wg ? "-1.0" : "1.0") + ") * " + field("distortion");
  return `
  ${wg ? "let" : v3} R = reflect(-V, n);
  ${wg ? "let" : v3} sunDir = normalize(${field("sunDirection")});
  ${wg ? "let" : "float"} skyElev = pow(clamp(max(R.y, 0.0), 0.0, 1.0), 0.55);
  ${wg ? "let" : "float"} sunAlign = pow(max(dot(normalize(vec3${wg ? "f" : ""}(R.x, max(R.y, 0.02), R.z)), sunDir), 0.0), 8.0);
  ${wg ? "let" : v3} sierraSky = mix(${u}u_skyHorizonColor, ${u}u_skyHorizonColor * ${v3}(0.52, 0.76, 1.12), skyElev)
    + ${field("sunColor")} * (0.09 * sunAlign * (1.0 - skyElev * 0.65));
  ${wg ? "var" : v3} reflected = mix(${u}u_skyHorizonColor, sierraSky, step(0.5, ${u}u_sierraParams.w));
  if (${u}u_reflectionMode > 1.5) {
    ${wg ? "let" : "vec4"} mirror = ${wg ? "a3dTex(u_planarReflectionTexture, u_planarReflectionSampler, " + uv + ")" : "textureLod(u_planarReflection, " + uv + ", 0.0)"};
    reflected = mix(reflected, mirror.rgb, mirror.a);
  } else if (${u}u_reflectionMode > 0.5) {
    reflected = a3dWaterTrace(${position} + n * 0.02, R, reflected);
  }
  ${wg ? "let" : "float"} ndl = max(dot(n, sunDir), 0.0);
  ${wg ? "let" : "float"} glintMask = smoothstep(0.08, 0.45, thickness);
  ${wg ? "let" : v3} broadSpec = a3dDirectSpecularGGX(n, V, sunDir, 0.25) * ndl * smoothstep(0.12, 0.55, thickness);
  ${wg ? "let" : v3} crispGlint = a3dDirectSpecularGGX(n, V, sunDir, 0.055) * ndl * glintMask * clamp(${field("sunGlint")}, 0.0, 4.0) * (0.28 + 0.72 * F) * step(0.5, ${u}u_sierraParams.w);
  ${wg ? "let" : v3} sunSpec = broadSpec * mix(1.0, 0.65 + 0.35 * clamp(${field("sunGlint")}, 0.0, 4.0), step(0.5, ${u}u_sierraParams.w)) + crispGlint;
  ${wg ? "var" : v3} color = mix(transmitted, reflected, clamp(F * ${field("reflectionScale")}, 0.0, 1.0)) + sunSpec;
  ${wg ? "let" : "float"} foamAmt = a3dWaterFoam(${wg ? "in.xz, thickness, in.crest, footprintGradX, footprintGradY, wakeFoam" : "v_xz, thickness, v_crest, footprintGradX, footprintGradY, wakeFoam"});
  ${wg ? "let" : v3} foamColor = mix(${v3}(0.98, 0.94, 0.84), ${v3}(0.95, 0.97, 0.99), step(0.5, ${u}u_sierraParams.w));
  color = mix(color, foamColor, foamAmt * 0.9);
  ${wg ? "return vec4f" : "o_color = vec4"}(a3dApplyFog(color, ${position}), ${field("alpha")});`;
}
