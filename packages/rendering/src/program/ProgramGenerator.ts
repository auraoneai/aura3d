/**
 * `program/ProgramGenerator.ts` (PRD-01 §6.4) — full C-02 generator entrypoint
 * (GLSL + built-in WGSL emitters) with side-effect installation into the C-02
 * contract surface. WebGL2-only internal callers (`lanes/prd01`, `ProgramCache`,
 * `StaticGeneratedUnlitShader`) import `ProgramGeneratorCore` directly so WGSL
 * templates stay off the WebGL2 startup critical path.
 */

import { installProgramGenerator } from "../contracts/program";
import { ensureBuiltinWgslProgramFactory, generateProgramImpl } from "./ProgramGeneratorWgsl";

export {
  GENERATED_PROGRAM_MARKER,
  OUTPUT_SRGB_CHUNK_GLSL,
  ensureBuiltinWgslProgramFactory,
  generateProgramImpl,
  generateWeightedTransparencyWgslPreview,
  generatedProgramSupportsSelectiveBloom,
  isBuiltinGeneratedWgsl,
  programDegradationLog,
  registerProgramWgslEmitter,
  type GenerateProgramOptions,
  type ProgramDegradation
} from "./ProgramGeneratorWgsl";

ensureBuiltinWgslProgramFactory();
// Lane 01 installs the real C-02 generator into the contract surface on import.
installProgramGenerator((features) => generateProgramImpl(features));
