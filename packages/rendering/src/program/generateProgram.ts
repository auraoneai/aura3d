import { generateProgram as generate, type GeneratedProgram, type ProgramFeatures } from "../contracts/program";
import { registerPrd01RenderingLane } from "../lane-exports/prd01.js";

/**
 * Generate the shader sources of one program variant. This is the contract's `generateProgram` with the generator
 * installed on first use: a bundler drops the import that installs it for an unbundled app.
 */
export function generateProgram(features: ProgramFeatures): GeneratedProgram {
  registerPrd01RenderingLane();
  return generate(features);
}
