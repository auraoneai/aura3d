import {
  DEFAULT_INSTANCED_UNLIT_SHADER_NAME, DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME,
  DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME, DEFAULT_SKINNED_LIT_SHADER_NAME,
  DEFAULT_TEXTURED_UNLIT_SHADER_NAME, type ShaderLibrary
} from "./ShaderLibraryCore";
import { createTrustedQrFlags } from "./contracts/core";
import { normalizeProgramFeatures } from "./program/ProgramFeatures";
import { OUTPUT_HOOK_FEATURE } from "./ShaderTemplateHooks";

export interface ShaderTemplateStages {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
}

/** Resolve complete backend sources for inspection. Hardware compilation remains a device operation. */
export async function compileShaderTemplate(library: ShaderLibrary, name: string, variant?: string): Promise<ShaderTemplateStages> {
  const descriptor = library.template(name, variant);
  if (descriptor.wgsl === "unavailable") throw new Error(`No WGSL template for ${name}`);
  if (descriptor.wgsl !== "generated") {
    const source = variant === undefined ? library.compileSource(name) : library.compileVariant(name, variant);
    const { createNativeShaderSources } = await import("./WebGPUDevice");
    const native = createNativeShaderSources(source);
    return { glsl: { vertex: source.vertex, fragment: source.fragment }, wgsl: { vertex: native.vertex, fragment: native.fragment } };
  }

  const skin = name === DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME ? 8 : name === DEFAULT_SKINNED_LIT_SHADER_NAME ? 4 : undefined;
  if (skin) await import("./lanes/prd06");
  const normal = name === DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME;
  const hook = library.outputFeature(name, variant);
  const slot = { uvSet: 0, transform: false } as const;
  const flags = createTrustedQrFlags({ A3D_QR_ANIMATION: true });
  const { generateProgramImpl } = await import("./program/ProgramGeneratorWgsl");
  const stages = (target: "glsl300es" | "wgsl") => {
    const program = generateProgramImpl(normalizeProgramFeatures({
      target, lighting: skin || normal ? "lit" : "unlit", vertexColors: true,
      ...(skin ? { skinning: { influences: skin, palette: "texture" } } : {}),
      ...(name === DEFAULT_INSTANCED_UNLIT_SHADER_NAME ? { instancing: { color: true } } : {}),
      maps: normal ? { normal: slot, baseColor: slot } : name === DEFAULT_TEXTURED_UNLIT_SHADER_NAME ? { baseColor: slot } : {},
      features: { ...(skin ? { "prd06.deform": `skin${skin}` } : {}), ...(hook ? { [OUTPUT_HOOK_FEATURE]: hook } : {}) }
    }), { flags });
    return { vertex: program.vertex, fragment: program.fragment };
  };
  return { glsl: stages("glsl300es"), wgsl: stages("wgsl") };
}
