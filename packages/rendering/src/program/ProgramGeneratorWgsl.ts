/**
 * WGSL-enabled wrapper over `ProgramGeneratorCore`. Kept out of `sideEffects`
 * so WebGL2-only consumers that never touch WebGPU or `generateProgramImpl`
 * drop `GeneratedPbrProgram` + `GeneratedUnlitProgram` + `WeightedTransparency.wgsl`
 * (~165 KB raw) while direct callers of `generateProgramImpl({ target: "wgsl" })`
 * and WebGPUDevice still receive the built-in WGSL emitters synchronously.
 */

import type { GeneratedProgram, ProgramFeatures } from "../contracts/program";
import { createGeneratedPbrProgram } from "../webgpu/GeneratedPbrProgram";
import { createGeneratedUnlitProgram } from "../webgpu/GeneratedUnlitProgram";
import { composeWeightedWgslFragment, weightedWgslPhaseContract, type WeightedWgslPhase } from "./WeightedTransparency.wgsl";
import {
  GENERATED_PROGRAM_MARKER,
  OUTPUT_SRGB_CHUNK_GLSL,
  generateProgramImpl as generateProgramCore,
  generateWeightedTransparencyWgslPreviewCore,
  generatedProgramSupportsSelectiveBloom,
  isBuiltinGeneratedWgsl,
  programDegradationLog,
  registerBuiltinWgslProgramFactory,
  registerProgramWgslEmitter,
  type GenerateProgramOptions,
  type ProgramDegradation
} from "./ProgramGeneratorCore";

let builtinWgslRegistered = false;

export function ensureBuiltinWgslProgramFactory(): void {
  if (builtinWgslRegistered) return;
  builtinWgslRegistered = true;
  registerBuiltinWgslProgramFactory({
    createUnlit: (descriptor) => createGeneratedUnlitProgram(descriptor),
    createPbr: (descriptor) => createGeneratedPbrProgram(descriptor),
    composeWeightedFragment: (vertex, fragment, features, phase, resourceCount) =>
      composeWeightedWgslFragment(vertex, fragment, features, phase as WeightedWgslPhase, resourceCount),
    weightedPhaseContract: (phase) => weightedWgslPhaseContract(phase as WeightedWgslPhase)
  });
}

ensureBuiltinWgslProgramFactory();

export function generateProgramImpl(features: ProgramFeatures, options: GenerateProgramOptions = {}): GeneratedProgram {
  ensureBuiltinWgslProgramFactory();
  return generateProgramCore(features, options);
}

export function generateWeightedTransparencyWgslPreview(
  features: ProgramFeatures,
  options: GenerateProgramOptions = {}
): GeneratedProgram & { readonly weightedWgsl: ReturnType<typeof weightedWgslPhaseContract> } {
  ensureBuiltinWgslProgramFactory();
  return generateWeightedTransparencyWgslPreviewCore(features, options) as GeneratedProgram & {
    readonly weightedWgsl: ReturnType<typeof weightedWgslPhaseContract>;
  };
}

export {
  GENERATED_PROGRAM_MARKER,
  OUTPUT_SRGB_CHUNK_GLSL,
  generatedProgramSupportsSelectiveBloom,
  isBuiltinGeneratedWgsl,
  programDegradationLog,
  registerProgramWgslEmitter,
  type GenerateProgramOptions,
  type ProgramDegradation
};
