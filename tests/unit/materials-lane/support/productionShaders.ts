/**
 * Builds interpreter modules from the shipped shader text for each backend, so lobe tests run the production code:
 *
 * - `glsl`: WebGL2. `common` + `brdf` chunks + the PRD-04 physical lobe chunks (`ShaderChunk.glsl`), exactly as the
 *   program generator splices them, with A3D_TRANSMISSION / A3D_DISPERSION defined.
 * - `wgslTwin`: the WGSL twins of the same chunks (`ShaderChunk.wgsl`) over the host BRDF helpers the portable graph
 *   path supplies (program/GraphPhysical.ts `wgslBase`: PHYSICAL_LIGHTING_WGSL plus thin wrappers, restated here
 *   because that constant is module-private).
 * - `wgslGenerated`: the lobe functions of the WebGPU generated PBR program, extracted from a real
 *   `createGeneratedPbrProgram` fragment (sheen, clearcoat, anisotropy, iridescence) plus PHYSICAL_LIGHTING_WGSL.
 *
 * Texture reads are the only host replacement: `a3dDFG` samples Aura's DFG table on the CPU (the production data).
 */
import "../../../../packages/rendering/src/lanes/prd01";
import "../../../../packages/rendering/src/lanes/prd02";
import "../../../../packages/rendering/src/lanes/prd03";
import "../../../../packages/rendering/src/lanes/prd04";
import { COMMON_CHUNK_GLSL } from "../../../../packages/rendering/src/program/chunks/common.glsl";
import { BRDF_CHUNK_GLSL } from "../../../../packages/rendering/src/program/chunks/brdf.glsl";
import { PHYSICAL_LIGHTING_WGSL } from "../../../../packages/rendering/src/webgpu/PhysicalLighting.wgsl";
import { A3D_PRD04_BSDF_LOBES_COMMON } from "../../../../packages/rendering/src/shaders/physical/bsdf_lobes_common.glsl";
import { A3D_PRD04_SPECULAR_IOR } from "../../../../packages/rendering/src/shaders/physical/specular_ior.glsl";
import { A3D_PRD04_CLEARCOAT } from "../../../../packages/rendering/src/shaders/physical/clearcoat.glsl";
import { A3D_PRD04_SHEEN } from "../../../../packages/rendering/src/shaders/physical/sheen.glsl";
import { A3D_PRD04_IRIDESCENCE } from "../../../../packages/rendering/src/shaders/physical/iridescence.glsl";
import { A3D_PRD04_ANISOTROPY } from "../../../../packages/rendering/src/shaders/physical/anisotropy.glsl";
import { A3D_PRD04_VOLUME } from "../../../../packages/rendering/src/shaders/physical/volume.glsl";
import { A3D_PRD04_TRANSMISSION } from "../../../../packages/rendering/src/shaders/physical/transmission.glsl";
import { A3D_PRD04_DISPERSION } from "../../../../packages/rendering/src/shaders/physical/dispersion.glsl";
import { PRD04_SHADER_CHUNKS } from "../../../../packages/rendering/src/shaders/physical/index";
import { generateProgramImpl } from "../../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram } from "../../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import type { QrFlags } from "../../../../packages/rendering/src/contracts/core";
import { sampleNativeDfgLut } from "../../../qr/prd04/oracles/native-dfg-lut";
import { extractWgslFunction, shaderModule, vec, type ShaderModule, type Value } from "./shaderEval";

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const dfg = (roughness: Value, nDotV: Value): Value => {
  const [a, b] = sampleNativeDfgLut(clamp01(Number(roughness)), clamp01(Number(nDotV)));
  return vec(clamp01(a), clamp01(b));
};

const LOBE_CHUNKS = [A3D_PRD04_BSDF_LOBES_COMMON, A3D_PRD04_SPECULAR_IOR, A3D_PRD04_CLEARCOAT, A3D_PRD04_SHEEN,
  A3D_PRD04_IRIDESCENCE, A3D_PRD04_ANISOTROPY, A3D_PRD04_VOLUME, A3D_PRD04_TRANSMISSION, A3D_PRD04_DISPERSION];

/** The chunk objects tested are the ones the renderer registers (guards against testing a stale copy). */
export function lobeChunksAreRegistered(): boolean {
  return LOBE_CHUNKS.every((chunk) => PRD04_SHADER_CHUNKS.includes(chunk));
}

export function glslModule(options: { f32?: boolean; uniforms?: Record<string, Value>; extra?: string } = {}): ShaderModule {
  const source = [COMMON_CHUNK_GLSL, BRDF_CHUNK_GLSL, ...LOBE_CHUNKS.map((chunk) => chunk.glsl), options.extra ?? ""].join("\n");
  return shaderModule(source, {
    lang: "glsl", f32: options.f32, defines: { A3D_TRANSMISSION: 1, A3D_DISPERSION: 1 },
    uniforms: options.uniforms, host: { a3dDFG: dfg }
  });
}

