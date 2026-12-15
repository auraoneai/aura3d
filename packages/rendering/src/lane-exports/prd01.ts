/**
 * Side-effect-free exports and explicit registrar for rendering lane prd01
 * (C-02 ProgramCache + GLSL ProgramGeneratorCore, C-07 InstanceBuffer,
 * C-08 FrameUniforms).
 */

import { instanceBufferSlot } from "../contracts/geometry";
import { frameUniformsSlot } from "../contracts/frameUniforms";
import { installProgramGenerator, programCacheSlot } from "../contracts/program";
import { InstanceBuffer } from "../resources/InstanceBuffer";
import { FrameUniforms } from "../resources/UniformBlock";
import { ProgramCache } from "../program/ProgramCache";
import { generateProgramImpl } from "../program/ProgramGeneratorCore";

let registered = false;

export function registerPrd01RenderingLane(): void {
  if (registered) return;
  registered = true;

  // C-07 real: persistent doubling buffer (replaces per-write full upload).
  if (!instanceBufferSlot.provided) {
    instanceBufferSlot.provide((device, capacity, options) => new InstanceBuffer(device, capacity, options));
  }

  // C-08 real: AuraFrame UBO at binding 0, uploaded once per view.
  if (!frameUniformsSlot.provided) {
    frameUniformsSlot.provide((device) => new FrameUniforms(device));
  }

  // C-02 real: generator-backed cache (KHR_parallel_shader_compile via
  // device.probe / compileAsync when the backend supports it).
  if (!programCacheSlot.provided) {
    programCacheSlot.provide((device, options) => new ProgramCache(device, options));
  }

  // C-02 real GLSL generator (WGSL emitters install lazily via WebGPUDevice / ProgramGeneratorWgsl).
  installProgramGenerator((features) => generateProgramImpl(features));
}
