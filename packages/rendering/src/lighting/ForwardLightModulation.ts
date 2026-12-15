import type { PortableShaderBinding } from "../RenderDevice";
import type { CompiledShaderSource } from "../ShaderLibraryCore";
import { PHOTOMETRIC_PROFILE_GLSL } from "./shaders/PhotometricProfile.glsl";
import { PHOTOMETRIC_PROFILE_WGSL } from "./shaders/PhotometricProfile.wgsl";
import { PROJECTED_SPOT_GLSL, PROJECTED_SPOT_WGSL, projectorDeclarationsGLSL, projectorEvaluationGLSL, projectorSuffixes } from "./ProjectedSpotShader";

/** Specialize only stock classic and graph lighting. No optional samplers on ordinary draws. */
export function specializeForwardLights(source: CompiledShaderSource, photometric: boolean, projections: number, tiled: boolean): CompiledShaderSource {
  if (!photometric && !projections) return source;
  const graph = source.fragment.includes("/* @aura3d-graph-light */");
  const hook = graph ? "/* @aura3d-graph-light */" : "    float kind = directionKind.w;";
  const declarations = "uniform vec4 u_lightData[96];";
  if (!source.fragment.includes(hook) || !source.fragment.includes(declarations)) throw new Error("Missing forward light shader hook");
  const slots = tiled ? 64 : 16;
  const suffixes = projections ? projectorSuffixes({ "a3d.projectedSpot": true, "a3d.projectedSpotCount": projections }) : [];
  const bindings: PortableShaderBinding[] = [];
  const [index, color, position, direction, spot, right, world] = graph
    ? ["index", "c", "p", "d", "s", "right", "world"] as const
    : ["lightIndex", "colorIntensity", "positionRange", "directionKind", "spotShadowLayer", "areaRight", "v_worldPosition"] as const;
  let globals = "", glsl = "", wgsl = "";
  if (photometric) {
    globals += `precision highp int;
uniform highp sampler2D u_a3dPhotometricAtlas;
uniform vec4 u_a3dPhotometricOffsets[${slots}];
uniform vec4 u_a3dPhotometricMeta[${slots}];
${PHOTOMETRIC_PROFILE_GLSL}\n`;
    bindings.push({ name: "u_a3dPhotometricAtlas", kind: "texture2d" },
      { name: "u_a3dPhotometricOffsets", kind: "vec4", arrayLength: slots },
      { name: "u_a3dPhotometricMeta", kind: "vec4", arrayLength: slots });
    glsl += `vec4 photoOffsets = u_a3dPhotometricOffsets[${index}];
    if (photoOffsets.w > 0.0) {
      vec4 photoMeta = u_a3dPhotometricMeta[${index}];
      ${color}.a = a3dPhotometricCandela(u_a3dPhotometricAtlas, ivec4(photoOffsets), ivec2(photoMeta.xy),
        photoMeta.zw, ${world} - ${position}.xyz, ${direction}.xyz);
      ${right}.x = 2.0;
    }\n`;
    wgsl += `let photoOffsets = aura.u_a3dPhotometricOffsets[lightIndex];
    if (photoOffsets.w > 0.0) {
      let photoMeta = aura.u_a3dPhotometricMeta[lightIndex];
      c.a = a3dPhotometricCandela(u_a3dPhotometricAtlasTexture, vec4i(photoOffsets), vec2i(photoMeta.xy),
        photoMeta.zw, world - p.xyz, d.xyz);
      right.x = 2.0;
    }\n`;
  }
  if (projections) {
    globals += projectorDeclarationsGLSL(suffixes) + PROJECTED_SPOT_GLSL;
    glsl += projectorEvaluationGLSL(suffixes, index, position, direction, spot, world, color + ".rgb");
    for (const suffix of suffixes) {
      bindings.push({ name: "u_projectedSpotMap" + suffix, kind: "texture2d" },
        { name: "u_projectedSpotEnabled" + suffix, kind: "float" }, { name: "u_projectedSpotIndex" + suffix, kind: "float" },
        { name: "u_projectedSpotOffset" + suffix, kind: "vec2" }, { name: "u_projectedSpotScale" + suffix, kind: "vec2" },
        { name: "u_projectedSpotRotation" + suffix, kind: "float" });
      wgsl += `if (aura.u_projectedSpotEnabled${suffix} > 0.5 && lightIndex == i32(aura.u_projectedSpotIndex${suffix}) && d.w == 2.0) {
        c = vec4f(c.rgb * a3dProjectedSpotImage(u_projectedSpotMap${suffix}Texture, u_projectedSpotMap${suffix}Sampler,
          world - p.xyz, d.xyz, s.x, vec4f(aura.u_projectedSpotOffset${suffix}, aura.u_projectedSpotScale${suffix}), aura.u_projectedSpotRotation${suffix}), c.a);
      }\n`;
    }
  }
  const fragment = source.fragment.replace(declarations, globals + declarations).replace(hook, glsl + "\n" + hook);
  if (!graph || !source.webgpu) return { ...source, fragment };
  if (!source.webgpu.fragment.includes(hook) || !source.portableBindings) throw new Error("Missing native graph light shader hook");
  const helpers = (photometric ? PHOTOMETRIC_PROFILE_WGSL : "") + (projections ? PROJECTED_SPOT_WGSL : "");
  return { ...source, fragment, portableBindings: [...source.portableBindings, ...bindings],
    webgpu: { ...source.webgpu, fragment: source.webgpu.fragment.replace(hook, wgsl) + "\n" + helpers } };
}