/** program/GraphPhysical.ts `wgslBase` helpers (module-private there); the lobe twins call these names. */
const WGSL_HOST_BRDF = `
const PI: f32 = A3D_PHYSICAL_PI;
const RECIPROCAL_PI: f32 = 0.3183098861837907;
const EPSILON: f32 = 0.000001;
fn pow2(x: f32) -> f32 { return x * x; }
fn max3(v: vec3f) -> f32 { return max(max(v.x, v.y), v.z); }
fn F_Schlick(f0: vec3f, f90: f32, c: f32) -> vec3f { return a3dPhysicalFresnel(f0, f90, c); }
fn Schlick_to_F0(f: vec3f, f90: f32, c: f32) -> vec3f {
  let w = min(a3dPhysicalPow5(1.0 - saturate(c)), 0.9999);
  return saturate((f - vec3f(f90 * w)) / (1.0 - w));
}
fn D_GGX(a: f32, nh: f32) -> f32 { return a3dPhysicalDggx(a, nh); }
fn V_GGX_SmithCorrelated(a: f32, nl: f32, nv: f32) -> f32 { return a3dPhysicalVisibility(a, nl, nv); }
`;

export function wgslTwinModule(options: { f32?: boolean } = {}): ShaderModule {
  // Transmission sampling needs bindings; only the twins that are pure functions are loaded.
  const twins = [A3D_PRD04_BSDF_LOBES_COMMON, A3D_PRD04_SPECULAR_IOR, A3D_PRD04_CLEARCOAT, A3D_PRD04_SHEEN,
    A3D_PRD04_IRIDESCENCE, A3D_PRD04_ANISOTROPY, A3D_PRD04_VOLUME].map((chunk) => chunk.wgsl!);
  const dispersion = extractWgslFunction(A3D_PRD04_DISPERSION.wgsl!, "a3dPrd04DispersionIors");
  return shaderModule([PHYSICAL_LIGHTING_WGSL, WGSL_HOST_BRDF, ...twins, dispersion].join("\n"), {
    lang: "wgsl", f32: options.f32, host: { a3dDFG: dfg }
  });
}

let generatedFragment: string | undefined;
/** The fragment of a real generated program with sheen, clearcoat, iridescence, anisotropy and specular selected. */
export function generatedPbrFragment(): string {
  if (generatedFragment) return generatedFragment;
  const flags = { values: {}, on: () => true } as unknown as QrFlags;
  const features = normalizeProgramFeatures({
    target: "wgsl", lighting: "lit", maps: {},
    lights: { clustered: false, dir: 1, hemisphere: false, point: 0, rect: 0, spot: 0 },
    shadows: { cascades: 0, contact: false, localShadows: 0, pcfTaps: 4 },
    extensions: [
      { lobe: "sheen", bits: { colorMap: false, roughnessMap: false }, maps: [] },
      { lobe: "KHR_materials_clearcoat", bits: {}, maps: [] },
      { lobe: "KHR_materials_iridescence", bits: { film: true }, maps: [] },
      { lobe: "KHR_materials_anisotropy", bits: {}, maps: [] },
      { lobe: "KHR_materials_specular", bits: {}, maps: [] }
    ] as never,
    environment: "pmrem-cube", features: { "prd02.ibl": true, "prd04.tangentFrame": true }
  });
  const generated = generateProgramImpl(features, { flags });
  generatedFragment = createGeneratedPbrProgram(generated.descriptor!).fragment;
  return generatedFragment;
}

export function wgslGeneratedModule(options: { f32?: boolean } = {}): ShaderModule {
  const fragment = generatedPbrFragment();
  const albedo = /const sheenAlbedo: array<f32, \d+> = [^;]+;/.exec(fragment);
  if (!albedo) throw new Error("generated program has no sheen albedo table");
  const names = ["generatedSheenAlbedo", "generatedSheenDirect", "generatedClearcoatDirect", "generatedAnisotropicGgx",
    "a3dPrd04IridescenceFresnel0ToIor", "a3dPrd04CieXyz", "a3dPrd04EvalIridescence"];
  if (!fragment.includes(PHYSICAL_LIGHTING_WGSL)) throw new Error("generated program does not embed PHYSICAL_LIGHTING_WGSL verbatim");
  const source = [PHYSICAL_LIGHTING_WGSL, "const PI: f32 = A3D_PHYSICAL_PI;", albedo[0], ...names.map((name) => extractWgslFunction(fragment, name))].join("\n");
  return shaderModule(source, { lang: "wgsl", f32: options.f32 });
}
