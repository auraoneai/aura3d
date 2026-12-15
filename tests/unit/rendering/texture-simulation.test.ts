import { expect, it, vi } from "vitest";
import { createTextureSimulation } from "../../../packages/rendering/src/compute/TextureSimulation.js";

function fixture() {
  const textures: { destroy: ReturnType<typeof vi.fn> }[] = [];
  const dispatches: number[][] = [];
  const groups: number[][] = [];
  const device = {
    limits: { maxTextureDimension2D: 1024, maxSampledTexturesPerShaderStage: 4, maxBufferSize: 1 << 20 },
    queue: { writeTexture: vi.fn(), submit: vi.fn() },
    createTexture() {
      const view = textures.length;
      const texture = { createView: () => view, destroy: vi.fn() };
      textures.push(texture);
      return texture;
    },
    createComputePipelineAsync: vi.fn(async () => ({})),
    createBindGroupLayout: vi.fn(),
    createPipelineLayout: vi.fn(),
    createShaderModule: vi.fn(),
    createBindGroup: vi.fn(({ entries }: { entries: { resource: number }[] }) => entries.map(e => e.resource)),
    createCommandEncoder() {
      return { beginComputePass: () => ({
        setPipeline() {},
        setBindGroup(_: number, group: number[]) { groups.push(group); },
        dispatchWorkgroups(x: number, y: number) { dispatches.push([x, y]); },
        end() {}
      }), finish() {} };
    }
  };
  const variables = ["a", "b"].map(name => ({ name, initial: new Float32Array(64 * 64 * 4),
    dependencies: ["a", "b"], wgsl: "textureLoad(a, cell, 0) + textureLoad(b, cell, 0)" }));
  const options = { backend: "webgpu" as const, device, width: 64, height: 64, variables };
  return { options, device, dispatches, groups, textures };
}

it("reuses four targets and bind groups, reading the same side of each pair for both kernels", async () => {
  const f = fixture();
  const simulation = await createTextureSimulation(f.options);
  const first = simulation.texture("a");
  for (let n = 0; n < 100; n++) simulation.step();
  expect(simulation.steps).toBe(100);
  expect(simulation.texture("a")).toBe(first);
  expect(f.textures).toHaveLength(4);
  expect(f.device.createBindGroup).toHaveBeenCalledTimes(4);
  expect(f.device.queue.submit).toHaveBeenCalledTimes(100);
  expect(f.groups).toEqual(Array(50).fill([[0, 2, 1], [0, 2, 3], [1, 3, 0], [1, 3, 2]]).flat());
  expect(f.dispatches).toEqual(Array(200).fill([8, 8]));
  f.device.queue.submit.mockImplementationOnce(() => { throw new Error("submit"); });
  expect(() => simulation.step()).toThrow("submit");
  expect(simulation.steps).toBe(100);
  simulation.dispose();
  simulation.dispose();
  expect(() => simulation.step()).toThrow("disposed");
  for (const texture of f.textures) expect(texture.destroy).toHaveBeenCalledTimes(1);
});

it("validates dependencies before allocation and releases paired targets on compile failure", async () => {
  const f = fixture();
  f.options.variables[0].dependencies = ["missing"];
  await expect(createTextureSimulation(f.options)).rejects.toThrow("Unknown simulation variable");
  expect(f.textures).toHaveLength(0);
  f.options.variables[0].dependencies = ["a"];
  f.device.createComputePipelineAsync.mockRejectedValueOnce(new Error("compile failed"));
  await expect(createTextureSimulation(f.options)).rejects.toThrow("compile failed");
  expect(f.textures).toHaveLength(4);
  for (const texture of f.textures) expect(texture.destroy).toHaveBeenCalledTimes(1);
});
