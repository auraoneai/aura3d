/**
 * Naga validation of the WebGPU scalar-volume program after Aura's portable binding injection, for every
 * march program (composite, MIP, isosurface) and a custom transfer sample graph. The mock device records the
 * exact WGSL modules handed to `createShaderModule`; naga then parses and validates each one. The WebGL2
 * fragment variants are compiled with glslangValidator.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { volumeFragmentWgsl, WEBGPU_SCALAR_VOLUME_SHADER } from "../../../packages/rendering/src/webgpu/ScalarVolumePass";
import { volumeFragmentGlsl } from "../../../packages/rendering/src/VolumeRenderer";
import type { VolumeProgram } from "../../../packages/rendering/src/shaders/volume/program";
import type { VolumeSampleGraph } from "../../../packages/rendering/src/program/VolumeSampleGraph";

async function recordModules(fragment: string): Promise<string[]> {
  const modules: string[] = [];
  const native = {
    features: new Set<string>(),
    queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
    createBuffer: ({ size }: { readonly size: number }) => ({ size, destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createSampler: () => ({}),
    createShaderModule: (descriptor: { readonly code: string }) => { modules.push(descriptor.code); return { descriptor }; },
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, end() {} }), finish: () => ({}) }),
    destroy() {}
  };
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike }, device: native as unknown as WebGPUDeviceLike });
  try {
    device.createShaderProgram({ ...WEBGPU_SCALAR_VOLUME_SHADER, webgpu: { vertex: WEBGPU_SCALAR_VOLUME_SHADER.webgpu!.vertex, fragment } });
  } finally { device.dispose(); }
  return modules;
}

const graph: VolumeSampleGraph = {
  nodes: [
    { id: "tint", type: "vec3", op: "add", inputs: ["position", "gradient"] },
    { id: "attenuation", type: "f32", op: "mul", inputs: ["density", "transmittance"] },
    { id: "extinction", type: "f32", op: "add", inputs: ["attenuation", "stepLength"] },
    { id: "rgba", type: "vec4", op: "construct", inputs: ["tint", "extinction"] }
  ],
  output: "rgba"
};

const variants: ReadonlyArray<readonly [string, VolumeProgram | undefined, VolumeSampleGraph | undefined]> = [
  ["composite (default)", undefined, undefined],
  ["composite early exit", { type: "composite", earlyExitAlpha: 0.9 }, undefined],
  ["mip", { type: "mip" }, undefined],
  ["mip ceiling", { type: "mip", earlyExitValue: 4 }, undefined],
  ["isosurface", { type: "isosurface", threshold: 0.5 }, undefined]
];

const nagaAvailable = spawnSync("naga", ["--version"], { encoding: "utf8" }).status === 0;

describe("WebGPU scalar-volume WGSL", () => {
  it.runIf(process.env.A3D_REQUIRE_NAGA === "1")("requires naga when requested", () => {
    expect(nagaAvailable).toBe(true);
  });
  it.runIf(nagaAvailable).each(variants)("%s: injected vertex and fragment modules validate with naga", async (_name, program, sample) => {
    const modules = await recordModules(volumeFragmentWgsl(sample, program));
    expect(modules.length).toBeGreaterThanOrEqual(2);
    const directory = mkdtempSync(path.join(tmpdir(), "aura-volume-wgsl-"));
    try {
      modules.forEach((code, index) => {
        expect(code).not.toContain("@aura3d-bindings");
        const file = path.join(directory, `module-${index}.wgsl`);
        writeFileSync(file, code);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), `module ${index}`).not.toThrow();
      });
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
  it.runIf(nagaAvailable)("custom transfer sample graph validates with naga", async () => {
    const fragment = volumeFragmentWgsl(graph);
    const modules = await recordModules(fragment);
    const directory = mkdtempSync(path.join(tmpdir(), "aura-volume-wgsl-"));
    try {
      modules.forEach((code, index) => {
        const file = path.join(directory, `graph-${index}.wgsl`);
        writeFileSync(file, code);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), `module ${index}`).not.toThrow();
      });
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;
  it.runIf(glslangAvailable).each([...variants, ["sample graph", undefined, graph] as const])("%s: WebGL2 fragment compiles with glslangValidator", (_name, program, sample) => {
    const directory = mkdtempSync(path.join(tmpdir(), "aura-volume-glsl-"));
    try {
      const file = path.join(directory, "volume.frag");
      writeFileSync(file, volumeFragmentGlsl(sample, program));
      const result = spawnSync("glslangValidator", [file], { encoding: "utf8" });
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
