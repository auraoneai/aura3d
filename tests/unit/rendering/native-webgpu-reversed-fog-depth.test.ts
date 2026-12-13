// Native WebGPU distance fog is evaluated in view space independently of the depth buffer.
// Source checks only; no GPU execution.
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { createGeneratedUnlitProgram } from "../../../packages/rendering/src/webgpu/GeneratedUnlitProgram";

const flags: QrFlags = { values: {}, on: () => true };
describe("native WebGPU fog depth", () => {
  it("lit and unlit generated programs use view depth", () => {
    const lit = generateProgramImpl(normalizeProgramFeatures({
      lighting: "lit", lights: { clustered: false, dir: 1, hemisphere: false, point: 0, rect: 0, spot: 0 }, maps: {}, extensions: [], environment: "none", fog: "exp2", features: {}
    }), { flags }).descriptor!;
    expect(createGeneratedPbrProgram(lit).fragment).toContain("let fogDepth = -(frame.view * vec4f(input.worldPosition, 1.0)).z;");
    const unlit = generateProgramImpl(normalizeProgramFeatures({ lighting: "unlit", maps: {}, extensions: [], environment: "none", fog: "linear", features: { "a3d.nativePrimitive": "triangles" } }), { flags }).descriptor!;
    const fragment = createGeneratedUnlitProgram(unlit).fragment;
    expect(fragment).toContain("let fogDepth = -(frame.view * vec4f(input.world, 1.0)).z;");
    expect(fragment).toContain("smoothstep(0.0, 1.0, (fogDepth - material.fogParams.x)");
  });
});
