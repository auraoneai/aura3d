import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice.js";
import { describe, expect, it } from "vitest";
import { MockRenderDevice, type MockRenderBuffer, type TextureBinding } from "@aura3d/rendering";
import { createAuraCurveModifierGPU } from "../../../packages/engine/src/agent-api/geometry/CurveModifierGPU.js";
import { deformAuraMeshAlongCurve, type AuraMeshCurve } from "../../../packages/engine/src/agent-api/geometry/MeshModifiers.js";

const source = { kind: "aura-custom-geometry", positions: [-0.1, 0, 0, 0.2, 0.1, 0.37, 0, 0.2, 1], indices: [0, 1, 2] } as const;
const curves: AuraMeshCurve[] = [1, 2].map(r => ({
  getPoint: t => [r * Math.cos(t * 6), t, r * Math.sin(t * 6)],
  getTangent: t => [-6 * r * Math.sin(t * 6), 1, 6 * r * Math.cos(t * 6)]
}));
const identity = Float32Array.from({ length: 16 }, (_, i) => Number(i % 5 === 0));

describe("R187-386 instanced curve deformation", () => {
  it.each(["x", "y", "z"] as const)("matches CPU positions within 1e-3 for 100 animated instances along %s", axis => {
    const device = new MockRenderDevice();
    const initial = Array.from({ length: 100 }, (_, i) => ({ curve: i % 2, span: 0.12, offset: i * 0.008 }));
    const modifier = createAuraCurveModifierGPU(device, source, { curves, instances: initial, axis });
    const next = initial.map(item => ({ ...item, offset: item.offset + 0.013 }));
    modifier.update(next);
    device.beginFrame(256, 256);
    for (const pass of ["color", "shadow", "motion"] as const) modifier.draw(pass, identity);
    const draw = device.drawCommands[0]!;
    const frames = (draw.uniforms!.get("u_frames") as TextureBinding).texture!;
    const instances = (draw.uniforms!.get("u_instances") as TextureBinding).texture!;
    expect(device.drawCommands).toHaveLength(3);
    for (const command of device.drawCommands) {
      expect(command.instanceCount).toBe(100);
      expect(command.uniforms!.get("u_frames")).toBe(draw.uniforms!.get("u_frames"));
      expect(command.uniforms!.get("u_instances")).toBe(draw.uniforms!.get("u_instances"));
    }
    // Reconstruct from actual device-bound buffers and textures, independently of the table builder.
    const p = new Float32Array((draw.vertexBuffer as MockRenderBuffer).bytes.buffer);
    const data = frames.data as Float32Array;
    const state = instances.data as Float32Array;
    let maxError = 0;
    for (let i = 0; i < next.length; i++) {
      const { curve, offset, span } = next[i]!;
      expect(state[400 + i * 4 + 1]).toBeCloseTo(initial[i]!.offset);
      const path = curves[curve]!;
      const cpu = deformAuraMeshAlongCurve(source, { axis, curve: {
        getPoint: t => path.getPoint(t * span + offset),
        getTangent: t => path.getTangent!(t * span + offset)
      } }).geometry.positions as Float32Array;
      for (let j = 0; j < p.length; j += 3) {
        const x = (state[i * 4 + 1]! + state[i * 4 + 2]! * p[j + 2]!) * (frames.width - 1);
        const sample = (row: number, c: number) => {
          const base = ((state[i * 4]! * 3 + row) * frames.width + Math.floor(x)) * 4 + c;
          return data[base]! + (data[base + 4]! - data[base]!) * (x - Math.floor(x));
        };
        const delta = [0, 1, 2].map(c => sample(0, c) + p[j]! * sample(1, c) + p[j + 1]! * sample(2, c) - cpu[j + c]!);
        maxError = Math.max(maxError, Math.hypot(...delta));
      }
    }
    expect(maxError).toBeLessThan(1e-3);
    modifier.update(next);
    expect(state.slice(0, 400)).toEqual(state.slice(400));
    const revision = instances.revision;
    modifier.update(next);
    expect(instances.revision).toBe(revision);
    expect(frames.revision).toBe(0);
    device.endFrame();
    modifier.dispose();
    modifier.dispose();
    expect(frames.disposed && instances.disposed && draw.vertexBuffer.disposed && draw.indexBuffer?.disposed).toBe(true);
    expect(() => modifier.draw("color", identity)).toThrow(/disposed/);
    device.dispose();
  });

  it("submits all three pipelines to WebGPU with the same indexed instance count", async () => {
    const draws: number[][] = [];
    const modules: string[] = [];
    const native = {
      queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
      createBuffer: ({ size }: { size: number }) => ({ size, destroy() {} }),
      createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createSampler: () => ({}),
      createShaderModule: ({ code }: { code: string }) => { modules.push(code); return {}; },
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroup: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
      createCommandEncoder: () => ({
        beginRenderPass: () => ({
          setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, end() {},
          drawIndexed(indices: number, count: number) { draws.push([indices, count]); }
        }),
        finish: () => ({})
      }),
      destroy() {}
    } as unknown as WebGPUDeviceLike;
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
    try {
      const target = device.createRenderTarget({ width: 8, height: 8, depth: true });
      const modifier = createAuraCurveModifierGPU(device, source, { curves, instances: Array.from({ length: 100 }, () => ({})) });
      device.beginFrame(8, 8);
      device.setRenderTarget(target);
      for (const pass of ["color", "shadow", "motion"] as const) modifier.draw(pass, identity);
      device.endFrame();
      expect(draws).toEqual([[3, 100], [3, 100], [3, 100]]);
      expect(modules.filter(code => code.includes("fn bend("))).toHaveLength(3);
      expect(modules.every(code => !code.includes("@aura3d-bindings"))).toBe(true);
      modifier.dispose();
      target.dispose();
    } finally {
      device.dispose();
    }
  });

  it("rejects invalid ranges, degenerate paths and invalid instance edits", () => {
    const device = new MockRenderDevice();
    const options = { curves, instances: [{}, {}] };
    expect(() => createAuraCurveModifierGPU(device, source, { ...options, range: [0, 0] })).toThrow(/range/);
    expect(() => createAuraCurveModifierGPU(device, source, { ...options, curves: [{ getPoint: () => [1, 0, 0] }] })).toThrow(/tangent/);
    const modifier = createAuraCurveModifierGPU(device, source, options);
    expect(() => modifier.update([{}])).toThrow(/count/);
    expect(() => modifier.update([{ offset: 0.5 }, { curve: 2 }])).toThrow(/index/);
    expect(() => modifier.update([{ offset: Infinity }, {}])).toThrow(/finite/);
    modifier.dispose();
    device.dispose();
  });
});
